/**
 * The verdict of the project test that follows a merge, and the brief a tester
 * session reads.
 *
 * The work of a card is tested by the card's own agent while it works — that is
 * the card's own business. What the board has to know is something else:
 * whether the PROJECT still works now that the card's work is in it. Other
 * cards may have landed in the same window, and a merge may have collided with
 * them, so the base branch is the only place where the question can be asked.
 *
 * The board therefore opens a SEPARATE session in the project itself — not in
 * the card's checkout — lets it run the project's gates, and reads the outcome
 * from a tool call. The verdict is STRUCTURAL, exactly like the review
 * verdict: a tester that says nothing in prose has not delivered a verdict,
 * and a verdict that never arrives is not a pass.
 *
 * A failed test is rolled back by the board with a REVERT COMMIT: the merge
 * stays in the history, the card's branch stays, and the base branch is brought
 * back to the tree it had before the merge. A reset would erase the evidence;
 * a revert keeps it.
 *
 * A verdict is APPLIED when the tester session ends, not when the tool is
 * called: while that session is alive the card carries its decision as
 * `recorded`, and nothing about the project has changed yet — the card is not
 * closed, the merge is not rolled back, and the temporary checkout the tester
 * stands in is still there. Closing a card under a live tester would take the
 * checkout away from a session that is still reading the project and let a card
 * claim a result the board has not carried out.
 *
 * This module owns the vocabulary of that verdict, the list of gates the
 * tester runs, and the wording of its brief. It is pure: no cordis, no
 * filesystem, no git. The Host half opens the tester session and performs the
 * rollback; this module owns what a verdict MEANS and what the tester is told.
 *
 * The brief is model-visible text and therefore English only.
 */

import type { ExecutionOutcome } from './tasks.ts'

/**
 * One gate of the project the tester runs.
 *
 * The gate is named by the check it runs (`typecheck`, `test`, `build`, …) and
 * carries the command that runs it. The names are the vocabulary the verdict
 * speaks in: the tester reports the gates that failed by name, and the board
 * writes those names down for the person who reads the card.
 */
export interface ProjectGate {
  /** The name of the gate; this is what a verdict names when it failed. */
  name: string
  /** The command that runs the gate, in the project root. */
  command: string
}

/**
 * The gates the tester runs, in the order they run.
 *
 * The first three are the ones every project of this family has: the types, the
 * tests and the build. The four after them are the checks this repository
 * itself demands of a change (`docs:check`, `test:standards`, `i18n:check`,
 * `emoji:check`), and they are part of what "the project works" means here:
 * a change that breaks the documentation or the locale parity breaks the
 * project, even when every test passes.
 */
export const PROJECT_GATES: readonly ProjectGate[] = [
  { name: 'typecheck', command: 'pnpm --filter @local/dsh-tasks-flow typecheck' },
  { name: 'test', command: 'pnpm --filter @local/dsh-tasks-flow test' },
  { name: 'build', command: 'pnpm --filter @local/dsh-tasks-flow build' },
  { name: 'docs:check', command: 'pnpm docs:check' },
  { name: 'test:standards', command: 'pnpm test:standards' },
  { name: 'i18n:check', command: 'pnpm i18n:check' },
  { name: 'emoji:check', command: 'pnpm emoji:check' },
]

/**
 * How many test verdicts a card may get.
 *
 * There is exactly one: a failed test is rolled back and handed to a person,
 * and there is no automatic rework for a red test (only a rejected review has
 * one). The constant exists so that the fact is written down in one place
 * instead of being implied by the absence of a counter.
 */
export const MAX_VERIFICATION_ROUNDS = 1

/**
 * What the board writes when a tester session delivered no verdict at all.
 *
 * The project was therefore not tested: the card waits for a person, and
 * nothing is rolled back. It is the reason of a phase that never had a tester
 * to deliver a verdict — the session was never opened, or it was lost with a
 * Host restart — as opposed to a session that ran and ended without saying
 * anything, which the board names in its own words.
 */
export const SILENT_VERIFICATION_REASON = 'the tester session delivered no verdict, so the project was not tested'

