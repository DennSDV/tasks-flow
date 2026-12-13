/**
 * The line that sums up the questions of a card, and the mark the tile wears.
 *
 * The line names the total and the count of every state the card holds. A
 * state with no question contributes nothing, so the line never says "0 closed"
 * about a card that never closed a question. The Russian wording of the total
 * takes three forms, so the form is chosen by the number itself.
 *
 * The mark is a narrower reading than the line: it speaks for the questions a
 * person actually took a position on. A question closed as trivia, an escalation
 * the board carried out and the mandatory instruction of a session escalation
 * are records of the work and of the board, so they leave no mark — while the
 * summary in the detail still counts them, because the card did go through them.
 */
import { describe, expect, it } from 'vitest'
import {
  questionSummaryLine,
  settledMarkCount,
  totalCountKey,
} from '../src/client/board/question-summary.ts'
import type { CardOpenQuestion, QuestionEntry } from '../src/core/tasks.ts'

/** One question of a card, closed unless the case says otherwise. */
function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'q1',
    text: 'Does the flag need a default?',
    raisedAt: Date.UTC(2026, 0, 2, 10, 0, 0),
    status: 'resolved',
    number: 1,
    kind: 'decision',
    entries: [],
    ...overrides,
  }
}

/** One thing said about a question, written by the operator unless said otherwise. */
function entry(overrides: Partial<QuestionEntry> = {}): QuestionEntry {
  return {
    id: 'e1',
    at: Date.UTC(2026, 0, 2, 11, 0, 0),
    kind: 'comment',
    author: 'operator',
    text: 'Keep the operator default, it costs nothing.',
    ...overrides,
  }
}

describe('the summary line of the questions', () => {
  it('operator reading a card with closed questions sees the total and the closed count', () => {
    // Given a card with five questions, three of them closed
    const counts = { total: 5, resolved: 3, escalated: 0 }

    // When the operator reads the summary line
    const line = questionSummaryLine(counts)

    // Then the line names the total and the closed questions
    expect(line).toContain('5')
    expect(line).toContain('3')
  })

  it('operator reading a card without a closed question sees no empty state in the line', () => {
    // Given a card with one escalated question and nothing else
    const counts = { total: 1, resolved: 0, escalated: 1 }

    // When the operator reads the summary line
    const line = questionSummaryLine(counts)

    // Then the line names the escalation and never a zero of another state
    expect(line).toContain('1')
    expect(line).not.toContain('0')
  })

  it('operator reading a card sees the wording of the total that matches its count', () => {
    // Given counts of one, a few and many
    const one = totalCountKey(1)
    const few = totalCountKey(3)
    const many = totalCountKey(5)
    const teens = totalCountKey(11)

    // When the operator reads the line built from each of them
    // Then one takes the first wording, a few the second and the rest the third
    expect(one).not.toBe(few)
    expect(few).not.toBe(many)
    expect(many).toBe(teens)
  })
})

describe('the mark of the settled questions', () => {
  it('operator closing a question as trivia leaves no mark on the card', () => {
    // Given a card whose only question was an informational one, closed with no
    // word of the operator on it
    const task = {
      openQuestions: [question({ kind: 'info', status: 'resolved', entries: [] })],
    }

    // When the board reads the mark of the tile
    const mark = settledMarkCount(task)

    // Then the closed question is not one the operator answered
    expect(mark).toBe(0)
  })

  it('operator escalating a question into a session leaves no mark by itself', () => {
    // Given a card whose question was escalated into a session run: its history
    // carries the mandatory instruction and the record of the board, nothing else
    const task = {
      openQuestions: [question({
        status: 'escalated',
        escalatedCardId: undefined,
        entries: [
          entry({ kind: 'instruction', author: 'operator', text: 'Rename the flag and update the docs.' }),
          entry({ id: 'e2', kind: 'escalation', author: 'board', cardId: 't2', text: 'Rename the flag' }),
        ],
      })],
    }

    // When the board reads the mark of the tile
    const mark = settledMarkCount(task)

    // Then the service records of the escalation are not the position of a person
    expect(mark).toBe(0)
  })

  it('operator writing a comment on a settled question leaves the mark', () => {
    // Given a card whose closed question carries a plain comment of the operator
    const task = {
      openQuestions: [question({ entries: [entry({ kind: 'comment' })] })],
    }

    // When the board reads the mark of the tile
    const mark = settledMarkCount(task)

    // Then the tile says the operator had a word on one settled question
    expect(mark).toBe(1)
  })

  it('operator saving an architectural decision on a settled question leaves the mark', () => {
    // Given a card whose escalated question carries a decision of the operator
    const task = {
      openQuestions: [question({
        status: 'escalated',
        entries: [
          entry({ kind: 'escalation', author: 'board', cardId: 't2', text: 'Split the module' }),
          entry({ id: 'e2', kind: 'decision', text: 'Keep one module; the split is not worth it.' }),
        ],
      })],
    }

    // When the board reads the mark of the tile
    const mark = settledMarkCount(task)

    // Then the decision of the person marks the question
    expect(mark).toBe(1)
  })

  it('operator reading a card whose question the model explained sees no mark', () => {
    // Given a card whose only settled question carries the explanation a run
    // wrote and nothing the operator said
    const task = {
      openQuestions: [question({
        entries: [entry({ kind: 'explanation', author: 'model', text: 'The flag only names the default.' })],
      })],
    }

    // When the board reads the mark of the tile
    const mark = settledMarkCount(task)

    // Then the words of the model are not the position of a person
    expect(mark).toBe(0)
  })

  it('operator reading a card with open questions is told about the open ones, not the mark', () => {
    // Given a card whose operator commented on a question that still waits
    const task = {
      openQuestions: [question({ status: 'open', entries: [entry({ kind: 'comment' })] })],
    }

    // When the board reads the mark of the settled questions
    const mark = settledMarkCount(task)

    // Then the waiting question contributes nothing to a mark of settled ones
    expect(mark).toBe(0)
  })

  it('operator reading a mixed card counts only the settled questions they spoke on', () => {
    // Given a card with four settled questions: one closed after a comment, one
    // closed with a saved decision, one closed as trivia, one escalated with an
    // instruction alone
    const task = {
      openQuestions: [
        question({ id: 'q1', entries: [entry({ kind: 'comment' })] }),
        question({ id: 'q2', number: 2, entries: [entry({ id: 'e2', kind: 'decision' })] }),
        question({ id: 'q3', number: 3, kind: 'info', entries: [] }),
        question({
          id: 'q4',
          number: 4,
          status: 'escalated',
          entries: [entry({ id: 'e4', kind: 'instruction', text: 'Rename the flag.' })],
        }),
      ],
    }

    // When the board reads the mark and the summary of the same card
    const mark = settledMarkCount(task)
    const line = questionSummaryLine({ total: task.openQuestions.length, resolved: 3, escalated: 1 })

    // Then the mark names the two questions the operator answered
    expect(mark).toBe(2)
    // And the summary of the detail keeps the whole history of the card
    expect(line).toContain('4')
    expect(line).toContain('3')
  })
})
