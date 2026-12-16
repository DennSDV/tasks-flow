/**
 * Порядок фаз карточки и колонка, в которой она ждёт.
 *
 * Колонка карточки — это не запись о том, что с карточкой уже случилось, а
 * место, где она ждёт той фазы, в которой находится сейчас. Фаза читается из
 * гейтов самой карточки, из её теста и из состояния слияния, а порядок фаз
 * жёсткий: ревью → синхронизация с базой → тест ветки → слияние → done.
 *
 * Контракт, который закрепляют эти кейсы, — из
 * `docs/design/2026-12-11-test-column-redesign.md`:
 *
 * - колонка выводится из фазы по правилу «ревью → тест ветки → мердж»
 *   (`phaseColumn` в `src/core/card-phase.ts`), а не хранится отдельно;
 * - изолированная карточка, которой должен быть тест, после одобренного ревью
 *   стоит в «Тесте»; зелёный тест ведёт к слиянию и `done`, красный — оставляет
 *   карточку в «Тесте», базовая ветка не тронута;
 * - слияние кладёт в базу ровно то дерево, которое судил тест (тест идёт на
 *   вершине синхронизированной с базой ветки карточки);
 * - база, уехавшая вперёд ВО ВРЕМЯ теста, не отменяет слияния: слияние всё
 *   равно происходит, и база несёт и проверенное дерево, и изменения оператора;
 * - конфликт синхронизации разрешает модель в каталоге карточки, повторного
 *   ревью нет; не разрешила — карточка ждёт человека там же, в «Тесте»;
 * - ручной этап держит карточку в колонке своего этапа до подтверждения
 *   человеком; автоматический этап двигает карточку сама;
 * - у карточки без изоляции тест идёт на вершине текущей ветки рабочей копии,
 *   а сама рабочая копия оператора остаётся нетронутой;
 * - у карточки без теста (режим off) слияние идёт сразу после ревью;
 * - провал не попадает в гейт-колонку: неудачное выполнение оставляет
 *   карточку в `running`;
 * - метки фазы вычисляются на лету и ничего не хранят.
 *
 * Сценарий идёт против НАСТОЯЩЕЙ доски (настоящий реестр, настоящий сервис
 * host, настоящий git) со скриптованным DSH-хостом; стенд — общий
 * (`tests/harness/workflow.ts`). Тест доски — настоящий дочерний процесс,
 * поэтому кейсы ждут его через `waitForCard`.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { reviewVerdictOf } from '../src/core/card-phase.ts'
import type { TestMode } from '../src/core/test-gate.ts'
import {
  apply,
  card,
  cardCheckout,
  cleanup,
  endTheReview,
  lastOpenedSession,
  readOn,
  respond,
  review,
  scenario,
  settle,
  startTheCardRun,
  testCheckout,
  treeOf,
  waitForCard,
  waitForFile,
  waitForHost,
  workOnTheCard,
  type ScenarioBoardTest,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** Открытые сценарии: каждый из них закрывается в конце кейса. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/** Тест-скрипт, который пишет зелёный отчёт. */
const GREEN_TEST: ScenarioBoardTest = {
  command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'board\', status: \'passed\' }] }))"',
}

/** Тест-скрипт, который пишет красный отчёт. */
const RED_TEST: ScenarioBoardTest = {
  command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'board\', status: \'failed\', message: \'the widget does not work\' }] }))"',
}

/** Тест-скрипт, который отчёт не пишет вовсе. */
const SILENT_TEST: ScenarioBoardTest = { command: 'node -e "process.exit(0)"' }

/**
 * Тест-скрипт, который ждёт отпускания кейса.
 *
 * Скрипт оставляет метку `started.txt` в своём чекауте и ждёт файла
 * `release.txt`: кейс сам решает, когда тест закончится, и ни одна секунда
 * реального времени в тесте не проходит.
 */
const HELD_TEST: ScenarioBoardTest = {
  command: 'node -e "const fs=require(\'fs\');fs.writeFileSync(\'started.txt\',\'started\');while(!fs.existsSync(\'release.txt\')){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)};fs.writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'board\',status:\'passed\'}]}))"',
}

/**
 * Сценарий с карточкой, у которой заданы гейты и тест доски.
 * @param options - как устроена карточка.
 * @returns сценарий.
 */
