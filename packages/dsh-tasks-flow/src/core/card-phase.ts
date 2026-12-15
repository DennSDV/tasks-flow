/**
 * The column a card waits in, derived from the state of the card itself.
 *
 * A column is not a journal of what happened to a card: it is the place the
 * card waits for the phase it is in right now. The phase is read from the
 * card's own gates and from the state of its merge, and the order of the
 * phases is fixed: **review, then the synchronization of the card branch
 * with the base branch, then the test ON that branch, and only then the
 * merge** — the base branch only ever receives a tree that has passed.
 * A card whose KIND forbids the merge (`research`, `experiment`) has no
 * synchronization, test or merge at all: its review stage is the reading of
 * the answer, and only a person closes such a card.
 *
 * The rule is one pure function, so every surface that has to name the column
 * of a card (the settlement of a run, the board, a test) reads the same
 * answer and no two of them can disagree.
 */
import type { BranchMergeStatus } from './branch-isolation.ts'
import { mergeForbidden } from './card-kind.ts'
import { reviewIsConcluded, reviewIsLive, MAX_REVIEW_RETURNS, type ReviewVerdict } from './review-verdict.ts'
import { DEFAULT_REVIEW_LEVEL, reviewLevelOf, type ReviewLevel } from './review-level.ts'
import { testModeFromLegacy, autoFixBudget, normalizeAutoFixSpent, type TestMode } from './test-gate.ts'
import type { ExecutionOutcome, ExecutionRecord, GateMode, ReworkOrigin, TaskRecord, TaskStatus } from './tasks.ts'

/**
 * Whether a rework origin is one of the RETURNS a reviewer ordered.
 *
 * A return is not a rejection of the work: it is a rejection of the ACCOUNT
 * the work left. The run it opens continues the work session and owes no
 * second result.
 *
 * @param origin - who sent the work back.
 * @returns whether the origin is a return.
 */
export function isReturnRework(origin: ReworkOrigin | undefined): boolean {
  return origin === 'reformat' || origin === 'evidence'
}

/**
 * Whether a run that answers a return owes the card a SECOND result.
 *
 * A return sends the work back into the very session it happened in, and the
 * account the card keeps is ONE account that the work keeps true: the model
 * answers the return by rewriting the record it wrote before, and that record
 * is the answer. A return therefore owes no second result — neither the
 * review's returns (`reformat`, `evidence`), nor the board's own return of a
 * report that does not match the change (`report`), nor the operator's
 * «Вернуть в работу» (`return`).
 *
 * A rework that REDID the work is a different thing: a rejection (`review`),
 * a red test (`test`) and the operator's rework of a failed test (`operator`)
 * owe an account of their own, because the account that is on the card talks
 * about the work before them.
 *
 * @param origin - who sent the work back.
 * @returns whether the run owes no second result.
 */
export function owesNoSecondResult(origin: ReworkOrigin | undefined): boolean {
  return isReturnRework(origin) || origin === 'return' || origin === 'report'
}

/**
 * How many returns the current review cycle of a card has spent.
 *
 * The counter lives on the card, so it survives a restart of the Host: the
 * board's own memory of a review is not the place a limit lives.
 *
 * @param task - the card whose counter is read.
 * @returns the number of returns the cycle has spent.
 */
export function reviewReturnsUsed(task: TaskRecord): number {
  const used = task.reviewReturns
  return typeof used === 'number' && Number.isFinite(used) && used > 0 ? Math.floor(used) : 0
}

/**
 * Whether a card has spent every return its review cycle may spend.
 *
 * After that the board and the work session did not agree on the report, and a
 * person decides what happens next.
 *
 * @param task - the card whose counter is read.
 * @returns whether the returns are used up.
 */
