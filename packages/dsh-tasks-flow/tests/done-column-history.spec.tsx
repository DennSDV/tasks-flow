// @vitest-environment jsdom
/**
 * The settled column of the board: the history of what finished is read from
 * the newest card down, and a card whose result nobody read yet wears the
 * mark until the operator opens it.
 *
 * The live DSH Web GUI cannot be driven from this process (its per-process
 * token is not available here), so real React rendering against jsdom is the
 * strongest user-visible evidence this environment supports.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { ExecutionRecord, TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** The instant the board is frozen at, so the recency groups are certain. */
const NOW = Date.parse('2026-12-11T12:00:00.000Z')
const HOUR = 60 * 60 * 1000

const roots: Root[] = []

beforeEach(() => {
  globalThis.localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** A settled card whose run finished at `settledAt`. */
function settledCard(id: string, title: string, settledAt: number): TaskRecord {
  const execution: ExecutionRecord = {
    id: `e-${id}`,
    sessionId: `s-${id}`,
    startedAt: settledAt - 1_000,
    endedAt: settledAt,
    result: undefined,
    error: undefined,
  }
  return {
    id,
    title,
    description: '',
    prompt: 'do it',
    status: 'done',
    createdAt: settledAt - 10_000,
    updatedAt: settledAt,
    executions: [execution],
  }
}

/**
 * A board controller whose snapshot the test owns: the test moves cards into
 * the column and opens them, and the board repaints itself.
 */
function fakeController(tasks: TaskRecord[]): { controller: BoardController; publish: (next: TaskRecord[]) => void } {
  const state = {
    tasks,
    selectedTaskId: undefined as string | undefined,
  }
  const listeners: (() => void)[] = []
  const snapshot = (): ControllerSnapshot => ({
    tasks: state.tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: state.selectedTaskId,
    executionOptions: { workspaces: [], presets: [], models: [] },
    pendingTaskIds: [],
  })
  const noop = (): void => {}
  const asyncNoop = async (): Promise<boolean> => false
  const controller = {
    getSnapshot: snapshot,
    subscribe: (listener: () => void) => {
      listeners.push(listener)
      return () => {}
    },
    closeBoard: noop,
    openBoard: noop,
    toggleArchiveView: noop,
    toggleBoard: noop,
    retryHostSync: asyncNoop,
    refreshHostState: noop,
    isHostBacked: () => false,
    openTask: (id: string) => {
      state.selectedTaskId = id
      for (const listener of listeners) listener()
    },
    closeTask: () => {
      state.selectedTaskId = undefined
      for (const listener of listeners) listener()
    },
    moveTask: noop,
    reorderTask: noop,
    createTask: () => undefined,
    updateTask: asyncNoop,
    deleteTask: noop,
    archiveTask: () => false,
    restoreTask: () => false,
    setParent: asyncNoop,
    setRelated: asyncNoop,
    runTask: asyncNoop,
    rerunTask: async () => {},
    openSession: noop,
    approvePhase: asyncNoop,
    returnToWork: asyncNoop,
    setSchedule: () => false,
  } as unknown as BoardController
  return {
    controller,
    publish: (next: TaskRecord[]) => {
      state.tasks = next
      for (const listener of listeners) listener()
    },
  }
}

/** Render the board and return its root element. */
function render(controller: BoardController): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TasksFlow controller={controller} />) })
  return container
}

/** The settled column of the board. */
function settledColumn(container: HTMLElement): HTMLElement {
  const column = container.querySelector<HTMLElement>('section[data-dsh-part="column"][data-status="done"]')
  if (column === null) throw new Error('no settled column on the board')
  return column
}

/** The cards of the settled column, in the order they are drawn. */
function settledCards(container: HTMLElement): Element[] {
  return [...settledColumn(container).querySelectorAll('article[data-dsh-part="card"]')]
}

/** How many marks of an unread result the card wears. */
function marksOf(card: Element): number {
  return card.querySelectorAll('[data-dsh-part="card-unread"]').length
}
/** The title of a card, as it is drawn. */
function titleOf(card: Element): string {
  return card.querySelector('[data-dsh-part="card-title"]')?.textContent ?? ''
}

