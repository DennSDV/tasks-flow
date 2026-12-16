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
import { confirmPhaseOf, reviewFailedVerdict, reviewVerdictOf, testWaitsForHuman, type HumanPhase, phaseColumn } from '../card-phase.ts'
import { mergeForbidden } from '../card-kind.ts'
import type { CardIsolation } from '../branch-isolation.ts'
import { appendReviewHistory, nextReviewRound, reviewIsLive, STOPPED_REVIEW_REASON, type ReviewVerdict } from '../review-verdict.ts'
import { appendTestHistory, MAX_COMMENT_LENGTH, type TaskComment, type TaskRecord, type TaskStatus } from '../tasks.ts'
import { hasOpenExecution, settledStatus } from '../tasks.ts'
import { failedTestChecks, testFailurePromptSection, type TestCheck } from '../test-report.ts'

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
/** Refusal: the card waits in another column, so there is nothing to decide. */
const REFUSED_NOT_IN_TEST = 'this card is not waiting for a person in the test column'
/** Refusal: there is no live review on this card to stop. */
const REFUSED_NO_REVIEW = 'this card has no automatic review running'
/** Refusal: the review of this card did not fail, so there is nothing to repeat. */
const REFUSED_NO_FAILED_REVIEW = 'this card has no failed review to repeat'
/** Refusal: the review of this card did not fail, so there is nothing to approve by hand. */
const REFUSED_NO_FAILED_APPROVAL = 'this card has no failed review to approve'

/**
 * The instruction a rework run carries when the board's own test found
 * something.
 *
 * The section names the checks that failed and the tail of the script's
 * output: those are the two things the agent cannot know by itself. A test
 * that reported nothing at all still gets an instruction — the run has to
 * learn that the board's script did not pass.
 *
 * @param card - the card whose test result is read.
 * @returns the instruction text.
 */
export function testReworkInstructions(card: TaskRecord): string {
  const section = testFailurePromptSection(card.testResult ?? {})
  if (section !== '') return section
  return 'The board ran the project test script on this card and it did not pass. Run the test yourself, find out what it complains about and fix it.'
}

/**
 * The outcome of a phase action.
 */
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
 * The outcome of the two moves a person has on a card that waits in the test
 * column.
 *
 * It carries one thing the plain phase result does not: the instructions the
 * rework run carries, which are built out of what the board's own test found.
 */
export interface TestPhaseResult extends PhaseActionResult {
  /** The instructions the rework run carries; absent when the action was refused. */
  instructions?: string
  /** The checks a person accepted as they are; absent when none were accepted. */
  acceptedChecks?: TestCheck[]
}

/**
 * The outcome of sending a card back to work with a comment.
 *
 * It carries the comment as the INSTRUCTIONS of the run that opens: the text
 * the operator wrote is the work order the model reads, and it is the very
 * text that stays on the card.
 */
