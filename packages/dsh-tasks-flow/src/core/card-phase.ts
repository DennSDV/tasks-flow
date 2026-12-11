/**
 * The column a card waits in, derived from the state of the card itself.
 *
 * A column is not a journal of what happened to a card: it is the place the
 * card waits for the phase it is in right now. The phase is read from the
 * card's own gates and from the state of its merge, and the order of the
 * phases is fixed: **review, then merge, then test**.
 *
 * The rule is one pure function, so every surface that has to name the column
 * of a card (the settlement of a run, the board, a test) reads the same
 * answer and no two of them can disagree.
 */
import type { BranchMergeStatus } from './branch-isolation.ts'
import { mergeForbidden } from './card-kind.ts'
import { reviewIsConcluded, type ReviewVerdict } from './review-verdict.ts'
import { verificationIsConcluded, type VerificationVerdict } from './verification-verdict.ts'
import type { ExecutionOutcome, ExecutionRecord, GateMode, TaskRecord, TaskStatus } from './tasks.ts'

/**
 * The review verdict a card carries, wherever it lives.
 *
 * An isolated card carries the verdict on its isolation record (the review
 * judges its branch). A card that ran without isolation has no isolation
 * record, so the verdict lives on the card itself. Every surface that reads
 * a review verdict — the column, the human phase, the labels — reads it
 * through here, so the two carriers can never tell different stories.
 *
 * @param task - the card whose verdict is read.
 * @returns the verdict, or undefined when the card was never reviewed.
 */
export function reviewVerdictOf(task: TaskRecord): ReviewVerdict | undefined {
  return task.isolation?.review ?? task.phaseReview
}

/**
 * The project-test verdict a card carries, wherever it lives.
 *
 * The twin of {@link reviewVerdictOf} for the test stage: an isolated card
 * carries the verdict on its isolation record (the test judges the merge),
 * a card without isolation carries it on the card itself.
 *
 * @param task - the card whose verdict is read.
 * @returns the verdict, or undefined when the card was never tested.
 */
export function verificationVerdictOf(task: TaskRecord): VerificationVerdict | undefined {
  return task.isolation?.verification ?? task.phaseVerification
}

/**
 * The gate mode a card falls back to when it says nothing about a stage.
 *
 * A card that does not name a mode takes its stages by hand: the operator
 * confirms them. The default belongs to the phase rules, because it is the
 * answer to "who takes this stage" — the same question the column answers
 * with "where does the card wait".
 */
export const DEFAULT_GATE_MODE: GateMode = 'manual'

/**
 * The phase a card waits for a PERSON in.
 *
 * - `review` — the card waits for the review of its work.
 * - `test` — the card waits for the test of the project it was merged into.
 * - `failed-run` — the card's last run did not come through and the card
 *   stays where it was, waiting for the operator to decide what happens next.
 *
 * A card that waits for none of these is the board's own business: an
 * automatic stage moves the card on by itself, and nobody is waited for.
 */
export type HumanPhase = 'review' | 'test' | 'failed-run'

/**
 * Whether the operator takes a stage of this card by hand.
 *
 * The card's own gates say so: a stage that is owed (`needReview` /
 * `needTest`) and whose mode is `manual` is the operator's. A stage that is
 * not owed at all is nobody's: the board never waits for it.
 *
 * @param task - the card whose gates are read.
 * @param stage - the stage that is asked about.
 * @returns whether a person takes the stage.
 */
export function stageIsManual(task: TaskRecord, stage: 'review' | 'test'): boolean {
  if (stage === 'review') {
    return task.needReview === true && (task.needReviewMode ?? DEFAULT_GATE_MODE) === 'manual'
  }
  return task.needTest === true && (task.needTestMode ?? DEFAULT_GATE_MODE) === 'manual'
}

/**
 * Whether the card's last run ended without succeeding.
 *
 * A run that is still open is not a finished run at all, so an open run never
 * counts here: the card is busy, not waiting.
 *
 * A run that failed ONLY for want of its report and whose report has since
 * arrived counts as finished: the failure was about the account the run left,
 * not about the work, and the account is on the card now (see
 * {@link runEarnedSuccess}).
 *
 * @param task - the card whose last run is read.
 * @returns whether the last run ended without succeeding.
 */
export function lastRunUnfinished(task: TaskRecord): boolean {
  const latest = task.executions.at(-1)
  if (latest === undefined || latest.endedAt === undefined) return false
  return !runEarnedSuccess(task, latest)
}

