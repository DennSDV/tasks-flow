/**
 * The board's own test runner: the process the board starts to find out
 * whether a change works.
 *
 * The board runs the project's test SCRIPT — not a model, not a tester session.
 * The script lives in the repository and writes down what it found; the board
 * reads that report and judges the card by it. The board knows two things
 * about the script: the command that runs it and the path of the report it
 * writes (both are settings of the board, not of the card).
 *
 * What this module owns:
 *
 * - the RUN itself: the command in a given directory, the wait for its end,
 *   the timeout that stops it, the exit code and the duration;
 * - the SETTINGS: which settings a run uses (resolveTestSettings — the
 *   project's test passport wins over the board's global settings, and the
 *   board's settings stand when the project has no passport);
 * - the OUTPUT: the tail of what the script printed, bounded, so a card can
 *   show why a test failed without storing a whole build log;
 * - the REPORT: the file the script wrote, read and parsed against the
 *   contract of `core/test-report.ts`.
 *
 * What it deliberately does NOT own: the phase the test runs in, the checkout
 * the test runs in (the caller prepares it and the runner works inside it) and
 * what the card does with the result (the caller writes it on the card).
 *
 * An environment that fails is neither green nor red: a checkout that could
 * not be made, a process that could not be started — those leave the card
 * without a report, and a card without a report waits for a person.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseTestReport, testOutcomeOfReport, TEST_REPORT_ENV_VAR, type TestCheck, type TestOutcome } from '../core/test-report.ts'
import { DEFAULT_TEST_TIMEOUT_MINUTES } from '../core/test-gate.ts'
import type { TestPassport } from '../core/test-passport.ts'
import type { CardTestResult } from '../core/tasks.ts'
import type { CardIsolation } from '../core/branch-isolation.ts'
import type { GitRunner } from './git-branch.ts'
import { createCardTestCheckout, createWorkspaceTestCheckout, removeTestCheckout } from './branch-isolation.ts'

/**
 * How much of the script's output the board keeps.
 *
 * The tail is what a person reads to understand a failure, and a build log is
 * far too large to store on a card: the last few thousand characters hold the
 * reason, the rest is noise.
 */
export const DEFAULT_TEST_OUTPUT_TAIL_LIMIT = 4000

/**
 * How much output the runner buffers before it stops collecting.
 *
 * The buffer is bounded so a script that prints megabytes cannot take the
 * Host down; what is kept is the tail of it.
 */
const MAX_TEST_OUTPUT_BYTES = 1024 * 1024

/** The settings of the board's test: the command, the report and the bound. */
export interface BoardTestSettings {
  /** The command the board runs, in the root of the checkout the test runs in. */
  command: string
  /** Where the script writes its report, relative to the root of that checkout. */
  reportPath: string
  /** How long the board waits for the script, in minutes. */
  timeoutMinutes: number
}

/** What one run of the test script produced. */
export interface TestScriptRun {
  /** How the run ended. */
  outcome: TestOutcome
  /** The exit code of the script, when it ended on its own. */
  exitCode?: number
  /** How long the run took, in milliseconds. */
  durationMs: number
  /** The checks of the report, when a report was received. */
  checks?: TestCheck[]
  /** The tail of the script's output. */
  outputTail?: string
  /** Why the run could not conclude, when it could not. */
  error?: string
}

/**
 * The settings of a board that has no test at all.
 *
 * A board with no command has no test: that is a state of the card, not a
 * broken configuration, and the runner says so instead of failing.
 *
 * @param settings - the settings the board carries, if any.
 * @returns the settings in use, with the defaults filled in.
 */
export function boardTestSettingsOf(settings?: Partial<BoardTestSettings>): BoardTestSettings {
  return {
    command: settings?.command ?? '',
    reportPath: settings?.reportPath ?? '',
    timeoutMinutes: settings?.timeoutMinutes ?? DEFAULT_TEST_TIMEOUT_MINUTES,
  }
}

/**
 * The settings one test run uses: the project's passport wins, the board
 * stands behind it.
 *
 * A repository that carries a valid test passport (read from the BASE branch
 * by `probeTestInfra`, never from the working copy) owns its own test: the
 * passport's command and report path replace the board's global settings, and
 * its timeout replaces the board's when it names one. A project without a
 * passport behaves exactly as before: the board's settings are the settings.
 *
 * The function is pure so the rule itself, not only its call sites, is what
 * the tests pin.
 *
 * @param board - the board's global test settings, if any.
 * @param passport - the passport the probe read from the base branch, if any.
 * @returns the settings the test runs with.
 */
