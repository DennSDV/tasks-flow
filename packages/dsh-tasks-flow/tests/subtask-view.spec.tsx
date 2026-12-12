// @vitest-environment jsdom
/**
 * Subtask surfaces in the Web GUI: the detail block that lists a task's
 * subtasks and offers the add/link actions, the new-subtask form inheriting
 * the parent execution contract, and the board's task cards.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LinkSubtaskModal } from '../src/client/board/LinkSubtaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { openFormSection } from './form-sections.ts'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { formatTime } from '../src/client/board/TaskCard.tsx'
import { en, t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type ExecutionRecord, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  globalThis.localStorage?.removeItem('dsh.tasksFlow.sourceGroupFolds.v1')
  globalThis.localStorage?.removeItem('dsh.tasksFlow.subtaskGroupFolds.v2')
})

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

/** One finished run of a card, so the card carries a completion instant. */
function settledExecution(endedAt: number): ExecutionRecord {
  return {
    id: `run-${endedAt}`,
    sessionId: 'session-a',
    startedAt: endedAt - 1000,
    endedAt,
    result: 'succeeded',
    error: undefined,
  }
}

interface FakeController {
  controller: BoardController
  links: Array<{ id: string; parentId: string | null }>
  created: Array<Record<string, unknown>>
  /** Every card write the surface performed, in order. */
  patches: Array<{ id: string; patch: Record<string, unknown> }>
  /** Every card the surface asked to run, in order. */
  runs: string[]
  tasks: TaskRecord[]
}

/** A controller fake backed by a real task list: the actions record their own domain effect. */
function fakeController(tasks: TaskRecord[], options: { maxSubtaskDepth?: number } = {}): FakeController {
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
      ...(options.maxSubtaskDepth === undefined ? {} : { maxSubtaskDepth: options.maxSubtaskDepth }),
    },
  }
  const links: FakeController['links'] = []
  const created: FakeController['created'] = []
  const patches: FakeController['patches'] = []
  const runs: FakeController['runs'] = []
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
    rerunTask: async (id: string) => { runs.push(id) },
    archiveTask: () => false,
    restoreTask: () => false,
    deleteTask: () => {},
    updateTask: async (id: string, patch: Record<string, unknown>) => { patches.push({ id, patch }); return true },
    setSchedule: () => true,
    retryHostSync: async () => true,
    confirmPermission: async () => true,
    setParent: async (id: string, parentId: string | null) => { links.push({ id, parentId }); return true },
    createTaskConfirmed: async (input: Record<string, unknown>) => { created.push(input); return { id: 'created-task' } as TaskRecord },
  } as unknown as BoardController
  return { controller, links, created, patches, runs, tasks }
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(candidate => candidate.textContent === label)
  if (found === undefined) throw new Error('no button labelled ' + label)
  return found as HTMLButtonElement
}