/**
 * Whether the operator has already answered the last failure.
 *
 * A comment written after the run that failed IS the answer: the operator
 * said what has to change and sent the card back to work. The card then waits
 * for the next run, not for a person, so it must not keep asking for a
 * confirmation nobody owes it any more.
 *
 * @param task - the card whose last run and comments are read.
 * @returns whether the last failure has been answered.
 */
export function failureAnswered(task: TaskRecord): boolean {
  const endedAt = task.executions.at(-1)?.endedAt
  if (endedAt === undefined) return true
  return (task.comments ?? []).some(entry => entry.createdAt >= endedAt)
}

/**
 * The phase the card waits for a person in, if it waits for one at all.
 *
 * The answer is read from the card's own column and from the verdicts the
 * board wrote down:
 *
 * - A card in the review column waits for a person, unless an automatic
 *   reviewer is still looking at the work — that is the board's own business.
 * - A card in the test column waits for a person, unless the tester is still
 *   running the gates of the project, or has delivered its verdict and is
 *   still alive — the board applies that verdict at the end of the session.
 * - A card in the running column whose last run did not come through waits for
 *   a person: a failed run moves no column, so the card stays where the
 *   runner left it and nobody decided what happens next. A failure the
 *   operator has already answered with a comment is not waiting any more: the
 *   card waits for the next run.
 *
 * A card that waits for nobody is the board's own business from end to end:
 * the automatic stages move it on, and the confirm button has nothing to
 * confirm.
 *
 * @param task - the card whose phase is derived.
 * @returns the phase the card waits for a person in, or undefined when it
 * waits for nobody.
 */
export function humanPhaseOf(task: TaskRecord): HumanPhase | undefined {
  if (task.status === 'review') {
    // An automatic reviewer that is still looking at the work is not waiting
    // for anybody: the board is on it. Neither is a reviewer that delivered its
    // verdict and is still running — the board applies that verdict at the end of
    // the session, so the round is still the board's own business and a person
    // has nothing to confirm yet.
    const review = reviewVerdictOf(task)
    if (review !== undefined && !reviewIsConcluded(review.status)) return undefined
    return 'review'
  }
  if (task.status === 'test') {
    // The same holds for a tester that is still running the project's gates,
    // and for one that delivered its verdict and is still running: the board
    // applies that verdict at the end of the session, so the test is still the
    // board's own business and a person has nothing to confirm yet.
    const verification = verificationVerdictOf(task)
    if (verification !== undefined && !verificationIsConcluded(verification.status)) return undefined
    return 'test'
  }
  if (task.status === 'running' && lastRunUnfinished(task) && !failureAnswered(task)) return 'failed-run'
  return undefined
}

/**
 * The phase a person CONFIRMS on this card.
 *
 * The confirm button answers one question: "is this card waiting for me?".
 * It answers yes for a stage the operator takes by hand — the review or the
 * test the card's own gates left to a person — and for a run that failed,
 * because a failed run moves no card and leaves the decision to a person.
 *
 * It answers no for a stage the board takes by itself: an automatic reviewer
 * or an automatic tester is on the card, and a button that confirmed their
 * work would only invite a person to sign for a verdict that is not theirs.
 *
 * @param task - the card whose phase is derived.
 * @returns the phase to confirm, or undefined when the card waits for nobody.
 */
export function confirmPhaseOf(task: TaskRecord): HumanPhase | undefined {
  const phase = humanPhaseOf(task)
  if (phase === undefined) return undefined
  if (phase === 'failed-run') return phase
  return stageIsManual(task, phase) ? phase : undefined
}

/**
 * Whether a merge put the work of a card into the base branch.
 *
 * A merge that had nothing to bring (`no-changes`) is as good as a merge that
 * did: the work of the card stands in the base branch either way — there was
 * simply nothing to bring. The rule lives here, next to {@link phaseColumn},
 * so that the column a card waits in and the phases the board starts after a
 * merge cannot disagree about what "merged" means.
 *
 * @param mergeStatus - the state of the card's merge, or undefined when the
 * card has no merge at all.
 * @returns whether the card's work is in the base branch.
 */
export function mergeIsThrough(mergeStatus: BranchMergeStatus | undefined): boolean {
  return mergeStatus === 'merged' || mergeStatus === 'no-changes'
}

