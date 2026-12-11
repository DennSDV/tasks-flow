/**
 * Персистентность доски: что переживает перезапуск Host.
 *
 * Реестр Host — единственный источник истины (`docs/features/host-registry.md`):
 * `$DSH_HOME/tasks-flow/ledger-v2.json`, схема v18, атомарная запись, миграции
 * без потерь. Всё, что доска знает о карточке, живёт в этом файле: её гейты,
 * её изоляция, результаты её прогонов, вердикты её фаз. Перезапуск Host не
 * имеет права это отнять: доска возвращается к тому же файлу и обязана найти
 * в нём ту же карточку — с теми же гейтами, той же изоляцией, теми же
 * результатами и тем же вердиктом фазы.
 *
 * Второй путь, который может коснуться карточки, — импорт из браузера
 * (`docs/features/browser-import.md`): он СЛИВАЕТ карточку, а не заменяет её,
 * поэтому результаты прогонов и запись об изоляции, которые написал Host,
 * переживают импорт.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; стенд — общий
 * (`tests/harness/workflow.ts`), второго стенда не строилось.
 *
 * Известный дефект назван в ожидании кейса, а не пропущен: «a phase session
 * lost across a Host restart leaves the card pending for ever» — потерянная
 * сессия фазы оставляла карточку ждать вечно, без движения и без метки.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { reviewVerdictOf } from '../src/core/card-phase.ts'
import type { TaskRecord } from '../src/core/tasks.ts'
import { parseActionEnvelope, TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'
import {
  card,
  cleanup,
  endTheReview,
  poll,
  restart,
  review,
  scenario,
  waitForCard,
  workOnTheCard,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** Открытые сценарии: каждый из них закрывается в конце кейса. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * Сценарий с одной карточкой, у которой заданы оба гейта фазового воркфлоу.
 *
 * Тест доски у такого сценария красный: скрипт пишет отчёт с провалившейся
 * проверкой, поэтому после одобренного ревью карточка останавливается в
 * «Тесте» — ровно там, где перезапуск Host её и застаёт.
 *
 * @returns сценарий.
 */
function gatedCard(): WorkflowScenario {
  const live = scenario({
    title: 'Add the widget',
    prompt: 'Add the widget to the project and report what the run produced',
    isolationMode: 'worktree',
    needReview: true,
    needReviewMode: 'auto',
    needTest: true,
    needTestMode: 'auto',
    boardTest: {
      command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'board\', status: \'failed\' }] }))"',
    },
  })
  open.push(live)
  return live
}

/**
 * Документ реестра, как его лежит файл на диске.
 * @param live - сценарий.
 * @returns разобранный документ реестра.
 */
function documentOnDisk(live: WorkflowScenario): { schemaVersion?: number; revision?: number; tasks?: TaskRecord[] } {
  return JSON.parse(readFileSync(live.sandbox.ledgerFile, 'utf8')) as {
    schemaVersion?: number
    revision?: number
    tasks?: TaskRecord[]
  }
}

/**
 * Карточка так, как её держит файл реестра на диске.
 * @param live - сценарий.
 * @returns карточка из файла реестра.
 */