export interface ReturnToWorkResult extends PhaseActionResult {
  /** The instructions the run carries; absent when the action was refused. */
  instructions?: string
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
 *   merge, or done when the merge already got through. For a card whose KIND
 *   forbids the merge the review stage is no judgement of a diff — there is
 *   none — but the READING of the answer the card produced: the confirmation
 *   marks the reading done, and the settle rule places the card: done, or
 *   back to the queue when its schedule is due again.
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
  let testConfirmed = card.testConfirmed
  let reviewHistory = card.reviewHistory
  let reviewConfirmed = card.reviewConfirmed
  if (phase === 'review') {
    if (mergeForbidden(card.type)) {
      // The review stage of such a card is the reading of its answer, not a
      // judgement of a diff: no approval verdict is written — there is no
      // diff to approve — and the mark says a person took the stage. The
      // column is the settle rule's own answer for the card now that the
      // reading is behind it: done, or back to the queue for a card whose
      // schedule is due again.
      reviewConfirmed = true
      status = settledStatus({ ...card, reviewConfirmed }, 'succeeded')
    } else {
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
      // A confirmed review is a concluded round: the card remembers it in its
      // own history, the same way the board remembers what its reviewer said.
      reviewHistory = appendReviewHistory(reviewHistory, verdict)
      // The column is the phase rule's own answer, read with the verdict the
      // person just gave and the merge state the Host produced before this
      // transition: review approved, then synchronization, test and merge.
      status = phaseColumn({ ...card, isolation, phaseReview }, isolation?.merge.status)
    }
  } else if (phase === 'test') {
    // The confirmation IS the human passing of the test stage; there is no
    // verdict to record any more. A card without isolation has no merge to
    // answer for and closes here; an isolated card closes only when the
    // merge the Host attempted before this transition got through. The mark
    // that the stage is behind the card is written either way: a card
    // without isolation would otherwise open its test stage again by itself.
    status = card.isolation === undefined ? 'done' : phaseColumn(card, card.isolation.merge.status)
    testConfirmed = true
  } else {
    // A failed run: the operator accepts what the run left behind.
    status = 'done'
  }
  const next = tasks.map(item => item.id === id
    ? {
        ...item,
        status,
        isolation,
        phaseReview,
        testConfirmed,
        reviewConfirmed,
        // An approved review starts the cycle again: the returns of the cycle
        // that just ended do not count against the next one.
        ...(phase === 'review' ? { reviewHistory, reviewReturns: undefined } : {}),
        updatedAt: now,
      }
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
 * never did. The comment leaves the card as the instructions of the run that
 * opens, so the model reads the operator's own words.
 *
 * @param tasks - the current cards.
 * @param id - the card that goes back to work.
 * @param comment - what the operator wrote.
 * @param now - the clock instant (ms epoch).
 * @param commentId - the id the comment takes.
 * @param author - the session that wrote the comment, when one is known.
 * @returns the rewritten cards with the instructions the run carries, or the
 * refusal.
 */
export function applyReturnToWork(
  tasks: readonly TaskRecord[],
  id: string,
  comment: string,
  now: number,
  commentId: string,
  author?: string,
): ReturnToWorkResult {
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
  // A person who sends the card back to work ends the streak of automatic
  // fixes: the fixes a person ordered are not the fixes the board may spend
  // by itself, so the counter starts again at zero. The same is true of the
  // returns the review cycle spent: a person took the card over, so the
  // returns of the cycle that just ended do not count against the next one.
  // The work of the card moved, so the branch is no longer synchronized with
  // the base branch, and the verdict of the review that judged the OLD work
  // goes with it: the cycle starts at the review again, so the new work is
  // judged before it is tested again. The mark that a person had already read
  // the answer goes with it too: fresh work owes a fresh read.
  const isolation = card.isolation === undefined ? undefined : { ...card.isolation, sync: undefined, review: undefined }
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, comments: [...(item.comments ?? []), record], testAutoFixSpent: 0, reviewReturns: undefined, reviewConfirmed: undefined, updatedAt: now }
    : item)
  // The comment is the work order: the run that opens carries the very text
  // the operator wrote, so the model reads what the card says and not a
  // paraphrase of it.
  return { tasks: next, applied: true, instructions: text }
}

/**
 * Send a card whose board test came out red back to work.
 *
 * The move is the person's answer to a red test: the card goes back to work
 * with the red checks and the tail of the script's output in the prompt of
 * the run that opens, and the counter of spent automatic fixes starts again at
 * zero — the fixes a person ordered are not the fixes the board may spend by
 * itself.
 *
 * Only a card that really waits for a person in the test column may be sent
 * back this way: the board's own automatic fix is a move of the board, and a
 * card the board is still testing is nobody's to send back.
 *
 * @param tasks - the current cards.
 * @param id - the card that goes back to work.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards and the instructions the run carries.
 */
export function applyTestRework(tasks: readonly TaskRecord[], id: string, now: number): TestPhaseResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  if (!testWaitsForHuman(card)) return { tasks, applied: false, error: REFUSED_NOT_IN_TEST }
  const instructions = testReworkInstructions(card)
  // The card goes back to work: it has run before, so it continues its own
  // conversation rather than waiting in the queue.
  const status: TaskStatus = card.executions.length > 0 ? 'running' : 'todo'
  // The work of the card moved, so the branch is no longer synchronized with
  // the base branch: the next cycle synchronizes it again. The verdict of the
  // review that judged the OLD work goes with it: the cycle starts at the
  // review again, so the new work is judged before it is tested again.
  const isolation = card.isolation === undefined ? undefined : { ...card.isolation, sync: undefined, review: undefined }
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, testAutoFixSpent: 0, updatedAt: now }
    : item)
  return { tasks: next, applied: true, instructions }
}

