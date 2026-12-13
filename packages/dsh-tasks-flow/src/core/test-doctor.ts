/**
 * The pure rules of the test doctor (design `docs/design/2026-12-13-test-
 * infrastructure-bootstrap.md`, §4.5).
 *
 * The doctor is a host-side cron check of the project's BASE branch: the board
 * runs the passport's full test command in a temporary checkout of the base and
 * reads the report of that run. A broken base produces one bug card per
 * workspace — never a second one while a doctor card is still open — and every
 * tick leaves a last result on the board for the settings surface to show.
 *
 * The rules that decide those moves live here, pure:
 *
 * - which cron a workspace gets, and when the doctor is silenced entirely
 *   (`testInfraMode: off` is the master switch, the flag only refines it);
 * - the failure classes that owe a card, exactly the design's five: a red
 *   report, a broken passport, a missing passport, a timeout, a command that
 *   could not start. An `error` outcome is the doctor's OWN fault (the check
 *   could not even be attempted) — reporting it as a project defect would be
 *   fiction, so it is recorded and never carded;
 * - the bug-card marker tag: display-only, no prompt prefix (contract
 *   `docs/features/tag-inheritance.md`), the dedup key (contract
 *   `docs/features/create-bug.md` owns the manual path; the doctor's card is
 *   the same kind of card, found the same way);
 * - the brief of the card, model-facing English like every host prompt
 *   (`docs/features/model-prompt-language.md`), with the operator-visible
 *   title in the board's own language like the bootstrap card's;
 * - a stored result is re-read through `normalizeDoctorRunRecord`, so a
 *   hand-edited ledger cannot smuggle an outcome this build cannot explain.
 */
import { isValidCron } from './schedule.ts'
import type { TestCheck } from './test-report.ts'
import { resolveTestInfraMode } from './test-infra.ts'
import type { TaskRecord } from './tasks.ts'

/** The marker tag of the doctor's bug card, named by the design. */
export const TEST_DOCTOR_TAG = 'test-doctor'

/** The doctor runs once a day when the deployment names no cron. */
export const DEFAULT_DOCTOR_CRON = '0 3 * * *'

/** How much of a one-line reason (probe or error) the record keeps. */
export const DOCTOR_REASON_LIMIT = 400

/** How much of the command output the record keeps — the runner's own tail limit. */
export const DOCTOR_TAIL_LIMIT = 4_000

/** Everything one doctor tick can end as; `error` is the doctor's own fault. */
export type DoctorOutcome =
  | 'passed' | 'failed' | 'no-report' | 'timeout' | 'missing' | 'broken' | 'no-code' | 'error'

const DOCTOR_OUTCOMES: readonly DoctorOutcome[] = ['passed', 'failed', 'no-report', 'timeout', 'missing', 'broken', 'no-code', 'error']

/** What the board remembers about the last doctor run of a workspace. */
export interface DoctorRunRecord {
  /** When the tick ran (board clock, ms). */
  ranAt: number
  /** How the full test of the base ended. */
  outcome: DoctorOutcome
  /** The command that was run, when one was. */
  command?: string
  /** The one-line why: probe reason, run error, or doctor fault. */
  reason?: string
  /** The checks of the report, when a report was received. */
  checks?: TestCheck[]
  /** The tail of the command output, when there was output. */
  outputTail?: string
}

/** Whether this outcome is one of the design's five classes of a broken base. */
export function isDoctorFailureOutcome(outcome: DoctorOutcome): boolean {
  return outcome === 'failed' || outcome === 'no-report' || outcome === 'timeout'
    || outcome === 'missing' || outcome === 'broken'
}

/**
 * The cron a workspace's doctor follows: the configured entry when it is a
 * valid 5-field expression, the daily default otherwise — a typo in a volatile
 * setting must not silence the check, it must only widen it.
 *
 * @param crons - the per-workspace cron map, if any.
 * @param workspaceId - the workspace to answer for.
 * @returns the cron expression to arm the timer with.
 */
