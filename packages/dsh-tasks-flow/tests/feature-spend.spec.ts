/**
 * What a feature cost: the tokens the feature and the cards inside it spent,
 * and the models those tokens came from — and how long those models worked.
 *
 * The counting lives in three places, and each has one rule: the board's spend
 * ledger remembers what every session it owns spent (a delegated child's
 * tokens are the session that delegated them), the core module adds the cards
 * of one feature up into ONE total split by the model that spent it, and the
 * Host publishes the result for the features only — a task is a leaf and a bug
 * stands alone, so neither has an inside to count.
 *
 * Every number is also split by what the tokens were spent on: the input the
 * model read, the output it wrote, and the cache.
 *
 * The time the models worked is counted the same way: the whole feature's
 * time in one number, and the time of each model beside its own share of the
 * tokens.
 *
 * The ledger also recovers what past card runs spent from the sessions' own
 * history: without that recovery a feature built before the ledger existed
 * reads as free, which is the "everything shows zero" symptom.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { HostSpendLedger } from '../src/host-spend.ts'
import { recoverBoardSpend } from '../src/host-spend-recovery.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import {
  aggregateFeatureSpend,
  aggregateFeatureSpends,
  type SessionSpend,
  type SpendKinds,
} from '../src/core/feature-spend.ts'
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

/** The split of one set of tokens. */
function kinds(input: number, output: number, cache = 0): SpendKinds {
  return { input, output, cache }
}

/**
 * What one session spent, as the core module reads it.
 * @param input - tokens read as input.
 * @param output - tokens written as output.
 * @param models - what each model spent, with its own split.
 * @param cache - tokens read from and written to the cache.
 * @returns the session's spend.
 */
function sessionSpend(
  input: number,
  output: number,
  models: Record<string, { tokens: number; kinds: SpendKinds; timeMs?: number }>,
  cache = 0,
  timeMs = 0,
): SessionSpend {
  const total = input + output + cache
  const withTime = Object.fromEntries(
    Object.entries(models).map(([model, spend]) => [model, { ...spend, timeMs: spend.timeMs ?? 0 }]),
  )
  return { tokens: total, kinds: kinds(input, output, cache), models: withTime, timeMs }
}

/** One model call as the session event stream reports it. */
function modelCall(
  inputTokens: number,
  outputTokens: number,
  model?: string,
  seq?: number,
  cacheTokens = 0,
  time?: number,
): { type: string; seq?: number; time?: number; data: unknown } {
  return {
    type: 'assistant/message',
    ...(seq === undefined ? {} : { seq }),
    ...(time === undefined ? {} : { time }),
    data: {
      usage: { inputTokens, outputTokens, cacheReadTokens: cacheTokens },
      ...(model === undefined ? {} : { message: { source: { kind: 'model', provider: 'deepseek', model } } }),
    },
  }
}

/**
 * Write a session's own log, the way the host's session store keeps it.
 * @param store - the session store root.
 * @param sessionId - the session the log belongs to.
 * @param calls - the model calls the log reports.
 * @param header - the session header's own fields.
 * @param gapMs - how long one model call took, the clock the log carries.
 */
function writeSessionLog(
  store: string,
  sessionId: string,
  calls: readonly { inputTokens: number; outputTokens: number; model?: string; cacheTokens?: number }[],
  header: Record<string, unknown> = {},
  gapMs = 1_000,
): void {
  const dir = join(store, 'workspace', sessionId)
  mkdirSync(dir, { recursive: true })
  const lines: string[] = [JSON.stringify({ type: 'session', version: 4, id: sessionId, createdAt: NOW, ...header })]
  // The request that names the route the session runs on. It is also the
  // moment the first model call was asked for.
  lines.push(JSON.stringify({
    type: 'request/header',
    seq: 1,
    time: NOW,
    data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } } },
  }))
  calls.forEach((call, index) => {
    lines.push(JSON.stringify({
      type: 'assistant/message',
      seq: index + 2,
      time: NOW + (index + 1) * gapMs,
      data: {
        usage: {
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          cacheReadTokens: call.cacheTokens ?? 0,
        },
        ...(call.model === undefined ? {} : { message: { source: { kind: 'model', provider: 'deepseek', model: call.model } } }),
      },
    }))
  })
  writeFileSync(join(dir, 'session.v4.jsonl'), `${lines.join('\n')}\n`, 'utf8')
}

