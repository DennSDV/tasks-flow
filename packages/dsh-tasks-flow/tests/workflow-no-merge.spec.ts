/**
 * Режим «слияния не будет»: карточка, чья работа не должна попасть в базовую
 * ветку.
 *
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/features/branch-isolation.md` и `docs/features/card-types.md`:
 *
 * - запрет слияния — свойство ТИПА карточки, а не флаг карточки: карточка
 *   типа `research` и карточка типа `experiment` не сливаются никогда;
 * - успешный прогон такой карточки оставляет базовую ветку ровно там же,
 *   где она стояла: работа остаётся только в отчёте карточки;
 * - ветка карточки и её каталог удаляются: работа выброшена, а не спрятана;
 * - после полного автоматического прохода карточка ждёт в `review`: её
 *   результат — текст, который должен прочесть человек, и в `done` она
 *   приходит только после подтверждения оператора;
 * - `skipped` («работа не закончена») остаётся прежним: провалившийся прогон
 *   такой карточки оставляет карточку в `running`;
 * - обычная карточка (`feature`, `bug`) сливается как прежде.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом.
 */
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  card,
  cardCheckout,
  cleanup,
  confirmPermission,
  respond,
  scenario,
  startTheCardRun,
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
 * Сценарий с одной карточкой указанного типа.
 *
 * @param options.cardType - тип карточки.
 * @param options.isolationMode - режим изоляции карточки.
 * @returns сценарий.
 */
function cardOfType(options: {
  cardType: 'feature' | 'bug' | 'research' | 'experiment'
  isolationMode?: 'worktree' | 'off'
}): WorkflowScenario {
  const live = scenario({
    cardType: options.cardType,
    isolationMode: options.isolationMode ?? 'worktree',
  })
  open.push(live)
  return live
}

/**
 * A scenario whose card may run: the operator confirmed the permission
 * binding of a card whose permission is above the session default.
 *
 * @param options - the kind of the card.
 * @returns the scenario.
 */
function runnableCardOfType(options: {
  cardType: 'feature' | 'bug' | 'research' | 'experiment'
}): WorkflowScenario {
  const live = cardOfType(options)
  confirmPermission(live)
  return live
}

/**
 * Коммит, на котором стоит базовая ветка.
 *
 * @param live - сценарий.
 * @returns коммит базовой ветки.
 */
function baseCommitOf(live: WorkflowScenario): string {
  return live.repository.git(live.repository.repo, ['rev-parse', 'refs/heads/main']).stdout.trim()
}

/**
 * Ветки, которые есть в репозитории.
 *
 * @param live - сценарий.
 * @returns имена веток, кроме служебных.
 */
function branchesOf(live: WorkflowScenario): string[] {
  const listed = live.repository.git(live.repository.repo, [
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
  ])
  return listed.stdout.split('\n').map(line => line.trim()).filter(line => line !== '')
}

/**
 * Что карточка знает о своей ветке и о слиянии.
 *
 * @param live - сценарий.
 * @returns статус слияния, ветка карточки и путь её каталога.
 */
function isolationOf(live: WorkflowScenario): {
  status: string | undefined
  branch: string | undefined
  worktreePath: string | undefined
} {
  const isolation = card(live).isolation
  return {
    status: isolation?.merge.status,
    branch: isolation?.branch,
    worktreePath: isolation?.worktreePath,
  }
}