/**
 * The column a card waits in, given the card's gates and the state of its
 * merge.
 *
 * The rule, in the order the phases happen:
 *
 * - **The merge is through** (`merged`, or nothing to merge): the card's work
 *   is in the base branch, so the review it owed is behind it and only the
 *   test stage can still hold the card — `test`, or `done` when no test is
 *   owed or when the project test that was owed PASSED.
 * - **A review is owed and the merge has not happened**: the review comes
 *   before the merge, so the card waits in the review column — whether the
 *   board takes that review or the operator does.
 * - **The merge did not go through** (`conflict`, `failed`): the work is not
 *   in the base branch, so the card is not finished and the decision is a
 *   human one; it waits in the review column with the conflict on it.
 * - **The work was discarded** (`discarded`): the card's work was never meant
 *   to reach the base branch and never will, so there is nothing to review
 *   and nothing to test — the card is done.
 * - **The merge was not attempted** (`skipped`): the work still sits on the
 *   card's branch, so the card is still at work and waits in the running
 *   column.
 * - **The KIND of the card forbids the merge** (`research`, `experiment`):
 *   such a card has no merge phase at all — its work is thrown away on
 *   purpose, so there is no diff to review and no merged project to test, and
 *   the card is done.
 * - **Everything else** (a merge still to come, or no merge at all because the
 *   card ran without isolation): no review is owed, the merge happens right
 *   away, and the card then waits for the test stage or is done.
 *
 * The gate *modes* do not change the column. `auto` and `manual` say who
 * takes the stage — the board or the operator — while the column says where
 * the card waits for it. A manual stage therefore leaves the card in the
 * column of that stage until a human confirms it, exactly like an automatic
 * one; what differs is who moves the card on.
 *
 * @param task - the card whose column is derived.
 * @param mergeStatus - the state of the card's merge, or undefined when the
 * card has no merge at all.
 * @returns the column the card waits in.
 */
export function phaseColumn(task: TaskRecord, mergeStatus: BranchMergeStatus | undefined): TaskStatus {
  // The merge is through: the review the card owed is behind it, and only the
  // test stage can still hold the card.
  if (mergeIsThrough(mergeStatus)) {
    if (task.needTest !== true) return 'done'
    // The test stage is over only when the project test PASSED and the card
    // was closed by that verdict: a failed test (and a test that never gave a
    // verdict) leaves the card in the test column, because a person still has
    // to decide what happens next. A card that is worked on again leaves the
    // test stage behind it — its isolation is fresh, so it has no verdict.
    const verification = verificationVerdictOf(task)
    return verification?.status === 'passed' && task.status === 'done' ? 'done' : 'test'
  }
  // The work of this card was thrown away on purpose: it never reached the
  // base branch and never will, so the review and the project test have
  // nothing to judge. The card is done.
  if (mergeStatus === 'discarded') return 'done'
  // A merge that was never attempted leaves the work on the card's branch:
  // the card is still at work.
  if (mergeStatus === 'skipped') return 'running'
  // A card of a kind whose work never reaches the base branch has no merge
  // phase at all: there is no diff to review and no merged project to test,
  // so the card waits for nothing and is done. The work of such a card is
  // thrown away, and what it produced is what it says.
  if (mergeForbidden(task.type)) return 'done'
  // The review comes before the merge, so it holds the card whoever takes it.
  if (task.needReview === true) {
    // A card without isolation has no merge to wait for: an APPROVED review
    // is the whole of this stage, and once it stands the card moves on to the
    // test or to done instead of parking in the review column. Any other
    // verdict (a rejection, a silence, a crash, or no verdict at all) still
    // leaves the card here, for the rework round or for a person.
    if (task.isolation === undefined && reviewVerdictOf(task)?.status === 'approved') {
      if (task.needTest !== true) return 'done'
      const verification = verificationVerdictOf(task)
      return verification?.status === 'passed' && task.status === 'done' ? 'done' : 'test'
    }
    return 'review'
  }
  // A merge that collided or failed is not merged: the work is not in the base
  // branch, so the card waits for a human, with the conflict on it.
  if (mergeStatus === 'conflict' || mergeStatus === 'failed') return 'review'
  // No review is owed and the merge is either still to come or not applicable:
  // the merge happens right away, and the card then waits for the test stage
  // or is done.
  return task.needTest === true ? 'test' : 'done'
}

/**
 * The error code a run earns when the card asked for its result and the run
 * wrote none.
 *
 * The code is what the card's mark reads: a run that failed because it forgot
 * its report says something different from a run that failed because the model
 * broke, and the operator reads the difference on the badge.
 */
export const REPORT_MISSING_ERROR_CODE = 'report-missing'