describe('what one feature cost', () => {
  it('operator sees one total for the whole feature, split by the model that spent it', () => {
    // Given a feature with one task inside it, each with its own session
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(60, 40, { 'deepseek/deepseek-chat': { tokens: 100, kinds: kinds(60, 40) } })],
      ['session-task', sessionSpend(150, 100, { 'deepseek/deepseek-reasoner': { tokens: 250, kinds: kinds(150, 100) } })],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], spend, 'feature')

    // Then the total is the feature's own spend plus the spend of the card inside it
    expect(report?.tokens).toBe(350)
    // And the split names every model with the tokens it spent
    expect(report?.models).toEqual([
      { model: 'deepseek-reasoner', provider: 'deepseek', tokens: 250, kinds: kinds(150, 100), timeMs: 0 },
      { model: 'deepseek-chat', provider: 'deepseek', tokens: 100, kinds: kinds(60, 40), timeMs: 0 },
    ])
  })

  it('operator sees the tokens split by input, cache and output', () => {
    // Given a feature whose sessions spent input, cache and output tokens
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(
        100,
        50,
        { 'deepseek-chat': { tokens: 200, kinds: kinds(100, 50, 50) } },
        50,
      )],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature], spend, 'feature')

    // Then the total says how much was spent and how it splits
    expect(report?.tokens).toBe(200)
    expect(report?.kinds).toEqual(kinds(100, 50, 50))
    // And the model's own row carries the same split
    expect(report?.models[0].kinds).toEqual(kinds(100, 50, 50))
  })

  it('operator sees the biggest model share read first', () => {
    // Given one feature whose sessions spent tokens on two models
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(300, 0, {
        small: { tokens: 100, kinds: kinds(100, 0) },
        big: { tokens: 200, kinds: kinds(200, 0) },
      })],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature], spend, 'feature')

    // Then the bigger share reads first
    expect(report?.models.map(entry => entry.model)).toEqual(['big', 'small'])
  })

  it('operator sees the tokens of a call with no model named kept apart', () => {
    // Given a session that spent tokens without naming the model that spent them
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(120, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature], spend, 'feature')

    // Then the total counts them and the unattributed ones are named apart
    expect(report?.tokens).toBe(120)
    expect(report?.unattributedTokens).toBe(20)
    expect(report?.unattributedKinds).toEqual(kinds(20, 0, 0))
  })

  it('operator sees a card that never ran counted as zero', () => {
    // Given a feature with a task inside it that never ran
    const feature = card('feature', { type: 'feature' })
    const task = card('task', { type: 'task', parentId: 'feature' })

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], new Map(), 'feature')

    // Then the total is zero and no model is named
    expect(report?.tokens).toBe(0)
    expect(report?.models).toEqual([])
  })

  it('operator sees the time the models worked, and the time each model worked', () => {
    // Given a feature with a task inside it, each with its own session
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['session-task'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(
        60,
        40,
        { 'deepseek/deepseek-chat': { tokens: 100, kinds: kinds(60, 40), timeMs: 60_000 } },
        0,
        60_000,
      )],
      ['session-task', sessionSpend(
        150,
        100,
        { 'deepseek/deepseek-reasoner': { tokens: 250, kinds: kinds(150, 100), timeMs: 30_000 } },
        0,
        30_000,
      )],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task], spend, 'feature')

    // Then the whole feature's time is one number
    expect(report?.timeMs).toBe(90_000)
    // And every model carries the time it worked itself
    expect(report?.models.map(entry => [entry.model, entry.timeMs])).toEqual([
      ['deepseek-reasoner', 30_000],
      ['deepseek-chat', 60_000],
    ])
  })

  it('operator sees the time of a call that names no model kept apart', () => {
    // Given a session that worked without naming the model that worked
    const feature = card('feature', { type: 'feature' }, ['session-feature'])
    const spend = new Map<string, SessionSpend>([
      ['session-feature', sessionSpend(
        120,
        0,
        { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0), timeMs: 40_000 } },
        0,
        60_000,
      )],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature], spend, 'feature')

    // Then the whole time counts and the time of no named model is named apart
    expect(report?.timeMs).toBe(60_000)
    expect(report?.unattributedTimeMs).toBe(20_000)
  })

  it('operator sees a session two cards share counted once', () => {
    // Given a feature and a task inside it that ran in the same session
    const feature = card('feature', { type: 'feature' }, ['shared'])
    const task = card('task', { type: 'task', parentId: 'feature' }, ['shared'])
    const spend = new Map<string, SessionSpend>([
      ['shared', sessionSpend(400, 0, { 'deepseek-chat': { tokens: 400, kinds: kinds(400, 0) } })],
    ])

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
      ['session-task', sessionSpend(100, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
      ['session-bug', sessionSpend(200, 0, { 'deepseek-chat': { tokens: 200, kinds: kinds(200, 0) } })],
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
      ['session-feature', sessionSpend(10, 0, {})],
      ['session-task', sessionSpend(20, 0, {})],
      ['session-inner', sessionSpend(30, 0, {})],
    ])

    // When the feature is added up
    const report = aggregateFeatureSpend([feature, task, inner], spend, 'feature')

    // Then every card below it counts
    expect(report?.tokens).toBe(60)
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
        ['session-feature', sessionSpend(100, 0, { 'deepseek-chat': { tokens: 100, kinds: kinds(100, 0) } })],
        ['session-task', sessionSpend(250, 0, { 'deepseek-chat': { tokens: 250, kinds: kinds(250, 0) } })],
        ['session-bug', sessionSpend(900, 0, { 'deepseek-chat': { tokens: 900, kinds: kinds(900, 0) } })],
      ]),
      spendRevision: () => 7,
    })

    // When the board publishes its snapshot
    const snapshot = service.snapshot()

    // Then only the feature carries a report, and it counts the card inside it
    expect(Object.keys(snapshot.featureSpend ?? {})).toEqual(['feature'])
    expect(snapshot.featureSpend?.feature?.tokens).toBe(350)
    // And the spend's revision travels with it
    expect(snapshot.spendRevision).toBe(7)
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

    // Then the session's own spend carries the tokens and the model's share
    expect(ledger.sessionSpend().get('board-session')).toEqual({
      tokens: 1_000,
      kinds: kinds(600, 400),
      models: { 'deepseek/deepseek-chat': { tokens: 1_000, kinds: kinds(600, 400), timeMs: 0 } },
      timeMs: 0,
    })
    ledger.dispose()
  })

  it('operator sees the cache tokens counted apart from input and output', () => {
    // Given a board session whose call read the cache
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When that session reports a model call with cache tokens
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat', 1, 900))

    // Then the cache is its own bucket, not part of the input
    expect(ledger.sessionSpend().get('board-session')).toEqual({
      tokens: 1_900,
      kinds: kinds(600, 400, 900),
      models: { 'deepseek/deepseek-chat': { tokens: 1_900, kinds: kinds(600, 400, 900), timeMs: 0 } },
      timeMs: 0,
      seq: 1,
    })
    ledger.dispose()
  })

  it('operator sees two models of one session counted apart', () => {
    // Given a board session that ran on two models
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the session reports one call per model
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat', 1))
    ledger.observe({ id: 'board-session' }, modelCall(100, 50, 'deepseek-reasoner', 2))

    // Then each model carries its own share of the tokens
    expect(ledger.sessionSpend().get('board-session')).toEqual({
      tokens: 1_150,
      kinds: kinds(700, 450),
      models: {
        'deepseek/deepseek-chat': { tokens: 1_000, kinds: kinds(600, 400), timeMs: 0 },
        'deepseek/deepseek-reasoner': { tokens: 150, kinds: kinds(100, 50), timeMs: 0 },
      },
      timeMs: 0,
      seq: 2,
    })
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
    expect(ledger.sessionSpend().get('board-session')).toEqual({
      tokens: 400,
      kinds: kinds(300, 100),
      models: { 'deepseek/deepseek-chat': { tokens: 400, kinds: kinds(300, 100), timeMs: 0 } },
      timeMs: 0,
    })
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
    expect(second.sessionSpend().get('board-session')).toEqual({
      tokens: 1_000,
      kinds: kinds(600, 400),
      models: { 'deepseek/deepseek-chat': { tokens: 1_000, kinds: kinds(600, 400), timeMs: 0 } },
      timeMs: 0,
    })
    second.dispose()
  })

  it('operator sees the time a model call took remembered', () => {
    // Given a board session whose request named the route it runs on
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')
    ledger.observe({ id: 'board-session' }, {
      type: 'request/header',
      seq: 1,
      time: NOW,
      data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } } },
    })

    // When the session reports a model call three seconds later
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat', 2, 0, NOW + 3_000))

    // Then the session carries the time the model worked
    expect(ledger.sessionSpend().get('board-session')?.timeMs).toBe(3_000)
    expect(ledger.sessionSpend().get('board-session')?.models['deepseek/deepseek-chat'].timeMs).toBe(3_000)
    ledger.dispose()
  })

  it('operator sees an idle session read as no work of its own', () => {
    // Given a board session whose request named the route it runs on
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')
    ledger.observe({ id: 'board-session' }, {
      type: 'request/header',
      seq: 1,
      time: NOW,
      data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } } },
    })

    // When the session reports a model call hours later: the session was idle
    // in between, and no model worked that whole time
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat', 2, 0, NOW + 5 * 60 * 60 * 1000))

    // Then the tokens are counted and the idle time is not
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_000)
    expect(ledger.sessionSpend().get('board-session')?.timeMs).toBe(0)
    ledger.dispose()
  })
})

