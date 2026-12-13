/**
 * The test gate of a card: the mode the board takes the card's test stage in,
 * and the number of automatic fixes it may spend on a red test.
 *
 * The gate has three modes:
 *
 * - `off` — the card has no test stage at all.
 * - `manual` — the board runs the test script and shows the report, and the
 *   card waits for a person either way.
 * - `auto` — the board runs the test script and, when the test is red, may
 *   spend up to {@link TEST_AUTO_FIX_MAX} automatic fixes on it.
 *
 * The gate replaced the pair of fields a card used to carry (`needTest` and
 * `needTestMode`), and the migration of the old cards is part of this module:
 * a card that asked for no test asks for none now, a card that asked for a
 * test without naming the mode asks for the manual one, and a card that asked
 * for the automatic one keeps it — with no automatic fixes to spend yet.
 *
 * Pure: no cordis, no filesystem, no git.
 */
import type { TestOutcome } from './test-report.ts'

/** How the board takes the card's test stage. */
export type TestMode = 'off' | 'manual' | 'auto'

/** Every mode this build knows. */
export const TEST_MODES: readonly TestMode[] = ['off', 'manual', 'auto']

/** The smallest number of automatic fixes a card may spend. */
export const TEST_AUTO_FIX_MIN = 0

/** The largest number of automatic fixes a card may spend. */
export const TEST_AUTO_FIX_MAX = 20

/** The number of automatic fixes a card starts with: none. */
export const DEFAULT_TEST_AUTO_FIX = 0

/**
 * The minutes a test script may run before the board stops it (default 60).
 *
 * The timeout belongs to the BOARD, not to the card: it says how long the
 * board waits for the project's own test script, and every card of the board
 * is tested under the same bound.
 */
export const DEFAULT_TEST_TIMEOUT_MINUTES = 60

/** The shortest timeout the board accepts, in minutes. */
export const TEST_TIMEOUT_MIN_MINUTES = 1

/** The longest timeout the board accepts, in minutes (a day). */
export const TEST_TIMEOUT_MAX_MINUTES = 24 * 60

/**
 * Read a timeout out of a stored value.
 *
 * Only a whole number of minutes inside the supported range is a timeout: a
 * fraction or a number outside the range is a value the Host would refuse.
 *
 * @param value - the stored value.
 * @returns the timeout in minutes, or undefined when the value is not one.
 */
export function normalizeTestTimeoutMinutes(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  if (value < TEST_TIMEOUT_MIN_MINUTES || value > TEST_TIMEOUT_MAX_MINUTES) return undefined
  return value
}

/**
 * Whether a value names a mode this build knows.
 * @param value - the value to test.
 * @returns whether the value is a known mode.
 */
export function isTestMode(value: unknown): value is TestMode {
  return typeof value === 'string' && (TEST_MODES as readonly string[]).includes(value)
}

/**
 * Read a mode out of a stored value.
 * @param value - the stored value.
 * @returns the mode, or undefined when the value names none.
 */
export function normalizeTestMode(value: unknown): TestMode | undefined {
  return isTestMode(value) ? value : undefined
}

/**
 * Read the number of automatic fixes out of a stored value.
 *
 * Only a whole number inside the supported range is a number of fixes: a
 * fraction, a negative number or a number above the ceiling is a value the
 * Host would refuse, so it never becomes one.
 *
 * @param value - the stored value.
 * @returns the number of fixes, or undefined when the value is not one.
 */
export function normalizeTestAutoFix(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  if (value < TEST_AUTO_FIX_MIN || value > TEST_AUTO_FIX_MAX) return undefined
  return value
}

/**
 * The mode a card that carries the OLD gate fields asks for now.
 *
 * The rules are the migration rules of the design:
 *
 * - a card that did not ask for a test asks for none (`off`);
 * - a card that asked for a test without naming the automatic mode asks for
 *   the manual one (`manual`);
 * - a card that asked for the automatic one keeps it (`auto`).
 *
 * @param row - the card's legacy gate fields.
 * @returns the mode the card asks for.
 */
export function testModeFromLegacy(row: { needTest?: unknown; needTestMode?: unknown }): TestMode {
  if (row.needTest !== true) return 'off'
  return row.needTestMode === 'auto' ? 'auto' : 'manual'
}

/**
 * The gate a card carries, migrated from the fields it was written with.
 *
 * A card that already names a mode keeps it: the migration only speaks for the
 * cards that were written before the mode existed.
 *
 * @param row - the stored card fields.
 * @returns the mode and the number of automatic fixes of the card.
 */