export function resolveTestSettings(
  board?: Partial<BoardTestSettings>,
  passport?: TestPassport | null,
): BoardTestSettings {
  const base = boardTestSettingsOf(board)
  if (passport === undefined || passport === null) return base
  if (passport.command.trim() === '') return base
  return {
    command: passport.command,
    reportPath: passport.reportPath,
    timeoutMinutes: passport.timeoutMinutes ?? base.timeoutMinutes,
  }
}

/**
 * The tail of the text a script printed.
 *
 * @param text - everything the script printed.
 * @param limit - how many characters the tail holds.
 * @returns the tail.
 */
function tailOf(text: string, limit: number): string {
  if (limit <= 0) return ''
  return text.length <= limit ? text : text.slice(text.length - limit)
}

/**
 * Stop a process and everything it started.
 *
 * The script is a shell command, so the process that dies is rarely the one
 * that does the work: the children have to go with it, or the timeout would
 * leave a build running behind the card.
 *
 * @param pid - the id of the process to stop.
 * @param kill - the function that stops a process tree.
 */
function stopProcessTree(pid: number | undefined, kill: (pid: number) => void): void {
  if (pid === undefined) return
  try {
    kill(pid)
  } catch {
    // A process that is already gone is the outcome the caller wanted.
  }
}

/**
 * Run the board's test script in a directory and read the report it wrote.
 *
 * The rules of the contract live in `core/test-report.ts`: the report decides
 * whether the test is red, the exit code alone never does, and a missing
 * report is not a red test but no test at all.
 *
 * @param options - the command, the directory, the report and the bound.
 * @returns what the run produced.
 */
export async function runTestScript(options: {
  command: string
  cwd: string
  /** The path of the report file; absolute, or relative to the directory. */
  reportPath: string
  /** How long the script may run, in milliseconds. */
  timeoutMs: number
  /** Extra environment for the script (the report path among them). */
  env?: Record<string, string | undefined>
  /** How many characters of output the tail holds. */
  outputTailLimit?: number
  /** The clock of the runner, for the duration. */
  now?: () => number
}): Promise<TestScriptRun> {
  const now = options.now ?? Date.now
  const limit = options.outputTailLimit ?? DEFAULT_TEST_OUTPUT_TAIL_LIMIT
  const command = options.command.trim()
  if (command === '') {
    return { outcome: 'not-configured', durationMs: 0 }
  }
  const startedAt = now()
  const reportPath = options.reportPath.trim() === '' ? undefined : resolve(options.cwd, options.reportPath.trim())
  const environment: NodeJS.ProcessEnv = { ...process.env }
  // The script learns where to write its report from the environment: the path
  // is absolute, because the script writes into the checkout it runs in and
  // the board reads the file back from there.
  if (reportPath !== undefined) environment[TEST_REPORT_ENV_VAR] = reportPath
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete environment[key]
    else environment[key] = value
  }

  return await new Promise<TestScriptRun>((resolveRun) => {
    let output = ''
    let timedOut = false
    let settled = false
    const child = spawn(command, {
      cwd: options.cwd,
      shell: true,
      env: environment,
      windowsHide: true,
      // The script's own children are stopped with it: the timeout stops the
      // whole tree, not only the shell that started it.
      detached: process.platform !== 'win32',
    })
    const collect = (chunk: Buffer | string): void => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (output.length > MAX_TEST_OUTPUT_BYTES) output = tailOf(output, MAX_TEST_OUTPUT_BYTES)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const timer = setTimeout(() => {
      timedOut = true
      stopProcessTree(child.pid, (pid) => {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(pid), '/f', '/t'], { windowsHide: true, stdio: 'ignore' })
        } else {
          process.kill(-pid, 'SIGKILL')
        }
      })
    }, Math.max(1, options.timeoutMs))
    const finish = (run: TestScriptRun): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveRun(run)
    }
    child.on('error', (error: Error) => {
      finish({
        outcome: 'no-report',
        durationMs: now() - startedAt,
        outputTail: tailOf(output, limit),
        error: `the test command could not be started: ${error.message}`,
      })
    })
    child.on('close', (code: number | null) => {
      const durationMs = now() - startedAt
      const outputTail = tailOf(output, limit)
      if (timedOut) {
        finish({ outcome: 'timeout', durationMs, outputTail, error: `the test command ran past its timeout of ${options.timeoutMs} ms and was stopped` })
        return
      }
      const exitCode = code ?? undefined
      if (reportPath === undefined || !existsSync(reportPath)) {
        finish({
          outcome: 'no-report',
          durationMs,
          outputTail,
          ...(exitCode === undefined ? {} : { exitCode }),
          error: 'the test script wrote no report',
        })
        return
      }
      let text: string
      try {
        text = readFileSync(reportPath, 'utf8')
      } catch (error) {
        finish({
          outcome: 'no-report',
          durationMs,
          outputTail,
          ...(exitCode === undefined ? {} : { exitCode }),
          error: `the report of the test could not be read: ${error instanceof Error ? error.message : String(error)}`,
        })
        return
      }
      const checks = parseTestReport(text)
      if (checks === undefined) {
        finish({
          outcome: 'no-report',
          durationMs,
          outputTail,
          ...(exitCode === undefined ? {} : { exitCode }),
          error: 'the report of the test could not be read',
        })
        return
      }
      finish({
        outcome: testOutcomeOfReport(checks),
        durationMs,
        checks,
        outputTail,
        ...(exitCode === undefined ? {} : { exitCode }),
      })
    })
  })
}