function click(container: HTMLElement, label: string): void {
  act(() => { button(container, label).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/**
 * Click one choice of an open menu.
 *
 * The menu floats on the document body, so its choices are looked up there
 * and not in the panel that opened it.
 */
function clickMenuItem(label: string): void {
  const found = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')]
    .find(candidate => candidate.textContent === label)
  if (found === undefined) throw new Error('no menu choice labelled ' + label)
  act(() => { found.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** The row menu trigger of the task list: the three dots of one task row. */
function rowMenu(container: HTMLElement): HTMLButtonElement {
  // The row carries two menus: the rank picker and the row menu. The row
  // menu is the one the three dots open, and it names itself.
  const found = [...container.querySelectorAll('[data-dsh-part="subtasks"] [aria-haspopup="menu"]')]
    .find(node => node.getAttribute('aria-label') === t('detail.more'))
  if (found === undefined) throw new Error('no row menu')
  return found as HTMLButtonElement
}

/** Open the row menu of the task list. */
function openRowMenu(container: HTMLElement): void {
  act(() => { rowMenu(container).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/**
 * Open one status group of the task list, the way the operator does: the
 * group header carries the disclosure, and a group nobody opened starts
 * folded only in the settled column.
 */
function expandGroup(container: HTMLElement, status: string): void {
  const toggle = container.querySelector(`[data-subtask-group="${status}"] button[aria-expanded]`)
  if (toggle === null) throw new Error('no disclosure for group ' + status)
  act(() => { toggle.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** The run control of the detail footer, if the card carries one. */
function footerRun(container: HTMLElement): string[] {
  const footer = container.querySelector('footer')
  if (footer === null) return []
  return [...footer.querySelectorAll('button')]
    .map(candidate => candidate.textContent ?? '')
    .filter(text => text === t('detail.run') || text === t('detail.rerun'))
}

describe('task detail subtask block', () => {
  it('user opening a parent task sees its subtasks and the add controls', () => {
    // Given a root task with one subtask on the board
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the block lists the subtask and offers both add actions
    const section = container.querySelector('[data-dsh-part="subtasks"]')
    expect(section?.textContent).toContain('child')
    const add = button(container, t('detail.subtasks.add'))
    expect(add.textContent).toBe(t('detail.subtasks.add'))
    // The leading mark is the board's own vector glyph, not a text "+", so the
    // control's text is exactly its label.
    expect(add.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(button(container, t('detail.subtasks.link')).textContent).toBe(t('detail.subtasks.link'))
  })

  it('user opening a parent whose subtasks are all finished reads no note about a run', () => {
    // Given a root whose subtasks both sit in the done column
    const parent = task('parent')
    const first = task('first', { parentId: 'parent', status: 'done' })
    const second = task('second', { parentId: 'parent', status: 'done' })
    const { controller } = fakeController([parent, first, second])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the block says nothing about a run: the feature is not run on its
    // own, so a note about its session would mislead the reader
    const section = container.querySelector('[data-dsh-part="subtasks"]')
    expect(section?.textContent).not.toContain('tasks-flow-dispatcher')
    expect(section?.querySelectorAll('p')).toHaveLength(1)
  })

  it('user opening a parent with one unfinished subtask reads no note about a run', () => {
    // Given a root with one finished and one unfinished subtask
    const parent = task('parent')
    const done = task('done-child', { parentId: 'parent', status: 'done' })
    const open = task('open-child', { parentId: 'parent' })
    const { controller } = fakeController([parent, done, open])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the block lists the subtasks and names no run of its own
    const section = container.querySelector('[data-dsh-part="subtasks"]')
    expect(section?.textContent).toContain('open-child')
    expect(section?.textContent).not.toContain('tasks-flow-dispatcher')
    expect(section?.querySelectorAll('p')).toHaveLength(1)
  })

  it('user opening a parent with unfinished descendants reads no note about a run', () => {
    // Given a three-level board where the child and its own subtask are both open
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const grandchild = task('grandchild', { parentId: 'child' })
    const { controller } = fakeController([parent, child, grandchild], { maxSubtaskDepth: 3 })

    // When the user opens the root detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the block names no dispatcher preset and promises no session
    const section = container.querySelector('[data-dsh-part="subtasks"]')
    expect(section?.textContent).not.toContain('tasks-flow-dispatcher')
    expect(section?.querySelectorAll('p')).toHaveLength(1)

    // And the block stays a sentence, never a control: the card stores no such field
    expect(section?.querySelector('input')).toBeNull()
  })

  it('user reading the dictionaries of the board finds no run note for the subtask block', () => {
    // Given the dictionaries the browser renders the board in
    // When the user looks for a string that describes the run of the card
    // Then no such string exists in any of them
    expect(Object.keys(en).filter(key => key.startsWith('detail.subtasks.runHint'))).toEqual([])
    expect(Object.keys(en).filter(key => key.startsWith('detail.subtasks.runHint'))).toEqual([])
  })

  it('user opening a card with no subtasks gets no run note', () => {
    // Given a lone card on the board
    const parent = task('parent')
    const { controller } = fakeController([parent])

    // When the user opens it
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the block says it has none and explains nothing about a run
    const section = container.querySelector('[data-dsh-part="subtasks"]')
    expect(section?.textContent).toContain(t('detail.subtasks.empty'))
    expect(section?.textContent).not.toContain('tasks-flow-dispatcher')
  })

  it('user opening a subtask sees no subtask block at all', () => {
    // Given a board limited to one subtask level and a card that already is a subtask
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child], { maxSubtaskDepth: 1 })

    // When the user opens the subtask detail
    const container = render(<TaskDetail controller={controller} task={child} />)

    // Then the card carries no subtask block and no add control: a task is a
    // leaf, and the block it owns is the related-cards one
    expect(container.querySelector('[data-dsh-part="subtasks"]')).toBeNull()
    expect([...container.querySelectorAll('button')].some(candidate => candidate.textContent === t('detail.subtasks.add'))).toBe(false)
    expect(container.querySelector('[data-dsh-part="related"]')?.textContent).toContain(t('detail.related'))
    expect(controller.getSnapshot().tasks.find(entry => entry.id === 'child')?.parentId).toBe('parent')
  })

  it('user detaching a subtask records the cleared parent link', () => {
    // Given a root with one subtask
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller, links } = fakeController([parent, child])

    // When the user detaches the subtask from the detail block
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // The detach action lives behind the row menu, not on the row itself
    expect(container.querySelector('[data-dsh-part="subtasks"]')?.textContent).not.toContain(t('detail.subtasks.detach'))
    openRowMenu(container)
    clickMenuItem(t('detail.subtasks.detach'))

    // Then the controller is asked to clear that exact link
    expect(links).toEqual([{ id: 'child', parentId: null }])
  })

  it('user starting a task from the list of the feature runs exactly that task', () => {
    // Given a feature with two tasks in its list
    const parent = task('parent')
    const first = task('first-child', { parentId: 'parent' })
    const second = task('second-child', { parentId: 'parent' })
    const { controller, runs } = fakeController([parent, first, second])

    // When the user presses the run button of the second row
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const rowRuns = [...container.querySelectorAll('[data-dsh-part="subtasks"] li')]
      .map(row => [...row.querySelectorAll('button')].find(candidate => candidate.textContent === t('detail.run')))
    act(() => { rowRuns[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then that one task is started, and the feature itself is not
    expect(runs).toEqual(['second-child'])
  })

  it('user opening a feature sees no run button of its own, a task still has one', () => {
    // Given a feature and the task it owns
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature
    const feature = render(<TaskDetail controller={controller} task={parent} />)

    // Then its footer carries no run button: a feature is a container
    expect(footerRun(feature)).toEqual([])

    // And when the user opens the task itself, its footer does carry one
    const leaf = render(<TaskDetail controller={controller} task={child} />)
    expect(footerRun(leaf)).toEqual([t('detail.run')])
  })
})

describe('task description hint in the feature list', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** The question mark that opens the hint of a task row. */
  function hintTrigger(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>('[data-dsh-part="subtask-hint"]')
  }

  it('user pointing at the task row sees no hint bubble', () => {
    // Given a feature whose task carries a Markdown description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: 'Fix the `login` form' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and points at the task row itself
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const row = container.querySelector<HTMLElement>('[data-dsh-part="subtask-row"]')!
    act(() => { row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 40, clientY: 60 })) })
    act(() => { vi.advanceTimersByTime(500) })

    // Then the row itself opens nothing: only the question mark does
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('user resting the pointer on the question mark sees the description in the hint', () => {
    // Given a feature whose task carries a Markdown description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: 'Fix the `login` form' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and rests the pointer on the question mark
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const trigger = hintTrigger(container)!
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 40, clientY: 60 })) })
    act(() => { vi.advanceTimersByTime(500) })

    // Then the hint bubble carries the description as plain text
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Fix the login form')
  })

  it('user passing the pointer over the question mark sees no hint bubble', () => {
    // Given a feature whose task carries a description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: 'Fix the login form' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and passes the pointer over the question mark
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const trigger = hintTrigger(container)!
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 40, clientY: 60 })) })

    // Then the bubble waits: the pointer has not rested on the trigger yet
    expect(document.querySelector('[role="tooltip"]')).toBeNull()

    // And when the pointer rests there for half a second
    act(() => { vi.advanceTimersByTime(500) })

    // Then the bubble opens
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Fix the login form')
  })

  it('user resting the pointer on the question mark of a long description sees the hint cut with an ellipsis', () => {
    // Given a feature whose task description is far longer than the hint budget
    const long = Array.from({ length: 100 }, (_, i) => `word ${i + 1}`).join(' ')
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: long })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and rests the pointer on the question mark
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const trigger = hintTrigger(container)!
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 40, clientY: 60 })) })
    act(() => { vi.advanceTimersByTime(500) })

    // Then the hint previews the description, cuts it with an ellipsis, and hides the tail
    const hint = document.querySelector('[role="tooltip"]')?.textContent ?? ''
    expect(hint).toBe(`${long.slice(0, 300)}…`)
    expect(hint).not.toContain(long.slice(300, 400))
  })

  it('user reading a task without a description sees no question mark at all', () => {
    // Given a feature whose task carries no description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the row carries no trigger: there is nothing to preview
    expect(hintTrigger(container)).toBeNull()
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('user moving the pointer away from the question mark sees the hint close', () => {
    // Given a feature whose task carries a description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: 'Fix the login form' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and rests the pointer on the question mark
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const trigger = hintTrigger(container)!
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 40, clientY: 60 })) })
    act(() => { vi.advanceTimersByTime(500) })
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Fix the login form')

    // And then moves the pointer away from it
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, clientX: 40, clientY: 60 })) })

    // Then the bubble is gone
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('user reading the task with the keyboard sees the same hint', () => {
    // Given a feature whose task carries a description
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', description: 'Fix the login form' })
    const { controller } = fakeController([parent, child])

    // When the user opens the feature and focuses the question mark
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const trigger = hintTrigger(container)!
    act(() => { trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })

    // Then the hint opens for the keyboard reader too
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Fix the login form')
  })
})

