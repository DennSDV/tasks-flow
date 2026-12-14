/**
 * Результаты прогона карточки: кто их пишет, что в них лежит и что с ними
 * происходит дальше.
 *
 * Карточка помнит, что её прогоны произвели (`runResults`). Эта память — не
 * украшение, а улика: по ней следующий читатель карточки (человек, ревьюер,
 * зеркало доски) видит, что карточка уже сделала. Поэтому контракт жёсткий:
 *
 * - писать результаты умеет ТОЛЬКО инструмент `tasks_flow_report`; автозаписи
 *   нет: прогон, который инструмент не вызвал, не оставляет на карточке
 *   ничего (`docs/features/run-results.md`);
 * - запись несёт сводку, основные шаги, изменённые файлы и коммиты;
 * - каждый прогон добавляет СВОЮ запись, история не затирается;
 * - у инструмента четыре действия: `record`, `update`, `delete`, `clear`;
 * - карточка, потребовавшая отчёт (`reportResults: true`), прогон которой
 *   отчёт не написал, считает прогон провалившимся с кодом `report-missing`,
 *   остаётся в своей колонке и получает метку «нет результата»; карточка,
 *   отказавшаяся от отчёта, по этой причине не проваливается никогда
 *   (`docs/features/report-request.md`);
 * - результат должен быть виден и в памяти Host, и в файле реестра на диске,
 *   и в брифе ревьюера.
 *
 * Известный дефект, который этот файл держит на виду, назван в самих
 * ожиданиях, а не пропущен: «the results vanish from the card after the run
 * settles» — результаты пропадали с карточки: инструмент отвечал `ok: true` и
 * отдавал `resultId`, в памяти Host результаты были, а в файле реестра у
 * карточки ключ `runResults` отсутствовал целиком. Теряла их не запись
 * (`applyReportResult`), а пути, которые пересобирают карточку целиком.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; стенд — общий
 * (`tests/harness/workflow.ts`), второго стенда не строилось.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import type { TaskRecord } from '../src/core/tasks.ts'
import {
  apply,
  card,
  cleanup,
  endTheReview,
  respond,
  review,
  scenario,
  settle,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** Открытые сценарии: каждый из них закрывается в конце кейса. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * Сценарий с карточкой, у которой задано требование отчёта и режим изоляции.
 * @param options - как устроена карточка.
 * @returns сценарий.
 */
function cardWith(options: {
  isolationMode?: 'worktree' | 'off'
  reportResults?: boolean
  needReview?: boolean
  reviewLevel?: 'manual' | 'light' | 'standard' | 'full'
} = {}): WorkflowScenario {
  const live = scenario(options)
  open.push(live)
  return live
}

/**
 * Карточка так, как её держит файл реестра на диске.
 * @param live - сценарий.
 * @returns карточка из файла реестра.
 */
function cardOnDisk(live: WorkflowScenario): TaskRecord {
  const document = JSON.parse(readFileSync(live.sandbox.ledgerFile, 'utf8')) as { tasks: TaskRecord[] }
  const stored = document.tasks.find(task => task.id === live.cardId)
  if (stored === undefined) throw new Error('the ledger file holds no card ' + live.cardId)
  return stored
}

/**
 * Сводки результатов прогона карточки.
 * @param record - карточка, у которой эти результаты читаются.
 * @returns сводка каждого результата в порядке, в котором карточка их держит.
 */
function summariesOf(record: TaskRecord): string[] {
  return (record.runResults ?? []).map(result => result.summary ?? '')
}

/**
 * Вызвать инструмент отчёта так, как его вызывает модель.
 * @param live - сценарий.
 * @param args - аргументы вызова инструмента.
 * @returns ответ инструмента.
 */
async function reportThrough(
  live: WorkflowScenario,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_report')
  if (tool === undefined) throw new Error('the board declares no report tool')
  return await tool.execute({ taskId: live.cardId, ...args }, {} as never) as Record<string, unknown>
}

