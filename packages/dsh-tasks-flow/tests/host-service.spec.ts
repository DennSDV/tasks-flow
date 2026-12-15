import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService, installStreamErrorGuards, safeConsoleError } from '../src/host-service.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import type { TestInfraProbeResult } from '../src/host/test-infra.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { createTask, EXECUTION_HISTORY_LIMIT, startExecution, withSchedule, type TaskRecord } from '../src/core/tasks.ts'
import { humanPhaseOf, lastRunUnfinished } from '../src/core/card-phase.ts'
import { cardOutcome } from '../src/client/board/card-view.ts'
import { CARD_PROJECT_REQUIRED } from '../src/core/card-project.ts'
import { LEGACY_AGENT_TEAMS_REASON, TASKS_FLOW_PRESET_ID } from '../src/core/subtask.ts'
import { fixtureWorkspaces } from './workspace-fixture.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

type GatewayRequest = {
  namespace: string
  method: string
  args: Record<string, unknown>
  signal?: AbortSignal
}

type GatewayHandler = (request: GatewayRequest) => unknown | Promise<unknown>
type FollowHandler = (request: GatewayRequest) => AsyncIterable<unknown> | Promise<AsyncIterable<unknown>>

function emptyStream(): AsyncIterable<unknown> {
  return { async *[Symbol.asyncIterator]() {} }
}

function makeGateway(handler: GatewayHandler, follow?: FollowHandler) {
  const invoke = vi.fn(async (request: GatewayRequest) => handler(request))
  const stream = vi.fn(async (request: GatewayRequest) => follow === undefined ? emptyStream() : follow(request))
  const gateway = { invoke, stream } as unknown as TypertGateway
  return { gateway, invoke, stream }
}

function sessionEvent(type: string, seq: number, time: number, data: unknown) {
  return { type: 'event' as const, event: { type, seq, time, data } }
}

function snapshot(records: readonly unknown[], cursor: number, hasMore: boolean) {
  return { type: 'snapshot' as const, header: {}, cursor, records, hasMore, projections: {} }
}

/**
 * Drain the fire-and-forget launch chain. The chain is gateway promises and
 * teammate spawns only, so flushing the microtask queue is deterministic and
 * needs no timer.
 */
async function flushLaunchChain(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
}

function root(): string {
  const value = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-service-'))
  roots.push(value)
  return value
}

afterEach(() => {
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true })
})

/**
 * A controllable Host timer face. The board arms exactly one schedule timer at
 * its next target, so a test reads the armed delay and fires that timer instead
 * of advancing real wall-clock time by a fixed heartbeat.
 * @returns the timer face plus the most recent schedule arming.
 */
function timerProbe() {
  let last: { callback: () => void; delay: number } | undefined
  const timers = {
    timeout(callback: () => void, delay: number): () => void {
      last = { callback, delay }
      return () => {}
    },
    interval(): () => void {
      return () => {}
    },
  }
  return {
    timers,
    /** Delay of the most recently armed schedule timer, in ms. */
    get delay(): number { return last?.delay ?? 0 },
    /** Fire the most recently armed schedule timer and flush its launch chain. */
    async trigger(): Promise<void> {
      const armed = last
      last = undefined
      armed?.callback()
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
    },
  }
}