describe('subtask status groups', () => {
  it('user opening a parent sees its subtasks grouped by status in the order of the work', () => {
    // Given a root whose subtasks sit in five different columns
    const parent = task('parent')
    const todo = task('todo-child', { parentId: 'parent' })
    const running = task('running-child', { parentId: 'parent', status: 'running' })
    const done = task('done-child', { parentId: 'parent', status: 'done' })
    const review = task('review-child', { parentId: 'parent', status: 'review' })
    const test = task('test-child', { parentId: 'parent', status: 'test' })
    const { controller } = fakeController([parent, todo, running, done, review, test])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // And opens the settled group, the one that starts folded
    expandGroup(container, 'done')

    // Then the subtasks are grouped by status, the work in flight first and
    // the settled one last
    const groups = [...container.querySelectorAll('[data-subtask-group]')]
    expect(groups.map(group => group.getAttribute('data-subtask-group')))
      .toEqual(['running', 'review', 'test', 'todo', 'done'])

    // And every group holds only the subtasks of its own status
    expect(groups[0]?.textContent).toContain('running-child')
    expect(groups[0]?.textContent).not.toContain('review-child')
    expect(groups[1]?.textContent).toContain('review-child')
    expect(groups[1]?.textContent).not.toContain('test-child')
    expect(groups[2]?.textContent).toContain('test-child')
    expect(groups[2]?.textContent).not.toContain('todo-child')
    expect(groups[3]?.textContent).toContain('todo-child')
    expect(groups[3]?.textContent).not.toContain('done-child')
    expect(groups[4]?.textContent).toContain('done-child')
  })

  it('user opening a parent sees every list open but the settled one', () => {
    // Given a root whose subtasks sit in three different columns
    const parent = task('parent')
    const todo = task('todo-child', { parentId: 'parent' })
    const running = task('running-child', { parentId: 'parent', status: 'running' })
    const done = task('done-child', { parentId: 'parent', status: 'done' })
    const { controller } = fakeController([parent, todo, running, done])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)

    // Then the work in flight and the queue show their members
    for (const status of ['running', 'todo']) {
      const group = container.querySelector(`[data-subtask-group="${status}"]`)
      expect(group?.querySelectorAll('li')).toHaveLength(1)
      expect(group?.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true')
    }
    expect(container.querySelector('[data-subtask-group="todo"]')?.textContent).toContain('todo-child')
    expect(container.querySelector('[data-subtask-group="running"]')?.textContent).toContain('running-child')

    // And the settled list starts folded, offering to open with one click
    const settled = container.querySelector('[data-subtask-group="done"]')
    expect(settled?.querySelectorAll('li')).toHaveLength(0)
    expect(settled?.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false')

    // And the count of a folded list still tells how much it holds
    expect(settled?.textContent).toContain('1')
  })

  it('user reading the groups sees the cards of a group in the order they came in', () => {
    // Given a root whose two running subtasks were created in a known order
    const parent = task('parent')
    const first = task('first-running', { parentId: 'parent', status: 'running' })
    const second = task('second-running', { parentId: 'parent', status: 'running' })
    const { controller } = fakeController([parent, first, second])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const running = container.querySelector('[data-subtask-group="running"]')

    // Then the cards of the group keep the order the ledger holds them in
    expect([...(running?.querySelectorAll('li') ?? [])].map(row => row.querySelector('button')?.textContent))
      .toEqual(['first-running', 'second-running'])
  })

  it('user folding a status group hides its subtasks and unfolding shows them again', () => {
    // Given a root with two subtasks in the todo column
    const parent = task('parent')
    const first = task('first-child', { parentId: 'parent' })
    const second = task('second-child', { parentId: 'parent' })
    const { controller } = fakeController([parent, first, second])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)
    const group = (): Element | null => container.querySelector('[data-subtask-group="todo"]')
    expect(group()?.querySelectorAll('li')).toHaveLength(2)

    // When the user folds that group
    click(container, t('detail.subtasks.collapse'))

    // Then its members are hidden and the control offers to unfold them
    expect(group()?.querySelectorAll('li')).toHaveLength(0)
    expect(container.textContent).toContain(t('detail.subtasks.expand'))

    // And when the user unfolds it again
    click(container, t('detail.subtasks.expand'))

    // Then the members are back
    expect(group()?.querySelectorAll('li')).toHaveLength(2)
  })

  it('user reading the done group sees the most recently finished subtask first', () => {
    // Given a root whose two finished subtasks settled at different instants
    const parent = task('parent')
    const older = task('older-child', { parentId: 'parent', status: 'done', executions: [settledExecution(NOW - 6000)] })
    const newer = task('newer-child', { parentId: 'parent', status: 'done', executions: [settledExecution(NOW)] })
    const { controller } = fakeController([parent, older, newer])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)
    expandGroup(container, 'done')
    const done = container.querySelector('[data-subtask-group="done"]')

    // Then the subtask that finished last is the one at the top of the group
    expect([...(done?.querySelectorAll('li') ?? [])].map(row => row.querySelector('button')?.textContent))
      .toEqual(['newer-child', 'older-child'])

    // And every member states when it finished in the hint of the bug button
    // that stands where the settlement stamp stood
    const hints = [...(done?.querySelectorAll('[data-bug-create="trigger"]') ?? [])]
      .map(button => button.getAttribute('title') ?? '')
    expect(hints.some(hint => hint.includes(t('card.time.settled', { time: formatTime(NOW, 'UTC') })))).toBe(true)
    expect(hints.some(hint => hint.includes(t('card.time.settled', { time: formatTime(NOW - 6000, 'UTC') })))).toBe(true)
  })

  it('user reading a done subtask that never ran sees the moment it was moved there', () => {
    // Given a root with a subtask moved into the done column by hand
    const parent = task('parent')
    const manual = task('manual-child', { parentId: 'parent', status: 'done' })
    const { controller } = fakeController([parent, manual])

    // When the user opens the parent detail
    const container = render(<TaskDetail controller={controller} task={parent} />)
    expandGroup(container, 'done')
    const done = container.querySelector('[data-subtask-group="done"]')

    // Then the group states the moment the card last changed in the hint of
    // the bug button, because no run of its own ever settled
    const hint = done?.querySelector('[data-bug-create="trigger"]')?.getAttribute('title') ?? ''
    expect(hint).toContain(t('card.time.settled', { time: formatTime(NOW, 'UTC') }))
  })
})