/**
 * Открыть прогон карточки и сделать в нём работу.
 *
 * Прогон открывается в каталоге карточки (изолированная карточка) или в
 * каталоге проекта (карточка без изоляции); работа коммитится там же. Отчёт
 * модель пишет сама, поэтому запись результата — отдельный шаг сценария.
 *
 * @param live - сценарий.
 * @param options.file - файл, который делает работа.
 * @param options.message - коммит работы.
 * @returns id сессии прогона.
 */
async function startTheRun(
  live: WorkflowScenario,
  options: { file?: string; message?: string } = {},
): Promise<string> {
  const file = options.file ?? 'widget.txt'
  const message = options.message ?? 'the work of the card'
  apply(live, { kind: 'run', taskId: live.cardId })
  await settle()
  const sessionId = card(live).executions.at(-1)?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  const opened = live.host.creates.find(create => create.sessionId === sessionId)
  const checkout = opened?.cwd ?? live.repository.repo
  live.repository.writeFile(checkout, file, 'the work of the card\n')
  live.repository.commitAll(checkout, message)
  return sessionId
}

/**
 * Закончить прогон карточки.
 * @param live - сценарий.
 * @param sessionId - сессия прогона.
 */
async function finishTheRun(live: WorkflowScenario, sessionId: string): Promise<void> {
  await respond(live, sessionId, 'completed', { text: 'the widget is added' })
}

