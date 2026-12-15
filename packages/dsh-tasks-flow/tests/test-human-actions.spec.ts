/**
 * The two answers a person gives to a card that waits in the test column:
 * "Send it back to work" and "Accept it as it is".
 *
 * Both are pure ledger transitions, and the rules they hold are the ones the
 * operator never has to think about: the card goes back to work with the red
 * checks in the prompt of the run that opens, the counter of spent automatic
 * fixes starts again at zero, and a card whose test was red but was accepted
 * keeps the mark of that acceptance next to the checks the person looked at.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyTestAccept, applyTestRework } from '../src/core/use-cases/task-phase.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { CardIsolation } from '../src/core/branch-isolation.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'

const NOW = 1_700_000_000_000

/** A card with the given fields. */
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

/** A card in the test column whose test came out red. */
function redCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return isolated({ status: 'merged' }, {
    status: 'test',
    testMode: 'auto',
    testAutoFix: 1,
    testAutoFixSpent: 1,
    executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    testResult: {
      outcome: 'failed',
      command: 'npm test',
      exitCode: 1,
      durationMs: 1200,
      attempt: 2,
      commit: 'abcdef1234567890',
      outputTail: 'the widget does not work',
      checks: [
        { name: 'unit', status: 'failed', message: 'the widget does not work' },
        { name: 'lint', status: 'passed' },
      ],
    },
    ...overrides,
  })
}

describe('the move that sends a red card back to work', () => {
  it('operator sending a card back finds the card at work with the red checks in the prompt', () => {
    // Given a card whose test came out red
    const tasks = [redCard()]

    // When the operator sends the card back
    const result = applyTestRework(tasks, 't1', NOW + 100)

    // Then the card is at work, and the run carries what the test found
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('running')
    expect(result.instructions).toContain('unit')
    expect(result.instructions).toContain('the widget does not work')
  })

  it('operator sending a card back finds the count of spent fixes at zero', () => {
    // Given a card that already spent its automatic fix
    const tasks = [redCard({ testAutoFixSpent: 1 })]

    // When the operator sends the card back
    const result = applyTestRework(tasks, 't1', NOW + 100)

    // Then the count starts again: the fixes a person ordered are not the
    // fixes the board may spend by itself
    expect(result.tasks[0].testAutoFixSpent).toBe(0)
  })

  it('operator sending a card back finds the branch waiting to be synchronized again', () => {
    // Given a card whose branch was synchronized and whose review was approved
    const task = redCard()
    task.isolation = {
      ...task.isolation!,
      sync: { status: 'merged' },
      review: { status: 'approved', reason: '', round: 1, reviewedAt: NOW },
    }

    // When the operator sends the card back
    const result = applyTestRework([task], 't1', NOW + 100)

    // Then the cycle starts at the review again: the work moved, so the old
    // verdict judges work that is gone
    expect(result.tasks[0].isolation?.sync).toBeUndefined()
    expect(result.tasks[0].isolation?.review).toBeUndefined()
  })

  it('operator sending a card whose test still runs changes nothing', () => {
    // Given a card the board is testing right now
    const tasks = [redCard({ testRunning: true })]

    // When the operator tries to send the card back
    const result = applyTestRework(tasks, 't1', NOW + 100)

    // Then the board refuses: the card waits for nobody while the test runs
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card is not waiting for a person in the test column')
    expect(result.tasks).toBe(tasks)
  })

  it('operator sending a card that waits for nobody changes nothing', () => {
    // Given a card in the queue
    const tasks = [card({ status: 'todo' })]

    // When the operator tries to send the card back
    const result = applyTestRework(tasks, 't1', NOW + 100)

    // Then the board refuses
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card is not waiting for a person in the test column')
  })

  it('operator sending a card that runs changes nothing', () => {
    // Given a card whose run is still open
    const tasks = [redCard({ executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: undefined, result: undefined, error: undefined }] })]

    // When the operator tries to send the card back
    const result = applyTestRework(tasks, 't1', NOW + 100)

    // Then the board refuses: a running card is the board's own business
    expect(result.applied).toBe(false)
    expect(result.error).toBe('a running card cannot be confirmed')
  })
})

