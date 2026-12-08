// @vitest-environment jsdom
/**
 * The card kinds in the Web GUI: the kind picker in the new-card dialog, the
 * kind badge on the board cards, the bug card and its own lane on the board,
 * and the kind rules the detail page and the link picker follow.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkSubtaskModal } from '../src/client/board/LinkSubtaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  globalThis.localStorage?.removeItem('dsh.tasksFlow.sourceGroupFolds.v1')
})

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

interface FakeController {
  controller: BoardController
  links: Array<{ id: string; parentId: string | null }>
  created: Array<Record<string, unknown>>
}

function fakeController(tasks: TaskRecord[]): FakeController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [{ id: 'p/m', name: 'p/m' }] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  const links: FakeController['links'] = []
  const created: FakeController['created'] = []
  const controller = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    isHostBacked: () => true,
    openTask: () => {},
    closeTask: () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    moveTask: () => {},
    rerunTask: async () => {},
    archiveTask: () => false,
    restoreTask: () => false,
    deleteTask: () => {},
    updateTask: async () => true,
    setSchedule: () => true,
    retryHostSync: async () => true,
    confirmPermission: async () => true,
    setParent: async (id: string, parentId: string | null) => { links.push({ id, parentId }); return true },
    createTaskConfirmed: async (input: Record<string, unknown>) => { created.push(input); return { id: 'created' } as TaskRecord },
  } as unknown as BoardController
  return { controller, links, created }
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

function submit(container: HTMLElement): void {
  const form = container.querySelector('form')
  if (form === null) throw new Error('no modal form')
  act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
}

describe('the kind picker in the new-card dialog', () => {
  it('user opening the new-card dialog is asked which kind of card to create', () => {
    // Given the board with no card selected
    const { controller } = fakeController([])

    // When the user opens the new-card dialog
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} />)

    // Then the picker offers exactly the two root kinds
    const choices = [...container.querySelectorAll('[data-dsh-part="new-card-type-choice"]')]
    expect(choices.map(choice => choice.getAttribute('data-type'))).toEqual(['feature', 'bug'])
    expect(choices[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(choices[1]?.getAttribute('aria-pressed')).toBe('false')
  })

  it('user choosing a bug creates a card of that kind', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the bug kind and submits
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} />)
    const bug = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="bug"]') as HTMLButtonElement
    act(() => { bug.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    submit(container)

    // Then the card is created as a bug
    expect(created[0]?.type).toBe('bug')
  })

  it('user leaving the default creates a feature', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user submits without touching the picker
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} />)
    submit(container)

    // Then the card is created as a feature
    expect(created[0]?.type).toBe('feature')
  })

  it('user creating a card under a feature is not asked for a kind', () => {
    // Given a feature on the board
    const parent = task('parent', { type: 'feature' })
    const { controller, created } = fakeController([parent])

    // When the user opens the dialog from that feature
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)

    // Then no picker is offered and the card is created as a task
    expect(container.querySelector('[data-dsh-part="new-card-type"]')).toBeNull()
    submit(container)
    expect(created[0]?.type).toBe('task')
  })
})

describe('the kind on the board card', () => {
  it('operator sees which kind every card is', () => {
    // Given a board holding a feature and a bug
    const feature = task('feature-card', { type: 'feature', title: 'Feature card' })
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const { controller } = fakeController([feature, bug])

    // When the board paints
    const container = render(<TasksFlow controller={controller} />)

    // Then the task card carries its kind, and the bug is not on this board
    const badges = [...container.querySelectorAll('[data-dsh-part="card-type"]')]
    expect(badges.map(badge => badge.getAttribute('data-type'))).toEqual(['feature'])

    // When the operator switches to the bug board
    const switcher = container.querySelector('[data-dsh-part="bug-view"]') as HTMLButtonElement
    act(() => { switcher.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the bug card names the bug kind and the stage it is in
    expect(container.querySelector('[data-dsh-part="bug-badge"]')?.textContent).toBe(t('type.bug'))
    expect(container.querySelector('[data-dsh-part="bug-stage"]')?.getAttribute('data-stage')).toBe('triaged')
  })
})

describe('the bug lane on the board', () => {
  it('operator switches between the task board and the bug board', () => {
    // Given a board holding one feature and one bug
    const feature = task('feature-card', { type: 'feature', title: 'Feature card' })
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const { controller } = fakeController([feature, bug])

    // When the board paints
    const container = render(<TasksFlow controller={controller} />)

    // Then the bug card is not in the task board
    expect(container.textContent).toContain('Feature card')
    expect(container.textContent).not.toContain('Bug card')

    // And the header offers the switch to the bug board
    const switcher = container.querySelector('[data-dsh-part="bug-view"]') as HTMLButtonElement
    expect(switcher.getAttribute('aria-pressed')).toBe('false')
    expect(switcher.textContent).toContain(t('board.bugsCount', { count: '1' }))

    // When the operator switches to the bug board
    act(() => { switcher.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the bug card is shown and the feature card is not
    expect(container.textContent).toContain('Bug card')
    expect(container.textContent).not.toContain('Feature card')
    expect(container.querySelectorAll('[data-dsh-part="bug-card"]')).toHaveLength(1)
  })

  it('operator switching to the bug board sees the columns named with the bug workflow stages', () => {
    // Given a board holding one bug
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const { controller } = fakeController([bug])

    // When the operator switches to the bug board
    const container = render(<TasksFlow controller={controller} />)
    const switcher = container.querySelector('[data-dsh-part="bug-view"]') as HTMLButtonElement
    act(() => { switcher.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the columns carry the bug stage titles and the lane marker
    const columns = [...container.querySelectorAll('section[data-status]')]
    expect(columns.length).toBeGreaterThan(0)
    expect(columns.every(column => column.getAttribute('data-lane') === 'bug')).toBe(true)
    expect(container.textContent).toContain(t('bug.column.backlog'))
  })
})

describe('the kind rules in the detail page and the link picker', () => {
  it('user opening a task sees that it is a leaf and is offered no add control', () => {
    // Given a feature with one task
    const feature = task('feature', { type: 'feature' })
    const leaf = task('leaf', { type: 'task', parentId: 'feature' })
    const { controller } = fakeController([feature, leaf])

    // When the user opens the task
    const container = render(<TaskDetail controller={controller} task={leaf} />)

    // Then the kind is named and no add control is offered
    expect(container.textContent).toContain(t('type.task'))
    expect([...container.querySelectorAll('button')].some(candidate => candidate.textContent === t('detail.subtasks.add'))).toBe(false)
  })

  it('user opening a feature sees the list of tasks it owns', () => {
    // Given a feature with one task
    const feature = task('feature', { type: 'feature' })
    const leaf = task('leaf', { type: 'task', parentId: 'feature' })
    const { controller } = fakeController([feature, leaf])

    // When the user opens the feature
    const container = render(<TaskDetail controller={controller} task={feature} />)

    // Then the task is listed and the add control is offered
    expect(container.querySelector('[data-dsh-part="subtasks"]')?.textContent).toContain('leaf')
    expect([...container.querySelectorAll('button')].some(candidate => candidate.textContent === t('detail.subtasks.add'))).toBe(true)
  })

  it('user linking a card is never offered a bug', () => {
    // Given a feature, a free card and a bug
    const feature = task('feature', { type: 'feature' })
    const free = task('free')
    const bug = task('bug', { type: 'bug' })
    const { controller } = fakeController([feature, free, bug])

    // When the user opens the linker
    const container = render(<LinkSubtaskModal controller={controller} parent={feature} onClose={() => {}} />)

    // Then the free card is offered and the bug is not
    expect(container.textContent).toContain('free')
    expect(container.textContent).not.toContain('bug')
  })
})
