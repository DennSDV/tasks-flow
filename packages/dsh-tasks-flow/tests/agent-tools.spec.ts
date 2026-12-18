/**
 * Agent tool surface: every tasks_flow_* tool drives the real Host ledger, so
 * these tests run the real service (temporary ledger directory, a gateway
 * double for session creation) and assert the same gates the board UI honors.
 *
 * The tool set is deliberately unable to lift the permission confirmation gate;
 * that absence is pinned here as behaviour, not as a naming convention.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTasksFlowTools, TASKS_FLOW_TOOL_NAMES } from '../src/host/agent-tools.ts'
import { Config, apply, resolveToolRegistry } from '../src/index.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { fixtureWorkspaces } from './workspace-fixture.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import type { TaskPermission } from '../src/core/tasks.ts'
import { TASKS_FLOW_PRESET_ID } from '../src/core/subtask.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

/**
 * The activation tests mount the real Host service, which resolves its ledger
 * from DSH_HOME. That must never be the developer's live home: point it at a
 * scratch directory for the whole file and restore the ambient value after.
 */
let previousHome: string | undefined
let scratchHome: string | undefined

beforeEach(() => {
  previousHome = process.env.DSH_HOME
  scratchHome = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-tools-home-'))
  process.env.DSH_HOME = scratchHome
})

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  if (scratchHome !== undefined) rmSync(scratchHome, { recursive: true, force: true })
  scratchHome = undefined
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
})

/** A gateway double answering the session calls one execution launch makes. */
function gateway(): TypertGateway {
  let created = 0
  return {
    invoke: async (request: { namespace: string; method: string }) => {
      // A card with unfinished subtasks runs under the dispatcher preset, so a
      // runnable deployment serves it.
      if (request.namespace === 'agentPresets') return { presets: [{ id: TASKS_FLOW_PRESET_ID }] }
      // The activation tests start the real service, which polls the roster.
      if (request.method === 'list') return { items: [] }
      if (request.method === 'create') {
        created += 1
        return { sessionId: 'session-' + String(created) }
      }
      if (request.method === 'rename') return { title: 'renamed', seq: 1 }
      if (request.method === 'prompt') return { accepted: true }
      throw new Error('unexpected gateway call: ' + request.method)
    },
    stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
  } as unknown as TypertGateway
}

interface Harness {
  host: TasksFlowHostService
  tools: ToolDefinition[]
}

/** A live board service with every tool bound to it. */
function harness(options: { sessionDefaultPermission?: TaskPermission; maxSubtaskDepth?: number; workspacePath?: string } = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-tools-'))
  roots.push(root)
  // The ledger owns the session default once it is injected: TasksFlowHostService
  // only forwards that option into a ledger it constructs itself.
  const ledger = new HostTaskLedger(root, () => NOW, {
    ...(options.maxSubtaskDepth === undefined ? {} : { maxSubtaskDepth: options.maxSubtaskDepth }),
    ...(options.sessionDefaultPermission === undefined ? {} : { sessionDefaultPermission: options.sessionDefaultPermission }),
  })
  // A workspace with a path is the checkout the Host reads the files of a run
  // from; without one the board knows no checkout and reads nothing.
  const workspaceRegistry = options.workspacePath === undefined
    ? fixtureWorkspaces()
    : {
      list: () => [{ id: 'workspace-fixture', path: options.workspacePath, updatedAt: new Date(NOW).toISOString(), sessionIds: [] }],
    } as unknown as TasksFlowWorkspaceRegistry
  const host = new TasksFlowHostService(gateway(), {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: () => NOW,
    workspaceRegistry,
  })
  harnesses.push(host)
  return { host, tools: buildTasksFlowTools(host) }
}

const harnesses: TasksFlowHostService[] = []
const activations: Array<{ dispose: () => void }> = []

afterEach(() => {
  for (const host of harnesses.splice(0)) host.dispose()
  for (const activation of activations.splice(0)) activation.dispose()
})

/**
 * The project a card of this spec works in: the deployment's own
 * (`fixtureWorkspaces()` above). A create must name one (core/card-project.ts),
 * and the subject here is the tool surface, not that rule - so the transport
 * helper names it for a create that states none. The rule itself is pinned by
 * `tests/card-project-assignment.spec.ts`, and a call that needs a create without
 * a project passes `workspaceId: ''` explicitly.
 */
const CARD_PROJECT = 'workspace-fixture'

/** Run one tool by name (defineTool validates the arguments first). */
async function call(
  live: Harness,
  name: string,
  args: Record<string, unknown> = {},
  exec: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const tool = live.tools.find(candidate => candidate.name === name)
  if (tool === undefined) throw new Error('unknown tool ' + name)
  const sent = name === 'tasks_flow_create' && args.workspaceId === undefined
    ? { ...args, workspaceId: CARD_PROJECT }
    : args
  return await tool.execute(sent, exec as never) as Record<string, unknown>
}

/** The single task id a fresh board holds. */
async function onlyTaskId(live: Harness): Promise<string> {
  const list = await call(live, 'tasks_flow_list')
  const tasks = list.tasks as Array<{ id: string }>
  const id = tasks[0]?.id
  if (id === undefined) throw new Error('board holds no task')
  return id
}

/** The questions of one card as the model reads them back. */
async function questions(live: Harness, taskId: string): Promise<Array<Record<string, unknown>>> {
  const get = await call(live, 'tasks_flow_get', { taskId })
  return (get.task as { openQuestions?: Array<Record<string, unknown>> }).openQuestions ?? []
}

/** The ids of the questions of one card, in the order the card holds them. */
async function questionIds(live: Harness, taskId: string): Promise<string[]> {
  return (await questions(live, taskId)).map(question => question.id as string)
}


describe('agent tool definitions', () => {
  it('operator builds every declared tool with a unique name', () => {
    // Given a live board service
    const live = harness()

    // When the tool surface is built
    const names = live.tools.map(tool => tool.name)

    // Then every declared name exists exactly once, with a description and a renderer
    expect(names).toEqual([...TASKS_FLOW_TOOL_NAMES])
    expect(new Set(names).size).toBe(names.length)
    expect(live.tools.every(tool => tool.description.length > 0)).toBe(true)
    expect(live.tools.every(tool => typeof tool.output.render === 'function')).toBe(true)
  })

  it('operator finds no tool that could lift the permission confirmation gate', () => {
    // Given the declared tool names and the manage tool's action choices
    const live = harness()
    const manage = live.tools.find(tool => tool.name === 'tasks_flow_manage')

    // When the surface is inspected for a confirmation capability
    const names = TASKS_FLOW_TOOL_NAMES.join(',')
    const actions = JSON.stringify(manage?.parameters ?? {})

    // Then neither the surface nor the lifecycle action enum carries one
    expect(names).not.toContain('confirm')
    expect(actions).not.toContain('confirm')
    // The manage tool also owns the manual escape hatch for a stuck running card
    expect(actions).toContain('settle')
  })

  it('operator can clear a permission without an empty member in any enum', () => {
    // Given a live board service
    const live = harness()
    const update = live.tools.find(tool => tool.name === 'tasks_flow_update')
    const permission = (update!.parameters as { properties?: Record<string, { oneOf?: Array<{ enum?: string[] }> }> }).properties?.permission

    // When the update tool's permission parameter is read
    // Then the clearing value is its own const branch, because an OpenAI-compatible
    // gateway that forwards this schema to Gemini rejects an empty enum member and
    // fails every request that carries the tool list (issue #1748)
    const members = permission?.oneOf?.flatMap(branch => branch.enum ?? []) ?? []
    expect(members).toEqual(['read-only', 'workspace-write', 'danger-full-access'])
    expect(members).not.toContain('')
    // The clear value is still reachable, as its own exact branch
    expect(permission?.oneOf).toHaveLength(2)
  })
})

