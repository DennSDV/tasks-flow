/**
 * The two actions a person takes on a card that waits for them: confirming the
 * phase the card is in, and sending the card back to work with a comment.
 *
 * Both are pure ledger transitions: they read the card, decide what changes and
 * hand the next ledger back. The Host performs the side effects that need the
 * repository (the merge that follows an approved review) BEFORE the transition
 * is applied, so the card never says "approved" while its work is still off
 * the base branch.
 *
 * The point of both actions is that the person does NOT have to think about
 * the columns: where the card goes next is decided by the card's own gates,
 * not by the column the operator would have dragged it into.
 */
import { confirmPhaseOf, type HumanPhase } from '../card-phase.ts'
import type { CardIsolation } from '../branch-isolation.ts'
import { MAX_COMMENT_LENGTH, type TaskComment, type TaskRecord, type TaskStatus } from '../tasks.ts'
import { hasOpenExecution } from '../tasks.ts'

/** The longest comment a card keeps. */
export { MAX_COMMENT_LENGTH }

/** Refusal: this board does not know that card. */
const REFUSED_NO_CARD = 'task not found'
/** Refusal: an archived card is immutable as a whole. */
const REFUSED_ARCHIVED = 'archived task is read-only'
/** Refusal: the runner owns the card right now. */
const REFUSED_RUNNING = 'a running card cannot be confirmed'
/** Refusal: the card waits for nobody. */
const REFUSED_NO_PHASE = 'this card is not waiting for a person'
/** Refusal: a comment without a word says nothing. */
const REFUSED_NO_COMMENT = 'a comment needs a text'

/** The outcome of one phase action. */
export interface PhaseActionResult {
  /** The next ledger; the input reference when the action was refused. */
  tasks: readonly TaskRecord[]
  /** Whether the action was stored. */
  applied: boolean
  /** User-facing refusal reason; absent when the action was applied. */
  error?: string
  /** The phase the action confirmed; absent when it was refused. */
  phase?: HumanPhase
}

/**
 * The column a card takes after the person confirmed the review of its work.
 *
 * The review comes before the merge and the test comes after it, so a card
 * that owes a test waits for the test and a card that owes nothing else is
 * done. The card's own gates decide this — the operator never picks a column.
 *
 * A merge that did not go through keeps the card where it was: its work is
 * not in the base branch, so the card waits in the review column for a person
 * to resolve the conflict.
 *
 * @param task - the card whose gates and merge are read.
 * @returns the column the card waits in after the approval.
 */
function columnAfterReview(task: TaskRecord): TaskStatus {
  const merge = task.isolation?.merge.status
  if (merge === 'conflict' || merge === 'failed') return 'review'
  return task.needTest === true ? 'test' : 'done'
}

/**
 * The isolation record of a card, with a verdict written onto it.
 *
 * A card that never ran in isolation has no record to write on: the verdict of
 * a person is then only the column the card moves to.
 *
 * @param isolation - the isolation the card carries, when it has one.
 * @param verdict - the verdict to write.
 * @returns the isolation with the verdict on it, or undefined when the card
 * has no isolation at all.
 */
function withReviewVerdict(isolation: CardIsolation | undefined, verdict: { status: 'approved'; reason: string; round: number; reviewedAt: number }): CardIsolation | undefined {
  if (isolation === undefined) return undefined
  return { ...isolation, review: verdict }
}

/**
 * Confirm the phase a card waits in.
 *
 * The person confirms the phase the card is in RIGHT NOW; where the card goes
 * afterwards is the card's own business:
 *
*   the test it owes, or is done when it owes none.
 * - The test is confirmed: the project works with the merged work in it, and
 *   the card is done.
 * - A failed run is confirmed: the operator accepts the outcome the run left
 *   behind, and the card is closed. The work of a failed run was never merged
 *   back, so the branch stays where it is for the operator to look at.
 *
 * @param tasks - the current cards.
 * @param id - the card that waits for a person.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards, or the refusal.
 */
export function applyApprovePhase(tasks: readonly TaskRecord[], id: string, now: number): PhaseActionResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  const phase = confirmPhaseOf(card)
  if (phase === undefined) return { tasks, applied: false, error: REFUSED_NO_PHASE }
  let status: TaskStatus
  let isolation = card.isolation
  let phaseReview = card.phaseReview
  let phaseVerification = card.phaseVerification
  if (phase === 'review') {
    status = columnAfterReview(card)
    const verdict = {
      status: 'approved' as const,
      reason: 'approved by the operator',
      round: 1,
      reviewedAt: now,
    }
    // The verdict lives where the card's phase verdicts live: on the
    // isolation record for an isolated card, on the card itself otherwise —
    // a card without isolation still has to say its review is behind it.
    if (isolation === undefined) phaseReview = verdict
    else isolation = withReviewVerdict(isolation, verdict)
  } else if (phase === 'test') {
    status = 'done'
    const verdict = { status: 'passed' as const, reason: 'confirmed by the operator', failedChecks: [] as string[], checkedAt: now }
    if (isolation === undefined) phaseVerification = verdict
    else isolation = { ...isolation, verification: verdict }
  } else {
    // A failed run: the operator accepts what the run left behind.
    status = 'done'
  }
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, phaseReview, phaseVerification, updatedAt: now }
    : item)
  return { tasks: next, applied: true, phase }
}

/**
 * Send a card back to work with a comment.
 *
 * The comment is the whole point of the action: it says what has to change,
 * and it is kept on the card so that the next person — and the next run —
 * reads it. The card goes back to the column that means "work on it": the
 * running column for a card that has run before, the queue for a card that
 * never did.
 *
 * @param tasks - the current cards.
 * @param id - the card that goes back to work.
 * @param comment - what the operator wrote.
 * @param now - the clock instant (ms epoch).
 * @param commentId - the id the comment takes.
 * @param author - the session that wrote the comment, when one is known.
 * @returns the rewritten cards, or the refusal.
 */
export function applyReturnToWork(
  tasks: readonly TaskRecord[],
  id: string,
  comment: string,
  now: number,
  commentId: string,
  author?: string,
): PhaseActionResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  const text = comment.trim().slice(0, MAX_COMMENT_LENGTH)
  if (text === '') return { tasks, applied: false, error: REFUSED_NO_COMMENT }
  const record: TaskComment = {
    id: commentId,
    text,
    createdAt: now,
    ...(author === undefined || author === '' ? {} : { author }),
  }
  // A card that has run before goes back to work; a card that never ran goes
  // back to the queue, because there is nothing to continue.
  const status: TaskStatus = card.executions.length > 0 ? 'running' : 'todo'
  const next = tasks.map(item => item.id === id
    ? { ...item, status, comments: [...(item.comments ?? []), record], updatedAt: now }
    : item)
  return { tasks: next, applied: true }
}
