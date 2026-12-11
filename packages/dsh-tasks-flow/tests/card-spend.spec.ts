/**
 * What a card that stands alone cost.
 *
 * A research card and an experiment card own nothing, so there is no inside to
 * add up — but their own runs spend tokens, and until those tokens were
 * counted in the card a board could spend a whole model's quota on a question
 * and show nothing for it.
 *
 * The feature summary is a different question and stays what it was: a total
 * per feature, features only. The summary across the whole board is assembled
 * at the level of the project, which is a separate piece of work.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { aggregateCardSpend, aggregateCardSpends } from '../src/core/card-spend.ts'
import type { SessionSpend, SpendKinds } from '../src/core/feature-spend.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
const NOW = new Date(2026, 7, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true })
})

/**
 * A fresh directory the board under test may write into.
 * @returns the directory path.
 */
function root(): string {
  const value = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-card-spend-'))
  roots.push(value)
  return value
}

/**
 * A card that ran in the given sessions.
 * @param id - the card id.
 * @param overrides - the fields the card states.
 * @param sessions - the sessions the card ran in.
 * @returns the card.
 */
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

/**
 * The split of one set of tokens.
 * @param input - tokens read as input.
 * @param output - tokens written as output.
 * @param cache - tokens read from and written to the cache.
 * @returns the split.
 */
function kinds(input: number, output: number, cache = 0): SpendKinds {
  return { input, output, cache }
}

/**
 * What one session spent, as the core module reads it.
 * @param input - tokens read as input.
 * @param output - tokens written as output.
 * @param models - what each model spent.
 * @returns the session's spend.
 */
function sessionSpend(
  input: number,
  output: number,
  models: Record<string, { tokens: number; kinds: SpendKinds }>,
): SessionSpend {
  return {
    tokens: input + output,
    kinds: kinds(input, output),
    models: Object.fromEntries(
      Object.entries(models).map(([model, spend]) => [model, { ...spend, timeMs: 0 }]),
    ),
    timeMs: 0,
  }
}

/**
 * A gateway that answers every session call immediately, so nothing waits.
 * @returns the gateway.
 */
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

describe('what a card that stands alone cost', () => {
  it('operator sees the tokens a research card spent counted in the card', () => {
    // Given a research card that ran in one session
    const research = card('research', { type: 'research' }, ['session-research'])
    const spend = new Map<string, SessionSpend>([
      ['session-research', sessionSpend(300, 100, { 'deepseek-chat': { tokens: 400, kinds: kinds(300, 100) } })],
    ])

    // When the card is added up
    const report = aggregateCardSpend([research], spend, 'research')

    // Then its own runs count, split by the model that spent them
    expect(report?.tokens).toBe(400)
    expect(report?.models.map(entry => entry.model)).toEqual(['deepseek-chat'])
  })

  it('operator sees an experiment card counted in the card', () => {
    // Given an experiment card that ran in two sessions
    const experiment = card('experiment', { type: 'experiment' }, ['session-one', 'session-two'])
    const spend = new Map<string, SessionSpend>([
      ['session-one', sessionSpend(100, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
      ['session-two', sessionSpend(50, 0, { 'deepseek-chat': { tokens: 50, kinds: kinds(50, 0) } })],
    ])

    // When the board counts every card
    const reports = aggregateCardSpends([experiment], spend)

    // Then the card carries the total of its own runs
    expect(reports.experiment?.tokens).toBe(150)
  })

  it('operator sees a feature and a task counted nowhere in the card summary', () => {
    // Given a feature, a task inside it and a bug, each with its own session
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const bug = card('bug', { type: 'bug' }, ['session-bug'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(100, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
      ['session-task', sessionSpend(200, 0, { 'deepseek-chat': { tokens: 200, kinds: kinds(200, 0) } })],
      ['session-bug', sessionSpend(300, 0, { 'deepseek-chat': { tokens: 300, kinds: kinds(300, 0) } })],
    ])

    // When the board counts every card
    const reports = aggregateCardSpends([feature, task, bug], spend)

    // Then none of them is counted in itself: a feature counts itself and the
    // cards inside it, and a task is counted inside its feature
    expect(reports).toEqual({})
    expect(aggregateCardSpend([feature, task, bug], spend, 'task')).toBeUndefined()
  })
})

describe('what the Host publishes', () => {
  it('operator sees the snapshot carry the spend of the cards that stand alone', () => {
    // Given a board with a feature, a research card and an experiment card
    const ledger = new HostTaskLedger(root(), () => NOW)
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'source',
      tasks: [
        card('feature', { type: 'feature' }, ['session-feature']),
        card('research', { type: 'research' }, ['session-research']),
        card('experiment', { type: 'experiment' }, ['session-experiment']),
      ],
    })
    const service = new TasksFlowHostService(idleGateway(), {
      ledger,
      now: () => NOW,
      sessionSpend: () => new Map<string, SessionSpend>([
        ['session-feature', sessionSpend(100, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
        ['session-research', sessionSpend(400, 0, { 'deepseek-chat': { tokens: 400, kinds: kinds(400, 0) } })],
        ['session-experiment', sessionSpend(700, 0, { 'deepseek-chat': { tokens: 700, kinds: kinds(700, 0) } })],
      ]),
    })

    // When the board publishes its snapshot
    const snapshot = service.snapshot()

    // Then the feature summary is what it was — the feature only — and the
    // cards that stand alone carry their own spend
    expect(Object.keys(snapshot.featureSpend ?? {})).toEqual(['feature'])
    expect(Object.keys(snapshot.cardSpend ?? {})).toEqual(['research', 'experiment'])
    expect(snapshot.cardSpend?.research?.tokens).toBe(400)
    expect(snapshot.cardSpend?.experiment?.tokens).toBe(700)
    service.dispose()
  })
})
