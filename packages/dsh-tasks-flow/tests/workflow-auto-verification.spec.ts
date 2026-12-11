/**
 * Автоматическая проверка проекта после слияния.
 *
 * Проверку ведёт доска, когда у карточки включён гейт теста (`needTest`) и его
 * режим — `auto`. Проверка идёт ПОСЛЕ слияния: тестировщик судит проект, в
 * который уже легла работа карточки, поэтому он работает во временном чек-ауте
 * проекта на базовой ветке, а не в каталоге карточки и не в рабочей копии
 * оператора.
 *
 * Вердикт структурный: его доставляет инструмент `tasks_flow_verify`.
 * Переписка вердиктом не считается, а молчание — это молчание, а не успех.
 * Вердикт ПРИМЕНЯЕТСЯ В КОНЦЕ СЕССИИ тестировщика, а не в момент вызова
 * инструмента: пока сессия жива, вердикт только записан (`recorded`), карточка
 * стоит в «Тесте» и временный чек-аут тестировщика на месте. Зелёный вердикт
 * закрывает карточку и удаляет её ветку; красный откатывает само слияние
 * реверт-коммитом и оставляет карточку человеку, без автоисправления; чужой
 * HEAD — это отказ от отката, а не откат.
 *
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/features/auto-verification.md`.
 *
 * Два известных дефекта, которые этот файл держит на виду, названы в самих
 * кейсах, а не пропущены:
 *
 * 1. «no-changes merge never starts the check» — карточка, которой нечего было
 *    сливать, оставалась в колонке «Тест» навсегда: доска начинала проверку
 *    только после слияния, которое принесло коммит;
 * 2. «a phase session lost across a Host restart stays pending forever» — после
 *    перезапуска Host сессия тестировщика пропадала, а фаза на карточке оставалась
 *    `pending` навсегда: карточка стояла без движения и без метки.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом. Стенд — общий, тот же,
 * что и у остальных файлов набора воркфлоу.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { humanPhaseOf, verificationVerdictOf } from '../src/core/card-phase.ts'
import {
  apply,
  card,
  cardCheckout,
  cleanup,
  endTheReview,
  endTheTest,
  operatorCheckout,
  poll,
  respond,
  restart,
  review,
  scenario,
  settle,
  verificationSession,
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
 * Сценарий с карточкой, у которой проверку проекта ведёт доска.
 * @returns сценарий.
 */
function testedCard(): WorkflowScenario {
  const live = scenario({
    isolationMode: 'worktree',
    needTest: true,
    needTestMode: 'auto',
    prompt: 'make the widget fly',
  })
  open.push(live)
  return live
}

/**
 * Сценарий с карточкой, у которой и ревью, и проверку проекта ведёт доска.
 * @returns сценарий.
 */
function reviewedAndTestedCard(): WorkflowScenario {
  const live = scenario({
    isolationMode: 'worktree',
    needReview: true,
    needReviewMode: 'auto',
    needTest: true,
    needTestMode: 'auto',
  })
  open.push(live)
  return live
}

/**
 * Прогон карточки, который ничего не меняет: ветка карточки не несёт ни одного
 * коммита, которого нет в базовой ветке, поэтому слиянию нечего приносить.
 * @param live - сценарий.
 */
async function changeNothing(live: WorkflowScenario): Promise<void> {
  apply(live, { kind: 'run', taskId: live.cardId })
  await settle()
  const sessionId = card(live).executions.at(-1)?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  await respond(live, sessionId, 'completed', { text: 'there was nothing to change' })
}

/**
 * Чек-аут, в котором работает тестировщик карточки.
 * @param live - сценарий.
 * @returns путь чек-аута тестировщика.
 */
function testerCheckout(live: WorkflowScenario): string {
  const sessionId = verificationSession(live)
  const opened = live.host.creates.find(create => create.sessionId === sessionId)
  if (opened?.cwd === undefined) throw new Error('the tester session opened no checkout')
  return opened.cwd
}