function cardWith(options: {
  isolationMode: 'worktree' | 'off'
  needReview?: boolean
  reviewLevel?: 'manual' | 'light' | 'standard' | 'full'
  testMode?: TestMode
  testAutoFix?: number
  reportResults?: boolean
  boardTest?: ScenarioBoardTest
}): WorkflowScenario {
  const live = scenario(options)
  open.push(live)
  return live
}

/**
 * Файлы чек-аута оператора.
 *
 * Служебные каталоги доски в счёт не идут: каталоги карточек живут внутри
 * проекта и приходят и уходят вместе с фазами карточки, это не файлы
 * оператора.
 *
 * @param live - сценарий.
 * @returns имена файлов оператора.
 */
function operatorFiles(live: WorkflowScenario): string[] {
  return readdirSync(live.repository.repo)
    .filter(name => name !== '.git' && name !== '.dsh-tasks-flow')
    .sort()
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

describe('the order of the phases', () => {
  it('operator sees a card that owes no phase finish in the done column', async () => {
    // Given: карточка без гейтов, работа которой закончилась
    const live = cardWith({ isolationMode: 'off' })
    await workOnTheCard(live)

    // When: карточка посмотрена на доске
    const settled = card(live)

    // Then: она стоит в done, и ждать ей нечего
    expect(settled.status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card with the test off merge right after the review and land in done', async () => {
    // Given: изолированная карточка с ручным ревью и без теста
    const live = cardWith({ isolationMode: 'worktree', needReview: true, reviewLevel: 'manual' })
    await workOnTheCard(live)
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.merge.status).toBe('pending')

    // When: человек подтверждает ревью
    await approveThePhase(live)

    // Then: ветка уходит в базу сразу, карточка в done
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.isolation?.merge.status === 'merged' || settled.isolation?.merge.status === 'no-changes').toBe(true)
    expect(readOn(live, 'main', 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the green test put exactly the tested tree into the base branch', async () => {
    // Given: изолированная карточка с авто-ревью и авто-тестом, который зелёный
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      reviewLevel: 'full',
      testMode: 'auto',
      boardTest: GREEN_TEST,
    })

    // When: работа сделана, ревью одобрено и сессия ревьюера закончилась
    await workOnTheCard(live)
    expect(card(live).status).toBe('review')
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then: карточка прошла ревью → синхронизацию → тест → слияние и сама
    // доехала до done
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(reviewVerdictOf(settled)?.status).toBe('approved')
    expect(settled.isolation?.sync?.status).toBe('merged')
    expect(settled.testResult?.outcome).toBe('passed')
    const testedCommit = settled.testResult?.commit
    if (testedCommit === undefined) throw new Error('the green test recorded no commit')
    // База несёт ровно тестированное дерево: то, на котором тест сидел
    expect(treeOf(live, 'main')).toBe(treeOf(live, testedCommit))
    expect(readOn(live, 'main', 'widget.txt')).toBe('the work of the card\n')
    // Никаких фазовых сессий, кроме работы и ревью: тест — процесс доски, не сессия
    expect(live.host.creates).toHaveLength(2)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a red test leave the base branch untouched with the card waiting in the test column', async () => {
    // Given: изолированная карточка с авто-тестом, который красный
    const live = cardWith({
      isolationMode: 'worktree',
      testMode: 'auto',
      boardTest: RED_TEST,
    })

    // When: работа сделана и тест вынесен
    await workOnTheCard(live)

    // Then: карточка ждёт в «Тесте», слияние не даже пыталось
    const waiting = await waitForCard(live, task => task.testResult?.outcome === 'failed')
    expect(waiting.status).toBe('test')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(waiting.isolation?.sync?.status).toBe('merged')
    // Базовая ветка не тронута: работы карточки в ней нет
    expect(readOn(live, 'main', 'widget.txt')).toBeUndefined()
    expect(cardLabels(waiting).map(mark => mark.key)).toContain('card.label.testFailed')
    // Тестировщика нет: единственная сценарная сессия — работа карточки
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card leave the review column before the board test starts', async () => {
    // Given: изолированная карточка с авто-ревью и авто-тестом, скрипт
    // которого ждёт отпускания кейса
    const live = cardWith({
      isolationMode: 'worktree',
      needReview: true,
      reviewLevel: 'full',
      testMode: 'auto',
      boardTest: HELD_TEST,
    })

    // When: работа сделана, ревью одобрено и сессия ревьюера закончилась
    await workOnTheCard(live)
    expect(card(live).status).toBe('review')
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then: тест доски пошёл, и карточка уже стоит в «Тесте» — колонка
    // сменилась ДО запуска теста, а не после него
    const checkout = testCheckout(live)
    await waitForFile(join(checkout, 'started.txt'))
    try {
      expect(card(live).status).toBe('test')
    } finally {
      // Удержанный скрипт сам не кончится: кейс отпускает его в любом
      // исходе, чтобы чек-аут не остался занятым.
      live.repository.writeFile(checkout, 'release.txt', 'go\n')
    }

    // And: отпущенный зелёный тест доводит карточку до done
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.testResult?.outcome).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a test that wrote no report leave the card waiting, not green', async () => {
    // Given: изолированная карточка, чей тест-скрипт молчит
    const live = cardWith({
      isolationMode: 'worktree',
      testMode: 'auto',
      boardTest: SILENT_TEST,
    })

    // When: работа сделана и скрипт закончился без отчёта
    await workOnTheCard(live)

    // Then: молчание — не проверка: карточка ждёт в «Тесте», база чиста
    const waiting = await waitForCard(live, task => task.testResult?.outcome === 'no-report')
    expect(waiting.status).toBe('test')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(readOn(live, 'main', 'widget.txt')).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the manual test gate wait on the synchronized branch and the confirmation carry it home', async () => {
    // Given: изолированная карточка с ручным тестом
    const live = cardWith({ isolationMode: 'worktree', testMode: 'manual' })

    // When: работа сделана
    await workOnTheCard(live)

    // Then: ветка синхронизирована с базой и ждёт человека в «Тесте»,
    // слияния ещё нет
    const waiting = await waitForCard(live, task => task.status === 'test' && task.isolation?.sync?.status === 'merged')
    expect(waiting.isolation?.merge.status).toBe('pending')

    // When: человек подтверждает тест
    await approveThePhase(live)

    // Then: подтверждённая ветка уходит в базу, карточка в done
    await waitForCard(live, task => task.status === 'done')
    expect(readOn(live, 'main', 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the base branch that moves under the test', () => {
  it('operator sees the merge happen anyway when the base moved during the test', async () => {
    // Given: изолированная карточка с авто-тестом, скрипт которого ждёт
    // отпускания кейса
    const live = cardWith({
      isolationMode: 'worktree',
      testMode: 'auto',
      boardTest: HELD_TEST,
    })

    // When: работа сделана, ветка синхронизирована с базой и тест пошёл
    await workOnTheCard(live)
    const checkout = testCheckout(live)
    await waitForFile(join(checkout, 'started.txt'))

    // And: база уезжает вперёд, пока тест ещё идёт
    live.repository.writeFile(live.repository.repo, 'operator.txt', 'the operator line\n')
    live.repository.commitAll(live.repository.repo, 'the operator changes the base')

    // And: тест отпускают, и он приносит зелёный отчёт
    live.repository.writeFile(checkout, 'release.txt', 'go\n')

    // Then: слияние всё равно происходит — база, уехавшая вперёд, его не
    // отменяет, и база несёт и проверенное дерево, и изменения оператора
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.testResult?.outcome).toBe('passed')
    expect(settled.isolation?.merge.status).toBe('merged')
    expect(readOn(live, 'main', 'widget.txt')).toBe('the work of the card\n')
    expect(readOn(live, 'main', 'operator.txt')).toBe('the operator line\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the card without isolation', () => {
  it('operator sees the card tested on the current branch with the working copy untouched', async () => {
    // Given: карточка без изоляции с авто-тестом
    const live = cardWith({ isolationMode: 'off', testMode: 'auto', boardTest: GREEN_TEST })

    // When: работа сделана прямо в чек-ауте оператора и тест доски прошёл
    await workOnTheCard(live)
    const settled = await waitForCard(live, task => task.status === 'done')

    // Then: тест судил вершину текущей ветки — ту, на которой стоит работа
    const head = live.repository.git(live.repository.repo, ['rev-parse', 'HEAD']).stdout.trim()
    expect(settled.testResult?.outcome).toBe('passed')
    expect(settled.testResult?.commit).toBe(head)
    expect(settled.isolation).toBeUndefined()
    // And: рабочая копия оператора не тронута — отчёт написан во временный
    // чекаут теста, а не в файлы оператора
    expect(operatorFiles(live)).toEqual(['base.txt', 'widget.txt'])
    expect(existsSync(join(live.repository.repo, 'board-test-report.json'))).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the synchronization conflict', () => {
  it('operator sees the model resolve the conflict in the checkout of the card, without a second review', async () => {
    // Given: изолированная карточка с авто-тестом, чья работа меняет тот же
    // файл, что и уехавшая вперёд база
    const live = cardWith({
      isolationMode: 'worktree',
      testMode: 'auto',
      boardTest: GREEN_TEST,
    })
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card line\n',
      message: 'the card changes the shared file',
    })
    // База уезжает вперёд по тому же файлу
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator line\n')
    live.repository.commitAll(live.repository.repo, 'the operator changes the shared file')

    // When: работа заканчивается, и пайплайн синхронизирует ветку с базой
    await respond(live, work.sessionId, 'completed', { text: 'the shared file is changed' })

    // Then: конфликт синхронизации — карточка ждёт в «Тесте», база не тронута,
    // а модель получает сессию разрешения в каталоге карточки
    const blocked = await waitForCard(live, task => task.isolation?.sync?.status === 'conflict')
    expect(blocked.status).toBe('test')
    expect(blocked.isolation?.merge.status).toBe('pending')
    expect(readOn(live, 'main', 'base.txt')).toBe('the operator line\n')
    expect(cardLabels(blocked).map(mark => mark.key)).toContain('card.label.baseConflict')
    // Сессия разрешения открывается асинхронно: сначала надо дождаться, пока
    // она действительно поднята, иначе ответ придёт до её регистрации
    await waitForHost(live, () =>
      live.host.creates.length === 2 && (live.host.sessions.get(lastOpenedSession(live) ?? '')?.running ?? false),
    { timeoutMs: 40_000 })
    await settle()
    const resolving = live.host.creates.at(-1)
    if (resolving === undefined) throw new Error('the board opened no resolution session')
    expect(resolving.cwd).toBe(cardCheckout(live))

    // When: модель разрешает конфликт в каталоге карточки, и её сессия кончается
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the card has no checkout')
    live.repository.writeFile(checkout, 'base.txt', 'the card line and the operator line\n')
    await respond(live, lastOpenedSession(live), 'completed', { text: 'the conflict is resolved' })

    // Then: повторного ревью нет, тест идёт по разрешённой вершине, и зелёный
    // тест приносит в базу ровно разрешённое дерево
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(readOn(live, 'main', 'base.txt')).toBe('the card line and the operator line\n')
    const testedCommit = settled.testResult?.commit
    if (testedCommit === undefined) throw new Error('the green test recorded no commit')
    expect(treeOf(live, 'main')).toBe(treeOf(live, testedCommit))
    // Сессии сценария: работа и разрешение конфликта — ревью не было ни разу
    expect(live.host.creates).toHaveLength(2)
    expect(settled.phaseReview).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a conflict the resolution did not settle keep the card waiting', async () => {
    // Given: тот же конфликт синхронизации
    const live = cardWith({
      isolationMode: 'worktree',
      testMode: 'auto',
      boardTest: GREEN_TEST,
    })
    // When: базовая ветка уезжает вперёд, прогон кончается, и сессия разрешения
    // падает, не доведя конфликт до конца
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card line\n',
      message: 'the card changes the shared file',
    })
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator line\n')
    live.repository.commitAll(live.repository.repo, 'the operator changes the shared file')
    await respond(live, work.sessionId, 'completed', { text: 'the shared file is changed' })
    await waitForCard(live, task => task.isolation?.sync?.status === 'conflict')
    // Сессия разрешения должна быть действительно поднята до её падения
    await waitForHost(live, () =>
      live.host.creates.length === 2 && (live.host.sessions.get(lastOpenedSession(live) ?? '')?.running ?? false),
    { timeoutMs: 40_000 })
    await settle()
    await respond(live, lastOpenedSession(live), 'error', { text: 'the resolution session crashed' })
    await settle()

    // Then: карточка остаётся в «Тесте» с меткой конфликта, база не тронута
    const waiting = card(live)
    expect(waiting.status).toBe('test')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(readOn(live, 'main', 'base.txt')).toBe('the operator line\n')
    expect(cardLabels(waiting).map(mark => mark.key)).toContain('card.label.baseConflict')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the marks a phase leaves on the card', () => {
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
