/**
 * The text-length limits the board applies when it stores what a run produced.
 *
 * Two kinds of text are stored: the run result a card keeps (its summary, the
 * steps, the files, the commits and the prompt snapshot) and the closing
 * summary an execution record carries. Both used to be bounded by constants
 * baked into the code, so an operator could not widen a limit that was too
 * tight for their runs nor switch the storage of a text off entirely.
 *
 * The limits therefore live in the board's own configuration document, and
 * this module owns their MEANING — the one place both halves of the board read
 * it from:
 *
 * - a negative limit (-1) means NO length limit: the text is stored whole;
 * - a limit of 0 means the text is NOT STORED at all: the run result keeps no
 *   such text, and an execution keeps no closing summary;
 * - a positive limit is the number of characters the text is cut to.
 *
 * The defaults below are what a board nobody configured uses, so a deployment
 * that configures nothing behaves exactly as it did before these settings
 * existed.
 *
 * Pure (no cordis, no runtime imports), so the storage rules stay testable
 * without a Host and both halves of the board can read the same meaning.
 *
 * @module dsh-tasks-flow/core/text-limits
 */

/** The limit value that means "no length limit at all". */
export const UNLIMITED_TEXT_LENGTH = -1

/** The limit value that means "this text is not stored at all". */
export const DROPPED_TEXT_LENGTH = 0

/**
 * The smallest limit a configuration document may state: the "no limit"
 * reading itself. Anything below it cannot be a length and is refused.
 */
export const TEXT_LENGTH_MIN = UNLIMITED_TEXT_LENGTH

/** Default longest summary of one run result (characters). */
export const DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH = 4000
/** Default longest step of one run result (characters). */
export const DEFAULT_RUN_RESULT_STEP_MAX_LENGTH = 1000
/** Default longest file path of one run result (characters). */
export const DEFAULT_RUN_RESULT_FILE_MAX_LENGTH = 500
/**
 * Default longest comment of one result file (characters).
 *
 * The comment is the model's own note about one file of the run ("the fixture
 * of the new parser"), so it is a text like every other text of the board and
 * obeys the same reading: a negative limit keeps it whole, a limit of zero
 * says the comment is not stored at all, and a positive limit cuts it.
 */
export const DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH = 500
/** Default longest commit reference of one run result (characters). */
export const DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH = 200
/** Default longest short outcome of one run result (characters). */
export const DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH = 400
/** Default longest question one run result raised (characters). */
export const DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH = 500
/** Default longest prompt snapshot of one run result (characters; 64 KiB). */
export const DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH = 64 * 1024
/**
 * Default longest prompt snapshot the Host writes into a run result
 * (characters; 8 KiB).
 *
 * The snapshot in the record answers "what was this run asked to do", so it
 * needs the head of the assembled prompt, not all of it: the run's own
 * `promptSnapshot` keeps the full text. The limit is separate from the
 * record's prompt limit so an operator can widen either side on its own.
 */
export const DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH = 8 * 1024
/** Default longest closing summary of one execution (characters). */
export const DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH = 4000

/**
 * The board's text-length limits, as the operator configured them.
 *
 * Every value is a number of characters, with the two special readings above:
 * a negative value means no limit, zero means the text is not stored.
 */
export interface TasksFlowTextLimits {
  /** Longest summary of one run result. */
  runResultSummaryMaxLength: number
  /** Longest step of one run result. */
  runResultStepMaxLength: number
  /** Longest file path of one run result. */
  runResultFileMaxLength: number
  /** Longest comment of one result file. */
  runResultFileCommentMaxLength: number
  /** Longest commit reference of one run result. */
  runResultCommitMaxLength: number
  /** Longest short outcome of one run result. */
  runResultResultMaxLength: number
  /** Longest question one run result raised. */
  runResultQuestionMaxLength: number
  /** Longest prompt snapshot of one run result. */
  runResultPromptMaxLength: number
  /** Longest prompt snapshot the Host writes into a run result. */
  runResultPromptSnapshotMaxLength: number
  /** Longest closing summary of one execution. */
  executionSummaryMaxLength: number
}

