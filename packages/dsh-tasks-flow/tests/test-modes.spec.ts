/**
 * The test modes of a card: off, manual and auto with a budget of automatic
 * fixes.
 *
 * The contract, which these cases hold against the REAL board (a real ledger,
 * a real host service, a real git and a real child process for the test
 * script), comes from the design of the test column:
 *
 * - `off` — the card has no test stage: after the review its work is merged
 *   and the card is done;
 * - `manual` — the board runs the script and shows what it found, and the card
 *   waits for a person either way;
 * - `auto` — the board takes the stage itself, and a red test may cost the
 *   card up to X automatic fixes: the board starts a rework run of its own,
 *   with the red checks and the tail of the output in the prompt;
 * - the fixes are spent IN A ROW: a person who sends the card back to work
 *   starts the count again at zero;
 * - a report that never arrived, a board without a test command and a script
 *   that timed out are NOT red tests: the card waits for a person and no fix is
 *   spent on them.
 *
 * The stand is the shared one (`tests/harness/workflow.ts`); the board's own
 * test is a real child process, so the cases wait for it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  apply,
  card,
  cleanup,
  lastOpenedSession,
  respond,
  scenario,
  settle,
  waitForCard,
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
  command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'unit\', status: \'failed\', message: \'the widget does not work\' }] }))"',
}

/** Тест-скрипт, который отчёт не пишет вовсе. */
const SILENT_TEST: ScenarioBoardTest = { command: 'node -e "process.exit(0)"' }

/**
 * Сценарий с карточкой, у которой задан режим теста.
 *
 * @param options - как устроена карточка.
 * @returns сценарий.
 */
function cardWith(options: {
  isolationMode?: 'worktree' | 'off'
  testMode?: 'off' | 'manual' | 'auto'
  testAutoFix?: number
  boardTest?: ScenarioBoardTest
}): WorkflowScenario {
  const live = scenario(options)
  open.push(live)
  return live
}

/**
 * Дождаться карточки, которая ждёт человека в «Тесте».
 *
 * @param live - сценарий.
 * @returns карточка в колонке теста.
 */
async function waitingInTest(live: WorkflowScenario): Promise<ReturnType<typeof card>> {
  return await waitForCard(live, task => task.status === 'test' && task.testResult !== undefined)
}

