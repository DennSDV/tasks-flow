/**
 * The two actions a person takes on a card that waits for them: confirming the
 * phase the card is in, and sending the card back to work with a comment.
 *
 * Both are pure ledger transitions: they read the card, decide what changes and
 * hand the next ledger back. The Host performs the side effects that need the
 * repository (the synchronization, the test and the merge that follow an
 * approved review) BEFORE the transition is applied, so this rule always reads
 * the merge state the repository really ended in.
 *
 * The point of both actions is that the person does NOT have to think about
 * the columns: where the card goes next is decided by the card's own gates,
 * not by the column the operator would have dragged it into.
 */
import { confirmPhaseOf, type HumanPhase, phaseColumn } from '../card-phase.ts'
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
 * - The review is confirmed: the card takes the column its own phase rule
 *   derives from the merge state the Host just produced — the test column,
 *   where the branch is synchronized with the base and tested before any
 *   merge, or done when the merge already got through.
 * - The test is confirmed: for a card without isolation this is the whole of
 *   the stage and the card is done; for an isolated card the Host has already
 *   tried the merge before this transition, and the phase rule says whether
 *   the merge got through (done) or collided (the card waits in the test
 *   column with the conflict on it).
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
  if (phase === 'review') {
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
    // The column is the phase rule's own answer, read with the verdict the
    // person just gave and the merge state the Host produced before this
    // transition: review approved, then synchronization, test and merge.
    status = phaseColumn({ ...card, isolation, phaseReview }, isolation?.merge.status)
  } else if (phase === 'test') {
    // The confirmation IS the human passing of the test stage; there is no
    // verdict to record any more. A card without isolation has no merge to
    // answer for and closes here; an isolated card closes only when the
    // merge the Host attempted before this transition got through.
    status = card.isolation === undefined ? 'done' : phaseColumn(card, card.isolation.merge.status)
  } else {
    // A failed run: the operator accepts what the run left behind.
    status = 'done'
  }
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, phaseReview, updatedAt: now }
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
