/**
 * What a whole-card write does with the open questions of a card.
 *
 * Several paths write a WHOLE card - the Host settling a card into a column, an
 * extension writing its metadata, a browser backup being imported - and each of
 * them holds a snapshot that may predate a question, a closure of it, or what a
 * person wrote about it. The merge is the one place that decides the outcome,
 * so these cases pin that the questions of a card keep their number, their kind
 * and their whole history across such a write, and that the counter of the next
 * number never goes back.
 */
import { describe, expect, it } from 'vitest'
import { mergeOpenQuestions, mergeTaskRecords } from '../src/core/task-merge.ts'
import { createTask, type CardOpenQuestion, type QuestionEntry, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/** A card as the board holds it. */
function card(extra: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: 'card-a', description: '', prompt: 'do it' }, NOW - 1000, 'card-a'), ...extra }
}

/** One question of a card, already numbered. */
function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    status: 'open',
    number: 1,
    kind: 'decision',
    entries: [],
    ...overrides,
  }
}

/** One entry of a question's history. */
function entry(overrides: Partial<QuestionEntry> = {}): QuestionEntry {
  return { id: 'entry-1', at: NOW, kind: 'comment', author: 'operator', text: 'use the short format', ...overrides }
}

describe('a whole-card write of a card with open questions', () => {
  it('operator sees a question the snapshot does not carry keep its number, its kind and its history', () => {
    // Given a card the board holds whose question was marked as information and
    // answered by the operator, and a snapshot taken before that question existed
    const existing = card({
      openQuestions: [question({ id: 'question-2', number: 2, kind: 'info', entries: [entry()] })],
      questionNextNumber: 3,
    })
    const incoming = card({ questionNextNumber: 1 })

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then the question is still on the card, numbered and marked as it was,
    // with the whole history it had
    expect(merged.openQuestions?.map(item => item.id)).toEqual(['question-2'])
    expect(merged.openQuestions?.[0]?.number).toBe(2)
    expect(merged.openQuestions?.[0]?.kind).toBe('info')
    expect(merged.openQuestions?.[0]?.entries.map(item => item.id)).toEqual(['entry-1'])
    // And the counter of the next number never goes back
    expect(merged.questionNextNumber).toBe(3)
  })

  it('operator sees the history a newer snapshot carries added to the question the board holds', () => {
    // Given a question the board holds with one entry and a snapshot of the
    // same question closed, carrying a second entry
    const existing = card({
      openQuestions: [question({ entries: [entry({ id: 'entry-1', at: NOW - 100 })] })],
      questionNextNumber: 2,
    })
    const incoming = card({
      openQuestions: [question({ status: 'resolved', resolvedAt: NOW, entries: [entry({ id: 'entry-2', at: NOW })] })],
      questionNextNumber: 2,
    })

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then the newer state of the question is the one the card keeps, and
    // neither side loses the history it carried, oldest entry first
    expect(merged.openQuestions?.[0]?.status).toBe('resolved')
    expect(merged.openQuestions?.[0]?.entries.map(item => item.id)).toEqual(['entry-1', 'entry-2'])
    // And the number the question was given once does not move
    expect(merged.openQuestions?.[0]?.number).toBe(1)
  })

  it('operator sees a question keep the number the board minted when the snapshot names another one', () => {
    // Given the board's question with number four and a snapshot claiming nine
    // When the two snapshots are merged
    const merged = mergeOpenQuestions(
      [question({ number: 4 })],
      [question({ number: 9 })],
    )

    // Then the board's number wins: a number is minted once and never changes
    expect(merged?.[0]?.number).toBe(4)
  })

  it('operator sees a card that never asked anything carry no counter at all', () => {
    // Given a card without questions on both sides
    // When a whole-card write is merged
    const merged = mergeTaskRecords(card(), card({ title: 'card-a' }))

    // Then the card carries no counter, because it has nothing to count
    expect('questionNextNumber' in merged).toBe(false)
    expect(merged.openQuestions).toBeUndefined()
  })
})

describe('a whole-card write of a card with run results', () => {
  it('operator sees the files of a run result survive a snapshot that does not carry them', () => {
    // Given a card the board holds whose run result names the files of the run,
    // and a snapshot taken before the board learned to name them
    const existing = card({
      runResults: [{
        id: 'result-1',
        createdAt: NOW,
        summary: 'the run wrote the field',
        steps: [],
        files: ['src/core/tasks.ts'],
        resultFiles: [{ path: 'src/core/tasks.ts', action: 'created', sizeBytes: 4096, format: 'ts' }],
        commits: [],
      }],
    })
    const incoming = card({
      runResults: [{
        id: 'result-1',
        createdAt: NOW,
        summary: 'the run wrote the field',
        steps: [],
        files: ['src/core/tasks.ts'],
        commits: [],
      }],
    })

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then the files the board already knew stay on the record
    expect(merged.runResults?.[0]?.resultFiles).toEqual([
      { path: 'src/core/tasks.ts', action: 'created', sizeBytes: 4096, format: 'ts' },
    ])
  })

  it('operator sees the files of a newer snapshot win over the ones the board holds', () => {
    // Given a card the board holds and a snapshot that both name the files of
    // the same run, each with its own facts
    const existing = card({
      runResults: [{
        id: 'result-1',
        createdAt: NOW,
        summary: 'the run wrote the field',
        steps: [],
        files: ['src/core/tasks.ts'],
        resultFiles: [{ path: 'src/core/tasks.ts', action: 'created', sizeBytes: 4096, format: 'ts' }],
        commits: [],
      }],
    })
    const incoming = card({
      runResults: [{
        id: 'result-1',
        createdAt: NOW,
        summary: 'the run wrote the field',
        steps: [],
        files: ['src/core/tasks.ts'],
        resultFiles: [{ path: 'src/core/tasks.ts', action: 'modified', comment: 'the newer mention' }],
        commits: [],
      }],
    })

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then the newer snapshot's files are the ones the card keeps
    expect(merged.runResults?.[0]?.resultFiles).toEqual([
      { path: 'src/core/tasks.ts', action: 'modified', comment: 'the newer mention' },
    ])
  })
})
