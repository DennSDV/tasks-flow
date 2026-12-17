/**
 * Автоматическое ревью карточки: вердикт, отказ, молчание, одобрение.
 *
 * Ревью ведёт доска, когда у карточки включён гейт ревью и его режим —
 * `auto`. Ревьюер — отдельная сессия с чистым контекстом: она открывается в
 * каталоге карточки, с правом `read-only`, и судит чужую работу по брифу, а не
 * продолжает сессию, в которой работа делалась. Вердикт приходит структурно —
 * вызовом `tasks_flow_review`; текст в переписке вердиктом не считается.
 *
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/features/review.md`:
 *
 * - слияние откладывается до вердикта: ветка карточки ждёт, базовая ветка
 *   не тронута, карточка стоит в колонке «Ревью»;
 * - ревьюер — отдельная сессия, `read-only`, в каталоге карточки;
 * - вердикт только структурный; молчание — это `silent`, а не одобрение;
 * - отклонение отправляет работу назад ровно один раз и в той же сессии, где
 *   работа делалась, и после доработки карточка ревьюится снова;
 * - второе отклонение финально: карточка остаётся в «Ревью» человеку;
 * - одобрение сливает ветку карточки в базовую и двигает карточку дальше;
 * - бриф ревьюера несёт базовую ветку, ветку карточки, диф и результаты
 *   прогона.
 *
 * Два известных дефекта, которые этот файл держит на виду, названы в самих
 * кейсах, а не пропущены:
 *
 * 1. «verdict applied before the reviewer session ends» — вердикт применялся в
 *    момент вызова инструмента: карточка объявляла «ревью пройдено», пока
 *    ревьюер ещё работал, а каталог карточки удалялся под живой сессией;
 * 2. «no auto review without isolation» — авторевью не запускалось у карточки
 *    без изоляции: карточка вставала в колонку «Ревью» без ревьюера, без
 *    вердикта и без метки.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом.
 */
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { humanPhaseOf, reviewVerdictOf } from '../src/core/card-phase.ts'
import { cardLabels } from '../src/client/board/card-view.ts'
import {
  card,
  cardCheckout,
  cleanup,
  endTheReview,
  operatorCheckout,
  poll,
  respond,
  restart,
  review,
  reviewSession,
  reviewWith,
  scenario,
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
 * Сценарий с карточкой, у которой изоляция есть и ревью ведёт доска.
 * @returns сценарий.
 */
function reviewedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree', needReview: true, reviewLevel: 'full' })
  open.push(live)
  return live
}

/**
 * Сценарий с карточкой без изоляции: её работа идёт в чек-ауте проекта, и
 * ревью всё равно ведёт доска.
 * @returns сценарий.
 */
function plainCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'off', needReview: true, reviewLevel: 'full' })
  open.push(live)
  return live
}

/**
 * Вердикт, который карточка несёт сейчас.
 * @param live - сценарий.
 * @returns вердикт карточки.
 */
function verdict(live: WorkflowScenario): { status: string; round: number; decision?: string; reason: string } {
  const found = reviewVerdictOf(card(live))
  if (found === undefined) throw new Error('the card carries no review verdict')
  return found
}

/**
 * Бриф, который ревьюер прочитал.
 * @param live - сценарий.
 * @returns текст промта ревьюера.
 */
function reviewerBrief(live: WorkflowScenario): string {
  const first = live.host.prompts.find(prompt => prompt.sessionId === reviewSession(live))
  if (first === undefined) throw new Error('the reviewer read no brief')
  return first.text
}

/**
 * Промты, которые доска отправила в сессию работы карточки.
 * @param live - сценарий.
 * @param sessionId - сессия работы.
 * @returns тексты промтов в порядке отправки.
 */
function workPrompts(live: WorkflowScenario, sessionId: string): string[] {
  return live.host.prompts.filter(prompt => prompt.sessionId === sessionId).map(prompt => prompt.text)
}