describe('what the board recovers from the sessions own history', () => {
  it('operator sees a feature that ran before this host read as spent, not as free', async () => {
    // Given a board session whose own log says what it spent before the host
    // was watching, and a ledger that never saw the call
    const store = root()
    writeSessionLog(store, 'board-session', [
      { inputTokens: 600, outputTokens: 400, model: 'deepseek-chat', cacheTokens: 50 },
      { inputTokens: 100, outputTokens: 50, model: 'deepseek-reasoner' },
    ])
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the board recovers the spend from the session's own history
    const outcome = await recoverBoardSpend(ledger, ['board-session'], { root: store })

    // Then the session reads as spent, split by the models that spent it
    expect(outcome.recovered).toBe(1)
    expect(ledger.sessionSpend().get('board-session')).toEqual({
      tokens: 1_200,
      kinds: kinds(700, 450, 50),
      models: {
        'deepseek/deepseek-chat': { tokens: 1_050, kinds: kinds(600, 400, 50), timeMs: 1_000 },
        'deepseek/deepseek-reasoner': { tokens: 150, kinds: kinds(100, 50), timeMs: 1_000 },
      },
      timeMs: 2_000,
      seq: 3,
    })
    ledger.dispose()
  })

  it('operator sees a delegated child read as the work of the session that delegated it', async () => {
    // Given a board session and a subagent child, each with its own log
    const store = root()
    writeSessionLog(store, 'board-session', [{ inputTokens: 600, outputTokens: 400, model: 'deepseek-chat' }])
    writeSessionLog(store, 'child-session', [{ inputTokens: 300, outputTokens: 100, model: 'deepseek-chat' }], {
      origin: 'subagent',
      parentSession: 'board-session',
    })
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the board recovers the spend from the sessions' own history
    await recoverBoardSpend(ledger, ['board-session'], { root: store })

    // Then the parent session carries its own spend and the child's
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_400)
    expect(ledger.sessionSpend().get('child-session')).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees a live call after a recovered reading counted once, not twice', async () => {
    // Given a session whose history was already read, up to its second event
    const store = root()
    writeSessionLog(store, 'board-session', [
      { inputTokens: 600, outputTokens: 400, model: 'deepseek-chat' },
      { inputTokens: 100, outputTokens: 50, model: 'deepseek-chat' },
    ])
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')
    await recoverBoardSpend(ledger, ['board-session'], { root: store })

    // When the live stream delivers the event the reading already covers, and
    // then the next one
    ledger.observe({ id: 'board-session' }, modelCall(600, 400, 'deepseek-chat', 1))
    ledger.observe({ id: 'board-session' }, modelCall(10, 5, 'deepseek-chat', 4))

    // Then the covered event is not counted twice and the new one is
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_165)
    ledger.dispose()
  })

  it('operator sees a session with no readable history counted as nothing rather than guessed', async () => {
    // Given a ledger that knows a session the store does not hold
    const store = root()
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('missing-session')

    // When the board tries to recover it
    const outcome = await recoverBoardSpend(ledger, ['missing-session'], { root: store })

    // Then the session stays uncounted and the pass says so
    expect(outcome).toEqual({ recovered: 0, unreadable: 1 })
    expect(ledger.sessionSpend().get('missing-session')).toBeUndefined()
    ledger.dispose()
  })

  it('operator sees a reading written before the split read again rather than reported as zero', () => {
    // Given a ledger file written before the input / cache / output split
    // existed: the session has a total, a model share and a cut, but no split
    const dir = root()
    writeFileSync(join(dir, 'spend-ledger.json'), JSON.stringify({
      version: 3,
      days: {},
      sessions: ['board-session'],
      sessionTotals: {
        'board-session': { tokens: 1_000, models: { 'deepseek-chat': 1_000 }, seq: 4 },
      },
    }))

    // When the ledger reads that file
    const ledger = new HostSpendLedger({ dir, now: () => NOW })

    // Then the session is pending a fresh reading, so the split is read from
    // the log instead of being reported as zero
    expect(ledger.pendingSessions()).toEqual(['board-session'])
    ledger.dispose()
  })

  it('operator sees a reading written before the routes were named read again', () => {
    // Given a ledger file written before a call was filed under its route
    const dir = root()
    writeFileSync(join(dir, 'spend-ledger.json'), JSON.stringify({
      version: 4,
      days: {},
      sessions: ['board-session'],
      sessionTotals: {
        'board-session': {
          tokens: 1_000,
          kinds: { input: 600, output: 400, cache: 0 },
          models: { 'deepseek-chat': { tokens: 1_000, kinds: { input: 600, output: 400, cache: 0 } } },
          seq: 4,
        },
      },
    }))

    // When the ledger reads that file
    const ledger = new HostSpendLedger({ dir, now: () => NOW })

    // Then the reading is pending a fresh one, and the tokens it really spent
    // are kept until that read settles
    expect(ledger.pendingSessions()).toEqual(['board-session'])
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_000)
    ledger.dispose()
  })
})

