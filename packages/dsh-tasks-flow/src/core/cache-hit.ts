/**
 * How the share of the prompt that the cache served is written.
 *
 * A token count says how much was spent; the cache's share says how well the
 * work was cached. An operator reads the cache count and wants to know at once
 * whether the cache was actually serving the prompt, so the count carries the
 * share in brackets right after it: `34M (95.4%)`.
 *
 * The share is counted on the prompt side only — the input the model read
 * outside the cache and the cache itself: `cache / (input + cache)`. The output
 * is not part of it, because the output was never a candidate for the cache.
 *
 * The writing keeps the number honest: a share that rounds to a hundred while
 * it is not a hundred keeps more decimals (`99.97%`), so the panel never says
 * "100%" for a hit that was not a full one. A prompt side of zero has no share
 * to write, and the count stands alone.
 *
 * Pure (no cordis, no runtime imports) so the writing is unit-testable on its
 * own and the Host and the browser share one rule.
 */

/**
 * The two numbers a cache share is counted from.
 */
export interface CacheHitInput {
  /** Tokens read as input by the model, outside the cache. */
  input: number
  /** Tokens read from and written to the cache. */
  cache: number
}

/**
 * The share of the prompt the cache served, in percent.
 *
 * A prompt side of zero has no share: nothing was read, so nothing could be
 * served from the cache.
 * @param input - the input and the cache of one spend.
 * @returns the share in percent (from 0 to 100), or null when there was no
 * prompt input at all.
 */
export function cacheHitPercent(input: CacheHitInput): number | null {
  const denominator = input.input + input.cache
  if (!Number.isFinite(denominator) || denominator <= 0) return null
  const percent = (input.cache / denominator) * 100
  if (!Number.isFinite(percent)) return null
  return percent
}

/**
 * Write the share of the prompt the cache served.
 *
 * The share carries one decimal (`95.4%`), and the trailing zeros are dropped
 * (`100%`, `0%`). A share that would round up to a hundred without being one
 * keeps more decimals instead of claiming a full hit.
 * @param input - the input and the cache of one spend.
 * @returns the written share, or null when there was no prompt input at all.
 */
export function formatCacheHitPercent(input: CacheHitInput): string | null {
  const percent = cacheHitPercent(input)
  if (percent === null) return null
  if (percent >= 100) return '100%'
  for (let decimals = 1; decimals <= 6; decimals += 1) {
    const factor = 10 ** decimals
    const rounded = Math.round(percent * factor) / factor
    if (rounded < 100) return `${rounded}%`
  }
  return `${percent.toFixed(6)}%`
}
