// @vitest-environment jsdom
/**
 * The triage priority in the feature's own list: the rank of a task card is
 * readable on its row, the list of the todo group is ordered by rank, and the
 * rank of a task card is written from the row itself.
 *
 * The rank is advisory, so nothing here starts a card or moves it: the cases
 * below read what the operator sees and record the one write the row's rank
 * picker makes.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { sortByPriority } from '../src/client/board/subtask-groups.ts'
import { t } from '../src/client/locales.ts'
import css from '../src/client/board.module.css'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** One card with the fields the feature list reads. */
function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

interface FakeController {
  controller: BoardController
  /** Every card write the surface performed, in order. */
  patches: Array<{ id: string; patch: Record<string, unknown> }>
}

/** A controller fake backed by a real card list: the writes record themselves. */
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
  const patches: FakeController['patches'] = []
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
    updateTask: async (id: string, patch: Record<string, unknown>) => { patches.push({ id, patch }); return true },
    setSchedule: () => true,
    retryHostSync: async () => true,
    confirmPermission: async () => true,
    setParent: async () => true,
  } as unknown as BoardController
  return { controller, patches }
}

/** Render one feature window and return its DOM. */
function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The titles the feature list shows, in the order it shows them. */
function rowTitles(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-dsh-part="subtask-row"]')]
    .map(row => row.querySelector('button')?.textContent ?? '')
}

/** The rank picker of the first row of the feature list. */
function rankTrigger(container: HTMLElement): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-part="subtask-row"] [aria-haspopup="menu"]')]
    .find(button => button.getAttribute('aria-label') === t('detail.priority'))
  if (found === undefined) throw new Error('no rank picker')
  return found
}

describe('the rank of a task card in the feature list', () => {
  it('operator reading the feature list sees the rank of a task card on its row', () => {
    // Given a feature whose task card carries the most urgent rank
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', priority: 'critical', number: 7 })
    const { controller } = fakeController([parent, child])

    // When the operator opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the row wears the rank of its card
    const row = container.querySelector('[data-dsh-part="subtask-row"]')
    expect(row?.getAttribute('data-priority')).toBe('critical')

    // And the rank's own mark stands in the row, so the urgency reads at a glance
    const mark = row?.querySelector(`.${css.priorityMark}`)
    expect(mark?.getAttribute('data-priority')).toBe('critical')

    // And the card's number is still the card's number
    expect(row?.querySelector('[data-card-number]')?.getAttribute('data-card-number')).toBe('7')
  })

  it('operator reading a task card nobody ranked sees no rank claimed', () => {
    // Given a feature whose task card carries no rank
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the operator opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the row claims no rank, and its mark is the empty ring
    const row = container.querySelector('[data-dsh-part="subtask-row"]')
    expect(row?.getAttribute('data-priority')).toBeNull()
    expect(row?.querySelector(`.${css.priorityMark}`)?.getAttribute('data-priority')).toBe('none')
  })

  it('operator reading the todo list sees the most urgent task card first', () => {
    // Given a feature whose todo tasks carry different ranks
    const parent = task('parent')
    const low = task('low-child', { parentId: 'parent', priority: 'low' })
    const critical = task('critical-child', { parentId: 'parent', priority: 'critical' })
    const unranked = task('unranked-child', { parentId: 'parent' })
    const { controller } = fakeController([parent, low, critical, unranked])

    // When the operator opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the urgent card reads first and the unranked card reads last
    expect(rowTitles(container)).toEqual(['critical-child', 'low-child', 'unranked-child'])
  })

  it('operator reading the todo list sees the cards of one rank in the order they came in', () => {
    // Given a feature whose todo tasks hold two cards of the same rank
    const parent = task('parent')
    const first = task('medium-a', { parentId: 'parent', priority: 'medium' })
    const second = task('medium-b', { parentId: 'parent', priority: 'medium' })
    const { controller } = fakeController([parent, first, second])

    // When the operator opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the stable order of the two cards of one rank survives the sort
    expect(rowTitles(container)).toEqual(['medium-a', 'medium-b'])
  })

  it('operator ranking a task card from the list saves the rank on that card', () => {
    // Given a feature whose task card carries no rank
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller, patches } = fakeController([parent, child])

    // When the operator opens the feature and picks the most urgent rank
    const container = render(<TaskDetail controller={controller} task={parent} />)
    act(() => { rankTrigger(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const choice = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
      .find(button => (button.textContent ?? '').trim() === t('priority.critical'))
    act(() => { choice?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the rank is written on that very card, through the ordinary update
    expect(patches).toEqual([{ id: 'child', patch: { priority: 'critical' } }])
  })

  it('operator clearing the rank of a ranked task card saves the card as not ranked', () => {
    // Given a feature whose task card already carries a rank
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', priority: 'high' })
    const { controller, patches } = fakeController([parent, child])

    // When the operator opens the feature and clears the rank
    const container = render(<TaskDetail controller={controller} task={parent} />)
    act(() => { rankTrigger(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const choice = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]')]
      .find(button => (button.textContent ?? '').trim() === t('priority.none'))
    act(() => { choice?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the write carries the explicit clear of that card
    expect(patches).toEqual([{ id: 'child', patch: { priority: null } }])
  })

  it('operator pressing the rank of a task card in the list gets a menu the list does not cut off', () => {
    // Given a feature whose task list holds a task
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the operator opens the feature and presses the rank of the row
    const container = render(<TaskDetail controller={controller} task={parent} />)
    act(() => { rankTrigger(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the menu floats on the window, outside the list that scrolls
    expect(document.querySelector('[role="menu"]')?.parentElement).toBe(document.body)
    expect(container.querySelector('[role="menu"]')).toBeNull()

    // And every rank of the menu is there to be picked
    expect([...document.querySelectorAll('[role="menuitemradio"]')]).toHaveLength(5)
  })
})

describe('the rank order of the task list', () => {
  it('operator sorting cards by rank gets the urgent ones first and the unranked ones last', () => {
    // Given cards of every rank, mixed with a card nobody ranked
    const cards = [
      task('background-card', { priority: 'background' }),
      task('unranked-card'),
      task('high-card', { priority: 'high' }),
      task('critical-card', { priority: 'critical' }),
    ]

    // When the cards are ordered by rank
    const ordered = sortByPriority(cards).map(card => card.title)

    // Then the order runs from the most urgent rank down to the unranked card
    expect(ordered).toEqual(['critical-card', 'high-card', 'background-card', 'unranked-card'])
  })
})