describe('single-session runs', () => {
  /**
   * The gateway a launch needs: the agent-preset registry, one session create,
   * a rename, and the prompt. It records every create request and every prompt
   * so a test can read what the Host really asked for.
   */
  function launchGateway(options: { presets?: readonly string[] } = {}) {
    const presets = options.presets ?? [TASKS_FLOW_PRESET_ID]
    const prompts: Array<{ sessionId: string; text: string }> = []
    const creates: Array<{ workspaceId?: string; agentPreset?: string }> = []
    let created = 0
    const { gateway } = makeGateway(request => {
      if (request.namespace === 'agentPresets' && request.method === 'list') {
        return { presets: presets.map(id => ({ id })) }
      }
      if (request.namespace === 'session' && request.method === 'modelCatalog') return {}
      if (request.namespace !== 'session') throw new Error('unexpected namespace: ' + request.namespace)
      if (request.method === 'create') {
        created += 1
        creates.push(request.args.request as { workspaceId?: string; agentPreset?: string })
        return { sessionId: `session-${created}` }
      }
      if (request.method === 'rename') return { title: 'x', seq: 1 }
      if (request.method === 'prompt') {
        const args = request.args.request as { sessionId: string; content: Array<{ text: string }> }
        prompts.push({ sessionId: args.sessionId, text: args.content[0].text })
        return { accepted: true }
      }
      throw new Error('unexpected gateway call: ' + request.method)
    })
    return { gateway, prompts, creates }
  }

  function serviceFor(
    ledger: HostTaskLedger,
    gateway: ReturnType<typeof launchGateway>['gateway'],
    extra: { legacyAgentTeams?: () => boolean } = {},
  ): TasksFlowHostService {
    return new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: fixtureWorkspaces(),
      ...extra,
    })
  }

  /** A root with one unfinished subtask, seeded through the real create action. */
  function seedTree(ledger: HostTaskLedger, rootMode?: string): void {
    ledger.applyRequest('seed-root', {
      kind: 'create',
      id: 'root',
      input: { workspaceId: 'workspace-fixture', title: 'root', description: '', prompt: 'do it', ...(rootMode === undefined ? {} : { mode: rootMode }) },
    })
    ledger.applyRequest('seed-a', {
      kind: 'create', id: 'a', input: { workspaceId: 'workspace-fixture', title: 'collect carbon', description: '', prompt: 'collect', parentId: 'root' },
    })
  }

  it('user running a card opens one session for it and hands the subtasks to its agent', async () => {
    // Given a root with one unfinished subtask
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    const { gateway, prompts, creates } = launchGateway()
    const service = serviceFor(ledger, gateway)

    // When the user runs the parent
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then exactly one session was created, under the dispatcher preset
    expect(creates).toHaveLength(1)
    expect(creates[0].agentPreset).toBe(TASKS_FLOW_PRESET_ID)
    expect(prompts).toHaveLength(1)
    // ...and its prompt names the subtask card and how to dispatch it
    expect(prompts[0].text).toContain('collect carbon')
    expect(prompts[0].text).toContain('task a')
    expect(prompts[0].text).toContain('status todo')
    expect(prompts[0].text).toContain('subagent')
    expect(prompts[0].text).toContain("tasks_flow_manage({action:'record-external-outcome'")

    // The subtask got no execution of its own, and the card keeps its own pin
    const tasks = ledger.state().tasks
    expect(tasks.find(task => task.id === 'a')?.executions).toHaveLength(0)
    expect(tasks.find(task => task.id === 'a')?.status).toBe('todo')
    expect(tasks.find(task => task.id === 'root')?.mode).toBeUndefined()
    expect(tasks.find(task => task.id === 'root')?.executions.at(-1)?.sessionId).toBe('session-1')
    service.dispose()
  })

  it('user whose subtasks are all finished gets no dispatch section and no forced preset', async () => {
    // Given a root whose only subtask is already in the done column
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    ledger.applyRequest('finish-a', { kind: 'move', taskId: 'a', status: 'done' })
    const { gateway, prompts, creates } = launchGateway()
    const service = serviceFor(ledger, gateway)

    // When the user runs the parent
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then the run is the card's own plain execution: no forced preset and no
    // dispatch paragraph at all — only the card's own text and the launch
    // context every card-pressed run carries
    expect(creates[0].agentPreset).toBeUndefined()
    // The parent is a feature, and a feature carries no run prompt: the body
    // of the run is the card's own title.
    expect(prompts[0].text.startsWith('root')).toBe(true)
    expect(prompts[0].text).not.toContain('do it')
    expect(prompts[0].text).not.toContain('opens no session of its own for them')
    expect(prompts[0].text).toContain('This run was started from a task card of the tasks-flow plugin')
    expect(prompts[0].text).toContain('Task card id: root')
    service.dispose()
  })

  it('operator sees the forced preset override the card composition without rewriting it', async () => {
    // Given a root pinned to another preset that still has an unfinished subtask
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger, 'other')
    const { gateway, creates } = launchGateway({ presets: ['other', TASKS_FLOW_PRESET_ID] })
    const service = serviceFor(ledger, gateway)

    // When the user runs it
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then the execution session is composed from this board's own dispatcher
    // preset while the card's own pin is exactly what the user stored
    expect(creates[0].agentPreset).toBe(TASKS_FLOW_PRESET_ID)
    expect(ledger.state().tasks.find(task => task.id === 'root')?.mode).toBe('other')
    service.dispose()
  })

  it('user on a deployment without the dispatcher preset sees the run fail with a readable reason', async () => {
    // Given a deployment whose agent-preset registry does not serve this board's
    // dispatcher preset
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    const { gateway, prompts } = launchGateway({ presets: ['other'] })
    const service = serviceFor(ledger, gateway)

    // When the user runs the card
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then no session was prompted and the card carries the reason
    expect(prompts).toHaveLength(0)
    const rootCard = ledger.state().tasks.find(task => task.id === 'root')
    expect(rootCard?.status).toBe('running')
    expect(rootCard?.executions.at(-1)?.error).toContain(TASKS_FLOW_PRESET_ID)
    expect(rootCard?.executions.at(-1)?.error).toContain('unfinished subtasks')
    service.dispose()
  })

  it('user on a deployment that serves another board\'s preset alone still sees the run fail closed', async () => {
    // Given a deployment that serves the OTHER board's dispatcher preset, under
    // the id that board owns, and not this board's own preset
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    const { gateway, prompts, creates } = launchGateway({ presets: ['liangshen'] })
    const service = serviceFor(ledger, gateway)

    // When the user runs the card
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then no session is composed from the foreign preset: the run fails
    // closed on this board's own missing preset
    expect(prompts).toHaveLength(0)
    expect(creates).toHaveLength(0)
    const rootCard = ledger.state().tasks.find(task => task.id === 'root')
    expect(rootCard?.status).toBe('running')
    expect(rootCard?.executions.at(-1)?.error).toContain(TASKS_FLOW_PRESET_ID)
    service.dispose()
  })

  it('user on a legacy Agent Teams deployment sees the forced run fail closed before a session exists', async () => {
    // Given a root with one unfinished subtask, on a deployment that registers
    // the legacy team tool the dispatcher preset refuses to orchestrate beside
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    const { gateway, prompts, creates } = launchGateway()
    const service = serviceFor(ledger, gateway, { legacyAgentTeams: () => true })

    // When the user runs the parent
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then no session was created or prompted at all, and the card carries the
    // refusal the browser renders in the reader's own language
    expect(creates).toHaveLength(0)
    expect(prompts).toHaveLength(0)
    const rootCard = ledger.state().tasks.find(task => task.id === 'root')
    expect(rootCard?.status).toBe('running')
    expect(rootCard?.executions.at(-1)?.error).toBe(LEGACY_AGENT_TEAMS_REASON)
    service.dispose()
  })

  it('operator on that same legacy deployment still runs a card with no unfinished subtasks', async () => {
    // Given a root whose only subtask is already in the done column, so this run
    // is not forced under the dispatcher preset
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    ledger.applyRequest('finish-a', { kind: 'move', taskId: 'a', status: 'done' })
    const { gateway, creates } = launchGateway()
    const service = serviceFor(ledger, gateway, { legacyAgentTeams: () => true })

    // When the user runs it
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()

    // Then the run is the card's own plain execution: the compatibility probe
    // only refuses the runs it would otherwise force
    expect(creates).toHaveLength(1)
    expect(creates[0].agentPreset).toBeUndefined()
    expect(ledger.state().tasks.find(task => task.id === 'root')?.status).toBe('running')
    service.dispose()
  })

  it('operator whose parent settles sees its unfinished subtasks carry the inherited conclusion once', async () => {
    // Given a run whose parent card dispatched nothing back yet
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    const { gateway } = launchGateway()
    const service = serviceFor(ledger, gateway)
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()
    const rootExecution = ledger.state().tasks.find(task => task.id === 'root')?.executions.at(-1)?.id
    if (rootExecution === undefined) throw new Error('the run opened no execution')

    // When the parent turn settles
    ledger.settle('root', rootExecution, 'succeeded')

    // Then the subtask carries a record that says the conclusion came from the
    // parent run, and the parent itself is done
    const subtask = ledger.state().tasks.find(task => task.id === 'a')
    expect(subtask?.status).toBe('done')
    expect(subtask?.executions).toHaveLength(1)
    expect(subtask?.executions.at(-1)?.external).toBe(true)
    expect(subtask?.executions.at(-1)?.initiatedBy).toBe('parent-run:root')
    expect(subtask?.executions.at(-1)?.error).toContain('inherited from the parent card')

    // When the board runs its settlement pass again
    ledger.finalizeReadyRuns()

    // Then nothing was written twice
    expect(ledger.state().tasks.find(task => task.id === 'a')?.executions).toHaveLength(1)
    service.dispose()
  })

  it('operator whose parent agent already wrote a subtask conclusion sees that conclusion kept', async () => {
    // Given a run whose parent already backfilled one subtask itself
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    ledger.applyRequest('seed-b', {
      kind: 'create', id: 'b', input: { workspaceId: 'workspace-fixture', title: 'model', description: '', prompt: 'model', parentId: 'root' },
    })
    const { gateway } = launchGateway()
    const service = serviceFor(ledger, gateway)
    service.apply('run-1', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()
    ledger.applyRequest('backfill-a', {
      kind: 'record-external-outcome', taskId: 'a', result: 'failed', initiatedBy: 'parent-agent', summary: 'the data source is unavailable',
    })
    const rootExecution = ledger.state().tasks.find(task => task.id === 'root')?.executions.at(-1)?.id
    if (rootExecution === undefined) throw new Error('the run opened no execution')

    // When the parent turn settles
    ledger.settle('root', rootExecution, 'succeeded')

    // Then the agent's own record stands and only the untouched sibling inherits
    const subtask = ledger.state().tasks.find(task => task.id === 'a')
    expect(subtask?.executions).toHaveLength(1)
    expect(subtask?.executions.at(-1)?.initiatedBy).toBe('parent-agent')
    // A failed verdict moves no column: the card keeps its place.
    expect(subtask?.status).toBe('todo')
    const sibling = ledger.state().tasks.find(task => task.id === 'b')
    expect(sibling?.executions).toHaveLength(1)
    expect(sibling?.executions.at(-1)?.initiatedBy).toBe('parent-run:root')
    service.dispose()
  })

  it('operator whose subtask is running on its own keeps that run when the parent settles', async () => {
    // Given a subtask the operator started on its own
    const ledger = new HostTaskLedger(root(), () => NOW)
    seedTree(ledger)
    ledger.applyRequest('run-a', { kind: 'run', taskId: 'a' })
    const { gateway } = launchGateway()
    const service = serviceFor(ledger, gateway)
    service.apply('run-root', { kind: 'run', taskId: 'root' })
    await flushLaunchChain()
    const rootExecution = ledger.state().tasks.find(task => task.id === 'root')?.executions.at(-1)?.id
    if (rootExecution === undefined) throw new Error('the run opened no execution')

    // When the parent turn settles
    ledger.settle('root', rootExecution, 'succeeded')

    // Then the running subtask keeps its own open execution and column
    const subtask = ledger.state().tasks.find(task => task.id === 'a')
    expect(subtask?.status).toBe('running')
    expect(subtask?.executions).toHaveLength(1)
    expect(subtask?.executions.at(-1)?.endedAt).toBeUndefined()
    service.dispose()
  })
})