/**
 * The record a card carries after the board ran its test.
 *
 * @param run - what the run produced.
 * @param options - the command, the commit and the attempt the run belonged to.
 * @returns the record to write on the card.
 */
export function testResultOf(run: TestScriptRun, options: { command: string; commit?: string; attempt?: number; ranAt?: number }): CardTestResult {
  return {
    outcome: run.outcome,
    command: options.command,
    ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }),
    durationMs: run.durationMs,
    ...(run.checks === undefined ? {} : { checks: run.checks }),
    ...(run.outputTail === undefined ? {} : { outputTail: run.outputTail }),
    ...(options.commit === undefined ? {} : { commit: options.commit }),
    ...(options.attempt === undefined ? {} : { attempt: options.attempt }),
    ...(run.error === undefined ? {} : { error: run.error }),
    ...(options.ranAt === undefined ? {} : { ranAt: options.ranAt }),
  }
}

/**
 * What the board needs to know to test one card.
 */
export interface CardTestRequest {
  /** The git runner the checkouts are made with. */
  git: GitRunner
  /** The card under test. */
  cardId: string
  /** The settings of the board's test. */
  settings: BoardTestSettings
  /**
   * The test passport of the project, as the board read it from the BASE
   * branch. The passport wins over the settings above (resolveTestSettings);
   * absent, null or blank, the board's settings stand. The caller reads it —
   * the runner never does, because the card's own checkout is not a source of
   * truth about its test.
   */
  passport?: TestPassport | null
  /** The isolation of the card, when it has one. */
  isolation?: CardIsolation
  /** The workspace of the card, for a card without isolation. */
  workspacePath?: string
  /** Which attempt this is. */
  attempt?: number
  /** The clock of the runner. */
  now?: () => number
}

/**
 * Test one card: make the checkout, run the script, read the report, close
 * the checkout.
 *
 * The checkout is a TEMPORARY one, and it is the only place the test runs in:
 *
 * - an isolated card is tested at the TIP of its own branch, so the test
 *   judges the work of the card as it stands;
 * - a card without isolation is tested at the HEAD of the working copy the
 *   card worked in, so the test judges the project with the card's work in it.
 *
 * The command that runs is the project's own when the project declares one:
 * the passport the caller read from the base branch wins over the board's
 * global settings, so a project that configured its test does not read as
 * "test not configured" merely because the board has no global command.
 *
 * The operator's own checkout is never written to, and the checkout of the
 * test is gone when the run ends.
 *
 * @param request - what the board needs to know to test the card.
 * @returns the record to write on the card.
 */
export async function runCardTest(request: CardTestRequest): Promise<CardTestResult> {
  const now = request.now ?? Date.now
  const settings = resolveTestSettings(request.settings, request.passport)
  if (settings.command.trim() === '') {
    return testResultOf({ outcome: 'not-configured', durationMs: 0 }, { command: '', ranAt: now() })
  }
  const checkout = request.isolation !== undefined
    ? createCardTestCheckout(request.git, request.isolation, { cardId: request.cardId })
    : request.workspacePath === undefined
      ? { error: 'the card names no workspace the test could run in' }
      : createWorkspaceTestCheckout(request.git, request.workspacePath, { cardId: request.cardId })
  if ('error' in checkout) {
    return testResultOf(
      { outcome: 'no-report', durationMs: 0, error: checkout.error },
      { command: settings.command, ranAt: now() },
    )
  }
  const reportPath = settings.reportPath.trim() === '' ? '' : resolve(checkout.path, settings.reportPath.trim())
  try {
    const run = await runTestScript({
      command: settings.command,
      cwd: checkout.path,
      reportPath,
      timeoutMs: settings.timeoutMinutes * 60_000,
    })
    return testResultOf(run, {
      command: settings.command,
      commit: checkout.commit,
      ...(request.attempt === undefined ? {} : { attempt: request.attempt }),
      ranAt: now(),
    })
  } finally {
    removeTestCheckout(request.git, checkout.repositoryRoot, checkout.path)
  }
}
