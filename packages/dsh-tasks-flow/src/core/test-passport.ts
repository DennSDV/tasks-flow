/**
 * The test passport of a project: `.dsh-tasks-flow/test.json` in the repository
 * root, naming the command that tests the project, the report the script
 * writes, how long the board may wait for it, and the runner file behind the
 * command (the design `docs/design/2026-12-13-test-infrastructure-bootstrap.md`).
 *
 * The passport belongs to the REPOSITORY, and the board reads it from the base
 * branch — never from the working copy — so the card whose test is judged
 * cannot substitute that test with its own commit. This module owns only the
 * SHAPE: parsing is strict and never throws, because the text comes from a
 * file any project may have written by hand.
 *
 * Strictness rules:
 *
 * - the command and the report path are required and non-blank: a passport
 *   that cannot name a runnable command or a readable report is no passport;
 * - the timeout keeps the board's own bounds (`core/test-gate.ts`): a passport
 *   can never ask the board to wait past what the settings page would allow;
 * - a declared runner must be a non-blank name (the probe checks the FILE,
 *   which is git's business, not this parser's);
 * - unknown fields are ignored, so a future passport key does not break an
 *   old board.
 *
 * Pure: no cordis, no filesystem, no git.
 */
import { normalizeTestTimeoutMinutes } from './test-gate.ts'

/** What the board knows about a project's own test from its passport. */
export interface TestPassport {
  /** The command the board runs to test the project. */
  command: string
  /** Where the script writes its report, relative to the checkout root. */
  reportPath: string
  /** How long the board waits for the script, in minutes; the board default when absent. */
  timeoutMinutes?: number
  /** The runner file behind the command, checked for existence in the base tree. */
  runner?: string
}

/**
 * Read a non-blank string field, trimmed.
 *
 * @param value - the stored value.
 * @returns the trimmed text, or undefined when it is not a usable string.
 */
function requiredString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Parse the JSON text of a test passport.
 *
 * The function never throws: any text that does not describe a valid passport
 * is answered with `null`, which is how the board tells "no passport" from a
 * decision it has to make about the project.
 *
 * @param raw - the file text of `.dsh-tasks-flow/test.json`.
 * @returns the passport, or null when the text is not one.
 */
export function parseTestPassport(raw: string): TestPassport | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const source = data as Record<string, unknown>
  const command = requiredString(source.command)
  if (command === undefined) return null
  const reportPath = requiredString(source.reportPath)
  if (reportPath === undefined) return null
  const passport: TestPassport = { command, reportPath }
  if (source.timeoutMinutes !== undefined) {
    const timeoutMinutes = normalizeTestTimeoutMinutes(source.timeoutMinutes)
    if (timeoutMinutes === undefined) return null
    passport.timeoutMinutes = timeoutMinutes
  }
  if (source.runner !== undefined) {
    const runner = requiredString(source.runner)
    if (runner === undefined) return null
    passport.runner = runner
  }
  return passport
}