describe('tool argument validation', () => {
  it('operator sending a call without its required id is rejected before the ledger runs', async () => {
    // Given an empty board and the get tool
    const live = harness()

    // When the model calls it without the required taskId
    // Then the typed schema rejects the call
    await expect(call(live, 'tasks_flow_get', {})).rejects.toThrow()
    expect((await call(live, 'tasks_flow_list')).total).toBe(0)
  })

  it('operator asking manage for a confirmation action is rejected by the schema', async () => {
    // Given a card and the lifecycle tool
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the model tries to confirm a permission binding through it
    // Then the action enum has no such member and the call is rejected
    await expect(call(live, 'tasks_flow_manage', { taskId, action: 'confirm-permission' })).rejects.toThrow()
  })
})

describe('tasks_flow_list and tasks_flow_get', () => {
  it('user lists board cards with their column, lineage and board summary', async () => {
    // Given a board with a root task and one subtask
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId, prompt: 'do child' })

    // When the user lists every card
    const list = await call(live, 'tasks_flow_list')
    const tasks = list.tasks as Array<{ title: string; parentId?: string; subtaskCount?: number }>
    const board = list.board as { maxSubtaskDepth: number; sessionDefaultPermission: string; counts: Record<string, number> }

    // Then the lineage and the deployment constants are reported
    expect(tasks.map(task => task.title)).toEqual(['root', 'child'])
    expect(tasks[0]?.subtaskCount).toBe(1)
    expect(tasks[1]?.parentId).toBe(rootId)
    expect(board.maxSubtaskDepth).toBe(1)
    expect(board.sessionDefaultPermission).toBe('read-only')
    expect(board.counts.todo).toBe(2)
  })

  it('user reads one card in full and gets a refusal for an unknown id', async () => {
    // Given a board holding one bug with a prompt (a bug is a root card that
    // runs on its own, so it is the kind that carries a run prompt)
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root', type: 'bug' })
    const rootId = await onlyTaskId(live)

    // When the user reads that card and then an unknown id
    const detail = await call(live, 'tasks_flow_get', { taskId: rootId })
    const missing = await call(live, 'tasks_flow_get', { taskId: 'no-such-task' })

    // Then the detail carries the prompt and the miss is a domain refusal
    expect((detail.task as { prompt: string }).prompt).toBe('do root')
    expect(missing.ok).toBe(false)
    expect(missing.code).toBe('task-not-found')
  })

  it('user reading a feature finds no run prompt, because a feature is not run on its own', async () => {
    // Given a board holding one feature (a root card) created with a prompt
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const rootId = await onlyTaskId(live)

    // When the user reads that card
    const detail = await call(live, 'tasks_flow_get', { taskId: rootId })

    // Then the detail carries no run prompt at all
    const task = detail.task as Record<string, unknown>
    expect(task.type).toBe('feature')
    expect(task).not.toHaveProperty('prompt')
  })

  it('user reading a bug finds the run prompt it carries', async () => {
    // Given a board holding one bug created with a prompt
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root', type: 'bug' })
    const rootId = await onlyTaskId(live)

    // When the user reads that card
    const detail = await call(live, 'tasks_flow_get', { taskId: rootId })

    // Then the detail carries the prompt
    expect((detail.task as { prompt: string }).prompt).toBe('do root')
  })

  it('user listing cards sees the number of each card, counted inside its project', async () => {
    // Given a board holding two cards created in different projects
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root', workspaceId: 'ws-1' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId, prompt: 'do child' })
    await call(live, 'tasks_flow_create', { title: 'other', prompt: 'do other', workspaceId: 'ws-2' })

    // When the user lists every card
    const list = await call(live, 'tasks_flow_list')
    const tasks = list.tasks as Array<{ title: string; number?: number }>

    // Then each card reports the number of its own project, next to its title
    expect(tasks.map(task => [task.title, task.number])).toEqual([
      ['root', 1],
      ['child', 2],
      ['other', 1],
    ])
  })

  it('user reading one card sees its number beside the title', async () => {
    // Given a board already holding one card in a project
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root', workspaceId: 'ws-1' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'second', prompt: 'do second', workspaceId: 'ws-1' })
    const secondId = (await call(live, 'tasks_flow_list')).tasks as Array<{ id: string; title: string }>
    const target = secondId.find(task => task.title === 'second')

    // When the user reads that card
    const detail = await call(live, 'tasks_flow_get', { taskId: target!.id })

    // Then the number travels with the card's own facts
    expect((detail.task as { title: string; number?: number }).title).toBe('second')
    expect((detail.task as { number?: number }).number).toBe(2)
    expect((await call(live, 'tasks_flow_get', { taskId: rootId })).task).toMatchObject({ number: 1 })
  })

  it('user editing a card through the tools cannot change its number', async () => {
    // Given a card the tools created and numbered
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const rootId = await onlyTaskId(live)

    // When the card is renamed through the update tool
    await call(live, 'tasks_flow_update', { taskId: rootId, title: 'renamed' })

    // Then the title moved and the number did not
    const after = (await call(live, 'tasks_flow_get', { taskId: rootId })).task as { title: string; number?: number }
    expect(after.title).toBe('renamed')
    expect(after.number).toBe(1)
  })
})

describe('tasks_flow_create', () => {
  it('user creating a subtask gets the parent execution targets inherited', async () => {
    // Given a parent pinned to a permission, a model and a reasoning effort
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'parent', permission: 'workspace-write', model: 'p/m', reasoningEffort: 'high' })
    const parentId = await onlyTaskId(live)

    // When the user creates a subtask without its own targets
    const created = await call(live, 'tasks_flow_create', { title: 'child', parentId })

    // Then the subtask stores the parent model and effort plus the link, while
    // the permission is left unset so it can only be inherited while attached
    const task = created.task as { parentId: string; permission?: string; model: string; reasoningEffort?: string }
    expect(created.ok).toBe(true)
    expect(task.parentId).toBe(parentId)
    expect(task.model).toBe('p/m')
    expect(task.reasoningEffort).toBe('high')
    expect(task.permission).toBeUndefined()
  })

  it('operator setting and clearing a card reasoning effort through the tool surface', async () => {
    // Given a card that pins a model
    const live = harness()
    const created = await call(live, 'tasks_flow_create', { title: 'card', model: 'p/m' })
    const taskId = (created.task as { id: string }).id

    // When the operator sets an effort, reads the card, then clears it
    const pinned = await call(live, 'tasks_flow_update', { taskId, reasoningEffort: 'high' })
    const read = await call(live, 'tasks_flow_get', { taskId })
    const cleared = await call(live, 'tasks_flow_update', { taskId, reasoningEffort: '' })

    // Then every edit is reported back and the cleared card pins nothing
    expect(pinned.ok).toBe(true)
    expect((pinned.task as { reasoningEffort?: string }).reasoningEffort).toBe('high')
    expect((read.task as { reasoningEffort?: string }).reasoningEffort).toBe('high')
    expect(cleared.ok).toBe(true)
    expect((cleared.task as { reasoningEffort?: string }).reasoningEffort).toBeUndefined()
  })

  it('operator stating, reading and clearing a card expected result through the tool surface', async () => {
    // Given a card created with the outcome it asks for
    const live = harness()
    const created = await call(live, 'tasks_flow_create', {
      title: 'card',
      expectedResult: 'The login button renders the accent color',
    })
    const taskId = (created.task as { id: string }).id

    // When the model reads the card, replaces the expectation and clears it
    const read = await call(live, 'tasks_flow_get', { taskId })
    const replaced = await call(live, 'tasks_flow_update', { taskId, expectedResult: 'The button turns green' })
    const cleared = await call(live, 'tasks_flow_update', { taskId, expectedResult: '' })

    // Then every step is reported back and the cleared card states none
    expect((created.task as { expectedResult?: string }).expectedResult).toBe('The login button renders the accent color')
    expect((read.task as { expectedResult?: string }).expectedResult).toBe('The login button renders the accent color')
    expect((replaced.task as { expectedResult?: string }).expectedResult).toBe('The button turns green')
    expect((cleared.task as { expectedResult?: string }).expectedResult).toBeUndefined()
  })

  it('user creating a card without an expected result states none', async () => {
    // Given a card created with nothing but a title
    const live = harness()

    // When the card is created
    const created = await call(live, 'tasks_flow_create', { title: 'plain' })

    // Then the card carries no expectation at all
    expect((created.task as { expectedResult?: string }).expectedResult).toBeUndefined()
  })

  it('user creating a subtask of a subtask is refused because a task is a leaf', async () => {
    // Given a root with one subtask on a default-depth board
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId })
    const list = await call(live, 'tasks_flow_list')
    const childId = (list.tasks as Array<{ id: string; title: string }>).find(task => task.title === 'child')?.id as string

    // When the user creates a subtask of that subtask
    const refused = await call(live, 'tasks_flow_create', { title: 'grand', parentId: childId })

    // Then the Host refuses it and the board keeps two cards
    expect(refused.ok).toBe(false)
    expect(String(refused.message)).toContain('cannot own subtasks')
    expect((await call(live, 'tasks_flow_list')).total).toBe(2)
  })

  it('operator raising the depth limit lets the same subtask of a subtask through', async () => {
    // Given a board configured for two subtask levels
    const live = harness({ maxSubtaskDepth: 2 })
    await call(live, 'tasks_flow_create', { title: 'root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId })
    const list = await call(live, 'tasks_flow_list')
    const childId = (list.tasks as Array<{ id: string; title: string }>).find(task => task.title === 'child')?.id as string

    // When the operator creates the deeper card under a task
    const created = await call(live, 'tasks_flow_create', { title: 'grand', parentId: childId })

    // Then it is refused: a task is a leaf, whatever the depth limit says
    expect(created.ok).toBe(false)
    expect(String(created.message)).toContain('cannot own subtasks')
    expect((await call(live, 'tasks_flow_list')).total).toBe(2)
  })
})

