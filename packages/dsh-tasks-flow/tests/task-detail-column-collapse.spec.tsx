// @vitest-environment jsdom
/**
 * The card's own settings fold with the column the card stands on.
 *
 * A feature has always folded its settings: they are the defaults its tasks
 * start from, so the card opens with them closed. A task or a bug is run on
 * its own, so on the todo column its settings stay on the surface — that is
 * where a card is written and planned. On every other column the card is work
 * that is already under way: the settings are read, not written, so they open
 * folded like the feature's defaults do.
 *
 * The fold covers the launch-target fields only. The gates that follow them —
 * the section named "Test and review" — and everything after it stay open on
 * every column: the reader of a running card is there for the phase, the
 * verdict and the outcome, not for the pickers.
 *
 * The state belongs to the column, not to the card: a card that moves to
 * another column while its window is open folds itself again, and a card that
 * is edited in place keeps the fold the reader opened.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord, type TaskStatus } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** Every column but the todo one: the card is work under way there. */
const WORK_COLUMNS: readonly TaskStatus[] = ['backlog', 'running', 'test', 'review', 'done']

/** One card that runs on its own, on the column the test names. */
function card(status: TaskStatus): TaskRecord {
  return {
    ...createTask({ title: 'Collapse card', description: 'body', prompt: 'do the thing', type: 'bug' }, 0, 'card-1'),
    status,
  }
}

/** The host face of one board snapshot. */
function hostState(): ControllerSnapshot['host'] {
  return {
    revision: 1,
    scheduler: { timeZone: 'UTC' },
    power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    sessionDefaultPermission: 'read-only',
  } as ControllerSnapshot['host']
}

/** A controller whose snapshot is the one board state the test needs. */
function controller(task: TaskRecord): BoardController {
  const state: ControllerSnapshot = {
    tasks: [task],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: task.id,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
    host: hostState(),
  }
  return {
    getSnapshot: () => state,
    isHostBacked: () => false,
    subscribe: () => () => {},
    closeTask: vi.fn(),
    retryHostSync: vi.fn(async () => true),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    archiveTask: vi.fn(),
    restoreTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    openTask: vi.fn(),
    stopReview: vi.fn(async () => true),
    dispatchExtension: vi.fn(async () => true),
  } as unknown as BoardController
}

/** Render the detail panel over one card. */
function renderDetail(task: TaskRecord): { container: HTMLElement; board: BoardController; root: Root } {
  const board = controller(task)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TaskDetail controller={board} task={task} />) })
  return { container, board, root }
}

/** The execution column of the panel. */
function rightColumn(container: HTMLElement): HTMLElement {
  const column = container.querySelector('[data-detail-column="execution"]')
  if (column === null) throw new Error('no execution column')
  return column as HTMLElement
}

/** The fold row of the card's own settings, when the column folds it. */
function settingsRow(container: HTMLElement): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
    .find(button => (button.textContent ?? '').startsWith(t('detail.executionSettings')))
}

/** The gates of the card: the "Test and review" block. */
function gates(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-dsh-part="card-gates"]')
}

describe('the card settings fold with the column', () => {
  it('operator opening a card on the todo column reads its settings on the surface', () => {
    // Given a card that is planned and not yet run
    const { container } = renderDetail(card('todo'))

    // When the panel opens
    // Then the settings are an open section under their own heading
    const column = rightColumn(container)
    const headings = [...column.querySelectorAll('h4')].map(node => node.textContent)
    expect(headings).toContain(t('detail.executionSettings'))
    expect(settingsRow(container)).toBeUndefined()
    expect(column.querySelectorAll('select').length).toBeGreaterThan(4)
  })

  it.each(WORK_COLUMNS)('operator opening a card on the %s column reads its settings folded', status => {
    // Given a card that stands on a column other than the todo one
    const { container } = renderDetail(card(status))

    // When the panel opens
    // Then the settings are a fold row that is closed
    expect(settingsRow(container)?.getAttribute('aria-expanded')).toBe('false')
    // And the pickers of the settings are not on the surface
    expect(rightColumn(container).querySelectorAll('select').length).toBe(2)
  })

  it.each(WORK_COLUMNS)('operator opening a card on the %s column reads its gates open', status => {
    // Given a card on a column other than the todo one
    const { container } = renderDetail(card(status))

    // When the panel opens
    // Then the "Test and review" section is on the surface with its pickers
    const block = gates(container)
    expect(block?.textContent).toContain(t('detail.gates.title'))
    expect(block?.querySelectorAll('select').length).toBe(2)
  })

  it.each(WORK_COLUMNS)('operator opening the folded settings on the %s column reads the pickers again', status => {
    // Given a card on a column other than the todo one
    const { container } = renderDetail(card(status))

    // When the reader opens the settings
    act(() => { settingsRow(container)?.click() })

    // Then the pickers are on the surface again
    expect(settingsRow(container)?.getAttribute('aria-expanded')).toBe('true')
    expect(rightColumn(container).querySelectorAll('select').length).toBeGreaterThan(4)
    // And the gates stayed open all along
    expect(gates(container)?.textContent).toContain(t('detail.gates.title'))
  })

  it('operator moving a card to another column reads its settings folded again', () => {
    // Given a card on the running column whose reader opened the settings
    const { container, board, root } = renderDetail(card('running'))
    act(() => { settingsRow(container)?.click() })
    expect(settingsRow(container)?.getAttribute('aria-expanded')).toBe('true')

    // When the card moves to another column
    act(() => { root.render(<TaskDetail controller={board} task={card('test')} />) })

    // Then the settings fold with the new column instead of staying open
    expect(settingsRow(container)?.getAttribute('aria-expanded')).toBe('false')
  })

  it('operator editing a card in place keeps the settings open', () => {
    // Given a card on the running column whose reader opened the settings
    const { container, board, root } = renderDetail(card('running'))
    act(() => { settingsRow(container)?.click() })

    // When the card is edited without leaving its column
    act(() => { root.render(<TaskDetail controller={board} task={{ ...card('running'), title: 'Collapse card, renamed' }} />) })

    // Then the settings stay open for the reader who opened them
    expect(settingsRow(container)?.getAttribute('aria-expanded')).toBe('true')
  })
})
