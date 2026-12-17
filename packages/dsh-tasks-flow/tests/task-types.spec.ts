/**
 * Card kinds: the three kinds (feature, task, bug), the tree shape they form,
 * the fact that a bug follows the same workflow as every other card, and the
 * fact that the chosen kind travels with the card through the create path, the
 * wire gate and the ledger.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  allowedTaskTypes,
  canOwnChildren,
  childTaskType,
  CHILD_TASK_TYPES,
  isAllowedTaskType,
  isStandaloneType,
  ROOT_TASK_TYPES,
  taskTypeOf,
  typeKeyOf,
  unknownTypeOf,
} from '../src/core/task-type.ts'
import { nextRunAtMs } from '../src/core/schedule.ts'
import { ALL_STATUSES, ALL_TASK_TYPES, createTask, withSchedule, type TaskRecord, type TaskType } from '../src/core/tasks.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { applySetParent } from '../src/core/use-cases/task-parent.ts'
import { HostTaskLedger, stampTaskTypes } from '../src/host-ledger.ts'
import { TASKS_FLOW_SCHEMA_VERSION, parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

describe('the kinds of a card', () => {
  it('user reading a card that states no kind sees the kind its position implies', () => {
    // Given a card written before the kind existed, with and without a parent
    const root = task('root')
    const child = task('child', { parentId: 'root' })

    // When the kind is read
    // Then the position decides: a root card is a feature, a card under one is a task
    expect(taskTypeOf(root)).toBe('feature')
    expect(taskTypeOf(child)).toBe('task')
  })

  it('user sees that only a feature owns a list of tasks', () => {
    // Given the five kinds the board knows
    const kinds = ['feature', 'task', 'bug', 'research', 'experiment'] as const

    // When the user asks which of them may own children
    // Then only the feature may, and only the feature produces children
    expect(kinds).toHaveLength(5)
    expect(canOwnChildren('feature')).toBe(true)
    expect(canOwnChildren('task')).toBe(false)
    expect(canOwnChildren('bug')).toBe(false)
    expect(canOwnChildren('research')).toBe(false)
    expect(canOwnChildren('experiment')).toBe(false)
    expect(childTaskType('feature')).toBe('task')
    expect(childTaskType('task')).toBeUndefined()
    expect(childTaskType('bug')).toBeUndefined()
    // A defect and a research card may hang under a feature: only the
    // experiment card stands on its own
    expect(isStandaloneType('bug')).toBe(false)
    expect(isStandaloneType('research')).toBe(false)
    expect(isStandaloneType('experiment')).toBe(true)
    expect(isStandaloneType('feature')).toBe(false)
  })

  it('user sees a bug card follow the same workflow as every other card', () => {
    // Given a bug card on the board
    const bug = task('bug', { type: 'bug', status: 'todo' })

    // When the user asks which columns a bug card may sit in
    // Then it sits in the shared columns like every other card: the kind is
    // the only thing that tells a bug apart, and it carries no status of its own
    expect(ALL_STATUSES).toHaveLength(6)
    expect(ALL_STATUSES).toContain(bug.status)
  })
})

describe('creating a card of a chosen kind', () => {
  it('user creating a root card chooses a feature or a bug and the kind is stored', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator creates a root card of each root kind
    const feature = applyCreateTask(board, { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')
    const bug = applyCreateTask(board, { workspaceId: 'ws-1', title: 'b', description: '', prompt: 'p', type: 'bug' }, NOW, 'b')

    // Then the card carries the kind it was created as
    expect(feature.task?.type).toBe('feature')
    expect(bug.task?.type).toBe('bug')
  })

  it('user creating a root card without naming a kind gets a feature', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator creates a root card without naming a kind
    const created = applyCreateTask(board, { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'p' }, NOW, 'f')

    // Then it is a feature: the kind the old root card became
    expect(created.task?.type).toBe('feature')
  })

  it('user creating a root task is refused because a task hangs under a feature', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator tries to create a root card as a task
    const created = applyCreateTask(board, { workspaceId: 'ws-1', title: 't', description: '', prompt: 'p', type: 'task' }, NOW, 't')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('a task must hang under a feature')
  })

  it('operator sees the board place a board-owned root task alone on the planning columns', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the host creates the bootstrap card of the test-infrastructure queue
    const created = applyCreateTask(board, {
      workspaceId: 'ws-1',
      title: 't', description: '', prompt: 'p', type: 'task', boardOwned: true,
    }, NOW, 't')

    // Then the root task exists, unparented, with the kind it was created as
    expect(created.task?.type).toBe('task')
    expect(created.task?.parentId).toBeUndefined()
  })

  it('user creating a card under a feature gets a task', () => {
    // Given a feature on the board
    const feature = applyCreateTask([], { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')

    // When the operator creates a card under it
    const child = applyCreateTask(feature.tasks, { workspaceId: 'ws-1', title: 't', description: '', prompt: 'p', parentId: 'f' }, NOW, 't')

    // Then it is a task of that feature
    expect(child.task?.type).toBe('task')
    expect(child.task?.parentId).toBe('f')
  })

  it('user naming a kind a position does not allow is refused', () => {
    // Given a feature on the board
    const feature = applyCreateTask([], { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')

    // When the operator tries to create a feature under that feature
    const created = applyCreateTask(feature.tasks, { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'p', parentId: 'f', type: 'feature' }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('must be a task')
  })

  it('user creating a card under a task is refused because a task is a leaf', () => {
    // Given a feature with one task
    const feature = applyCreateTask([], { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')
    const child = applyCreateTask(feature.tasks, { workspaceId: 'ws-1', title: 't', description: '', prompt: 'p', parentId: 'f' }, NOW, 't')

    // When the operator tries to create a card under that task
    const created = applyCreateTask(child.tasks, { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'p', parentId: 't' }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('cannot own subtasks')
  })

  it('user creating a card under a bug is refused because a bug stands alone', () => {
    // Given a bug on the board
    const bug = applyCreateTask([], { workspaceId: 'ws-1', title: 'b', description: '', prompt: 'p', type: 'bug' }, NOW, 'b')

    // When the operator tries to create a card under that bug
    const created = applyCreateTask(bug.tasks, { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'p', parentId: 'b' }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('cannot own subtasks')
  })
})

describe('moving a card into and out of a tree', () => {
  it('user linking a free card under a feature makes it a task', () => {
    // Given a feature and a free card
    const tasks = [task('f', { type: 'feature' }), task('free')]

    // When the user links the free card under the feature
    const linked = applySetParent(tasks, 'free', 'f', NOW)

    // Then it is one of the feature's tasks
    expect(linked.applied).toBe(true)
    expect(linked.tasks.find(entry => entry.id === 'free')?.type).toBe('task')
    expect(linked.tasks.find(entry => entry.id === 'free')?.parentId).toBe('f')
  })

  it('user detaching a task returns it to the root as a feature', () => {
    // Given a feature with one task
    const tasks = [task('f', { type: 'feature' }), task('t', { type: 'task', parentId: 'f' })]

    // When the user detaches the task
    const detached = applySetParent(tasks, 't', null, NOW)

    // Then it is a root card again, and a root card is a feature
    expect(detached.applied).toBe(true)
    expect(detached.tasks.find(entry => entry.id === 't')?.parentId).toBeUndefined()
    expect(detached.tasks.find(entry => entry.id === 't')?.type).toBe('feature')
  })

  it('user attaching a card under a task is refused because a task is a leaf', () => {
    // Given a feature with a task and a free card
    const tasks = [task('f', { type: 'feature' }), task('t', { type: 'task', parentId: 'f' }), task('free')]

    // When the user links the free card under the task
    const linked = applySetParent(tasks, 'free', 't', NOW)

    // Then the link is refused and the card stays where it was
    expect(linked.applied).toBe(false)
    expect(linked.error).toContain('cannot own subtasks')
  })

  it('user attaching a bug under a feature keeps it a bug of that feature', () => {
    // Given a feature and a bug
    const tasks = [task('f', { type: 'feature' }), task('b', { type: 'bug' })]

    // When the user links the bug under the feature
    const linked = applySetParent(tasks, 'b', 'f', NOW)

    // Then it is a bug of that feature: the kind is what the card IS
    expect(linked.applied).toBe(true)
    expect(linked.tasks.find(entry => entry.id === 'b')?.type).toBe('bug')
    expect(linked.tasks.find(entry => entry.id === 'b')?.parentId).toBe('f')
  })
})

describe('the kind on the wire and in the ledger', () => {
  it('user creating a card through the wire is accepted for every kind the build knows and refused for anything else', () => {
    // Given the create action on the wire
    const action = (type: string) => ({
      requestId: `create-${type}`,
      action: { kind: 'create', id: `card-${type}`, input: { workspaceId: 'ws-1', title: 'a', description: '', prompt: 'p', type } },
    })

    // When the operator creates a card of each kind through the wire
    const accepted = ALL_TASK_TYPES.map(type => parseActionEnvelope(action(type)))

    // Then each kind passes the wire gate
    expect(accepted.every(envelope => envelope !== undefined)).toBe(true)

    // And a made-up kind does not
    expect(parseActionEnvelope({
      requestId: 'create-epic',
      action: { kind: 'create', id: 'card-epic', input: { workspaceId: 'ws-1', title: 'a', description: '', prompt: 'p', type: 'epic' } },
    })).toBeUndefined()
  })

  it('user creating a bug through the wire sees the chosen kind carried into the action', () => {
    // Given the create action on the wire
    const action = {
      requestId: 'create-bug',
      action: { kind: 'create', id: 'card-1', input: { workspaceId: 'ws-1', title: 'b', description: '', prompt: 'p', type: 'bug' } },
    }

    // When the operator creates a bug through the wire
    const envelope = parseActionEnvelope(action)

    // Then the action carries the kind
    expect(envelope?.action).toMatchObject({ kind: 'create', input: { workspaceId: 'ws-1', type: 'bug' } })
  })

  it('user importing a card sees the kind it states kept', () => {
    // Given a browser document that states a kind
    const action = {
      requestId: 'import-bug',
      action: {
        kind: 'import',
        sourceId: 'browser-a',
        tasks: [{
          id: 'card-1',
          title: 'b',
          description: '',
          prompt: 'p',
          type: 'bug',
          status: 'todo',
          createdAt: NOW,
          updatedAt: NOW,
          executions: [],
        }],
      },
    }

    // When a card is imported with a kind
    const envelope = parseActionEnvelope(action)

    // Then the kind survives the import
    expect(envelope?.action.kind === 'import' ? envelope.action.tasks[0] : undefined).toMatchObject({ type: 'bug' })
  })

  it('user loading a ledger sees the kind stamped onto a card that states none', () => {
    // Given a pre-v13 row without a kind: a root card and a card under it
    const rows = [task('root'), task('child', { parentId: 'root' })]

    // When the ledger stamps them
    const stamped = stampTaskTypes(rows)

    // Then the root card became a feature and the card under it a task
    expect(stamped[0].type).toBe('feature')
    expect(stamped[1].type).toBe('task')
  })

  it('user loading a ledger sees the stated kind kept and the document written as the current generation', () => {
    // Given a scratch ledger with one feature and one bug
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-kind-'))
    try {
      writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
        schemaVersion: 12,
        revision: 3,
        tasks: [
          { id: 'f', title: 'Feature', description: '', prompt: '', type: 'feature', status: 'todo', createdAt: NOW, updatedAt: NOW, executions: [] },
          { id: 'b', title: 'Bug', description: '', prompt: '', type: 'bug', status: 'todo', createdAt: NOW, updatedAt: NOW, executions: [] },
        ],
        scheduler: { timeZone: 'UTC', ledgerId: 'ledger-kind' },
        recentRequests: [],
      }), 'utf8')

      // When the Host loads it
      const ledger = new HostTaskLedger(root, () => NOW)

      // Then every card keeps the kind it states
      expect(ledger.state().tasks.find(task => task.id === 'f')?.type).toBe('feature')
      expect(ledger.state().tasks.find(task => task.id === 'b')?.type).toBe('bug')

      // And the document on disk is the current generation
      const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
      expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
      ledger.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('a card of a kind this build does not know', () => {
  it('user running a card of an unknown kind sees the run refused and the card left alone', () => {
    // Given a card in the registry that states a kind this build does not know
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-unknown-kind-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      ledger.applyRequest('import', {
        kind: 'import',
        sourceId: 'browser',
        tasks: [task('epic', { type: 'epic' })],
      })

      // When the operator runs that card
      expect(() => ledger.applyRequest('run', { kind: 'run', taskId: 'epic' })).toThrow('unknown card kind: epic')

      // Then the card keeps the kind it was written with, opens no run and waits for a human
      const card = ledger.state().tasks.find(entry => entry.id === 'epic')
      expect(card?.type).toBe('epic')
      expect(card?.executions).toHaveLength(0)
      expect(card?.status).toBe('todo')
      ledger.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('user whose scheduled card of an unknown kind comes due sees the occurrence skipped', () => {
    // Given a scheduled card of a kind this build does not know
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-unknown-schedule-'))
    try {
      const ledger = new HostTaskLedger(root, () => NOW)
      const due = nextRunAtMs('* * * * *', NOW)!
      const scheduled = withSchedule(task('epic', { type: 'epic' }), {
        enabled: true, cron: '* * * * *', nextRunAt: due, lastTriggeredAt: undefined,
      }, NOW)
      ledger.applyRequest('import', { kind: 'import', sourceId: 'browser', tasks: [scheduled] })

      // When the occurrence comes due
      const opened = ledger.openScheduled('epic', due)

      // Then nothing ran, the rule says why and its budget is untouched
      expect(opened).toEqual([])
      expect(ledger.state().scheduler.error).toContain('unknown card kind epic')
      const card = ledger.state().tasks.find(entry => entry.id === 'epic')
      expect(card?.executions).toHaveLength(0)
      expect(card?.schedule?.runCount).toBe(0)
      ledger.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('user reading a card of an unknown kind sees it marked instead of a feature', () => {
    // Given a card that states a kind this build does not know
    const card = task('epic', { type: 'epic' })

    // When the board reads the kind of that card
    // Then it has none of the known kinds, keeps the name it was written with and is marked as unknown
    expect(taskTypeOf(card)).toBeUndefined()
    expect(unknownTypeOf(card)).toBe('epic')
    expect(typeKeyOf(card)).toBe('type.unknown')
  })

  it('user moving a card of an unknown kind is refused because the kind cannot be read', () => {
    // Given a feature and a card of a kind this build does not know
    const tasks = [task('f', { type: 'feature' }), task('epic', { type: 'epic' })]

    // When the user links that card under the feature
    const moved = applySetParent(tasks, 'epic', 'f', NOW)

    // Then the move is refused and the card stays where it was
    expect(moved.applied).toBe(false)
    expect(moved.error).toContain('the card kind is unknown')
    expect(moved.tasks.find(entry => entry.id === 'epic')?.parentId).toBeUndefined()
  })

  it('user moving a research card under a feature keeps it a research card of that feature', () => {
    // Given a feature and a research card
    const tasks = [task('f', { type: 'feature' }), task('r', { type: 'research' })]

    // When the user links the research card under the feature
    const moved = applySetParent(tasks, 'r', 'f', NOW)

    // Then it is a research card of that feature
    expect(moved.applied).toBe(true)
    expect(moved.tasks.find(entry => entry.id === 'r')?.type).toBe('research')
    expect(moved.tasks.find(entry => entry.id === 'r')?.parentId).toBe('f')
  })

  it('user moving an experiment card under a feature is refused because an experiment card stands alone', () => {
    // Given a feature and an experiment card
    const tasks = [task('f', { type: 'feature' }), task('e', { type: 'experiment' })]

    // When the user links the experiment card under the feature
    const moved = applySetParent(tasks, 'e', 'f', NOW)

    // Then the move is refused and the experiment card stays standalone
    expect(moved.applied).toBe(false)
    expect(moved.error).toContain('an experiment card is standalone')
    expect(moved.tasks.find(entry => entry.id === 'e')?.parentId).toBeUndefined()
  })

  it('user creating a card of an unknown kind is refused because no rule of this build can read it', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator asks for a card of a kind this build does not know
    const created = applyCreateTask(board, { workspaceId: 'ws-1', title: 'x', description: '', prompt: 'p', type: 'epic' as unknown as TaskType }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('unknown card kind')
  })

  it('user reading a root card written before the kinds existed still sees a feature', () => {
    // Given a card that states no kind at all
    const card = task('root')

    // When the board reads the kind of that card
    // Then it is the feature its position implies: a card without a kind is an old record, not an unknown one
    expect(taskTypeOf(card)).toBe('feature')
    expect(unknownTypeOf(card)).toBeUndefined()
  })

  it('user creating a card sees the set of kinds the position allows', () => {
    // Given the kinds the board knows
    // When the user asks which kinds a root card and a card under a feature may have
    // Then a root card is one of the four root kinds and a card under a feature
    // is a task, a research card or a bug card and nothing else
    expect(ALL_TASK_TYPES).toEqual(['feature', 'task', 'bug', 'research', 'experiment'])
    expect(ROOT_TASK_TYPES).toEqual(['feature', 'bug', 'research', 'experiment'])
    expect(CHILD_TASK_TYPES).toEqual(['task', 'research', 'bug'])
    expect(allowedTaskTypes(false)).toEqual(ROOT_TASK_TYPES)
    expect(allowedTaskTypes(true)).toEqual(['task', 'research', 'bug'])
    expect(isAllowedTaskType('research', false)).toBe(true)
    expect(isAllowedTaskType('research', true)).toBe(true)
    expect(isAllowedTaskType('bug', true)).toBe(true)
    expect(isAllowedTaskType('experiment', true)).toBe(false)
    expect(isAllowedTaskType('task', false)).toBe(false)
  })
})
