/**
 * How a token count is written for an operator to read at a glance.
 *
 * A feature's spend reaches into the hundreds of millions, so the raw number
 * is unreadable in a fold's header and unreadable still next to a model name.
 * The count is therefore written in a compact unit: thousands as `K`, millions
 * as `M`, billions as `B`.
 *
 * The unit follows the magnitude of the count, and the precision follows the
 * unit: a `K` count is a whole number (a thousand tokens is a step an operator
 * reads exactly), an `M` count carries at most one decimal, a `B` count at
 * most two. The trailing zeros are dropped, so a round number reads as `6M`
 * and never as `6.0M`.
 *
 * The unit is chosen by the count itself, not by the rounded result, so a
 * count that rounds up to a full step keeps the unit of its own range
 * (`999999` reads as `1000K`). No spaces separate the number from its unit,
 * and the decimal separator is a dot.
 *
 * Pure (no cordis, no runtime imports) so the browser and the Host can share
 * one rule and so the writing is unit-testable on its own.
 */

/** A thousand tokens. */
const THOUSAND = 1_000
/** A million tokens. */
const MILLION = 1_000_000
/** A billion tokens. */
const BILLION = 1_000_000_000

/**
 * Write one token count in its compact form.
 *
 * A count below a thousand is a whole number without a unit (`847`); from a
 * thousand it is `K` as a whole number (`134K`); from a million it is `M` with
 * at most one decimal (`6.3M`, `6M`); from a billion it is `B` with at most
 * two decimals (`1.23B`, `2B`). Zero reads as `0`.
 * @param tokens - the number of tokens.
 * @returns the written count.
 */
export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens)) return '0'
  const whole = Math.round(tokens)
  if (whole < THOUSAND) return String(whole)
  if (whole < MILLION) return `${scaled(whole, THOUSAND, 0)}K`
  if (whole < BILLION) return `${scaled(whole, MILLION, 1)}M`
  return `${scaled(whole, BILLION, 2)}B`
}

/**
 * Divide a count by its unit and keep the given number of decimals.
 *
 * The rounding is to the nearest step, and the trailing zeros of the rounded
 * value are dropped, so `6.00` reads as `6`.
 * @param tokens - the number of tokens.
 * @param unit - the size of one unit in tokens.
 * @param decimals - how many decimals the unit carries.
 * @returns the scaled number, without trailing zeros.
 */
function scaled(tokens: number, unit: number, decimals: number): string {
  const factor = 10 ** decimals
  const rounded = Math.round((tokens / unit) * factor) / factor
  return String(rounded)
}
