// @vitest-environment jsdom
/**
 * The filters of the related-card picker: the text needle, the status filter
 * and the kind filter — and the default that leaves a feature unticked.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkRelatedModal } from '../src/client/board/LinkRelatedModal.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { LINK_CANDIDATE_STATUSES, LINK_CANDIDATE_TYPES } from '../src/core/link-candidates.ts'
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

function fakeController(tasks: TaskRecord[]): { controller: BoardController } {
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
    setParent: async () => true,
    setRelated: async () => true,
    createTaskConfirmed: async () => ({ id: 'created' }) as TaskRecord,
  } as unknown as BoardController
  return { controller }
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The chip of a filter row that carries the given label. */
function chip(container: HTMLElement, part: string, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll(`[data-related-filter="${part}-chip"]`)]
    .find(candidate => candidate.textContent === label)
  if (found === undefined) throw new Error('no chip labelled ' + label)
  return found as HTMLButtonElement
}

function clickChip(container: HTMLElement, part: string, label: string): void {
  act(() => { chip(container, part, label).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** Type a needle into the search field of the picker. */
function search(container: HTMLElement, value: string): void {
  const input = container.querySelector('[data-related-filter="search"]') as HTMLInputElement | null
  if (input === null) throw new Error('no search field')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** The titles the picker lists right now. */
function listedTitles(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-related-candidate] [data-related-title]')].map(entry => entry.textContent ?? '')
}

describe('the filters of the related-card picker', () => {
  it('operator opening the picker sees a search field and the two filters', () => {
    // Given a task card
    const leaf = task('leaf', { type: 'task' })
    const { controller } = fakeController([leaf])

    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)

    // Then the needle field and the status and kind filters are there
    expect(container.querySelector('[data-related-filter="search"]')?.getAttribute('placeholder')).toBe(t('link.related.search'))
    expect(container.querySelectorAll('[data-related-filter="status-chip"]').length).toBe(LINK_CANDIDATE_STATUSES.length)
    expect(container.querySelectorAll('[data-related-filter="type-chip"]').length).toBe(LINK_CANDIDATE_TYPES.length)
  })

  it('operator opening the picker sees no feature until the feature kind is ticked', () => {
    // Given a task card, a feature and a bug beside it
    const leaf = task('leaf', { type: 'task' })
    const feature = task('feature card', { type: 'feature' })
    const bug = task('bug card', { type: 'bug' })
    const { controller } = fakeController([leaf, feature, bug])

    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)

    // Then the bug is listed and the feature is not
    expect(listedTitles(container)).toEqual(['bug card'])
  })

  it('operator ticking the feature kind sees the feature in the list', () => {
    // Given a task card, a feature and a bug beside it
    const leaf = task('leaf', { type: 'task' })
    const feature = task('feature card', { type: 'feature' })
    const bug = task('bug card', { type: 'bug' })
    const { controller } = fakeController([leaf, feature, bug])

    // When the operator opens the picker and ticks the feature kind
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    clickChip(container, 'type', t('type.feature'))

    // Then the feature is listed beside the bug
    expect(listedTitles(container)).toEqual(['feature card', 'bug card'])
  })

  it('operator searching by a word sees only the cards that carry it', () => {
    // Given two tasks, one of them carrying the word
    const leaf = task('leaf', { type: 'task' })
    const alpha = task('alpha card', { type: 'task', title: 'Alpha login' })
    const beta = task('beta card', { type: 'task', title: 'Beta export' })
    const { controller } = fakeController([leaf, alpha, beta])

    // When the operator opens the picker and types a word
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    search(container, 'login')

    // Then only the card that carries the word is listed
    expect(listedTitles(container)).toEqual(['Alpha login'])
  })

  it('operator turning a status off sees no card in that status', () => {
    // Given two tasks, one of them in the running column
    const leaf = task('leaf', { type: 'task' })
    const running = task('running card', { type: 'task', status: 'running' })
    const todo = task('todo card', { type: 'task', status: 'todo' })
    const { controller } = fakeController([leaf, running, todo])

    // When the operator opens the picker and turns the running status off
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    clickChip(container, 'status', t('board.status.running'))

    // Then only the card of the column that is still on is listed
    expect(listedTitles(container)).toEqual(['todo card'])
  })

  it('operator narrowing the list to nothing sees that no card matches', () => {
    // Given one task card
    const leaf = task('leaf', { type: 'task' })
    const other = task('other card', { type: 'task' })
    const { controller } = fakeController([leaf, other])

    // When the operator opens the picker and types a word no card carries
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    search(container, 'nothing carries this word')

    // Then the picker says that no card matches the filter
    expect(listedTitles(container)).toEqual([])
    expect(container.textContent).toContain(t('link.related.noMatch'))
  })

  it('operator searching for an archived twin finds it, marked as archived', () => {
    // Given a live task and its archived twin, the same work recorded twice
    const leaf = task('leaf', { type: 'task' })
    const twin = task('twin card', { type: 'task', title: 'Skill choice', archivedAt: NOW })
    const { controller } = fakeController([leaf, twin])

    // When the operator opens the picker and searches for the word only the twin carries
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    search(container, 'skill')

    // Then the archived twin is listed and the row says it is archived
    expect(listedTitles(container)).toEqual(['Skill choice'])
    expect(container.querySelector('[data-related-archived]')?.textContent).toBe(t('link.related.archived'))
  })
})
