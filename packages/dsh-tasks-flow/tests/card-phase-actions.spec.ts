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
import { confirmPhaseOf, humanPhaseOf, reviewFailed, reviewPhaseStateOf } from '../src/core/card-phase.ts'
import {
  appendReviewHistory,
  MAX_REVIEW_HISTORY,
  normalizeReviewHistory,
  STOPPED_REVIEW_REASON,
  type ReviewVerdict,
} from '../src/core/review-verdict.ts'
import { applyApprovePhase, applyReturnToWork, applyReviewApproval, applyReviewRetry, applyStopReview } from '../src/core/use-cases/task-phase.ts'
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
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual' })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for a person in the review phase
    expect(phase).toBe('review')
    expect(confirmPhaseOf(task)).toBe('review')
  })

  it('operator with a card whose review the board takes finds nothing to confirm', () => {
    // Given a card whose review stage is taken by the board
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'full' })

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
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'full' })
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
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual', testMode: 'manual' })]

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
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual' })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card stands under the test column's name while its merge is
    // still owed: the pure rule reads the merge state the card has, and the
    // Host's pipeline settles the card to done once the branch gets through
    expect(result.tasks[0].status).toBe('test')
  })

  it('operator confirming a review leaves the verdict of the operator on the card', () => {
    // Given a card that owes a manual review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual' })]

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
    const tasks = [isolated({ status: 'conflict' }, { status: 'test', testMode: 'manual' })]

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
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual', archivedAt: NOW })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the board refuses: an archived card is read-only
    expect(result.applied).toBe(false)
    expect(result.error).toBe('archived task is read-only')
  })

  it('operator with a research card that waits in review finds the reading confirmable', () => {
    // Given a research card whose run succeeded and that waits in the review column
    const task = card({
      type: 'research',
      status: 'review',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })

    // When the phase of the card is derived
    const phase = humanPhaseOf(task)

    // Then the card waits for a person, and it is that person's to confirm:
    // the result of such a card is the answer, and nobody but a person reads it
    expect(phase).toBe('review')
    expect(confirmPhaseOf(task)).toBe('review')
  })

  it('operator with an experiment card that waits in review finds the reading confirmable', () => {
    // Given an experiment card whose work was discarded and that waits in review
    const task = isolated({ status: 'discarded' }, {
      type: 'experiment',
      status: 'review',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })

    // When the phase of the card is derived
    // Then the card is confirmable in its review phase all the same
    expect(confirmPhaseOf(task)).toBe('review')
  })

  it('operator confirming the review of a research card closes it with the mark of a read result', () => {
    // Given a research card that waits in review after a successful run
    const tasks = [card({
      type: 'research',
      status: 'review',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card is done and it carries the mark that a person took the
    // stage; no approval verdict is written: there was no diff to approve
    expect(result.applied).toBe(true)
    expect(result.phase).toBe('review')
    expect(result.tasks[0].status).toBe('done')
    expect(result.tasks[0].reviewConfirmed).toBe(true)
    expect(result.tasks[0].phaseReview).toBeUndefined()
  })

  it('operator confirming the review of an experiment card closes it too', () => {
    // Given an experiment card whose discarded work waits in review
    const tasks = [isolated({ status: 'discarded' }, {
      type: 'experiment',
      status: 'review',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the card is done: the reading was the last stage of such a card
    expect(result.tasks[0].status).toBe('done')
    expect(result.tasks[0].reviewConfirmed).toBe(true)
  })

  it('operator confirming a recurring research card sends it back to the queue', () => {
    // Given a scheduled research card whose answer the operator has read
    const tasks = [card({
      type: 'research',
      status: 'review',
      schedule: { enabled: true, mode: 'cron', nextRunAt: NOW + 60_000, lastTriggeredAt: undefined, runCount: 1 },
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    })]

    // When the operator confirms the phase
    const result = applyApprovePhase(tasks, 't1', NOW + 100)

    // Then the rule is due again: a card that closes with an armed schedule
    // returns to the queue instead of resting in done
    expect(result.tasks[0].status).toBe('todo')
    expect(result.tasks[0].reviewConfirmed).toBe(true)
  })

  it('operator confirming a research card keeps an ordinary card with an automatic review unconfirmable', () => {
    // Given an ordinary card whose review the board takes by itself
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'full' })

    // When the phase of the card is derived
    // Then nothing changed for the kinds that owe a merge: the board is on it
    expect(confirmPhaseOf(task)).toBeUndefined()
  })
})

describe('the move that sends a card back to work', () => {
  it('operator sending a card back finds the card at work with the comment on it', () => {
    // Given a card that ran before and waits for a review
    const tasks = [isolated({ status: 'pending' }, {
      status: 'review',
      needReview: true,
      reviewLevel: 'manual',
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
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual' })]

    // When the operator sends the card back with a comment
    const result = applyReturnToWork(tasks, 't1', 'start over', NOW + 100, 'c1')

    // Then the card is in the queue: there is nothing to continue
    expect(result.tasks[0].status).toBe('todo')
  })

  it('operator sending a card back without a word changes nothing', () => {
    // Given a card that waits for a review
    const tasks = [isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'manual' })]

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
      reviewLevel: 'manual',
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
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.applyRequest('gates', { kind: 'update', taskId: 't1', patch: { needReview: true, reviewLevel: 'manual' } })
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
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.applyRequest('gates', { kind: 'update', taskId: 't1', patch: { needReview: true, reviewLevel: 'manual' } })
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
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })

      // When the operator tries to confirm a phase the card does not wait in
      const attempt = () => ledger.applyRequest('approve', { kind: 'approve-phase', taskId: 't1' })

      // Then the ledger refuses the confirmation
      expect(attempt).toThrow('this card is not waiting for a person')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/** A card whose work an automatic reviewer is looking at right now. */
function underReview(review: ReviewVerdict, overrides: Partial<TaskRecord> = {}): TaskRecord {
  const base = isolated({ status: 'pending' }, {
    status: 'review',
    needReview: true,
    reviewLevel: 'full',
    executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    ...overrides,
  })
  return { ...base, isolation: { ...base.isolation!, review } }
}

describe('the move that stops a live review', () => {
  it('operator stopping a pending review finds the round concluded without a verdict', () => {
    // Given a card a reviewer is reading right now
    const tasks = [underReview({ status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' })]

    // When the operator stops the review
    const result = applyStopReview(tasks, 't1', NOW + 100)

    // Then the round is concluded, and the card waits in the review column
    expect(result.applied).toBe(true)
    expect(result.phase).toBe('review')
    const stored = result.tasks[0]
    expect(stored.status).toBe('review')
    // And the stopped verdict keeps the round and the session it was stopped in
    expect(stored.isolation?.review).toEqual({
      status: 'stopped',
      reason: STOPPED_REVIEW_REASON,
      round: 1,
      reviewedAt: NOW + 100,
      sessionId: 'r1',
    })
    // And the card remembers the stopped round in its history
    expect(stored.reviewHistory).toHaveLength(1)
    expect(stored.reviewHistory?.[0]?.status).toBe('stopped')
  })

  it('operator stopping a recorded review keeps the session and forgets the undecided verdict', () => {
    // Given a card whose reviewer spoke but whose session is still alive
    const tasks = [underReview({
      status: 'recorded', reason: 'the work is fine', round: 1, reviewedAt: NOW,
      sessionId: 'r1', decision: 'approved', findings: ['the naming is odd'],
    })]

    // When the operator stops the review
    const result = applyStopReview(tasks, 't1', NOW + 100)

    // Then the verdict the card was about to get is gone: a stop judges nothing
    const verdict = result.tasks[0].isolation?.review
    expect(verdict?.status).toBe('stopped')
    expect(verdict?.decision).toBeUndefined()
    expect(verdict?.reason).toBe(STOPPED_REVIEW_REASON)
    // And the remarks the reviewer left with its verdict stay readable
    expect(verdict?.findings).toEqual(['the naming is odd'])
    expect(verdict?.sessionId).toBe('r1')
  })

  it('operator stopping a review that already concluded changes nothing', () => {
    // Given a card whose review approved its work
    const tasks = [underReview({ status: 'approved', reason: 'the work is fine', round: 1, reviewedAt: NOW })]

    // When the operator tries to stop that review
    const result = applyStopReview(tasks, 't1', NOW + 100)

    // Then the board refuses: there is nothing left to interrupt
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card has no automatic review running')
    expect(result.tasks).toBe(tasks)
  })

  it('operator stopping the review of a card that is at work is refused', () => {
    // Given a card with an open run that somehow carries a live review
    const tasks = [underReview({ status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' }, {
      status: 'running',
      executions: [{ id: 'e2', sessionId: 's2', startedAt: NOW, endedAt: undefined, result: undefined, error: undefined }],
    })]

    // When the operator stops the review
    const result = applyStopReview(tasks, 't1', NOW + 100)

    // Then the board refuses: the card is being written, not reviewed
    expect(result.applied).toBe(false)
    expect(result.error).toBe('a running card cannot be confirmed')
  })

  it('operator stopping a review twice concludes the round once', () => {
    // Given a card whose review the operator has just stopped
    const first = applyStopReview(
      [underReview({ status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' })],
      't1', NOW + 100,
    )

    // When the stop is attempted again on the stopped card
    const second = applyStopReview(first.tasks, 't1', NOW + 200)

    // Then the second stop changes nothing, and the history holds one entry
    expect(second.applied).toBe(false)
    expect(second.tasks[0].reviewHistory).toHaveLength(1)
  })

  it('operator stopping the review of a card without isolation stops its own verdict', () => {
    // Given a non-isolated card whose phase verdict is live
    const tasks = [card({
      status: 'review',
      needReview: true,
      reviewLevel: 'full',
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
      phaseReview: { status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' },
    })]

    // When the operator stops the review
    const result = applyStopReview(tasks, 't1', NOW + 100)

    // Then the card's own verdict says stopped and the history carries it
    expect(result.applied).toBe(true)
    expect(result.tasks[0].phaseReview?.status).toBe('stopped')
    expect(result.tasks[0].reviewHistory?.map(entry => entry.status)).toEqual(['stopped'])
  })
})

describe('the review history a card keeps', () => {
  it('operator with several concluded rounds sees every one of them, newest last', () => {
    // Given a history that grows verdict by verdict
    let history: ReviewVerdict[] = []
    history = appendReviewHistory(history, { status: 'rejected', reason: 'no test', round: 1, reviewedAt: NOW })
    history = appendReviewHistory(history, { status: 'approved', reason: 'the test is there', round: 2, reviewedAt: NOW + 100 })
    // When the same verdict is appended again (a re-applied action)
    history = appendReviewHistory(history, { status: 'approved', reason: 'the test is there', round: 2, reviewedAt: NOW + 100 })

    // Then the verdict is remembered once, in the order it happened
    expect(history.map(entry => entry.status)).toEqual(['rejected', 'approved'])
  })

  it('operator of a heavily reviewed card sees only the newest rounds', () => {
    // Given more concluded verdicts than the card may remember
    let history: ReviewVerdict[] = []
    for (let step = 0; step < MAX_REVIEW_HISTORY + 3; step += 1) {
      history = appendReviewHistory(history, { status: 'rejected', reason: 'r', round: (step % 2) + 1, reviewedAt: NOW + step })
    }

    // When the appending has run out of room
    // Then the oldest fall off and the newest stay
    expect(history).toHaveLength(MAX_REVIEW_HISTORY)
    expect(history[history.length - 1]?.reviewedAt).toBe(NOW + MAX_REVIEW_HISTORY + 2)
  })

  it('operator reading a hand-edited history sees only concluded verdicts survive', () => {
    // Given a stored list that mixes real verdicts with open ones and junk
    // When the board reads that list back
    const repaired = normalizeReviewHistory([
      { status: 'pending', reason: '', round: 1, reviewedAt: NOW },
      { status: 'stopped', reason: STOPPED_REVIEW_REASON, round: 1, reviewedAt: NOW },
      { status: 'approved', reason: 'ok', round: 99, reviewedAt: NOW },
      'not a verdict',
      null,
    ])

    // Then only the usable concluded verdict survives
    expect(repaired?.map(entry => entry.status)).toEqual(['stopped'])
    // And a list with nothing usable in it is no history at all
    expect(normalizeReviewHistory([{ status: 'recorded', reason: '', round: 1, reviewedAt: NOW }])).toBeUndefined()
  })

  it('operator confirming a review through the ledger leaves the approval in the history', () => {
    // Given a ledger with a card that waits for a manual review
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-history-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.applyRequest('gates', { kind: 'update', taskId: 't1', patch: { needReview: true, reviewLevel: 'manual' } })
      ledger.applyRequest('review', { kind: 'move', taskId: 't1', status: 'review' })

      // When the operator confirms the review
      ledger.applyRequest('approve', { kind: 'approve-phase', taskId: 't1' })

      // Then the card remembers the human approval as a concluded round
      const stored = ledger.getTask('t1')
      expect(stored?.reviewHistory?.map(entry => entry.status)).toEqual(['approved'])
      // And it reads back from the stored document the same way
      ledger.dispose()
      const reread = new HostTaskLedger(root, () => NOW)
      expect(reread.getTask('t1')?.reviewHistory?.[0]?.reason).toBe('approved by the operator')
      reread.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the review that failed', () => {
  it('operator with a card whose reviewer crashed finds the review failed', () => {
    // Given a card whose reviewer session died without a verdict
    const task = underReview({
      status: 'crashed',
      reason: 'the reviewer session ended without finishing and left no verdict',
      round: 1,
      reviewedAt: NOW,
      sessionId: 'r1',
    })

    // When the state of the review is read
    // Then the card says the review FAILED: it is not waiting for a review
    expect(reviewPhaseStateOf(task)).toBe('failed')
    expect(reviewFailed(task)).toBe(true)
  })

  it('operator with a card whose reviewer is reading right now finds the review running', () => {
    // Given a card whose reviewer session is alive
    const task = underReview({ status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' })

    // When the state of the review is read
    // Then the review is running: it did not fail
    expect(reviewPhaseStateOf(task)).toBe('running')
    expect(reviewFailed(task)).toBe(false)
  })

  it('operator with a card that waits for its review finds the review queued', () => {
    // Given a card in the review column whose review has not opened yet
    const task = isolated({ status: 'pending' }, { status: 'review', needReview: true, reviewLevel: 'full' })

    // When the state of the review is read
    // Then the review is queued: a review that did not start did not fail
    expect(reviewPhaseStateOf(task)).toBe('queued')
    expect(reviewFailed(task)).toBe(false)
  })

  it('operator with a card whose review approved finds the review decided', () => {
    // Given a card whose reviewer approved the work
    const task = underReview({ status: 'approved', reason: 'the work is fine', round: 1, reviewedAt: NOW })

    // When the state of the review is read
    // Then the review is decided: it did not fail
    expect(reviewPhaseStateOf(task)).toBe('decided')
    expect(reviewFailed(task)).toBe(false)
  })

  it('operator repeating a failed review puts the card back into the review queue', () => {
    // Given a card whose reviewer crashed
    const failed = { status: 'crashed' as const, reason: 'the reviewer session died', round: 1, reviewedAt: NOW, sessionId: 'r1' }
    const tasks = [{ ...underReview(failed), reviewHistory: [failed] }]

    // When the operator repeats the review
    const result = applyReviewRetry(tasks, 't1', NOW + 100)

    // Then the card waits for a review again, in the review column
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('review')
    expect(result.tasks[0].isolation?.review?.status).toBe('pending')
    // And the round that failed stays readable in the history
    expect(result.tasks[0].reviewHistory?.map(entry => entry.status)).toEqual(['crashed'])
  })

  it('operator repeating a review that did not fail is refused', () => {
    // Given a card whose review approved the work
    const tasks = [underReview({ status: 'approved', reason: 'the work is fine', round: 1, reviewedAt: NOW })]

    // When the operator tries to repeat that review
    const result = applyReviewRetry(tasks, 't1', NOW + 100)

    // Then the board refuses: there is nothing to repeat
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card has no failed review to repeat')
  })

  it('operator approving a failed review by hand moves the card toward the merge', () => {
    // Given a card whose reviewer crashed
    const failed = { status: 'crashed' as const, reason: 'the reviewer session died', round: 1, reviewedAt: NOW, sessionId: 'r1' }
    const tasks = [{ ...underReview(failed), reviewHistory: [failed] }]

    // When the operator approves the work by hand
    const result = applyReviewApproval(tasks, 't1', NOW + 100)

    // Then the card carries an approval of its own
    expect(result.applied).toBe(true)
    expect(result.tasks[0].isolation?.review?.status).toBe('approved')
    expect(result.tasks[0].isolation?.review?.reason).toBe('approved by the operator')
    // And the card leaves the review column for the stages that follow it
    expect(result.tasks[0].status).toBe('test')
    // And the history keeps the round that failed beside the approval
    expect(result.tasks[0].reviewHistory?.map(entry => entry.status)).toEqual(['crashed', 'approved'])
  })

  it('operator approving a review that did not fail by hand is refused', () => {
    // Given a card whose reviewer is reading right now
    const tasks = [underReview({ status: 'pending', reason: '', round: 1, reviewedAt: NOW, sessionId: 'r1' })]

    // When the operator tries to approve that work by hand
    const result = applyReviewApproval(tasks, 't1', NOW + 100)

    // Then the board refuses: a live review is not the operator's to end
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card has no failed review to approve')
  })
})
