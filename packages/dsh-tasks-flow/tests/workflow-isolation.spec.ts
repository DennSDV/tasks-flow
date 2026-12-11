/**
 * Изоляция карточки: своя ветка, свой каталог, слияние обратно.
 *
 * Карточка, которая просит изоляцию, работает в своей ветке и в своём
 * каталоге ВНУТРИ проекта — не в чек-ауте, в котором работает оператор.
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/features/branch-isolation.md`:
 *
 * - каталог карточки живёт внутри проекта, поэтому прогон видит
 *   `node_modules` проекта, а чек-аут оператора прогон не видит;
 * - сессия карточки открывается В этом каталоге, поэтому модель не может
 *   писать в чек-аут оператора;
 * - работа карточки попадает в ветку карточки и только туда: базовая ветка
 *   стоит на месте до фазы слияния;
 * - слияние обратно идёт в чек-ауте самой доски, поэтому чек-аут оператора
 *   остаётся байт в байт прежним, пока работа едет в базовую ветку;
 * - конфликт разрешает модель внутри каталога карточки, базовая ветка
 *   сливается ВНУТРЬ него, и после этого ветка карточки сливается обратно;
 * - конфликт, который модель не разрешила, откатывается: базовая ветка не
 *   тронута, ветка карточки остаётся, карточка ждёт человека в колонке теста;
 * - провалившийся прогон оставляет свою работу в ветке карточки и не трогает
 *   базовую ветку вовсе;
 * - ветка карточки удаляется только тогда, когда карточка дошла до `done`.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  card,
  cardCheckout,
  cleanup,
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
 * Сценарий с одной карточкой, которая просит изоляцию.
 * @returns сценарий.
 */
function isolatedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree' })
  open.push(live)
  return live
}

/**
 * Файлы чек-аута, байт в байт.
 *
 * Служебные каталоги доски в счёт не идут: каталоги карточек живут внутри
 * проекта и приходят и уходят вместе с фазами карточки, это не файлы
 * оператора.
 *
 * @param root - чек-аут, который читается.
 * @returns путь каждого файла относительно чек-аута и его содержимое.
 */
function filesOf(root: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === '.dsh-tasks-flow') continue
      const full = join(directory, entry.name)
      const name = prefix === '' ? entry.name : prefix + '/' + entry.name
      if (entry.isDirectory()) walk(full, name)
      else files[name] = readFileSync(full).toString('base64')
    }
  }
  walk(root, '')
  return files
}

/**
 * Коммит, на котором стоит базовая ветка.
 * @param live - сценарий.
 * @returns коммит базовой ветки.
 */
function baseCommitOf(live: WorkflowScenario): string {
  return live.repository.git(live.repository.repo, ['rev-parse', 'refs/heads/main']).stdout.trim()
}

/**
 * Коммит, который доска слила внутрь каталога карточки.
 *
 * Пока идёт слияние в каталоге карточки, `MERGE_HEAD` называет коммит, который
 * вливается: так видно, что базовая ветка слилась ВНУТРЬ ветки карточки, а не
 * наоборот.
 *
 * @param live - сценарий.
 * @param checkout - каталог карточки.
 * @returns коммит сливаемой ветки или undefined, когда слияния нет.
 */
function mergeHeadIn(live: WorkflowScenario, checkout: string): string | undefined {
  const head = live.repository.git(checkout, ['rev-parse', 'MERGE_HEAD'])
  if (head.code !== 0) return undefined
  return head.stdout.trim()
}

/**
 * Сессия, в которой доска разрешает конфликт слияния.
 *
 * Разрешение конфликта — сессия самой доски, и она единственная, кроме
 * прогона карточки, поэтому это последняя сессия, которую доска попросила
 * скриптованный хост создать.
 *
 * @param live - сценарий.
 * @param workSessionId - сессия, в которой шла работа карточки.
 * @returns id сессии разрешения конфликта.
 */
function conflictSession(live: WorkflowScenario, workSessionId: string): string {
  const resolution = live.host.creates.find(create => create.sessionId !== workSessionId)
  if (resolution === undefined) throw new Error('the board opened no session to resolve the conflict')
  return resolution.sessionId
}

