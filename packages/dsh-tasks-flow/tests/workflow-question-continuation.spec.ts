/**
 * Прогон, продолжающий открытый вопрос карточки: кому он принадлежит, где он
 * идёт и куда возвращает карточку.
 *
 * Вопрос, поднятый работой, отвечается работой же: человек читает вопрос,
 * говорит о нём и просит модель либо объяснить, либо сделать. Такой прогон —
 * не работа карточки (`docs/design/2026-12-13-open-questions-redesign.md`), и
 * контракт, который закрепляют эти кейсы, такой:
 *
 * - пока прогон карточки РАБОТАЕТ, ответ отказывает: второго execution на
 *   карточке не открывается;
 * - прогон, остановившийся вопросом (`awaiting-user`), ответ ВБИРАЕТ: второй
 *   прогон не открывается, слова оператора доставляются в ту же сессию;
 * - маршрут `reuse` продолжает сессию, поднявшую вопрос; если её нет — новейшую
 *   рабочую, и тогда промт называет карточку, чтобы её прочитали, а не
 *   пересказывает её промт;
 * - вопрос источника `review` никогда не продолжает сессию ревьюера;
 * - объяснение идёт без гейтов, возвращает карточку в прежнюю колонку, не
 *   проваливается по `report-missing` и не становится итогом карточки;
 * - упавшая сессия ответа тихо возвращает карточку, без красной метки;
 * - инструкция с гейтами на `done` открывает новый цикл: карточка
 *   переизолируется и встаёт в фазу, которую гейты просят.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; стенд — общий
 * (`tests/harness/workflow.ts`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cardOutcome } from '../src/client/board/card-view.ts'
import { latestRunResult } from '../src/core/card-results.ts'
import {
  lastRunFailed,
  phaseColumnOfTask,
  type ExecutionRecord,
  type TaskRecord,
} from '../src/core/tasks.ts'
import { REFUSED_RUNNING } from '../src/core/use-cases/task-question-continuation.ts'
import {
  card,
  cardCheckout,
  cleanup,
  endTheReview,
  lastOpenedSession,
  respond,
  reviewSession,
  reviewWith,
  scenario,
  settle,
  startTheCardRun,
  waitForCard,
  workOnTheCard,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** Открытые сценарии: каждый из них закрывается в конце кейса. */
const open: WorkflowScenario[] = []

/** Счётчик запросов: доска адресует запросы по их id. */
let requests = 0

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * Сценарий без изоляции: работа идёт в чек-ауте проекта.
 * @param reportResults - требует ли карточка отчёт от своих прогонов.
 * @returns сценарий.
 */
function plainCard(reportResults = false): WorkflowScenario {
  const live = scenario({ isolationMode: 'off', reportResults })
  open.push(live)
  return live
}

/**
 * Сценарий с изолированной карточкой: у прогона своя ветка и свой чек-аут.
 * @returns сценарий.
 */
function isolatedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree' })
  open.push(live)
  return live
}

/**
 * Ответить на открытый вопрос карточки, как это делает человек на доске.
 *
 * Ответ идёт через `apply` сервиса, а не стенда: сервис сначала читает сессию
 * прогона, чтобы понять, ждёт ли она ответа, и только потом пишет. Стенд
 * `apply` не ждёт промиса, поэтому вызов делается здесь.
 *
 * @param live - сценарий.
 * @param action - ответ так, как он пришёл бы из окна.
 * @returns что ответил сервис, либо причина отказа.
 */
