/**
 * The tool mask of a light review.
 *
 * A light review judges the ACCOUNT of a card's work, not the code: the
 * reviewer reads the card, the report and the facts the board computed, and it
 * must not be able to read the project, run a command or look something up.
 * The board therefore masks the reviewer's session down to the ONE tool that
 * carries the verdict — the review tool — before the first prompt is queued.
 *
 * The mask is applied to the LIVE agent of the reviewer session, in the scope
 * of that agent, so it belongs to exactly one review: the session of a review
 * is never reused, and nothing else in the board is masked by it.
 *
 * The mask FAILS CLOSED. A deployment that cannot restrict the tools of the
 * session — no agent registry, no tool service, or a service that refuses the
 * restriction — gets NO reviewer at all: the board does not fall back to an
 * unmasked reviewer, because an unmasked light reviewer is a full reviewer
 * that believes it is a light one. The card waits for a person instead.
 *
 * Pure: no cordis, no filesystem, no git.
 */

/**
 * The one tool a light reviewer may call.
 *
 * The tool carries the verdict of the review, so it is the one tool the light
 * reviewer must keep: everything else — the file tools, the shell, the web —
 * is what the mask takes away.
 */
export const REVIEW_TOOL_NAME = 'tasks_flow_review'

/**
 * The failure of a mask that could not be applied.
 *
 * The board reads this failure as a fact about the DEPLOYMENT, not as a fault
 * of the work: the reviewer never starts, the card is left to a person, and the
 * reason is written on the card.
 */
export class ReviewMaskError extends Error {
  /**
   * @param message - why the mask could not be applied.
   */
  constructor(message: string) {
    super(message)
    this.name = 'ReviewMaskError'
  }
}

/**
 * Whether a failure is the failure of a mask.
 *
 * The check is by name as well as by type: the error crosses the boundary of
 * the runner, and a deployment that rebuilt it must not turn a failed mask
 * into an ordinary launch failure — an ordinary launch failure sends the work
 * back for a rework, which is exactly what a failed mask must NOT do.
 *
 * @param error - the failure to read.
 * @returns whether the failure is the failure of a mask.
 */
export function isReviewMaskError(error: unknown): boolean {
  return error instanceof ReviewMaskError
    || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'ReviewMaskError')
}
