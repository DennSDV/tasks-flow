/**
 * The two actions a person takes on a card that waits for them: confirming the
 * phase the card is in, and sending the card back to work with a comment.
 *
 * Both are pure ledger transitions. The rules they hold are the ones the
 * operator never has to think about: where the card goes after the approval is
 * the card's own business, and a comment without a word says nothing.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { confirmPhaseOf, humanPhaseOf } from '../src/core/card-phase.ts'
import { applyApprovePhase, applyReturnToWork } from '../src/core/use-cases/task-phase.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { CardIsolation } from '../src/core/branch-isolation.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'

const NOW = 1_700_000_000_000

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 't1'),
    ...overrides,
  }
}

/** A card that ran isolated, with the given state of its merge. */
function isolated(merge: CardIsolation['merge'], overrides: Partial<TaskRecord> = {}): TaskRecord {
  return card({
    ...overrides,
    isolation: {
      branch: 'tasks-flow/t1',
      worktreePath: '/tmp/dsh-tasks-flow/t1',
      repositoryRoot: '/tmp/dsh-tasks-flow/repo',
      baseBranch: 'main',
      baseCommit: '0123456789abcdef',
      merge,
    },
  })
}

describe('the phase a card waits for a person in', () => {
  it('operator with a card that owes a manual review finds the card waiting for a review', () => {
    // Given a card whose review stage is taken by hand
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual' })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for a person in the review phase
    expect(phase).toBe('review')
    expect(confirmPhaseOf(task)).toBe('review')
  })

  it('operator with a card whose review the board takes finds nothing to confirm', () => {
    // Given a card whose review stage is taken by the board
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'auto' })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the board is on the stage: a person may confirm nothing there
    expect(phase).toBe('review')
    expect(confirmPhaseOf(task)).toBeUndefined()
  })

  it('operator with a card whose run failed finds the card waiting for a person', () => {
    // Given a card whose last run did not succeed
    const task = card({
      status: 'running',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'failed', error: 'boom' }],
    })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for a person, and the person may confirm it
    expect(phase).toBe('failed-run')
    expect(confirmPhaseOf(task)).toBe('failed-run')
  })

  it('operator with a card whose run succeeded finds nothing to confirm', () => {
    // Given a card whose last run succeeded
    const task = card({
      status: 'running',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for nobody: the board is on it
    expect(phase).toBeUndefined()
    expect(confirmPhaseOf(task)).toBeUndefined()
  })

  it('operator whose failure was already answered with a comment finds nothing to confirm', () => {
    // Given a card whose last run failed and whose failure the operator answered
    const task = card({
      status: 'running',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'failed', error: 'boom' }],
      comments: [{ id: 'c1', text: 'the widget still has no test', createdAt: NOW + 20 }],
    })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for the next run, not for a person
    expect(phase).toBeUndefined()
    expect(confirmPhaseOf(task)).toBeUndefined()
  })

  it('operator whose comment predates the failure still finds the card waiting', () => {
    // Given a card whose last run failed after the operator's last comment
    const task = card({
      status: 'running',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 30, result: 'failed', error: 'boom' }],
      comments: [{ id: 'c1', text: 'the widget still has no test', createdAt: NOW + 20 }],
    })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for a person: this failure was never answered
    expect(phase).toBe('failed-run')
  })

  it('operator with a card whose automatic reviewer is still running finds nothing to confirm', () => {
    // Given a card whose automatic reviewer has not given its verdict yet
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'auto' })
    task.isolation = { ...task.isolation!, review: { status: 'pending', reason: '', round: 1, reviewedAt: NOW } }

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the reviewer session is on the stage, not a person
    expect(phase).toBeUndefined()
  })
})

