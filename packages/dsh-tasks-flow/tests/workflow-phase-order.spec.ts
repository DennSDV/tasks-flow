/**
 * Порядок фаз карточки и колонка, в которой она ждёт.
 *
 * Колонка карточки — это не запись о том, что с карточкой уже случилось, а
 * место, где она ждёт той фазы, в которой находится сейчас. Фаза читается из
 * гейтов самой карточки и из состояния её слияния, а порядок фаз жёсткий:
 * ревью → слияние → тест.
 *
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/features/test-review-gates.md` и `docs/features/card-phase-interface.md`:
 *
 * - колонка выводится из фазы по правилу «ревью → мердж → тест»
 *   (`phaseColumn` в `src/core/card-phase.ts`), а не хранится отдельно;
 * - ручной этап держит карточку в колонке своего этапа до подтверждения
 *   человеком; автоматический этап двигает карточку сама;
 * - провал не попадает в гейт-колонку: неудачное выполнение оставляет
 *   карточку в `running`;
 * - два гейта — одна последовательность: карточка проходит фазы по очереди;
 * - кнопка «Одобрить» активна только там, где карточка действительно ждёт
 *   человека: в ручном этапе или после провалившегося прогона;
 * - метки фазы вычисляются на лету и ничего не хранят.
 *
 * Известные дефекты, которые этот файл держит на виду, названы в самих
 * ожиданиях, а не пропущены:
 *
 * 1. «auto gates never fire for a card without isolation, so the card parks
 *    forever» — авто-гейты не запускались у карточки без изоляции: карточка
 *    стояла в «Ревью»/«Тест» вечно, без сессии, без вердикта и без метки.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; стенд — общий
 * (`tests/harness/workflow.ts`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { confirmPhaseOf, humanPhaseOf } from '../src/core/card-phase.ts'
import {
  apply,
  card,
  cleanup,
  endTheReview,
  endTheTest,
  respond,
  review,
  scenario,
  settle,
  verify,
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
 * Сценарий с карточкой, у которой заданы гейты.
 * @param options - как устроена карточка.
 * @returns сценарий.
 */
function cardWith(options: {
  isolationMode: 'worktree' | 'off'
  needReview?: boolean
  needReviewMode?: 'auto' | 'manual'
  needTest?: boolean
  needTestMode?: 'auto' | 'manual'
  reportResults?: boolean
}): WorkflowScenario {
  const live = scenario(options)
  open.push(live)
  return live
}

/** Счётчик подтверждений: у каждого подтверждения свой идентификатор записи. */
let approvals = 0

/**
 * Подтвердить фазу, в которой карточка ждёт человека.
 *
 * Подтверждение — действие доски, и оно возвращает обещанный снимок, поэтому
 * кейс ждёт его: следующий шаг читает уже применённое состояние карточки.
 *
 * @param live - сценарий.
 */
async function approveThePhase(live: WorkflowScenario): Promise<void> {
  approvals += 1
  await live.service.apply('approve-' + live.cardId + '-' + approvals, { kind: 'approve-phase', taskId: live.cardId })
}