describe('TasksFlowHostService scheduling without a browser', () => {
  it('operator sees one due run fire and records its independent session', async () => {
    // Given a recurring card whose next cron instant is a minute away
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create', {
      kind: 'create', id: 'scheduled', input: {
        workspaceId: 'workspace-fixture',
        title: 'Scheduled', description: '', prompt: 'work', schedule: { enabled: true, cron: '* * * * *' },
      },
    })
    const create = vi.fn(async (_request: GatewayRequest) => ({ sessionId: 'session-scheduled' }))
    const prompt = vi.fn(async (_request: GatewayRequest) => ({ accepted: true }))
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session') throw new Error('unexpected namespace')
      if (request.method === 'create') return create(request)
      if (request.method === 'rename') return { title: 'Scheduled', seq: 1 }
      if (request.method === 'prompt') return prompt(request)
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()
    // The next cron instant after 10:00:30 is 10:01:00: the armed delay is exact.
    expect(probe.delay).toBe(30_000)

    // When the due instant arrives and the armed timer fires
    now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    await probe.trigger()

    // Then one independent session is created, prompted and recorded for the run
    expect(create).toHaveBeenCalledOnce()
    expect(prompt).toHaveBeenCalledOnce()
    expect(ledger.state().tasks[0].executions).toHaveLength(1)
    expect(ledger.state().tasks[0].executions[0].sessionId).toBe('session-scheduled')
    // The schedule rolled to 10:02:00 and re-armed one minute out.
    expect(probe.delay).toBe(60_000)
    service.dispose()
  })

  it('user arming a one-shot sees it fire once and arm no further timer', async () => {
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    // Given a one-shot plan armed at 10:02
    const at = new Date(2026, 7, 16, 10, 2, 0).getTime()
    ledger.applyRequest('create', {
      kind: 'create', id: 'once', input: {
        workspaceId: 'workspace-fixture',
        title: 'Once', description: '', prompt: 'work', schedule: { enabled: true, mode: 'once', at },
      },
    })
    const create = vi.fn(async (_request: GatewayRequest) => ({ sessionId: 'session-once' }))
    const prompt = vi.fn(async (_request: GatewayRequest) => ({ accepted: true }))
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session') throw new Error('unexpected namespace')
      if (request.method === 'create') return create(request)
      if (request.method === 'rename') return { title: 'Once', seq: 1 }
      if (request.method === 'prompt') return prompt(request)
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()
    // The armed delay is exactly the distance to the planned instant.
    expect(probe.delay).toBe(at - now)

    // When the planned instant arrives
    now = at
    await probe.trigger()

    // Then one real execution was created and the rule spent itself
    expect(create).toHaveBeenCalledOnce()
    expect(ledger.state().tasks[0].executions).toHaveLength(1)
    expect(ledger.state().tasks[0].schedule).toMatchObject({
      enabled: false, runCount: 1, endedReason: 'fired',
    })
    expect(ledger.state().tasks[0].schedule?.nextRunAt).toBeUndefined()
    // Nothing is armed for later, so the service cannot fire it a second time.
    expect(probe.delay).toBe(0)
    service.dispose()
  })

  it('user capping a recurring rule at two sees it stop after the second fire', async () => {
    // Given a recurring rule capped at two runs
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create', {
      kind: 'create', id: 'capped', input: {
        workspaceId: 'workspace-fixture',
        title: 'Capped', description: '', prompt: 'work', schedule: { enabled: true, cron: '* * * * *', maxRuns: 2 },
      },
    })
    let created = 0
    const { gateway } = makeGateway(request => {
      if (request.method === 'create') return { sessionId: 'session-' + String(++created) }
      if (request.method === 'rename') return { title: 'Capped', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()
    expect(probe.delay).toBe(30_000)

    // When the first occurrence fires
    now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    await probe.trigger()
    expect(ledger.state().tasks[0].executions).toHaveLength(1)
    expect(ledger.state().tasks[0].schedule?.runCount).toBe(1)
    // Settle the run so the next occurrence has an idle card; the counter is
    // driven by the scheduler, not by the outcome.
    ledger.settle('capped', ledger.state().tasks[0].executions[0].id, 'succeeded')
    expect(probe.delay).toBe(60_000)

    // When the second occurrence fires
    now = new Date(2026, 7, 16, 10, 2, 0).getTime()
    await probe.trigger()
    // Then two executions exist and the rule stopped itself at its cap
    expect(ledger.state().tasks[0].executions).toHaveLength(2)
    expect(ledger.state().tasks[0].schedule).toMatchObject({ enabled: false, runCount: 2, endedReason: 'limit' })
    // The budget is spent: no timer is armed for 10:03:00 or anything later.
    expect(probe.delay).toBe(0)
    service.dispose()
  })

  it('user restarting after a one-shot instant sees the missed plan skipped', async () => {
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    // Given a one-shot plan armed just after the start time
    const at = new Date(2026, 7, 16, 10, 1, 0).getTime()
    ledger.applyRequest('create', {
      kind: 'create', id: 'once', input: {
        workspaceId: 'workspace-fixture',
        title: 'Once', description: '', prompt: '', schedule: { enabled: true, mode: 'once', at },
      },
    })
    const create = vi.fn()
    const { gateway } = makeGateway(request => request.method === 'create' ? create(request) : { items: [] })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })

    // When the service starts long after the planned instant
    now = new Date(2026, 7, 16, 10, 5, 0).getTime()
    service.start()

    // Then the missed instant is skipped, never replayed, and nothing charged
    expect(create).not.toHaveBeenCalled()
    expect(ledger.state().tasks[0].schedule).toMatchObject({ enabled: false, endedReason: 'missed', runCount: 0 })
    expect(probe.delay).toBe(0)
    service.dispose()
  })

  it('user whose scheduled launch fails sees the run refunded, not silently spent', async () => {
    // Given a recurring rule capped at two runs and a gateway whose session
    // creation fails
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create', {
      kind: 'create', id: 'capped', input: {
        workspaceId: 'workspace-fixture',
        title: 'Capped', description: '', prompt: 'work', schedule: { enabled: true, cron: '* * * * *', maxRuns: 2 },
      },
    })
    let failCreate = true
    const { gateway } = makeGateway(request => {
      if (request.method === 'create') {
        if (failCreate) throw new Error('session create failed')
        return { sessionId: 'session-ok' }
      }
      if (request.method === 'rename') return { title: 'Capped', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()

    // When the first occurrence fires and its launch fails before a session
    now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    await probe.trigger()

    // Then the failure is recorded, the run is refunded rather than spent, and
    // the rule stays armed at its next occurrence (no immediate retry)
    const afterFirst = ledger.state().tasks[0]
    expect(afterFirst.executions).toHaveLength(1)
    expect(afterFirst.executions[0].result).toBe('failed')
    expect(afterFirst.schedule?.runCount).toBe(0)
    expect(afterFirst.schedule?.enabled).toBe(true)
    expect(afterFirst.schedule?.skippedReason).toBe('launch-failed')
    expect(probe.delay).toBe(60_000)

    // When the next two occurrences fire and their launches succeed (each
    // settled so the following one has an idle card)
    failCreate = false
    now = new Date(2026, 7, 16, 10, 2, 0).getTime()
    await probe.trigger()
    ledger.settle('capped', ledger.state().tasks[0].executions[1].id, 'succeeded')
    now = new Date(2026, 7, 16, 10, 3, 0).getTime()
    await probe.trigger()

    // Then exactly two real runs were counted and the rule stopped at its cap:
    // the refunded failure consumed nothing
    const afterThird = ledger.state().tasks[0]
    expect(afterThird.executions).toHaveLength(3)
    expect(afterThird.schedule?.runCount).toBe(2)
    expect(afterThird.schedule?.endedReason).toBe('limit')
    expect(probe.delay).toBe(0)
    service.dispose()
  })

  it('operator sees an imported archived task with a legacy enabled schedule is never launched', async () => {
    // Given an imported archived task whose legacy schedule is still enabled
    const now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    const base = createTask({ title: 'Archived', description: '', prompt: '' }, now - 60_000, 'archived')
    const archived = {
      ...withSchedule(base, { enabled: true, cron: '* * * * *', nextRunAt: now, lastTriggeredAt: undefined }, now - 60_000),
      status: 'done' as const,
      archivedAt: now - 30_000,
    }
    ledger.applyRequest('import', { kind: 'import', sourceId: 'legacy', tasks: [archived] })
    const create = vi.fn()
    const { gateway } = makeGateway(request => request.method === 'create' ? create(request) : { items: [] })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    // When the service starts and arms its schedules
    service.start()

    // Then the archived card is not an armed target, so nothing was ever armed
    expect(probe.delay).toBe(0)
    expect(create).not.toHaveBeenCalled()
    expect(ledger.state().tasks[0].executions).toEqual([])
    service.dispose()
  })

  it('operator sees a due occurrence skipped on the recovery tick and rolled from current Host time', async () => {
    // Given a recurring card whose occurrence passed while the Host was down
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create', {
      kind: 'create', id: 'scheduled', input: {
        workspaceId: 'workspace-fixture',
        title: 'Scheduled', description: '', prompt: '', schedule: { enabled: true, cron: '* * * * *' },
      },
    })
    const create = vi.fn()
    const { gateway } = makeGateway(request => request.method === 'create' ? create(request) : { items: [] })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    // When the Host boots at the current time and the recovery tick runs
    // Boot is a recovery point: the 10:01:00 occurrence armed while the Host was
    // down is skipped, and the schedule rolls from the current Host time.
    now = new Date(2026, 7, 16, 10, 2, 0).getTime()
    service.start()

    // Then the stale occurrence is skipped and the rule rolls to the next one
    expect(create).not.toHaveBeenCalled()
    expect(ledger.state().tasks[0].executions).toEqual([])
    expect(ledger.state().tasks[0].schedule?.nextRunAt).toBe(new Date(2026, 7, 16, 10, 3, 0).getTime())
    // The skipped occurrence arms the next one instead of firing the stale one.
    expect(probe.delay).toBe(60_000)
    service.dispose()
  })

  it('user saving a new-task card with a cron sees its timer armed without a restart (#1855)', async () => {
    // Given a board that is already running and holds no schedule of its own
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    const create = vi.fn(async (_request: GatewayRequest) => ({ sessionId: 'session-scheduled' }))
    const prompt = vi.fn(async (_request: GatewayRequest) => ({ accepted: true }))
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session') throw new Error('unexpected namespace')
      if (request.method === 'create') return create(request)
      if (request.method === 'rename') return { title: 'Scheduled', seq: 1 }
      if (request.method === 'prompt') return prompt(request)
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()
    // No card is scheduled yet, so there is no occurrence to wait for.
    expect(probe.delay).toBe(0)

    // When the new-task dialog is saved with the schedule option enabled
    service.apply('create-1', {
      kind: 'create', id: 'scheduled', input: {
        workspaceId: 'workspace-fixture',
        title: 'Scheduled', description: '', prompt: 'work', schedule: { enabled: true, cron: '* * * * *' },
      },
    })

    // Then the rule is in the ledger AND the timer is armed for it at once,
    // rather than waiting out whatever was armed before or for another write
    const saved = ledger.state().tasks.find(task => task.id === 'scheduled')
    expect(saved?.schedule).toMatchObject({ enabled: true, cron: '* * * * *' })
    expect(saved?.schedule?.nextRunAt).toBe(new Date(2026, 7, 16, 10, 1, 0).getTime())
    expect(probe.delay).toBe(30_000)

    // And the armed occurrence really runs the card at that instant
    now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    await probe.trigger()
    expect(create).toHaveBeenCalledOnce()
    expect(prompt).toHaveBeenCalledOnce()
    expect(ledger.state().tasks[0].executions).toHaveLength(1)
    service.dispose()
  })

  it('operator whose capped rule refunded a failed launch sees it re-armed', async () => {
    // Given a rule capped at a single run, and a gateway whose session create fails
    let now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create', {
      kind: 'create', id: 'capped', input: {
        workspaceId: 'workspace-fixture',
        title: 'Capped', description: '', prompt: 'work', schedule: { enabled: true, cron: '* * * * *', maxRuns: 1 },
      },
    })
    let failCreate = true
    const create = vi.fn(async (_request: GatewayRequest) => {
      if (failCreate) throw new Error('session create failed')
      return { sessionId: 'session-ok' }
    })
    const { gateway } = makeGateway(request => {
      if (request.method === 'create') return create(request)
      if (request.method === 'rename') return { title: 'Capped', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      throw new Error('unexpected gateway call')
    })
    const probe = timerProbe()
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: probe.timers,
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
    })
    service.start()
    expect(probe.delay).toBe(30_000)

    // When the only occurrence of the budget fires and its launch fails before
    // any session existed: the fire spent the cap and cleared the target, and
    // the refund then returned the run and restored that target
    now = new Date(2026, 7, 16, 10, 1, 0).getTime()
    await probe.trigger()
    const refunded = ledger.state().tasks[0].schedule
    expect(refunded).toMatchObject({ enabled: true, runCount: 0 })
    expect(refunded?.endedReason).toBeUndefined()
    expect(refunded?.nextRunAt).toBe(new Date(2026, 7, 16, 10, 2, 0).getTime())
    // The restored occurrence is armed, not left waiting for the next write
    expect(probe.delay).toBe(60_000)

    // And it serves that occurrence, spending the returned budget exactly once
    failCreate = false
    now = new Date(2026, 7, 16, 10, 2, 0).getTime()
    await probe.trigger()
    expect(ledger.state().tasks[0].executions).toHaveLength(2)
    expect(ledger.state().tasks[0].schedule).toMatchObject({ enabled: false, runCount: 1, endedReason: 'limit' })
    expect(probe.delay).toBe(0)
    service.dispose()
  })

  it('operator sees the first session snapshot after re-enable is treated as unknown', () => {
    // Given a service whose power snapshot reports a known session state
    const { gateway } = makeGateway(() => ({ items: [] }))
    const service = new TasksFlowHostService(gateway, {
      ledger: new HostTaskLedger(root()),
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    service.power.updateReasons({ runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true })

    // When the plugin is disabled and then enabled again
    service.setConfiguration(false, true)
    service.setConfiguration(true, true)

    // Then the first session snapshot after the re-enable is unknown
    expect(service.power.snapshot().sessionStateKnown).toBe(false)
    service.dispose()
  })

  it('operator gets the first ledger result for a duplicate request id', () => {
    // Given a service that has already applied two create requests
    const { gateway } = makeGateway(() => ({ items: [] }))
    const service = new TasksFlowHostService(gateway, {
      ledger: new HostTaskLedger(root()),
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    const first = service.apply('request-a', {
      kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' },
    })
    service.apply('request-b', {
      kind: 'create', id: 'task-b', input: { workspaceId: 'workspace-fixture', title: 'B', description: '', prompt: '' },
    })

    // When the same request id is applied again
    const duplicate = service.apply('request-a', {
      kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' },
    })

    // Then the first ledger result stands and a different action under that id is refused
    expect(duplicate.revision).toBeGreaterThan(first.revision)
    expect(duplicate.tasks.map(task => task.id)).toEqual(['task-a', 'task-b'])
    expect(() => service.apply('request-a', {
      kind: 'create', id: 'ignored', input: { workspaceId: 'workspace-fixture', title: 'ignored', description: '', prompt: '' },
    })).toThrow('different action')
    service.dispose()
  })

  it('operator sees an open execution settled after the plugin is disabled even if the task status drifted', async () => {
    // Given an imported task whose status drifted away from its open execution
    const ledger = new HostTaskLedger(root())
    const base = createTask({ title: 'A', description: '', prompt: '' }, 1_000, 'task-a')
    const opened = startExecution(base, 1_100, 'execution-a').task
    const imported = {
      ...opened,
      status: 'todo' as const,
      executions: opened.executions.map(execution => ({ ...execution, sessionId: 'session-a' })),
    }
    ledger.applyRequest('import', { kind: 'import', sourceId: 'browser', tasks: [imported] })
    const { gateway, stream } = makeGateway(request => {
      if (request.method === 'list') return { items: [{ sessionId: 'session-a', running: false }] }
      if (request.method === 'page') return {
        records: [sessionEvent('turn/end', 10, 1_200, { reason: { kind: 'completed' } })],
        hasMore: false,
      }
      throw new Error('unexpected gateway call')
    }, () => ({
      async *[Symbol.asyncIterator]() {
        yield snapshot([], 10, true)
      },
    }))
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    // When the poll settles the open execution while the plugin is disabled
    service.setConfiguration(false, false)
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()

    // Then the execution is settled and the card lands in done
    expect(ledger.state().tasks[0].executions[0].result).toBe('succeeded')
    expect(ledger.state().tasks[0].status).toBe('done')
    expect(stream).toHaveBeenCalledOnce()
    service.dispose()
  })

  it('operator sees an execution reported failed when its session history stays unreadable', async () => {
    // Given a running execution whose session history cannot be read at all
    const ledger = new HostTaskLedger(root())
    const base = createTask({ title: 'A', description: '', prompt: '' }, 1_000, 'task-a')
    const opened = startExecution(base, 1_100, 'execution-a').task
    const imported = {
      ...opened,
      status: 'running' as const,
      executions: opened.executions.map(execution => ({ ...execution, sessionId: 'session-a' })),
    }
    ledger.applyRequest('import', { kind: 'import', sourceId: 'browser', tasks: [imported] })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { gateway } = makeGateway(request => {
      if (request.method === 'list') return { items: [{ sessionId: 'session-a', running: false }] }
      throw new Error('history offline')
    }, () => ({
      [Symbol.asyncIterator]() {
        return { next: () => { throw new Error('follow offline') } }
      },
    }))
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    try {
      const poll = service as unknown as { pollSessions(): Promise<void> }
      // When the poll meets the unreadable history
      await poll.pollSessions()
      // Then the first failure is only reported: a transient reader failure must
      // never fail a card
      expect(ledger.state().tasks[0].status).toBe('running')
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('history is unreadable'))
      // And a sustained one is reported as a failure instead of hanging the card
      for (let turn = 0; turn < 30; turn += 1) await poll.pollSessions()
      const settled = ledger.state().tasks[0]
      expect(settled.executions[0].result).toBe('failed')
      // A failed run moves no column: the card stays in the running column.
      expect(settled.status).toBe('running')
      expect(settled.executions[0].error).toContain('the outcome cannot be determined')
    } finally {
      errors.mockRestore()
      service.dispose()
    }
  })

  it('operator sees a card stay at work while its run waits for an answer, then settle on the work that followed', async () => {
    // Given a running card whose session asked the operator something
    const ledger = new HostTaskLedger(root())
    const base = createTask({ title: 'A', description: '', prompt: '' }, 1_000, 'task-a')
    const opened = startExecution(base, 1_100, 'execution-a').task
    const imported = {
      ...opened,
      status: 'running' as const,
      executions: opened.executions.map(execution => ({ ...execution, sessionId: 'session-a' })),
    }
    ledger.applyRequest('import', { kind: 'import', sourceId: 'browser', tasks: [imported] })
    const asked = [
      sessionEvent('turn/start', 5, 1_150, {}),
      sessionEvent('assistant/message', 40, 1_900, { message: { content: [{ type: 'text', text: 'Which branch should I merge into?' }] } }),
      sessionEvent('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]
    const answered = [
      ...asked,
      sessionEvent('user/message', 50, 3_000, { content: [{ type: 'text', text: 'dev' }], source: { kind: 'user' } }),
      sessionEvent('turn/start', 51, 3_010, {}),
      sessionEvent('assistant/message', 60, 3_900, { message: { content: [{ type: 'text', text: 'Merged into dev and the suite is green.' }] } }),
      sessionEvent('turn/end', 61, 4_000, { reason: { kind: 'completed' } }),
    ]
    let records = asked
    const { gateway } = makeGateway(request => {
      if (request.method === 'list') return { items: [{ sessionId: 'session-a', running: false }] }
      if (request.method === 'page') return { records, hasMore: false }
      throw new Error('unexpected gateway call')
    }, () => ({
      async *[Symbol.asyncIterator]() {
        yield snapshot(records, records[records.length - 1].event.seq, false)
      },
    }))
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    try {
      const poll = service as unknown as { pollSessions(): Promise<void> }

      // When the poll meets the run that stopped to ask
      await poll.pollSessions()

      // Then the run is not settled at all, and the card shows no failure:
      // nothing was written down that a person has to answer
      const waiting = ledger.state().tasks[0]
      expect(waiting.status).toBe('running')
      expect(waiting.executions[0].endedAt).toBeUndefined()
      expect(lastRunUnfinished(waiting)).toBe(false)
      expect(humanPhaseOf(waiting)).toBeUndefined()
      expect(cardOutcome(waiting, false).tone).toBe('running')

      // When the operator answers and the model finishes the work
      records = answered
      await poll.pollSessions()

      // Then the same run settles on the work that followed the answer, and
      // the card leaves the running column on its own
      const settled = ledger.state().tasks[0]
      expect(settled.executions[0].result).toBe('succeeded')
      expect(settled.status).toBe('done')
    } finally {
      service.dispose()
    }
  })

  it('operator with an empty board sees no session roster read at all', async () => {
    // Given an idle board and a gateway that refuses any call but a roster read
    let rosterReads = 0
    const { gateway } = makeGateway(request => {
      if (request.method === 'list') { rosterReads += 1; return { items: [] } }
      throw new Error('unexpected gateway call')
    })
    const service = new TasksFlowHostService(gateway, {
      ledger: new HostTaskLedger(root()),
      power: new PowerInhibitor({ platform: 'linux' }),
    })

    // When the poll ticks while nothing is running and no schedule is armed
    const poll = service as unknown as { pollSessions(): Promise<void> }
    await poll.pollSessions()
    await poll.pollSessions()

    // Then the persisted session roster is never read
    expect(rosterReads).toBe(0)
    service.dispose()
  })

  it('operator whose running card is parked without an execution gets no roster read', async () => {
    // Given a board with a card in the running column and no tracked execution
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    ledger.applyRequest('move', { kind: 'move', taskId: 'task-a', status: 'running' })
    const list = vi.fn(async () => ({ items: [{ sessionId: 'session-a', running: true }] }))
    const { gateway } = makeGateway(request => {
      if (request.method === 'list') return list()
      throw new Error('unexpected gateway call')
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })

    // When the poll ticks
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()

    // Then the roster is not read: the column says nothing about a session the
    // roster could decide, and reading it over a parked card would keep the
    // board polling every few seconds, forever
    expect(list).not.toHaveBeenCalled()
    expect(ledger.getTask('task-a')?.status).toBe('running')
    service.dispose()
  })

  it('operator watching an idle board sees the roster read resume once a card runs', async () => {
    // Given an idle board whose session tree is live
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    const list = vi.fn(async () => ({ items: [{ sessionId: 'session-a', running: true }] }))
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session') throw new Error('unexpected namespace')
      if (request.method === 'create') return { sessionId: 'session-a' }
      if (request.method === 'rename') return { title: 'A', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      if (request.method === 'list') return list()
      throw new Error('unexpected gateway call')
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      workspaceRegistry: fixtureWorkspaces(),
    })
    const poll = service as unknown as { pollSessions(): Promise<void> }
    await poll.pollSessions()
    const whileIdle = list.mock.calls.length

    // When the card is run
    service.apply('run-1', { kind: 'run', taskId: 'task-a' })
    await flushLaunchChain()
    await poll.pollSessions()

    // Then the roster is read again, so the run can be settled
    expect(whileIdle).toBe(0)
    expect(list.mock.calls.length).toBe(1)
    service.dispose()
  })

  it('operator whose session tree stays down sees the retry back off instead of keeping the cadence', async () => {
    // Given a board watching a card and a session tree that rejects every read
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    ledger.applyRequest('run', { kind: 'run', taskId: 'task-a' })
    const list = vi.fn(async (): Promise<{ items: Array<{ sessionId: string; running: boolean }> }> => {
      throw new Error('session tree offline')
    })
    const { gateway } = makeGateway(request => request.method === 'list' ? list() : { items: [] })
    const armed: Array<{ callback: () => void; delay: number }> = []
    const timers = {
      timeout(callback: () => void, delay: number): () => void {
        armed.push({ callback, delay })
        return () => {}
      },
      interval(): () => void {
        return () => {}
      },
    }
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      timers,
    })
    try {
      // When consecutive passes meet the failing session tree
      const schedule = service as unknown as { schedulePoll(): void }
      schedule.schedulePoll()
      await flushLaunchChain()
      schedule.schedulePoll()
      await flushLaunchChain()
      schedule.schedulePoll()
      await flushLaunchChain()

      // Then each failure arms a longer retry than the configured cadence, and
      // the retry replaces the fixed heartbeat instead of adding to it
      expect(armed.map(entry => entry.delay)).toEqual([10_000, 20_000, 40_000])

      // And a pass that finally reads the roster arms no retry at all
      list.mockImplementation(async () => ({ items: [{ sessionId: 'session-a', running: true }] }))
      schedule.schedulePoll()
      await flushLaunchChain()
      expect(armed).toHaveLength(3)

      // So the next failure starts the ramp over instead of continuing it
      list.mockImplementation(async () => { throw new Error('session tree offline again') })
      schedule.schedulePoll()
      await flushLaunchChain()
      expect(armed.at(-1)?.delay).toBe(10_000)
    } finally {
      service.dispose()
    }
  })

  it('operator sees exactly one recurring poll timer held and start() is idempotent', () => {
    // Given a board whose timers are observed
    const interval = vi.fn((_callback: () => void, _delay: number) => () => {})
    const { gateway } = makeGateway(() => ({ items: [] }))
    const service = new TasksFlowHostService(gateway, {
      ledger: new HostTaskLedger(root()),
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: { timeout: () => () => {}, interval },
    })

    // When the board is started twice
    service.start()
    service.start()

    // Then the session-roster poll is the only recurring timer the board owns
    // The schedule is a one-shot re-armed at each target, not a heartbeat, so
    // the session-roster poll is the only recurring timer the board owns.
    expect(interval).toHaveBeenCalledOnce()
    expect(interval.mock.calls[0]?.[1]).toBe(5_000)
    service.dispose()
  })

  it('operator editing the poll cadence sees the recurring timer re-armed at the new interval', () => {
    // Given a started board on the default cadence
    const interval = vi.fn((_callback: () => void, _delay: number) => () => {})
    const { gateway } = makeGateway(() => ({ items: [] }))
    const service = new TasksFlowHostService(gateway, {
      ledger: new HostTaskLedger(root()),
      power: new PowerInhibitor({ platform: 'linux' }),
      timers: { timeout: () => () => {}, interval },
    })
    service.start()
    expect(interval).toHaveBeenCalledOnce()

    // When the settings commit a slower cadence
    service.setConfiguration(true, false, 30)

    // Then the recurring timer is replaced at that cadence
    expect(interval).toHaveBeenCalledTimes(2)
    expect(interval.mock.calls[1]?.[1]).toBe(30_000)
    service.dispose()
  })

})

