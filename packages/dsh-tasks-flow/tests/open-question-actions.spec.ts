/**
 * The Host side of the question actions: comment, answer, reopen, and the
 * escalation that carries what the person said into a card of its own.
 *
 * Every write goes through the registry, because the Host is the only writer:
 * the browser and the model both submit one action, the ledger applies it
 * through the use-case module that owns the rules, and the reader of the card
 * sees the confirmed state. These cases pin that route for the three question
 * actions and for the escalation options of a new card.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hasOperatorMark } from '../src/core/card-results.ts'
import type { CardOpenQuestion } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'

const NOW = 1_700_000_000_000

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A ledger on a scratch directory, disposed after the case. */
function ledgerAt(): HostTaskLedger {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-question-actions-'))
  roots.push(root)
  return new HostTaskLedger(root, () => NOW)
}

/** A board holding one feature and one card under it. */
function board(): HostTaskLedger {
  const ledger = ledgerAt()
  ledger.applyRequest('create-feature', {
    kind: 'create',
    id: 'feature-1',
    input: { title: 'the feature', description: '', prompt: '', type: 'feature' },
  })
  ledger.applyRequest('create-card', {
    kind: 'create',
    id: 'card-a',
    input: { title: 'the card', description: '', prompt: 'do it', type: 'task', parentId: 'feature-1' },
  })
  return ledger
}

/** One open question of the card, as the ledger holds it. */
function question(extra: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    number: 1,
    kind: 'decision',
    entries: [],
    status: 'open',
    ...extra,
  }
}

/** Put one open question on the card the board holds. */
function withQuestion(ledger: HostTaskLedger, extra: Partial<CardOpenQuestion> = {}): void {
  ledger.saveTaskRecord({ ...ledger.getTask('card-a')!, openQuestions: [question(extra)] })
}

/** The question of the card, as the ledger holds it now. */
function theQuestion(ledger: HostTaskLedger): CardOpenQuestion | undefined {
  return ledger.getTask('card-a')?.openQuestions?.[0]
}

describe('the question actions of the Host', () => {
  it('operator commenting through the registry keeps the comment on the question', () => {
    // Given a card whose run left one open question
    const ledger = board()
    withQuestion(ledger)

    // When the operator's comment travels through the registry
    ledger.applyRequest('comment-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'comment-question',
      questionId: 'question-1',
      text: 'the board prints the short format',
      decision: true,
    })

    // Then the question carries a decision of the person and the tile mark sees it
    const updated = theQuestion(ledger)
    expect(updated?.status).toBe('open')
    expect(updated?.entries?.[0]).toMatchObject({ kind: 'decision', author: 'operator', text: 'the board prints the short format' })
    expect(hasOperatorMark(updated as CardOpenQuestion)).toBe(true)
    ledger.dispose()
  })

  it('operator sees a run answering through the registry write an explanation and leave the question open', () => {
    // Given a card whose run left one open question
    const ledger = board()
    withQuestion(ledger)

    // When the model's answer travels through the registry
    ledger.applyRequest('answer-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'answer-question',
      questionId: 'question-1',
      text: 'both formats parse; the short one is printed by default',
    })

    // Then the explanation is in the history and the question still waits
    const updated = theQuestion(ledger)
    expect(updated?.status).toBe('open')
    expect(updated?.entries?.[0]).toMatchObject({ kind: 'explanation', author: 'model' })
    expect(hasOperatorMark(updated as CardOpenQuestion)).toBe(false)
    ledger.dispose()
  })

  it('operator reopening through the registry returns a closed question to open', () => {
    // Given a question the operator closed
    const ledger = board()
    withQuestion(ledger, { status: 'resolved', resolvedAt: NOW - 100 })

    // When the operator reopens it through the registry
    ledger.applyRequest('reopen-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'reopen-question',
      questionId: 'question-1',
    })

    // Then it waits for a decision again
    expect(theQuestion(ledger)?.status).toBe('open')
    expect(theQuestion(ledger)?.resolvedAt).toBeUndefined()
    ledger.dispose()
  })

  it('operator deleting the explanation through the registry takes the entry away and leaves the question', () => {
    // Given a question whose run wrote an explanation
    const ledger = board()
    withQuestion(ledger, {
      entries: [{ id: 'entry-1', at: NOW - 300, kind: 'explanation', author: 'model', text: 'both formats parse; the short one is printed' }],
    })

    // When the operator deletes the explanation through the registry
    ledger.applyRequest('delete-explanation-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete-explanation',
      questionId: 'question-1',
    })

    // Then the history is empty, the question keeps its text and still waits
    const updated = theQuestion(ledger)
    expect(updated?.entries).toEqual([])
    expect(updated?.text).toBe('which of the two report formats is the standard one?')
    expect(updated?.status).toBe('open')
    ledger.dispose()
  })

  it('operator changing the main question through the registry makes the explanation the question', () => {
    // Given a question whose run wrote an explanation
    const ledger = board()
    withQuestion(ledger, {
      entries: [{ id: 'entry-1', at: NOW - 300, kind: 'explanation', author: 'model', text: 'the real question is which format is the standard one' }],
    })

    // When the operator asks that the explanation replace the question
    ledger.applyRequest('question-from-explanation-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'question-from-explanation',
      questionId: 'question-1',
    })

    // Then the explanation is the question now and its entry is gone
    const updated = theQuestion(ledger)
    expect(updated?.text).toBe('the real question is which format is the standard one')
    expect(updated?.entries).toEqual([])
    expect(updated?.status).toBe('open')
    ledger.dispose()
  })

  it('operator escalating through the registry carries their decision into the new card and applies its gates', () => {
    // Given a card whose question carries the operator's decision
    const ledger = board()
    withQuestion(ledger, {
      entries: [{ id: 'entry-1', at: NOW - 300, kind: 'decision', author: 'operator', text: 'the short format is the standard' }],
    })

    // When the question is escalated with the review gate on
    ledger.applyRequest('escalate-1', {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      needReview: true,
      testMode: 'auto',
    })

    // Then the new card repeats the question and the decision, and carries the
    // gates the escalation stated
    const created = ledger.allTasks().find(task => task.id !== 'feature-1' && task.id !== 'card-a')
    expect(created?.description).toContain('the short format is the standard')
    expect(created?.needReview).toBe(true)
    expect(created?.testMode).toBe('auto')

    // And the question points at the card it became, with the escalation in
    // its own history
    const escalated = theQuestion(ledger)
    expect(escalated?.status).toBe('escalated')
    expect(escalated?.escalatedCardId).toBe(created?.id)
    expect(escalated?.entries?.map(entry => [entry.kind, entry.author, entry.cardId])).toEqual([
      ['decision', 'operator', undefined],
      ['escalation', 'board', created?.id],
    ])
    ledger.dispose()
  })
})