describe('execution history provenance', () => {
  it('user reading a card finished outside this Host sees who finished it, not a session', () => {
    // Given a card whose last run was reported by an outside agent
    const { controller, tasks } = fakeController([task('task-a', {
      status: 'done',
      executions: [{
        id: 'ext-1',
        sessionId: undefined,
        startedAt: NOW,
        endedAt: NOW,
        result: 'succeeded',
        error: 'fixed the parser',
        initiatedBy: 'codex',
        external: true,
      }],
    })])

    // When the user opens the card and its execution history
    const container = render(<TaskDetail controller={controller} task={tasks[0]!} />)
    openFormSection(container, t('detail.execution'))

    // Then the row names the outside agent and is marked as external
    expect(container.textContent).toContain('codex')
    expect(container.textContent).not.toContain(t('detail.viewSession'))
    expect(container.querySelectorAll('[data-external="true"]')).toHaveLength(1)
  })

  it('user reading a card this Host ran still sees the initiating session', () => {
    // Given a card with a normal Host-run execution
    const { controller, tasks } = fakeController([task('task-a', {
      status: 'done',
      executions: [{
        id: 'run-1',
        sessionId: 'session-a',
        startedAt: NOW,
        endedAt: NOW,
        result: 'succeeded',
        error: undefined,
        initiatedBy: 'session-a',
      }],
    })])

    // When the user opens the card and its execution history
    const container = render(<TaskDetail controller={controller} task={tasks[0]!} />)
    openFormSection(container, t('detail.execution'))

    // Then the row still carries the session and is not marked external
    expect(container.textContent).toContain(t('detail.execution.initiator', { session: 'session-a' }))
    expect(container.querySelector('[data-external="true"]')).toBeNull()
  })
})

