/**
 * How a token count is written for an operator to read at a glance.
 *
 * A feature's spend reaches into the hundreds of millions, so the raw number
 * is unreadable: the count is written in a compact unit (`K`, `M`, `B`), the
 * unit follows the magnitude of the count and the precision follows the unit.
 * The trailing zeros are dropped, so a round number reads as `6M`.
 */
import { describe, expect, it } from 'vitest'
import { formatTokenCount } from '../src/core/token-format.ts'

describe('the written form of a token count', () => {
  it('operator reading a count below a thousand finds a whole number without a unit', () => {
    // Given a count that fits in three digits
    const tokens = 847

    // When the count is written
    const written = formatTokenCount(tokens)

    // Then it reads as the whole number, with no unit
    expect(written).toBe('847')
  })

  it('operator reading a count of nothing finds a plain zero', () => {
    // Given a count of no tokens at all
    const tokens = 0

    // When the count is written
    const written = formatTokenCount(tokens)

    // Then it reads as a zero, with no unit
    expect(written).toBe('0')
  })

  it('operator reading a count of thousands finds a whole number of thousands', () => {
    // Given counts that sit on the thousand and around it
    const below = 999
    const at = 1000
    const above = 134400

    // When each of them is written
    const writtenBelow = formatTokenCount(below)
    const writtenAt = formatTokenCount(at)
    const writtenAbove = formatTokenCount(above)

    // Then they read as a whole number of thousands
    expect(writtenBelow).toBe('999')
    expect(writtenAt).toBe('1K')
    expect(writtenAbove).toBe('134K')
  })

  it('operator reading a count of thousands finds it rounded to the nearest whole thousand', () => {
    // Given two counts that straddle a half thousand
    const below = 134400
    const above = 134500

    // When each of them is written
    const writtenBelow = formatTokenCount(below)
    const writtenAbove = formatTokenCount(above)

    // Then each reads as the nearest whole thousand
    expect(writtenBelow).toBe('134K')
    expect(writtenAbove).toBe('135K')
  })

  it('operator reading a count of millions finds at most one decimal', () => {
    // Given counts of millions, one with a decimal and one without
    const withDecimal = 6300000
    const without = 6000000
    const half = 134500000

    // When each of them is written
    const writtenWith = formatTokenCount(withDecimal)
    const writtenWithout = formatTokenCount(without)
    const writtenHalf = formatTokenCount(half)

    // Then they read as millions, with the trailing zeros dropped
    expect(writtenWith).toBe('6.3M')
    expect(writtenWithout).toBe('6M')
    expect(writtenHalf).toBe('134.5M')
  })

  it('operator reading a count of billions finds at most two decimals', () => {
    // Given counts of billions, one with decimals and one without
    const withDecimals = 1230000000
    const without = 2000000000

    // When each of them is written
    const writtenWith = formatTokenCount(withDecimals)
    const writtenWithout = formatTokenCount(without)

    // Then they read as billions, with the trailing zeros dropped
    expect(writtenWith).toBe('1.23B')
    expect(writtenWithout).toBe('2B')
  })

  it('operator reading a count on the edge of a unit finds the unit of that edge', () => {
    // Given counts that sit on the edge of each unit
    const lastThousand = 999999
    const firstMillion = 1000000
    const lastMillion = 999999999
    const firstBillion = 1000000000

    // When each of them is written
    const writtenThousand = formatTokenCount(lastThousand)
    const writtenMillion = formatTokenCount(firstMillion)
    const writtenLastMillion = formatTokenCount(lastMillion)
    const writtenBillion = formatTokenCount(firstBillion)

    // Then the unit of the count's own range is kept, and the count is rounded inside it
    expect(writtenThousand).toBe('1000K')
    expect(writtenMillion).toBe('1M')
    expect(writtenLastMillion).toBe('1000M')
    expect(writtenBillion).toBe('1B')
  })

  it('operator reading a round count of millions finds no empty decimal', () => {
    // Given a count whose tenths are zero
    const tokens = 1000000

    // When the count is written
    const written = formatTokenCount(tokens)

    // Then it reads without a decimal and without a trailing zero
    expect(written).toBe('1M')
    expect(written).not.toContain('.')
  })
})