describe('TasksFlowHostService poll heartbeat', () => {
  function sessionsList(items: Array<{ sessionId: string; running: boolean }>) {
    return makeGateway(request => {
      if (request.namespace !== 'session' || request.method !== 'list') throw new Error('unexpected gateway call')
      return { items }
    }).gateway
  }

  it('operator sees no SSE frame pushed while the session and power snapshots stay unchanged', async () => {
    // Given a board that is actually watching a card, so it does poll
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    ledger.applyRequest('run', { kind: 'run', taskId: 'task-a' })
    const service = new TasksFlowHostService(sessionsList([]), {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    let pushes = 0
    service.subscribe(() => { pushes += 1 })
    const poll = service as unknown as { pollSessions(): Promise<void> }
    // When the board polls the session roster repeatedly
    await poll.pollSessions()
    // The first poll flips sessionStateKnown, so exactly one push is expected.
    expect(pushes).toBe(1)
    await poll.pollSessions()
    await poll.pollSessions()

    // Then no further frame is pushed while the snapshots stay unchanged
    expect(pushes).toBe(1)
    service.dispose()
  })

  it('operator sees an SSE frame pushed when the running-session count changes', async () => {
    let items: Array<{ sessionId: string; running: boolean }> = [{ sessionId: 'session-a', running: false }]
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session' || request.method !== 'list') throw new Error('unexpected gateway call')
      return { items }
    })
    // Given a board that is watching a card, so it does poll, and a card run
    // that owns a session of its own
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    ledger.saveTaskRecord(startExecution(ledger.getTask('task-a') as TaskRecord, NOW, 'exec-1').task)
    ledger.attachSession('task-a', 'exec-1', 'session-a')
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    let pushes = 0
    service.subscribe(() => { pushes += 1 })
    const poll = service as unknown as { pollSessions(): Promise<void> }
    await poll.pollSessions()
    await poll.pollSessions()
    const before = pushes

    // When the roster reports the session as running
    items = [{ sessionId: 'session-a', running: true }]
    await poll.pollSessions()

    // Then one more SSE frame is pushed
    expect(pushes).toBe(before + 1)
    service.dispose()
  })

  it('operator whose roster holds a foreign session sees it counted as no running work of its own', async () => {
    // Given a board that is watching a card of its own
    let items: Array<{ sessionId: string; running: boolean }> = []
    const { gateway } = makeGateway(request => {
      if (request.namespace !== 'session' || request.method !== 'list') throw new Error('unexpected gateway call')
      return { items }
    })
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    ledger.applyRequest('move', { kind: 'move', taskId: 'task-a', status: 'running' })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    const poll = service as unknown as { pollSessions(): Promise<void> }
    await poll.pollSessions()

    // When a session of another board — or of the operator's own conversation —
    // shows up in the roster
    items = [{ sessionId: 'session-foreign', running: true }]
    await poll.pollSessions()

    // Then it never becomes a hold reason of this board
    expect(service.power.snapshot().runningTasks).toBe(0)
    service.dispose()
  })

  it('user running a card starts one session with the card own contract and leaves its subtask alone', async () => {
    // Given a parent and a subtask that inherits its pinned permission
    const now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root(), () => now)
    ledger.applyRequest('create-parent', {
      kind: 'create', id: 'parent', input: { workspaceId: 'workspace-fixture', title: 'Parent', description: '', prompt: 'work', permission: 'read-only' },
    })
    ledger.applyRequest('create-child', {
      kind: 'create', id: 'child', input: { workspaceId: 'workspace-fixture', title: 'Child', description: '', prompt: 'child work', parentId: 'parent' },
    })
    const sessions: string[] = []
    const permissions: string[] = []
    const { gateway } = makeGateway(request => {
      // The card keeps an unfinished subtask, so its run is composed from the
      // dispatcher preset the registry has to serve.
      if (request.namespace === 'agentPresets' && request.method === 'list') return { presets: [{ id: TASKS_FLOW_PRESET_ID }] }
      if (request.namespace !== 'session') throw new Error('unexpected namespace')
      if (request.method === 'create') {
        const sessionId = 'session-' + String(sessions.length + 1)
        sessions.push(sessionId)
        return { sessionId }
      }
      if (request.method === 'rename') return { title: 'renamed', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      if (request.method === 'modelCatalog') return {}
      throw new Error('unexpected gateway call')
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => now,
      workspaceRegistry: fixtureWorkspaces(),
      commandDispatcher: {
        execute: async (_sessionId, line) => { permissions.push(line); return { kind: 'success', text: 'ok' } as const },
      },
    })

    // When the user runs the parent
    service.apply('run-1', { kind: 'run', taskId: 'parent' })

    // Then exactly one session exists: the parent's own, under its pinned
    // permission, with one plain turn
    await vi.waitFor(() => {
      expect(ledger.state().tasks[0]?.executions[0]?.sessionId).toBe('session-1')
    })
    expect(sessions).toEqual(['session-1'])
    expect(permissions).toEqual(['/permission read-only'])
    // The subtask keeps its card and gets no execution of its own
    expect(ledger.state().tasks.map(task => task.status)).toEqual(['running', 'todo'])
    expect(ledger.state().tasks[1]?.executions).toHaveLength(0)
    service.dispose()
  })

  it('operator sees the event payload carry revision, scheduler and power but never the task list', () => {
    // Given a board that holds one card
    const ledger = new HostTaskLedger(root())
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { workspaceId: 'workspace-fixture', title: 'A', description: '', prompt: '' } })
    const service = new TasksFlowHostService(sessionsList([]), {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })

    // When the board builds its SSE event payload
    const payload = service.eventPayload()

    // Then the payload carries revision, scheduler and power, and no task list
    expect(payload).not.toHaveProperty('tasks')
    expect(payload.revision).toBe(ledger.state().revision)
    expect(payload.scheduler).toEqual(ledger.summary().scheduler)
    expect(payload.power).toEqual(service.power.snapshot())
    service.dispose()
  })

  it('operator sees open executions settled from the one session list each poll already fetched', async () => {
    // Given an imported task with an open execution bound to a session
    const ledger = new HostTaskLedger(root())
    const base = createTask({ title: 'A', description: '', prompt: '' }, 1_000, 'task-a')
    const opened = startExecution(base, 1_100, 'execution-a').task
    const imported = {
      ...opened,
      executions: opened.executions.map(execution => ({ ...execution, sessionId: 'session-a' })),
    }
    ledger.applyRequest('import', { kind: 'import', sourceId: 'browser', tasks: [imported] })
    const list = vi.fn(async () => ({ items: [{ sessionId: 'session-a', running: false }] }))
    const page = vi.fn(async () => ({
      records: [sessionEvent('turn/end', 10, 1_200, { reason: { kind: 'completed' } })],
      hasMore: false,
    }))
    const { gateway, stream } = makeGateway(request => {
      if (request.method === 'list') return list()
      if (request.method === 'page') return page()
      throw new Error('unexpected gateway call')
    }, () => ({
      async *[Symbol.asyncIterator]() {
        yield snapshot([], 10, true)
      },
    }))
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
    })
    // When the board polls the roster once
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()

    // Then the open execution is settled from that single session list
    expect(ledger.state().tasks[0].executions[0].result).toBe('succeeded')
    expect(list).toHaveBeenCalledOnce()
    expect(stream).toHaveBeenCalledOnce()
    expect(page).toHaveBeenCalledOnce()
    service.dispose()
  })

  it('operator sees hot polling and scheduling kept off the full-state clone', async () => {
    // Given a ledger holding a long execution history
    const now = new Date(2026, 7, 16, 10, 0, 30).getTime()
    const ledger = new HostTaskLedger(root())
    const base = createTask({ title: 'A', description: '', prompt: '' }, now - 10_000, 'task-a')
    const executions = Array.from({ length: 2_000 }, (_, index) => ({
      id: 'settled-' + index,
      sessionId: 'old-session-' + index,
      startedAt: now - 8_000 - index * 2,
      endedAt: now - 7_999 - index * 2,
      result: 'succeeded' as const,
      error: undefined,
    }))
    const opened = startExecution({ ...base, executions }, now - 1_000, 'execution-open').task
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'browser',
      tasks: [{
        ...opened,
        executions: opened.executions.map(execution => execution.id === 'execution-open'
          ? { ...execution, sessionId: 'session-open' }
          : execution),
      }],
    })
    let sessionStateAvailable = false
    const list = vi.fn(async () => {
      if (!sessionStateAvailable) throw new Error('temporary list failure')
      return { items: [{ sessionId: 'session-open', running: true }] }
    })
    const { gateway } = makeGateway(request => request.method === 'list' ? list() : { items: [] })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => now,
    })
    const state = vi.spyOn(ledger, 'state')
    const runtimeView = vi.spyOn(ledger, 'runtimeView')

    // When the board polls the roster while the session list is unavailable
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()

    // Then one projection decides whether the pass may stand down
    expect(runtimeView).toHaveBeenCalledOnce()
    sessionStateAvailable = true

    // And when the roster answers and the schedule is refreshed
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()
    // Arming the schedule reads only the ledger's next target, never the
    // full-state clone the browser snapshot needs.
    service.refreshSchedule()

    // Then the full-state clone was never read on the hot path
    expect(state).not.toHaveBeenCalled()
    // One projection decides whether the pass may stand down, and the second
    // re-reads what the roster RPC was in flight for.
    expect(runtimeView).toHaveBeenCalledTimes(3)
    // The 2,000-entry fixture is trimmed to the retention limit on append and
    // import, keeping snapshot and ledger size bounded.
    const snapshotValue = service.snapshot()
    expect(snapshotValue.tasks[0].executions).toHaveLength(EXECUTION_HISTORY_LIMIT)
    expect(snapshotValue.tasks[0].executions.at(-1)?.id).toBe('execution-open')
    expect(state).toHaveBeenCalledOnce()
    service.dispose()
  })

  it('operator sees error guards installed on streams without a crash on emitted error (#1427)', () => {
    // Given the host stream error guards are installed
    installStreamErrorGuards()

    // When a stream emits an error
    // Then the guard absorbs it and the process does not crash
    expect(() => {
      process.stderr.emit('error', Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))
      process.stdout.emit('error', Object.assign(new Error('EPIPE: broken pipe'), { code: 'EPIPE' }))
    }).not.toThrow()
  })

  it('operator sees safeConsoleError suppress console.error exceptions (#1427)', () => {
    // Given a console.error that throws
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      throw Object.assign(new Error('ENOSPC: write failed'), { code: 'ENOSPC' })
    })

    // When the board logs an error through safeConsoleError
    // Then the exception is suppressed and nothing escapes the call
    expect(() => {
      safeConsoleError('test message', new Error('sample'))
    }).not.toThrow()
    errorSpy.mockRestore()
  })
})