describe('linking an existing task', () => {
  it('user linking a free task leaves the parent card itself untouched', async () => {
    // Given an open parent and one free on-board task
    const parent = task('parent')
    const free = task('free')
    const { controller, patches } = fakeController([parent, free])

    // When the user links the free task under the parent
    const container = render(<LinkSubtaskModal controller={controller} parent={parent} onClose={() => {}} />)
    await act(async () => {
      button(container, t('link.subtask.confirm')).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    // Then the join is the only write: nothing is set on the parent alongside it
    expect(patches).toEqual([])
  })

  it('user picking a free task in the linker records it under the open parent', () => {
    // Given an open parent and one free on-board task
    const parent = task('parent')
    const free = task('free')
    const { controller, links } = fakeController([parent, free])

    // When the user opens the linker and confirms the free task
    const container = render(<LinkSubtaskModal controller={controller} parent={parent} onClose={() => {}} />)
    click(container, t('link.subtask.confirm'))

    // Then the link names the free task and the open parent
    expect(links).toEqual([{ id: 'free', parentId: 'parent' }])
  })

  it('user with nothing to link sees the empty explanation', () => {
    // Given a board where the only other task already carries a parent
    const parent = task('parent')
    const taken = task('taken', { parentId: 'other' })
    const { controller } = fakeController([parent, taken])

    // When the user opens the linker
    const container = render(<LinkSubtaskModal controller={controller} parent={parent} onClose={() => {}} />)

    // Then no candidate is offered and the empty copy is shown
    expect(container.textContent).toContain(t('link.subtask.empty'))
  })

  it('user picking a candidate gets one secondary action per row, never a second submit', () => {
    // Given one linkable task and the linker open above its parent
    const parent = task('parent')
    const free = task('free')
    const { controller } = fakeController([parent, free])
    const container = render(<LinkSubtaskModal controller={controller} parent={parent} onClose={() => {}} />)

    // When the linker paints one row per candidate
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')]
    const cancel = buttons.find(button => button.textContent === t('new.cancel'))
    const rowActions = buttons.filter(button => button.textContent === t('link.subtask.confirm'))

    // Then each row action wears the same secondary style as the dismiss, so a
    // list of candidates never paints several competing primary actions
    expect(rowActions).toHaveLength(1)
    expect(rowActions[0].className).toBe(cancel?.className)

    // And the dialog commits nothing of its own: no row is a form submit
    expect(container.querySelector('button[type="submit"]')).toBeNull()
  })
})

describe('new subtask form', () => {
  it('user creating a subtask sends the parent link and leaves the permission to inherit', () => {
    // Given a parent pinned to a workspace, preset, permission, and model
    const parent = task('parent', { workspaceId: 'ws-1', mode: 'preset-1', permission: 'workspace-write', model: 'p/m' })
    const { controller, created } = fakeController([parent])

    // When the user submits the subtask form created from the parent
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    const form = container.querySelector('form')
    if (form === null) throw new Error('no modal form')
    act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the payload carries the parent link and its targets, while the
    // permission stays unset so the Host inherits the binding AND its
    // confirmation stamp instead of pinning a fresh unconfirmed one. The
    // label inheritance mode is stated outright (the new card hands its own
    // labels down by default). The workspace is NOT among the sent targets:
    // a task works in the project of its feature, and the form has no
    // workspace of its own to send.
    expect(created).toEqual([{
      title: '',
      description: '',
      prompt: '',
      parentId: 'parent',
      freeze: undefined,
      handover: undefined,
      mode: 'preset-1',
      permission: undefined,
      model: 'p/m',
      schedule: undefined,
      tagInheritance: 'all',
      // A new card asks for its result to be written down unless the operator
      // says otherwise.
      reportResults: true,
      // The kind travels with the card: a card under a feature is a task.
      type: 'task',
    }])
  })

  it('user creating a subtask writes nothing onto the parent card', async () => {
    // Given a parent pinned to a workspace and a preset
    const parent = task('parent', { workspaceId: 'ws-1', mode: 'preset-1' })
    const { controller, created, patches } = fakeController([parent])

    // When the user submits the subtask form created from the parent
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    const form = container.querySelector('form')
    if (form === null) throw new Error('no modal form')
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the link rides on the new card and the parent keeps exactly what the
    // user pinned on it
    expect(created[0]?.parentId).toBe('parent')
    expect(patches).toEqual([])
  })

  it('user creating a subtask of a confirmed elevated parent sees the inherited binding', () => {
    // Given an elevated parent whose binding a human already confirmed
    const parent = task('parent', { permission: 'danger-full-access', permissionConfirmedAt: NOW })
    const { controller, created } = fakeController([parent])

    // When the user opens the subtask form
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)

    // Then the permission picker offers the inherited binding and sends no pin
    expect(container.textContent).toContain(t('exec.permission.inheritParent', { permission: t('exec.permission.danger-full-access') }))
    const form = container.querySelector('form')
    if (form === null) throw new Error('no modal form')
    act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(created[0]?.permission).toBeUndefined()
  })
})

describe('new subtask form with a stale parent target', () => {
  it('user creating a subtask sees no workspace picker and sends no workspace', () => {
    // Given a parent pinned to a workspace the runtime no longer lists
    const parent = task('parent', { workspaceId: 'ws-gone', mode: 'preset-gone', model: 'model-gone' })
    const { controller, created } = fakeController([parent])

    // When the user opens the subtask form created from that parent
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    openFormSection(container, t('new.section.execution'))

    // Then the stale preset and model stay visible as selectable rows
    expect([...container.querySelectorAll('option')].map(option => option.value)).toEqual(
      expect.arrayContaining(['preset-gone', 'model-gone']),
    )

    // And the workspace of the parent is nowhere in the form: a task works in
    // the project of its feature, so the form offers no project of its own
    expect([...container.querySelectorAll('option')].map(option => option.value)).not.toContain('ws-gone')

    // And submitting sends no workspace at all: the card inherits the project
    // of its feature
    const form = container.querySelector('form')
    if (form === null) throw new Error('no modal form')
    act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(created).toEqual([expect.objectContaining({ mode: 'preset-gone', model: 'model-gone' })])
    expect(created[0]).not.toHaveProperty('workspaceId')
  })
})

describe('board task cards', () => {
  it('user opening a crowded board sees parent cards with a rolled-up child state', () => {
    // Given a board holding one parent and one done plus one running subtask
    const parent = task('parent')
    const done = task('child-done', { parentId: 'parent', status: 'done' })
    const running = task('child-running', { parentId: 'parent', status: 'running' })
    const { controller } = fakeController([parent, done, running])
    // This case inspects the flat list, not the new done-source default fold.
    globalThis.localStorage?.setItem('dsh.tasksFlow.sourceGroupFolds.v1', JSON.stringify({ 'done:local': false }))

    // When the user opens the board
    const container = render(<TasksFlow controller={controller} />)

    // Then the parent card stands on the board
    expect(container.textContent).toContain('parent')
    // And the running child stays on the board, standing in the running
    // column, so the operator still sees the work in flight.
    // The Test and Review columns are the other two, and their cards are
    // covered by tests/task-card-columns.spec.tsx.
    expect(container.textContent).toContain('child-running')
    const runningColumn = container.querySelector('section[data-status="running"]')
    expect(runningColumn?.textContent).toContain('child-running')
    // And the finished child stands in the settled column: the history of a
    // feature keeps its children.
    const doneColumn = container.querySelector('section[data-status="done"]')
    expect(doneColumn?.textContent).toContain('child-done')
    // And the badge splits the direct subtasks by state: to do, in progress and
    // done. A child whose run failed stays in the running column, so it counts
    // as in progress there.
    const badge = container.querySelector('[data-dsh-part="subtask-count"]')
    expect([...badge?.querySelectorAll('[data-status]') ?? []].map(group =>
      `${group.getAttribute('data-status')}=${group.textContent}`,
    )).toEqual(['todo=0', 'running=1', 'done=1'])
  })

  it('user finds no switch that would show the hidden task cards', () => {
    // Given a board holding a parent and a waiting subtask
    const parent = task('parent')
    const child = task('collect carbon factors', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])

    // When the user opens the board
    const container = render(<TasksFlow controller={controller} />)

    // Then the header carries no button that offers to show them
    expect(container.querySelector('button[data-dsh-part="subtask-filter"]')).toBeNull()
  })

  it('user searching for a task card finds it in the column that shows it', () => {
    // Given a board holding a parent and a finished subtask
    const parent = task('parent')
    const child = task('collect carbon factors', { parentId: 'parent', status: 'done' })
    const { controller } = fakeController([parent, child])
    const container = render(<TasksFlow controller={controller} />)
    const search = container.querySelector('input')
    if (search === null) throw new Error('no search input')

    // When the user types the subtask title into the board search
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, 'carbon')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Then the matching task card is found
    expect(container.textContent).toContain('collect carbon factors')
  })

  it('user searching does not open a planning column to a task card', () => {
    // Given a board holding a parent and a waiting subtask
    const parent = task('parent')
    const child = task('collect carbon factors', { parentId: 'parent' })
    const { controller } = fakeController([parent, child])
    const container = render(<TasksFlow controller={controller} />)
    const search = container.querySelector('input')
    if (search === null) throw new Error('no search input')

    // When the user types the subtask title into the board search
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, 'carbon')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Then the planning columns still hold no task card: the rule is a
    // property of the column, and the search does not lift it
    const todoColumn = container.querySelector('section[data-status="todo"]')
    expect(todoColumn?.textContent).not.toContain('collect carbon factors')
  })
})