describe('which model a call is filed under', () => {
  it('operator sees a call that names no model filed under the route the request named', () => {
    // Given a board session whose request named the route it runs on
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')
    ledger.observe({ id: 'board-session' }, {
      type: 'request/header',
      seq: 1,
      data: { header: { config: { provider: 'minimax-subscription', model: 'MiniMax-M3.1-Flash' } } },
    })

    // When the session reports a call that names no model of its own
    ledger.observe({ id: 'board-session' }, {
      type: 'assistant/message',
      seq: 2,
      data: { usage: { inputTokens: 600, outputTokens: 400 } },
    })

    // Then the call is filed under the route the session runs on
    expect(ledger.sessionSpend().get('board-session')?.models).toEqual({
      'minimax-subscription/MiniMax-M3.1-Flash': { tokens: 1_000, kinds: kinds(600, 400), timeMs: 0 },
    })
    ledger.dispose()
  })

  it('operator sees a call that names no model and no route counted apart', () => {
    // Given a board session that names no route at all
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the session reports a call with no model of its own
    ledger.observe({ id: 'board-session' }, {
      type: 'assistant/message',
      seq: 1,
      data: { usage: { inputTokens: 600, outputTokens: 400 } },
    })

    // Then the tokens are counted but belong to no model
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_000)
    expect(ledger.sessionSpend().get('board-session')?.models).toEqual({})
    ledger.dispose()
  })
})