describe('the results a card keeps of its runs', () => {
  it('operator sees no run results on a card whose run never called the report tool', async () => {
    // Given: карточка без изоляции, прогон которой отчёт не писал
    const live = cardWith({ isolationMode: 'off' })
    const sessionId = await startTheRun(live)

    // When: прогон закончился
    await finishTheRun(live, sessionId)

    // Then: ни в памяти Host, ни в файле реестра у карточки нет ни одной записи
    expect({
      memory: card(live).runResults,
      disk: cardOnDisk(live).runResults,
    }).toStrictEqual({ memory: undefined, disk: undefined })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the report tool put a result on the card', async () => {
    // Given: карточка без изоляции
    const live = cardWith({ isolationMode: 'off' })

    // When: модель записала через инструмент, что прогон произвёл
    await reportThrough(live, {
      action: 'record',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
    })

    // Then: на карточке лежит запись этого прогона
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a recorded result carry the summary, the steps, the files and the commits', async () => {
    // Given: карточка без изоляции
    const live = cardWith({ isolationMode: 'off' })

    // When: модель записала через инструмент, что прогон произвёл
    await reportThrough(live, {
      action: 'record',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
    })

    // Then: запись несёт сводку, шаги, файлы и коммиты
    expect(card(live).runResults?.[0]).toMatchObject({
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the recorded result in the ledger file on disk', async () => {
    // Given: карточка без изоляции, на которой модель записала результат
    const live = cardWith({ isolationMode: 'off' })
    await reportThrough(live, { action: 'record', summary: 'the widget is added' })

    // When: карточка прочитана из файла реестра
    const onDisk = summariesOf(cardOnDisk(live))

    // Then: файл реестра несёт ту же запись
    expect(onDisk).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees every run of the card add its own result', async () => {
    // Given: карточка без изоляции, у которой уже был один прогон с отчётом
    const live = cardWith({ isolationMode: 'off' })
    const first = await startTheRun(live)
    await reportThrough(live, { action: 'record', summary: 'the first run is done' })
    await finishTheRun(live, first)

    // When: карточку запустили ещё раз, и модель записала, что этот прогон произвёл
    const second = await startTheRun(live)
    await reportThrough(live, { action: 'record', summary: 'the second run is done' })
    await finishTheRun(live, second)

    // Then: у карточки две записи, и обе на месте
    expect(summariesOf(card(live))).toEqual(['the first run is done', 'the second run is done'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an update rewrite the text of a recorded result', async () => {
    // Given: карточка без изоляции с одной записью результата
    const live = cardWith({ isolationMode: 'off' })
    const recorded = await reportThrough(live, { action: 'record', summary: 'the widget is added' })
    const resultId = String(recorded.resultId ?? '')

    // When: модель переписала текст этой записи
    await reportThrough(live, { action: 'update', resultId, summary: 'the widget is added twice' })

    // Then: запись несёт новый текст
    expect(summariesOf(card(live))).toEqual(['the widget is added twice'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a delete remove one result from the card', async () => {
    // Given: карточка без изоляции с двумя записями результата
    const live = cardWith({ isolationMode: 'off' })
    const first = await reportThrough(live, { action: 'record', summary: 'the first run is done' })
    await reportThrough(live, { action: 'record', summary: 'the second run is done' })

    // When: модель удалила первую запись
    await reportThrough(live, { action: 'delete', resultId: String(first.resultId ?? '') })

    // Then: у карточки осталась только вторая запись
    expect(summariesOf(card(live))).toEqual(['the second run is done'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a clear empty the whole history of the card', async () => {
    // Given: карточка без изоляции с двумя записями результата
    const live = cardWith({ isolationMode: 'off' })
    await reportThrough(live, { action: 'record', summary: 'the first run is done' })
    await reportThrough(live, { action: 'record', summary: 'the second run is done' })

    // When: модель очистила историю карточки
    await reportThrough(live, { action: 'clear' })

    // Then: у карточки не осталось ни одной записи
    expect(card(live).runResults).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the report a card asks its run for', () => {
  it('operator sees a card that owes a report fail its run with the report-missing code', async () => {
    // Given: карточка, которая требует отчёт
    const live = cardWith({ isolationMode: 'off', reportResults: true })
    const sessionId = await startTheRun(live)

    // When: прогон закончился, а отчёта модель не написала
    await finishTheRun(live, sessionId)

    // Then: прогон провалился именно из-за отчёта
    const execution = card(live).executions.at(-1)
    expect({ result: execution?.result, errorCode: execution?.errorCode })
      .toEqual({ result: 'failed', errorCode: 'report-missing' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card that owes a report keep its column when the report is missing', async () => {
    // Given: карточка, которая требует отчёт
    const live = cardWith({ isolationMode: 'off', reportResults: true })
    const sessionId = await startTheRun(live)

    // When: прогон закончился, а отчёта модель не написала
    await finishTheRun(live, sessionId)

    // Then: карточка осталась в своей колонке — работа не закончена
    expect(card(live).status).toBe('running')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the mark of a missing report on a card that owes one', async () => {
    // Given: карточка, которая требует отчёт
    const live = cardWith({ isolationMode: 'off', reportResults: true })
    const sessionId = await startTheRun(live)

    // When: прогон закончился, а отчёта модель не написала
    await finishTheRun(live, sessionId)

    // Then: карточка говорит, что результата нет
    expect(cardLabels(card(live)).map(mark => mark.key)).toContain('card.label.reportMissing')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card that declined the report never fail for the missing one', async () => {
    // Given: карточка, которая отказалась от отчёта
    const live = cardWith({ isolationMode: 'off', reportResults: false })
    const sessionId = await startTheRun(live)

    // When: прогон закончился, а отчёта модель не писала
    await finishTheRun(live, sessionId)

    // Then: прогон успешен — карточка сама сказала «отчёт не нужен»
    const execution = card(live).executions.at(-1)
    expect({ result: execution?.result, errorCode: execution?.errorCode })
      .toEqual({ result: 'succeeded', errorCode: undefined })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card that wrote its report keep the run successful after the browser mirror', async () => {
    // Given: карточка, которая требует отчёт, и прогон, который отчёт написал
    const live = cardWith({ isolationMode: 'off', reportResults: true })
    const sessionId = await startTheRun(live)
    await reportThrough(live, { action: 'record', summary: 'the widget is added' })

    // When: браузерное зеркало принесло карточку БЕЗ результата, и прогон закончился
    const browserCard = { ...card(live), runResults: undefined, updatedAt: card(live).updatedAt + 1_000 }
    const envelope = parseActionEnvelope({
      requestId: 'browser-import',
      action: { kind: 'import', sourceId: 'browser-1', tasks: [browserCard] },
    })
    if (envelope === undefined) throw new Error('the board refuses the browser document')
    live.ledger.applyRequest('browser-import', envelope.action)
    await finishTheRun(live, sessionId)

    // Then: отчёт написан и уцелел — прогон успешен, а не «нет результата»
    const execution = card(live).executions.at(-1)
    expect({ result: execution?.result, errorCode: execution?.errorCode })
      .toEqual({ result: 'succeeded', errorCode: undefined })
    // And: запись лежит на карточке и в памяти Host, и в файле реестра
    expect({
      memory: summariesOf(card(live)),
      disk: summariesOf(cardOnDisk(live)),
    }).toEqual({
      memory: ['the widget is added'],
      disk: ['the widget is added'],
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the results of a card that outlive their run', () => {
  it('operator sees the result stay on the card after the run settles', async () => {
    // Given: карточка без изоляции, прогон которой записал результат
    const live = cardWith({ isolationMode: 'off' })
    const sessionId = await startTheRun(live)
    await reportThrough(live, { action: 'record', summary: 'the widget is added' })

    // When: прогон закрылся и карточка уехала в свою колонку
    await finishTheRun(live, sessionId)

    // Then: результат остался на карточке и в памяти Host, и в файле реестра
    expect({
      memory: summariesOf(card(live)),
      disk: summariesOf(cardOnDisk(live)),
    }, 'known defect: the results vanish from the card after the run settles').toEqual({
      memory: ['the widget is added'],
      disk: ['the widget is added'],
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the result stay on the card after the review phase merged the branch', async () => {
    // Given: изолированная карточка с авторевью, прогон которой записал результат
    const live = cardWith({ isolationMode: 'worktree', needReview: true, reviewLevel: 'full' })
    const sessionId = await startTheRun(live)
    await reportThrough(live, {
      action: 'record',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
    })
    await finishTheRun(live, sessionId)

    // When: ревьюер одобрил работу, а его сессия закончилась — ветка слилась
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then: результат остался на карточке и в памяти Host, и в файле реестра
    expect({
      memory: summariesOf(card(live)),
      disk: summariesOf(cardOnDisk(live)),
    }, 'known defect: the results vanish from the card after the run settles').toEqual({
      memory: ['the widget is added'],
      disk: ['the widget is added'],
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer sent to the card that holds what the run reported', async () => {
    // Given: изолированная карточка с авторевью, прогон которой записал результат
    const live = cardWith({ isolationMode: 'worktree', needReview: true, reviewLevel: 'full' })
    const sessionId = await startTheRun(live)
    await reportThrough(live, {
      action: 'record',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
    })

    // When: прогон закрылся и доска открыла ревьюера
    await finishTheRun(live, sessionId)

    // Then: бриф ревьюера велит ему прочитать карточку по id, а сводку прогона
    // в бриф НЕ вставляет — ревьюер достаёт её сам из карточки
    const reviewer = live.host.creates.at(-1)
    const brief = live.host.prompts.find(prompt => prompt.sessionId === reviewer?.sessionId)
    expect(brief?.text ?? '').toContain('Start by reading the card itself')
    expect(brief?.text ?? '').toContain('what the run reported')
    expect(brief?.text ?? '').not.toContain('the widget is added')
    expect(card(live).runResults?.map(result => result.summary)).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the result survive a browser import of the card', async () => {
    // Given: карточка, прогон которой записал результат
    const live = cardWith({ isolationMode: 'off' })
    const sessionId = await startTheRun(live)
    await reportThrough(live, { action: 'record', summary: 'the widget is added' })
    await finishTheRun(live, sessionId)

    // When: браузерный документ пришёл и знает карточку, но результата не несёт
    const browserCard = { ...card(live), runResults: undefined, updatedAt: card(live).updatedAt + 1_000 }
    const envelope = parseActionEnvelope({
      requestId: 'browser-import',
      action: { kind: 'import', sourceId: 'browser-1', tasks: [browserCard] },
    })
    if (envelope === undefined) throw new Error('the board refuses the browser document')
    live.ledger.applyRequest('browser-import', envelope.action)

    // Then: история карточки уцелела и в памяти Host, и в файле реестра
    expect({
      memory: summariesOf(card(live)),
      disk: summariesOf(cardOnDisk(live)),
    }, 'known defect: the results vanish from the card after the run settles').toEqual({
      memory: ['the widget is added'],
      disk: ['the widget is added'],
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
