// @vitest-environment jsdom
/**
 * The card number in the browser: the board paints the project number in front
 * of the title everywhere a title shows — the card, the detail header, the
 * subtask and related rows, the pickers, the subtask inheritance line — and
 * the search reaches it too. A card without a number paints its bare title.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkRelatedModal } from '../src/client/board/LinkRelatedModal.tsx'
import { LinkSubtaskModal } from '../src/client/board/LinkSubtaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { TaskCard } from '../src/client/board/TaskCard.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { TasksFlow, matchesFilter } from '../src/client/board/TasksFlow.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

function fakeController(tasks: TaskRecord[]): BoardController {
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
  return {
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
    setParent: async () => true,
    setRelated: async () => true,
    createTaskConfirmed: async () => ({ id: 'created' }) as TaskRecord,
  } as unknown as BoardController
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

function click(container: HTMLElement, label: string): void {
  const found = [...container.querySelectorAll('button')].find(candidate => candidate.textContent === label)
  if (found === undefined) throw new Error('no button labelled ' + label)
  act(() => { found.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

const titleOf = (scope: Element) => scope.querySelector('[data-dsh-part="card-title"]')?.textContent

describe('the number on the board card', () => {
  it('operator scanning a numbered card sees the number in front of the title', () => {
    // Given a card whose project assigned it number 12
    const card = task('Fix the parser', { number: 12 })
    // When the board paints the card
    const container = render(<TaskCard task={card} controller={fakeController([card])} pending={false} onClick={() => {}} />)
    // Then the title reads "#12 Fix the parser" and the number chip is marked
    expect(titleOf(container)).toBe('#12 Fix the parser')
    expect(container.querySelector('[data-card-number="12"]')?.textContent).toBe('#12')
  })
  it('operator scanning a numbered card hears and previews the number before the title too', () => {
    // Given a numbered card
    const card = task('Fix the parser', { number: 12 })
    // When the board paints the card
    const container = render(<TaskCard task={card} controller={fakeController([card])} pending={false} onClick={() => {}} />)
    // Then the accessibility name and the tooltip lead with the number
    expect(container.querySelector('button[data-dsh-part="card-open"]')?.getAttribute('aria-label')).toContain('#12 Fix the parser')
    expect(container.querySelector('article[data-dsh-part="card"]')?.getAttribute('title')).toContain('#12 Fix the parser')
  })
  it('operator scanning a compact numbered card sees the number on the single title line', () => {
    // Given a numbered card in a compact column
    const card = task('Fix the parser', { number: 7 })
    // When the card renders compact
    const container = render(<TaskCard task={card} controller={fakeController([card])} pending={false} compact onClick={() => {}} />)
    // Then the title row still leads with the number
    expect(titleOf(container)).toBe('#7 Fix the parser')
  })
  it('operator scanning a card the ledger never numbered sees the bare title', () => {
    // Given a card without a number (a record no back-fill reached)
    const card = task('Old card')
    // When the board paints the card
    const container = render(<TaskCard task={card} controller={fakeController([card])} pending={false} onClick={() => {}} />)
    // Then no number chip is emitted and the title stands alone
    expect(titleOf(container)).toBe('Old card')
    expect(container.querySelector('[data-card-number]')).toBeNull()
  })
})

describe('the number in the detail view', () => {
  it('operator opening a numbered card sees the number in the header', () => {
    // Given a numbered feature card
    const card = task('Feature one', { number: 7 })
    const controller = fakeController([card])
    // When the operator opens it
    const container = render(<TaskDetail controller={controller} task={card} />)
    // Then the header title leads with the number
    const header = container.querySelector('header h2')
    expect(header?.textContent).toBe('#7 Feature one')
    expect(header?.querySelector('[data-card-number="7"]')?.textContent).toBe('#7')
  })
  it('operator reading the subtask list sees each child numbered before its title', () => {
    // Given a feature card with one numbered child
    const parent = task('Feature one', { type: 'feature', number: 1 })
    const child = task('Child task', { type: 'task', parentId: parent.id, number: 2 })
    const controller = fakeController([parent, child])
    // When the operator opens the feature
    const container = render(<TaskDetail controller={controller} task={parent} />)
    // Then the row names the child with its number in front
    expect(container.querySelector('[data-dsh-part="subtasks"]')?.textContent).toContain('#2 Child task')
  })
  it('operator reading the related list sees each linked card numbered before its title', () => {
    // Given a task card that names a numbered other card
    const leaf = task('Leaf', { type: 'task', number: 3, relatedTaskIds: ['other'] })
    const other = task('other', { number: 9, title: 'Other card' })
    const controller = fakeController([leaf, other])
    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={leaf} />)
    // Then the related row leads with the linked card's number
    expect(container.querySelector('[data-dsh-part="related"]')?.textContent).toContain('#9 Other card')
  })
  it('operator asked to confirm a delete sees the number in the confirmation', () => {
    // Given a numbered card
    const card = task('Feature one', { number: 7 })
    const controller = fakeController([card])
    // When the operator presses delete
    const container = render(<TaskDetail controller={controller} task={card} />)
    click(container, t('detail.delete'))
    // Then the confirmation names the card with its number
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('#7 Feature one')
  })
})

describe('the number in the pickers and the subtask line', () => {
  it('operator opening the related picker sees each candidate numbered before its title', () => {
    // Given a task card and one numbered candidate
    const leaf = task('leaf', { type: 'task', number: 3 })
    const other = task('other', { type: 'task', number: 4 })
    const controller = fakeController([leaf, other])
    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    // Then the candidate title leads with the number
    expect(container.querySelector('[data-related-title]')?.textContent).toBe('#4 other')
  })
  it('operator opening the link-subtask picker sees each candidate numbered before its title', () => {
    // Given a feature card and one numbered root candidate
    const parent = task('Feature one', { type: 'feature', number: 1 })
    const candidate = task('Loose task', { type: 'task', number: 5 })
    const controller = fakeController([parent, candidate])
    // When the operator opens the picker
    const container = render(<LinkSubtaskModal controller={controller} parent={parent} onClose={() => {}} />)
    // Then the candidate line leads with the number
    expect(container.textContent).toContain('#5 Loose task')
  })
  it('operator adding a subtask sees the parent line name the parent by its number', () => {
    // Given a numbered feature card opening the subtask form
    const parent = task('Feature one', { type: 'feature', number: 6 })
    const controller = fakeController([parent])
    // When the subtask form renders
    const container = render(<NewTaskModal controller={controller} parentTask={parent} onClose={() => {}} />)
    // Then the inheritance line names the parent with its number
    expect(container.querySelector('[data-dsh-part="subtask-inherit"]')?.textContent).toContain('#6 Feature one')
  })
})

describe('the number in the board search', () => {
  it('user typing the number finds exactly the card that carries it', () => {
    // Given a numbered card and an unnumbered one
    const numbered = task('Fix the parser', { number: 12 })
    const plain = task('Write the guide')
    // When the board filter runs on the number
    // Then the numbered card matches by the bare digits and the hash form, and the other does not
    expect(matchesFilter(numbered, '12')).toBe(true)
    expect(matchesFilter(numbered, '#12')).toBe(true)
    expect(matchesFilter(plain, '12')).toBe(false)
    expect(matchesFilter(plain, '#12')).toBe(false)
  })
})

describe('the number in the board filter box', () => {
  it('user typing #35 sees the card that carries number 35 and nothing else', () => {
    // Given a card numbered 35, a card numbered 135 and a card whose text mentions #35
    const numbered = task('Fix the parser', { number: 35 })
    const longer = task('Tune the scheduler', { number: 135 })
    const mentioned = task('Issue #35 is closed', { number: 7 })
    // When the board filter runs on the hash form of the number
    // Then only the card carrying that number matches
    expect(matchesFilter(numbered, '#35')).toBe(true)
    expect(matchesFilter(longer, '#35')).toBe(false)
    expect(matchesFilter(mentioned, '#35')).toBe(false)
  })

  it('user typing a number without the hash keeps the text matching it had', () => {
    // Given a card numbered 35 and a card whose title holds the digits
    const numbered = task('Fix the parser', { number: 35 })
    const mentioned = task('Issue 35 is closed', { number: 7 })
    // When the board filter runs on the bare digits
    // Then both cards match, as they did before
    expect(matchesFilter(numbered, '35')).toBe(true)
    expect(matchesFilter(mentioned, '35')).toBe(true)
  })

  it('user typing a hash that names no number keeps the text matching it had', () => {
    // Given a card whose title holds a hash and digits
    const mentioned = task('Issue #35 is closed', { number: 7 })
    // When the board filter runs on a hash that is not a number
    // Then the text needle still applies
    expect(matchesFilter(mentioned, '#abc')).toBe(false)
    expect(matchesFilter(mentioned, '#35a')).toBe(false)
  })

  it('user typing #35 into the board filter box leaves only the card numbered 35 on screen', () => {
    // Given a board holding a card numbered 35, a card numbered 135 and a card mentioning #35
    const numbered = task('Fix the parser', { number: 35 })
    const longer = task('Tune the scheduler', { number: 135 })
    const mentioned = task('Issue #35 is closed', { number: 7 })
    const controller = fakeController([numbered, longer, mentioned])
    // When the board renders
    const container = render(<TasksFlow controller={controller} />)
    const search = container.querySelector('input[type="search"]')
    if (search === null) throw new Error('no search input')

    // And the operator types the number of the card they mean
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(search, '#35')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Then only the card that carries number 35 stays on the board
    expect(container.textContent).toContain('Fix the parser')
    expect(container.textContent).not.toContain('Tune the scheduler')
    expect(container.textContent).not.toContain('Issue #35 is closed')
  })
})

