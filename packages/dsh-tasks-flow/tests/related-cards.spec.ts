/**
 * The informational links between cards: the rules of the relation (it carries
 * context and grants no power) and the ledger transition that writes it.
 */
import { describe, expect, it } from 'vitest'
import { normalizeRelatedTaskIds, relatedCardsOf, isRelated, canLinkRelated } from '../src/core/related.ts'
import { applySetRelated } from '../src/core/use-cases/task-related.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

function card(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

describe('the related-card list on a card', () => {
  it('operator reading a broken related list sees the usable ids only', () => {
    // Given a list a hand-edited document left in a strange shape
    const broken = ['a', 7, null, ' b ', 'a', '']

    // When the list is repaired
    const repaired = normalizeRelatedTaskIds(broken)

    // Then only the usable ids survive, without duplicates
    expect(repaired).toEqual(['a', 'b'])
  })

  it('operator reading a list that repairs to nothing sees the field cleared', () => {
    // Given a list that holds nothing usable
    const broken = [1, '', null]

    // When the list is repaired
    const repaired = normalizeRelatedTaskIds(broken)

    // Then the field is cleared
    expect(repaired).toBeUndefined()
  })

  it('operator reading a card sees the cards it names as related', () => {
    // Given a card that names two other cards
    const subject = card('subject', { relatedTaskIds: ['a', 'b'] })

    // When the relation is read
    // Then the list is there and the relation is readable
    expect(isRelated(subject, 'a')).toBe(true)
    expect(isRelated(subject, 'c')).toBe(false)
  })

  it('operator reading the related cards sees the ones the board holds, in board order', () => {
    // Given a board of three cards and a card that names two of them, one of
    // which is not on the board
    const tasks = [card('subject', { relatedTaskIds: ['b', 'gone', 'a'] }), card('a'), card('b')]

    // When the related cards are read
    const related = relatedCardsOf(tasks, tasks[0]!)

    // Then the linked cards are the two the board holds
    expect(related.map(entry => entry.id)).toEqual(['a', 'b'])
  })

  it('operator reading the rules sees that a card cannot be related to itself', () => {
    // Given one card
    const subject = card('subject')

    // When the relation to itself is asked about
    // Then the relation is refused
    expect(canLinkRelated(subject, subject)).toBe(false)
  })
})

describe('the related-link transition', () => {
  it('operator linking a card records the link on the card that holds it', () => {
    // Given a board of two cards
    const tasks = [card('subject'), card('other')]

    // When the subject is linked to the other card
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the link is stored on the subject
    expect(result.applied).toBe(true)
    expect(result.tasks.find(entry => entry.id === 'subject')?.relatedTaskIds).toEqual(['other'])
  })

  it('operator linking a card leaves the linked card untouched', () => {
    // Given a board of two cards
    const tasks = [card('subject'), card('other', { status: 'running' })]

    // When the subject is linked to the other card
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the linked card keeps its state, its place in the board and its
    // own relations: the link grants no power over it
    const other = result.tasks.find(entry => entry.id === 'other')
    expect(other?.status).toBe('running')
    expect(other?.relatedTaskIds).toBeUndefined()
    expect(result.tasks.map(entry => entry.id)).toEqual(['subject', 'other'])
  })

  it('operator taking a link back sees the link removed', () => {
    // Given a card that already names another one
    const tasks = [card('subject', { relatedTaskIds: ['other'] }), card('other')]

    // When the link is taken back
    const result = applySetRelated(tasks, 'subject', 'other', false, NOW)

    // Then the card names nothing anymore
    expect(result.applied).toBe(true)
    expect(result.tasks.find(entry => entry.id === 'subject')?.relatedTaskIds).toBeUndefined()
  })

  it('operator relating a card to itself is refused', () => {
    // Given one card
    const tasks = [card('subject')]

    // When it is linked to itself
    const result = applySetRelated(tasks, 'subject', 'subject', true, NOW)

    // Then the link is refused and nothing is written
    expect(result.applied).toBe(false)
    expect(result.tasks).toBe(tasks)
  })

  it('operator linking a card that is not on the board is refused', () => {
    // Given a board without the card that holds the link
    const tasks = [card('other')]

    // When the link is written
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the write is refused
    expect(result.applied).toBe(false)
    expect(result.tasks).toBe(tasks)
  })

  it('operator linking a card to a card the board does not hold is refused', () => {
    // Given a board without the card the link points at
    const tasks = [card('subject')]

    // When the link is written
    const result = applySetRelated(tasks, 'subject', 'gone', true, NOW)

    // Then the write is refused
    expect(result.applied).toBe(false)
    expect(result.tasks).toBe(tasks)
  })

  it('operator linking a card twice sees the same list', () => {
    // Given a card that already names another one
    const tasks = [card('subject', { relatedTaskIds: ['other'] }), card('other')]

    // When the same link is written again
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the write succeeds and the list stays the same
    expect(result.applied).toBe(true)
    expect(result.tasks.find(entry => entry.id === 'subject')?.relatedTaskIds).toEqual(['other'])
  })

  it('operator linking to an archived card sees the link stored', () => {
    // Given a live card and an archived twin, the same work recorded twice
    const tasks = [card('subject'), card('other', { archivedAt: NOW })]

    // When the live card is linked to the archived twin
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the link is stored: the archived card lends context and loses nothing
    expect(result.applied).toBe(true)
    expect(result.tasks.find(entry => entry.id === 'subject')?.relatedTaskIds).toEqual(['other'])
    expect(result.tasks.find(entry => entry.id === 'other')?.relatedTaskIds).toBeUndefined()
  })

  it('operator holding a link on an archived card is refused', () => {
    // Given an archived card and a live one
    const tasks = [card('subject', { archivedAt: NOW }), card('other')]

    // When the archived card is asked to hold a link
    const result = applySetRelated(tasks, 'subject', 'other', true, NOW)

    // Then the write is refused: an archived card is read-only
    expect(result.applied).toBe(false)
    expect(result.tasks).toBe(tasks)
  })
})

describe('the related-link action on the wire', () => {
  it('operator sending a link over the wire sees it carried in full', () => {
    // Given an envelope that links two cards
    const envelope = {
      requestId: 'r1',
      action: { kind: 'set-related', taskId: 'subject', relatedTaskId: 'other', linked: true },
    }

    // When the Host parses it
    const parsed = parseActionEnvelope(envelope)

    // Then the action is accepted with its exact values
    expect(parsed?.action).toEqual({ kind: 'set-related', taskId: 'subject', relatedTaskId: 'other', linked: true })
  })

  it('operator taking a link back over the wire sees the direction carried', () => {
    // Given an envelope that takes a link back
    const envelope = {
      requestId: 'r2',
      action: { kind: 'set-related', taskId: 'subject', relatedTaskId: 'other', linked: false },
    }

    // When the Host parses it
    const parsed = parseActionEnvelope(envelope)

    // Then the action is accepted with the direction reversed
    expect(parsed?.action).toEqual({ kind: 'set-related', taskId: 'subject', relatedTaskId: 'other', linked: false })
  })

  it('operator sending a link without a direction is refused', () => {
    // Given an envelope that names the two cards but not what to do
    const envelope = {
      requestId: 'r3',
      action: { kind: 'set-related', taskId: 'subject', relatedTaskId: 'other' },
    }

    // When the Host parses it
    // Then the envelope is rejected outright
    expect(parseActionEnvelope(envelope)).toBeUndefined()
  })

  it('operator sending a link without a target is refused', () => {
    // Given an envelope whose linked card id is blank
    const envelope = {
      requestId: 'r4',
      action: { kind: 'set-related', taskId: 'subject', relatedTaskId: '  ', linked: true },
    }

    // When the Host parses it
    // Then the envelope is rejected outright
    expect(parseActionEnvelope(envelope)).toBeUndefined()
  })
})
