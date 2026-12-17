/**
 * The cards a feature owns: a task, a research card and a bug card may all
 * hang under a feature, and every surface that reads the feature's context
 * sees all three.
 *
 * The rule is one of position and kind: the position (under a feature) allows
 * a SET of kinds, and the kind a card keeps is the kind it was born with. A
 * task that was linked under a feature stays a task, a research card stays a
 * research card and a bug card stays a bug card - the links that exist today
 * keep working exactly as they did, and the two new kinds join them.
 */
import { describe, expect, it } from 'vitest'
import { collectCardLaunchContext } from '../src/core/launch-context.ts'
import { CHILD_TASK_TYPES, childTaskTypes, isStandaloneType } from '../src/core/task-type.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { applySetParent } from '../src/core/use-cases/task-parent.ts'

const NOW = 1_700_000_000_000

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

/** A feature on the board, with the project it works in. */
function feature(): TaskRecord {
  return task('f', { type: 'feature', workspaceId: 'ws-1' })
}

describe('the kinds a feature owns', () => {
  it('user reads that a feature owns tasks, research cards and bug cards', () => {
    // Given the kinds the board knows
    // When the user asks which kinds may hang under a feature
    // Then a task, a research card and a bug card may, and nothing else may
    expect(CHILD_TASK_TYPES).toEqual(['task', 'research', 'bug'])
    expect(childTaskTypes('feature')).toEqual(['task', 'research', 'bug'])
    expect(childTaskTypes('task')).toEqual([])
    expect(childTaskTypes('bug')).toEqual([])
    expect(childTaskTypes('research')).toEqual([])
    expect(childTaskTypes('experiment')).toEqual([])
  })

  it('user reads that only the experiment card still stands alone', () => {
    // Given the kinds the board knows
    // When the user asks which kinds may never hang under anything
    // Then only the experiment card may not: its work is tried out and thrown
    // away, so it belongs to no feature
    expect(isStandaloneType('experiment')).toBe(true)
    expect(isStandaloneType('bug')).toBe(false)
    expect(isStandaloneType('research')).toBe(false)
    expect(isStandaloneType('task')).toBe(false)
    expect(isStandaloneType('feature')).toBe(false)
  })
})

describe('creating a card of one of the three kinds under a feature', () => {
  it('user creating a research card under a feature gets a research card of that feature', () => {
    // Given a feature on the board
    const board = [feature()]

    // When the operator creates a research card under it
    const created = applyCreateTask(board, {
      workspaceId: 'ws-1', title: 'how does it work', description: '', prompt: 'p',
      parentId: 'f', type: 'research', expectedResult: 'the answer names the file and the line',
    }, NOW, 'r')

    // Then it is a research card of that feature
    expect(created.error).toBeUndefined()
    expect(created.task?.type).toBe('research')
    expect(created.task?.parentId).toBe('f')
  })

  it('user creating a bug card under a feature gets a bug card of that feature', () => {
    // Given a feature on the board
    const board = [feature()]

    // When the operator creates a bug card under it
    const created = applyCreateTask(board, {
      workspaceId: 'ws-1', title: 'it falls over', description: '', prompt: 'p',
      parentId: 'f', type: 'bug',
    }, NOW, 'b')

    // Then it is a bug card of that feature
    expect(created.error).toBeUndefined()
    expect(created.task?.type).toBe('bug')
    expect(created.task?.parentId).toBe('f')
  })

  it('user creating a card under a feature without naming a kind still gets a task', () => {
    // Given a feature on the board
    const board = [feature()]

    // When the operator creates a card under it without naming a kind
    const created = applyCreateTask(board, {
      workspaceId: 'ws-1', title: 't', description: '', prompt: 'p', parentId: 'f',
    }, NOW, 't')

    // Then it is a task of that feature, exactly as it was before
    expect(created.task?.type).toBe('task')
    expect(created.task?.parentId).toBe('f')
  })

  it('user naming a kind a feature does not own is refused', () => {
    // Given a feature on the board
    const board = [feature()]

    // When the operator tries to create an experiment card under it
    const created = applyCreateTask(board, {
      workspaceId: 'ws-1', title: 'x', description: '', prompt: 'p',
      parentId: 'f', type: 'experiment', expectedResult: 'the finding names the file',
    }, NOW, 'x')

    // Then the ledger is untouched and the refusal names the rule
    expect(created.task).toBeUndefined()
    expect(created.error).toContain('must be a task, a research card or a bug')
  })
})

