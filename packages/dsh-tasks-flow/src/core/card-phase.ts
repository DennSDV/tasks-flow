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
import type { TaskRecord, TaskStatus } from './tasks.ts'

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
 * - **The merge was not attempted** (`skipped`): the work still sits on the
 *   card's branch, so the card is still at work and waits in the running
 *   column.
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
  if (mergeStatus === 'merged' || mergeStatus === 'no-changes') {
    if (task.needTest !== true) return 'done'
    // The test stage is over only when the project test PASSED and the card
    // was closed by that verdict: a failed test (and a test that never gave a
    // verdict) leaves the card in the test column, because a person still has
    // to decide what happens next. A card that is worked on again leaves the
    // test stage behind it — its isolation is fresh, so it has no verdict.
    const verification = task.isolation?.verification
    return verification?.status === 'passed' && task.status === 'done' ? 'done' : 'test'
  }
  // The review comes before the merge, so it holds the card whoever takes it.
  if (task.needReview === true) return 'review'
  // A merge that collided or failed is not merged: the work is not in the base
  // branch, so the card waits for a human, with the conflict on it.
  if (mergeStatus === 'conflict' || mergeStatus === 'failed') return 'review'
  // A merge that was never attempted leaves the work on the card's branch:
  // the card is still at work.
  if (mergeStatus === 'skipped') return 'running'
  // No review is owed and the merge is either still to come or not applicable:
  // the merge happens right away, and the card then waits for the test stage
  // or is done.
  return task.needTest === true ? 'test' : 'done'
}
