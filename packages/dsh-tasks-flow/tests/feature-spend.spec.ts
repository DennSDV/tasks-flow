/**
 * What a feature cost: the tokens the feature and the cards inside it spent,
 * and the models those tokens came from.
 *
 * The counting lives in three places, and each has one rule: the board's spend
 * ledger remembers what every session it owns spent (a delegated child's
 * tokens are the session that delegated them), the core module adds the cards
 * of one feature up, and the Host publishes the result for the features only —
 * a task is a leaf and a bug stands alone, so neither has an inside to count.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { HostSpendLedger } from '../src/host-spend.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { aggregateFeatureSpend, aggregateFeatureSpends, type SessionSpend } from '../src/core/feature-spend.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
const NOW = new Date(2026, 7, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true })
})

function root(): string {
  const value = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-feature-spend-'))
  roots.push(value)
  return value
}

/** A card that ran in the given sessions. */
function card(id: string, overrides: Partial<TaskRecord> = {}, sessions: string[] = []): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id }, NOW, id),
    ...overrides,
    executions: sessions.map((sessionId, index) => ({
      id: `${id}-run-${index}`,
      sessionId,
      startedAt: NOW,
      endedAt: NOW + 1,
      result: 'succeeded' as const,
      error: undefined,
    })),
  }
}

/** A gateway that answers every session call immediately, so nothing waits. */
function idleGateway(): TypertGateway {
  const invoke = vi.fn(async (request: { namespace: string; method: string }) => {
    if (request.namespace !== 'session') return { items: [] }
    if (request.method === 'create') return { sessionId: 'session-1' }
    if (request.method === 'rename') return { title: 'card', seq: 1 }
    if (request.method === 'prompt') return { accepted: true }
    return { items: [] }
  })
  const stream = vi.fn(async () => ({ async *[Symbol.asyncIterator]() {} }))
  return { invoke, stream } as unknown as TypertGateway
}

/** One model call as the session event stream reports it. */function modelCall(inputTokens: number, outputTokens: number, model?: string): { type: string; data: unknown } {
  return {
    type: 'assistant/message',
    data: {
      usage: { inputTokens, outputTokens },
      ...(model === undefined ? {} : { message: { source: { kind: 'model', provider: 'deepseek', model } } }),
    },
  }
}

describe('what one feature cost', () => {
  it('operator sees the tokens of the feature and of every card inside it counted together', () => {
    // Given a feature with one task inside it, each with its own session
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', { tokens: 100, models: ['deepseek-chat'] }],
      ['session-task', { tokens: 250, models: ['deepseek-reasoner'] }],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], spend, 'feature')

    // Then the total is the feature's own spend plus the spend of the card inside it
    expect(report?.tokens).toBe(350)
    // And both models are named
    expect(report?.models).toEqual(['deepseek-chat', 'deepseek-reasoner'])
    // And every card of the feature has its own row, the feature first
    expect(report?.cards.map(row => [row.id, row.tokens])).toEqual([['feature', 100], ['task', 250]])
  })

  it('operator sees a card that never ran counted as zero', () => {
    // Given a feature with a task inside it that never ran
    const feature = card('feature', { type: 'feature' })
    const task = card('task', { type: 'task', parentId: 'feature' })

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], new Map(), 'feature')

    // Then the total is zero and the card is still listed
    expect(report?.tokens).toBe(0)
    expect(report?.models).toEqual([])
    expect(report?.cards).toHaveLength(2)
  })

  it('operator sees a session two cards share counted once', () => {
    // Given a feature and a task inside it that ran in the same session
    const feature = card('feature', { type: 'feature' }, ['shared'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['shared'])
    const spend = new Map<string, SessionSpend>([['shared', { tokens: 400, models: ['deepseek-chat'] }]])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], spend, 'feature')

    // Then the shared session is charged once, not twice
    expect(report?.tokens).toBe(400)
  })

  it('operator sees a task and a bug counted nowhere', () => {
    // Given a task card and a bug card, each with its own session
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const bug = card('bug', { type: 'bug' }, ['session-bug'])
    const spend = new Map<string, SessionSpend>([
      ['session-task', { tokens: 100, models: ['deepseek-chat'] }],
      ['session-bug', { tokens: 200, models: ['deepseek-chat'] }],
    ])

    // When the board counts every card
    const reports = aggregateFeatureSpends([task, bug], spend)

    // Then no report is published for either of them
    expect(reports).toEqual({})
    expect(aggregateFeatureSpend([task, bug], spend, 'task')).toBeUndefined()
    expect(aggregateFeatureSpend([task, bug], spend, 'bug')).toBeUndefined()
  })

  it('operator sees the cards of a feature counted whatever their depth', () => {
    // Given a feature, a task inside it, and a card inside that task
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const inner = card('inner', { type: 'task', parentId: 'task' }, ['session-inner'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', { tokens: 10, models: [] }],
      ['session-task', { tokens: 20, models: [] }],
      ['session-inner', { tokens: 30, models: [] }],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task, inner], spend, 'feature')

    // Then every card below it counts
    expect(report?.tokens).toBe(60)
    expect(report?.cards).toHaveLength(3)
  })
})

