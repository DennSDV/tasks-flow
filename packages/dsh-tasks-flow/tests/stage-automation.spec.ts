/**
 * The automation of a card's stages.
 *
 * Three rules live here, and they are the three the operator meets on the
 * board:
 *
 * - A finished turn moves the card on: the card leaves the Running column for
 *   the stage it owes next, and a card that owes no stage is done.
 * - A conversation the operator went on with is a step of the card: the card
 *   returns to the Running column, and the badge counts the step.
 * - A run the card asked to write its result down and that wrote none did not
 *   finish the work: the card keeps its column and says what is missing.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { continuationSince, effectiveOutcome, reportMissing, REPORT_MISSING_ERROR_CODE } from '../src/core/card-phase.ts'
import { cardLabels } from '../src/client/board/card-view.ts'
import { createTask, settleExecution, type ExecutionRecord, type TaskRecord } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { resumeInterruptedRun } from '../src/host-resume.ts'
import { sessionEventIsOperatorMessage } from '../src/host-continuation.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'

const NOW = 1_700_000_000_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-stage-'))
  roots.push(root)
  return root
}

/** A card of the board, in the state the test needs. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Card', description: '', prompt: 'do it' }, NOW - 10_000, 'card-1'),
    ...overrides,
  }
}

/** One settled run of a card, in the session the work happened in. */
function settledRun(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    id: 'exec-1',
    sessionId: 'session-a',
    startedAt: NOW - 5_000,
    endedAt: NOW - 1_000,
    result: 'succeeded',
    error: undefined,
    ...overrides,
  }
}

describe('the stage a finished turn leaves the card in', () => {
  it('operator whose card owes no stage sees the card done when the turn ends', () => {
    // Given a card that is running and owes no stage of its own
    const task = card({ status: 'running', executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the turn ends
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW, undefined)

    // Then the card leaves the Running column and is done
    expect(settled.status).toBe('done')
    expect(settled.executions[0].result).toBe('succeeded')
  })

  it('operator whose card owes a test sees the card wait for that test', () => {
    // Given a card that is running and owes a project test
    const task = card({ status: 'running', testMode: 'auto', executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the turn ends
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW, undefined)

    // Then the card waits for the test instead of closing
    expect(settled.status).toBe('test')
  })

  it('operator whose card owes a review sees the card wait for that review', () => {
    // Given a card that is running and owes a review
    const task = card({
      status: 'running',
      needReview: true,
      isolation: {
        branch: 'card/card-1',
        worktreePath: '/tmp/card-1',
        repositoryRoot: '/tmp/repo',
        baseBranch: 'main',
        baseCommit: 'abc123',
        merge: { status: 'pending' },
      },
      executions: [settledRun({ endedAt: undefined, result: undefined })],
    })

    // When the turn ends
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW, undefined)

    // Then the card waits for the review: the review comes before the merge
    expect(settled.status).toBe('review')
  })
})

describe('the report a card asked for and never got', () => {
  it('operator whose card asked for its result sees the run fail when no report was written', () => {
    // Given a card that asks for its result and whose run wrote none
    const task = card({ reportResults: true, executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the outcome of the run is derived
    const earned = effectiveOutcome(task, task.executions[0], 'succeeded')

    // Then the run did not finish the work: it failed for want of its report
    expect(earned.result).toBe('failed')
    expect(earned.errorCode).toBe(REPORT_MISSING_ERROR_CODE)
  })

  it('operator whose run wrote its report sees the run succeed', () => {
    // Given a card that asks for its result and whose run wrote one
    const task = card({
      reportResults: true,
      runResults: [{ id: 'result-1', createdAt: NOW - 500, summary: 'the work', steps: [], files: [], commits: [] }],
      executions: [settledRun({ endedAt: undefined, result: undefined })],
    })

    // When the outcome of the run is derived
    const earned = effectiveOutcome(task, task.executions[0], 'succeeded')

    // Then the report is there and the run succeeded
    expect(earned.result).toBe('succeeded')
    expect(reportMissing(task, task.executions[0])).toBe(false)
  })

  it('operator whose card asked for no report sees the run succeed as it did', () => {
    // Given a card that asks for no result
    const task = card({ reportResults: false, executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the outcome of the run is derived
    const earned = effectiveOutcome(task, task.executions[0], 'succeeded')

    // Then nothing is missing and the run succeeded
    expect(earned.result).toBe('succeeded')
  })

  it('operator whose run forgot its report sees the card keep its column', () => {
    // Given a card in the Running column that asked for its result
    const task = card({ status: 'running', reportResults: true, executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the turn ends
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW, undefined)

    // Then the card stays where it was and says what is missing
    expect(settled.status).toBe('running')
    expect(settled.executions[0].result).toBe('failed')
    expect(settled.executions[0].errorCode).toBe(REPORT_MISSING_ERROR_CODE)
    expect(cardLabels(settled).map(label => label.key)).toContain('card.label.reportMissing')
  })

  it('operator whose run failed for another reason sees no missing-report mark', () => {
    // Given a card in the Running column whose run broke
    const task = card({ status: 'running', reportResults: true, executions: [settledRun({ endedAt: undefined, result: undefined })] })

    // When the turn ends with an error
    const settled = settleExecution(task, 'exec-1', 'failed', NOW, 'the model broke')

    // Then the mark of a missing report is not on the card: the run failed for
    // its own reason
    expect(settled.executions[0].errorCode).toBeUndefined()
    expect(cardLabels(settled).map(label => label.key)).not.toContain('card.label.reportMissing')
  })

  it('operator whose outside run forgot its report sees the card keep its column', () => {
    // Given a card in the Running column that asked for its result
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'running', reportResults: true }))

    // When an outside run reports that it succeeded without writing a result
    ledger.applyRequest('external', {
      kind: 'record-external-outcome',
      taskId: 'card-1',
      result: 'succeeded',
      initiatedBy: 'outside-agent',
    })

    // Then the card keeps its column and the run is marked as missing its report
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(task?.executions[0].result).toBe('failed')
    expect(task?.executions[0].errorCode).toBe(REPORT_MISSING_ERROR_CODE)
    ledger.dispose()
  })

  it('operator whose outside run wrote its report sees the card move on', () => {
    // Given a card in the Running column that asked for its result
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true } })
    ledger.saveTaskRecord(card({
      id: 'card-1',
      status: 'running',
      reportResults: true,
      runResults: [{ id: 'result-1', createdAt: NOW, summary: 'the work', steps: [], files: [], commits: [], executionId: 'exec-ext' }],
    }))

    // When an outside run reports that it succeeded and wrote its result
    ledger.applyRequest('external', {
      kind: 'record-external-outcome',
      taskId: 'card-1',
      result: 'succeeded',
      initiatedBy: 'outside-agent',
      executionId: 'exec-ext',
    })

    // Then the card moves on and the run succeeded
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('done')
    expect(task?.executions[0].result).toBe('succeeded')
    ledger.dispose()
  })
})