describe('tasks_flow_set_parent', () => {
  it('user links an existing card under a parent and detaches it again', async () => {
    // Given a root and a free card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'parent' })
    const parentId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'free' })
    const list = await call(live, 'tasks_flow_list')
    const freeId = (list.tasks as Array<{ id: string; title: string }>).find(task => task.title === 'free')?.id as string

    // When the user links, then detaches
    const linked = await call(live, 'tasks_flow_set_parent', { taskId: freeId, parentId })
    const detached = await call(live, 'tasks_flow_set_parent', { taskId: freeId, parentId: '' })

    // Then the link appears and disappears
    expect((linked.task as { parentId?: string }).parentId).toBe(parentId)
    expect((detached.task as { parentId?: string }).parentId).toBeUndefined()
  })
})

describe('tasks_flow_run', () => {
  it('user running a card starts a session for that card alone and names its subtasks', async () => {
    // Given a root with two subtasks
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'a', parentId: rootId, prompt: 'do a' })
    await call(live, 'tasks_flow_create', { title: 'b', parentId: rootId, prompt: 'do b' })

    // When the user runs the root
    const run = await call(live, 'tasks_flow_run', { taskId: rootId })

    // Then only the root is reported as started, in a run group of its own, and
    // the card keeps counting the subtasks its own session has to dispatch
    expect(run.ok).toBe(true)
    expect((run.started as unknown[]).length).toBe(1)
    const detail = await call(live, 'tasks_flow_get', { taskId: rootId })
    const task = detail.task as { latestExecution?: { cascade?: boolean }; subtaskCount?: number }
    expect(task.subtaskCount).toBe(2)
    expect(task.latestExecution?.cascade).toBe(true)
  })

  it('user reading the running card back sees its own session attached', async () => {
    // Given a running card that still has an unfinished subtask
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'a', parentId: rootId, prompt: 'do a' })
    await call(live, 'tasks_flow_run', { taskId: rootId })

    // When the user lists the running column
    // Then it holds exactly the card that was run, with a real session id, and
    // the subtask is still waiting for that session to dispatch it
    await vi.waitFor(async () => {
      const running = await call(live, 'tasks_flow_list', { status: 'running' })
      const tasks = running.tasks as Array<{ latestExecution?: { sessionId?: string } }>
      expect(tasks.length).toBe(1)
      expect(typeof tasks[0].latestExecution?.sessionId).toBe('string')
    })
    const todo = await call(live, 'tasks_flow_list', { status: 'todo' })
    expect((todo.tasks as Array<{ title: string }>).map(task => task.title)).toEqual(['a'])
  })

  it('user asking to run an unconfirmed elevated card is refused with confirmation-required', async () => {
    // Given a deployment whose session default is workspace-write, one card
    // pinned at that level (allowed) and one above it (unconfirmed)
    const live = harness({ sessionDefaultPermission: 'workspace-write' })
    await call(live, 'tasks_flow_create', { title: 'allowed', permission: 'workspace-write' })
    await call(live, 'tasks_flow_create', { title: 'danger', permission: 'danger-full-access' })
    const list = await call(live, 'tasks_flow_list')
    const dangerId = (list.tasks as Array<{ id: string; title: string }>).find(task => task.title === 'danger')?.id as string

    // When the user runs the gated card
    const run = await call(live, 'tasks_flow_run', { taskId: dangerId })

    // Then the gate refuses it and the card never enters the running column
    expect(run.ok).toBe(false)
    expect(run.code).toBe('confirmation-required')
    const detail = await call(live, 'tasks_flow_get', { taskId: dangerId })
    expect((detail.task as { status: string }).status).toBe('todo')
    expect((detail.task as { permissionPending?: boolean }).permissionPending).toBe(true)
  })

  it('user running a card pinned at the configured session default is allowed through', async () => {
    // Given a deployment whose session default is workspace-write and a card at that level
    const live = harness({ sessionDefaultPermission: 'workspace-write' })
    await call(live, 'tasks_flow_create', { title: 'allowed', permission: 'workspace-write' })
    const taskId = await onlyTaskId(live)

    // When the user runs it
    const run = await call(live, 'tasks_flow_run', { taskId })

    // Then no confirmation is demanded
    expect(run.ok).toBe(true)
    expect((run.started as unknown[]).length).toBe(1)
  })

  it('user whose run carries the calling session id gets it recorded on the execution', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the run is issued by an agent session
    await call(live, 'tasks_flow_run', { taskId }, { agent: { session: { id: 'session-claimer' } } })

    // Then the audit stamp names that session
    const detail = await call(live, 'tasks_flow_get', { taskId })
    const executions = (detail.task as { executions: Array<{ initiatedBy?: string }> }).executions
    expect(executions[0]?.initiatedBy).toBe('session-claimer')
  })
})

