// Claim-runner taint wrapping and provenance audit (issue #6):
// 1) the initiator sessionId of a run/rerun enters the ledger (ExecutionRecord.initiatedBy);
// 2) a frozen card captures the freeze source (frozenAt/frozenBy) when it starts running, for traceability;
// 3) the initiator of a create/update is woven into freeze.frozenBy (source session);
// 4) the protocol envelope accepts a bounded initiator;
// 5) the store normalizes the new fields in a round trip;
// 6) the controller passes the current session as the run initiator to the transport.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseActionEnvelope, TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'
import { parseLedger } from '../src/core/store.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { BoardController, type TasksFlowTransport } from '../src/core/controller.ts'
import type { TasksFlowAction, TasksFlowSnapshot } from '../src/protocol.ts'
import { InMemoryTaskStore } from '../src/core/store.ts'

const roots: string[] = []
const NOW = new Date(2026, 7, 24, 9, 0, 0).getTime()

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-claim-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function freezeCard(): TaskRecord {
  return {
    ...createTask({ title: 'Continuation card', description: '', prompt: 'keep working' }, NOW - 1000, 'card-1'),
    freeze: { goal: 'Goal', progress: 'Progress', next: 'Next', frozenAt: NOW - 1000, frozenBy: 'session-source' },
  }
}

describe('protocol envelope initiator (issue #6)', () => {
  it('accepts an optional initiator session id and rejects malformed values', () => {
    const base = { requestId: 'req-1', action: { kind: 'run', taskId: 't-1' } }
    expect(parseActionEnvelope({ ...base, initiator: 'session-9' })).toMatchObject({ initiator: 'session-9' })
    expect(parseActionEnvelope(base)?.initiator).toBeUndefined()
    expect(parseActionEnvelope({ ...base, initiator: '' })).toBeUndefined()
    expect(parseActionEnvelope({ ...base, initiator: '   ' })).toBeUndefined()
    expect(parseActionEnvelope({ ...base, initiator: 'x'.repeat(257) })).toBeUndefined()
    expect(parseActionEnvelope({ ...base, initiator: 42 })).toBeUndefined()
  })

  it('carries an optional frozenBy through the freeze gate and rejects non-string values', () => {
    const freeze = { goal: 'g', progress: 'p', next: 'n' }
    const create = (input: unknown) => parseActionEnvelope({
      requestId: 'req-2',
      action: { kind: 'create', id: 't-9', input: { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'y', freeze: input } },
    })
    expect(create({ ...freeze, frozenBy: 'session-a' })?.action).toMatchObject({
      kind: 'create',
      input: { workspaceId: 'ws-1', freeze: { goal: 'g', frozenBy: 'session-a' } },
    })
    expect(create({ ...freeze, frozenBy: 7 })).toBeUndefined()
  })
})

describe('ledger claim audit (issue #6)', () => {
  it('records the run initiator and captures the freeze origin on the execution record', () => {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('req-run', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'Continuation card', description: '', prompt: 'keep working', freeze: { goal: 'Goal', progress: 'Progress', next: 'Next' } } }, 'session-author')
    ledger.applyRequest('req-run-2', { kind: 'run', taskId: 'card-1' }, 'session-claimer')
    const task = ledger.state().tasks[0]
    expect(task.freeze?.frozenBy).toBe('session-author')
    const execution = task.executions[0]
    expect(execution.initiatedBy).toBe('session-claimer')
    expect(execution.frozenAt).toBe(task.freeze?.frozenAt)
    expect(execution.frozenBy).toBe('session-author')
  })

  it('leaves initiatedBy absent for cron-triggered runs and plain tasks', () => {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('req-c', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'y', schedule: { enabled: true, cron: '* * * * *' } } })
    ledger.openScheduled('card-1', NOW)
    const execution = ledger.state().tasks[0].executions[0]
    expect(execution.initiatedBy).toBeUndefined()
    expect(execution.frozenAt).toBeUndefined()
  })

  it('restamps frozenBy when the freeze snapshot is replaced via update', () => {
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('req-c', { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'y', freeze: { goal: 'g', progress: 'p', next: 'n' } } }, 'session-old')
    ledger.applyRequest('req-u', { kind: 'update', taskId: 'card-1', patch: { freeze: { goal: 'g2', progress: 'p', next: 'n' } } }, 'session-new')
    const task = ledger.state().tasks[0]
    expect(task.freeze?.goal).toBe('g2')
    expect(task.freeze?.frozenBy).toBe('session-new')
  })

  it('round-trips the audit fields through the store normalization', () => {
    const card = freezeCard()
    card.executions = [{
      id: 'e1', sessionId: 's-run', startedAt: NOW, endedAt: NOW + 5, result: 'succeeded', error: undefined,
      initiatedBy: 'session-claimer', frozenAt: NOW - 1000, frozenBy: 'session-source',
    }]
    const restored = parseLedger(JSON.stringify([card]))[0]
    expect(restored.freeze?.frozenBy).toBe('session-source')
    expect(restored.executions[0].initiatedBy).toBe('session-claimer')
    expect(restored.executions[0].frozenAt).toBe(NOW - 1000)
    expect(restored.executions[0].frozenBy).toBe('session-source')
  })
})

describe('controller claim initiator (issue #6)', () => {
  it('passes the current session id as the run initiator to the transport', async () => {
    const initial = freezeCard()
    const initiators: Array<string | undefined> = []
    const running: TaskRecord = { ...initial, status: 'running', executions: [{ id: 'e1', sessionId: undefined, startedAt: NOW, endedAt: undefined, result: undefined, error: undefined }] }
    const snapshot = (revision: number, tasks: readonly TaskRecord[]): TasksFlowSnapshot => ({
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION, revision, tasks: [...tasks],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-a' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    })
    const transport: TasksFlowTransport = {
      bootstrap: async () => snapshot(1, [initial]),
      state: async () => snapshot(1, [initial]),
      action: async (_action: TasksFlowAction, initiator?: string) => { initiators.push(initiator); return snapshot(2, [running]) },
      subscribe: () => () => undefined,
    }
    const sessions = {
      current: () => 'session-claimer',
      subscribe: () => () => {},
      open: () => {},
    }
    const controller = new BoardController({ store: new InMemoryTaskStore(), sessions, transport, now: () => NOW })
    controller.start()
    await controller.retryHostSync()
    await controller.runTask('card-1')
    expect(initiators).toEqual(['session-claimer'])
    controller.dispose()
  })
})