/**
 * Whether a run left the report the card asked for.
 *
 * A card that asks for its result (`reportResults`) is a card whose run owes
 * the board a written account of what it did. A record belongs to the run when
 * it names the execution, or — the usual case, because the model does not
 * always know the execution id — when it was written no earlier than the run
 * itself started.
 *
 * @param task - the card whose report request and history are read.
 * @param execution - the run that is being settled.
 * @returns whether the run owes a report it never wrote.
 */
export function reportMissing(task: TaskRecord, execution: ExecutionRecord): boolean {
  if (task.reportResults !== true) return false
  const history = task.runResults ?? []
  return !history.some(entry => entry.executionId === execution.id
    || (entry.executionId === undefined && entry.createdAt >= execution.startedAt))
}

/**
 * Whether the report a run owed has arrived.
 *
 * The report of a run is written while the run is still open, but the session
 * the work happened in goes on afterwards: the model may write its account
 * after the Host already closed the run. The report therefore does not belong
 * to a moment — it belongs to the card, and the card is what says whether the
 * report is there.
 *
 * @param task - the card whose report request and history are read.
 * @param execution - the run that is being read.
 * @returns whether the run's report is on the card.
 */
export function reportSatisfied(task: TaskRecord, execution: ExecutionRecord): boolean {
  return !reportMissing(task, execution)
}

/**
 * Whether the run really came through.
 *
 * A card that asked for its result records a run that wrote none as failed
 * (the code `report-missing`) — the failure is about the account the run left,
 * not about the work itself. The account can arrive late, and when it does the
 * failure it caused is over: the run earned the success it was denied, and the
 * card says so instead of carrying a failure nothing is left of.
 *
 * Every other failure is the one the run really had.
 *
 * @param task - the card the run belongs to.
 * @param execution - the run that is being read.
 * @returns whether the run earned success.
 */
export function runEarnedSuccess(task: TaskRecord, execution: ExecutionRecord): boolean {
  if (execution.result === 'succeeded') return true
  if (execution.result !== 'failed') return false
  if (execution.errorCode !== REPORT_MISSING_ERROR_CODE) return false
  return reportSatisfied(task, execution)
}

/**
 * The outcome a run really earned, once the report request is applied.
 *
 * A run the card asked to write its result down and that wrote none did not
 * finish the work the card asked for: the card keeps its column and says what
 * is missing, instead of claiming a success nobody can read. Every other
 * outcome is the one the run earned.
 *
 * @param task - the card the run belongs to.
 * @param execution - the run that is being settled.
 * @param outcome - the outcome the run was read to have.
 * @returns the outcome the card records, with the failure text when the run
 * failed for want of a report.
 */
export function effectiveOutcome(
  task: TaskRecord,
  execution: ExecutionRecord,
  outcome: ExecutionOutcome,
): { result: ExecutionOutcome; error?: string; errorCode?: string } {
  if (outcome !== 'succeeded') return { result: outcome }
  if (!reportMissing(task, execution)) return { result: outcome }
  return {
    result: 'failed',
    error: 'the run was asked to write its result onto the card with tasks_flow_report and wrote none',
    errorCode: REPORT_MISSING_ERROR_CODE,
  }
}

/**
 * The instant a card started waiting for its conversation to continue.
 *
 * The operator writes a comment on a card and goes on with the conversation
 * the work happened in. The board has to see that: the card goes back to the
 * running column, takes a new step, and the badge counts it.
 *
 * A card waits for a continued session when all of this holds:
 *
 * - it is on the board and holds no open execution (the board may not open a
 *   second run on a card that is already running);
 * - it waits in the running column — the operator sent it back to work;
 * - its last run settled, and that run happened in a session that is still
 *   there to continue;
 * - the operator wrote a comment AFTER that run settled: nobody answered it
 *   yet, so the conversation is still waiting for the next turn.
 *
 * The instant the board waits for is the moment the operator asked: the
 * comment is what sends the card back to work, so the conversation that
 * follows it is the continuation.
 *
 * @param task - the card whose column, runs and comments are read.
 * @returns the instant the card started waiting, or undefined when it does
 * not wait at all.
 */
export function continuationSince(task: TaskRecord): number | undefined {
  if (task.archivedAt !== undefined) return undefined
  if (task.status !== 'running') return undefined
  if (task.executions.some(execution => execution.endedAt === undefined)) return undefined
  const latest = task.executions.at(-1)
  if (latest === undefined || latest.sessionId === undefined || latest.endedAt === undefined) return undefined
  const endedAt = latest.endedAt
  const comments = task.comments ?? []
  for (let index = comments.length - 1; index >= 0; index -= 1) {
    const entry = comments[index]
    if (entry !== undefined && entry.createdAt >= endedAt) return entry.createdAt
  }
  return undefined
}