/**
 * Accept the board's own test as it is.
 *
 * The move is the person's answer to a red test: an isolated card is merged
 * into the base branch even though its test was red, and a card without
 * isolation is closed. The card keeps the mark that a person took the result
 * as it is, and the red checks that person looked at.
 *
 * @param tasks - the current cards.
 * @param id - the card whose test is accepted.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards and the checks that were accepted.
 */
export function applyTestAccept(tasks: readonly TaskRecord[], id: string, now: number): TestPhaseResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  if (!testWaitsForHuman(card)) return { tasks, applied: false, error: REFUSED_NOT_IN_TEST }
  const result = card.testResult
  const red = result === undefined ? [] : failedTestChecks(result.checks ?? [])
  const accepted = result === undefined ? undefined : { ...result, acceptedByHuman: true, acceptedChecks: red }
  // The card without isolation has no merge to answer for and closes here; an
  // isolated card closes only when the merge the Host carried out before this
  // transition got through.
  const status: TaskStatus = card.isolation === undefined
    ? 'done'
    : phaseColumn({ ...card, testConfirmed: true }, card.isolation.merge.status)
  const next = tasks.map(item => item.id === id
    ? {
      ...item,
      status,
      testConfirmed: true,
      // The archive carries the same verdict a person took: the fallen report
      // stays on the card with its mark, after the next run clears the field.
      ...(accepted === undefined ? {} : { testResult: accepted, testHistory: appendTestHistory(item.testHistory, accepted) }),
      updatedAt: now,
    }
    : item)
  return { tasks: next, applied: true, acceptedChecks: red }
}

/**
 * Stop the automatic review a card is under.
 *
 * The move is the operator's answer to a review that reads as stalled: the
 * reviewer is looking at the work and the operator decides that the round has
 * seen enough. The round is concluded WITHOUT a verdict — a stop is neither an
 * approval nor a rejection — and the card keeps waiting in the review column
 * for a person, exactly as it does after a crashed review.
 *
 * Only a LIVE round may be stopped: a verdict that already concluded says what
 * its review found, and a card nobody is reviewing has nothing to interrupt.
 * The Host cancels the reviewer session itself; this rule writes what the card
 * remembers: the stopped verdict, its place in the history, and the column the
 * phase rule derives from them.
 *
 * @param tasks - the current cards.
 * @param id - the card whose review is stopped.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards, or the refusal.
 */
export function applyStopReview(tasks: readonly TaskRecord[], id: string, now: number): PhaseActionResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  const review = reviewVerdictOf(card)
  if (review === undefined || !reviewIsLive(review.status)) return { tasks, applied: false, error: REFUSED_NO_REVIEW }
  const verdict: ReviewVerdict = {
    status: 'stopped',
    reason: STOPPED_REVIEW_REASON,
    round: review.round,
    reviewedAt: now,
    // The stopped round keeps the session it was stopped in: the operator who
    // reads the history later can still open what the reviewer was doing.
    ...(review.sessionId === undefined ? {} : { sessionId: review.sessionId }),
    ...(review.findings === undefined ? {} : { findings: review.findings }),
  }
  // The stopped verdict replaces the live one wherever the card keeps its
  // phase verdict: on the isolation record for an isolated card, on the card
  // itself otherwise.
  const isolated = card.isolation !== undefined
  const isolation = isolated ? { ...card.isolation!, review: verdict } : card.isolation
  const phaseReview = isolated ? card.phaseReview : verdict
  const reviewHistory = appendReviewHistory(card.reviewHistory, verdict)
  // A stopped review judged nothing: the card stays where a pending review
  // put it, in the review column, waiting for a person.
  const status = phaseColumn({ ...card, isolation, phaseReview }, isolation?.merge.status)
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, phaseReview, reviewHistory, updatedAt: now }
    : item)
  return { tasks: next, applied: true, phase: 'review' }
}

/**
 * The verdict of a card whose review failed, or undefined when its review did
 * not fail.
 *
 * @param card - the card to read.
 * @returns the failed verdict, or undefined.
 */
function failedVerdictOf(card: TaskRecord): ReviewVerdict | undefined {
  const review = reviewVerdictOf(card)
  if (review === undefined || !reviewFailedVerdict(review.status)) return undefined
  return review
}