describe('the automatic review of a card', () => {
  it('operator sees the branch of the card held back from the base branch until the review speaks', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: доска посмотрела на карточку после прогона
    await respond(live, reviewSession(live), 'completed', { text: 'the review is over' })

    // Then: слияние ждёт вердикта — ветка карточки ещё не в базовой ветке
    expect(card(live).isolation?.merge.status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the base branch carry none of the work while the review is pending', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: ревьюер ещё судит работу
    reviewerBrief(live)

    // Then: в базовой ветке нет ни одного файла работы карточки
    expect(live.repository.readOn('main', 'widget.txt')).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait in the review column while its review runs', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const record = card(live)

    // Then: карточка ждёт в колонке «Ревью» — фазы идут как ревью, слияние, тест
    expect(record.status).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer open in the checkout of the card', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: доска открыла сессию ревьюера
    const launch = live.host.creates.find(create => create.sessionId === reviewSession(live))

    // Then: ревьюер открыт в каталоге карточки — там, где лежит его работа
    expect(launch?.cwd).toBe(cardCheckout(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer run in a session that never saw the work being written', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    const work = await workOnTheCard(live)

    // When: доска открыла сессию ревьюера
    const reviewer = reviewSession(live)

    // Then: это другая сессия — ревьюер не продолжает сессию работы
    expect(reviewer).not.toBe(work.sessionId)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer pinned read-only', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: доска открыла сессию ревьюера
    const reviewer = reviewSession(live)

    // Then: ревьюеру выдан только чтение — он судит чужую работу, а не пишет её
    expect(live.commands.commands.find(command => command.sessionId === reviewer)?.line).toBe('/permission read-only')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the review brief name the card it judges, and nothing of the change', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: ревьюер прочитал свой бриф
    const brief = reviewerBrief(live)

    // Then: в брифе назван id карточки, раунд ревью и инструкция ревьюверу
    expect(brief).toContain('Card: card-1.')
    expect(brief).toContain('review round 1')
    // And: ни базовой ветки, ни ветки карточки, ни дифа, ни имён файлов, ни
    // отчёта прогона в брифе нет — всё это ревьюер читает сам через инструменты
    // доски по id карточки
    expect(brief).not.toContain('base branch (where the work will be merged)')
    expect(brief).not.toContain('card branch (where the work lives)')
    expect(brief).not.toContain('widget.txt')
    expect(brief).not.toContain('the work of the card')
    expect(brief).not.toContain('the widget is added')
    // And: про инструменты в брифе не сказано ничего — ограничение делает
    // список инструментов сессии, а не предложение, которое можно игнорировать
    expect(brief).not.toContain('Your only tool')
    expect(brief).not.toContain('You may not read files')
    // And: бриф остаётся в порядке единиц тысяч символов
    expect(brief.length).toBeLessThan(4000)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a review that only speaks its verdict in prose counted as no verdict at all', async () => {
    // Given: ревьюер, который не вызвал инструмент ревью
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: ревьюер закончил сессию словами «всё хорошо»
    await respond(live, reviewSession(live), 'completed', { text: 'the work looks good to me, I approve it' })

    // Then: доска записала молчание, а не одобрение
    expect(verdict(live).status).toBe('silent')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a silent reviewer never approve the work', async () => {
    // Given: ревьюер, который не вызвал инструмент ревью
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: ревьюер закончил сессию молча
    await respond(live, reviewSession(live), 'completed', { text: 'the review is over' })

    // Then: работа не слита — молчание не одобрение
    expect(card(live).isolation?.merge.status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card claim no approval while the reviewer session is still running', async () => {
    // Given: карточка, ревьюер которой вынес вердикт, но ещё не закончил сессию
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: ревьюер вызвал инструмент ревью и одобрил работу
    await review(live, true, 'the widget does what the card asked')

    // Then: вердикт записан, но не применён — применяет его конец сессии
    // (известный дефект «verdict applied before the reviewer session ends»:
    // вердикт применялся в момент вызова, и карточка объявляла «ревью пройдено»)
    expect(verdict(live).status, 'known defect: verdict applied before the reviewer session ends').toBe('recorded')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the checkout of the card stay alive while its reviewer runs', async () => {
    // Given: карточка, ревьюер которой вынес вердикт, но ещё не закончил сессию
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the isolated card has no checkout')

    // When: карточка посмотрена на доске
    const alive = existsSync(checkout)

    // Then: каталог карточки на месте — под живым ревьюером его не удаляют
    // (известный дефект «verdict applied before the reviewer session ends»:
    // одобрение удаляло каталог из-под работающего ревьюера)
    expect(alive, 'known defect: verdict applied before the reviewer session ends').toBe(true)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a rejection send the work back into the session the work was made in', async () => {
    // Given: карточка, работу которой отклонили
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: доработка пошла в ту же сессию, где работа делалась
    expect(card(live).executions.at(-1)?.sessionId).toBe(work.sessionId)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the work sent back exactly once', async () => {
    // Given: карточка, работу которой отклонили
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: сессия работы получила ровно одну доработку, а не две
    expect(workPrompts(live, work.sessionId)).toHaveLength(2)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the rework reach the work session with the finding of the reviewer', async () => {
    // Given: карточка, работу которой отклонили
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: в доработке дошла причина отказа
    expect(workPrompts(live, work.sessionId)[1]).toContain('the widget has no test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the rework carry the review comments without the prompt of the first step', async () => {
    // Given: карточка, работу которой отклонили
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: в доработке есть причина отказа
    const prompts = workPrompts(live, work.sessionId)
    const rework = prompts[1]
    expect(rework).toContain('the widget has no test')
    // And: текст первого шага в неё не попал — второй шаг не читает задание
    // карточки второй раз
    expect(rework).not.toContain(prompts[0].split('\n')[0])
    // And: и никакого его фрагмента в промте нет
    expect(rework).not.toContain('the card\'s own task is above')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card reviewed a second time after the rework', async () => {
    // Given: карточка, работу которой отклонили и доработали
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)

    // When: доработанная работа закончилась вторым прогоном
    await respond(live, work.sessionId, 'completed', { text: 'the widget has a test now' })

    // Then: карточка ревьюится снова — это второй раунд
    expect(verdict(live).round).toBe(2)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second rejection leave the card waiting for a person', async () => {
    // Given: карточка, которую отклонили и доработали в первом раунде
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await respond(live, work.sessionId, 'completed', { text: 'the widget has a test now' })

    // When: второй раунд отклонили, и его сессия закончилась
    await review(live, false, 'the widget still has no test')
    await endTheReview(live)

    // Then: карточка ждёт человека — второе отклонение финально
    expect(humanPhaseOf(card(live))).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second rejection send the work back no more than once', async () => {
    // Given: карточка, которую отклонили и доработали в первом раунде
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await respond(live, work.sessionId, 'completed', { text: 'the widget has a test now' })

    // When: второй раунд отклонили, и его сессия закончилась
    await review(live, false, 'the widget still has no test')
    await endTheReview(live)

    // Then: второго автоисправления не было — сессия работы получила одно
    expect(workPrompts(live, work.sessionId)).toHaveLength(2)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the approval merge the branch of the card into the base branch', async () => {
    // Given: карточка, работу которой одобрили
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: работа слита в базовую ветку
    expect(live.repository.readOn('main', 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card move on after the approval', async () => {
    // Given: карточка, работу которой одобрили
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: карточка ушла в свою фазу — без гейта теста это `done`
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the checkout of the card closed after the approval', async () => {
    // Given: карточка, работу которой одобрили
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the isolated card has no checkout')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: каталог карточки закрыт — работа уже в базовой ветке
    expect(existsSync(checkout)).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a reviewer session that died named on the card', async () => {
    // Given: карточка, ревьюер которой упал, не сказав ничего
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: сессия ревьюера закончилась ошибкой
    await endTheReview(live, 'error')

    // Then: доска назвала падение, а не замолчала
    expect(verdict(live).status).toBe('crashed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the work of a dead reviewer not sent back', async () => {
    // Given: карточка, ревьюер которой упал, не сказав ничего
    const live = reviewedCard()
    const work = await workOnTheCard(live)

    // When: сессия ревьюера закончилась ошибкой
    await endTheReview(live, 'error')

    // Then: автоисправление не потрачено — падение не вина работы
    expect(workPrompts(live, work.sessionId)).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a verdict delivered before a crash applied with the crash noted', async () => {
    // Given: карточка, ревьюер которой одобрил работу и затем упал
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: сессия ревьюера закончилась ошибкой
    await endTheReview(live, 'error')

    // Then: решение применено, а в причине сказано, что сессия не закончилась
    expect(verdict(live).reason).toContain('the reviewer session did not finish after it delivered this verdict')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second verdict from the same review refused', async () => {
    // Given: карточка, ревьюер которой уже вынес вердикт
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: та же сессия попыталась вынести ещё один вердикт
    const second = await review(live, false, 'on second thought the widget has no test')

    // Then: доска отказала и оставила первый вердикт
    expect(second.ok).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an automatic review run on a card without isolation', async () => {
    // Given: карточка без изоляции, у которой включено авторевью
    const live = plainCard()
    await workOnTheCard(live)

    // When: доска посмотрела на карточку после прогона
    const found = verdict(live)

    // Then: у карточки без изоляции есть ревьюер и вердикт
    // (известный дефект «no auto review without isolation»: карточка вставала в
    // колонку «Ревью» без ревьюера, без вердикта и без метки)
    expect(found.status, 'known defect: no auto review without isolation').toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the verdict stored on the isolation record of the card', async () => {
    // Given: карточка с авторевью, работа которой уже закончилась
    const live = reviewedCard()
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const stored = card(live).isolation?.review

    // Then: вердикт лежит на карточке — на записи её изоляции
    expect(stored?.status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the verdict stored on the card itself when the card has no isolation', async () => {
    // Given: карточка без изоляции, у которой включено авторевью
    const live = plainCard()
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const stored = card(live).phaseReview

    // Then: носитель вердикта — сама карточка: изоляции у неё нет
    // (известный дефект «no auto review without isolation»: у карточки без
    // изоляции не было носителя вердикта, и метки на карточке не появлялись)
    expect(stored?.status, 'known defect: no auto review without isolation').toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer of a card without isolation open in the workspace of the card', async () => {
    // Given: карточка без изоляции, у которой включено авторевью
    const live = plainCard()
    await workOnTheCard(live)

    // When: доска открыла сессию ревьюера
    const launch = live.host.creates.find(create => create.sessionId === reviewSession(live))

    // Then: ревьюер открыт в рабочем каталоге карточки — с правом `read-only`
    expect(launch?.cwd).toBe(operatorCheckout(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a reviewer session that never ends leave the card for a person instead of parking it forever', async () => {
    // Given: карточка без изоляции, ревьюер которой завис и сессию не заканчивает
    // (живой случай карточки #116: сессия ревьюера висит на долгом вызове,
    // карточка стоит в колонке «Ревью» с вердиктом `pending`)
    const live = plainCard()
    await workOnTheCard(live)
    expect(verdict(live).status).toBe('pending')

    // When: прошло больше срока, за который ревью обязано закончиться,
    // и доска посмотрела на карточку снова
    live.clock.advance(48 * 60 * 60 * 1000)
    await poll(live)

    // Then: доска сама закрыла зависшую фазу как упавшую сессию — карточка
    // названа человеку, а не ждёт вечно сессию, которая не закончится
    expect(verdict(live).status).toBe('crashed')
    expect(card(live).status).toBe('review')
    expect(humanPhaseOf(card(live))).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the approval of a card without isolation move it on without a merge', async () => {
    // Given: карточка без изоляции, у которой включено авторевью
    const live = plainCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: одобрение двигает карточку дальше — сливать тут нечего
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card with a manual review gate open no reviewer', async () => {
    // Given: карточка, у которой ревью ведёт человек
    const live = scenario({ isolationMode: 'worktree', needReview: true, reviewLevel: 'manual' })
    open.push(live)
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const found = reviewVerdictOf(card(live))

    // Then: доска не открывала ревьюера — этап ждёт человека
    expect(found).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a report that does not match the change sent back without a reviewer', async () => {
    // Given: карточка с авторевью, отчёт которой назвал файл, которого работа
    // не трогала
    const live = reviewedCard()
    const work = await workOnTheCard(live, { report: { files: ['widget.txt', 'a file nobody touched'] } })

    // When: доска посмотрела на карточку после прогона
    await poll(live)

    // Then: ревьюер не открыт — раунд ревью не потрачен
    expect(reviewVerdictOf(card(live))).toBeUndefined()
    expect(live.host.creates).toHaveLength(1)
    // And the work went back into the very session it happened in, with the
    // list of what did not pass
    const prompts = workPrompts(live, work.sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('a file nobody touched')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a report without steps sent back without a reviewer', async () => {
    // Given: карточка с авторевью, отчёт которой не назвал ни одного шага
    const live = reviewedCard()
    const work = await workOnTheCard(live, { report: { steps: [] } })

    // When: доска посмотрела на карточку после прогона
    await poll(live)

    // Then: ревьюер не открыт
    expect(reviewVerdictOf(card(live))).toBeUndefined()
    // And сессия работы получила список того, что не прошло
    const prompts = workPrompts(live, work.sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('names no step')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card that asks for no report not checked at all', async () => {
    // Given: карточка, которая отказалась от отчёта, и отчёт, который не
    // совпадает с изменением
    const live = scenario({ isolationMode: 'worktree', needReview: true, reviewLevel: 'full', reportResults: false })
    open.push(live)
    await workOnTheCard(live, { report: { files: ['a file nobody touched'] } })

    // When: доска посмотрела на карточку после прогона
    await poll(live)

    // Then: доска не проверяла отчёт и открыла ревьюера как обычно
    expect(verdict(live).status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the verdict form of a review', () => {
  it('operator sees the remarks of an approval kept on the card as open questions', async () => {
    // Given: карточка, которую одобрили с замечаниями
    const live = reviewedCard()
    await workOnTheCard(live)
    // When: ревьюер доставил одобрение вместе с замечанием
    await reviewWith(live, 'approved', 'the widget does what the card asked', ['the widget has no test'])
    await endTheReview(live)

    // Then: замечания лежат на карточке открытыми вопросами работы
    const questions = card(live).openQuestions ?? []
    expect(questions).toHaveLength(1)
    expect(questions[0].text).toBe('the widget has no test')
    expect(questions[0].status).toBe('open')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the remarks of a rejection kept on the card for the next reviewer', async () => {
    // Given: карточку отклонили с замечаниями
    const live = reviewedCard()
    await workOnTheCard(live)
    // When: ревьюер доставил отклонение вместе с замечанием
    await reviewWith(live, 'rejected', 'the widget has no test', ['the widget is not mentioned in the readme'])
    await endTheReview(live)

    // Then: замечания остались на карточке открытыми вопросами
    const questions = card(live).openQuestions ?? []
    expect(questions.map(question => question.text)).toEqual(['the widget is not mentioned in the readme'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the old form of the verdict still work', async () => {
    // Given: карточка, которую отклонили старым вызовом
    const live = reviewedCard()
    await workOnTheCard(live)
    // When: ревьюер доставил вердикт старой формой, без outcome
    const answer = await review(live, false, 'the widget has no test')

    // Then: вызов без outcome читается как отклонение, без замечаний
    expect(answer.ok).toBe(true)
    await endTheReview(live)
    expect(verdict(live).status).toBe('rejected')
    expect(card(live).openQuestions ?? []).toHaveLength(0)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the returns of a review', () => {
  it('operator sees a reformat return send the work back without spending a round', async () => {
    // Given: карточка, отчёт которой ревьюер вернул на переоформление
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')

    // When: сессия ревьюера закончилась
    await endTheReview(live)

    // Then: работа ушла в ту же сессию работы
    expect(card(live).executions.at(-1)?.sessionId).toBe(work.sessionId)
    // And the round of the review did not move: a return spends no round
    expect(card(live).isolation?.review?.round).toBe(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a reformat return ask for the report and forbid touching the code', async () => {
    // Given: карточка, отчёт которой ревьюер вернул на переоформление
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')
    // When: сессия ревьюера закончилась, и доработка открылась
    await endTheReview(live)

    // Then: доработка просит переписать отчёт и не трогать код
    const prompts = workPrompts(live, work.sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('tasks_flow_report')
    expect(prompts[1]).toContain('Do NOT touch any code')
    expect(prompts[1]).toContain('the report cannot be read')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an evidence return ask for the proof instead of a rework', async () => {
    // Given: карточка, отчёт которой ревьюер попросил доказать
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'evidence', 'the report claims a test that was never run')
    // When: сессия ревьюера закончилась, и доработка открылась
    await endTheReview(live)

    // Then: доработка просит доказательство, а не исправление кода
    const prompts = workPrompts(live, work.sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('PROOF')
    expect(prompts[1]).toContain('the report claims a test that was never run')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a return not spend a review round', async () => {
    // Given: карточка, отчёт которой ревьюер вернул
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')
    await endTheReview(live)

    // When: работа переписала отчёт и закончилась
    await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })

    // Then: ревью идёт снова, и это тот же первый раунд — возврат раунд не тратит
    expect(verdict(live).round).toBe(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the next reviewer told what was returned', async () => {
    // Given: карточка, отчёт которой ревьюер вернул
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')
    await endTheReview(live)
    // When: работа переписала отчёт, закончилась, и ревью открылось снова
    await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })

    // Then: бриф нового ревьюера несёт, что именно возвращали
    expect(reviewerBrief(live)).toContain('the report cannot be read')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the fourth return never happen', async () => {
    // Given: карточка, у которой все положенные возвраты уже потрачены
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    // When: работа трижды отвечала на возврат и трижды получала его снова
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await reviewWith(live, 'reformat', 'the report cannot be read')
      await endTheReview(live)
      await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })
    }

    // Then: счётчик возвратов дошёл до трёх
    expect(card(live).reviewReturns).toBe(3)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait for a person when the returns are used up', async () => {
    // Given: карточка, у которой три возврата уже потрачены
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await reviewWith(live, 'reformat', 'the report cannot be read')
      await endTheReview(live)
      await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })
    }

    // When: ревьюер вернул отчёт в четвёртый раз
    await reviewWith(live, 'reformat', 'the report still cannot be read')
    await endTheReview(live)

    // Then: карточка ждёт человека, а четвёртого возврата не было
    expect(card(live).reviewReturns).toBe(3)
    expect(humanPhaseOf(card(live))).toBe('review')
    expect(workPrompts(live, work.sessionId)).toHaveLength(4)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the counter of the returns survive a restart of the host', async () => {
    // Given: карточка, у которой один возврат потрачен
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')
    await endTheReview(live)
    await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })

    // When: доска перезапустилась над тем же реестром
    restart(live)

    // Then: счётчик возвратов на месте
    expect(card(live).reviewReturns).toBe(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the approval start the counter of the returns again', async () => {
    // Given: карточка, у которой один возврат потрачен
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await reviewWith(live, 'reformat', 'the report cannot be read')
    await endTheReview(live)
    await respond(live, work.sessionId, 'completed', { text: 'the report is readable now' })

    // When: ревьюер одобрил работу
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then: счётчик возвратов снова пуст
    expect(card(live).reviewReturns).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the light review of a card', () => {
  it('operator sees the light reviewer hold the board tools and the review tool, and nothing of the project', async () => {
    // Given: карточка, которую доска ревьюит на лайт-уровне
    const live = scenario({ isolationMode: 'worktree', needReview: true, reviewLevel: 'light' })
    open.push(live)

    // When: работа закончилась и ревьюер открылся
    await workOnTheCard(live)
    const reviewer = live.host.creates[1]

    // Then: сессия ревьюера замаскирована — остались инструменты доски, которыми
    // читают карточку, и инструмент вердикта; маска легла ДО первого промта
    expect(live.host.creates).toHaveLength(2)
    expect(live.masks).toHaveLength(1)
    expect(live.masks[0].sessionId).toBe(reviewer?.sessionId)
    expect(live.masks[0].allow).toEqual(['tasks_flow_list', 'tasks_flow_get', 'tasks_flow_review'])
    const promptIndex = live.host.prompts.findIndex(prompt => prompt.sessionId === reviewer?.sessionId)
    expect(promptIndex).toBeGreaterThanOrEqual(live.masks[0].promptsAtMask)
    // And the prompt points the reviewer at the card by its id, judges the
    // account of the work, and carries nothing of the project
    const brief = reviewerBrief(live)
    expect(brief).toContain('Card: card-1.')
    expect(brief).toContain('it judges the ACCOUNT of the work, not the code')
    expect(brief).not.toContain('diff --git')
    expect(brief).not.toContain('widget.txt')
    // And it says nothing about tools at all: the tool list is the restriction
    expect(brief).not.toContain('Your only tool')
    expect(brief).not.toContain('You may not read files')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees no reviewer opened when the deployment cannot isolate one', async () => {
    // Given: карточка, которую доска ревьюит на лайт-уровне, и развёртывание,
    // которое не умеет изолировать ревьюера вовсе
    const live = scenario({
      isolationMode: 'worktree',
      needReview: true,
      reviewLevel: 'light',
      reviewToolMask: {
        probe: () => { throw new Error('this deployment cannot isolate a reviewer') },
        apply: () => {},
      },
    })
    open.push(live)

    // When: работа закончилась и доска дошла до ревью
    await workOnTheCard(live)
    await poll(live)

    // Then: ревьюер не открыт вовсе — сессия ревьюера не создана
    expect(live.host.creates).toHaveLength(1)
    expect(reviewVerdictOf(card(live))?.status).toBe('unisolated')
    // And the card waits in the review column for a person, with a label that says why
    expect(card(live).status).toBe('review')
    expect(humanPhaseOf(card(live))).toBe('review')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.reviewUnisolated')
    // And the work is not merged: nobody approved it
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(live.repository.readOn('main', 'widget.txt')).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees nothing judged when the mask is refused on the live agent', async () => {
    // Given: карточка, которую доска ревьюит на лайт-уровне, и развёртывание,
    // у которого маска падает на живом агенте
    const live = scenario({
      isolationMode: 'worktree',
      needReview: true,
      reviewLevel: 'light',
      reviewToolMask: {
        probe: () => {},
        apply: () => { throw new Error('the review session has no live agent to restrict') },
      },
    })
    open.push(live)

    // When: работа закончилась и доска дошла до ревью
    await workOnTheCard(live)
    await poll(live)

    // Then: ревьюер ничего не судил — в его сессию не ушло ни одного промта
    const reviewer = live.host.creates[1]
    expect(live.host.prompts.filter(prompt => prompt.sessionId === reviewer?.sessionId)).toHaveLength(0)
    expect(reviewVerdictOf(card(live))?.status).toBe('unisolated')
    // And the card waits in the review column for a person, with a label that says why
    expect(card(live).status).toBe('review')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.reviewUnisolated')
    // And the work is not merged: nobody approved it
    expect(live.repository.readOn('main', 'widget.txt')).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
