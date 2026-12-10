/**
 * The instant a card settled: the fact the settled column orders by and the
 * fact the mark of an unread result is measured against.
 */
import { describe, expect, it } from 'vitest'
import { latestSettledRunAt, settledAt } from '../src/client/board/settled-cards.ts'
import type { ExecutionRecord, TaskRecord } from '../src/core/tasks.ts'

/** A card with the given runs and last change. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Card',
    description: '',
    prompt: '',
    status: 'done',
    createdAt: 1_000,
    updatedAt: 2_000,
    executions: [],
    ...overrides,
  }
}

/** A run that started at `startedAt` and settled at `endedAt`. */
function run(startedAt: number, endedAt: number | undefined): ExecutionRecord {
  return {
    id: `e${startedAt}`,
    sessionId: 's1',
    startedAt,
    endedAt,
    result: undefined,
    error: undefined,
  }
}

describe('the run a card settled in', () => {
  it('operator meets no settled run on a card that never ran', () => {
    // Given a card without a single run
    // When the board asks which run settled it
    const at = latestSettledRunAt(card())

    // Then there is no such run
    expect(at).toBeUndefined()
  })

  it('operator meets the newest settled run of a card', () => {
    // Given a card with an old settled run and a newer settled run
    const task = card({ executions: [run(10, 100), run(200, 300)] })

    // When the board asks which run settled it
    const at = latestSettledRunAt(task)

    // Then it is the newest one that finished
    expect(at).toBe(300)
  })

  it('operator does not lose the settled run to an open one', () => {
    // Given a card whose last run is still open
    const task = card({ executions: [run(10, 100), run(200, undefined)] })

    // When the board asks which run settled it
    const at = latestSettledRunAt(task)

    // Then the run that finished before it still counts
    expect(at).toBe(100)
  })
})

describe('the instant a card settled', () => {
  it('operator meets the settlement of the finished run', () => {
    // Given a card whose run finished at 300
    const task = card({ executions: [run(10, 300)] })

    // When the board asks when the card settled
    const at = settledAt(task)

    // Then it is the moment the run finished
    expect(at).toBe(300)
  })

  it('operator meets the last change of a card moved by hand', () => {
    // Given a card that was moved to the settled column without a run
    const task = card({ updatedAt: 4_242 })

    // When the board asks when the card settled
    const at = settledAt(task)

    // Then it is the moment the card last changed
    expect(at).toBe(4_242)
  })
})