/**
 * Repeat the automatic review of a card whose review FAILED.
 *
 * A round that ended without a verdict judged nothing: the session crashed, it
 * finished without saying anything, it could not be isolated, or a person
 * stopped it. The work itself was never sent back and never merged, so the
 * card waits in the review column for a person — and the only two answers that
 * move it are the ones this rule and its sibling offer: repeat the review, or
 * approve the work by hand.
 *
 * The repeat puts the card back into the review QUEUE: the verdict becomes
 * `pending` again, in the round the board's own rule gives the review that
 * follows, and the card stays in the review column. The round that failed stays
 * in the card's history — it happened, and a later reader must see it.
 *
 * Only a FAILED review may be repeated: a live round is the board's own work,
 * and a decided one said what it had to say.
 *
 * @param tasks - the current cards.
 * @param id - the card whose review is repeated.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards, or the refusal.
 */
export function applyReviewRetry(tasks: readonly TaskRecord[], id: string, now: number): PhaseActionResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  const review = failedVerdictOf(card)
  if (review === undefined) return { tasks, applied: false, error: REFUSED_NO_FAILED_REVIEW }
  // The review that follows is a live one again: the card waits for a reviewer
  // that has not said anything yet.
  const verdict: ReviewVerdict = {
    status: 'pending',
    reason: '',
    round: nextReviewRound(review),
    reviewedAt: now,
  }
  // The verdict lives where the card's phase verdicts live: on the isolation
  // record for an isolated card, on the card itself otherwise.
  const isolated = card.isolation !== undefined
  const isolation = isolated ? { ...card.isolation!, review: verdict } : card.isolation
  const phaseReview = isolated ? card.phaseReview : verdict
  // The round that failed stays in the card's history as it is: it happened,
  // and the card must not hide it behind the round that follows.
  // The card waits for a review again: the column is the review column.
  const status: TaskStatus = 'review'
  const next = tasks.map(item => item.id === id
    ? { ...item, status, isolation, phaseReview, updatedAt: now }
    : item)
  return { tasks: next, applied: true, phase: 'review' }
}

/**
 * Approve the work of a card whose review FAILED, by hand.
 *
 * The move is the person's own verdict on the work: the board's reviewer never
 * got to judge it, so a person may judge it instead. The approval is written
 * exactly like the board's own approval — the same reason, the same place on
 * the card — and the card leaves the review column for the stages that follow
 * a review: the synchronization with the base branch, the test of the branch
 * and the merge.
 *
 * Only a FAILED review may be approved by hand: a live round is the board's
 * own work and would be contradicted, and a decided one said what it had to
 * say — a rejection is a verdict, not a failure.
 *
 * @param tasks - the current cards.
 * @param id - the card whose work is approved.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards, or the refusal.
 */
export function applyReviewApproval(tasks: readonly TaskRecord[], id: string, now: number): PhaseActionResult {
  const card = tasks.find(item => item.id === id)
  if (card === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  if (hasOpenExecution(card)) return { tasks, applied: false, error: REFUSED_RUNNING }
  const review = failedVerdictOf(card)
  if (review === undefined) return { tasks, applied: false, error: REFUSED_NO_FAILED_APPROVAL }
  const verdict: ReviewVerdict = {
    status: 'approved',
    reason: 'approved by the operator',
    // The approval concludes the very round that failed: the operator judged
    // the work of that round, in that round.
    round: review.round,
    reviewedAt: now,
  }
  const isolated = card.isolation !== undefined
  const isolation = isolated ? { ...card.isolation!, review: verdict } : card.isolation
  const phaseReview = isolated ? card.phaseReview : verdict
  // The round that failed stays in the history, with the approval beside it.
  const reviewHistory = appendReviewHistory(card.reviewHistory, verdict)
  // The column is the phase rule's own answer, read with the approval the
  // person just gave and the merge state the Host produced before this
  // transition.
  const status = phaseColumn({ ...card, isolation, phaseReview }, isolation?.merge.status)
  const next = tasks.map(item => item.id === id
    ? {
      ...item,
      status,
      isolation,
      phaseReview,
      reviewHistory,
      // An approval starts the cycle again: the returns of the cycle that just
      // ended do not count against the next one.
      reviewReturns: undefined,
      updatedAt: now,
    }
    : item)
  return { tasks: next, applied: true, phase: 'review' }
}
