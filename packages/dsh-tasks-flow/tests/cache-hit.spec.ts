/**
 * How the share of the prompt the cache served is written.
 *
 * The cache count of a spend carries the share right after it in brackets
 * (`34M (95.4%)`): the operator asks how much was cached and how well the
 * cache served the prompt, and one string answers both. The share is counted
 * on the prompt side alone — the input read outside the cache and the cache
 * itself — and a share that would round up to a hundred without being one
 * keeps more decimals instead of claiming a full hit.
 */
import { describe, expect, it } from 'vitest'
import { cacheHitPercent, formatCacheHitPercent } from '../src/core/cache-hit.ts'

describe('the written form of a cache share', () => {
  it('operator reading a mostly cached prompt finds the share with one decimal', () => {
    // Given a spend whose prompt was mostly served from the cache
    const spend = { input: 1_640_000, cache: 34_000_000 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then it reads as the share of the prompt, with one decimal
    expect(written).toBe('95.4%')
  })

  it('operator reading a spend counts the share on the prompt side alone', () => {
    // Given a spend whose output must not weigh the share
    const spend = { input: 1_640_000, cache: 34_000_000 }

    // When the share is counted
    const percent = cacheHitPercent(spend)

    // Then the output is not part of it
    expect(percent).toBeCloseTo(95.398, 3)
  })

  it('operator reading a spend with no cache at all finds a share of zero', () => {
    // Given a spend that never touched the cache
    const spend = { input: 134_000, cache: 0 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then it reads as a zero, without a trailing decimal
    expect(written).toBe('0%')
  })

  it('operator reading a spend that was all cache finds a full hit', () => {
    // Given a spend whose every prompt token came from the cache
    const spend = { input: 0, cache: 60_000 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then it reads as a full hit
    expect(written).toBe('100%')
  })

  it('operator reading a spend with no prompt at all finds no share', () => {
    // Given a spend that read nothing at all
    const spend = { input: 0, cache: 0 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then there is no share to write
    expect(written).toBeNull()
    expect(cacheHitPercent(spend)).toBeNull()
  })

  it('operator reading a share that is not a full hit finds no false full hit', () => {
    // Given a spend whose share rounds up to a hundred without being one
    const spend = { input: 3, cache: 9997 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then it keeps the decimals that tell it apart from a full hit
    expect(written).not.toBe('100%')
    expect(written).toBe('99.97%')
  })

  it('operator reading a share with a whole number finds no empty decimal', () => {
    // Given a spend whose share is a whole number
    const spend = { input: 1, cache: 1 }

    // When the share is written
    const written = formatCacheHitPercent(spend)

    // Then it reads without a decimal and without a trailing zero
    expect(written).toBe('50%')
  })
})