describe('the report that arrived after the run was closed', () => {
  /** A run that was closed for want of the report it owed. */
  function runWithoutItsReport(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
    return {
      id: 'exec-1',
      sessionId: 'session-a',
      startedAt: NOW - 5_000,
      endedAt: NOW - 1_000,
      result: 'failed',
      error: 'the run was asked to write its result onto the card with tasks_flow_report and wrote none',
      errorCode: REPORT_MISSING_ERROR_CODE,
      ...overrides,
    }
  }

  it('operator whose card holds the report sees neither failure on the card', () => {
    // Given a card whose run was closed for want of its report, and whose
    // report is on the card all the same
    const task = card({
      status: 'running',
      reportResults: true,
      executions: [runWithoutItsReport()],
      runResults: [{ id: 'result-1', createdAt: NOW, summary: 'the work', steps: [], files: [], commits: [] }],
    })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries neither the mark of a failed run nor the mark of a
    // missing result: the report it holds is the result the run owed
    expect(marks).not.toContain('card.label.runFailed')
    expect(marks).not.toContain('card.label.reportMissing')
  })

  it('operator whose card still owes the report sees both failures on the card', () => {
    // Given a card whose run was closed for want of its report and that still
    // holds no report
    const task = card({ status: 'running', reportResults: true, executions: [runWithoutItsReport()] })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card says what is wrong with it
    expect(marks).toContain('card.label.runFailed')
    expect(marks).toContain('card.label.reportMissing')
  })

  it('operator whose late report arrives sees the run succeed and the card move on', () => {
    // Given a card in the Running column whose run was closed for want of its report
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'running', reportResults: true, executions: [runWithoutItsReport()] }))

    // When the report of that run arrives
    ledger.applyRequest('report', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'the work' },
    })

    // Then the run earned the success it was denied and the card follows it
    const task = ledger.getTask('card-1')
    expect(task?.executions[0].result).toBe('succeeded')
    expect(task?.executions[0].errorCode).toBeUndefined()
    expect(task?.status).toBe('done')
    expect(cardLabels(task as TaskRecord).map(label => label.key)).not.toContain('card.label.reportMissing')
    ledger.dispose()
  })

  it('operator whose failure was already answered sees the card keep its column', () => {
    // Given a card in the Running column whose run was closed for want of its
    // report and whose failure the operator answered with a comment
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true } })
    ledger.saveTaskRecord(card({
      id: 'card-1',
      status: 'running',
      reportResults: true,
      executions: [runWithoutItsReport()],
      comments: [{ id: 'comment-1', text: 'go on with the rework', createdAt: NOW }],
    }))

    // When the report of that run arrives
    ledger.applyRequest('report', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'the work' },
    })

    // Then the card waits for the next run, and the false failure is gone
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(task?.executions[0].result).toBe('succeeded')
    expect(cardLabels(task as TaskRecord).map(label => label.key)).not.toContain('card.label.runFailed')
    ledger.dispose()
  })

  it('operator whose board restarts sees the false failure cured on the card', () => {
    // Given a board that holds a card whose report arrived after its run was closed
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true } })
    ledger.saveTaskRecord(card({
      id: 'card-1',
      status: 'running',
      reportResults: true,
      executions: [runWithoutItsReport()],
      runResults: [{ id: 'result-1', createdAt: NOW, summary: 'the work', steps: [], files: [], commits: [] }],
    }))
    ledger.dispose()

    // When the board starts again
    const restarted = new HostTaskLedger(root, () => NOW)

    // Then the card shows the run it really had
    const task = restarted.getTask('card-1')
    expect(task?.executions[0].result).toBe('succeeded')
    expect(task?.executions[0].errorCode).toBeUndefined()
    expect(task?.status).toBe('done')
    restarted.dispose()
  })
})