async function answerQuestion(
  live: WorkflowScenario,
  action: {
    questionId: string
    intent: 'explain' | 'instruction'
    words?: string
    route: 'reuse' | 'new'
    needReview?: boolean
    reviewLevel?: 'manual' | 'light' | 'standard' | 'full'
    testMode?: 'off' | 'manual' | 'auto'
    testAutoFix?: number
  },
): Promise<{ refused?: string }> {
  requests += 1
  // Человеку нужно время: стенд держит часы неподвижными, и прогон ответа,
  // открытый в тот же миг, что и ход прежней работы, прочитал бы тот ход своим.
  live.clock.advance(1_000)
  try {
    await live.service.apply('question-' + live.cardId + '-' + requests, {
      kind: 'question-continuation',
      taskId: live.cardId,
      ...action,
    })
    return {}
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Вопрос, который карточка держит открытым.
 * @param task - карточка, чьи вопросы читаются.
 * @returns вопрос или ошибка, если карточка его не держит.
 */
function openQuestion(task: TaskRecord): { id: string; number: number; text: string } {
  const question = (task.openQuestions ?? []).find(entry => entry.status === 'open')
  if (question === undefined) throw new Error('the card holds no open question')
  return question
}

/**
 * Промты, отправленные в одну сессию.
 * @param live - сценарий.
 * @param sessionId - сессия, чьи промты читаются.
 * @returns тексты в порядке отправки.
 */
function promptsOf(live: WorkflowScenario, sessionId: string): string[] {
  return live.host.prompts.filter(prompt => prompt.sessionId === sessionId).map(prompt => prompt.text)
}

/**
 * Прогнать карточку с вопросом и дождаться её колонки.
 *
 * @param live - сценарий.
 * @param options.question - вопрос, который оставляет прогон.
 * @param options.column - колонка, в которой карточка должна оказаться.
 * @returns карточка в этой колонке.
 */
async function runUntil(
  live: WorkflowScenario,
  options: { question?: string; column?: string; resultId?: string } = {},
): Promise<TaskRecord> {
  const work = await workOnTheCard(live, {
    ...(options.question === undefined ? {} : { openQuestions: [options.question] }),
    ...(options.resultId === undefined ? {} : { resultId: options.resultId }),
  })
  expect(work.sessionId).not.toBe('')
  const settled = card(live)
  if (options.column !== undefined) expect(settled.status).toBe(options.column)
  return settled
}

/**
 * Дождаться прогона, который открыл ответ на вопрос.
 *
 * Доска открывает запись прогона сразу, а сессию привязывает к ней запуском,
 * который идёт следом за записью: кейс, который хочет ответить этому прогону,
 * ждёт привязки, иначе его `turn/end` попадёт в сессию, за которой никто не
 * следит, и карточка останется в `running`.
 *
 * @param live - сценарий.
 * @returns прогон, открытый ответом, с привязанной к нему сессией.
 */
async function waitForAnswerRun(live: WorkflowScenario): Promise<ExecutionRecord & { sessionId: string }> {
  const task = await waitForCard(live, candidate => {
    const run = candidate.executions.at(-1)
    return run !== undefined && run.sessionId !== undefined && run.endedAt === undefined
  })
  const run = task.executions.at(-1)
  if (run?.sessionId === undefined) throw new Error('the answer opened no run')
  return run as ExecutionRecord & { sessionId: string }
}

describe('the answer to an open question of a card', () => {
  it('operator sees a refusal while the card is at work, and no second run of the card', async () => {
    // Given: карточка без изоляции, вопрос которой поднят, а прогон ещё работает
    const live = plainCard()
    await startTheCardRun(live, { openQuestions: ['which format wins?'] })
    const question = openQuestion(card(live))
    const sessionId = card(live).executions[0]?.sessionId
    if (sessionId === undefined) throw new Error('the run opened no session')
    const promptsBefore = promptsOf(live, sessionId).length

    // When: человек отвечает на вопрос
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: доска отказывает и ничего не открывает
    expect(answer.refused).toBe(REFUSED_RUNNING)
    expect(card(live).executions).toHaveLength(1)
    expect(card(live).executions[0]?.endedAt).toBeUndefined()
    expect(promptsOf(live, sessionId)).toHaveLength(promptsBefore)
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the answer of a run that stopped to ask reach the very session that asked', async () => {
    // Given: карточка без изоляции, прогон которой кончился вопросом человеку
    const live = plainCard()
    const work = await startTheCardRun(live, { openQuestions: ['which format wins?'] })
    await respond(live, work.sessionId, 'completed', { text: 'Which of the two report formats is the standard one?' })
    const question = openQuestion(card(live))
    const before = card(live)
    // Прогон ждёт ответа: он остаётся открытым
    expect(before.executions[0]?.endedAt).toBeUndefined()

    // When: человек просит объяснить
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: второй прогон не открылся, а слова оператора ушли в ту же сессию
    expect(answer.refused).toBeUndefined()
    const after = card(live)
    expect(after.executions).toHaveLength(1)
    expect(after.executions[0]?.id).toBe(before.executions[0]?.id)
    expect(after.executions[0]?.continuation).toMatchObject({
      questionId: question.id,
      intent: 'explain',
      absorbed: true,
    })
    const prompts = promptsOf(live, work.sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('Open question #')
    // Блок называет вопрос так, как его держит карточка
    expect(prompts[1]).toContain('which format wins?')
    expect(prompts[1]).toContain('answer-question')
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the route of reuse continue the session that raised the question', async () => {
    // Given: карточка, чей прогон поднял вопрос и закончился
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const raiser = settled.executions.at(-1)?.sessionId
    if (raiser === undefined) throw new Error('the work run opened no session')

    // When: человек просит объяснить в текущей сессии
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: новая сессия не открывается, а прогон ответа идёт в сессии вопроса
    expect(answer.refused).toBeUndefined()
    const continuation = card(live).executions.at(-1)
    expect(continuation?.continuation).toMatchObject({ intent: 'explain', route: 'reuse' })
    expect(continuation?.sessionId).toBe(raiser)
    expect(live.host.creates).toHaveLength(1)
    const prompt = promptsOf(live, raiser).at(-1) ?? ''
    // Сессия держит карточку: блок вопроса — весь промт
    expect(prompt).toContain('Open question #')
    expect(prompt).not.toContain('This run was started from a task card')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the route of reuse fall back to the newest working session, and the card named rather than repeated', async () => {
    // Given: вопрос поднят первым прогоном, а карточку потом гоняли ещё раз
    const live = plainCard()
    const first = await startTheCardRun(live, { openQuestions: ['which format wins?'] })
    await respond(live, first.sessionId, 'completed', { text: 'the widget is added' })
    const question = openQuestion(card(live))
    const second = await runUntil(live, { resultId: 'result-second-' + live.cardId })
    const newest = second.executions.at(-1)?.sessionId
    if (newest === undefined) throw new Error('the second run opened no session')

    // Given: сессия, поднявшая вопрос, умерла
    live.host.sessions.delete(first.sessionId)

    // When: человек просит объяснить в текущей сессии
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: ответ идёт в новейшую рабочую сессию и называет карточку, а не
    // пересказывает её промт
    expect(answer.refused).toBeUndefined()
    const continuation = card(live).executions.at(-1)
    expect(continuation?.sessionId).toBe(newest)
    const prompt = promptsOf(live, newest).at(-1) ?? ''
    expect(prompt).toContain('Open question #')
    expect(prompt).toContain('which format wins?')
    expect(prompt).toContain(live.cardId)
    expect(prompt).toContain('tasks_flow_get')
    // Тело карточки — её собственная работа — в промт ответа не попадает
    expect(prompt).not.toContain('do the work')
    expect(prompt).not.toContain('Report this run on card')
    expect(prompt).not.toContain('Task board instructions for this run')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a question raised by a review never continue the session of the reviewer', async () => {
    // Given: карточка с авторевью, ревьюер которой оставил замечание
    const live = scenario({ isolationMode: 'worktree', needReview: true, reviewLevel: 'full' })
    open.push(live)
    const work = await workOnTheCard(live, { openQuestions: ['which format wins?'] })
    const reviewer = reviewSession(live)
    await reviewWith(live, 'approved', 'the work is good', ['the report is too thin'])
    await endTheReview(live)
    const question = openQuestion(card(live))
    const reviewerPrompts = promptsOf(live, reviewer).length

    // When: человек просит объяснить в текущей сессии
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: ревьюер не продолжается: ответ идёт в рабочую сессию карточки
    expect(answer.refused).toBeUndefined()
    const continuation = card(live).executions.at(-1)
    expect(continuation?.sessionId).not.toBe(reviewer)
    expect(continuation?.sessionId).toBe(work.sessionId)
    expect(promptsOf(live, reviewer)).toHaveLength(reviewerPrompts)
    expect(promptsOf(live, work.sessionId).at(-1) ?? '').toContain('Open question #')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('what an answer does to the card it answers', () => {
  it('operator sees an explanation return the card to its column without a failure', async () => {
    // Given: карточка без изоляции, которая требует отчёт и уже стоит в done
    const live = plainCard(true)
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const workResult = latestRunResult(settled)?.id
    if (workResult === undefined) throw new Error('the work run wrote no result')

    // When: прогон объяснения закончился, не написав отчёта
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    expect(answer.refused).toBeUndefined()
    const run = await waitForAnswerRun(live)
    await respond(live, run.sessionId, 'completed', { text: 'Both formats are read the same way.' })
    const after = card(live)

    // Then: карточка вернулась в свою колонку, а не провалилась
    expect(after.status).toBe('done')
    expect(phaseColumnOfTask(after)).toBe('done')
    expect(after.executions.at(-1)?.result).toBe('succeeded')
    expect(lastRunFailed(after)).toBe(false)
    expect(cardOutcome(after, false).tone).toBe('succeeded')
    // Итогом карточки осталась её работа, а не объяснение
    expect(latestRunResult(after)?.id).toBe(workResult)
    expect(latestRunResult(after)?.summary).toBe('the widget is added')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a crashed answer leave the card quiet, with no red mark on it', async () => {
    // Given: карточка в done, которая просит отчёт от своих прогонов
    const live = plainCard(true)
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    expect(answer.refused).toBeUndefined()

    // When: сессия ответа упала
    const run = await waitForAnswerRun(live)
    await respond(live, run.sessionId, 'error', { text: 'the model broke' })
    const after = card(live)

    // Then: карточка вернулась в прежнюю колонку и не носит метки провала
    expect(after.status).toBe('done')
    expect(after.executions.at(-1)?.result).toBe('failed')
    expect(lastRunFailed(after)).toBe(false)
    // Плашка показывает работу карточки, а не упавший ответ
    const outcome = cardOutcome(after, false)
    expect(outcome.tone).toBe('succeeded')
    expect(outcome.declared).toBe(false)
    expect(outcome.latest?.id).toBe(after.executions[0]?.id)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an instruction with gates put a done card back through the cycle', async () => {
    // Given: изолированная карточка, чья работа уже влита и стоит в done
    const live = isolatedCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)

    // When: человек отдаёт инструкцию и просит ревью и тест этого прогона
    const answer = await answerQuestion(live, {
      questionId: question.id,
      intent: 'instruction',
      words: 'use the first format everywhere',
      route: 'new',
      needReview: true,
      reviewLevel: 'manual',
      testMode: 'manual',
    })
    expect(answer.refused).toBeUndefined()
    const started = card(live).executions.at(-1)
    expect(started?.continuation).toMatchObject({ intent: 'instruction', route: 'new' })
    expect(started?.continuation?.gates).toMatchObject({ needReview: true, testMode: 'manual' })
    // Гейты ответа — разовое перекрытие именно этого прогона
    expect(card(live).runGates).toMatchObject({ needReview: true, reviewLevel: 'manual', testMode: 'manual' })
    const run = await waitForAnswerRun(live)
    // Карточка переизолирована: прогон ответа работает в новом чек-ауте
    const opened = live.host.creates.at(-1)
    expect(opened?.cwd).toBe(cardCheckout(live))
    expect(card(live).isolation?.merge.status).toBe('pending')
    // Слияние прежней работы отменено: у новой изоляции ещё нет своего коммита
    expect(card(live).isolation?.merge.commit).toBeUndefined()

    // When: прогон ответа закончился
    live.repository.writeFile(opened?.cwd ?? live.repository.repo, 'widget.txt', 'the second format\n')
    live.repository.commitAll(opened?.cwd ?? live.repository.repo, 'the answer of the question')
    await respond(live, run.sessionId, 'completed', { text: 'the first format is used everywhere' })
    const after = card(live)

    // Then: карточка встала в фазу, которую просят гейты, а не в done
    expect(after.status).toBe('review')
    expect(phaseColumnOfTask(after)).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator gets a refusal for gates on a card that works without isolation', async () => {
    // Given: карточка без изоляции, в которой открыт вопрос
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const executionsBefore = settled.executions.length

    // When: человек просит ревью прогона ответа
    const answer = await answerQuestion(live, {
      questionId: question.id,
      intent: 'instruction',
      words: 'use the first format everywhere',
      route: 'new',
      needReview: true,
    })
    await settle()

    // Then: доска отказывает и ничего не открывает
    expect(answer.refused).toMatch(/isolation mode/)
    expect(card(live).executions).toHaveLength(executionsBefore)
    expect(card(live).status).toBe('done')
    expect(card(live).runGates).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an explanation close nothing and stay open for the person', async () => {
    // Given: карточка с открытым вопросом
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    expect(answer.refused).toBeUndefined()

    // When: модель объяснила вопрос через инструмент отчёта
    const run = await waitForAnswerRun(live)
    const explanation = await live.service.apply('explain-' + live.cardId, {
      kind: 'report-result',
      taskId: live.cardId,
      operation: 'answer-question',
      questionId: question.id,
      text: 'Both formats are read the same way.',
    })
    await respond(live, run.sessionId, 'completed', { text: 'Both formats are read the same way.' })
    const after = card(live)

    // Then: объяснение легло в историю вопроса, а сам вопрос остался открытым
    expect(explanation.tasks[0]?.openQuestions?.[0]?.entries.at(-1)).toMatchObject({
      author: 'model',
      text: 'Both formats are read the same way.',
    })
    expect(after.openQuestions?.[0]?.status).toBe('open')
    expect(after.status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an instruction write their words on the question they answer', async () => {
    // Given: карточка без изоляции с открытым вопросом
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)

    // When: человек отдаёт инструкцию
    const answer = await answerQuestion(live, {
      questionId: question.id,
      intent: 'instruction',
      words: 'use the first format everywhere',
      route: 'new',
    })
    await settle()

    // Then: слова оператора записаны в историю вопроса, и прогон открыт
    expect(answer.refused).toBeUndefined()
    const entry = card(live).openQuestions?.[0]?.entries.at(-1)
    expect(entry).toMatchObject({ author: 'operator', text: 'use the first format everywhere' })
    const started = card(live).executions.at(-1)
    expect(started?.continuation).toMatchObject({ intent: 'instruction', route: 'new' })
    expect(started?.endedAt).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('what the board tells the run that answers a question', () => {
  it('operator sees an answer in a session that does not hold the card name the card, not repeat its prompt', async () => {
    // Given: карточка без изоляции с открытым вопросом
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)

    // When: человек просит объяснить в НОВОЙ сессии
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'new' })
    await settle()

    // Then: прогон получил блок вопроса и имя карточки, а не её промт
    expect(answer.refused).toBeUndefined()
    const sessionId = lastOpenedSession(live)
    const prompt = promptsOf(live, sessionId).at(-1) ?? ''
    expect(prompt).toContain('Open question #')
    expect(prompt).toContain('which format wins?')
    expect(prompt).toContain(live.cardId)
    expect(prompt).toContain('tasks_flow_get')
    // Задача карточки и обрамление её прогона в ответ не переносятся
    expect(prompt).not.toContain('do the work')
    expect(prompt).not.toContain('Task board instructions for this run')
    // Отчёт от такого прогона доска не ждёт: блок отчёта не ставится
    expect(prompt).not.toContain('Report this run on card')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second answer to the same question cost its own words, not the card prompt again', async () => {
    // Given: карточка с открытым вопросом, отвеченная один раз в новой сессии
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)
    const first = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'new' })
    await settle()
    const firstSession = lastOpenedSession(live)
    const firstPrompt = promptsOf(live, firstSession).at(-1) ?? ''
    // Первый ответ закончен: карточка снова свободна для нового прогона
    await respond(live, firstSession, 'completed', { text: 'the explanation goes like this' })
    await settle()
    const opened = live.host.creates.length

    // When: человек просит объяснить ещё раз, в новой сессии
    const second = await answerQuestion(live, {
      questionId: question.id,
      intent: 'instruction',
      words: 'say it again, shorter',
      route: 'new',
    })
    await settle()

    // Then: второй промт — те же блоки ответа, и ничего из промта карточки
    expect(first.refused).toBeUndefined()
    expect(second.refused).toBeUndefined()
    expect(live.host.creates.length).toBe(opened + 1)
    const prompt = promptsOf(live, lastOpenedSession(live)).at(-1) ?? ''
    expect(prompt).toContain('say it again, shorter')
    expect(prompt).toContain('Open question #')
    expect(prompt).toContain(live.cardId)
    expect(prompt).not.toContain('do the work')
    expect(prompt).not.toContain('Report this run on card')
    expect(prompt).not.toContain('Task board instructions for this run')
    // Первый ответ тоже не был пересказом карточки
    expect(firstPrompt).not.toContain('do the work')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the run that answers a question told to close it, not to write a report', async () => {
    // Given: карточка с открытым вопросом
    const live = plainCard()
    const settled = await runUntil(live, { question: 'which format wins?', column: 'done' })
    const question = openQuestion(settled)

    // When: человек отдаёт инструкцию в новой сессии
    const answer = await answerQuestion(live, {
      questionId: question.id,
      intent: 'instruction',
      words: 'use the first format everywhere',
      route: 'new',
    })
    await settle()

    // Then: промт называет вопрос по id и говорит, как его закрыть
    expect(answer.refused).toBeUndefined()
    const prompt = promptsOf(live, lastOpenedSession(live)).at(-1) ?? ''
    expect(prompt).toContain(question.id)
    expect(prompt).toContain('resolvedQuestions')
    expect(prompt).toContain('use the first format everywhere')
    expect(prompt).not.toContain('Report this run on card')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the answer of a waiting run carry the question alone', async () => {
    // Given: прогон карточки, остановившийся вопросом человеку
    const live = plainCard()
    const work = await startTheCardRun(live, { openQuestions: ['which format wins?'] })
    await respond(live, work.sessionId, 'completed', { text: 'Which of the two formats is the standard one?' })
    const question = openQuestion(card(live))

    // When: человек просит объяснить
    const answer = await answerQuestion(live, { questionId: question.id, intent: 'explain', route: 'reuse' })
    await settle()

    // Then: доставленный текст — блок вопроса, без повторения карточки
    expect(answer.refused).toBeUndefined()
    const delivered = promptsOf(live, work.sessionId).at(-1) ?? ''
    expect(delivered).toContain('Open question #')
    expect(delivered).toContain('which format wins?')
    expect(delivered).not.toContain('This run was started from a task card')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
