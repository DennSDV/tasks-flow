/**
 * Card kinds: the three kinds (feature, task, bug), the tree shape they form,
 * the bug workflow's stages, and the fact that the chosen kind travels with the
 * card through the create path, the wire gate and the ledger.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ALL_BUG_STAGES, bugStageOf } from '../src/core/bug-workflow.ts'
import { canOwnChildren, childTaskType, isStandaloneType, taskTypeOf } from '../src/core/task-type.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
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
    // Given the three kinds the board knows
    const kinds = ['feature', 'task', 'bug'] as const

    // When the user asks which of them may own children
    // Then only the feature may, and only the feature produces a task child
    expect(kinds).toHaveLength(3)
    expect(canOwnChildren('feature')).toBe(true)
    expect(canOwnChildren('task')).toBe(false)
    expect(canOwnChildren('bug')).toBe(false)
    expect(childTaskType('feature')).toBe('task')
    expect(childTaskType('task')).toBeUndefined()
    expect(childTaskType('bug')).toBeUndefined()
    expect(isStandaloneType('bug')).toBe(true)
    expect(isStandaloneType('feature')).toBe(false)
  })

  it('user sees a bug card read its column as a stage of the bug workflow', () => {
    // Given the seven columns of the board
    const columns = ['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'] as const

    // When the user asks which bug stage each column stands for
    // Then every column stands for exactly one stage of the bug workflow
    expect(columns).toHaveLength(7)
    expect(bugStageOf('backlog')).toBe('reported')
    expect(bugStageOf('todo')).toBe('triaged')
    expect(bugStageOf('running')).toBe('fixing')
    expect(bugStageOf('test')).toBe('verifying')
    expect(bugStageOf('review')).toBe('verifying')
    expect(bugStageOf('done')).toBe('resolved')
    expect(bugStageOf('failed')).toBe('rejected')
    expect(ALL_BUG_STAGES).toHaveLength(6)
  })
})

describe('creating a card of a chosen kind', () => {
  it('user creating a root card chooses a feature or a bug and the kind is stored', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator creates a root card of each root kind
    const feature = applyCreateTask(board, { title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')
    const bug = applyCreateTask(board, { title: 'b', description: '', prompt: 'p', type: 'bug' }, NOW, 'b')

    // Then the card carries the kind it was created as
    expect(feature.task?.type).toBe('feature')
    expect(bug.task?.type).toBe('bug')
  })

  it('user creating a root card without naming a kind gets a feature', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator creates a root card without naming a kind
    const created = applyCreateTask(board, { title: 'f', description: '', prompt: 'p' }, NOW, 'f')

    // Then it is a feature: the kind the old root card became
    expect(created.task?.type).toBe('feature')
  })

  it('user creating a root task is refused because a task hangs under a feature', () => {
    // Given the board with no card on it
    const board: TaskRecord[] = []

    // When the operator tries to create a root card as a task
    const created = applyCreateTask(board, { title: 't', description: '', prompt: 'p', type: 'task' }, NOW, 't')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('a task must hang under a feature')
  })

  it('user creating a card under a feature gets a task', () => {
    // Given a feature on the board
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')

    // When the operator creates a card under it
    const child = applyCreateTask(feature.tasks, { title: 't', description: '', prompt: 'p', parentId: 'f' }, NOW, 't')

    // Then it is a task of that feature
    expect(child.task?.type).toBe('task')
    expect(child.task?.parentId).toBe('f')
  })

  it('user naming a kind a position does not allow is refused', () => {
    // Given a feature on the board
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')

    // When the operator tries to create a feature under that feature
    const created = applyCreateTask(feature.tasks, { title: 'x', description: '', prompt: 'p', parentId: 'f', type: 'feature' }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('must be a task')
  })

  it('user creating a card under a task is refused because a task is a leaf', () => {
    // Given a feature with one task
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')
    const child = applyCreateTask(feature.tasks, { title: 't', description: '', prompt: 'p', parentId: 'f' }, NOW, 't')

    // When the operator tries to create a card under that task
    const created = applyCreateTask(child.tasks, { title: 'x', description: '', prompt: 'p', parentId: 't' }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('cannot own subtasks')
  })

  it('user creating a card under a bug is refused because a bug stands alone', () => {
    // Given a bug on the board
    const bug = applyCreateTask([], { title: 'b', description: '', prompt: 'p', type: 'bug' }, NOW, 'b')

    // When the operator tries to create a card under that bug
    const created = applyCreateTask(bug.tasks, { title: 'x', description: '', prompt: 'p', parentId: 'b' }, NOW, 'x')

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

  it('user attaching a bug under a feature is refused because a bug stands alone', () => {
    // Given a feature and a bug
    const tasks = [task('f', { type: 'feature' }), task('b', { type: 'bug' })]

    // When the user links the bug under the feature
    const linked = applySetParent(tasks, 'b', 'f', NOW)

    // Then the link is refused and the bug stays standalone
    expect(linked.applied).toBe(false)
    expect(linked.error).toContain('a bug is standalone')
    expect(linked.tasks.find(entry => entry.id === 'b')?.parentId).toBeUndefined()
  })
})

describe('the kind on the wire and in the ledger', () => {
  it('user creating a card through the wire is accepted for the three kinds and refused for anything else', () => {
    // Given the create action on the wire
    const action = (type: string) => ({
      requestId: `create-${type}`,
      action: { kind: 'create', id: `card-${type}`, input: { title: 'a', description: '', prompt: 'p', type } },
    })

    // When the operator creates a card of each kind through the wire
    const accepted = (['feature', 'task', 'bug'] as const).map(type => parseActionEnvelope(action(type)))

    // Then each kind passes the wire gate
    expect(accepted.every(envelope => envelope !== undefined)).toBe(true)

    // And a made-up kind does not
    expect(parseActionEnvelope({
      requestId: 'create-epic',
      action: { kind: 'create', id: 'card-epic', input: { title: 'a', description: '', prompt: 'p', type: 'epic' } },
    })).toBeUndefined()
  })

  it('user creating a bug through the wire sees the chosen kind carried into the action', () => {
    // Given the create action on the wire
    const action = {
      requestId: 'create-bug',
      action: { kind: 'create', id: 'card-1', input: { title: 'b', description: '', prompt: 'p', type: 'bug' } },
    }

    // When the operator creates a bug through the wire
    const envelope = parseActionEnvelope(action)

    // Then the action carries the kind
    expect(envelope?.action).toMatchObject({ kind: 'create', input: { type: 'bug' } })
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
