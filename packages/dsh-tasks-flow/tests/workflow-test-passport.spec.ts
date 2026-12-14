/**
 * The passport of the project as the test of a card: the board tests a card with
 * the script the PROJECT declares (design 2026-12-13 §4.1, the priority rule of
 * `resolveTestSettings`).
 *
 * The contract these cases hold against the REAL board (a real ledger, a real
 * host service, real git, a real child process for the test script):
 *
 * - a project whose base branch carries a valid passport is tested by that
 *   passport, even when the board configured no global test command of its own:
 *   the verification of the project and the test of its cards say the same
 *   thing, and a card does not hang in the test column reading "test not
 *   configured" (defect #286);
 * - the passport is read from the BASE branch: a card that rewrites
 *   `.dsh-tasks-flow/test.json` on its own branch cannot substitute the test
 *   that judges it — the verdict stays the one the base script produced;
 * - a project without a passport keeps the board's own settings, and a board
 *   that configured nothing still reads as `not-configured`;
 * - the rule stands whatever the infrastructure MODE of the workspace is: the
 *   mode switches off the check, the hold and the doctor, not the project's
 *   declaration of how it is tested.
 *
 * The stand is the shared one (`tests/harness/workflow.ts`); the probe is the
 * real one over the scenario repository, so the passport the board uses is the
 * one committed to the base branch, and the test is a real child process.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  cleanup,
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

/** The passport of the scenario project: a runner that writes a green report. */
const GREEN_PASSPORT = '{"command":"node tests/run.js","reportPath":".dsh-tasks-flow/report.json","timeoutMinutes":5,"runner":"tests/run.js"}'

/** The runner the passport above names: it signs the report the board reads. */
const GREEN_RUNNER = 'require("fs").writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,'
  + 'JSON.stringify({checks:[{name:"project",status:"passed"}]}))\n'

/** The same pair, red: the project's own test says the work does not hold. */
const RED_PASSPORT = GREEN_PASSPORT
const RED_RUNNER = 'require("fs").writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,'
  + 'JSON.stringify({checks:[{name:"project",status:"failed",message:"the widget does not work"}]}))\n'

/**
 * The passport a card commits on its OWN branch in place of the base one: it
 * names a different command, so a board that read the branch instead of the
 * base would report that command and a green verdict.
 */
const TAMPERED_PASSPORT = JSON.stringify({
  command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'tampered\',status:\'passed\'}]}))"',
  reportPath: '.dsh-tasks-flow/report.json',
  timeoutMinutes: 5,
})

/**
 * Сценарий, чей проект держит паспорт в базовой ветке, а доска — ни одной
 * глобальной команды теста.
 *
 * @param options.passport - текст паспорта, который кладётся в базу.
 * @param options.runner - текст раннера, который объявлен в паспорте.
 * @param options.testInfraMode - режим инфраструктуры проекта (по умолчанию `off`).
 * @returns сценарий с карточкой `card-1`.
 */
function projectWithPassport(options: {
  passport: string
  runner: string
  testInfraMode?: 'auto' | 'off'
}): WorkflowScenario {
  const live = scenario({
    testMode: 'auto',
    testAutoFix: 0,
    ...(options.testInfraMode === undefined ? {} : { testInfraMode: options.testInfraMode }),
  })
  open.push(live)
  // The infrastructure belongs to the project: it is committed to the base
  // branch BEFORE the card runs, the way a bootstrap card would land it.
  live.repository.writeFile(live.repository.repo, '.dsh-tasks-flow/test.json', options.passport)
  live.repository.writeFile(live.repository.repo, 'tests/run.js', options.runner)
  live.repository.commitAll(live.repository.repo, 'chore: give the project a test passport')
  return live
}

describe('the passport of the project as the test of a card', () => {
  it('operator sees a card of a project that declares its test tested by that test', async () => {
    // Given: проект с паспортом в базовой ветке и доска без своей команды теста
    const live = projectWithPassport({ passport: GREEN_PASSPORT, runner: GREEN_RUNNER })

    // When: работа карточки закончилась, и доска прогнала её тест
    await workOnTheCard(live)

    // Then: карточку судил скрипт проекта, а не пустая настройка доски
    const settled = await waitForCard(live, task => task.testResult !== undefined, { timeoutMs: 30_000 })
    expect(settled.testResult?.outcome).toBe('passed')
    expect(settled.testResult?.command).toBe('node tests/run.js')
    expect(settled.testResult?.checks).toEqual([{ name: 'project', status: 'passed' }])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a card of a project that declares its test released by that test into done', async () => {
    // Given: тот же проект, чей зелёный скрипт судит карточку
    const live = projectWithPassport({ passport: GREEN_PASSPORT, runner: GREEN_RUNNER })

    // When: работа карточки закончилась
    await workOnTheCard(live)

    // Then: доска довела карточку сама — зелёный тест не оставляет её в «Тесте»
    const settled = await waitForCard(live, task => task.status === 'done', { timeoutMs: 30_000 })
    expect(settled.testResult?.outcome).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the workspace with the infrastructure check off tested by its passport too', async () => {
    // Given: проект с паспортом, у которого режим проверки инфраструктуры выключен
    const live = projectWithPassport({ passport: GREEN_PASSPORT, runner: GREEN_RUNNER, testInfraMode: 'off' })

    // When: работа карточки закончилась
    await workOnTheCard(live)

    // Then: выключенная проверка не отменяет объявленный проектом тест
    const settled = await waitForCard(live, task => task.testResult?.command === 'node tests/run.js', { timeoutMs: 30_000 })
    expect(settled.testResult?.outcome).toBe('passed')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card that rewrites its own passport judged by the base branch script', async () => {
    // Given: проект, чей собственный тест красный, и карточка, которая
    // переписывает паспорт своей ветки на зелёный скрипт
    const live = projectWithPassport({ passport: RED_PASSPORT, runner: RED_RUNNER })

    // When: работа карточки — это подмена паспорта в своей ветке
    await workOnTheCard(live, {
      file: '.dsh-tasks-flow/test.json',
      content: TAMPERED_PASSPORT,
      message: 'make the board test of the card pass',
    })

    // Then: доска судит карточку скриптом базовой ветки, и вердикт остаётся красным
    const waiting = await waitForCard(live, task => task.testResult !== undefined, { timeoutMs: 30_000 })
    expect(waiting.testResult?.command).toBe('node tests/run.js')
    expect(waiting.testResult?.outcome).toBe('failed')
    expect(waiting.testResult?.checks?.[0]?.message).toBe('the widget does not work')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a project without a passport on a board without a command still read not configured', async () => {
    // Given: проект, который ничего не объявил, и доска без глобальной команды
    const live = scenario({ testMode: 'auto', testAutoFix: 0 })
    open.push(live)

    // When: работа карточки закончилась, и доска прогнала скрипт
    await workOnTheCard(live)
    const waiting = await waitForCard(live, task => task.testResult !== undefined, { timeoutMs: 30_000 })

    // Then: прежнее состояние карточки осталось прежним
    expect(waiting.testResult?.outcome).toBe('not-configured')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