describe('the move that accepts a red test as it is', () => {
  it('operator accepting an isolated card finds the card done with the mark of the acceptance', () => {
    // Given an isolated card whose test came out red and whose merge got through
    const tasks = [redCard()]

    // When the operator accepts the test as it is
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the card is done, and it says that a person took the result as it is
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('done')
    expect(result.tasks[0].testConfirmed).toBe(true)
    expect(result.tasks[0].testResult?.acceptedByHuman).toBe(true)
  })

  it('operator accepting an isolated card finds the red checks kept on the card', () => {
    // Given an isolated card whose test came out red
    const tasks = [redCard()]

    // When the operator accepts the test as it is
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the card keeps the red checks the person looked at
    expect(result.tasks[0].testResult?.acceptedChecks?.map(check => check.name)).toEqual(['unit'])
  })

  it('operator accepting a card without isolation finds the card done', () => {
    // Given a card without isolation whose test came out red
    const tasks = [card({
      status: 'test',
      testMode: 'auto',
      testAutoFix: 0,
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
      testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
    })]

    // When the operator accepts the test as it is
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the card is closed: there is no branch to merge
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('done')
    expect(result.tasks[0].testResult?.acceptedByHuman).toBe(true)
  })

  it('operator accepting a card whose test still runs changes nothing', () => {
    // Given a card the board is testing right now
    const tasks = [redCard({ testRunning: true })]

    // When the operator tries to accept the test
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the board refuses: the card waits for nobody while the test runs
    expect(result.applied).toBe(false)
    expect(result.error).toBe('this card is not waiting for a person in the test column')
  })

  it('operator accepting a card whose merge collided finds the card waiting', () => {
    // Given an isolated card whose merge collided
    const tasks = [isolated({ status: 'conflict' }, {
      status: 'test',
      testMode: 'auto',
      testAutoFix: 0,
      testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
    })]

    // When the operator accepts the test as it is
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the card keeps waiting: the work is not in the base branch yet, and
    // the collision is a person's business
    expect(result.applied).toBe(true)
    expect(result.tasks[0].status).toBe('test')
    expect(result.tasks[0].testResult?.acceptedByHuman).toBe(true)
  })
})

describe('the ledger that stores the two moves', () => {
  it('operator sending a card back through the ledger finds the run opened with the red checks', () => {
    // Given a ledger with a card whose test came out red
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-test-actions-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.saveTaskRecord({
        ...ledger.getTask('t1')!,
        status: 'test',
        testMode: 'auto',
        testAutoFix: 1,
        testAutoFixSpent: 1,
        executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
        testResult: {
          outcome: 'failed',
          checks: [{ name: 'unit', status: 'failed', message: 'the widget does not work' }],
          outputTail: 'the widget does not work',
        },
      })

      // When the operator sends the card back
      ledger.applyRequest('rework', { kind: 'test-rework', taskId: 't1' })

      // Then the card is at work, and its counter of spent fixes is at zero
      const stored = ledger.getTask('t1')
      expect(stored?.status).toBe('running')
      expect(stored?.testAutoFixSpent ?? 0).toBe(0)
      // And the run that opened carries what the test found
      const opened = stored?.executions.at(-1)
      expect(opened?.rework?.origin).toBe('operator')
      expect(opened?.rework?.instructions).toContain('unit')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator accepting a test through the ledger finds the mark stored on the card', () => {
    // Given a ledger with a card that waits in the test column
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-test-actions-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.saveTaskRecord({
        ...ledger.getTask('t1')!,
        status: 'test',
        testMode: 'manual',
        testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
      })

      // When the operator accepts the test as it is
      ledger.applyRequest('accept', { kind: 'test-accept', taskId: 't1' })

      // Then the card keeps the mark that a person took the result as it is
      const stored = ledger.getTask('t1')
      expect(stored?.testResult?.acceptedByHuman).toBe(true)
      expect(stored?.testResult?.acceptedChecks?.map(check => check.name)).toEqual(['unit'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