describe('tasks_flow_manage', () => {
  it('user archiving a parent takes its subtask tree off the board', async () => {
    // Given a root with one subtask
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId })

    // When the user archives the parent and then lists the archive
    await call(live, 'tasks_flow_manage', { taskId: rootId, action: 'archive' })
    const archived = await call(live, 'tasks_flow_list', { includeArchived: true })

    // Then both cards carry the archive stamp and leave the columns
    const tasks = archived.tasks as Array<{ archivedAt?: number }>
    expect(tasks.every(task => task.archivedAt === NOW)).toBe(true)
    expect((await call(live, 'tasks_flow_list')).total).toBe(0)
  })

  it('user deleting a parent that still has subtasks is refused', async () => {
    // Given a root with one subtask
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const rootId = await onlyTaskId(live)
    await call(live, 'tasks_flow_create', { title: 'child', parentId: rootId })

    // When the user deletes the parent
    const removed = await call(live, 'tasks_flow_manage', { taskId: rootId, action: 'delete' })

    // Then the Host refuses and both cards survive
    expect(removed.ok).toBe(false)
    expect(String(removed.message)).toContain('subtasks')
    expect((await call(live, 'tasks_flow_list')).total).toBe(2)
  })

  it('user moving a card to the backlog column sees the new column', async () => {
    // Given a card in the todo column
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user moves it to the backlog
    const moved = await call(live, 'tasks_flow_manage', { taskId, action: 'move-backlog' })

    // Then the card reports the backlog column
    expect(moved.ok).toBe(true)
    expect((moved.task as { status: string }).status).toBe('backlog')
  })

  it('user marking a card done declares completion without a run', async () => {
    // Given a card in the todo column
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user records work that finished outside the board
    const moved = await call(live, 'tasks_flow_manage', { taskId, action: 'move-done' })

    // Then the card reports the done column and holds no execution record
    expect(moved.ok).toBe(true)
    expect((moved.task as { status: string }).status).toBe('done')
    expect((moved.task as { executionCount: number }).executionCount).toBe(0)
  })

  it('user moving a card into the test or review column declares the stage without a run', async () => {
    // Given a card in the todo column
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user moves it to the test column and then to the review column
    const tested = await call(live, 'tasks_flow_manage', { taskId, action: 'move-test' })
    const reviewed = await call(live, 'tasks_flow_manage', { taskId, action: 'move-review' })

    // Then the card reports the new column and holds no execution record
    expect(tested.ok).toBe(true)
    expect((tested.task as { status: string }).status).toBe('test')
    expect((tested.task as { executionCount: number }).executionCount).toBe(0)
    expect(reviewed.ok).toBe(true)
    expect((reviewed.task as { status: string }).status).toBe('review')
    expect((reviewed.task as { executionCount: number }).executionCount).toBe(0)
  })
  it('user reporting work finished outside this Host gets a recorded outcome in the run history', async () => {
    // Given a card that was never run here
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the calling agent records the outcome it reached with its own model
    const recorded = await call(live, 'tasks_flow_manage', {
      taskId, action: 'record-external-outcome', result: 'succeeded', initiatedBy: 'codex', summary: 'shipped it',
    })

    // Then the card is done AND the model reads back one recorded execution
    expect(recorded.ok).toBe(true)
    expect((recorded.task as { status: string }).status).toBe('done')
    const detail = await call(live, 'tasks_flow_get', { taskId })
    const executions = (detail.task as { executions: Array<{ result?: string; external?: boolean; initiatedBy?: string; sessionId?: string }> }).executions
    expect(executions).toHaveLength(1)
    expect(executions[0]).toMatchObject({ result: 'succeeded', external: true, initiatedBy: 'codex' })
    expect(executions[0].sessionId).toBeUndefined()
  })

  it('user reporting an external outcome for a card this Host is running is refused', async () => {
    // Given a card the Host is executing
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_run', { taskId })

    // When the agent tries to write the terminal verdict over the live run
    const refused = await call(live, 'tasks_flow_manage', {
      taskId, action: 'record-external-outcome', result: 'succeeded', initiatedBy: 'codex',
    })

    // Then the Host keeps the card and says why
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('running task cannot receive an external outcome')
    expect((await call(live, 'tasks_flow_get', { taskId })).task).toMatchObject({ status: 'running' })
  })

  it('user recording an external outcome without naming who finished it is refused', async () => {
    // Given a card nobody has run
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the agent omits the caller, and then omits the verdict
    const noCaller = await call(live, 'tasks_flow_manage', { taskId, action: 'record-external-outcome', result: 'succeeded' })
    const noVerdict = await call(live, 'tasks_flow_manage', { taskId, action: 'record-external-outcome', initiatedBy: 'codex' })

    // Then both are refused with the missing field named, and nothing was written
    expect(noCaller.ok).toBe(false)
    expect(noCaller.message).toContain('initiatedBy')
    expect(noVerdict.ok).toBe(false)
    expect(noVerdict.message).toContain('result')
    expect((await call(live, 'tasks_flow_get', { taskId })).task).toMatchObject({ status: 'todo' })
  })


  it('user parks a card in the running column and sees it there without a run', async () => {
    // Given a card in the todo column
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user records work that is under way outside the board
    const moved = await call(live, 'tasks_flow_manage', { taskId, action: 'move-running' })

    // Then the card reports the running column and holds no execution record
    expect(moved.ok).toBe(true)
    expect((moved.task as { status: string }).status).toBe('running')
    expect((moved.task as { executionCount: number }).executionCount).toBe(0)
  })
})

describe('tasks_flow_schedule', () => {
  it('user arming a cron schedule sees the next run, and disarming clears it', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user arms and then disarms a cron schedule
    const armed = await call(live, 'tasks_flow_schedule', { taskId, enabled: true, cron: '0 9 * * *' })
    const disarmed = await call(live, 'tasks_flow_schedule', { taskId, enabled: false })

    // Then the rule carries its expression and next run, and then stops
    const schedule = armed.schedule as { enabled: boolean; cron: string; nextRunAt?: number }
    expect(schedule.enabled).toBe(true)
    expect(schedule.cron).toBe('0 9 * * *')
    expect(typeof schedule.nextRunAt).toBe('number')
    expect((disarmed.schedule as { enabled: boolean }).enabled).toBe(false)
  })

  it('user arming a rule in an explicit zone sees that zone on the schedule', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user arms a rule pinned to a zone
    const armed = await call(live, 'tasks_flow_schedule', {
      taskId, enabled: true, cron: '0 9 * * *', timeZone: 'Asia/Shanghai',
    })

    // Then the schedule reports the stored zone alongside the expression
    const schedule = armed.schedule as { enabled: boolean; cron: string; timeZone?: string; nextRunAt?: number }
    expect(schedule.enabled).toBe(true)
    expect(schedule.cron).toBe('0 9 * * *')
    expect(schedule.timeZone).toBe('Asia/Shanghai')
    expect(typeof schedule.nextRunAt).toBe('number')
  })

  it('user clearing the time zone with an empty string gets the stored zone removed', async () => {
    // Given a card whose rule is pinned to a zone
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_schedule', { taskId, enabled: true, cron: '0 9 * * *', timeZone: 'Asia/Shanghai' })

    // When the model clears it with an empty string
    const cleared = await call(live, 'tasks_flow_schedule', { taskId, timeZone: '' })

    // Then no zone is stored any more
    expect((cleared.schedule as { timeZone?: string }).timeZone).toBeUndefined()
  })

  it('user arming a rule with an unusable zone is refused and the rule stays unset', async () => {
    // Given a card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the model names a zone that cannot resolve
    const refused = await call(live, 'tasks_flow_schedule', { taskId, enabled: true, cron: '0 9 * * *', timeZone: 'Nowhere/Nope' })

    // Then the action is refused and no rule was written
    expect(refused.ok).toBe(false)
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as { schedule?: unknown }).schedule).toBeUndefined()
  })

  it('user arming a one-shot from the conversation sees its planned instant and budget', async () => {
    // Given a plain card and a future instant
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'once' })
    const taskId = await onlyTaskId(live)
    const at = NOW + 3_600_000

    // When the model arms a single planned instant
    const armed = await call(live, 'tasks_flow_schedule', { taskId, mode: 'once', at, enabled: true })

    // Then the rule is a one-shot: no cron, one run budgeted, armed at the instant
    const schedule = armed.schedule as { enabled: boolean; mode: string; at?: number; cron?: string; runCount: number; nextRunAt?: number }
    expect(schedule.mode).toBe('once')
    expect(schedule.at).toBe(at)
    expect(schedule.cron).toBeUndefined()
    expect(schedule.runCount).toBe(0)
    expect(schedule.nextRunAt).toBe(at)
  })

  it('user capping a recurring rule from the conversation carries and clears the cap', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'capped' })
    const taskId = await onlyTaskId(live)

    // When the model caps the rule and then clears the cap with 0
    const capped = await call(live, 'tasks_flow_schedule', { taskId, enabled: true, cron: '* * * * *', maxRuns: 2 })
    expect((capped.schedule as { maxRuns?: number }).maxRuns).toBe(2)
    const cleared = await call(live, 'tasks_flow_schedule', { taskId, maxRuns: 0 })
    expect((cleared.schedule as { maxRuns?: number }).maxRuns).toBeUndefined()

    // And a one-shot in the past is refused instead of firing at once
    const past = await call(live, 'tasks_flow_schedule', { taskId, mode: 'once', at: NOW - 1_000, enabled: true })
    expect(past.ok).toBe(false)
  })

  it('user arming a schedule on an unknown card is told the card is missing', async () => {
    // Given an empty board
    const live = harness()

    // When the user arms a schedule for a card that does not exist
    const refused = await call(live, 'tasks_flow_schedule', { taskId: 'no-such-task', enabled: true, cron: '0 9 * * *' })

    // Then the refusal names the missing card
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('task-not-found')
  })
})