export function reviewReturnsExhausted(task: TaskRecord): boolean {
  return reviewReturnsUsed(task) >= MAX_REVIEW_RETURNS
}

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
 * The state of the review a card in the review column is in.
 *
 * The states are told apart by what actually happened to the round:
 *
 * - `queued` — the review has not opened yet: the board is going to open it.
 *   A review that did not START did not fail.
 * - `running` — a reviewer session is reading the work right now, or it spoke
 *   and its session has not ended yet.
 * - `failed` — the round ended WITHOUT a verdict: the session crashed, it
 *   finished without saying anything, it could not be isolated, or the
 *   operator stopped it. The work was judged by nobody, and a person decides
 *   what happens to the card.
 * - `decided` — the reviewer spoke and the board applied its verdict: the
 *   work was approved, rejected, or sent back.
 *
 * @param task - the card whose review is read.
 * @returns the state of the review, or undefined when the card owes no review.
 */
export type ReviewPhaseState = 'queued' | 'running' | 'failed' | 'decided'

/**
 * The state of the review a card waits in the review column for.
 *
 * @param task - the card whose review is read.
 * @returns the state of the review, or undefined when the card owes no review.
 */
export function reviewPhaseStateOf(task: TaskRecord): ReviewPhaseState | undefined {
  if (task.status !== 'review') return undefined
  if (mergeForbidden(task.type)) return undefined
  const review = reviewVerdictOf(task)
  // A card that owes no review has no review to speak of: it waits in the
  // review column for something else, and a review that never started is not
  // a review that failed.
  if (review === undefined) return needReviewOf(task) ? 'queued' : undefined
  if (reviewIsLive(review.status)) return 'running'
  if (reviewFailedVerdict(review.status)) return 'failed'
  return 'decided'
}

/**
 * Whether a concluded review round judged nothing.
 *
 * A round that ended without a verdict is a FAULT of the round, not a verdict
 * about the work: the session crashed, it said nothing, it could not be
 * isolated, or a person stopped it. A round that spoke (an approval, a
 * rejection, a return) decided something, however unwelcome.
 *
 * @param status - the state stored on the card.
 * @returns whether the round ended without a verdict.
 */
export function reviewFailedVerdict(status: ReviewVerdict['status']): boolean {
  return status === 'crashed' || status === 'silent' || status === 'unisolated' || status === 'stopped'
}

/**
 * Whether the review of a card failed and the card waits for a person because
 * of it.
 *
 * The card is in the review column, its review ended without a verdict, and
 * the work was never judged: this is the state a person has to move the card
 * out of.
 *
 * @param task - the card whose review is read.
 * @returns whether the card waits because its review failed.
 */
export function reviewFailed(task: TaskRecord): boolean {
  return reviewPhaseStateOf(task) === 'failed'
}

/**
 * Whether the card's review could not be isolated.
 *
 * A light reviewer may only call the review tool, and the board takes the
 * other tools away in the scope of the reviewer's own agent. A deployment
 * that cannot do that gets NO reviewer: the card waits in the review column
 * for a person, and it says why.
 *
 * The label is computed from the card's own verdict — the board's history of
 * the review — so it stores nothing of its own.
 *
 * @param task - the card whose verdict is read.
 * @returns whether the review of the card never opened.
 */
export function reviewUnisolated(task: TaskRecord): boolean {
  return reviewVerdictOf(task)?.status === 'unisolated'
}

/**
 * The test gate a card's board test runs under.
 *
 * A card that names a mode asks for it; a card written before the gate
 * existed carries the old pair of fields (`needTest` / `needTestMode`), and
 * the migration rules of {@link testModeFromLegacy} speak for it. Every
 * surface that has to know whether a test is owed and who takes it reads the
 * answer through here, so the column, the stages and the board cannot
 * disagree about the same card.
 *
 * @param task - the card whose gate is read.
 * @returns the mode of the card's test stage.
 */
export function testModeOf(task: TaskRecord): TestMode {
  // The gates a continuation of an open question asked for belong to its run,
  // so they are read before the card's own: the operator who asked the model to
  // act on a question may want that answer reviewed and tested without turning
  // the card into one that always owes those stages.
  const override = task.runGates?.testMode
  return override ?? task.testMode ?? testModeFromLegacy({ needTest: task.needTest, needTestMode: task.needTestMode })
}

/**
 * Whether the card owes a review right now.
 *
 * The card's own flag is the answer, unless the current run brought a gate
 * override of its own: a continuation of an open question that was asked to go
 * through the full workflow owes a review even when the card never does.
 *
 * @param task - the card whose gate is read.
 * @returns whether a review is owed.
 */