describe('the confirmation of the phase', () => {
  it('operator confirming a review finds the card waiting under the test column', () => {
    // Given a card that owes a manual review and a test
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual', needTest: true, needTestMode: 'manual' })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card moves under the test column's name: past an approved
    // review the branch is synchronized and tested before any merge, and the
    // board runs the stages from there
    expect(result.applied).toBe(true)
    expect(result.phase).toBe('review')
    expect(result.tasks[0].status).toBe('test')
  })

  it('operator confirming a review of a card that owes no test finds the board carrying the branch', () => {
    // Given a card that owes a manual review only
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual' })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card stands under the test column's name while its merge is
    // still owed: the pure rule reads the merge state the card has, and the
    // Host's pipeline settles the card to done once the branch gets through
    expect(result.tasks[0].status).toBe('test')
  })

  it('operator confirming a review leaves the verdict of the operator on the card', () => {
    // Given a card that owes a manual review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual' })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card says who approved it and when
    expect(result.tasks[0].isolation?.review?.status).toBe('approved')
    expect(result.tasks[0].isolation?.review?.reviewedAt).toBe(NOW + 100)
  })

  it('operator confirming a test finds the card done when the merge got through', () => {
    // Given a card whose test the operator takes and whose merge the Host
    // carried through before this transition
    const tasks = [isolated({ status: 'merged' }, {
      status: 'test',
      testMode: 'manual',
      testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
    })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card is done: the tested tree stands in the base branch
    expect(result.tasks[0].status).toBe('done')
    expect(result.tasks[0].isolation?.merge.status).toBe('merged')
  })

  it('operator confirming a test finds the card still waiting when the merge collided', () => {
    // Given a card whose test the operator takes but whose merge the Host
    // could not carry through: it collided
    const tasks = [isolated({ status: 'conflict' }, { status: 'test', needTest: true, needTestMode: 'manual' })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the confirmation is spent but the card keeps waiting: the work is
    // not in the base branch, and a person has to look at the collision
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('test')
  })

  it('operator confirming a failed run finds the card closed', () => {
    // Given a card whose last run failed
    const tasks = [card({
      status: 'running',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'failed', error: 'boom' }],
    })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card is closed: the operator accepted what the run left behind
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('done')
  })

  it('operator confirming a card that waits for nobody changes nothing', () => {
    // Given a card in the queue
    const tasks = [card({ status: 'todo' })]

    // When the operator tries to confirm the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the board refuses and the card is untouched
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card is not waiting for a person')
    expect(result.tasks).toBe(tasks)
  })

  it('operator confirming a card this board does not know changes nothing', () => {
    // Given no card at all
    const tasks = [card({ status: 'todo' })]

    // When the operator confirms an unknown card
    const result = applyApprovePhase(tasks, 'nope', NOW + 100)

    // Then the board refuses
    expect(result.applied).toBe(false)
    expect(result.error).toBe('task not found')
  })

  it('operator confirming an archived card changes nothing', () => {
    // Given an archived card that waits for a review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual', archivedAt: NOW })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the board refuses: an archived card is read-only
    expect(result.applied).toBe(false)
    expect(result.error).toBe('archived task is read-only')
  })
})

describe('the move that sends a card back to work', () => {
  it('operator sending a card back finds the card at work with the comment on it', () => {
    // Given a card that ran before and waits for a review
    const tasks = [isolated({ status: 'pending' }, {
      status: 'review',
      needReview: true,
      needReviewMode: 'manual',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })]

    // When the operator sends the card back with a comment
    const result = applyReturnToWork(tasks, 't1', 'the widget still has no test', NOW + 100, 'c1')

    // Then the card is at work and the comment is on it
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('running')
    expect(result.tasks[0].comments).toEqual([{ id: 'c1', text: 'the widget still has no test', createdAt: NOW + 100 }])
  })

  it('operator sending a card that never ran back finds the card in the queue', () => {
    // Given a card that never ran and waits for a review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual' })]

    // When the operator sends the card back with a comment
    const result = applyReturnToWork(tasks, 't1', 'start over', NOW + 100, 'c1')

    // Then the card is in the queue: there is nothing to continue
    expect(result.tasks[0].status).toBe('todo')
  })

  it('operator sending a card back without a word changes nothing', () => {
    // Given a card that waits for a review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, needReviewMode: 'manual' })]

    // When the operator sends the card back without a comment
    const result = applyReturnToWork(tasks, 't1', '   ', NOW + 100, 'c1')

    // Then the board refuses: a comment without a word says nothing
    expect(result.applied).toBe(false)
    expect(result.error).toBe('a comment needs a text')
    expect(result.tasks).toBe(tasks)
  })

  it('operator sending a card back twice keeps both comments', () => {
    // Given a card that already carries a comment
    const tasks = [isolated({ status: 'pending' }, {
      status: 'review',
      needReview: true,
      needReviewMode: 'manual',
      comments: [{ id: 'c1', text: 'first', createdAt: NOW }],
    })]

    // When the operator sends the card back with a second comment
    const result = applyReturnToWork(tasks, 't1', 'second', NOW + 100, 'c2')

    // Then the card carries both
    expect(result.tasks[0].comments?.map(entry => entry.text)).toEqual(['first', 'second'])
  })
})

describe('the ledger that stores the two moves', () => {
  it('operator confirming a phase through the ledger finds the card moved on', () => {
    // Given a ledger with a card that waits for a manual review
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-phase-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { title: 'A', description: '', prompt: 'p' } })
      ledger.applyRequest('gates', { kind: 'update', taskId: 't1', patch: { needReview: true, needReviewMode: 'manual' } })
      ledger.applyRequest('review', { kind: 'move', taskId: 't1', status: 'review' })

      // When the operator confirms the phase
      ledger.applyRequest('approve', { kind: 'approve-phase', taskId: 't1' })

      // Then the card is stored in the column its own gates ask for
      expect(ledger.getTask('t1')?.status).toBe('done')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator sending a card back through the ledger finds the comment stored', () => {
    // Given a ledger with a card that waits for a manual review
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-phase-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { title: 'A', description: '', prompt: 'p' } })
      ledger.applyRequest('gates', { kind: 'update', taskId: 't1', patch: { needReview: true, needReviewMode: 'manual' } })
      ledger.applyRequest('review', { kind: 'move', taskId: 't1', status: 'review' })

      // When the operator sends the card back with a comment
      ledger.applyRequest('return', { kind: 'return-to-work', taskId: 't1', comment: 'the widget still has no test' })

      // Then the card is at work and the comment is stored on it
      const stored = ledger.getTask('t1')
      expect(stored?.status).toBe('todo')
      expect(stored?.comments?.map(entry => entry.text)).toEqual(['the widget still has no test'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator confirming a card that waits for nobody through the ledger is refused', () => {
    // Given a ledger with a card in the queue
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-phase-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { title: 'A', description: '', prompt: 'p' } })

      // When the operator tries to confirm a phase the card does not wait in
      const attempt = () => ledger.applyRequest('approve', { kind: 'approve-phase', taskId: 't1' })

      // Then the ledger refuses the confirmation
      expect(attempt).toThrow('this card is not waiting for a person')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
