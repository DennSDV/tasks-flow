/**
 * How long a model worked, measured from the session's own event stream.
 *
 * The board counts the time the models of a feature spent answering, not the
 * time the board's own sessions were open: the operator asks "how long did the
 * models work on this?" and the answer is the sum of the model's own turns.
 *
 * One model call is measured from the moment the model was asked to the moment
 * its answer arrived: the session log writes the clock on every event, so the
 * time of the event before the call is the moment the model was asked, and the
 * time of the call itself is the moment the answer arrived. The difference is
 * the model's own turn.
 *
 * The gap is not the model's turn when it is absurdly long: a session that was
 * closed and opened again days later carries a gap that no model spent working.
 * Such a gap is not counted at all, and the same bound keeps a clock that moved
 * backwards from counting as time.
 *
 * Pure (no cordis, no runtime imports) so the live fold and the history reader
 * share one rule and so the rule is unit-testable on its own.
 */

/**
 * The longest gap that still counts as a model's turn.
 *
 * Two hours is far above any single model call and far below the gap a closed
 * session leaves behind, so a gap beyond it is an idle session rather than
 * work.
 */
export const MAX_MODEL_CALL_MS = 2 * 60 * 60 * 1000

/**
 * How long one model call took.
 *
 * @param previousTime - the clock of the event before the call, in ms epoch.
 * @param time - the clock of the call's own event, in ms epoch.
 * @returns the milliseconds the model worked, or zero when the gap cannot be
 * read as a model's turn.
 */
export function modelCallMs(previousTime: number | undefined, time: number | undefined): number {
  if (previousTime === undefined || time === undefined) return 0
  if (!Number.isFinite(previousTime) || !Number.isFinite(time)) return 0
  const span = time - previousTime
  if (span <= 0) return 0
  if (span > MAX_MODEL_CALL_MS) return 0
  return span
}