describe('tasks_flow_report', () => {
  it('user recording a result finds it on the card it wrote to', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the model records what its work produced
    const recorded = await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      summary: 'shipped the report tool',
      steps: ['read the card', 'wrote the tool'],
      files: ['src/host/agent-tools.ts'],
      commits: ['abc1234'],
      prompt: 'do root',
    })

    // Then the result is on the card and the card reads it back
    expect(recorded.ok).toBe(true)
    const resultId = recorded.resultId as string
    expect(typeof resultId).toBe('string')
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as { runResults?: Array<{ id: string; summary: string; steps: string[]; files: string[]; commits: string[]; prompt?: string }> }).runResults ?? []
    expect(results).toHaveLength(1)
    expect(results[0]?.id).toBe(resultId)
    expect(results[0]?.summary).toBe('shipped the report tool')
    expect(results[0]?.steps).toEqual(['read the card', 'wrote the tool'])
    expect(results[0]?.files).toEqual(['src/host/agent-tools.ts'])
    expect(results[0]?.commits).toEqual(['abc1234'])
    expect(results[0]?.prompt).toBe('do root')
  })

  it('user reporting the files of the work keeps the plain paths and the files the board reads', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the model reports the files of its work: one as a plain path and
    // one as a file it says something about
    const recorded = await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      summary: 'shipped the result files section',
      files: [
        'src/core/tasks.ts',
        { path: 'docs/features/result-files.md', action: 'created', comment: 'the contract of the section' },
      ],
    })

    // Then the card carries the paths as they always were and the files the
    // board reads them by
    expect(recorded.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as {
      runResults?: Array<{
        files: string[]
        resultFiles?: Array<{ path: string; action: string; comment?: string; format?: string }>
      }>
    }).runResults ?? []
    expect(results[0]?.files).toEqual(['src/core/tasks.ts', 'docs/features/result-files.md'])
    expect(results[0]?.resultFiles).toEqual([
      { path: 'src/core/tasks.ts', action: 'modified', format: 'ts' },
      { path: 'docs/features/result-files.md', action: 'created', comment: 'the contract of the section', format: 'md' },
    ])
  })

  it('user reporting a file of the checkout sees its size, its format and whether it is still there', async () => {
    // Given a checkout that holds one of the two files the run reports
    const checkout = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-tools-checkout-'))
    roots.push(checkout)
    writeFileSync(join(checkout, 'tasks.ts'), 'export const answer = 42\n', 'utf8')
    const live = harness({ workspacePath: checkout })
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the model reports the files of its work
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      summary: 'shipped the result files section',
      files: [{ path: 'tasks.ts', comment: 'the model of the record' }, { path: 'gone.ts' }],
    })

    // Then the Host read both files off the disk of the run: the one that is
    // there with its size, the one that is gone named as missing
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as {
      runResults?: Array<{
        resultFiles?: Array<{ path: string; action: string; comment?: string; sizeBytes?: number; format?: string; missing?: boolean }>
      }>
    }).runResults ?? []
    expect(results[0]?.resultFiles).toEqual([
      { path: 'tasks.ts', action: 'modified', comment: 'the model of the record', sizeBytes: 25, format: 'ts' },
      { path: 'gone.ts', action: 'modified', format: 'ts', missing: true },
    ])
  })

  it('user rewriting the files of a result replaces the list the board reads them by', async () => {
    // Given a card holding one recorded result that names a file
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    const recorded = await call(live, 'tasks_flow_report', {
      taskId, action: 'record', summary: 'the first wording', files: ['src/core/tasks.ts'],
    })
    const resultId = recorded.resultId as string

    // When the model rewrites the files of that result
    const edited = await call(live, 'tasks_flow_report', {
      taskId, action: 'update', resultId, files: [{ path: 'src/core/tasks.ts', comment: 'the model of the record' }],
    })

    // Then the card carries the file with the note of the run
    expect(edited.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as {
      runResults?: Array<{ resultFiles?: Array<{ path: string; comment?: string }> }>
    }).runResults ?? []
    expect(results[0]?.resultFiles).toEqual([
      { path: 'src/core/tasks.ts', action: 'modified', comment: 'the model of the record', format: 'ts' },
    ])
  })

  it('user editing a result rewrites its text and keeps the facts of the run', async () => {
    // Given a card holding one recorded result
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    const recorded = await call(live, 'tasks_flow_report', {
      taskId, action: 'record', summary: 'the first wording', prompt: 'do root',
    })
    const resultId = recorded.resultId as string

    // When the model rewrites the text of that result
    const edited = await call(live, 'tasks_flow_report', {
      taskId, action: 'update', resultId, summary: 'the second wording', steps: ['one step'],
    })

    // Then the text changed and the prompt snapshot of the run stayed
    expect(edited.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as { runResults?: Array<{ summary: string; steps: string[]; prompt?: string }> }).runResults ?? []
    expect(results[0]?.summary).toBe('the second wording')
    expect(results[0]?.steps).toEqual(['one step'])
    expect(results[0]?.prompt).toBe('do root')
  })

  it('user rewriting the facts of a run is refused instead of silently dropped', async () => {
    // Given a card holding one recorded result that carries a prompt snapshot
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    const recorded = await call(live, 'tasks_flow_report', {
      taskId, action: 'record', summary: 'the first wording', prompt: 'do root',
    })
    const resultId = recorded.resultId as string

    // When the model offers the prompt snapshot as part of a rewrite
    const edited = await call(live, 'tasks_flow_report', {
      taskId, action: 'update', resultId, summary: 'the second wording', prompt: 'another prompt',
    })

    // Then the board refuses by name and the fact of the run is untouched
    expect(edited.ok).toBe(false)
    expect(edited.code).toBe('fact-not-editable')
    expect(edited.message).toContain('prompt')
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as { runResults?: Array<{ summary: string; prompt?: string }> }).runResults ?? []
    expect(results[0]?.summary).toBe('the first wording')
    expect(results[0]?.prompt).toBe('do root')
  })

  it('user deleting a result leaves the other results of the card', async () => {
    // Given a card holding two recorded results
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)
    const first = await call(live, 'tasks_flow_report', { taskId, action: 'record', summary: 'the first run' })
    await call(live, 'tasks_flow_report', { taskId, action: 'record', summary: 'the second run' })

    // When the model deletes the first one
    const deleted = await call(live, 'tasks_flow_report', { taskId, action: 'delete', resultId: first.resultId })

    // Then only the second result is left on the card
    expect(deleted.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as { runResults?: Array<{ summary: string }> }).runResults ?? []
    expect(results.map(entry => entry.summary)).toEqual(['the second run'])
  })

  it('user clearing the results empties the history of the card', async () => {
    // Given a card holding one recorded result
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', { taskId, action: 'record', summary: 'the only run' })

    // When the model clears the history
    const cleared = await call(live, 'tasks_flow_report', { taskId, action: 'clear' })

    // Then the card holds no result at all
    expect(cleared.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as { runResults?: unknown }).runResults).toBeUndefined()
  })

  it('user reporting on a card this board does not know is told the card is missing', async () => {
    // Given an empty board
    const live = harness()

    // When the model records a result for a card that does not exist
    const refused = await call(live, 'tasks_flow_report', {
      taskId: 'no-such-task', action: 'record', summary: 'nothing',
    })

    // Then the refusal names the missing card
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('task-not-found')
  })

  it('user recording a result without a summary is refused', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the model records a result that says nothing
    const refused = await call(live, 'tasks_flow_report', { taskId, action: 'record', summary: '   ' })

    // Then the refusal asks for a summary and the card holds no result
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('summary-required')
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as { runResults?: unknown }).runResults).toBeUndefined()
  })

  it('user reporting on an archived card is refused', async () => {
    // Given an archived card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_manage', { taskId, action: 'archive' })

    // When the model records a result on it
    const refused = await call(live, 'tasks_flow_report', { taskId, action: 'record', summary: 'too late' })

    // Then the refusal names the archived card and nothing was written
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('archived')
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as { runResults?: unknown }).runResults).toBeUndefined()
  })

  it('user recording only the short outcome is allowed and reads it back', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the model records what is now true, without a full report
    const recorded = await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
    })

    // Then the record is on the card
    expect(recorded.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const results = (get.task as { runResults?: Array<{ result?: string; summary?: string }> }).runResults ?? []
    expect(results).toHaveLength(1)
    expect(results[0]?.result).toBe('the report tool now stores the outcome')
    expect(results[0]?.summary).toBeUndefined()
  })

  it('user recording neither the short outcome nor a report is refused', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the model records a record that says nothing
    const refused = await call(live, 'tasks_flow_report', { taskId, action: 'record', result: '   ' })

    // Then the refusal asks for an outcome and the card holds no result
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('summary-required')
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as { runResults?: unknown }).runResults).toBeUndefined()
  })

  it('user raising a question leaves it on the card and traces it in the record', async () => {
    // Given a plain card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the model records a run that left a question for a human
    const recorded = await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: ['which of the two report formats is the standard one?'],
    })

    // Then the card carries the question and the record traces what it raised
    expect(recorded.ok).toBe(true)
    const get = await call(live, 'tasks_flow_get', { taskId })
    const card = get.task as {
      openQuestions?: Array<{ id: string; text: string; status: string }>
      runResults?: Array<{ raisedQuestions?: string[] }>
    }
    expect(card.openQuestions).toHaveLength(1)
    expect(card.openQuestions?.[0]?.text).toBe('which of the two report formats is the standard one?')
    expect(card.openQuestions?.[0]?.status).toBe('open')
    expect(card.runResults?.[0]?.raisedQuestions).toEqual(['which of the two report formats is the standard one?'])
  })

  it('user closing a question closes it on the card', async () => {
    // Given a card whose run raised a question
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: ['which of the two report formats is the standard one?'],
    })
    const get = await call(live, 'tasks_flow_get', { taskId })
    const card = get.task as { openQuestions?: Array<{ id: string }> }
    const questionId = card.openQuestions?.[0]?.id as string

    // When the model closes that question
    const closed = await call(live, 'tasks_flow_report', { taskId, action: 'resolve-question', questionId })

    // Then the question is closed on the card
    expect(closed.ok).toBe(true)
    const after = await call(live, 'tasks_flow_get', { taskId })
    const questions = (after.task as { openQuestions?: Array<{ status: string }> }).openQuestions ?? []
    expect(questions[0]?.status).toBe('resolved')
  })

  it('user reads a question with its number, its kind and its history', async () => {
    // Given a card whose run raised one informational question
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: [{ text: 'the build takes about a minute', kind: 'info' }],
    })

    // When the model reads the card back
    const get = await call(live, 'tasks_flow_get', { taskId })
    const questions = (get.task as { openQuestions?: Array<Record<string, unknown>> }).openQuestions ?? []

    // Then the question carries the number a link points at, the kind the run
    // stated, and the history of what was said about it
    expect(questions[0]).toMatchObject({ number: 1, kind: 'info', status: 'open', entries: [] })
  })

  it('user answering a question writes an explanation and leaves the question open', async () => {
    // Given a card whose run raised a question
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: ['which of the two report formats is the standard one?'],
    })
    const questionId = (await questionIds(live, taskId))[0] as string

    // When the model answers it
    const answered = await call(live, 'tasks_flow_report', {
      taskId, action: 'answer-question', questionId, text: 'the short format is the standard one',
    })

    // Then the explanation is in the history, written by the model
    expect(answered.ok).toBe(true)
    const question = (await questions(live, taskId))[0]
    expect(question?.status).toBe('open')
    expect(question?.entries).toEqual([
      expect.objectContaining({ kind: 'explanation', author: 'model', text: 'the short format is the standard one' }),
    ])
  })

  it('user answering a question cannot state the decision flag of the person', async () => {
    // Given a card whose run raised a question
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: ['which of the two report formats is the standard one?'],
    })
    const questionId = (await questionIds(live, taskId))[0] as string

    // When the model tries to save its own answer as an architectural decision
    const answered = await call(live, 'tasks_flow_report', {
      taskId, action: 'answer-question', questionId, text: 'the short format is the standard one', decision: true,
    })

    // Then the Host refuses by name, because a decision is the person's
    expect(answered.ok).toBe(false)
    expect(answered.code).toBe('decision-is-the-operators')

    // And the question remembers nothing, because no entry was written
    expect((await questions(live, taskId))[0]?.entries).toEqual([])
  })

  it('user finds no tool that could comment on a question or reopen it', async () => {
    // Given a card whose run raised a question
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)
    await call(live, 'tasks_flow_report', {
      taskId,
      action: 'record',
      result: 'the report tool now stores the outcome',
      openQuestions: ['which of the two report formats is the standard one?'],
    })
    const questionId = (await questionIds(live, taskId))[0] as string

    // When the model tries both operator-only actions through the report tool
    // Then each is rejected before the ledger runs, because the action enum of
    // the tool holds neither of them
    await expect(call(live, 'tasks_flow_report', { taskId, action: 'comment-question', questionId, text: 'the short format wins' })).rejects.toThrow()
    await expect(call(live, 'tasks_flow_report', { taskId, action: 'reopen-question', questionId })).rejects.toThrow()

    // And the question is exactly as it was
    const question = (await questions(live, taskId))[0]
    expect(question?.status).toBe('open')
    expect(question?.entries).toEqual([])
  })
})


