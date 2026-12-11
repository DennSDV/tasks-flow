/**
 * The contract of the report a board-run test script leaves behind.
 *
 * The board runs the project's own test script and reads what the script wrote
 * down: the script is the only source of truth about whether the change works,
 * and the board never asks a model whether it does. The script writes one JSON
 * file and names its path in the environment variable
 * {@link TEST_REPORT_ENV_VAR}:
 *
 * ```json
 * {
 *   "checks": [
 *     { "name": "typecheck", "status": "passed" },
 *     { "name": "unit", "status": "failed", "message": "3 tests failed" },
 *     { "name": "e2e", "status": "skipped", "message": "no browser on this host" }
 *   ]
 * }
 * ```
 *
 * The RULES of the contract:
 *
 * - RED is exactly one thing: at least one check with the status `failed`.
 *   Nothing else stops the card — a `skipped` check and a non-zero exit code
 *   are recorded on the card, but they do not turn it red.
 * - The report is MANDATORY: a missing file, a file that does not parse and a
 *   report whose check list is empty all mean "no report was received". That
 *   is not a red test either: the card waits for a person.
 * - A board with no test command configured has no test at all: that is the
 *   state "not configured", again not a red test.
 *
 * This module is pure: no cordis, no filesystem, no process. The Host half
 * (`src/host/test-runner.ts`) runs the script and hands the text here; the
 * rules themselves live in this one place, so the browser, the Host and the
 * tests all read them the same way.
 *
 * The prompt section this module builds is MODEL-VISIBLE text and therefore
 * English only.
 */

/** The state of one check in a report. */
export type TestCheckStatus = 'passed' | 'failed' | 'skipped'

/** Every status a report may name. */
export const TEST_CHECK_STATUSES: readonly TestCheckStatus[] = ['passed', 'failed', 'skipped']

/** One check the script reported. */
export interface TestCheck {
  /** The name of the check; this is what the card shows. */
  name: string
  /** What became of the check. */
  status: TestCheckStatus
  /** The check's own words about it; optional. */
  message?: string
}

/**
 * How a test run ended.
 *
 * - `passed` — the report was received and no check failed.
 * - `failed` — the report was received and at least one check failed.
 * - `no-report` — the report was missing, unreadable or empty; the card waits
 *   for a person.
 * - `not-configured` — the board has no test command; the card waits for a
 *   person.
 * - `timeout` — the script ran past its timeout and was stopped; the card
 *   waits for a person.
 */
export type TestOutcome = 'passed' | 'failed' | 'no-report' | 'not-configured' | 'timeout'

/** Every outcome a test run may end with. */
export const TEST_OUTCOMES: readonly TestOutcome[] = ['passed', 'failed', 'no-report', 'not-configured', 'timeout']

/**
 * Whether a value names an outcome this build knows.
 * @param value - the value to test.
 * @returns whether the value is a known outcome.
 */
export function isTestOutcome(value: unknown): value is TestOutcome {
  return typeof value === 'string' && (TEST_OUTCOMES as readonly string[]).includes(value)
}

/**
 * The environment variable the script reads the path of its report from.
 *
 * The path is absolute: the script writes into the checkout it runs in, and
 * the board reads the file back from there.
 */
export const TEST_REPORT_ENV_VAR = 'TASKS_FLOW_TEST_REPORT'

/**
 * Whether a value names a status of a check.
 * @param value - the value to test.
 * @returns whether the value is a known status.
 */
export function isTestCheckStatus(value: unknown): value is TestCheckStatus {
  return typeof value === 'string' && (TEST_CHECK_STATUSES as readonly string[]).includes(value)
}

/**
 * Read one check out of a parsed report.
 *
 * A check is only a check when it names itself and states a status this build
 * knows. Anything else makes the whole report unreadable: a report the board
 * cannot understand is a report it cannot judge, and half a report is no
 * better than none.
 *
 * @param value - the parsed entry.
 * @returns the check, or undefined when the entry is not one.
 */
function readCheck(value: unknown): TestCheck | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entry = value as Record<string, unknown>
  const name = entry.name
  if (typeof name !== 'string' || name.trim() === '') return undefined
  if (!isTestCheckStatus(entry.status)) return undefined
  const message = entry.message
  if (message !== undefined && typeof message !== 'string') return undefined
  return {
    name: name.trim(),
    status: entry.status,
    ...(message === undefined || message.trim() === '' ? {} : { message }),
  }
}

/**
 * Parse the text of a report into its checks.
 *
 * The report is mandatory, so an unreadable report and a report without a
 * single check are the same thing to the board: nothing was reported.
 *
 * @param text - the text of the report file.
 * @returns the checks of the report, or undefined when the report cannot be read.
 */
export function parseTestReport(text: string | undefined): TestCheck[] | undefined {
  if (text === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const checks = (parsed as Record<string, unknown>).checks
  if (!Array.isArray(checks)) return undefined
  const read: TestCheck[] = []
  for (const entry of checks) {
    const check = readCheck(entry)
    if (check === undefined) return undefined
    read.push(check)
  }
  return read.length === 0 ? undefined : read
}

/**
 * The checks that failed.
 * @param checks - the checks of a report.
 * @returns the failed ones, in the order the report named them.
 */
export function failedTestChecks(checks: readonly TestCheck[]): TestCheck[] {
  return checks.filter(check => check.status === 'failed')
}

/**
 * Whether a report is red: at least one check failed.
 *
 * This is the ONLY rule that makes a test red. A skipped check and a non-zero
 * exit code are recorded on the card and do not stop it.
 *
 * @param checks - the checks of a report.
 * @returns whether the report is red.
 */
export function testReportIsRed(checks: readonly TestCheck[]): boolean {
  return checks.some(check => check.status === 'failed')
}

/**
 * The outcome a report means.
 * @param checks - the checks of a report.
 * @returns `failed` when a check failed, `passed` otherwise.
 */
export function testOutcomeOfReport(checks: readonly TestCheck[]): 'passed' | 'failed' {
  return testReportIsRed(checks) ? 'failed' : 'passed'
}

/**
 * One line about a check: its name, its status and what it said about it.
 * @param check - the check to describe.
 * @returns the line.
 */
function checkLine(check: TestCheck): string {
  return check.message === undefined ? `- ${check.name} [${check.status}]` : `- ${check.name} [${check.status}]: ${check.message}`
}

/**
 * The prompt section a rework run carries: what the test found and what the
 * script printed.
 *
 * The section is model-visible text, so it is English only. It names the
 * FAILED checks — those are what the rework has to fix — and the tail of the
 * script's output, which is where the reason usually is.
 *
 * @param result - the checks of the report and the tail of the script's output.
 * @returns the prompt section, or an empty string when there is nothing to say.
 */
export function testFailurePromptSection(result: { checks?: readonly TestCheck[]; outputTail?: string }): string {
  const failed = failedTestChecks(result.checks ?? [])
  const tail = result.outputTail?.trim() ?? ''
  if (failed.length === 0 && tail === '') return ''
  const lines: string[] = ['## The board test reported a failure', '']
  if (failed.length > 0) {
    lines.push('The project test script reported these failed checks:', '')
    for (const check of failed) lines.push(checkLine(check))
    lines.push('')
  }
  if (tail !== '') {
    lines.push('The tail of the test script output:', '')
    lines.push('```', tail, '```', '')
  }
  return lines.join('\n')
}