describe('the project of a card is named when it is created', () => {
  function registryFace(items: readonly { id: string; updatedAt: string; sessionIds: readonly string[] }[]): TasksFlowWorkspaceRegistry {
    return { list: () => items } as unknown as TasksFlowWorkspaceRegistry
  }

  const deployments: readonly { id: string; updatedAt: string; sessionIds: readonly string[] }[] = [
    // The other workspace is the more recent one, so a passing test cannot be
    // riding on the recency fallback.
    { id: 'ws-other', updatedAt: '2026-09-30T09:00:00.000Z', sessionIds: ['session-other'] },
    { id: 'ws-mine', updatedAt: '2026-09-30T08:00:00.000Z', sessionIds: ['session-mine'] },
  ]

  function serviceFor(ledger: HostTaskLedger): TasksFlowHostService {
    const { gateway } = makeGateway(() => { throw new Error('creation must not call the gateway') })
    return new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: registryFace(deployments),
    })
  }

  it('operator sees a root card that names no project refused, whatever session created it', () => {
    // Given a deployment where session-mine lives in a known workspace: the
    // board used to pin that workspace on a root card that named none, which is
    // the substitution this rule removes (core/card-project.ts)
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger)

    // When a root card is created from that session without naming a project
    // Then the board refuses the create instead of guessing one, and no card lands
    expect(() => service.apply('create-1', {
      kind: 'create', id: 'card', input: { title: 'Card', description: '', prompt: 'work' },
    }, 'session-mine')).toThrow(CARD_PROJECT_REQUIRED)
    expect(ledger.state().tasks.some(task => task.id === 'card')).toBe(false)
    service.dispose()
  })

  it('operator sees an explicit project win and a subtask take the project of its parent', () => {
    // Given the same deployment and a parent card of a project of its own
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger)
    service.apply('create-parent', {
      kind: 'create', id: 'parent', input: { workspaceId: 'ws-mine', type: 'feature', title: 'Parent', description: '', prompt: '' },
    }, 'session-of-nobody')

    // When a rooted card names a project and a card under the parent names none
    service.apply('create-pinned', {
      kind: 'create', id: 'pinned', input: { title: 'Pinned', description: '', prompt: 'work', workspaceId: 'ws-explicit' },
    }, 'session-mine')
    service.apply('create-child', {
      kind: 'create', id: 'child', input: { title: 'Child', description: '', prompt: 'work', parentId: 'parent' },
    }, 'session-mine')

    // Then the root card keeps what it named - not the workspace of the session
    // that created it, not the more recent one - and the card under the parent
    // works where its parent works
    const tasks = ledger.state().tasks
    expect(tasks.find(task => task.id === 'pinned')?.workspaceId).toBe('ws-explicit')
    expect(tasks.find(task => task.id === 'child')?.workspaceId).toBe('ws-mine')
    service.dispose()
  })
})