describe('a comment that sends the card back to work', () => {
  it('operator whose card is done sees the card back in the Running column', () => {
    // Given a card that ran and was finished by its last run
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'done', executions: [settledRun()] }))

    // When the operator writes a comment and sends the card back to work
    ledger.applyRequest('return', { kind: 'return-to-work', taskId: 'card-1', comment: 'the widget still has no test' })

    // Then the card is back in the Running column with the comment on it
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(task?.comments?.[0]?.text).toBe('the widget still has no test')
    ledger.dispose()
  })

  it('operator whose card is done sees the board open the run that carries the comment', () => {
    // Given a card that ran and was finished by its last run
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'done', executions: [settledRun()] }))

    // When the operator writes a comment and sends the card back to work
    ledger.applyRequest('return', { kind: 'return-to-work', taskId: 'card-1', comment: 'go on' })

    // Then the run that opens carries the comment as its instructions, and the
    // board tracks that run instead of waiting for the conversation
    const task = ledger.getTask('card-1') as TaskRecord
    const run = task.executions.at(-1)
    expect(run?.endedAt).toBeUndefined()
    expect(run?.rework).toEqual({ instructions: 'go on', origin: 'return' })
    expect(ledger.runtimeView().watchedSessions).toHaveLength(0)
    expect(continuationSince(task)).toBeUndefined()
    ledger.dispose()
  })

  it('operator whose card nobody sent back sees the board watch nothing', () => {
    // Given a card that ran and was finished by its last run
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'done', executions: [settledRun()] }))

    // When the board reads its runtime view
    // Then no session is watched: nobody asked for more work
    expect(ledger.runtimeView().watchedSessions).toHaveLength(0)
    expect(continuationSince(ledger.getTask('card-1') as TaskRecord)).toBeUndefined()
    ledger.dispose()
  })
})

