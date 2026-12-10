/**
 * The mark of a result nobody read yet: which settled cards are new to the
 * operator, when the mark goes away, and where the state of that lives.
 */
import { describe, expect, it } from 'vitest'
import {
  EMPTY_SEEN_CARDS,
  firstLookBaseline,
  isUnreadCard,
  markCardSeen,
  newestSettlement,
  readSeenCards,
  SEEN_CARDS_KEY,
  writeSeenCards,
  type SeenCards,
} from '../src/client/board/seen-cards.ts'
import type { ExecutionRecord, TaskRecord } from '../src/core/tasks.ts'

/** A browser-storage stand-in that keeps the written value in memory. */
function fakeStorage(initial?: string): { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void } {
  let value = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next },
  }
}

/** A settled card with the given runs and last change. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Card',
    description: '',
    prompt: '',
    status: 'done',
    createdAt: 1_000,
    updatedAt: 1_000,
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

describe('the stored marks of the settled column', () => {
  it('operator meets no marks on a browser that never looked', () => {
    // Given a browser that stored nothing
    // When the board reads the marks
    const stored = readSeenCards(fakeStorage())

    // Then there is nothing to read
    expect(stored).toEqual(EMPTY_SEEN_CARDS)
  })

  it('operator loses only the marks when the stored value cannot be read', () => {
    // Given a browser whose stored value is broken
    // When the board reads the marks
    const broken = readSeenCards(fakeStorage('not json'))
    const notAnObject = readSeenCards(fakeStorage('[1,2]'))
    const notARecord = readSeenCards(fakeStorage('{"seen":"nope"}'))

    // Then every reading falls back to no marks
    expect(broken).toEqual({ seen: {} })
    expect(notAnObject).toEqual({ seen: {} })
    expect(notARecord).toEqual({ seen: {} })
  })

  it('operator finds the same marks again after a reload', () => {
    // Given marks of two cards
    const storage = fakeStorage()
    writeSeenCards(storage, { baseline: 500, seen: { t1: 900 } })

    // When the browser is read again
    const stored = readSeenCards(storage)

    // Then it holds exactly those marks
    expect(storage.getItem(SEEN_CARDS_KEY)).toBe('{"baseline":500,"seen":{"t1":900}}')
    expect(stored).toEqual({ baseline: 500, seen: { t1: 900 } })
  })

  it('operator loses only the marks when the browser refuses to store them', () => {
    // Given a browser that refuses to store anything
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded') },
    }

    // When the board tries to write the marks
    // Then nothing breaks: the board keeps working with the marks in memory
    expect(() => { writeSeenCards(storage, { baseline: 1, seen: { t1: 2 } }) }).not.toThrow()
  })
})

describe('the first look at the board', () => {
  it('operator waits for a board that holds cards', () => {
    // Given a board without a single card
    // When the board looks at the settled column for the first time
    const baseline = firstLookBaseline([])

    // Then there is no first look yet, and no baseline is written
    expect(baseline).toBeUndefined()
  })

  it('operator meets the newest settlement of the first look', () => {
    // Given a board with two settled cards
    const tasks = [
      card({ id: 't1', executions: [run(10, 100)] }),
      card({ id: 't2', executions: [run(10, 900)] }),
    ]

    // When the board looks at the settled column for the first time
    const baseline = firstLookBaseline(tasks)

    // Then it is the newest settlement of that moment
    expect(baseline).toBe(900)
    expect(newestSettlement(tasks)).toBe(900)
  })

  it('operator meets no settlement on a board with nothing settled', () => {
    // Given a board whose cards are all at work
    const tasks = [card({ id: 't1', status: 'running', executions: [run(10, undefined)] })]

    // When the board looks at the settled column for the first time
    const baseline = firstLookBaseline(tasks)

    // Then the baseline is zero: everything that settles later is new
    expect(baseline).toBe(0)
  })
})

describe('the card nobody read yet', () => {
  it('operator meets no mark on a card that is not settled', () => {
    // Given a card that is still at work
    const state: SeenCards = { baseline: 0, seen: {} }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ status: 'running', executions: [run(10, 900)] }), state)

    // Then the card wears no mark
    expect(unread).toBe(false)
  })

  it('operator meets no mark before the board looked at all', () => {
    // Given a browser that never looked at the board
    const state: SeenCards = { seen: {} }

    // When the board asks whether a settled card is new
    const unread = isUnreadCard(card({ executions: [run(10, 900)] }), state)

    // Then the card wears no mark: the history was never shown
    expect(unread).toBe(false)
  })

  it('operator meets a mark on a card that settled after the first look', () => {
    // Given a card that settled after the baseline
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ executions: [run(600, 900)] }), state)

    // Then the card wears the mark
    expect(unread).toBe(true)
  })

  it('operator meets no mark on a card that settled before the first look', () => {
    // Given a card that settled before the baseline
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ executions: [run(10, 100)] }), state)

    // Then the card wears no mark: it is history
    expect(unread).toBe(false)
  })

  it('operator meets no mark on a card that was already opened', () => {
    // Given a card that was opened after it settled
    const state: SeenCards = { baseline: 500, seen: { t1: 900 } }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ executions: [run(600, 900)] }), state)

    // Then the card wears no mark
    expect(unread).toBe(false)
  })

  it('operator meets the mark again on a card that settled once more', () => {
    // Given a card that was opened and settled again afterwards
    const state: SeenCards = { baseline: 500, seen: { t1: 900 } }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ executions: [run(600, 900), run(1_000, 1_200)] }), state)

    // Then the card wears the mark again: there is a new result to read
    expect(unread).toBe(true)
  })

  it('operator meets a mark on a card moved to the settled column by hand', () => {
    // Given a card that was moved by hand after the first look
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ updatedAt: 900 }), state)

    // Then the card wears the mark
    expect(unread).toBe(true)
  })

  it('operator meets no mark on an archived card', () => {
    // Given a settled card that was archived after the first look
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the board asks whether the card is new
    const unread = isUnreadCard(card({ archivedAt: 950, executions: [run(600, 900)] }), state)

    // Then the card wears no mark: the archive is not the settled column
    expect(unread).toBe(false)
  })
})

describe('the operator who opens a card', () => {
  it('operator records the settlement of the card they opened', () => {
    // Given a card that settled at 900
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the operator opens the card
    const next = markCardSeen(state, card({ executions: [run(600, 900)] }))

    // Then the board knows the card was read
    expect(next.seen.t1).toBe(900)
  })

  it('operator changes nothing when the card was already read', () => {
    // Given a card that was already read at its settlement
    const state: SeenCards = { baseline: 500, seen: { t1: 900 } }

    // When the operator opens the card again
    const next = markCardSeen(state, card({ executions: [run(600, 900)] }))

    // Then the state stays the very same one
    expect(next).toBe(state)
  })

  it('operator records nothing on a card that is not settled', () => {
    // Given a card that is still at work
    const state: SeenCards = { baseline: 500, seen: {} }

    // When the operator opens the card
    const next = markCardSeen(state, card({ status: 'running', executions: [run(600, undefined)] }))

    // Then nothing is recorded: there is no result to read yet
    expect(next).toBe(state)
  })

  it('operator records the newer settlement of a card that ran again', () => {
    // Given a card that was read once and settled again
    const state: SeenCards = { baseline: 500, seen: { t1: 900 } }

    // When the operator opens the card again
    const next = markCardSeen(state, card({ executions: [run(600, 900), run(1_000, 1_200)] }))

    // Then the board knows the newer result was read too
    expect(next.seen.t1).toBe(1_200)
  })
})