describe('the operator confirms the phase of a card', () => {
  /** A service whose gateway refuses every call: confirming a phase opens no session. */
  function serviceFor(ledger: HostTaskLedger): TasksFlowHostService {
    const { gateway } = makeGateway(() => { throw new Error('the confirmation must not call the gateway') })
    return new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: { list: () => [] } as unknown as TasksFlowWorkspaceRegistry,
    })
  }

  it('operator confirming a manual review finds the card moved on by its own gates', async () => {
    // Given a card that owes a manual review and a manual test
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger)
    ledger.applyRequest('create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'work' } })
    ledger.applyRequest('gates', { kind: 'update', taskId: 'card', patch: { needReview: true, reviewLevel: 'manual', testMode: 'manual' } })
    ledger.applyRequest('move', { kind: 'move', taskId: 'card', status: 'review' })

    // When the operator confirms the phase
    await service.apply('approve-1', { kind: 'approve-phase', taskId: 'card' })

    // Then the card waits for the test it owes, and the operator picked no column
    expect(ledger.getTask('card')?.status).toBe('test')
    service.dispose()
  })

  it('operator confirming a card that waits for nobody is refused by name', async () => {
    // Given a card in the queue
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger)
    ledger.applyRequest('create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'work' } })

    // When the operator tries to confirm a phase the card does not wait in
    const attempt = service.apply('approve-1', { kind: 'approve-phase', taskId: 'card' })

    // Then the Host refuses by name
    await expect(attempt).rejects.toThrow('this card is not waiting for a person')
    service.dispose()
  })

  it('operator sending a card back finds the comment on the card', async () => {
    // Given a card that owes a manual review
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger)
    ledger.applyRequest('create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'work' } })
    ledger.applyRequest('gates', { kind: 'update', taskId: 'card', patch: { needReview: true, reviewLevel: 'manual' } })
    ledger.applyRequest('move', { kind: 'move', taskId: 'card', status: 'review' })

    // When the operator sends the card back with a comment
    await service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'the widget still has no test' })

    // Then the card is back in the queue and the comment is on it
    const card = ledger.getTask('card')
    expect(card?.status).toBe('todo')
    expect(card?.comments?.map(entry => entry.text)).toEqual(['the widget still has no test'])
    service.dispose()
  })
})