export function needReviewOf(task: TaskRecord): boolean {
  return task.runGates?.needReview ?? task.needReview === true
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
 * The level of a card's review that the phase rules read.
 *
 * The level is read fresh wherever the phase is derived: a card that states
 * none is reviewed at the default level, and a card that still carries the
 * old gate mode reads as the level that mode means (see
 * `core/review-level.ts`). Nothing caches the level on the card, so a level
 * the operator changes while the card waits applies from the next review.
 */
export { DEFAULT_REVIEW_LEVEL, reviewLevelOf }
export type { ReviewLevel }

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
    return needReviewOf(task) && reviewLevelOf(task) === 'manual'
  }
  return testModeOf(task) === 'manual'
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
 * - A card in the test column waits for a person when the test stage has come
 *   to a point where only a person can move it on: a red test the board may no
 *   longer fix by itself, a report that never arrived, a board without a test
 *   command, a script that timed out, a collision the model did not resolve,
 *   and — in the manual mode — every report at all. While the board's own
 *   script is running, the card waits for nobody: the board is on it.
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
    // The test stage has no session of its own any more: the board runs the
    // project's script as an awaited child process inside its own flow, and
    // when that flow parks the card here the decision is a human one — a red
    // test, a missing report, a manual gate, or a merge that collided.
    return testWaitsForHuman(task) ? 'test' : undefined
  }
  if (task.status === 'running' && lastRunUnfinished(task) && !failureAnswered(task)) return 'failed-run'
  return undefined
}

/**
 * Whether the board's own test script is running on this card right now.
 *
 * @param task - the card under test.
 * @returns whether the board is testing the card at this moment.
 */
export function testIsRunning(task: TaskRecord): boolean {
  return task.testRunning === true
}

/**
 * Whether the card waits for a person in the test column.
 *
 * The rules of the stage:
 *
 * - **While the test runs, nobody is waited for.** The board's script is at
 *   work, and the moves of a person would only sign for a verdict that is not
 *   theirs.
 * - **A collision the model did not resolve waits for a person**, in every
 *   mode: the base branch and the card's branch meet in a conflict nobody
 *   settled, and the merge that follows cannot be guessed.
 * - **In the manual mode the card waits after every report.** The board runs
 *   the script and shows what it found, and the card waits for a person either
 *   way.
 * - **In the automatic mode the card waits when the board cannot act by
 *   itself**: a missing report, a board without a test command, a script that
 *   timed out, and a red test the card has already spent every automatic fix
 *   on. A red test the board may still fix is NOT waiting for anybody: the
 *   board is about to spend a fix on it.
 * - **A green test waits for nobody** in the automatic mode: the merge that
 *   carries the tested tree into the base branch is the board's own work.
 *
 * @param task - the card in the test column.
 * @returns whether a person is waited for.
 */
export function testWaitsForHuman(task: TaskRecord): boolean {
  if (task.status !== 'test') return false
  if (testIsRunning(task)) return false
  const isolation = task.isolation
  if (isolation !== undefined) {
    if (isolation.merge.status === 'conflict' || isolation.merge.status === 'failed') return true
    if (isolation.sync?.status === 'conflict' || isolation.sync?.status === 'failed') return true
  }
  const outcome = task.testResult?.outcome
  const mode = testModeOf(task)
  if (mode === 'manual') return outcome !== undefined
  if (mode === 'off') return false
  if (outcome === undefined) return false
  if (outcome === 'passed') return false
  if (outcome === 'failed') {
    // The board may still spend an automatic fix on this red test: while it
    // may, the card waits for nobody.
    const spent = normalizeAutoFixSpent(task.testAutoFixSpent) ?? 0
    return spent >= autoFixBudget(task)
  }
  return true
}