describe('inherited permission bindings', () => {
  it('user running a subtask under a confirmed parent is allowed through', async () => {
    // Given a parent the human confirmed at danger-full-access and a subtask under it
    const live = harness({ sessionDefaultPermission: 'read-only' })
    await call(live, 'tasks_flow_create', { title: 'parent', permission: 'danger-full-access' })
    const snapshot = live.host.snapshot()
    const parentId = snapshot.tasks[0]?.id as string
    await call(live, 'tasks_flow_create', { title: 'child', parentId })
    const childId = (await call(live, 'tasks_flow_list')).tasks as Array<{ id: string; title: string }>
    const subtaskId = childId.find(task => task.title === 'child')?.id as string
    live.host.apply('human-confirm', { kind: 'confirm-permission', taskId: parentId })

    // When the user runs the subtask
    const run = await call(live, 'tasks_flow_run', { taskId: subtaskId })

    // Then the attached parent binding carries its confirmation to the child
    expect(run.ok).toBe(true)
  })

  it('user running a subtask whose inherited parent binding is unconfirmed is refused', async () => {
    // Given an elevated parent that no human has confirmed, and a subtask under it
    const live = harness({ sessionDefaultPermission: 'read-only' })
    await call(live, 'tasks_flow_create', { title: 'parent', permission: 'danger-full-access' })
    const parentId = live.host.snapshot().tasks[0]?.id as string
    await call(live, 'tasks_flow_create', { title: 'child', parentId })
    const listed = (await call(live, 'tasks_flow_list')).tasks as Array<{ id: string; title: string }>
    const childId = listed.find(task => task.title === 'child')?.id as string

    // When the user runs the subtask
    const run = await call(live, 'tasks_flow_run', { taskId: childId })

    // Then the inherited binding is gated exactly like a directly pinned one
    expect(run.ok).toBe(false)
    expect(run.code).toBe('confirmation-required')
  })

  it('user detaching a subtask with an inherited binding leaves nothing elevated on it', async () => {
    // Given a confirmed elevated parent and a subtask that never pinned its own permission
    const live = harness({ sessionDefaultPermission: 'read-only' })
    await call(live, 'tasks_flow_create', { title: 'parent', permission: 'danger-full-access' })
    const parentId = live.host.snapshot().tasks[0]?.id as string
    await call(live, 'tasks_flow_create', { title: 'child', parentId })
    const listed = (await call(live, 'tasks_flow_list')).tasks as Array<{ id: string; title: string }>
    const childId = listed.find(task => task.title === 'child')?.id as string
    live.host.apply('human-confirm', { kind: 'confirm-permission', taskId: parentId })

    // When the agent detaches the subtask
    await call(live, 'tasks_flow_set_parent', { taskId: childId, parentId: '' })
    const detail = await call(live, 'tasks_flow_get', { taskId: childId })
    const task = detail.task as { parentId?: string; permission?: string; permissionConfirmedAt?: number }

    // Then the card is a root holding neither the binding nor the confirmation,
    // so one confirmed parent cannot mint detached confirmed elevated cards
    expect(task.parentId).toBeUndefined()
    expect(task.permission).toBeUndefined()
    expect(task.permissionConfirmedAt).toBeUndefined()
  })
})

