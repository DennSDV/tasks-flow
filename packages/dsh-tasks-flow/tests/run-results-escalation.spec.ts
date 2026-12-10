/**
 * The escalation of an open question into a card of its own.
 *
 * The escalation is a write to the board, so it goes through the Host: the
 * registry is the only writer, the create rules of the board decide where the
 * new card may live, and an archived card accepts no change at all. These
 * cases pin the behaviour of that path — the title of the new card, the
 * description that names where the question came from, the place the card
 * lives in, and the state the question ends in.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyEscalateQuestion } from '../src/core/use-cases/task-escalation.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { createTask, type CardOpenQuestion, type TaskRecord } from '../src/core/tasks.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

/** One card, stamped before NOW. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id),
    ...extra,
  }
}

/** The feature the escalated card joins when the source card hangs under one. */
function feature(id = 'feature-1'): TaskRecord {
  return {
    ...createTask({ title: 'the feature', description: '', prompt: '', type: 'feature' }, NOW - 2000, id),
  }
}

/** One open question of a card. */
function question(extra: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    raisedByResultId: 'result-1',
    status: 'open',
    ...extra,
  }
}

/** A card that hangs under a feature and carries one open question. */
function sourceCard(extra: Partial<TaskRecord> = {}): TaskRecord {
  return card('card-a', {
    type: 'task',
    parentId: 'feature-1',
    openQuestions: [question()],
    runResults: [{
      id: 'result-1',
      createdAt: NOW - 600,
      result: 'the work of the run',
      steps: [],
      files: [],
      commits: [],
      executionId: 'exec-1',
    }],
    ...extra,
  })
}

/** The id the escalated card takes in these cases. */
const NEW_CARD_ID = 'card-escalated'

describe('the escalation of an open question', () => {
  it('operator sees the question become a card whose title is the question itself', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then a card is born and its title is the text of the question
    expect(outcome.applied).toBe(true)
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.title).toBe('which of the two report formats is the standard one?')
  })

  it('operator sees the description of the new card name the source card and the run', () => {
    // Given a card that carries one open question raised by a run
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the description repeats the question and names where it came from
    const description = outcome.tasks.find(task => task.id === NEW_CARD_ID)?.description ?? ''
    expect(description).toContain('which of the two report formats is the standard one?')
    expect(description).toContain('card-a')
    expect(description).toContain('exec-1')
  })

  it('operator sees the question end as escalated and point at the card it became', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the question is escalated and names the card it became
    const escalated = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    expect(escalated?.status).toBe('escalated')
    expect(escalated?.escalatedCardId).toBe(NEW_CARD_ID)
  })

  it('operator sees the new card hang under the feature of the source card', () => {
    // Given a card that hangs under a feature
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card is a task of that feature
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.parentId).toBe('feature-1')
    expect(created?.type).toBe('task')
  })

  it('operator sees a defect or a feature created at the root, because the board owns nothing but tasks', () => {
    // Given a card that hangs under a feature
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a defect
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'bug',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card stands at the root
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.parentId).toBeUndefined()
    expect(created?.type).toBe('bug')
  })

  it('operator sees a question of a card outside every feature refuse the task kind', () => {
    // Given a card that stands outside every feature
    const tasks = [card('card-a', { type: 'bug', openQuestions: [question()] })]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and no card is born
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('a task must hang under a feature')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
  })

  it('operator sees an archived card refuse the escalation', () => {
    // Given an archived card that carries one open question
    const tasks = [feature(), sourceCard({ archivedAt: NOW - 100 })]

    // When the question is escalated
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and the question stays as it was
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('archived')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
    expect(outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]?.status).toBe('open')
  })

  it('operator sees the escalation of a question the card does not hold refused', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When another question is escalated
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-9',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and no card is born
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('open question')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
  })

  it('operator sees the Host create the card and mark the question in one write', () => {
    // Given a board that holds a card with an open question
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-escalation-'))
    const ledger = new HostTaskLedger(root, () => NOW)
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
    ledger.saveTaskRecord({
      ...ledger.getTask('card-a')!,
      openQuestions: [question()],
      runResults: [{
        id: 'result-1',
        createdAt: NOW - 600,
        result: 'the work of the run',
        steps: [],
        files: [],
        commits: [],
        executionId: 'exec-1',
      }],
    })

    // When the question is escalated through the registry
    ledger.applyRequest('escalate', {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    })

    // Then the registry holds the new card and the question points at it
    const created = ledger.allTasks().filter(task => task.id !== 'feature-1' && task.id !== 'card-a')
    expect(created).toHaveLength(1)
    expect(created[0]?.title).toBe('which of the two report formats is the standard one?')
    expect(created[0]?.parentId).toBe('feature-1')
    expect(ledger.getTask('card-a')?.openQuestions?.[0]?.status).toBe('escalated')
    expect(ledger.getTask('card-a')?.openQuestions?.[0]?.escalatedCardId).toBe(created[0]?.id)
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('operator sees the wire gate accept the escalation and refuse a kind it does not know', () => {
    // Given an escalation of a question into a task
    const accepted = parseActionEnvelope({
      requestId: 'request-1',
      action: { kind: 'escalate-question', taskId: 'card-a', questionId: 'question-1', type: 'task' },
    })

    // And an escalation into a kind this build does not know
    const refused = parseActionEnvelope({
      requestId: 'request-2',
      action: { kind: 'escalate-question', taskId: 'card-a', questionId: 'question-1', type: 'wizard' },
    })

    // When both actions are parsed
    // Then the first passes the gate and the second does not
    expect(accepted?.action.kind).toBe('escalate-question')
    expect(refused).toBeUndefined()
  })
})