function cardOnDisk(live: WorkflowScenario): TaskRecord {
  const stored = documentOnDisk(live).tasks?.find(task => task.id === live.cardId)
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

/** Счётчик импортов: каждый импорт — свой запрос доски. */
let imports = 0

/**
 * Импортировать браузерный документ в доску, как это делает браузер.
 * @param live - сценарий.
 * @param sourceId - источник документа; импорт одного источника принимается один раз.
 * @param tasks - карточки, которые несёт документ.
 */
function importBrowserDocument(live: WorkflowScenario, sourceId: string, tasks: TaskRecord[]): void {
  imports += 1
  const requestId = 'browser-import-' + String(imports)
  const envelope = parseActionEnvelope({
    requestId,
    action: { kind: 'import', sourceId, tasks },
  })
  if (envelope === undefined) throw new Error('the board refuses the browser document')
  live.ledger.applyRequest(requestId, envelope.action)
}

describe('the registry of the board', () => {
  it('operator sees the ledger file carry the card the Host holds in memory', () => {
    // Given: доска, на которой лежит карточка
    const live = gatedCard()

    // When: оператор читает файл реестра на диске
    const onDisk = cardOnDisk(live)

    // Then: файл несёт ровно ту карточку, которую доска держит в памяти
    expect(onDisk).toEqual(card(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the ledger file carry the current schema of the registry', () => {
    // Given: доска, которая записала карточку
    const live = gatedCard()

    // When: оператор читает заголовок файла реестра
    const document = documentOnDisk(live)

    // Then: файл несёт текущую схему реестра
    expect(document.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees every write of the board raise the revision of the ledger file', () => {
    // Given: доска, которая записала карточку
    const live = gatedCard()
    const before = documentOnDisk(live).revision ?? 0

    // When: доска пишет ещё одну карточку
    live.ledger.applyRequest('another-card', {
      kind: 'create',
      id: 'card-2',
      input: { title: 'Write the release notes', description: '', prompt: 'Write the release notes of the current version' },
    })

    // Then: ревизия файла выросла — запись не прошла мимо счётчика
    expect(documentOnDisk(live).revision ?? 0).toBeGreaterThan(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('what a card keeps across a Host restart', () => {
  it('operator sees the gates of the card after the Host restarted', async () => {
    // Given: карточка с обоими гейтами фазового воркфлоу
    const live = gatedCard()
    await workOnTheCard(live)

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: карточка помнит свои гейты
    expect({
      needReview: card(live).needReview,
      needReviewMode: card(live).needReviewMode,
      needTest: card(live).needTest,
      needTestMode: card(live).needTestMode,
    }).toEqual({
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the isolation of the card after the Host restarted', async () => {
    // Given: изолированная карточка, чья работа уже идёт в своём каталоге
    const live = gatedCard()
    await workOnTheCard(live)
    const isolation = card(live).isolation
    if (isolation === undefined) throw new Error('the card carries no isolation record')

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: карточка помнит, где и на какой ветке шла её работа
    expect({
      branch: card(live).isolation?.branch,
      baseBranch: card(live).isolation?.baseBranch,
      worktreePath: card(live).isolation?.worktreePath,
    }).toEqual({
      branch: isolation.branch,
      baseBranch: isolation.baseBranch,
      worktreePath: isolation.worktreePath,
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the run results of the card after the Host restarted', async () => {
    // Given: карточка, прогон которой записал свой результат
    const live = gatedCard()
    await workOnTheCard(live)

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: результат прогона остался на карточке
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the phase verdict of the card after the Host restarted', async () => {
    // Given: карточка, у которой ревьюер записал свой вердикт
    const live = gatedCard()
    await workOnTheCard(live)
    const verdict = reviewVerdictOf(card(live))
    if (verdict === undefined) throw new Error('the card carries no review verdict')

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: вердикт фазы остался на карточке и всё ещё ждёт конца сессии
    expect(reviewVerdictOf(card(live))).toMatchObject({
      status: verdict.status,
      round: verdict.round,
      sessionId: verdict.sessionId,
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the column of the card after the Host restarted', async () => {
    // Given: карточка, дошедшая до фазы ревью
    const live = gatedCard()
    await workOnTheCard(live)

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: карточка стоит в той же колонке, в какой стояла
    expect(card(live).status).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the ledger file hold the same card after the Host restarted', async () => {
    // Given: карточка с гейтами, изоляцией, результатами и вердиктом фазы
    const live = gatedCard()
    await workOnTheCard(live)

    // When: Host перезапускается поверх того же файла реестра
    restart(live)

    // Then: файл реестра на диске и память Host держат одну и ту же карточку
    expect(cardOnDisk(live)).toEqual(card(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('what a browser import does to a card', () => {
  it('operator sees a browser import keep the run results of the card', async () => {
    // Given: карточка, прогон которой записал свой результат
    const live = gatedCard()
    await workOnTheCard(live)

    // When: приходит браузерный документ, который знает карточку, но результата не несёт
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      runResults: undefined,
      updatedAt: card(live).updatedAt + 1_000,
    }])

    // Then: результат прогона остался на карточке
    expect(
      summariesOf(card(live)),
      'known defect: a browser import dropped the run results of the card',
    ).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a browser import keep the isolation of the card', async () => {
    // Given: изолированная карточка, чья работа идёт в своём каталоге
    const live = gatedCard()
    await workOnTheCard(live)
    const branch = card(live).isolation?.branch ?? ''

    // When: приходит браузерный документ без записи об изоляции
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      isolation: undefined,
      updatedAt: card(live).updatedAt + 1_000,
    }])

    // Then: карточка помнит, где шла её работа — запись об изоляции пишет Host
    expect(card(live).isolation?.branch ?? '').toBe(branch)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a browser import keep the gates of the card', async () => {
    // Given: карточка с обоими гейтами фазового воркфлоу
    const live = gatedCard()

    // When: приходит браузерный документ с этой карточкой
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      updatedAt: card(live).updatedAt + 1_000,
    }])

    // Then: гейты карточки пережили импорт
    expect({
      needReview: card(live).needReview,
      needReviewMode: card(live).needReviewMode,
      needTest: card(live).needTest,
      needTestMode: card(live).needTestMode,
    }).toEqual({
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second import of the same browser document change nothing', async () => {
    // Given: карточка, которую уже принёс браузерный документ
    const live = gatedCard()
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      title: 'Add the widget',
      updatedAt: card(live).updatedAt + 1_000,
    }])

    // When: тот же документ приходит второй раз и несёт другое название
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      title: 'A title from an old backup',
      updatedAt: card(live).updatedAt + 2_000,
    }])

    // Then: импорт одноразовый — второй документ того же источника не тронул карточку
    expect(card(live).title).toBe('Add the widget')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a browser import leave the cards it does not mention alone', () => {
    // Given: доска с двумя карточками
    const live = gatedCard()
    live.ledger.applyRequest('another-card', {
      kind: 'create',
      id: 'card-2',
      input: { title: 'Write the release notes', description: '', prompt: 'Write the release notes of the current version' },
    })

    // When: приходит браузерный документ, который знает только первую карточку
    importBrowserDocument(live, 'browser-1', [{
      ...card(live),
      updatedAt: card(live).updatedAt + 1_000,
    }])

    // Then: чужая для документа карточка осталась как была
    expect(live.ledger.getTask('card-2')?.title).toBe('Write the release notes')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the phase session a Host restart loses', () => {
  it('operator sees a phase session lost across a Host restart not leave the card pending for ever', async () => {
    // Given: карточка, чья сессия ревьюера потеряна
    const live = gatedCard()
    await workOnTheCard(live)
    const reviewer = reviewVerdictOf(card(live))?.sessionId
    if (reviewer === undefined) throw new Error('the card carries no reviewer session')
    live.host.sessions.delete(reviewer)

    // When: Host перезапускается поверх того же файла реестра
    restart(live)
    await poll(live)

    // Then: фаза кончилась названным состоянием, а не вечным ожиданием
    expect(
      {
        verdict: reviewVerdictOf(card(live))?.status,
        named: cardLabels(card(live)).some(label => label.key === 'card.label.reviewCrashed'),
      },
      'known defect: a phase session lost across a Host restart leaves the card pending for ever',
    ).toEqual({ verdict: 'crashed', named: true })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card whose test came out red wait in the test column across a Host restart', async () => {
    // Given: карточка, чей тест доски красный и чья ветка не слита
    const live = gatedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)
    const waiting = await waitForCard(live, task => task.testResult?.outcome === 'failed')

    // When: Host перезапускается поверх того же файла реестра
    restart(live)
    await poll(live)

    // Then: карточка остаётся там же, где ждала: тест красный, слияния нет,
    // красная метка на месте — ни шага назад, ни шага вперёд сам собой
    expect(card(live).status).toBe('test')
    expect(card(live).testResult?.outcome).toBe('failed')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(cardLabels(card(live)).some(label => label.key === 'card.label.testFailed')).toBe(true)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a phase session that survived the Host restart keep waiting', async () => {
    // Given: карточка, чья сессия ревьюера жива
    const live = gatedCard()
    await workOnTheCard(live)
    const reviewer = reviewVerdictOf(card(live))?.sessionId
    if (reviewer === undefined) throw new Error('the card carries no reviewer session')

    // When: Host перезапускается поверх того же файла реестра
    restart(live)
    await poll(live)

    // Then: доска снова смотрит на живую сессию и не concludes фазу сам
    expect(reviewVerdictOf(card(live))?.status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