/** The limits a board nobody configured uses: the defaults above. */
export const DEFAULT_TEXT_LIMITS: TasksFlowTextLimits = {
  runResultSummaryMaxLength: DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH,
  runResultStepMaxLength: DEFAULT_RUN_RESULT_STEP_MAX_LENGTH,
  runResultFileMaxLength: DEFAULT_RUN_RESULT_FILE_MAX_LENGTH,
  runResultFileCommentMaxLength: DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH,
  runResultCommitMaxLength: DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH,
  runResultResultMaxLength: DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH,
  runResultQuestionMaxLength: DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH,
  runResultPromptMaxLength: DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH,
  runResultPromptSnapshotMaxLength: DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH,
  executionSummaryMaxLength: DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH,
}

/**
 * Whether a limit reads as "no length limit".
 * @param limit - the configured limit.
 * @returns true when the text is stored whole.
 */
export function isUnlimitedTextLength(limit: number): boolean {
  return limit < 0
}

/**
 * Whether a limit reads as "this text is not stored at all".
 * @param limit - the configured limit.
 * @returns true when the text is dropped instead of bounded.
 */
export function isDroppedTextLength(limit: number): boolean {
  return limit === 0
}

/**
 * One configured value as a usable limit.
 *
 * A whole number of characters is used as it stands; a fractional number is
 * truncated, and anything that cannot be a length at all (a missing value, a
 * NaN, an infinity, a value below the "no limit" reading) falls back to the
 * default, so a hand-edited configuration document cannot make the board store
 * nonsense.
 * @param value - the configured value.
 * @param fallback - the limit to use when the value is not usable.
 * @returns the usable limit.
 */
export function normalizeTextLength(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  const whole = Math.trunc(value)
  if (whole < UNLIMITED_TEXT_LENGTH) return fallback
  return whole
}

/**
 * The limits as the configuration document states them, with every value
 * normalized to a usable limit.
 * @param raw - the configured values; a missing value keeps its default.
 * @returns the limits the board stores by.
 */
export function resolveTextLimits(raw: Partial<TasksFlowTextLimits> | undefined): TasksFlowTextLimits {
  return {
    runResultSummaryMaxLength: normalizeTextLength(raw?.runResultSummaryMaxLength, DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH),
    runResultStepMaxLength: normalizeTextLength(raw?.runResultStepMaxLength, DEFAULT_RUN_RESULT_STEP_MAX_LENGTH),
    runResultFileMaxLength: normalizeTextLength(raw?.runResultFileMaxLength, DEFAULT_RUN_RESULT_FILE_MAX_LENGTH),
    runResultFileCommentMaxLength: normalizeTextLength(raw?.runResultFileCommentMaxLength, DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH),
    runResultCommitMaxLength: normalizeTextLength(raw?.runResultCommitMaxLength, DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH),
    runResultResultMaxLength: normalizeTextLength(raw?.runResultResultMaxLength, DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH),
    runResultQuestionMaxLength: normalizeTextLength(raw?.runResultQuestionMaxLength, DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH),
    runResultPromptMaxLength: normalizeTextLength(raw?.runResultPromptMaxLength, DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH),
    runResultPromptSnapshotMaxLength: normalizeTextLength(raw?.runResultPromptSnapshotMaxLength, DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH),
    executionSummaryMaxLength: normalizeTextLength(raw?.executionSummaryMaxLength, DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH),
  }
}

/**
 * Bound one text by a configured length.
 *
 * The three readings of a limit are the module's contract: a negative limit
 * keeps the text whole, a limit of zero says the text is not stored at all
 * (undefined comes back), and a positive limit cuts the text to that many
 * characters.
 * @param text - the text to bound.
 * @param limit - the configured limit.
 * @returns the bounded text, or undefined when the text is not stored at all.
 */