describe('the conversation the operator went on with', () => {
  /**
   * A board whose card waits for its conversation to continue.
   *
   * The card is at work, its last run settled in a session, and the operator
   * wrote a comment after that run settled: nobody answered it yet, so the
   * conversation is still waiting for the next turn.
   */
  function boardWithWaitingCard(): { ledger: HostTaskLedger; service: TasksFlowHostService } {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({
      id: 'card-1',
      status: 'running',
      executions: [settledRun()],
      comments: [{ id: 'comment-1', text: 'go on', createdAt: NOW }],
    }))
    const service = new TasksFlowHostService(
      {
        invoke: async () => ({}),
        stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
      } as unknown as TypertGateway,
      { ledger, power: new PowerInhibitor({ platform: 'linux' }) },
    )
    return { ledger, service }
  }

  it('operator whose conversation moved on sees the card take a new step', () => {
    // Given a card that waits for its conversation to continue
    const { ledger, service } = boardWithWaitingCard()

    // When the conversation the work happened in moves on
    service.observeSessionActivity('session-a', NOW + 1_000)

    // Then the card is back at work and the badge counts the new step
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(task?.executions).toHaveLength(2)
    expect(task?.executions[1].sessionId).toBe('session-a')
    service.dispose()
    ledger.dispose()
  })

  it('operator whose conversation did not move on yet sees no new step', () => {
    // Given a card that waits for its conversation to continue
    const { ledger, service } = boardWithWaitingCard()

    // When only what happened before the operator asked is reported
    service.observeSessionActivity('session-a', NOW - 1)

    // Then the card keeps the step it has
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose other conversation moved on sees no new step', () => {
    // Given a card that waits for its conversation to continue
    const { ledger, service } = boardWithWaitingCard()

    // When a session the card knows nothing about moves on
    service.observeSessionActivity('session-b', NOW + 1_000)

    // Then the card keeps the step it has
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose conversation moved on twice sees one new step', () => {
    // Given a card that waits for its conversation to continue
    const { ledger, service } = boardWithWaitingCard()

    // When the conversation moves on and the board is told twice
    service.observeSessionActivity('session-a', NOW + 1_000)
    service.observeSessionActivity('session-a', NOW + 2_000)

    // Then the card took one step: the second report finds the card already at work
    expect(ledger.getTask('card-1')?.executions).toHaveLength(2)
    service.dispose()
    ledger.dispose()
  })
})

describe('the run the operator interrupted and went on with', () => {
  /** A board whose card keeps the failure of an interrupted run. */
  function boardWithInterruptedRun(error: string): HostTaskLedger {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({
      id: 'card-1',
      status: 'running',
      executions: [settledRun({ result: 'failed', error })],
    }))
    return ledger
  }

  it('operator whose conversation went on sees the card at work again', () => {
    // Given a card whose run the operator interrupted
    const ledger = boardWithInterruptedRun('agent turn ended without completing: aborted')

    // When the conversation the work happened in moves on
    const executionId = resumeInterruptedRun(ledger, 'session-a', NOW + 1_000)

    // Then the card took its run back: it is at work and the error is gone
    const task = ledger.getTask('card-1')
    expect(task?.executions[1]?.id).toBe(executionId)
    expect(task?.status).toBe('running')
    expect(task?.executions).toHaveLength(2)
    expect(task?.executions[1].sessionId).toBe('session-a')
    expect(cardLabels(task as TaskRecord).map(label => label.key)).not.toContain('card.label.runFailed')
    ledger.dispose()
  })

  it('operator whose run broke on its own sees the card keep its failure', () => {
    // Given a card whose run failed for a reason of its own
    const ledger = boardWithInterruptedRun('agent turn ended with an error: rate limit')

    // When the conversation the work happened in moves on
    const executionId = resumeInterruptedRun(ledger, 'session-a', NOW + 1_000)

    // Then the card keeps the failure: nobody answered it yet
    const task = ledger.getTask('card-1')
    expect(executionId).toBeUndefined()
    expect(task?.executions).toHaveLength(1)
    expect(cardLabels(task as TaskRecord).map(label => label.key)).toContain('card.label.runFailed')
    ledger.dispose()
  })

  it('operator whose conversation did not move on yet sees the card keep its failure', () => {
    // Given a card whose run the operator interrupted
    const ledger = boardWithInterruptedRun('agent turn ended without completing: aborted')

    // When only what happened before the run ended is reported
    const executionId = resumeInterruptedRun(ledger, 'session-a', NOW - 2_000)

    // Then the card keeps the step it has
    expect(executionId).toBeUndefined()
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    ledger.dispose()
  })

  it('operator whose other conversation moved on sees the card keep its failure', () => {
    // Given a card whose run the operator interrupted
    const ledger = boardWithInterruptedRun('agent turn ended without completing: aborted')

    // When a session the card knows nothing about moves on
    const executionId = resumeInterruptedRun(ledger, 'session-b', NOW + 1_000)

    // Then the card keeps the step it has
    expect(executionId).toBeUndefined()
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    ledger.dispose()
  })
})