describe('what the Host publishes', () => {
  it('operator sees the snapshot carry the spend of the features only', () => {
    // Given a board with a feature, a task inside it and a bug
    const ledger = new HostTaskLedger(root(), () => NOW)
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'source',
      tasks: [
        card('feature', { type: 'feature' }, ['session-feature']),
        card('task', { type: 'task', parentId: 'feature' }, ['session-task']),
        card('bug', { type: 'bug' }, ['session-bug']),
      ],
    })
    const service = new TasksFlowHostService(idleGateway(), {
      ledger,
      now: () => NOW,
      sessionSpend: () => new Map<string, SessionSpend>([
        ['session-feature', { tokens: 100, models: ['deepseek-chat'] }],
        ['session-task', { tokens: 250, models: ['deepseek-chat'] }],
        ['session-bug', { tokens: 900, models: ['deepseek-chat'] }],
      ]),
    })

    // When the board publishes its snapshot
    const snapshot = service.snapshot()

    // Then only the feature carries a report, and it counts the card inside it
    expect(Object.keys(snapshot.featureSpend ?? {})).toEqual(['feature'])
    expect(snapshot.featureSpend?.feature?.tokens).toBe(350)
    service.dispose()
  })
})

describe('what one board session spent', () => {
  it('operator sees the tokens and the model of a board session remembered', () => {
    // Given a board that opened one session
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When that session reports a model call
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat'))

    // Then the session's own spend carries the tokens and the model
    expect(ledger.sessionSpend().get('board-session')).toEqual({ tokens: 1_000, models: ['deepseek-chat'] })
    ledger.dispose()
  })

  it('operator sees the tokens of a delegated child charged to the session that delegated them', () => {
    // Given a board session and the subagent child it delegated into
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')
    const child = { id: 'child-session', header: { origin: 'subagent', parentSession: 'board-session' } }

    // When the child reports a model call
    ledger.observe(child, modelCall(300, 100, 'deepseek-chat'))

    // Then the board session pays for it, and the child keeps nothing of its own
    expect(ledger.sessionSpend().get('board-session')).toEqual({ tokens: 400, models: ['deepseek-chat'] })
    expect(ledger.sessionSpend().get('child-session')).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees the session spend survive a restart of the host', () => {
    // Given a board that counted a call and wrote its ledger to the disk
    const dir = root()
    const first = new HostSpendLedger({ dir, now: () => NOW })
    first.adoptSession('board-session')
    first.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat'))
    first.flush()
    first.dispose()

    // When the host starts again and reads the same ledger
    const second = new HostSpendLedger({ dir, now: () => NOW })
    // Then the session still reads as spent, by the same model
    expect(second.sessionSpend().get('board-session')).toEqual({ tokens: 1_000, models: ['deepseek-chat'] })
    second.dispose()
  })
})
