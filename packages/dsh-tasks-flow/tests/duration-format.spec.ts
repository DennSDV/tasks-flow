/**
 * How a duration is written for an operator to read at a glance.
 *
 * The core module says which unit each number belongs to; the words that name
 * the units are the browser's business, so the rule is tested on its own.
 */
import { describe, expect, it } from 'vitest'
import { durationParts } from '../src/core/duration-format.ts'

describe('how a duration is written', () => {
  it('operator reads a short turn in seconds', () => {
    // Given a turn of forty-five seconds
    const given = 45_000

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as forty-five seconds
    expect(parts).toEqual([{ value: 45, unit: 'second' }])
  })

  it('operator reads the work of a card in minutes', () => {
    // Given a turn of twelve minutes and thirty seconds
    const given = 12 * 60_000 + 30_000

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as twelve minutes: the seconds add nothing an operator reads
    expect(parts).toEqual([{ value: 12, unit: 'minute' }])
  })

  it('operator reads a long feature in hours and minutes', () => {
    // Given a turn of an hour and twenty-four minutes
    const given = 60 * 60_000 + 24 * 60_000

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as an hour and the minutes left over
    expect(parts).toEqual([
      { value: 1, unit: 'hour' },
      { value: 24, unit: 'minute' },
    ])
  })

  it('operator reads a whole hour without empty minutes', () => {
    // Given a turn of exactly two hours
    const given = 2 * 60 * 60_000

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as two hours and nothing else
    expect(parts).toEqual([{ value: 2, unit: 'hour' }])
  })

  it('operator reads no work at all as zero seconds', () => {
    // Given no time at all
    const given = 0

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as zero seconds rather than as nothing
    expect(parts).toEqual([{ value: 0, unit: 'second' }])
  })

  it('operator reads a broken number as nothing', () => {
    // Given a number that is not a duration
    const given = Number.NaN

    // When the duration is written
    const parts = durationParts(given)

    // Then it reads as nothing at all
    expect(parts).toEqual([])
  })
})