describe('the settled column of the board', () => {
  it('operator reads the column from the newest card down whatever the ledger order is', () => {
    // Given two settled cards, the ledger keeping the older one first
    const older = settledCard('t1', 'Older work', NOW - 2 * HOUR)
    const newer = settledCard('t2', 'Newer work', NOW - HOUR)
    const { controller } = fakeController([older, newer])

    // When the board draws the settled column
    const container = render(controller)

    // Then the order of the ledger does not decide the order of the column
    expect(settledCards(container).map(titleOf)).toEqual(['Newer work', 'Older work'])
  })

  it('operator reads the column from the newest card down', () => {
    // Given two settled cards, the ledger keeping the newer one first
    const older = settledCard('t1', 'Older work', NOW - 2 * HOUR)
    const newer = settledCard('t2', 'Newer work', NOW - HOUR)
    const { controller } = fakeController([newer, older])

    // When the board draws the settled column
    const container = render(controller)

    // Then the newer card stands above the older one
    expect(settledCards(container).map(titleOf)).toEqual(['Newer work', 'Older work'])
  })
})

describe('the mark of a result nobody read yet', () => {
  it('operator meets no mark on the history that was there before the first look', () => {
    // Given a card that settled before the board was opened
    const card = settledCard('t1', 'Old work', NOW - 2 * HOUR)
    const { controller } = fakeController([card])

    // When the board draws the settled column
    const container = render(controller)

    // Then the card wears no mark: it is history the operator never saw arrive
    expect(marksOf(settledCards(container)[0]!)).toBe(0)
  })

  it('operator meets the mark on a card that settled after the first look', () => {
    // Given a board that was opened with one settled card
    const first = settledCard('t1', 'Old work', NOW - 2 * HOUR)
    const { controller, publish } = fakeController([first])
    const container = render(controller)

    // When a second card settles after that first look
    const second = settledCard('t2', 'New work', NOW - HOUR)
    act(() => { publish([first, second]) })

    // Then only the new card wears the mark
    const cards = settledCards(container)
    expect(marksOf(cards[0]!)).toBe(1)
    expect(marksOf(cards[1]!)).toBe(0)
  })

  it('operator loses the mark by opening the card', () => {
    // Given a card that settled after the first look
    const first = settledCard('t1', 'Old work', NOW - 2 * HOUR)
    const { controller, publish } = fakeController([first])
    const container = render(controller)
    const second = settledCard('t2', 'New work', NOW - HOUR)
    act(() => { publish([first, second]) })
    const marked = settledCards(container)[0]!

    // When the operator opens that card
    act(() => { marked.querySelector<HTMLButtonElement>('[data-dsh-part="card-open"]')!.click() })

    // Then the card wears no mark any more
    expect(marksOf(settledCards(container)[0]!)).toBe(0)
  })

  it('operator keeps the mark of a card they did not open', () => {
    // Given two cards that settled after the first look
    const first = settledCard('t1', 'Old work', NOW - 2 * HOUR)
    const { controller, publish } = fakeController([first])
    const container = render(controller)
    const second = settledCard('t2', 'New work', NOW - HOUR)
    act(() => { publish([first, second]) })

    // When the operator opens the older card instead
    act(() => { settledCards(container)[1]!.querySelector<HTMLButtonElement>('[data-dsh-part="card-open"]')!.click() })

    // Then the newer card still wears the mark: nobody read its result
    expect(marksOf(settledCards(container)[0]!)).toBe(1)
  })

  it('operator finds the mark again after the card settles once more', () => {
    // Given a card the operator read already
    const first = settledCard('t1', 'Old work', NOW - 2 * HOUR)
    const { controller, publish } = fakeController([first])
    const container = render(controller)
    const second = settledCard('t2', 'New work', NOW - HOUR)
    act(() => { publish([first, second]) })
    act(() => { settledCards(container)[0]!.querySelector<HTMLButtonElement>('[data-dsh-part="card-open"]')!.click() })

    // When the operator closes the card and it runs again, settling a second time
    act(() => { controller.closeTask() })
    const again = settledCard('t2', 'New work', NOW - 30 * 60 * 1000)
    act(() => { publish([first, again]) })

    // Then the card wears the mark again: there is a new result to read
    expect(marksOf(settledCards(container)[0]!)).toBe(1)
  })
})