export function resolveDoctorCron(crons: Record<string, unknown> | undefined, workspaceId: string): string {
  const entry = crons?.[workspaceId]
  if (typeof entry !== 'string') return DEFAULT_DOCTOR_CRON
  const trimmed = entry.trim()
  return trimmed !== '' && isValidCron(trimmed) ? trimmed : DEFAULT_DOCTOR_CRON
}

/**
 * Whether the doctor runs for a workspace at all. The infrastructure mode is
 * the master switch: `off` means the board asks nothing of this project's
 * tests, so the doctor falls silent even under an explicit enable flag.
 *
 * @param flags - the per-workspace enable map; only a strict `false` silences,
 *   anything broken reads as no entry, like every other doctor setting.
 * @param infraModes - the per-workspace test-infrastructure modes.
 * @param workspaceId - the workspace to answer for.
 * @returns whether the doctor is active.
 */
export function isDoctorActive(
  flags: Record<string, unknown> | undefined,
  infraModes: Record<string, unknown> | undefined,
  workspaceId: string,
): boolean {
  if (resolveTestInfraMode(infraModes, workspaceId) === 'off') return false
  return flags?.[workspaceId] !== false
}

/** Whether the card is the board's doctor bug card. */
export function isTestDoctorCard(task: TaskRecord): boolean {
  return (task.tags ?? []).some(tag => tag.name === TEST_DOCTOR_TAG)
}

/**
 * The workspace's doctor bug card while it is open. Done and archived cards do
 * not block a new report: a fixed-and-closed defect may come back, and then the
 * board says so again.
 *
 * @param tasks - all cards of the board.
 * @param workspaceId - the workspace to answer for.
 * @returns the open doctor card, when the workspace has one.
 */
export function openTestDoctorBugCard(tasks: readonly TaskRecord[], workspaceId: string): TaskRecord | undefined {
  return tasks.find(task => task.archivedAt === undefined
    && task.status !== 'done'
    && (task.workspaceId ?? '') === workspaceId
    && isTestDoctorCard(task))
}

/** Whether the workspace already has an open doctor card (the dedup). */
export function hasOpenTestDoctorBugCard(tasks: readonly TaskRecord[], workspaceId: string): boolean {
  return openTestDoctorBugCard(tasks, workspaceId) !== undefined
}

/** The marker tags of the doctor's bug card, in the create-input shape. */
export function testDoctorTags(): { name: string }[] {
  return [{ name: TEST_DOCTOR_TAG }]
}

function normalizeCheck(value: unknown): TestCheck | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.name !== 'string' || row.name.trim() === '') return undefined
  if (row.status !== 'passed' && row.status !== 'failed' && row.status !== 'skipped') return undefined
  const check: TestCheck = { name: row.name, status: row.status }
  if (row.message !== undefined) {
    if (typeof row.message !== 'string') return undefined
    check.message = row.message
  }
  return check
}

/**
 * Re-read a stored doctor result. Anything this build cannot explain is NO
 * result: the settings surface shows the last run the board can account for,
 * never a shape it has to guess at.
 *
 * @param value - the stored record.
 * @returns the record, or undefined when there is none to trust.
 */
export function normalizeDoctorRunRecord(value: unknown): DoctorRunRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.ranAt !== 'number' || !Number.isFinite(row.ranAt)) return undefined
  if (typeof row.outcome !== 'string' || !DOCTOR_OUTCOMES.includes(row.outcome as DoctorOutcome)) return undefined
  const record: DoctorRunRecord = { ranAt: row.ranAt, outcome: row.outcome as DoctorOutcome }
  if (row.command !== undefined) {
    if (typeof row.command !== 'string') return undefined
    if (row.command.trim() !== '') record.command = row.command.trim()
  }
  if (row.reason !== undefined) {
    if (typeof row.reason !== 'string') return undefined
    const reason = row.reason.trim()
    if (reason !== '') record.reason = reason.slice(0, DOCTOR_REASON_LIMIT)
  }
  if (row.checks !== undefined) {
    if (!Array.isArray(row.checks)) return undefined
    const checks: TestCheck[] = []
    for (const entry of row.checks) {
      const check = normalizeCheck(entry)
      if (check === undefined) return undefined
      checks.push(check)
    }
    record.checks = checks
  }
  if (row.outputTail !== undefined) {
    if (typeof row.outputTail !== 'string') return undefined
    if (row.outputTail !== '') record.outputTail = row.outputTail.slice(0, DOCTOR_TAIL_LIMIT)
  }
  return record
}

