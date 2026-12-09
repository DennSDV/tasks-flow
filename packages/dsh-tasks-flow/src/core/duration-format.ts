/**
 * How a duration is written for an operator to read at a glance.
 *
 * A feature's models work for minutes and hours, and the raw millisecond count
 * says nothing an operator can read. The duration is therefore written in the
 * unit a person reads: seconds for a short turn, minutes for a card's work,
 * hours and minutes for a long feature.
 *
 * The parts are separate from the words that name them: the unit names differ
 * per language, so the core module says WHICH unit each number belongs to and
 * the browser writes the unit in the operator's language.
 *
 * Pure (no cordis, no runtime imports) so the writing is unit-testable on its
 * own and the Host and the browser share one rule.
 */

/**
 * The unit a number of a duration is counted in.
 */
export type DurationUnit = 'hour' | 'minute' | 'second'

/**
 * One number of a duration, with the unit it is counted in.
 */
export interface DurationPart {
  /** The number of units. */
  value: number
  /** The unit the number is counted in. */
  unit: DurationUnit
}

/**
 * Split a duration into the parts an operator reads.
 *
 * Below a minute the duration is seconds; below an hour it is minutes; above
 * an hour it is hours and the minutes left over. The smaller part is dropped
 * once a larger one is there: "1 ч 24 мин" says what the operator needs, and
 * "1 ч 24 мин 7 с" only adds noise.
 * @param milliseconds - the duration in milliseconds.
 * @returns the parts of the duration, biggest unit first.
 */
export function durationParts(milliseconds: number): DurationPart[] {
  if (!Number.isFinite(milliseconds)) return []
  if (milliseconds <= 0) return [{ value: 0, unit: 'second' }]
  const totalSeconds = Math.round(milliseconds / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return minutes > 0
      ? [{ value: hours, unit: 'hour' }, { value: minutes, unit: 'minute' }]
      : [{ value: hours, unit: 'hour' }]
  }
  if (minutes > 0) return [{ value: minutes, unit: 'minute' }]
  return [{ value: seconds, unit: 'second' }]
}