describe('the history a forked session inherited', () => {
  /**
   * Write a log whose first call belongs to the history the session inherited
   * and whose later call is its own work.
   * @param store - the session store root.
   * @param sessionId - the session the log belongs to.
   * @param inherited - whether the marker says the history was inherited.
   */
  function writeForkedLog(store: string, sessionId: string, inherited: boolean): void {
    const dir = join(store, 'workspace', sessionId)
    mkdirSync(dir, { recursive: true })
    const lines: string[] = [JSON.stringify({ type: 'session', version: 4, id: sessionId, createdAt: NOW })]
    lines.push(JSON.stringify({
      type: 'request/header',
      seq: 1,
      time: NOW,
      data: { header: { config: { provider: 'deepseek', model: 'deepseek-chat' } } },
    }))
    lines.push(JSON.stringify({
      type: 'assistant/message',
      seq: 2,
      time: NOW + 1_000,
      data: {
        usage: { inputTokens: 500, outputTokens: 500 },
        message: { source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' } },
      },
    }))
    lines.push(JSON.stringify({
      type: 'session/end-seed',
      seq: 3,
      time: NOW + 2_000,
      data: inherited ? { inherited: true } : {},
    }))
    lines.push(JSON.stringify({
      type: 'assistant/message',
      seq: 4,
      time: NOW + 3_000,
      data: {
        usage: { inputTokens: 100, outputTokens: 100 },
        message: { source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' } },
      },
    }))
    writeFileSync(join(dir, 'session.v4.jsonl'), `${lines.join('\n')}\n`, 'utf8')
  }

  it('operator sees the history a forked session inherited left to the session it came from', async () => {
    // Given a session whose log says the history before the marker was inherited
    const store = root()
    writeForkedLog(store, 'board-session', true)
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the board recovers the spend from that log
    await recoverBoardSpend(ledger, ['board-session'], { root: store })

    // Then only the session's own work is charged to it, time included
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(200)
    expect(ledger.sessionSpend().get('board-session')?.timeMs).toBe(1_000)
    ledger.dispose()
  })

  it('operator sees a plain end-of-seed marker change nothing', async () => {
    // Given a session whose log carries a plain marker of the same type
    const store = root()
    writeForkedLog(store, 'board-session', false)
    const ledger = new HostSpendLedger({ dir: root(), now: () => NOW })
    ledger.adoptSession('board-session')

    // When the board recovers the spend from that log
    await recoverBoardSpend(ledger, ['board-session'], { root: store })

    // Then the whole log is charged to the session
    expect(ledger.sessionSpend().get('board-session')?.tokens).toBe(1_200)
    expect(ledger.sessionSpend().get('board-session')?.timeMs).toBe(2_000)
    ledger.dispose()
  })
})