/**
 * Бриф, который тестировщик прочитал.
 * @param live - сценарий.
 * @returns текст промта тестировщика.
 */
function testerBrief(live: WorkflowScenario): string {
  const prompts = live.host.prompts.filter(prompt => prompt.sessionId === verificationSession(live))
  const first = prompts[0]
  if (first === undefined) throw new Error('the tester read no brief')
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

/**
 * Коммиты базовой ветки, полными хешами.
 * @param live - сценарий.
 * @returns строки журнала.
 */
function baseLog(live: WorkflowScenario): string {
  return live.repository.git(live.repository.repo, ['log', '--format=%H', 'main']).stdout
}

/**
 * Кто-то другой уехал вперёд в базовой ветке после слияния карточки.
 *
 * Чужой коммит делается в отдельном чек-ауте, а не в рабочей копии оператора:
 * доска откатывает слияние только тогда, когда базовая ветка стоит ровно там,
 * где её оставило слияние, — и «чужой HEAD» это ровно такой случай.
 *
 * @param live - сценарий.
 */
function someoneElseMovedTheProjectOn(live: WorkflowScenario): void {
  const checkout = join(live.repository.root, 'foreign')
  live.repository.git(live.repository.repo, ['worktree', 'add', '--detach', checkout, 'main'])
  live.repository.writeFile(checkout, 'other.txt', 'somebody else\n')
  live.repository.commitAll(checkout, 'somebody else moved the project on')
  const head = live.repository.git(checkout, ['rev-parse', 'HEAD']).stdout.trim()
  live.repository.git(live.repository.repo, ['worktree', 'remove', '--force', checkout])
  live.repository.git(live.repository.repo, ['update-ref', 'refs/heads/main', head])
}

/**
 * Есть ли в репозитории ветка с таким именем.
 * @param live - сценарий.
 * @param branch - имя ветки.
 * @returns есть ли ветка.
 */
function branchExists(live: WorkflowScenario, branch: string): boolean {
  return live.repository.git(live.repository.repo, ['branch', '--list', branch]).stdout.trim() !== ''
}

describe('the automatic project test of a card', () => {
  it('operator sees the project check wait for the merge of the card', async () => {
    // Given: карточка, у которой и ревью, и проверку ведёт доска
    const live = reviewedAndTestedCard()

    // When: работа карточки закончилась, но слияния ещё не было
    await workOnTheCard(live)

    // Then: проверки проекта нет — работа ещё не в базовой ветке
    expect(verificationVerdictOf(card(live))).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the project check start right after the merge', async () => {
    // Given: карточка, у которой ревью одобрило работу
    const live = reviewedAndTestedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When: сессия ревьюера закончилась и доска слила ветку карточки
    await endTheReview(live)

    // Then: проверка проекта идёт — тестировщик уже работает
    expect(verificationVerdictOf(card(live))?.status).toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a tester session that never ends leave the card for a person instead of parking it forever', async () => {
    // Given: карточка, тестировщик которой завис и сессию не заканчивает
    const live = testedCard()
    await workOnTheCard(live)
    expect(verificationVerdictOf(card(live))?.status).toBe('pending')

    // When: прошло больше срока, за который проверка обязана закончиться,
    // и доска посмотрела на карточку снова
    live.clock.advance(48 * 60 * 60 * 1000)
    await poll(live)

    // Then: доска сама закрыла зависшую фазу как молчание — карточка названа
    // человеку в колонке «Тест», а не ждёт вечно сессию, которая не закончится
    expect(verificationVerdictOf(card(live))?.status).toBe('silent')
    expect(card(live).status).toBe('test')
    expect(humanPhaseOf(card(live))).toBe('test')
    expect(cardLabels(card(live)).map(mark => mark.key)).toContain('card.label.testSilent')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester work in a checkout of the project, not in the card checkout', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: доска открыла сессию тестировщика
    const opened = live.host.creates.find(create => create.sessionId === verificationSession(live))

    // Then: тестировщик работает не в каталоге карточки и не в чек-ауте оператора
    expect([cardCheckout(live), operatorCheckout(live)]).not.toContain(opened?.cwd)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester read the project as it is after the merge', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик посмотрел на свой чек-аут
    const content = readFileSync(join(testerCheckout(live), 'widget.txt'), 'utf8')

    // Then: в чек-ауте тестировщика лежит работа карточки — проект уже слит
    expect(content).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester pinned workspace-write', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: доска открыла сессию тестировщика
    const tester = verificationSession(live)

    // Then: тестировщику выдана запись внутри чек-аута — гейты пишут свои артефакты
    expect(live.commands.commands.find(command => command.sessionId === tester)?.line).toBe('/permission workspace-write')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester run in a session of its own', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    const work = await workOnTheCard(live)

    // When: доска открыла сессию тестировщика
    const tester = verificationSession(live)

    // Then: это другая сессия — тестировщик не продолжает сессию работы
    expect(tester).not.toBe(work.sessionId)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card prompt kept out of the brief of the tester', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик прочитал свой бриф
    const brief = testerBrief(live)

    // Then: промт карточки в брифе нет — тестировщик судит проект, а не работу
    expect(brief).not.toContain('make the widget fly')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the brief of the tester name the base branch', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик прочитал свой бриф
    const brief = testerBrief(live)

    // Then: в брифе названа базовая ветка, в которую уехала работа карточки
    expect(brief).toContain('merged into main')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the brief of the tester name the gates of the project', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик прочитал свой бриф
    const brief = testerBrief(live)

    // Then: в брифе назван гейт, который тестировщик обязан прогнать
    expect(brief).toContain('typecheck: pnpm --filter @local/dsh-tasks-flow typecheck')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the brief of the tester name the tool that carries the verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик прочитал свой бриф
    const brief = testerBrief(live)

    // Then: в брифе назван инструмент, вызов которого и есть вердикт
    expect(brief).toContain('tasks_flow_verify')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a tester that only speaks in prose counted as no verdict at all', async () => {
    // Given: тестировщик, который не вызвал инструмент вердикта
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик закончил сессию словами «всё прошло»
    await respond(live, verificationSession(live), 'completed', { text: 'every gate of the project passed' })

    // Then: доска записала молчание, а не успех
    expect(verificationVerdictOf(card(live))?.status).toBe('silent')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card keep waiting in the test column after a silence', async () => {
    // Given: тестировщик, который не вызвал инструмент вердикта
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик закончил сессию молча
    await respond(live, verificationSession(live), 'completed', { text: 'the test is over' })

    // Then: карточка не закрылась — проект не проверили, решает человек
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees nothing rolled back after a silence', async () => {
    // Given: тестировщик, который не вызвал инструмент вердикта
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик закончил сессию молча
    await respond(live, verificationSession(live), 'completed', { text: 'the test is over' })

    // Then: отката не было — молчание это не провал проекта
    expect(verificationVerdictOf(card(live))?.revert).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the silent test named on the card', async () => {
    // Given: тестировщик, который не вызвал инструмент вердикта
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик закончил сессию молча
    await respond(live, verificationSession(live), 'completed', { text: 'the test is over' })

    // Then: на карточке стоит метка «проверка без вердикта»
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.testSilent')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester keep its checkout after it delivered a green verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)
    const checkout = testerCheckout(live)

    // When: тестировщик сообщил, что все гейты проекта прошли
    await verify(live, true, 'every gate of the project passed')

    // Then: сессия тестировщика ещё жива, поэтому её чек-аут на месте, карточка
    // не закрыта, а вердикт только записан
    expect(existsSync(checkout)).toBe(true)
    expect(card(live).status).toBe('test')
    expect(verificationVerdictOf(card(live))?.status).toBe('recorded')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the recorded verdict named on the card', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что все гейты проекта прошли
    await verify(live, true, 'every gate of the project passed')

    // Then: на карточке стоит метка «вердикт ждёт конца сессии», а не «тест пройден»
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.testRecorded')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card with a recorded verdict wait for nobody', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что все гейты проекта прошли
    await verify(live, true, 'every gate of the project passed')

    // Then: человек ничего не подтверждает — вердикт применит доска, когда
    // сессия закончится
    expect(humanPhaseOf(card(live))).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the tester told that the board applies its verdict when the session ends', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик вынес вердикт
    const answer = await verify(live, true, 'every gate of the project passed')

    // Then: доска ответила, что вердикт записан и будет применён в конце сессии
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(String(answer.message)).toContain('when this test session ends')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second verdict from the same test refused', async () => {
    // Given: тестировщик, который уже вынес вердикт
    const live = testedCard()
    await workOnTheCard(live)
    await verify(live, true, 'every gate of the project passed')

    // When: тот же тестировщик выносит второй вердикт
    const second = await verify(live, false, 'the build gate failed', ['build'])

    // Then: доска отказала — второго вердикта у одной проверки нет
    expect(second.ok).toBe(false)

    // And: первый вердикт стоит и применяется, когда сессия закончилась
    await endTheTest(live)
    expect(verificationVerdictOf(card(live))?.status).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a verdict delivered before a crash applied with the crash noted', async () => {
    // Given: карточка, тестировщик которой вынес вердикт и затем упал
    const live = testedCard()
    await workOnTheCard(live)
    await verify(live, true, 'every gate of the project passed')

    // When: сессия тестировщика закончилась ошибкой
    await endTheTest(live, 'error')

    // Then: вердикт применён, а в причине сказано, что сессия не закончилась
    expect(verificationVerdictOf(card(live))?.status).toBe('passed')
    expect(verificationVerdictOf(card(live))?.reason).toContain('the tester session did not finish after it delivered this verdict')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card closed on a green verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что все гейты проекта прошли, и его сессия закончилась
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then: карточка закрыта — проект работает вместе с работой карточки
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the green verdict recorded on the card', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что все гейты проекта прошли, и его сессия закончилась
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then: вердикт лежит на карточке
    expect(verificationVerdictOf(card(live))?.status).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card branch removed on a green verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the isolated card has no branch')

    // When: тестировщик сообщил, что все гейты проекта прошли, и его сессия закончилась
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then: ветка карточки удалена вместе с ней
    expect(branchExists(live, branch)).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the checkout of the tester closed once the verdict is applied', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)
    const checkout = testerCheckout(live)

    // When: тестировщик сообщил, что все гейты проекта прошли, и его сессия закончилась
    await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then: временный чек-аут тестировщика снесён
    expect(existsSync(checkout)).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the merge rolled back with a revert commit on a red verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: доска откатила слияние реверт-коммитом
    expect(verificationVerdictOf(card(live))?.revert?.status).toBe('reverted')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the base branch carry the tree it had before the merge', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: в базовой ветке снова дерево до слияния — работы карточки там нет
    expect(live.repository.readOn('main', 'widget.txt')).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the merge kept in the history of the base branch', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)
    const mergeCommit = card(live).isolation?.merge.commit
    if (mergeCommit === undefined) throw new Error('the merged card carries no merge commit')

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: слияние осталось в истории — откат это коммит, а не сброс
    expect(baseLog(live)).toContain(mergeCommit)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card keep waiting in the test column after a red verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: карточка осталась в «Тесте» — решение принимает человек
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the failed test named on the card', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: на карточке стоит метка «тест завален»
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.testFailed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees no automatic rework after a red verdict', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    const work = await workOnTheCard(live)

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: доработки не было — автоисправление есть только у отклонённого ревью
    expect(workPrompts(live, work.sessionId)).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card branch kept after the rollback', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the isolated card has no branch')

    // When: тестировщик сообщил, что гейт проекта упал
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: работа не выброшена — ветка карточки осталась на месте
    expect(branchExists(live, branch)).toBe(true)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the rollback refused when the base branch moved on', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: после слияния кто-то ещё уехал вперёд в базовой ветке
    someoneElseMovedTheProjectOn(live)
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: доска отказалась откатывать чужую работу
    expect(verificationVerdictOf(card(live))?.revert?.status).toBe('refused')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the project left alone when the rollback was refused', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: после слияния кто-то ещё уехал вперёд в базовой ветке
    someoneElseMovedTheProjectOn(live)
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: работа карточки осталась в базовой ветке — её не выбросили
    expect(live.repository.readOn('main', 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the refusal written into the report of the card', async () => {
    // Given: карточка, чья работа уже слита, и её тестировщик
    const live = testedCard()
    await workOnTheCard(live)

    // When: после слияния кто-то ещё уехал вперёд в базовой ветке
    someoneElseMovedTheProjectOn(live)
    await verify(live, false, 'the typecheck gate failed', ['typecheck'])
    await endTheTest(live)

    // Then: причина отказа написана в отчёт карточки
    expect(card(live).runResults?.at(-1)?.summary).toContain('the merge was NOT rolled back')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees no tester opened when a human takes the test stage', async () => {
    // Given: карточка, у которой проверку проекта ведёт человек
    const live = scenario({ isolationMode: 'worktree', needTest: true, needTestMode: 'manual' })
    open.push(live)

    // When: работа карточки закончилась и слилась
    await workOnTheCard(live)

    // Then: доска тестировщика не открывала — этап ждёт человека
    expect(verificationVerdictOf(card(live))).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card held in the test column when a human takes the test stage', async () => {
    // Given: карточка, у которой проверку проекта ведёт человек
    const live = scenario({ isolationMode: 'worktree', needTest: true, needTestMode: 'manual' })
    open.push(live)

    // When: работа карточки закончилась и слилась
    await workOnTheCard(live)

    // Then: карточка стоит в колонке «Тест» до подтверждения человека
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card waiting for a person when a human takes the test stage', async () => {
    // Given: карточка, у которой проверку проекта ведёт человек
    const live = scenario({ isolationMode: 'worktree', needTest: true, needTestMode: 'manual' })
    open.push(live)

    // When: работа карточки закончилась и слилась
    await workOnTheCard(live)

    // Then: карточка ждёт человека, а не автоматической фазы
    expect(humanPhaseOf(card(live))).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the project check run after a no-changes merge', async () => {
    // Given: карточка, работе которой нечего было приносить
    const live = testedCard()
    await changeNothing(live)

    // When: карточка посмотрена на доске
    const verdict = verificationVerdictOf(card(live))

    // Then: проверка проекта идёт — слияние без изменений это тоже слияние
    // (известный дефект «no-changes merge never starts the check»: карточка без
    // коммита навсегда оставалась в колонке «Тест» без тестировщика)
    expect(verdict?.status, 'known defect: no-changes merge never starts the check').toBe('pending')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a phase session lost across a restart end in a silence', async () => {
    // Given: карточка, чью сессию тестировщика потерял хост
    const live = testedCard()
    await workOnTheCard(live)
    const tester = verificationSession(live)
    live.host.sessions.delete(tester)

    // When: доска перезапустилась и снова опросила ростер
    restart(live)
    await poll(live)

    // Then: фаза кончилась молчанием, а не вечным ожиданием
    // (известный дефект «a phase session lost across a Host restart stays pending
    // forever»: карточка стояла без движения и без метки)
    expect(
      verificationVerdictOf(card(live))?.status,
      'known defect: a phase session lost across a Host restart stays pending forever',
    ).toBe('silent')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