describe('the mode off', () => {
  it('operator sees a card that owes no test finish in the done column', async () => {
    // Given: карточка без теста, чья работа закончилась
    const live = cardWith({ testMode: 'off', boardTest: RED_TEST })

    // When: работа закончилась
    await workOnTheCard(live)

    // Then: карточка завершена, тест не запускался
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.testResult).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the mode manual', () => {
  it('operator sees a card whose test the board ran wait for a person', async () => {
    // Given: карточка, чей тест судит человек
    const live = cardWith({ testMode: 'manual', boardTest: RED_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitingInTest(live)

    // Then: карточка ждёт человека, а её отчёт говорит, что тест красный
    expect(waiting.testResult?.outcome).toBe('failed')
    expect(waiting.testResult?.checks?.[0]?.name).toBe('unit')
    // И базовая ветка не тронута: слияния ещё не было
    expect(waiting.isolation?.merge.status).not.toBe('merged')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card whose test was green wait for a person too', async () => {
    // Given: карточка, чей тест судит человек, и зелёный скрипт
    const live = cardWith({ testMode: 'manual', boardTest: GREEN_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitingInTest(live)

    // Then: карточка всё равно ждёт человека
    expect(waiting.testResult?.outcome).toBe('passed')
    expect(waiting.isolation?.merge.status).not.toBe('merged')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card without isolation finish on a green test of its own', async () => {
    // Given: карточка без изоляции, чей тест доска ведёт сама
    const live = cardWith({ isolationMode: 'off', testMode: 'auto', testAutoFix: 0, boardTest: GREEN_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)

    // Then: карточка закрыта — сливать и синхронизировать нечего
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.testResult?.outcome).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the mode auto without fixes', () => {
  it('operator sees a red test leave the card waiting, with no rework of its own', async () => {
    // Given: карточка, чей тест доска ведёт сама, но без права на доработку
    const live = cardWith({ testMode: 'auto', testAutoFix: 0, boardTest: RED_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitingInTest(live)

    // Then: карточка ждёт человека, и доска не открыла ни одного прогона
    expect(waiting.testResult?.outcome).toBe('failed')
    expect(waiting.testAutoFixSpent ?? 0).toBe(0)
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the mode auto with fixes', () => {
  it('operator sees the board spend one fix of its own on a red test', async () => {
    // Given: карточка, которой доска может доработать один раз
    const live = cardWith({ testMode: 'auto', testAutoFix: 1, boardTest: RED_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)

    // Then: доска открыла прогон доработки сам
    const reworking = await waitForCard(live, task => task.status === 'running' && task.testAutoFixSpent === 1)
    expect(reworking.executions.at(-1)?.rework?.origin).toBe('test')
    // И в промпте прогона — красные пункты и хвост вывода
    const prompt = live.host.prompts.at(-1)?.text ?? ''
    expect(prompt).toContain('unit')
    expect(prompt).toContain('the widget does not work')
    // И только они: промпт доработки, продолжающей диалог карточки, не
    // повторяет инструкцию первого шага — она уже в этом диалоге
    expect(prompt).not.toContain('do the work')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait for a person when the fixes are spent', async () => {
    // Given: карточка, которой доска может доработать один раз
    const live = cardWith({ testMode: 'auto', testAutoFix: 1, boardTest: RED_TEST })

    // When: работа закончилась, доска прогнала скрипт и потратила свою доработку
    await workOnTheCard(live)
    await waitForCard(live, task => task.status === 'running' && task.testAutoFixSpent === 1)

    // And the rework run answers, and the test runs again, red
    await respond(live, lastOpenedSession(live), 'completed', { text: 'the work is done' })
    const waiting = await waitingInTest(live)

    // Then: карточка ждёт человека — её единственная доработка уже потрачена
    expect(waiting.testAutoFixSpent).toBe(1)
    expect(waiting.testResult?.outcome).toBe('failed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the board spend two fixes in a row', async () => {
    // Given: карточка, которой доска может доработать дважды
    const live = cardWith({ testMode: 'auto', testAutoFix: 2, boardTest: RED_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    await waitForCard(live, task => task.status === 'running' && task.testAutoFixSpent === 1)

    // And the first rework answers, and the test runs again, red
    await respond(live, lastOpenedSession(live), 'completed', { text: 'the work is done' })
    const second = await waitForCard(live, task => task.status === 'running' && task.testAutoFixSpent === 2)

    // Then: вторая доработка открыта, и карточка ждёт человека после неё
    expect(second.executions.at(-1)?.rework?.origin).toBe('test')
    await respond(live, lastOpenedSession(live), 'completed', { text: 'the work is done' })
    const waiting = await waitingInTest(live)
    expect(waiting.testAutoFixSpent).toBe(2)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the fixes of a card', () => {
  it('operator sending the card back to work starts the count again', async () => {
    // Given: карточка, у которой доска потратила свою доработку
    const live = cardWith({ testMode: 'auto', testAutoFix: 1, boardTest: RED_TEST })
    await workOnTheCard(live)
    await waitForCard(live, task => task.status === 'running' && task.testAutoFixSpent === 1)
    await respond(live, lastOpenedSession(live), 'completed', { text: 'the work is done' })
    const waiting = await waitingInTest(live)
    expect(waiting.testAutoFixSpent).toBe(1)

    // When: человек отправляет карточку в доработку
    apply(live, { kind: 'test-rework', taskId: live.cardId })
    await settle()

    // Then: счётчик начинается заново, а карточка работает
    const reworked = card(live)
    expect(reworked.testAutoFixSpent).toBe(0)
    expect(reworked.status).toBe('running')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('the states that are not red', () => {
  it('operator sees a missing report leave the card waiting, with no fix spent', async () => {
    // Given: карточка, которой доска может доработать, но скрипт отчёта не пишет
    const live = cardWith({ testMode: 'auto', testAutoFix: 2, boardTest: SILENT_TEST })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitForCard(live, task => task.status === 'test' && task.testResult !== undefined)

    // Then: карточка ждёт человека, отчёта нет, и доработка не потрачена
    expect(waiting.testResult?.outcome).toBe('no-report')
    expect(waiting.testAutoFixSpent ?? 0).toBe(0)
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a board without a test command leave the card waiting', async () => {
    // Given: карточка, которой доска может доработать, но у доски нет команды теста
    const live = cardWith({ testMode: 'auto', testAutoFix: 2 })

    // When: работа закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitForCard(live, task => task.status === 'test' && task.testResult !== undefined)

    // Then: карточка ждёт человека, и доработка не потрачена
    expect(waiting.testResult?.outcome).toBe('not-configured')
    expect(waiting.testAutoFixSpent ?? 0).toBe(0)
    expect(live.host.creates).toHaveLength(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
