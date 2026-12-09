/**
 * The verdict of an automatic review, and the brief a reviewer session reads.
 *
 * The board can review a card's own work: after a successful run the branch is
 * NOT merged back yet, a SEPARATE session is opened to look at the change, and
 * that session has to say whether the work may be merged. The verdict is
 * STRUCTURAL: it is written by a tool call with an `approved` flag and a
 * reason, it is stored on the card's isolation record, and it is what moves the
 * card on. A reviewer that says nothing is not an approval.
 *
 * This module owns the vocabulary of that verdict and the wording of the
 * reviewer's brief. It is pure: no cordis, no filesystem, no git. The Host
 * half opens the reviewer session and performs the merge; this module owns
 * what a verdict MEANS and what the reviewer is told.
 *
 * The brief is model-visible text and therefore English only.
 */

/**
 * How many reviews a card may get.
 *
 * The first rejection sends the work back once, and the second rejection is
 * final: the card waits in the review column and a human decides. There is no
 * third round, so a card can never loop between a reviewer and a rework.
 */
export const MAX_REVIEW_ROUNDS = 2

/**
 * The state of a card's review.
 *
 * - `pending` — a reviewer session is looking at the work right now.
 * - `approved` — the reviewer said the work may be merged.
 * - `rejected` — the reviewer said the work must not be merged as it is.
 * - `silent` — the reviewer session ended without a verdict at all, which is
 *   never an approval.
 */
export type ReviewVerdictStatus = 'pending' | 'approved' | 'rejected' | 'silent'

/** The closed set of review states a stored verdict may carry. */
export const REVIEW_VERDICT_STATUSES: readonly ReviewVerdictStatus[] = ['pending', 'approved', 'rejected', 'silent']

/**
 * What a review verdict led to.
 *
 * - `approved` — the work may be merged and was.
 * - `rework` — the work was sent back once, and is reviewed again.
 * - `needs-human` — the board does not send the work back again; a person
 *   decides what happens to the card.
 */
export type ReviewOutcome = 'approved' | 'rework' | 'needs-human'

/** The answer the board gives a reviewer session that delivered a verdict. */
export interface ReviewVerdictAnswer {
  /** Whether the verdict was accepted at all. */
  ok: boolean
  /** Why the verdict was refused, when it was. */
  message?: string
  /** What the verdict led to. */
  outcome?: ReviewOutcome
  /** The verdict as it was written onto the card. */
  verdict?: { status: ReviewVerdictStatus; reason: string; round: number }
}

/**
 * The verdict of one review round of one card.
 *
 * The record lives on the card's isolation, so the board's own history says
 * what the reviewer decided without anybody having to remember it.
 */
export interface ReviewVerdict {
  /** What the review concluded. */
  status: ReviewVerdictStatus
  /** Why, in the reviewer's own words; empty while the review is still running. */
  reason: string
  /** Which round of the review this verdict belongs to (1 or 2). */
  round: number
  /** When the verdict was written (ms epoch). */
  reviewedAt: number
  /** The session the reviewer ran in, when one was opened. */
  sessionId?: string
}

/**
 * Normalize a stored verdict.
 *
 * A hand-edited ledger must not smuggle anything into the board: only the
 * known states, a real reason, a real round and a real instant survive, and
 * anything else is dropped rather than half-understood.
 *
 * @param value - the stored value.
 * @returns the normalized verdict, or undefined when the value is not a usable
 * verdict.
 */
export function normalizeReviewVerdict(value: unknown): ReviewVerdict | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const status = source.status
  if (typeof status !== 'string' || !(REVIEW_VERDICT_STATUSES as readonly string[]).includes(status)) return undefined
  if (typeof source.reason !== 'string') return undefined
  const round = source.round
  if (typeof round !== 'number' || !Number.isInteger(round) || round < 1 || round > MAX_REVIEW_ROUNDS) return undefined
  const reviewedAt = source.reviewedAt
  if (typeof reviewedAt !== 'number' || !Number.isFinite(reviewedAt)) return undefined
  const sessionId = source.sessionId
  return {
    status: status as ReviewVerdictStatus,
    reason: source.reason,
    round,
    reviewedAt,
    ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
  }
}

/** One recorded run result, as a reviewer reads it. */
export interface ReviewRunResult {
  /** What the run reported it produced. */
  summary: string
  /** The main steps the run took. */
  steps?: readonly string[]
  /** The files the run changed. */
  files?: readonly string[]
  /** The commits the run produced. */
  commits?: readonly string[]
}

/**
 * Everything a reviewer session is told about the work it has to judge.
 *
 * The brief is built by the Host half out of the card's own isolation record
 * and its run results, and it is the ONLY thing the reviewer knows: a separate
 * session that has not seen the work being written.
 */