/**
 * The phase a person CONFIRMS on this card.
 *
 * The confirm button answers one question: "is this card waiting for me?".
 * It answers yes for a stage the operator takes by hand — the review — and
 * for the test stage of a card that waits for a person, whatever the gate of
 * the card says: in the manual mode the card waits after every report, and in
 * the automatic mode it waits when the board cannot act by itself. It also
 * answers yes for a run that failed, because a failed run moves no card and
 * leaves the decision to a person.
 *
 * The review stage of a card whose KIND forbids the merge is the operator's
 * whatever the gates say: such a card waits for a reader, not for a verdict,
 * and the confirmation means "I have read the answer and it is understood" —
 * there is no diff for the board to judge in the operator's place.
 *
 * It answers no for a stage the board takes by itself: an automatic reviewer
 * is on the card, the board's own test script is running, or the card's test
 * came out green — a button that confirmed their work would only invite a
 * person to sign for a verdict that is not theirs.
 *
 * @param task - the card whose phase is derived.
 * @returns the phase to confirm, or undefined when the card waits for nobody.
 */
export function confirmPhaseOf(task: TaskRecord): HumanPhase | undefined {
  const phase = humanPhaseOf(task)
  if (phase === undefined) return undefined
  if (phase === 'failed-run') return phase
  if (phase === 'test') return phase
  if (phase === 'review' && mergeForbidden(task.type)) return phase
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
 * Whether the checkout of a card is gone.
 *
 * A merge that came through took the directory of the card with it: the work
 * of the card stands in the base branch now, and the directory the run worked
 * in is no more. A card whose work was thrown away has no directory either.
 * A conversation that worked in such a directory can carry no work any more:
 * a run that continues it would have nowhere to write.
 *
 * @param task - the card whose isolation record is read.
 * @returns whether the card's checkout is gone.
 */
export function checkoutClosed(task: TaskRecord): boolean {
  const merge = task.isolation?.merge.status
  return merge === 'merged' || merge === 'no-changes' || merge === 'discarded'
}

/**
 * The column a card waits in, given the card's gates and the state of its
 * merge.
 *
 * The rule, in the order the phases happen:
 *
 * - **The merge is through** (`merged`, or nothing to merge): the tested tree
 *   stands in the base branch — the board merges a branch only after its test
 *   came out green — so the card is done.
 * - **The merge was not attempted** (`skipped`): the work still sits on the
 *   card's branch, so the card is still at work and waits in the running
 *   column.
 * - **The KIND of the card forbids the merge** (`research`, `experiment`):
 *   such a card has no merge phase at all — its work is thrown away on
 *   purpose, so there is no diff to review and no branch to test. Its result
 *   is the TEXT it says, and a finished automatic pass is not the end of the
 *   card: the person has to read the answer, so the card waits in the review
 *   column until a confirmation of the reading closes it.
 * - **The work was discarded** (`discarded`, ordinary kinds): the card's work
 *   was thrown away by a person, never meant to reach the base branch and
 *   never will, so there is nothing to review and nothing to test — the card
 *   is done.
 * - **A review is owed and it has not been approved**: the review comes before
 *   the synchronization, the test and the merge, so the card waits in the
 *   review column — whether the board takes that review or the operator does.
 * - **Past the review, with isolation**: the card waits in the test column.
 *   The synchronization of the branch with the base, the test of that branch,
 *   and the merge itself all happen under this column's name: a pending merge
 *   means the board is still driving those stages (or the card waits for a
 *   manual confirmation), a conflict or a failed merge means a human has to
 *   look at the collision, and only a through merge moves the card out.
 * - **Past the review, without isolation** (a card that ran in the project
 *   directly, or was never run): there is nothing to synchronize or merge;
 *   the card waits for its test stage — until the board's script came out
 *   green or a person confirmed a manual gate — and is done otherwise.
 *
 * The gate *modes* do not change the column. `auto` and `manual` say who
 * takes the stage — the board or the operator — while the column says where
 * the card waits for it. A manual stage therefore leaves the card in the
 * column of that stage until a human confirms it, exactly like an automatic
 * one; what differs is who moves the card on. The `off` mode owes no test at
 * all: an isolated card still rides the synchronization and the merge (the
 * board drives them at once and the card lands in `done`), a card without
 * isolation is done the moment its review is behind it.
 *
 * @param task - the card whose column is derived.
 * @param mergeStatus - the state of the card's merge, or undefined when the
 * card has no merge at all.
 * @returns the column the card waits in.
 */
export function phaseColumn(task: TaskRecord, mergeStatus: BranchMergeStatus | undefined): TaskStatus {
  // The merge is through: the work — and only a tree whose test came out
  // green ever gets merged — stands in the base branch, and the card is done.
  if (mergeIsThrough(mergeStatus)) return 'done'
  // A merge that was never attempted leaves the work on the card's branch:
  // the card is still at work.
  if (mergeStatus === 'skipped') return 'running'
  // A card of a kind whose work never reaches the base branch has no merge
  // phase at all: there is no diff to review and no merged project to test,
  // and the work of such a card is thrown away on purpose. What the card
  // produced is what it SAYS, and a finished run is not the end of it: a
  // person has to read the answer. The card waits in review until a
  // confirmation of the reading marks the stage behind it.
  if (mergeForbidden(task.type)) return task.reviewConfirmed === true ? 'done' : 'review'
  // The work of an ordinary card was thrown away by a person: it never
  // reached the base branch and never will, so the review and the project
  // test have nothing to judge. The card is done.
  if (mergeStatus === 'discarded') return 'done'
  // The review comes before the synchronization, the test and the merge, so
  // it holds the card whoever takes it: only an APPROVED verdict lets the
  // card go on — a rejection, a silence, a crash, or no verdict at all keep
  // it here, for the rework round or for a person.
  if (needReviewOf(task) && reviewVerdictOf(task)?.status !== 'approved') return 'review'
  // Past the review an isolated card belongs to the test column: the
  // synchronization of its branch, the test of that branch and the merge all
  // answer under this column's name — a merge that collided or failed waits
  // for a human here, with the conflict on it.
  if (task.isolation !== undefined || mergeStatus !== undefined) return 'test'
  // A card without isolation has nothing to synchronize or merge: it waits for
  // its test stage, and it is done when the stage is behind it. The MANUAL
  // mode leaves that to a person: the board runs the script and shows what it
  // found, and the card waits for a confirmation that never comes by itself.
  // The AUTOMATIC mode closes the card on a green test of its own.
  const mode = testModeOf(task)
  if (mode === 'off') return 'done'
  // A person who took the test stage as it is closed the card: the mark is
  // what says the stage is behind the card, in every mode.
  if (task.testConfirmed === true) return 'done'
  if (mode === 'manual') return 'test'
  return task.testResult?.outcome !== 'passed' ? 'test' : 'done'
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
 * A RETURN owes no second result: the run a return opens continues the work
 * session, and the report it owes is the record the work rewrote after the
 * return started (or a new record the return wrote itself). A run that is
 * sent back to rewrite its report must not fail for want of a SECOND one.
 *
 * The same holds for the operator's «Вернуть в работу» and for the board's
 * own return of a report that does not match the change: both continue the
 * session the work happened in, and both keep ONE account on the card, which
 * the work updates instead of adding a second one. A run that redid the work
 * owes an account of its own, and the record that was on the card before the
 * rework does not answer for it.
 *
 * @param task - the card whose report request and history are read.
 * @param execution - the run that is being settled.
 * @returns whether the run owes a report it never wrote.
 */
export function reportMissing(task: TaskRecord, execution: ExecutionRecord): boolean {
  // A continuation of an open question never owes the card its result: the run
  // answers a question, it does not do the card's work, and an answer that is
  // missing is not a failure of the card — most of all not of a card whose
  // question the operator raised from a finished run.
  if (execution.continuation !== undefined) return false
  if (task.reportResults !== true) return false
  const history = task.runResults ?? []
  if (owesNoSecondResult(execution.rework?.origin)) {
    // A RETURN owes no second result: the record the work wrote earlier and
    // rewrote after the return started satisfies it — the card keeps exactly
    // one record — and so does a new record the return wrote itself. A run
    // that is sent back to rewrite its report must not fail for want of a
    // SECOND one, and a return that was never answered fails for want of any.
    return !history.some(entry => entry.executionId === execution.id
      || entry.createdAt >= execution.startedAt
      || (entry.editedAt !== undefined && entry.editedAt >= execution.startedAt))
  }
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
  if (checkoutClosed(task)) return undefined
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