describe('the isolated checkout of a card', () => {
  it('operator sees the card checkout inside the project', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: карточка работает
    await startTheCardRun(live)

    // Then: каталог карточки живёт внутри проекта, в каталоге, который доска
    // держит для своих чек-аутов
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the isolated card has no checkout')
    const inside = relative(resolve(live.repository.repo), resolve(checkout))
    expect(inside.split(sep)).toEqual(['.dsh-tasks-flow', 'worktrees', live.cardId])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card checkout hidden from the operator tree', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: карточка работает
    await startTheCardRun(live)

    // Then: каталог карточки не виден в дереве оператора — доска прячет его
    // локальным файлом исключений репозитория и никогда не коммитит его
    expect(live.repository.git(live.repository.repo, ['status', '--porcelain']).stdout).toBe('')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card run opened in the card checkout', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: карточка работает
    const work = await startTheCardRun(live)

    // Then: сессия прогона открыта в каталоге карточки
    expect(work.checkout).toBe(cardCheckout(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the base branch alone until the merge phase', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()
    const before = baseCommitOf(live)

    // When: карточка работает, её работа коммитится в каталоге карточки
    await startTheCardRun(live)

    // Then: базовая ветка стоит ровно там же, где стояла: работа карточки
    // пока в ветке карточки и больше нигде
    expect(baseCommitOf(live)).toBe(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the operator checkout untouched while the card branch merges back', async () => {
    // Given: карточка, которая просит изоляцию, и файлы чек-аута оператора
    const live = isolatedCard()
    const before = filesOf(live.repository.repo)

    // When: карточка работает, её работа коммитится и ветка сливается обратно
    await workOnTheCard(live)

    // Then: чек-аут оператора держит ровно те же файлы, байт в байт: слияние
    // идёт в чек-ауте самой доски и двигает ветку через `update-ref`, поэтому
    // ни один файл оператора не трогается.
    // ИЗВЕСТНЫЙ ДЕФЕКТ #111: пока слияние обратно шло `git merge` в чек-ауте
    // оператора, параллельный прогон в том же репозитории видел подмену своих
    // файлов, а `git merge --abort` при конфликте идёт там же.
    expect(
      filesOf(live.repository.repo),
      'known defect #111: the card branch is merged back in the checkout of the operator, so the operator sees the merged files',
    ).toEqual(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a merge conflict resolved inside the card checkout', async () => {
    // Given: карточка, которая работает в своей ветке и меняет базовый файл
    const live = isolatedCard()
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card wrote this\n',
      message: 'the card writes the base file',
    })

    // And: базовая ветка уезжает под ногами карточки — оператор пишет тот же
    // самый файл после того, как ветка карточки была заведена
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator wrote this\n')
    live.repository.commitAll(live.repository.repo, 'the operator writes the base file')
    const baseCommit = baseCommitOf(live)

    // When: прогон кончается и ветка карточки сливается обратно
    await respond(live, work.sessionId, 'completed', { text: 'the card wrote the base file' })

    // Then: доска слила базовую ветку ВНУТРЬ каталога карточки и открыла там
    // сессию разрешения конфликта
    const resolution = conflictSession(live, work.sessionId)
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the isolated card has no checkout')
    const mergedInward = mergeHeadIn(live, checkout)

    // When: модель разрешает конфликт в каталоге карточки
    live.repository.writeFile(checkout, 'base.txt', 'resolved by the card\n')
    live.repository.commitAll(checkout, 'the conflict is resolved')
    await respond(live, resolution, 'completed', { text: 'the conflict is resolved' })

    // Then: конфликт разрешён в каталоге карточки, базовая ветка была слита
    // внутрь него, а разрешённый файл стоит в базовой ветке — ветку карточки
    // слили обратно после разрешения
    expect({
      resolvedIn: live.host.creates.find(create => create.sessionId === resolution)?.cwd,
      mergedInward,
      baseFile: live.repository.readOn('main', 'base.txt'),
    }).toEqual({ resolvedIn: checkout, mergedInward: baseCommit, baseFile: 'resolved by the card\n' })
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the merge aborted without touching the base branch', async () => {
    // Given: карточка, которая работает в своей ветке и меняет базовый файл
    const live = isolatedCard()
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card wrote this\n',
      message: 'the card writes the base file',
    })

    // And: базовая ветка уезжает под ногами карточки — оператор пишет тот же
    // самый файл после того, как ветка карточки была заведена
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator wrote this\n')
    live.repository.commitAll(live.repository.repo, 'the operator writes the base file')
    const before = baseCommitOf(live)

    // When: прогон кончается, ветка карточки конфликтует с базовой веткой, а
    // модель не доводит разрешение до конца
    await respond(live, work.sessionId, 'completed', { text: 'the card wrote the base file' })
    const resolution = conflictSession(live, work.sessionId)
    await respond(live, resolution, 'error', { text: 'the conflict was not resolved' })

    // Then: слияние откачено, базовая ветка стоит ровно там же, где стояла:
    // ничего от карточки до неё не дошло
    expect(baseCommitOf(live)).toBe(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait for a person after an unresolved conflict', async () => {
    // Given: карточка, которая работает в своей ветке и меняет базовый файл
    const live = isolatedCard()
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card wrote this\n',
      message: 'the card writes the base file',
    })

    // And: базовая ветка уезжает под ногами карточки — оператор пишет тот же
    // самый файл после того, как ветка карточки была заведена
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator wrote this\n')
    live.repository.commitAll(live.repository.repo, 'the operator writes the base file')

    // When: прогон кончается, ветка карточки конфликтует с базовой веткой, а
    // модель не доводит разрешение до конца
    await respond(live, work.sessionId, 'completed', { text: 'the card wrote the base file' })
    const resolution = conflictSession(live, work.sessionId)
    await respond(live, resolution, 'error', { text: 'the conflict was not resolved' })

    // Then: карточка ждёт человека в колонке теста — конфликт синхронизации
    // оставил её неслитой, и дальше «Теста» она не идёт
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card branch kept after an unresolved conflict', async () => {
    // Given: карточка, которая работает в своей ветке и меняет базовый файл
    const live = isolatedCard()
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card wrote this\n',
      message: 'the card writes the base file',
    })

    // And: базовая ветка уезжает под ногами карточки — оператор пишет тот же
    // самый файл после того, как ветка карточки была заведена
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator wrote this\n')
    live.repository.commitAll(live.repository.repo, 'the operator writes the base file')

    // When: прогон кончается, ветка карточки конфликтует с базовой веткой, а
    // модель не доводит разрешение до конца
    await respond(live, work.sessionId, 'completed', { text: 'the card wrote the base file' })
    const resolution = conflictSession(live, work.sessionId)
    await respond(live, resolution, 'error', { text: 'the conflict was not resolved' })

    // Then: ветка карточки осталась на месте — ничего из сделанного прогоном
    // не выбрасывается
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the isolated card has no branch')
    expect(live.repository.git(live.repository.repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).code).toBe(0)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the work kept on the card branch when the run fails', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: прогон падает
    await workOnTheCard(live, { outcome: 'error' })

    // Then: работа карточки осталась в ветке карточки
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the isolated card has no branch')
    expect(live.repository.readOn(branch, 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the base branch untouched when the run fails', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()
    const before = baseCommitOf(live)

    // When: прогон падает
    await workOnTheCard(live, { outcome: 'error' })

    // Then: базовая ветка не тронута вовсе
    expect(baseCommitOf(live)).toBe(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the merge skipped when the run fails', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: прогон падает
    await workOnTheCard(live, { outcome: 'error' })

    // Then: слияние не выполнялось вовсе — состояние слияния пропущено
    expect(card(live).isolation?.merge.status).toBe('skipped')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card branch removed only when the card is done', async () => {
    // Given: карточка, которая просит изоляцию
    const live = isolatedCard()

    // When: карточка работает, её работа сливается обратно и карточка доходит
    // до `done`
    const work = await startTheCardRun(live)
    const branch = card(live).isolation?.branch
    if (branch === undefined) throw new Error('the isolated card has no branch')
    const whileTheCardRuns = live.repository
      .git(live.repository.repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).code === 0
    await respond(live, work.sessionId, 'completed', { text: 'the widget is added' })

    // Then: ветка карточки исчезает только теперь — пока карточка работала, она
    // стояла, а её работа уже в базовой ветке
    const whenTheCardIsDone = live.repository
      .git(live.repository.repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).code === 0
    expect({ whileTheCardRuns, whenTheCardIsDone }).toEqual({ whileTheCardRuns: true, whenTheCardIsDone: false })
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