describe('a card whose work is never merged', () => {
  it('operator sees the base branch alone after the run of an experiment card', async () => {
    // Given: карточка типа `experiment` — её работа никогда не сливается
    const live = runnableCardOfType({ cardType: 'experiment' })
    const before = baseCommitOf(live)

    // When: карточка работает и её прогон заканчивается успехом
    await workOnTheCard(live)

    // Then: базовая ветка стоит ровно там же, где стояла: работа карточки
    // до неё не дошла и не дойдёт
    expect(baseCommitOf(live)).toBe(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card branch and its checkout gone after the run', async () => {
    // Given: карточка типа `experiment`
    const live = runnableCardOfType({ cardType: 'experiment' })

    // When: карточка работает и её прогон заканчивается успехом
    const work = await workOnTheCard(live)
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the experiment card has no branch')

    // Then: работа выброшена — ни ветки, ни каталога карточки не осталось
    expect({
      branches: branchesOf(live),
      checkoutGone: !existsSync(work.checkout),
    }).toEqual({ branches: ['main'], checkoutGone: true })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait in review with the merge marked as discarded', async () => {
    // Given: карточка типа `experiment`
    const live = runnableCardOfType({ cardType: 'experiment' })

    // When: карточка работает и её прогон заканчивается успехом
    await workOnTheCard(live)

    // Then: автоматический проход закончен, а исход слияния — «выброшено»;
    // карточка ждёт в `review`, потому что её результат — текст, который
    // должен прочесть человек
    expect({
      status: card(live).status,
      merge: isolationOf(live).status,
    }).toEqual({ status: 'review', merge: 'discarded' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator confirming the review of an experiment card closes it', async () => {
    // Given: карточка типа `experiment`, чей прогон закончился успехом
    const live = runnableCardOfType({ cardType: 'experiment' })
    await workOnTheCard(live)
    expect(card(live).status).toBe('review')

    // When: оператор подтверждает фазу, ознакомившись с результатом
    await live.service.apply('approve-1', { kind: 'approve-phase', taskId: live.cardId })

    // Then: карточка дошла до `done` только теперь, и на ней стоит отметка,
    // что результат прочитан
    expect({
      status: card(live).status,
      reviewConfirmed: card(live).reviewConfirmed,
    }).toEqual({ status: 'done', reviewConfirmed: true })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a research card with isolation discarded as well', async () => {
    // Given: карточка типа `research`, которой задан каталог свой
    const live = cardOfType({ cardType: 'research' })
    const before = baseCommitOf(live)

    // When: карточка работает и её прогон заканчивается успехом
    await workOnTheCard(live)

    // Then: работа выброшена, базовая ветка не тронута, карточка ждёт в `review`
    expect({
      base: baseCommitOf(live),
      status: card(live).status,
      merge: isolationOf(live).status,
    }).toEqual({ base: before, status: 'review', merge: 'discarded' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an ordinary card merged back as before', async () => {
    // Given: обычная карточка фичи
    const live = cardOfType({ cardType: 'feature' })
    const before = baseCommitOf(live)

    // When: карточка работает и её прогон заканчивается успехом
    await workOnTheCard(live)

    // Then: работа слилась в базовую ветку, как и прежде
    expect({
      moved: baseCommitOf(live) !== before,
      merge: isolationOf(live).status,
      status: card(live).status,
    }).toEqual({ moved: true, merge: 'merged', status: 'done' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait in running after a failed run of an experiment card', async () => {
    // Given: карточка типа `experiment`
    const live = runnableCardOfType({ cardType: 'experiment' })

    // When: прогон карточки проваливается
    const work = await startTheCardRun(live)
    await respond(live, work.sessionId, 'error', { text: 'the run broke' })

    // Then: работа не закончена — карточка ждёт в `running`, и слияние не
    // было вовсе (`skipped`, а не «выброшено»)
    expect({
      status: card(live).status,
      merge: isolationOf(live).status,
    }).toEqual({ status: 'running', merge: 'skipped' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the checkout of an experiment card inside the project', async () => {
    // Given: карточка типа `experiment`
    const live = runnableCardOfType({ cardType: 'experiment' })

    // When: карточка начинает работать
    const work = await startTheCardRun(live)

    // Then: работа идёт в каталоге карточки, а не в чек-ауте оператора
    expect(work.checkout).toBe(cardCheckout(live))
    expect(work.checkout).not.toBe(live.repository.repo)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the report of an experiment card as the result of the card', async () => {
    // Given: карточка типа `experiment`
    const live = runnableCardOfType({ cardType: 'experiment' })

    // When: карточка работает и её прогон заканчивается успехом
    await workOnTheCard(live, { summary: 'the try-out shows the cache is cold' })

    // Then: ответ карточки — это её отчёт, а карточка ждёт прочтения в `review`
    expect({
      status: card(live).status,
      reports: (card(live).runResults ?? []).map(result => result.summary),
    }).toEqual({ status: 'review', reports: ['the try-out shows the cache is cold'] })
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
