/**
 * The level of a card's review: how deep the review of a finished run goes.
 *
 * The flag `needReview` says whether a Review stage exists at all; the level
 * says what that stage is:
 *
 * - `manual` — a person takes the stage; the board opens no reviewer.
 * - `light` — the board judges the run's report against the card (the
 *   default level of a new card).
 * - `standard` — the board reads the change and the code around it, with
 *   limits.
 * - `full` — no limits: the review a card in the old automatic mode always
 *   got.
 *
 * The level replaced the old pair of gate modes (`needReviewMode: auto` /
 * `manual`), and the migration of the old cards is part of this module: an
 * automatic card becomes `full`, so no card already on the board changes
 * behaviour silently, and a manual card stays manual. A card that states
 * nothing keeps stating nothing; an unset level reads as {@link DEFAULT_REVIEW_LEVEL}.
 *
 * The old field stays available at the edges for one release cycle: an
 * update patch that carries only `needReviewMode` is translated into the
 * level, and a card snapshot still carries `needReviewMode` derived from
 * its level, so a browser tab or an extension that has not reloaded keeps
 * working.
 *
 * Pure: no cordis, no filesystem, no git.
 */
/**
 * Who took a gate stage before the review level existed: `auto` (the board)
 * or `manual` (the operator). Kept here, beside the level, because the old
 * mode is what the migration and the wire edge translate from and to.
 */
export type GateMode = 'auto' | 'manual'

/** The level of a card's review stage. */
export type ReviewLevel = 'manual' | 'light' | 'standard' | 'full'

/** Every level this build knows. */
export const REVIEW_LEVELS: readonly ReviewLevel[] = ['manual', 'light', 'standard', 'full']

/** The level a new card starts from, and the level an unset one reads as. */
export const DEFAULT_REVIEW_LEVEL: ReviewLevel = 'light'

/**
 * Whether a value names a level this build knows.
 * @param value - the value to test.
 * @returns whether the value is a known level.
 */
export function isReviewLevel(value: unknown): value is ReviewLevel {
  return typeof value === 'string' && (REVIEW_LEVELS as readonly string[]).includes(value)
}

/**
 * Read a level out of a stored value.
 * @param value - the stored value.
 * @returns the level, or undefined when the value names none.
 */
export function normalizeReviewLevel(value: unknown): ReviewLevel | undefined {
  return isReviewLevel(value) ? value : undefined
}

/**
 * The level a mode of the old review gate means.
 *
 * The translation is the migration rule: `auto` becomes `full` — exactly the
 * review the card already got, so nothing changes silently — and `manual`
 * stays manual.
 *
 * @param mode - the old gate mode.
 * @returns the level the mode names.
 */
export function reviewLevelFromGateMode(mode: GateMode): ReviewLevel {
  return mode === 'auto' ? 'full' : 'manual'
}

/**
 * The old gate mode a level reads as at the compatibility edge.
 *
 * Only `manual` is manual; every automatic level — `light`, `standard` and
 * `full` — reads as `auto`, the board taking the stage.
 *
 * @param level - the level of the card.
 * @returns the old gate mode the level derives.
 */
export function gateModeFromReviewLevel(level: ReviewLevel): GateMode {
  return level === 'manual' ? 'manual' : 'auto'
}

/**
 * The level a card carries, migrated from the fields it was written with.
 *
 * A card that already names a level keeps it: the migration only speaks for
 * the cards that were written before the level existed, and for those the
 * old mode says what it always said. A card that names neither keeps saying
 * nothing.
 *
 * @param row - the stored card fields.
 * @returns the level of the card, or undefined when the card states none.
 */
export function migrateReviewLevel(row: { reviewLevel?: unknown; needReviewMode?: unknown }): ReviewLevel | undefined {
  const level = normalizeReviewLevel(row.reviewLevel)
  if (level !== undefined) return level
  return row.needReviewMode === 'auto' || row.needReviewMode === 'manual'
    ? reviewLevelFromGateMode(row.needReviewMode)
    : undefined
}

/**
 * The level a card's review runs under, read when the review starts.
 *
 * The level is read fresh on every review start — the first review, a
 * re-review after a return, a new round after a rejection — never cached on
 * the card, so a level the operator changes while the card waits in Review
 * applies from the next review on.
 *
 * @param task - the card whose level is read.
 * @returns the level the review runs under.
 */
export function reviewLevelOf(task: {
  reviewLevel?: unknown
  needReviewMode?: unknown
  /**
   * The gate override of the card's current run, when it carries one.
   *
   * A continuation of an open question may be asked to go through the full
   * workflow without the card itself being rewritten, so the override is read
   * here, in the one place every surface asks "who takes this stage".
   */
  runGates?: { reviewLevel?: unknown }
}): ReviewLevel {
  const override = normalizeReviewLevel(task.runGates?.reviewLevel)
  return override ?? migrateReviewLevel(task) ?? DEFAULT_REVIEW_LEVEL
}

/**
 * Whether the board takes the review stage of a card at this level.
 *
 * Only the manual level is a person's; every other level is the board's own.
 *
 * @param level - the level of the card's review.
 * @returns whether the board takes the stage.
 */
export function reviewIsAutomatic(level: ReviewLevel): boolean {
  return level !== 'manual'
}
