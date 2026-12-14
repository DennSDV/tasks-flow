/**
 * The tool mask of a light review.
 *
 * A light review judges the ACCOUNT of a card's work, not the code. The
 * reviewer is told which card it judges and nothing else: it reads the card,
 * its expected result, its report and its open questions from the board, and it
 * must not be able to read the project, run a command or look something up.
 *
 * The mask is therefore the ONLY thing that limits the light reviewer. The
 * prompt says nothing about tools — a sentence in a prompt is not a restriction
 * a model has to honour, while the tool list of the session is — so the mask
 * names the board tools the reviewer needs and everything else is not there to
 * call. The allowlist holds the read-side board tools and the tool that carries
 * the verdict: a reviewer never writes, never runs and never merges.
 *
 * The mask is applied to the LIVE agent of the reviewer session, in the scope
 * of that agent, so it belongs to exactly one review: the session of a review
 * is never reused, and nothing else in the board is masked by it.
 *
 * What "applied" means is settled by what a model step declares: the entries of
 * the ROOT the agent's scope selects. The board therefore installs a root that
 * knows only the mask, and falls back to a scope restriction where a deployment
 * refuses a second root — a restriction alone cannot hide what the agent's own
 * scope offers, since its registrations and inclusions are exempt from it.
 *
 * The mask FAILS CLOSED. A deployment that cannot restrict the tools of the
 * session — no agent registry, no tool service, or a service that refuses the
 * restriction — gets NO reviewer at all: the board does not fall back to an
 * unmasked reviewer, because an unmasked light reviewer is a full reviewer
 * that believes it is a light one. The card waits for a person instead.
 *
 * The mask is also VERIFIED, by the same rule: after the restriction, the board
 * reads the tool list of that session back from the deployment and refuses the
 * review when it is anything but the mask. A restriction that was accepted and
 * not applied is the one failure this feature must never report as success —
 * it is exactly how a light review came back from a live deployment serving all
 * fifty-eight tools of the project behind a brief that named three. The read is
 * the read the model step performs, with the agent as its viewing scope: the
 * unscoped view lists every tool of the deployment regardless of what an agent
 * sees, so it measures nothing.
 *
 * The system prompt is NOT evidence about the mask: a tool's guidance section
 * renders from the registrations of the viewing scope, not from the root a step
 * declares, so `tool:pwsh` survives a working mask. The `request/header` of the
 * review session and this read-back are the evidence.
 *
 * Pure: no cordis, no filesystem, no git.
 */

/** The board tool that carries the verdict of a review. */
export const REVIEW_TOOL_NAME = 'tasks_flow_review'

/**
 * The board tools the card is read through.
 *
 * The reviewer asks the board for the cards it may see and for the one card it
 * judges: that is where the prompt, the expected result, the report, the open
 * questions and the runs of the card come from. The pair stays read-only — the
 * board answers a masked session the same way it answers any other reader.
 */
export const REVIEW_READ_TOOL_NAMES: readonly string[] = ['tasks_flow_list', 'tasks_flow_get']

/**
 * The tools a light reviewer may call, and the whole of what its session serves.
 *
 * The list is the mask, so it has to be enough for the review to happen: the
 * read-side board tools to fetch the card, and the review tool to deliver the
 * verdict. Nothing of the project is in it: no reading, no shell, no web.
 */
export const REVIEW_TOOL_ALLOWLIST: readonly string[] = [...REVIEW_READ_TOOL_NAMES, REVIEW_TOOL_NAME]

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
