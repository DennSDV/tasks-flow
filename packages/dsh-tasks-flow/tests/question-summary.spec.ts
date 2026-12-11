/**
 * The line that sums up the questions of a card.
 *
 * The line names the total and the count of every state the card holds. A
 * state with no question contributes nothing, so the line never says "0 closed"
 * about a card that never closed a question. The Russian wording of the total
 * takes three forms, so the form is chosen by the number itself.
 */
import { describe, expect, it } from 'vitest'
import { questionSummaryLine, totalCountKey } from '../src/client/board/question-summary.ts'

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