describe('the operator going on with the conversation of a card', () => {
  /** A board whose card waits in the Done column with its work behind it. */
  function boardWithFinishedCard(overrides: Partial<TaskRecord> = {}): { ledger: HostTaskLedger; service: TasksFlowHostService } {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it' } })
    ledger.saveTaskRecord(card({ id: 'card-1', status: 'done', executions: [settledRun()], ...overrides }))
    const service = new TasksFlowHostService(
      {
        invoke: async () => ({}),
        stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
      } as unknown as TypertGateway,
      { ledger, power: new PowerInhibitor({ platform: 'linux' }) },
    )
    return { ledger, service }
  }

  it('operator whose card was finished sees the card back in the Running column', () => {
    // Given a card whose work was finished by its last run
    const { ledger, service } = boardWithFinishedCard()

    // When the operator writes into the conversation the work happened in
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card is back at work and the badge counts the new step
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(task?.executions).toHaveLength(2)
    expect(task?.executions[1].sessionId).toBe('session-a')
    service.dispose()
    ledger.dispose()
  })

  it('operator whose card failed sees the card leave the error state', () => {
    // Given a card whose last run failed and left it red in the Running column
    const { ledger, service } = boardWithFinishedCard({
      status: 'running',
      executions: [settledRun({ result: 'failed', error: 'agent turn ended with an error: rate limit' })],
    })

    // When the operator writes into the conversation the work happened in
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card is at work again and the failure is gone from it
    const task = ledger.getTask('card-1')
    expect(task?.status).toBe('running')
    expect(cardLabels(task as TaskRecord).map(label => label.key)).not.toContain('card.label.runFailed')
    service.dispose()
    ledger.dispose()
  })

  it('operator whose card already runs sees no second step', () => {
    // Given a card whose run is still open
    const { ledger, service } = boardWithFinishedCard({
      status: 'running',
      executions: [settledRun({ endedAt: undefined, result: undefined })],
    })

    // When the operator writes into the conversation the work happens in
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card keeps the step it has: a running card may not open a second
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose card was not answered yet sees no step', () => {
    // Given a card whose last run ended a moment ago
    const { ledger, service } = boardWithFinishedCard()

    // When only what happened before the run ended is reported
    service.observeOperatorMessage('session-a', NOW - 2_000)

    // Then the card keeps the step it has
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose other conversation moved on sees no step', () => {
    // Given a card whose work is finished
    const { ledger, service } = boardWithFinishedCard()

    // When a session the card knows nothing about moves on
    service.observeOperatorMessage('session-b', NOW + 1_000)

    // Then the card keeps the step it has
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose card work is already in the base branch sees no step', () => {
    // Given a card whose work was merged and whose checkout is gone with it
    const { ledger, service } = boardWithFinishedCard({
      isolation: {
        branch: 'card/card-1',
        worktreePath: '/tmp/card-1',
        repositoryRoot: '/tmp/repo',
        baseBranch: 'main',
        baseCommit: 'abc123',
        merge: { status: 'merged', commit: 'def456' },
      },
    })

    // When the operator writes into the conversation the work happened in
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card takes no step: there is no checkout left to work in
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose own words are read sees the card take a step', () => {
    // Given a card whose work is finished
    const { ledger, service } = boardWithFinishedCard()

    // When the session event of the operator's own words reaches the board
    expect(sessionEventIsOperatorMessage('user/message', { source: { kind: 'user' } })).toBe(true)
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card is back at work
    expect(ledger.getTask('card-1')?.status).toBe('running')
    service.dispose()
    ledger.dispose()
  })

  it('operator whose message the harness injected sees no step', () => {
    // Given a card whose work is finished
    const { ledger, service } = boardWithFinishedCard()

    // When a message the harness injected is mistaken for the operator's word
    expect(sessionEventIsOperatorMessage('user/message', { source: { kind: 'runtime-context' } })).toBe(false)
    expect(sessionEventIsOperatorMessage('assistant/message', { source: { kind: 'user' } })).toBe(false)
    expect(sessionEventIsOperatorMessage('agent/inbox/spliced', { inserted: [{ source: { kind: 'agent-instructions' } }] })).toBe(false)

    // Then the card keeps the step it has
    expect(ledger.getTask('card-1')?.executions).toHaveLength(1)
    service.dispose()
    ledger.dispose()
  })

  it('operator whose word reached the session through the inbox sees the card take a step', () => {
    // Given a card whose work is finished
    const { ledger, service } = boardWithFinishedCard()

    // When the operator's own word arrives spliced into the session
    expect(sessionEventIsOperatorMessage('agent/inbox/spliced', { inserted: [{ source: { kind: 'user' } }] })).toBe(true)
    service.observeOperatorMessage('session-a', NOW + 1_000)

    // Then the card is back at work
    expect(ledger.getTask('card-1')?.status).toBe('running')
    service.dispose()
    ledger.dispose()
  })
})
