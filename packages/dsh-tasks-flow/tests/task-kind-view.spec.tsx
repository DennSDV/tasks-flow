// @vitest-environment jsdom
/**
 * The card kinds in the Web GUI: the kind picker in the new-card dialog, the
 * kind badge on the board cards, the bug card sharing the board with every
 * other card, and the kind rules the detail page and the link picker follow.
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
// The deployment's one project. A card must name a project to be created
// (core/card-project.ts), and the dialog of a board that shows exactly one
// project prefills it; the kind, not the project, is this file's subject.
const PROJECT = { workspaceId: 'w1', title: 'Alpha' }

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
    executionOptions: { workspaces: [PROJECT], presets: [], models: [{ id: 'p/m', name: 'p/m' }] },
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
    reorderTask: () => {},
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

    // Then the picker offers every root kind this board knows
    const choices = [...container.querySelectorAll('[data-dsh-part="new-card-type-choice"]')]
    expect(choices.map(choice => choice.getAttribute('data-type'))).toEqual(['feature', 'bug', 'research', 'experiment'])
    expect(choices[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(choices[1]?.getAttribute('aria-pressed')).toBe('false')
  })

  it('user sees what every kind of the picker means', () => {
    // Given the board with no card selected
    const { controller } = fakeController([])

    // When the user opens the new-card dialog
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} />)

    // Then every choice carries the sentence of its own kind: a kind shown
    // with the sentence of another kind is told something false about itself
    const choices = [...container.querySelectorAll('[data-dsh-part="new-card-type-choice"]')]
    expect(choices[2]?.textContent).toContain(t('type.research'))
    expect(choices[2]?.textContent).toContain(t('new.typeResearchHint'))
    expect(choices[2]?.textContent).not.toContain(t('new.typeBugHint'))
    expect(choices[3]?.textContent).toContain(t('type.experiment'))
    expect(choices[3]?.textContent).toContain(t('new.typeExperimentHint'))
    expect(choices[3]?.textContent).not.toContain(t('new.typeResearchHint'))
  })

  it('user choosing an experiment card without an expected result creates nothing', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the experiment kind and submits without an expected
    // result
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
    const experiment = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="experiment"]') as HTMLButtonElement
    act(() => { experiment.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    submit(container)

    // Then no card is created: the experiment card is a claim, and without
    // the claim there is nothing to check the finding against
    expect(created).toHaveLength(0)
    expect(container.textContent).toContain(t('new.expectedResultRequired'))
  })

  it('user choosing an experiment card with an expected result creates a card of that kind', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the experiment kind, states an expected result and
    // submits
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
    const experiment = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="experiment"]') as HTMLButtonElement
    act(() => { experiment.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const expectation = container.querySelector(`textarea[placeholder="${t('new.expectedResultPlaceholder')}"]`) as HTMLTextAreaElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(expectation, 'the answer names the file and the line')
      expectation.dispatchEvent(new Event('input', { bubbles: true }))
    })
    submit(container)

    // Then the card is created as an experiment card with its expectation
    expect(created[0]?.type).toBe('experiment')
    expect(created[0]?.expectedResult).toBe('the answer names the file and the line')
  })

  it('user choosing a research card without an expected result creates nothing', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the research kind and submits without an expected
    // result
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
    const research = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]') as HTMLButtonElement
    act(() => { research.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    submit(container)

    // Then no card is created: the research card is a question, and without
    // the question there is nothing to create
    expect(created).toHaveLength(0)
    expect(container.textContent).toContain(t('new.expectedResultRequired'))
  })

  it('user choosing a research card with an expected result creates a card of that kind', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the research kind, states an expected result and
    // submits
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
    const research = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]') as HTMLButtonElement
    act(() => { research.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const expectation = container.querySelector(`textarea[placeholder="${t('new.expectedResultPlaceholder')}"]`) as HTMLTextAreaElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(expectation, 'the answer names the file and the line')
      expectation.dispatchEvent(new Event('input', { bubbles: true }))
    })
    submit(container)

    // Then the card is created as a research card with its expectation
    expect(created[0]?.type).toBe('research')
    expect(created[0]?.expectedResult).toBe('the answer names the file and the line')
  })

  it('user choosing a bug creates a card of that kind', () => {
    // Given the board with no card selected
    const { controller, created } = fakeController([])

    // When the user picks the bug kind and submits
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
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
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} defaultWorkspaceId={PROJECT.workspaceId} />)
    submit(container)

    // Then the card is created as a feature
    expect(created[0]?.type).toBe('feature')
  })

  it('user creating a card under a feature is not asked for a kind', () => {
    // Given a feature that names a project on the board: its task works in that
    // project, which is what lets the create pass without a project picker
    const parent = task('parent', { type: 'feature', workspaceId: PROJECT.workspaceId })
    const { controller, created } = fakeController([parent])

    // When the user opens the dialog from that feature
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)

    // Then the picker offers the three kinds a feature owns, and the card is
    // created as a task unless the operator names another kind
    const choices = [...container.querySelectorAll('[data-dsh-part="new-card-type-choice"]')]
    expect(choices.map(choice => choice.getAttribute('data-type'))).toEqual(['task', 'research', 'bug'])
    submit(container)
    expect(created[0]?.type).toBe('task')
  })

  it('user creating a research card under a feature creates a research card of it', () => {
    // Given a feature that names a project on the board
    const parent = task('parent', { type: 'feature', workspaceId: PROJECT.workspaceId })
    const { controller, created } = fakeController([parent])

    // When the user opens the dialog from that feature, names the research kind
    // and submits with the expectation the research card owes
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    const research = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="research"]') as HTMLButtonElement
    act(() => { research.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const expectation = container.querySelector(`textarea[placeholder="${t('new.expectedResultPlaceholder')}"]`) as HTMLTextAreaElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(expectation, 'the answer names the file and the line')
      expectation.dispatchEvent(new Event('input', { bubbles: true }))
    })
    submit(container)

    // Then the card is created as a research card of that feature
    expect(created[0]?.type).toBe('research')
    expect(created[0]?.parentId).toBe('parent')
  })

  it('user creating a bug card under a feature creates a bug card of it', () => {
    // Given a feature that names a project on the board
    const parent = task('parent', { type: 'feature', workspaceId: PROJECT.workspaceId })
    const { controller, created } = fakeController([parent])

    // When the user opens the dialog from that feature, names the bug kind and
    // submits
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    const bug = container.querySelector('[data-dsh-part="new-card-type-choice"][data-type="bug"]') as HTMLButtonElement
    act(() => { bug.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    submit(container)

    // Then the card is created as a bug card of that feature
    expect(created[0]?.type).toBe('bug')
    expect(created[0]?.parentId).toBe('parent')
  })
})

describe('the kind on the board card', () => {
  it('operator sees which kind every card is', () => {
    // Given a board holding a feature, a bug and a research card
    const feature = task('feature-card', { type: 'feature', title: 'Feature card' })
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const research = task('research-card', { type: 'research', title: 'Research card' })
    const { controller } = fakeController([feature, bug, research])

    // When the board paints
    const container = render(<TasksFlow controller={controller} />)

    // Then every card wears the board's own card and names its kind: the
    // defect stands in its own band, the other kinds share the regular flow
    const badges = [...container.querySelectorAll('[data-dsh-part="card-type"]')]
    expect(badges.map(badge => badge.getAttribute('data-type'))).toEqual(['feature', 'research', 'bug'])
    expect(badges[1]?.textContent).toContain(t('type.research'))
  })
})

describe('the bug card on the board of every other card', () => {
  it('operator finds a bug card on the main board and is offered no board of its own', () => {
    // Given a board holding one feature and one bug
    const feature = task('feature-card', { type: 'feature', title: 'Feature card' })
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const { controller } = fakeController([feature, bug])

    // When the board paints
    const container = render(<TasksFlow controller={controller} />)

    // Then the bug card sits on the main board beside the feature card
    expect(container.textContent).toContain('Feature card')
    expect(container.textContent).toContain('Bug card')

    // And the header offers no switch to a board of its own
    expect(container.querySelector('[data-dsh-part="bug-view"]')).toBeNull()
  })

  it('operator sees the shared column titles, not stages of a bug workflow', () => {
    // Given a board holding one bug
    const bug = task('bug-card', { type: 'bug', title: 'Bug card' })
    const { controller } = fakeController([bug])

    // When the board paints
    const container = render(<TasksFlow controller={controller} />)

    // Then the columns carry the shared titles of the board's own workflow
    const columns = [...container.querySelectorAll('section[data-status]')]
    expect(columns.length).toBeGreaterThan(0)
    expect(columns.every(column => column.getAttribute('data-lane') === null)).toBe(true)
    expect(container.textContent).toContain(t('board.status.backlog'))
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

  it('user opening a feature sees the kind of every card it owns', () => {
    // Given a feature with a task, a research card and a bug card
    const feature = task('feature', { type: 'feature' })
    const leaf = task('leaf', { type: 'task', parentId: 'feature' })
    const research = task('research-child', { type: 'research', parentId: 'feature' })
    const bug = task('bug-child', { type: 'bug', parentId: 'feature' })
    const { controller } = fakeController([feature, leaf, research, bug])

    // When the user opens the feature
    const container = render(<TaskDetail controller={controller} task={feature} />)

    // Then the list names all three cards and the badge of each says which
    // kind it is: a research card and a bug card stand next to the task
    const rows = [...container.querySelectorAll('[data-dsh-part="subtask-row"]')]
    expect(rows).toHaveLength(3)
    const badges = [...container.querySelectorAll('[data-dsh-part="subtask-row"] [data-dsh-part="card-type"]')]
    expect(badges.map(badge => badge.getAttribute('data-type'))).toEqual(['task', 'research', 'bug'])
  })

  it('user linking a card is offered every kind a feature owns', () => {
    // Given a feature, a free card, a bug and an experiment card
    const feature = task('feature', { type: 'feature' })
    const free = task('free', { type: 'task' })
    const bug = task('bug', { type: 'bug' })
    const experiment = task('experiment', { type: 'experiment' })
    const { controller } = fakeController([feature, free, bug, experiment])

    // When the user opens the linker
    const container = render(<LinkSubtaskModal controller={controller} parent={feature} onClose={() => {}} />)

    // Then the free card and the bug are offered - a feature owns a task, a
    // research card and a bug card - and the experiment card is not: it
    // stands on its own
    expect(container.textContent).toContain('free')
    expect(container.textContent).toContain('bug')
    expect(container.textContent).not.toContain('experiment')
    // And the kind of every candidate is said before it is linked
    const badges = [...container.querySelectorAll('[data-dsh-part="card-type"]')]
    expect(badges.map(badge => badge.getAttribute('data-type'))).toEqual(['task', 'bug'])
  })

  it('user opening a research card is told what that kind means', () => {
    // Given a research card
    const research = task('research', { type: 'research' })
    const { controller } = fakeController([research])

    // When the user opens the card
    const container = render(<TaskDetail controller={controller} task={research} />)

    // Then the sentence of the research kind is shown, and not the sentence of
    // another kind
    expect(container.textContent).toContain(t('new.typeResearchHint'))
    expect(container.textContent).not.toContain(t('new.typeBugHint'))
  })

  it('user opening a research card is offered no gates', () => {
    // Given a research card
    const research = task('research', { type: 'research' })
    const { controller } = fakeController([research])

    // When the user opens the card
    const container = render(<TaskDetail controller={controller} task={research} />)

    // Then the gates are not offered: the work of the card never reaches the
    // base branch, so there is no diff to review and no merged project to
    // test
    expect(container.querySelector('[data-dsh-part="card-gates"]')).toBeNull()
  })

  it('user opening an experiment card is told what that kind means', () => {
    // Given an experiment card
    const experiment = task('experiment', { type: 'experiment' })
    const { controller } = fakeController([experiment])

    // When the user opens the card
    const container = render(<TaskDetail controller={controller} task={experiment} />)

    // Then the sentence of the experiment kind is shown, and not the sentence
    // of another kind
    expect(container.textContent).toContain(t('new.typeExperimentHint'))
    expect(container.textContent).not.toContain(t('new.typeResearchHint'))
  })

  it('user opening an experiment card is offered no gates', () => {
    // Given an experiment card
    const experiment = task('experiment', { type: 'experiment' })
    const { controller } = fakeController([experiment])

    // When the user opens the card
    const container = render(<TaskDetail controller={controller} task={experiment} />)

    // Then the gates are not offered: the work of the card never reaches the
    // base branch, so there is no diff to review and no merged project to
    // test
    expect(container.querySelector('[data-dsh-part="card-gates"]')).toBeNull()
  })

  it('user opening a bug card is still offered the gates', () => {
    // Given a bug card
    const bug = task('bug', { type: 'bug' })
    const { controller } = fakeController([bug])

    // When the user opens the card
    const container = render(<TaskDetail controller={controller} task={bug} />)

    // Then the gates are there: the work of a bug card reaches the base
    // branch, so it can be judged
    expect(container.querySelectorAll('[data-dsh-part="card-gates"]')).toHaveLength(1)
  })
})
