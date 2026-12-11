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