describe('the column a card waits in', () => {
  it('operator sees a card that owes no phase finish in the done column', async () => {
    // Given: карточка без гейтов, работа которой закончилась
    const live = cardWith({ isolationMode: 'off' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const column = card(live).status

    // Then: карточке нечего ждать, и она в колонке «Готово»
    expect(column).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card with a manual review gate wait in the review column', async () => {
    // Given: карточка без изоляции, у которой ревью ведёт человек
    const live = cardWith({ isolationMode: 'off', needReview: true, needReviewMode: 'manual' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const column = card(live).status

    // Then: карточка ждёт человека в колонке своего этапа
    expect(column).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an isolated card with a manual review gate wait in the review column', async () => {
    // Given: изолированная карточка, у которой ревью ведёт человек
    const live = cardWith({ isolationMode: 'worktree', needReview: true, needReviewMode: 'manual' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const column = card(live).status
    const merge = card(live).isolation?.merge.status

    // Then: карточка ждёт человека в колонке «Ревью» — ревью идёт до слияния
    expect(column).toBe('review')
    // And: работа ещё не в базовой ветке — слияние ждёт подтверждения человека
    expect(merge).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the merge of an isolated card happen after the manual review is confirmed', async () => {
    // Given: изолированная карточка, у которой ревью ведёт человек
    const live = cardWith({ isolationMode: 'worktree', needReview: true, needReviewMode: 'manual' })
    await workOnTheCard(live)

    // When: человек подтвердил ревью
    await approveThePhase(live)

    // Then: работа слита в базовую ветку, и карточка ушла из «Ревью»
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card without isolation with a manual test gate wait in the test column', async () => {
    // Given: карточка без изоляции, у которой тест ведёт человек
    const live = cardWith({ isolationMode: 'off', needTest: true, needTestMode: 'manual' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const column = card(live).status

    // Then: карточка ждёт человека в колонке «Тест»
    expect(column).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an isolated card with a manual test gate wait in the test column', async () => {
    // Given: изолированная карточка, у которой тест ведёт человек
    const live = cardWith({ isolationMode: 'worktree', needTest: true, needTestMode: 'manual' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const column = card(live).status

    // Then: работа уже слита, и карточка ждёт человека в колонке «Тест»
    expect(column).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a failed run keep the card in the running column', async () => {
    // Given: карточка, прогон которой провалился
    const live = cardWith({ isolationMode: 'worktree' })
    await workOnTheCard(live, { outcome: 'error' })

    // When: карточка посмотрена на доске
    const column = card(live).status

    // Then: работа не закончена — карточка остаётся в работе
    expect(column).toBe('running')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a failed run leave the merge of the card unstarted', async () => {
    // Given: карточка, прогон которой провалился
    const live = cardWith({ isolationMode: 'worktree' })
    await workOnTheCard(live, { outcome: 'error' })

    // When: карточка посмотрена на доске
    const merge = card(live).isolation?.merge.status

    // Then: слияние не начиналось — работа осталась на ветке карточки
    expect(merge).toBe('skipped')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the order of the phases', () => {
  it('operator sees a card walk through review, merge and test into done', async () => {
    // Given: изолированная карточка с авторевью и автотестом
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
    await workOnTheCard(live)
    const walk = [{ column: card(live).status, merge: card(live).isolation?.merge.status }]

    // When: ревьюер одобрил работу и закончил сессию
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)
    walk.push({ column: card(live).status, merge: card(live).isolation?.merge.status })

    // And: тестировщик провёл проект и закончил сессию
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)
    walk.push({ column: card(live).status, merge: card(live).isolation?.merge.status })

    // Then: карточка прошла фазы по порядку — ревью, потом слияние, потом тест
    expect(walk).toEqual([
      { column: 'review', merge: 'pending' },
      { column: 'test', merge: 'merged' },
      { column: 'done', merge: 'merged' },
    ])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees two manual gates pass one after another', async () => {
    // Given: карточка без изоляции, у которой ревью и тест ведёт человек
    const live = cardWith({
      isolationMode: 'off',
      needReview: true,
      needReviewMode: 'manual',
      needTest: true,
      needTestMode: 'manual',
    })
    await workOnTheCard(live)
    const columns = [card(live).status]

    // When: человек подтвердил ревью
    await approveThePhase(live)
    columns.push(card(live).status)

    // And: человек подтвердил тест
    await approveThePhase(live)
    columns.push(card(live).status)

    // Then: карточка прошла оба этапа по очереди и закрылась
    expect(columns).toEqual(['review', 'test', 'done'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card without isolation finish on its own with automatic gates', async () => {
    // Given: карточка без изоляции с авторевью и автотестом
    const live = cardWith({
      isolationMode: 'off',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
    await workOnTheCard(live)

    // When: ревьюер одобрил работу и закончил сессию
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // And: тестировщик провёл проект и закончил сессию
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then: карточка дошла до «Готово» сама — авто-гейты работают и без изоляции
    expect(
      card(live).status,
      'known defect: auto gates never fire for a card without isolation, so the card parks forever',
    ).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a failed project test keep the card in the test column', async () => {
    // Given: изолированная карточка с авторевью и автотестом
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // When: тестировщик завалил проект и закончил сессию
    await verify(live, false, 'the widget has no test', ['the unit test'])
    await endTheTest(live)

    // Then: карточка остаётся в «Тесте» — решение принимает человек
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the approval of the phase', () => {
  it('operator sees a manual stage waiting to be confirmed', async () => {
    // Given: карточка без изоляции, у которой ревью ведёт человек
    const live = cardWith({ isolationMode: 'off', needReview: true, needReviewMode: 'manual' })
    await workOnTheCard(live)

    // When: фаза карточки выведена
    const phase = confirmPhaseOf(card(live))

    // Then: человек может подтвердить ревью — кнопка «Одобрить» активна
    expect(phase).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an automatic stage with nothing to confirm', async () => {
    // Given: изолированная карточка, у которой тест ведёт доска и тест провалился
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)
    await verify(live, false, 'the widget has no test', ['the unit test'])
    await endTheTest(live)

    // When: фаза карточки выведена
    const phases = { waiting: humanPhaseOf(card(live)), confirmable: confirmPhaseOf(card(live)) }

    // Then: карточка ждёт человека, но подтверждать ему нечего — этап ведёт доска
    expect(phases).toEqual({ waiting: 'test', confirmable: undefined })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a failed run waiting to be confirmed', async () => {
    // Given: карточка, прогон которой провалился
    const live = cardWith({ isolationMode: 'worktree' })
    await workOnTheCard(live, { outcome: 'error' })

    // When: фаза карточки выведена
    const phase = confirmPhaseOf(card(live))

    // Then: человек может подтвердить провал — кнопка «Одобрить» активна
    expect(phase).toBe('failed-run')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the marks of the phase', () => {
  it('operator sees the mark of a failed run computed and not stored', async () => {
    // Given: карточка, прогон которой провалился
    const live = cardWith({ isolationMode: 'worktree' })
    await workOnTheCard(live, { outcome: 'error' })

    // When: карточка посмотрена на доске
    const seen = { marks: cardLabels(card(live)).map(mark => mark.key), stored: 'labels' in card(live) }

    // Then: метка «прогон упал» вычислена на лету и в карточке не хранится
    expect(seen).toEqual({ marks: ['card.label.runFailed'], stored: false })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the mark of a rejected review', async () => {
    // Given: изолированная карточка, которую отклонили во втором раунде
    const live = cardWith({ isolationMode: 'worktree', needReview: true, needReviewMode: 'auto' })
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await respond(live, work.sessionId, 'completed', { text: 'the widget has a test now' })
    await review(live, false, 'the widget still has no test')
    await endTheReview(live)

    // When: карточка посмотрена на доске
    const marks = cardLabels(card(live)).map(mark => mark.key)

    // Then: карточка говорит, что ревью отклонило
    expect(marks).toContain('card.label.reviewRejected')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the mark of a failed test', async () => {
    // Given: изолированная карточка, у которой тест провалился
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
    })
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)
    await verify(live, false, 'the widget has no test', ['the unit test'])
    await endTheTest(live)

    // When: карточка посмотрена на доске
    const marks = cardLabels(card(live)).map(mark => mark.key)

    // Then: карточка говорит, что тест завален
    expect(marks).toContain('card.label.testFailed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the mark of a missing report', async () => {
    // Given: карточка, которая просит отчёт, а прогон отчёт не написал
    const live = cardWith({ isolationMode: 'off', reportResults: true })
    apply(live, { kind: 'run', taskId: live.cardId })
    await settle()
    const sessionId = card(live).executions.at(-1)?.sessionId
    if (sessionId === undefined) throw new Error('the card run opened no session')

    // When: сессия работы закончилась без отчёта
    await respond(live, sessionId, 'completed', { text: 'the widget is added' })

    // Then: карточка говорит, что отчёта нет
    expect(cardLabels(card(live)).map(mark => mark.key)).toContain('card.label.reportMissing')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