export interface ReviewBrief {
  /** The card under review. */
  taskId: string
  /** The card's title. */
  title: string
  /** Which round of the review this is. */
  round: number
  /** The branch the work is merged back into. */
  baseBranch?: string
  /** The branch the work lives on. */
  cardBranch?: string
  /** The commit the card's branch started from. */
  baseCommit?: string
  /** The files the work changed. */
  changedFiles?: readonly string[]
  /** The diff of the work against the base branch. */
  diff?: string
  /** Whether the diff was cut short. */
  diffTruncated?: boolean
  /** What the run reported it produced. */
  runResults?: readonly ReviewRunResult[]
}

/**
 * The longest diff a brief carries.
 *
 * A diff is a prompt, and a prompt has to fit: the brief keeps the beginning
 * of a huge diff and says so, so a reviewer never reads a change it believes
 * to be the whole one.
 */
export const MAX_REVIEW_DIFF_CHARS = 40_000

/**
 * The brief a reviewer session reads.
 *
 * The brief states what the reviewer IS (an outside reader of a change it did
 * not write), what it must judge, what it may not do, and — above all — HOW it
 * delivers its verdict: one call of the board's own review tool. A reviewer
 * that only writes its verdict as text has not delivered one, and the board
 * treats that as a rejection, not as an approval.
 *
 * @param brief - what the reviewer is told about the work.
 * @returns the brief text.
 */
export function reviewPromptSection(brief: ReviewBrief): string {
  const lines: string[] = []
  lines.push('You are the reviewer of a task card\'s work. You did not write this code, and you must judge it as an outside reader would.')
  lines.push(`Card: ${brief.title} (task ${brief.taskId}). This is review round ${brief.round} of at most ${MAX_REVIEW_ROUNDS}.`)
  lines.push('')
  if (brief.baseBranch !== undefined && brief.cardBranch !== undefined) {
    lines.push('The work under review:')
    lines.push(`- base branch (where the work will be merged): ${brief.baseBranch}`)
    lines.push(`- card branch (where the work lives): ${brief.cardBranch}`)
    if (brief.baseCommit !== undefined) lines.push(`- the card branch started from commit ${brief.baseCommit}`)
    lines.push('')
  }
  if (brief.changedFiles !== undefined && brief.changedFiles.length > 0) {
    lines.push('Changed files:')
    for (const file of brief.changedFiles) lines.push(`- ${file}`)
    lines.push('')
  }
  if (brief.diff !== undefined && brief.diff.trim() !== '') {
    lines.push(`Diff against the base branch:${brief.diffTruncated === true ? ' (cut short: the diff below is only its beginning)' : ''}`)
    lines.push('```diff')
    lines.push(brief.diff.replace(/\r\n/g, '\n').replace(/\n+$/, ''))
    lines.push('```')
    lines.push('')
  }
  if (brief.runResults !== undefined && brief.runResults.length > 0) {
    lines.push('What the run reported it produced:')
    for (const result of brief.runResults) {
      lines.push(`- ${result.summary}`)
      for (const step of result.steps ?? []) lines.push(`  - step: ${step}`)
      for (const file of result.files ?? []) lines.push(`  - file: ${file}`)
      for (const commit of result.commits ?? []) lines.push(`  - commit: ${commit}`)
    }
    lines.push('')
  }
  lines.push('Judge the work against what the card asked for:')
  lines.push('- it must do what the card asked for, and only that;')
  lines.push('- it must be correct, complete and consistent with the code around it;')
  lines.push('- it must not leave the project broken.')
  lines.push('')
  lines.push(`When you are done, call the tool tasks_flow_review ONCE with taskId "${brief.taskId}", approved (true when the work may be merged into ${brief.baseBranch ?? 'the base branch'}, false when it must not) and reason (what you found, in one or two sentences).`)
  lines.push('The tool call IS the verdict: a review that ends without it is not an approval, and the card will be sent back for rework. Do not write the verdict as text, and do not change any file — you are reading the work, not writing it.')
  return lines.join('\n')
}

/**
 * The instructions a rework carries when a reviewer sent the work back.
 *
 * The rework runs in the very session the work happened in, so the instruction
 * only has to say what has to change: the agent still has everything it wrote.
 *
 * @param reason - what the reviewer found.
 * @returns the rework instructions.
 */
export function reworkInstructionsFor(reason: string): string {
  const finding = reason.trim() === '' ? 'the reviewer did not say what was wrong' : reason.trim()
  return [
    'The review of this card\'s work was rejected, and the work has to be corrected on the same branch, in this same session.',
    `The reviewer said: ${finding}`,
    'Fix what the reviewer pointed at, keep the change on the card\'s own branch, commit it there, and do not merge it yourself: the board merges the branch after the review approves the work.',
  ].join('\n')
}