export function boundTextLength(text: string, limit: number): string | undefined {
  if (isUnlimitedTextLength(limit)) return text
  if (isDroppedTextLength(limit)) return undefined
  return text.slice(0, limit)
}

/**
 * The text a limit keeps WHOLE, without cutting it.
 *
 * A text that is cut at a line boundary or keeps its tail has its own shape,
 * but the two readings a limit starts with are the same for every text: a
 * negative limit keeps the text whole, and a limit of zero says the text is
 * not stored at all. This answers those two and leaves the cutting to the
 * caller, so no caller re-derives them.
 * @param text - the text to keep.
 * @param limit - the configured limit.
 * @returns the whole text, or undefined when the text is not stored at all.
 */
export function keepWholeText(text: string, limit: number): string | undefined {
  if (isDroppedTextLength(limit)) return undefined
  return text
}

/**
 * The head of a text and the rest of it, as one limit cuts them.
 *
 * A caller that keeps the head in one place and carries the rest somewhere else
 * needs the cut itself, not the whole list: the head is what the limit keeps and
 * the rest is what must not be lost.
 * @param text - the text as it was written.
 * @param limit - the number of characters one piece may hold.
 * @returns the kept head and the remainder (an empty remainder is nothing left).
 */
export function cutTextPiece(text: string, limit: number): { text: string; rest: string } {
  if (text.length <= limit) return { text, rest: '' }
  const window = text.slice(0, limit)
  const half = Math.floor(limit / 2)
  // A cut in the middle of a line is the last resort: a line break in the
  // second half of the window keeps the piece a whole number of lines.
  const breakAt = window.lastIndexOf('\n')
  if (breakAt > 0 && breakAt >= half) {
    return { text: text.slice(0, breakAt).trimEnd(), rest: text.slice(breakAt).trimStart() }
  }
  // Failing that, a word boundary: a reader who gets the pieces back one under
  // the other must not be shown half a word, and a space turned into a line
  // break is the same text read differently, not a text cut apart.
  const wordAt = window.lastIndexOf(' ')
  const cut = wordAt > 0 && wordAt >= half ? wordAt : limit
  return { text: text.slice(0, cut).trimEnd(), rest: text.slice(cut).trimStart() }
}

/**
 * The whole text cut into pieces a limit keeps.
 *
 * A text longer than a limit is a piece of a longer text the reader cannot see,
 * and the board would rather carry the rest somewhere else than drop it. This
 * is where a caller asks HOW MUCH the limit keeps and where the next piece
 * starts: a negative limit and a text that fits come back as one piece, a limit
 * of zero says the text is not stored at all (no piece), and a positive limit
 * cuts at a line boundary when one is in reach so a piece stays readable.
 * @param text - the text as it was written.
 * @param limit - the configured limit.
 * @returns the pieces, in order, never empty ones.
 */
export function splitTextByLimit(text: string, limit: number): string[] {
  if (isDroppedTextLength(limit)) return []
  if (isUnlimitedTextLength(limit) || text.length <= limit) return [text]
  const pieces: string[] = []
  let rest = text
  while (rest !== '') {
    const piece = cutTextPiece(rest, limit)
    if (piece.text !== '') pieces.push(piece.text)
    rest = piece.rest
  }
  return pieces
}

/**
 * Whether a configured limit CUT this text.
 *
 * The cut is the board's own: a text longer than the limit is stored cut, and
 * the reader of the card sees a piece of a longer text without knowing it. This
 * answers that question for the texts the board stores, so the board can ask
 * the work to say it again within the limit.
 *
 * The two special readings cut nothing: a negative limit keeps the text whole,
 * and a limit of zero says the text is not stored at all.
 *
 * @param text - the text as it was written.
 * @param limit - the configured limit.
 * @returns whether the limit cut the text.
 */
export function isCutText(text: string, limit: number): boolean {
  if (isUnlimitedTextLength(limit) || isDroppedTextLength(limit)) return false
  return text.trim().length > limit
}