/**
 * The state of a card's project test.
 *
 * - `pending` — a tester session is running the gates right now.
 * - `recorded` — the tester delivered its verdict through the tool while its
 *   session is still alive: `decision` says what it said, and the board applies
 *   the verdict when that session ends. A recorded verdict is not yet a result.
 * - `passed` — every gate passed, so the project still works after the merge.
 * - `failed` — at least one gate failed, so the merge is rolled back.
 * - `silent` — the tester session ended without a verdict, which is never a
 *   pass.
 */
export type VerificationVerdictStatus = 'pending' | 'recorded' | 'passed' | 'failed' | 'silent'

/** The closed set of test states a stored verdict may carry. */
export const VERIFICATION_VERDICT_STATUSES: readonly VerificationVerdictStatus[] = ['pending', 'recorded', 'passed', 'failed', 'silent']

/**
 * What a tester said, before the board has applied it.
 *
 * The decision is kept apart from the test state on purpose: `recorded` says
 * the board is still waiting for the tester session to end, and `decision` says
 * what the board will do when it does.
 */
export type VerificationDecision = 'passed' | 'failed'

/** The closed set of decisions a recorded verdict may carry. */
export const VERIFICATION_DECISIONS: readonly VerificationDecision[] = ['passed', 'failed']

/**
 * The test states that mean the test is OVER.
 *
 * `pending` and `recorded` are both a test still in the board's own hands: one
 * is running the gates, the other is waiting for its tester to finish. Anything
 * else has been applied, and an applied test is not applied twice.
 */
const CONCLUDED_VERIFICATION_STATUSES: readonly VerificationVerdictStatus[] = ['passed', 'failed', 'silent']

/**
 * Whether a project test has already been concluded.
 * @param status - the state stored on the card.
 * @returns whether the board treats this test as over.
 */
export function verificationIsConcluded(status: VerificationVerdictStatus): boolean {
  return CONCLUDED_VERIFICATION_STATUSES.includes(status)
}

/**
 * What a test verdict led to.
 *
 * - `recorded` — the verdict is written on the card and waits for the tester
 *   session to end; the board has done nothing to the project yet.
 * - `passed` — the project works, and the card is done.
 * - `failed` — the project is broken by the merge, the merge was rolled back,
 *   and the card waits for a person.
 * - `needs-human` — the board could not decide on its own (the tester said
 *   nothing, or the rollback was refused because the project moved on), and a
 *   person decides.
 */
export type VerificationOutcome = 'recorded' | 'passed' | 'failed' | 'needs-human'

/**
 * What the board did about a failed test.
 *
 * - `reverted` — the merge was rolled back with a revert commit.
 * - `refused` — the board did NOT roll back: the project had moved on since
 *   the merge, so a rollback would have thrown away somebody else's work.
 * - `not-needed` — there was nothing to roll back (no merge commit).
 */
export type RevertStatus = 'reverted' | 'refused' | 'not-needed'

/** What the board did about a failed test. */
export interface RevertOutcome {
  /** What the board did. */
  status: RevertStatus
  /** The commit the rollback produced, when it produced one. */
  commit?: string
  /** Why the rollback was refused or failed, in one line. */
  message?: string
}

/**
 * The verdict of the project test of one card.
 *
 * The record lives on the card's isolation, so the board's own history says
 * what the project looked like after the merge without anybody having to
 * remember it.
 */
export interface VerificationVerdict {
  /** What the test concluded. */
  status: VerificationVerdictStatus
  /** Why, in the tester's own words; empty while the test is still running. */
  reason: string
  /** The gates that failed, by name; empty when the test passed. */
  failedChecks: string[]
  /** When the verdict was written (ms epoch). */
  checkedAt: number
  /** The session the tester ran in, when one was opened. */
  sessionId?: string
  /** What the tester said while its verdict waits for the session to end (set only on `recorded`). */
  decision?: VerificationDecision
  /** What the board did about a failed test. */
  revert?: RevertOutcome
}

/** The answer the board gives a tester session that delivered a verdict. */
export interface VerificationVerdictAnswer {
  /** Whether the verdict was accepted at all. */
  ok: boolean
  /** Why the verdict was refused, when it was. */
  message?: string
  /** What the verdict led to. */
  outcome?: VerificationOutcome
  /** The verdict as it was written onto the card. */
  verdict?: { status: VerificationVerdictStatus; reason: string; failedChecks: string[] }
}