const DOCTOR_OUTCOME_LINES: Record<DoctorOutcome, string> = {
  passed: 'the full test of the base branch passed',
  failed: 'the full test of the base branch reported failed checks',
  'no-report': 'the test command of the base branch produced no report (it may not have started at all)',
  timeout: 'the full test of the base branch ran past its timeout and was stopped',
  missing: 'the base branch carries no test passport, so the project cannot be tested as designed',
  broken: 'the test passport of the base branch is broken, so the doctor could not run the test',
  'no-code': 'the workspace holds no project code',
  error: 'the doctor check itself could not run',
}

/** The state block shared by the description and the prompt, in the record's own facts. */
function doctorFacts(record: DoctorRunRecord): string[] {
  const lines = [`Outcome: ${DOCTOR_OUTCOME_LINES[record.outcome]}.`]
  if (record.command !== undefined) lines.push(`Command: ${record.command}`)
  if (record.reason !== undefined) lines.push(`Reason: ${record.reason}`)
  return lines
}

/** The evidence block: the report when there is one, the output tail always. */
function doctorReportSection(record: DoctorRunRecord): string[] {
  const lines: string[] = []
  if (record.checks !== undefined) {
    lines.push('', 'Report:', ...record.checks.map(check => {
      const detail = check.message === undefined ? '' : ` — ${check.message}`
      return `- ${check.name}: ${check.status}${detail}`
    }))
  }
  if (record.outputTail !== undefined && record.outputTail !== '') {
    lines.push('', 'Last output:', '```', record.outputTail, '```')
  }
  return lines
}

/** What the bug-card brief holds for one doctor tick. */
export interface DoctorBugBrief {
  /** The operator-visible title, in the board's language. */
  title: string
  /** The state of the base as the doctor found it: facts, report, output. */
  description: string
  /** The model-facing instruction, English like every host prompt. */
  prompt: string
  /** The criterion the card's work is graded against, English. */
  expectedResult: string
}

/**
 * The brief of the doctor's bug card: everything the fixer needs is already in
 * the record, restated without interpretation. The card is the ordinary bug
 * kind (contract `docs/features/create-bug.md`); a human starts it.
 *
 * @param input - the project name for the title, the base branch the check ran
 *   on (absent means the doctor used the board's default), and the tick record.
 * @returns the four texts the bug card is created with.
 */
export function doctorBugBrief(input: { projectName: string; baseBranch?: string; record: DoctorRunRecord }): DoctorBugBrief {
  const { record } = input
  const base = input.baseBranch === undefined ? "the board's default base branch" : `the base branch ${input.baseBranch}`
  const title = `Тест-доктор: тест базовой ветки не проходит (${input.projectName})`
  const description = [
    `The board's test doctor ran the project's full test of ${base} in a temporary checkout, and the base is not healthy.`,
    ...doctorFacts(record),
    ...doctorReportSection(record),
  ].join('\n')
  const prompt = [
    `Repair the project test infrastructure so the full test of ${base} passes.`,
    'The board runs the command above in a fresh detached checkout of the base branch and reads the JSON report written to the path the test passport names.',
    ...doctorFacts(record),
    '',
    'Fix the defect the report points at, or the test infrastructure itself (the passport, the command, the report writer) when the project is healthy but the check cannot see it. Keep `.dsh-tasks-flow/test.json` on the base branch accurate: it is the contract the board reads.',
  ].join('\n')
  const expectedResult = [
    'A fresh full test run of the base branch passes: the report exists at the path the test passport names and contains no failed check, and the fix is on the base branch.',
  ].join('\n')
  return { title, description, prompt, expectedResult }
}