describe('task registration rebinding', () => {
  it('operator whose tool registry provider is replaced gets the tools registered again', () => {
    // Given an activation served by one registry instance
    const live = activate(Config({ enabled: true }), true)
    activations.push(live)
    // The board's own tools, plus whatever provider extensions the assembly
    // contributed into the same registry.
    const registered = live.registered.length
    expect(live.registered).toEqual(expect.arrayContaining([...TASKS_FLOW_TOOL_NAMES]))
    expect(registered).toBeGreaterThanOrEqual(TASKS_FLOW_TOOL_NAMES.length)

    // When cordis unloads that provider fiber and re-runs the injected callback
    live.replaceRegistry()

    // Then the new registry receives the tools instead of the guard short-circuiting
    expect(live.registered).toHaveLength(registered)
  })
})
describe('team runs are gone from the tool surface', () => {
  it('user creating a card never gets a team opt-in even when the argument is sent', async () => {
    // Given a fresh board
    const live = harness()

    // When a caller still sends the retired argument
    const created = await call(live, 'tasks_flow_create', { title: 'root', teamRun: true })

    // Then the card carries no team opt-in, and the tool surface advertises none
    expect(created.ok).toBe(true)
    const task = created.task as { id: string; teamRun?: boolean }
    expect(task.teamRun).toBeUndefined()
    const run = await call(live, 'tasks_flow_run', { taskId: task.id })
    expect(run.ok).toBe(true)
  })

  it('user reading the tool definitions finds no teamRun parameter and no team wording', () => {
    // Given a live board service
    const live = harness()

    // When the whole surface is read
    // Then no tool offers the retired team opt-in, and the run tool states the
    // single-session shape and the write-back instead
    for (const definition of live.tools) {
      expect(JSON.stringify(definition.parameters ?? {})).not.toContain('teamRun')
      expect(definition.description).not.toContain('Agent Team')
    }
    const run = live.tools.find(definition => definition.name === 'tasks_flow_run')
    expect(run?.description).toContain('ONE session')
    expect(run?.description).toContain('subagent')
    const manage = live.tools.find(definition => definition.name === 'tasks_flow_manage')
    expect(manage?.description).toContain('backfill every subtask card')
  })
})

describe('tasks_flow_update', () => {
  it('user editing one field leaves the other fields untouched', async () => {
    // Given a card with content and a pinned model
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', description: 'keep me', prompt: 'do root', model: 'p/m', type: 'bug' })
    const taskId = await onlyTaskId(live)

    // When the user changes only the title
    const updated = await call(live, 'tasks_flow_update', { taskId, title: 'renamed' })

    // Then the title changed and the description, prompt and model survived
    const task = updated.task as { title: string; description: string; prompt: string; model: string }
    expect(task.title).toBe('renamed')
    expect(task.description).toBe('keep me')
    expect(task.prompt).toBe('do root')
    expect(task.model).toBe('p/m')
  })

  it('user clearing the pinned permission with an empty value falls back to the session default', async () => {
    // Given a card pinned to a permission
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', permission: 'workspace-write' })
    const taskId = await onlyTaskId(live)

    // When the user clears the field
    const updated = await call(live, 'tasks_flow_update', { taskId, permission: '' })

    // Then no permission pin remains
    expect((updated.task as { permission?: string }).permission).toBeUndefined()
  })

  it('user sending a run prompt for a feature changes nothing of the card kind', async () => {
    // Given a feature (a root card)
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user sends a run prompt for it
    const updated = await call(live, 'tasks_flow_update', { taskId, prompt: 'do root' })

    // Then the card carries no run prompt at all
    const task = updated.task as Record<string, unknown>
    expect(task.type).toBe('feature')
    expect(task).not.toHaveProperty('prompt')
  })

  it('user submitting an edit with no fields at all gets a refusal', async () => {
    // Given a card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the user submits an empty patch
    const refused = await call(live, 'tasks_flow_update', { taskId })

    // Then nothing is written and the refusal says why
    expect(refused.ok).toBe(false)
    expect(refused.code).toBe('nothing-to-change')
  })
})

describe('board switched off', () => {
  it('operator switching the board off makes a tool call fail closed', async () => {
    // Given a card on an active board
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root' })
    const taskId = await onlyTaskId(live)

    // When the operator switches the board off and the agent runs the card
    live.host.setConfiguration(false, false)
    const refused = await call(live, 'tasks_flow_run', { taskId })

    // Then the Host refuses the work instead of executing it
    expect(refused.ok).toBe(false)
    expect(String(refused.message)).toContain('disabled')
  })
})

/** The write protocol a volatile reference shares across cosmokit copies. */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

interface Activation {
  registered: string[]
  commit: (field: 'enabled', value: boolean) => void
  /** Mimic cordis replacing the injected service's provider fiber. */
  replaceRegistry: () => void
  dispose: () => void
}

/**
 * Activate the real plugin against a capture-only context that serves — or
 * withholds — the optional tool registry, and record the tool registrations.
 */
function activate(config: ReturnType<typeof Config>, registry: boolean): Activation {
  const registered: string[] = []
  const disposers: Array<() => void> = []
  let volatileListener: (() => void) | undefined
  let injectCallback: (() => unknown) | undefined
  let injectDisposer: (() => void) | undefined
  const tools = {
    register: (tool: ToolDefinition) => {
      registered.push(tool.name)
      return () => {
        const index = registered.indexOf(tool.name)
        if (index >= 0) registered.splice(index, 1)
      }
    },
  }
  const callInject = (): void => {
    const dispose = injectCallback?.()
    injectDisposer = typeof dispose === 'function' ? dispose as () => void : undefined
  }
  const ctx = {
    typertGateway: gateway(),
    workspaceRegistry: {},
    agents: { get: () => undefined },
    commands: { execute: async () => undefined },
    get: (name: string) => name === 'tools' && registry ? tools : undefined,
    inject: (names: readonly string[], callback: () => unknown) => {
      if (!names.includes('tools')) return () => {}
      injectCallback = callback
      // Cordis runs the callback once the injected service is available.
      callInject()
      return () => { injectDisposer?.(); injectDisposer = undefined }
    },
    systemPrompt: { section: () => () => {} },
    webServer: { register: () => () => {} },
    effect: (body: () => unknown) => {
      const dispose = body()
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
    },
    on: (name: string, listener: () => void) => {
      if (name === 'loader/volatile-update') volatileListener = listener
    },
  }
  apply(ctx as never, config)
  return {
    registered,
    commit: (field, value) => {
      const ref = config[field] as unknown as Record<symbol, (next: unknown) => void>
      ref[VOLATILE_WRITE](value)
      volatileListener?.()
    },
    replaceRegistry: () => {
      // Cordis unloads the provider's dependent fiber (its disposer runs) and
      // then re-runs the callback against the replacement service instance.
      injectDisposer?.()
      injectDisposer = undefined
      registered.splice(0)
      callInject()
    },
    dispose: () => {
      for (const dispose of disposers.splice(0)) dispose()
      injectDisposer?.()
      injectDisposer = undefined
    },
  }
}

describe('tool registration lifecycle', () => {
  it('operator switching the board off unregisters the agent tools and back on restores them', () => {
    // Given an activated board whose runtime serves a tool registry
    const live = activate(Config({ enabled: true }), true)
    activations.push(live)

    // Then every board tool is registered, alongside any provider tools
    const registered = live.registered.length
    expect(live.registered).toEqual(expect.arrayContaining([...TASKS_FLOW_TOOL_NAMES]))

    // When the operator switches the board off
    live.commit('enabled', false)

    // Then no tool answers, and switching it on registers them again
    expect(live.registered).toHaveLength(0)
    live.commit('enabled', true)
    expect(live.registered).toHaveLength(registered)
  })

  it('operator on a runtime without a tool registry still mounts the board', () => {
    // Given a runtime that serves no tool registry
    const live = activate(Config({ enabled: true }), false)
    activations.push(live)

    // When the activation completes
    // Then it registers nothing and does not fail the mount
    expect(live.registered).toHaveLength(0)
  })
})