/**
 * Normalize a stored verdict.
 *
 * A hand-edited ledger must not smuggle anything into the board: only the
 * known states, a real reason, a real instant and a real list of failed gates
 * survive, and anything else is dropped rather than half-understood.
 *
 * @param value - the stored value.
 * @returns the normalized verdict, or undefined when the value is not a usable
 * verdict.
 */
export function normalizeVerificationVerdict(value: unknown): VerificationVerdict | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const status = source.status
  if (typeof status !== 'string' || !(VERIFICATION_VERDICT_STATUSES as readonly string[]).includes(status)) return undefined
  if (typeof source.reason !== 'string') return undefined
  const checkedAt = source.checkedAt
  if (typeof checkedAt !== 'number' || !Number.isFinite(checkedAt)) return undefined
  const failedChecks: string[] = []
  if (Array.isArray(source.failedChecks)) {
    for (const entry of source.failedChecks) {
      if (typeof entry !== 'string') continue
      const trimmed = entry.trim()
      if (trimmed === '') continue
      if (!failedChecks.includes(trimmed)) failedChecks.push(trimmed)
    }
  }
  const sessionId = source.sessionId
  const revert = normalizeRevertOutcome(source.revert)
  // A decision belongs to a recorded verdict and to nothing else: any other
  // status already carries its own answer, and a stored decision beside it
  // would be a second, contradicting statement about the same test.
  const decision = source.decision
  const hasDecision = status === 'recorded' && (VERIFICATION_DECISIONS as readonly string[]).includes(String(decision))
  return {
    status: status as VerificationVerdictStatus,
    reason: source.reason,
    failedChecks,
    checkedAt,
    ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
    ...(hasDecision ? { decision: decision as VerificationDecision } : {}),
    ...(revert === undefined ? {} : { revert }),
  }
}

/**
 * Normalize the rollback outcome of a stored verdict.
 *
 * @param value - the stored value.
 * @returns the normalized outcome, or undefined when there is none to report.
 */
function normalizeRevertOutcome(value: unknown): RevertOutcome | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const status = source.status
  if (typeof status !== 'string' || !(['reverted', 'refused', 'not-needed'] as readonly string[]).includes(status)) return undefined
  const outcome: RevertOutcome = { status: status as RevertStatus }
  if (typeof source.commit === 'string' && source.commit.trim() !== '') outcome.commit = source.commit.trim()
  if (typeof source.message === 'string' && source.message.trim() !== '') outcome.message = source.message.trim()
  return outcome
}

/**
 * Everything a tester session is told about the project it has to check.
 *
 * The brief is built by the Host half out of the card's own isolation record,
 * and it is the ONLY thing the tester knows: a separate session that has not
 * seen the work being written.
 */
export interface VerificationBrief {
  /** The card whose merge is being tested. */
  taskId: string
  /** The card's title. */
  title: string
  /**
   * The project checkout the tester works in.
   *
   * It is a TEMPORARY checkout of the base branch: it holds the merged work,
   * and the operator's own checkout is not the place the test runs in.
   */
  projectRoot: string
  /** The branch the work was merged into. */
  baseBranch?: string
  /** The commit the merge produced. */
  mergeCommit?: string
  /** The gates the tester runs. */
  gates?: readonly ProjectGate[]
}

/**
 * The brief a tester session reads.
 *
 * The brief states what the tester IS (an outside reader of a project it did
 * not build), where it works (the project checkout, with the merged work
 * already in it), what it has to run, and — above all — HOW it delivers its
 * verdict: one call of the board's own test tool. A tester that only writes
 * its verdict as text has not delivered one, and the board treats that as a
 * failure, not as a pass.
 *
 * @param brief - what the tester is told about the project.
 * @returns the brief text.
 */