/**
 * Whether a card waits for a conversation to continue.
 *
 * @param task - the card whose column, runs and comments are read.
 * @returns whether the card waits for a continued session.
 */
export function awaitingContinuation(task: TaskRecord): boolean {
  return continuationSince(task) !== undefined
}

/**
 * The instant a card waits for the operator to go on with its conversation.
 *
 * The conversation in which the work happened IS the work of the card: when the
 * operator writes into that session again, the card takes another step of it.
 * The card leaves the column it waits in — the `done` column included — and the
 * error state of a run the conversation took back is gone.
 *
 * A card waits for that conversation when all of this holds:
 *
 * - it is on the board and holds no open execution (the board may not open a
 *   second run on a card that is already running; a prompt the board sends for
 *   a run of its own therefore never reads as a continuation);
 * - its last run settled, and that run happened in a session that is still
 *   there to continue.
 *
 * The instant the board waits for is the moment the run ended: everything the
 * session says after it belongs to the continuation.
 *
 * @param task - the card whose column and runs are read.
 * @returns the instant the card started waiting, or undefined when it does
 * not wait at all.
 */
export function conversationSince(task: TaskRecord): number | undefined {
  if (task.archivedAt !== undefined) return undefined
  if (task.executions.some(execution => execution.endedAt === undefined)) return undefined
  const latest = task.executions.at(-1)
  if (latest === undefined || latest.sessionId === undefined || latest.endedAt === undefined) return undefined
  // The work of an isolated card that already reached the base branch left its
  // checkout behind when the merge closed: the conversation the work happened
  // in can carry no work any more, so the card does not take another step.
  const merge = task.isolation?.merge.status
  if (merge === 'merged' || merge === 'no-changes' || merge === 'discarded') return undefined
  return latest.endedAt
}

/**
 * Whether a run ended because the operator stopped its turn.
 *
 * A turn the operator interrupted is not a failure of the work: the operator
 * took the conversation back, and the conversation usually goes on. The board
 * reads the interruption from the failure the run recorded — the runner writes
 * the kind of the turn end into the error text (`agent turn ended without
 * completing: aborted`) — so a run that carries that word was stopped by a
 * person and not broken by the environment.
 *
 * @param execution - the run that ended.
 * @returns whether the operator interrupted the run.
 */
export function runWasInterrupted(execution: ExecutionRecord): boolean {
  const error = execution.error
  if (typeof error !== 'string') return false
  return /(^|\s|:)aborted(\s|$)/.test(error)
}

/**
 * The instant a card waits for the session of its interrupted run to move on.
 *
 * The operator stopped the turn a card's run was in and went on with the same
 * conversation: the work was taken back, not lost. The card must not keep the
 * error state of a run the conversation already took — it goes back to work,
 * the badge counts the new step, and the run settles on the turn that follows.
 *
 * A card waits for that conversation when all of this holds:
 *
 * - it is on the board and holds no open execution (the board may not open a
 *   second run on a card that is already running);
 * - it waits in the running column — a failed run moves no column, so the card
 *   is still at work;
 * - its last run settled, failed, and was interrupted by the operator: a run
 *   that broke on its own is a failure the operator has to answer, and the
 *   board leaves that failure alone;
 * - that run happened in a session that is still there to continue;
 * - nobody answered the failure yet: a comment written after it already sends
 *   the card back to work, and that path is the one the board watches.
 *
 * The instant the board waits for is the moment the run ended: everything the
 * session says after it is the continuation.
 *
 * @param task - the card whose column and runs are read.
 * @returns the instant the card started waiting, or undefined when it does
 * not wait at all.
 */
export function interruptedRunSince(task: TaskRecord): number | undefined {
  if (task.archivedAt !== undefined) return undefined
  if (task.status !== 'running') return undefined
  if (task.executions.some(execution => execution.endedAt === undefined)) return undefined
  const latest = task.executions.at(-1)
  if (latest === undefined || latest.sessionId === undefined || latest.endedAt === undefined) return undefined
  if (latest.result !== 'failed') return undefined
  if (!runWasInterrupted(latest)) return undefined
  // A card that already waits for its conversation to continue is watched by
  // that path: the operator answered the failure with a comment.
  if (continuationSince(task) !== undefined) return undefined
  return latest.endedAt
}