describe('optional registry resolution', () => {
  it('operator whose context refuses service lookups gets no registry instead of a crash', () => {
    // Given a capture-only context whose service lookup throws
    const refusing = { get: () => { throw new Error('no service layer') } } as unknown as Context

    // When the registry is resolved
    const registry = resolveToolRegistry(refusing)

    // Then the board degrades to no tools instead of throwing
    expect(registry).toBeUndefined()
  })
})


describe('a card whose run a provider takes over', () => {
  /** Register a provider that takes every run over and describes its cards. */
  function withProvider(live: Harness, options: { refuse?: boolean } = {}): void {
    live.host.registerExtension({
      id: 'remote-test',
      apiVersion: 1,
      start(face) {
        face.launch?.intercept(() => options.refuse === true
          ? { kind: 'refuse', code: 'run-active', reason: 'a run is already in flight' }
          : { kind: 'external' })
      },
      describeTask: task => ({ host: 'box', agent: 'claude', mode: 'direct', canFollowUp: true, localPermission: false, runId: 'r-' + task.id }),
      describeRun: taskId => ({ executionId: 'e-1', runId: 'r-' + taskId, logPath: 'box:/state/runs/r/stdout.log', target: { host: 'box' }, estimatedDurationMs: 1000, next: 'wait with the provider tool' }),
    })
  }

  it('operator running the card gets the provider handle at the top level instead of an empty list', async () => {
    // Given a provider that takes every run over
    const live = harness()
    withProvider(live)
    await call(live, 'tasks_flow_create', { title: 'remote job', prompt: 'p' })
    const taskId = await onlyTaskId(live)

    // When the card is run through the board tool
    const run = await call(live, 'tasks_flow_run', { taskId })

    // Then the handle is lifted to the top level and the note names the next call
    expect(run.ok).toBe(true)
    expect(run.started).toEqual([])
    expect(run).toMatchObject({ executionId: 'e-1', runId: 'r-' + taskId, logPath: 'box:/state/runs/r/stdout.log', estimatedDurationMs: 1000 })
    expect(run.note).toBe('wait with the provider tool')
  })

  it('operator reading list and get sees the provider summary on the card', async () => {
    // Given a provider that describes its cards
    const live = harness()
    withProvider(live)
    await call(live, 'tasks_flow_create', { title: 'remote job', prompt: 'p' })
    const taskId = await onlyTaskId(live)

    // When the card is listed and read
    const list = await call(live, 'tasks_flow_list')
    const get = await call(live, 'tasks_flow_get', { taskId })

    // Then both carry the remote summary, and a card outside the Host reports no pending permission
    const row = (list.tasks as Array<Record<string, unknown>>)[0]
    expect(row?.remote).toMatchObject({ provider: 'remote-test', host: 'box', agent: 'claude', canFollowUp: true })
    expect((get.task as Record<string, unknown>).remote).toMatchObject({ host: 'box' })
    expect(row?.permissionPending).toBeUndefined()
  })

  it('operator running a card the provider refuses hears the provider code', async () => {
    // Given a provider that refuses the launch
    const live = harness()
    withProvider(live, { refuse: true })
    await call(live, 'tasks_flow_create', { title: 'remote job', prompt: 'p' })
    const taskId = await onlyTaskId(live)

    // When the card is run
    const run = await call(live, 'tasks_flow_run', { taskId })

    // Then the refusal carries the stable code and the card did not move
    expect(run).toMatchObject({ ok: false, code: 'run-active', message: 'a run is already in flight' })
    const get = await call(live, 'tasks_flow_get', { taskId })
    expect((get.task as Record<string, unknown>).status).toBe('todo')
  })
})

describe('board identity against a second board in the same profile', () => {
  it('operator reads every tool description and finds the board named in it', () => {
    // Given a live board service
    const live = harness()

    // When the tool surface is read
    const descriptions = live.tools.map(tool => tool.description)

    // Then every description names this board by name, by package and by ledger
    for (const description of descriptions) {
      expect(description).toContain('Tasks Flow')
      expect(description).toContain('@local/dsh-tasks-flow')
      expect(description).toContain('$DSH_HOME/tasks-flow/ledger-v2.json')
    }
  })

  it('operator reads every tool description and finds the other board family named in it', () => {
    // Given a live board service
    const live = harness()

    // When the tool surface is read
    const descriptions = live.tools.map(tool => tool.description)

    // Then every description separates this board from the upstream family
    for (const description of descriptions) {
      expect(description).toContain('task_board_*')
    }
  })

  it('operator reads the create tool description and finds the foreign-card rule in it', () => {
    // Given a live board service
    const live = harness()

    // When the create tool description is read
    const create = live.tools.find(tool => tool.name === 'tasks_flow_create')

    // Then it states the rule that stops the cross-board copy
    expect(create?.description).toContain('Never re-create a card that belongs to another board')
  })

  it('operator points every card tool at a foreign card id and hears the board refuse it', async () => {
    // Given a board holding one card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When every id-taking tool is pointed at a card of the other board
    const attempts = [
      await call(live, 'tasks_flow_get', { taskId: 'foreign-card-id' }),
      await call(live, 'tasks_flow_update', { taskId: 'foreign-card-id', title: 'x' }),
      await call(live, 'tasks_flow_run', { taskId: 'foreign-card-id' }),
      await call(live, 'tasks_flow_manage', { taskId: 'foreign-card-id', action: 'move-done' }),
      await call(live, 'tasks_flow_schedule', { taskId: 'foreign-card-id', enabled: true, cron: '0 9 * * *' }),
      await call(live, 'tasks_flow_report', { taskId: 'foreign-card-id', action: 'record', summary: 'not mine' }),
    ]

    // Then every refusal names this board and refuses the copy instead of
    // reading as "the card does not exist"
    for (const attempt of attempts) {
      expect(attempt.ok).toBe(false)
      const message = String(attempt.message)
      expect(message).toContain('Tasks Flow')
      expect(message).toContain('@local/dsh-tasks-flow')
      expect(message).toContain('do not create a copy of it here')
    }

    // And a foreign id offered as the parent is refused the same way
    const linked = await call(live, 'tasks_flow_set_parent', { taskId, parentId: 'foreign-card-id' })
    expect(linked.ok).toBe(false)
    expect(linked.code).toBe('parent-not-found')
    expect(String(linked.message)).toContain('Tasks Flow')
    expect(String(linked.message)).toContain('foreign-card-id')
  })

  it('operator offers a foreign parent id and is refused before a subtask is minted', async () => {
    // Given a board holding one card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })

    // When a subtask is created under a parent of the other board
    const created = await call(live, 'tasks_flow_create', { title: 'child', parentId: 'foreign-parent-id' })

    // Then the refusal names this board and no card is minted
    expect(created.ok).toBe(false)
    expect(created.code).toBe('parent-not-found')
    expect(String(created.message)).toContain('Tasks Flow')
    expect(String(created.message)).toContain('foreign-parent-id')
    const list = await call(live, 'tasks_flow_list')
    expect(list.total).toBe(1)
  })

  it('operator lists the board and reads a card and finds the board identity in both answers', async () => {
    // Given a board holding one card
    const live = harness()
    await call(live, 'tasks_flow_create', { title: 'root', prompt: 'do root' })
    const taskId = await onlyTaskId(live)

    // When the board is listed and the card is read
    const list = await call(live, 'tasks_flow_list')
    const get = await call(live, 'tasks_flow_get', { taskId })

    // Then both name the board and its ledger
    expect(list.board).toMatchObject({
      board: 'Tasks Flow',
      boardPackage: '@local/dsh-tasks-flow',
      boardLedger: '$DSH_HOME/tasks-flow/ledger-v2.json',
    })
    expect(get.board).toBe('Tasks Flow')
    expect(get.boardLedger).toBe('$DSH_HOME/tasks-flow/ledger-v2.json')
  })

  it('operator lists an empty board and finds the board identity in the answer', async () => {
    // Given an empty board
    const live = harness()

    // When the board is listed
    const list = await call(live, 'tasks_flow_list')

    // Then the answer says which board is empty
    expect(list.total).toBe(0)
    expect(list.board).toMatchObject({ board: 'Tasks Flow', boardLedger: '$DSH_HOME/tasks-flow/ledger-v2.json' })
  })
})