export function verificationPromptSection(brief: VerificationBrief): string {
  const gates = brief.gates ?? PROJECT_GATES
  const lines: string[] = []
  lines.push('You are the tester of a project after a task card was merged into it. You did not write the merged work, and your job is to find out whether the PROJECT still works now that the work is in it.')
  lines.push(`Card: ${brief.title} (task ${brief.taskId}).`)
  if (brief.baseBranch !== undefined) {
    lines.push(`The work of this card was merged into ${brief.baseBranch}${brief.mergeCommit === undefined ? '' : ` as commit ${brief.mergeCommit}`}.`)
  }
  lines.push('')
  if (brief.baseBranch === undefined) {
    lines.push(`Work in the card's own workspace at ${brief.projectRoot}. The card ran there without isolation, so this directory already holds the project with the card's work in it.`)
  } else {
    lines.push(`Work in the temporary checkout of the project at ${brief.projectRoot}. It holds ${brief.baseBranch} with the merged work already in it. It is a checkout of its own: the checkout the operator works in is not yours and must stay untouched.`)
  }
  lines.push('')
  lines.push('Run these gates, one after another, in that directory:')
  for (const gate of gates) {
    lines.push(`- ${gate.name}: ${gate.command}`)
  }
  lines.push('')
  lines.push('Report the outcome of every gate, and for the first gate that fails, the output that says why.')
  lines.push('')
  lines.push(`When you are done, call the tool tasks_flow_verify ONCE with taskId "${brief.taskId}", passed (true when every gate passed, false when at least one failed), reason (what failed, in one or two sentences) and failedChecks (the names of the gates that failed).`)
  lines.push('The tool call IS the verdict: a test that ends without it is not a pass, and the card will not be completed. Do not write the verdict as text.')
  lines.push('The board applies your verdict when YOUR SESSION ENDS, not when you call the tool: until then the card is not closed, nothing is rolled back and this checkout stays yours to read. So call the tool, say what you found in one sentence, and finish the session — a test that keeps running after its verdict holds the card in the test phase.')
  lines.push('Do not repair anything: you are testing, not fixing. Do not edit the source files of the project, do not commit, do not merge, do not switch branches and do not push anything to a remote. The build and test artifacts the gates write are fine; a change to the project is not.')
  return lines.join('\n')
}

/** What the board writes when a tester session ended cleanly and said nothing. */
export const SILENT_TESTER_REASON = 'the tester session ended without a verdict, so the project was not tested'

/** What the board writes when a tester session ended WITHOUT FINISHING and said nothing. */
export const UNFINISHED_TESTER_REASON = 'the tester session did not finish, so the project was not tested'

/** What the board adds to a verdict whose session did not finish cleanly. */
export const UNFINISHED_TESTER_NOTE = 'the tester session did not finish after it delivered this verdict'

/**
 * The verdict a project test gets when its tester session ends.
 *
 * The end of the session is the moment a verdict becomes real: until the tester
 * is gone the temporary checkout is still in use, and closing the card would
 * take it away from a session that is still reading the project.
 *
 * A session that recorded a decision gets that decision applied, even when it
 * ended badly — the tester spoke, and the board does not invent a verdict it
 * did not hear; the note says the session did not finish. A session that ended
 * with nothing recorded leaves a silence, which is never a pass: the project
 * was not tested, so a person decides.
 *
 * @param input - what the test holds when its session ends.
 * @param input.recorded - the verdict the tester recorded through the tool,
 * when it recorded one.
 * @param input.outcome - how the session ended.
 * @param input.endedAt - the instant the board read the end of the session.
 * @param input.sessionId - the tester session itself.
 * @returns the verdict to apply.
 */
export function verificationVerdictAtSessionEnd(input: {
  recorded?: VerificationVerdict
  outcome: ExecutionOutcome
  endedAt: number
  sessionId?: string
}): VerificationVerdict {
  const { recorded, outcome, endedAt } = input
  const decision = recorded?.decision
  const reason = recorded !== undefined && decision !== undefined
    ? appendUnfinishedNote(recorded.reason, outcome)
    : outcome === 'succeeded' ? SILENT_TESTER_REASON : UNFINISHED_TESTER_REASON
  return {
    status: decision ?? 'silent',
    reason,
    failedChecks: recorded?.failedChecks ?? [],
    checkedAt: endedAt,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
  }
}

/**
 * The reason of a verdict whose session ended.
 * @param reason - what the tester itself said.
 * @param outcome - how the session ended.
 * @returns the reason to store.
 */
function appendUnfinishedNote(reason: string, outcome: ExecutionOutcome): string {
  const finding = reason.trim()
  if (outcome === 'succeeded' || finding.includes(UNFINISHED_TESTER_NOTE)) return finding
  return `${finding} (${UNFINISHED_TESTER_NOTE})`
}