export function migrateTestGate(row: { testMode?: unknown; testAutoFix?: unknown; needTest?: unknown; needTestMode?: unknown }): {
  testMode: TestMode
  testAutoFix?: number
} {
  const mode = normalizeTestMode(row.testMode) ?? testModeFromLegacy(row)
  if (mode !== 'auto') return { testMode: mode }
  return { testMode: mode, testAutoFix: normalizeTestAutoFix(row.testAutoFix) ?? DEFAULT_TEST_AUTO_FIX }
}

/**
 * Read the counter of spent automatic fixes out of a stored value.
 *
 * The counter counts the automatic fixes a card has spent IN A ROW: it starts
 * at zero, grows with every automatic rework the board spends, and is reset by
 * a person who sends the card back to work. Only a whole number that is not
 * negative is a counter.
 *
 * @param value - the stored value.
 * @returns the counter, or undefined when the value is not one.
 */
export function normalizeAutoFixSpent(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  if (value < 0) return undefined
  return value
}

/**
 * The number of automatic fixes a card may still spend on a red test.
 *
 * Only the `auto` mode spends anything: the other modes carry no budget at
 * all, and a card that names no budget in the `auto` mode starts with none.
 *
 * @param task - the card whose budget is read.
 * @returns the number of fixes the card may still spend.
 */
export function autoFixBudget(task: {
  testMode?: TestMode
  testAutoFix?: number
  needTest?: unknown
  needTestMode?: unknown
  /**
   * The gate override of the card's current run, when it carries one.
   *
   * A continuation of an open question may ask for the automatic test without
   * the card being turned into one that always tests, so the mode and the
   * budget of the override are read before the card's own — the same order
   * every other gate of a run reads them in.
   */
  runGates?: { testMode?: unknown; testAutoFix?: unknown }
}): number {
  const mode = normalizeTestMode(task.runGates?.testMode) ?? normalizeTestMode(task.testMode) ?? testModeFromLegacy(task)
  if (mode !== 'auto') return 0
  return normalizeTestAutoFix(task.runGates?.testAutoFix) ?? normalizeTestAutoFix(task.testAutoFix) ?? DEFAULT_TEST_AUTO_FIX
}

/**
 * Why the board decided what it decided about a red test.
 *
 * - `red-test` — the test was red and the card may still spend an automatic
 *   fix on it.
 * - `exhausted` — the test was red and the card has spent every fix it had.
 * - `no-report` — no report was received: the card waits for a person.
 * - `not-configured` — the board has no test command: the card waits for a
 *   person.
 * - `timeout` — the script ran past its timeout: the card waits for a person.
 * - `passed` — the test was green: there is nothing to fix.
 * - `not-auto` — the card's gate is not the automatic one: a person decides.
 */
export type AutoFixReason = 'red-test' | 'exhausted' | 'no-report' | 'not-configured' | 'timeout' | 'passed' | 'not-auto'

/**
 * What the board does with the result of its own test.
 *
 * The decision is one pure function of the card's gate, of the counter of
 * spent fixes and of what the test found, so the board, the browser and the
 * tests read the same answer.
 */
export interface AutoFixDecision {
  /** Whether the board may start an automatic rework run of its own. */
  rework: boolean
  /** Why the board decided this way. */
  reason: AutoFixReason
  /** The number of automatic fixes the card has already spent. */
  spent: number
  /** The number of automatic fixes the card may spend. */
  budget: number
}

/**
 * Decide what the board does with the result of the test it just ran.
 *
 * The rules are the rules of the design:
 *
 * - a RED test is the only thing an automatic fix is spent on;
 * - a missing report, a board without a test command and a timed-out script
 *   are NOT red tests: the card waits for a person in every one of them, and
 *   no automatic fix is ever spent on them;
 * - the automatic fixes of a card are spent IN A ROW: once the card has spent
 *   every fix its gate allows, the next red test waits for a person.
 *
 * @param input - the gate of the card, the counter of spent fixes and what the
 *   test found.
 * @returns the decision.
 */
export function decideAutoFix(input: { mode: TestMode; budget: number; spent: number; outcome: TestOutcome }): AutoFixDecision {
  const spent = Math.max(0, input.spent)
  const budget = Math.max(0, input.budget)
  if (input.outcome === 'no-report') return { rework: false, reason: 'no-report', spent, budget }
  if (input.outcome === 'not-configured') return { rework: false, reason: 'not-configured', spent, budget }
  if (input.outcome === 'timeout') return { rework: false, reason: 'timeout', spent, budget }
  if (input.outcome === 'passed') return { rework: false, reason: 'passed', spent, budget }
  if (input.mode !== 'auto') return { rework: false, reason: 'not-auto', spent, budget }
  if (spent >= budget) return { rework: false, reason: 'exhausted', spent, budget }
  return { rework: true, reason: 'red-test', spent, budget }
}