describe('linking and detaching the cards of a feature', () => {
  it('user linking a research card under a feature keeps it a research card', () => {
    // Given a feature and a free research card
    const board = [feature(), task('r', { type: 'research' })]

    // When the user links the research card under the feature
    const linked = applySetParent(board, 'r', 'f', NOW)

    // Then it is a research card of that feature
    expect(linked.applied).toBe(true)
    expect(linked.tasks.find(entry => entry.id === 'r')?.type).toBe('research')
    expect(linked.tasks.find(entry => entry.id === 'r')?.parentId).toBe('f')
  })

  it('user linking a bug card under a feature keeps it a bug card', () => {
    // Given a feature and a free bug card
    const board = [feature(), task('b', { type: 'bug' })]

    // When the user links the bug card under the feature
    const linked = applySetParent(board, 'b', 'f', NOW)

    // Then it is a bug card of that feature
    expect(linked.applied).toBe(true)
    expect(linked.tasks.find(entry => entry.id === 'b')?.type).toBe('bug')
    expect(linked.tasks.find(entry => entry.id === 'b')?.parentId).toBe('f')
  })

  it('user linking a task under a feature still gets a task', () => {
    // Given a feature and a free card
    const board = [feature(), task('free')]

    // When the user links the free card under the feature
    const linked = applySetParent(board, 'free', 'f', NOW)

    // Then it is one of the feature's tasks, exactly as it was before
    expect(linked.applied).toBe(true)
    expect(linked.tasks.find(entry => entry.id === 'free')?.type).toBe('task')
    expect(linked.tasks.find(entry => entry.id === 'free')?.parentId).toBe('f')
  })

  it('user detaching a task still gets a feature at the root', () => {
    // Given a feature with one task
    const board = [feature(), task('t', { type: 'task', parentId: 'f' })]

    // When the user detaches the task
    const detached = applySetParent(board, 't', null, NOW)

    // Then it is a root card again, and a root task is a feature
    expect(detached.applied).toBe(true)
    expect(detached.tasks.find(entry => entry.id === 't')?.parentId).toBeUndefined()
    expect(detached.tasks.find(entry => entry.id === 't')?.type).toBe('feature')
  })

  it('user detaching a research card keeps it a research card at the root', () => {
    // Given a feature with one research card
    const board = [feature(), task('r', { type: 'research', parentId: 'f' })]

    // When the user detaches the research card
    const detached = applySetParent(board, 'r', null, NOW)

    // Then it is a research card at the root: the kind is what the card IS, and
    // a research card stays one wherever it stands
    expect(detached.applied).toBe(true)
    expect(detached.tasks.find(entry => entry.id === 'r')?.parentId).toBeUndefined()
    expect(detached.tasks.find(entry => entry.id === 'r')?.type).toBe('research')
  })

  it('user detaching a bug card keeps it a bug card at the root', () => {
    // Given a feature with one bug card
    const board = [feature(), task('b', { type: 'bug', parentId: 'f' })]

    // When the user detaches the bug card
    const detached = applySetParent(board, 'b', null, NOW)

    // Then it is a bug card at the root
    expect(detached.applied).toBe(true)
    expect(detached.tasks.find(entry => entry.id === 'b')?.parentId).toBeUndefined()
    expect(detached.tasks.find(entry => entry.id === 'b')?.type).toBe('bug')
  })

  it('user linking an experiment card under a feature is still refused', () => {
    // Given a feature and an experiment card
    const board = [feature(), task('e', { type: 'experiment' })]

    // When the user links the experiment card under the feature
    const linked = applySetParent(board, 'e', 'f', NOW)

    // Then the link is refused and the experiment card stands alone
    expect(linked.applied).toBe(false)
    expect(linked.error).toContain('an experiment card is standalone')
    expect(linked.tasks.find(entry => entry.id === 'e')?.parentId).toBeUndefined()
  })
})

describe('the context of a feature', () => {
  it('user asking for the context of a feature sees every kind it owns', () => {
    // Given a feature with a task, a research card and a bug card
    const board = [
      feature(),
      task('t', { type: 'task', parentId: 'f', title: 'the task' }),
      task('r', { type: 'research', parentId: 'f', title: 'the research' }),
      task('b', { type: 'bug', parentId: 'f', title: 'the bug' }),
    ]

    // When the context of the feature is collected
    const context = collectCardLaunchContext(board, 'f')

    // Then all three cards are named: the context of a feature is the whole
    // of its work, not only the tasks
    expect(context?.linked.map(card => card.id)).toEqual(['t', 'r', 'b'])
  })
})