describe('the board runs its own test on a card', () => {
  /** A service whose gateway refuses every call: the board test opens no session. */
  function serviceFor(
    ledger: HostTaskLedger,
    settings: { command: string, reportPath: string, timeoutMinutes: number },
    extra: {
      workspaceRegistry?: TasksFlowWorkspaceRegistry
      testInfraProbe?: (probeOptions: { workspacePath: string; baseBranch?: string }) => TestInfraProbeResult
    } = {},
  ): TasksFlowHostService {
    const { gateway } = makeGateway(() => { throw new Error('the board test must not call the gateway') })
    return new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: extra.workspaceRegistry ?? ({ list: () => [] } as unknown as TasksFlowWorkspaceRegistry),
      boardTestSettings: () => settings,
      ...(extra.testInfraProbe === undefined ? {} : { testInfraProbe: extra.testInfraProbe }),
    })
  }

  it('operator finds the result of the board test on the card itself', async () => {
    // Given a card on a board that has no test configured
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger, { command: '', reportPath: 'report.json', timeoutMinutes: 1 })
    ledger.applyRequest('create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'work' } })

    // When the board runs its test
    const result = await service.runBoardTest('card')

    // Then the card says the test is not configured, and carries the record
    expect(result?.outcome).toBe('not-configured')
    expect(ledger.getTask('card')?.testResult?.outcome).toBe('not-configured')
    service.dispose()
  })

  it('operator sees a card of a project that carries a passport tested by that passport', async () => {
    // Given a board that configured no test of its own, a project whose base
    // branch carries a passport, and a card that works in that project: the
    // verification of the project says ready, and the card must not read as
    // "test not configured" behind the back of that answer.
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const repository = createScenarioRepository({ name: 'service-passport' })
    let service: TasksFlowHostService | undefined
    try {
      const probes: Array<{ workspacePath: string; baseBranch?: string }> = []
      const ledger = new HostTaskLedger(root(), () => NOW)
      service = serviceFor(
        ledger,
        { command: '', reportPath: '', timeoutMinutes: 1 },
        {
          workspaceRegistry: {
            list: () => [{ id: 'card-workspace', path: repository.repo, updatedAt: new Date(NOW).toISOString(), sessionIds: [] }],
          } as unknown as TasksFlowWorkspaceRegistry,
          testInfraProbe: (probeOptions) => {
            probes.push(probeOptions)
            return {
              status: 'ready',
              passport: {
                command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'project\',status:\'passed\'}]}))"',
                reportPath: 'project-report.json',
              },
            }
          },
        },
      )
      ledger.applyRequest('create', {
        kind: 'create',
        id: 'card',
        input: { title: 'Card', description: '', prompt: 'work', workspaceId: 'card-workspace' },
      })

      // When the board runs the test of that card
      const result = await service.runBoardTest('card')

      // Then the project's own script judged the card, and the record names it
      expect(result?.outcome).toBe('passed')
      expect(result?.checks).toEqual([{ name: 'project', status: 'passed' }])
      // And the passport was read from the project's checkout, the base the
      // board itself resolves
      expect(probes[0]?.workspacePath).toBe(repository.repo)
    } finally {
      service?.dispose()
      repository.cleanup()
    }
  }, 60_000)

  it('operator sees a card of a project whose passport cannot be run keep the board it configured', async () => {
    // Given the same board and a probe that answers `broken`: a passport the
    // project cannot run is the bootstrap queue's business, not a command for
    // the card, so the board falls back to its own settings.
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const repository = createScenarioRepository({ name: 'service-passport-broken' })
    let service: TasksFlowHostService | undefined
    try {
      const ledger = new HostTaskLedger(root(), () => NOW)
      service = serviceFor(
        ledger,
        { command: '', reportPath: '', timeoutMinutes: 1 },
        {
          workspaceRegistry: {
            list: () => [{ id: 'card-workspace', path: repository.repo, updatedAt: new Date(NOW).toISOString(), sessionIds: [] }],
          } as unknown as TasksFlowWorkspaceRegistry,
          testInfraProbe: () => ({ status: 'broken', passport: { command: 'node scripts/gone.mjs', reportPath: 'r.json' }, reason: 'the runner is not in the base tree' }),
        },
      )
      ledger.applyRequest('create', {
        kind: 'create',
        id: 'card',
        input: { title: 'Card', description: '', prompt: 'work', workspaceId: 'card-workspace' },
      })

      // When the board runs the test of that card
      const result = await service.runBoardTest('card')

      // Then the card reads as an unconfigured board, and no script ran
      expect(result?.outcome).toBe('not-configured')
    } finally {
      service?.dispose()
      repository.cleanup()
    }
  }, 60_000)

  it('operator sees an unknown card gets no record at all', async () => {
    // Given a board that does not know the card
    const ledger = new HostTaskLedger(root(), () => NOW)
    const service = serviceFor(ledger, { command: '', reportPath: 'report.json', timeoutMinutes: 1 })

    // When the board runs the test of that unknown card
    const result = await service.runBoardTest('no-such-card')

    // Then no record is written for it at all
    expect(result).toBeUndefined()
    service.dispose()
  })
})
