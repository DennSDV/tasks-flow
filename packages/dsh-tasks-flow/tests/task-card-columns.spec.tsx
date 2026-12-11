// @vitest-environment jsdom
/**
 * The board's task (subtask) cards and the columns that paint them.
 *
 * A task card belongs to a feature's tree. The planning columns (Backlog and
 * To Do) show the root cards only: a queue of waiting children would turn a
 * column into a wall, and the parent card already counts them. The work
 * columns (Running, Test, Review) show every card — that is where the operator
 * watches the work — and the Done column shows them too, so the history of a
 * feature keeps its children.
 *
 * The board has no switch for this: the rule is a property of the columns, so
 * the header carries no button that could contradict it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The board's copy follows the document language; the English table keeps
  // this spec's assertions readable.
  document.documentElement.lang = 'en'
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  document.documentElement.removeAttribute('lang')
})

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Task A',
    description: '',
    prompt: 'do it',
    status: 'todo',
    createdAt: 0,
    updatedAt: 0,
    executions: [],
    ...overrides,
  }
}

function fakeController(snapshot?: Partial<ControllerSnapshot>): BoardController {
  const state: ControllerSnapshot = {
    tasks: [task()],
    boardOpen: false,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
    ...snapshot,
  }
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: () => {},
    reorderTask: () => {},
  } as unknown as BoardController
}

/** The titles of the cards one column paints. */
function columnTitles(container: HTMLElement, status: string): string[] {
  const column = container.querySelector(`section[data-status="${status}"]`)
  if (column === null) return []
  return Array.from(column.querySelectorAll('article[data-dsh-part="card"]')).map(card => card.textContent ?? '')
}

/** The number the column header paints. */
function columnCount(container: HTMLElement, status: string): string {
  const header = container.querySelector(`section[data-status="${status}"] header`)
  return header?.querySelector('span:not([data-status])')?.textContent ?? ''
}

/** A feature card and a child card in every column of the board. */
function boardTasks(): TaskRecord[] {
  return [
    task({ id: 'f1', title: 'Feature', status: 'todo' }),
    task({ id: 'c-backlog', title: 'Waiting backlog task', status: 'backlog', parentId: 'f1' }),
    task({ id: 'c-todo', title: 'Waiting task', status: 'todo', parentId: 'f1' }),
    task({ id: 'c-running', title: 'Running task', status: 'running', parentId: 'f1' }),
    task({ id: 'c-test', title: 'Tested task', status: 'test', parentId: 'f1' }),
    task({ id: 'c-review', title: 'Reviewed task', status: 'review', parentId: 'f1' }),
    task({ id: 'c-done', title: 'Finished task', status: 'done', parentId: 'f1' }),
  ]
}

/** Mount the board on the given cards and return its container. */
async function renderBoard(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const controller = fakeController({ tasks: boardTasks() })
  await act(async () => { root.render(<TasksFlow controller={controller} />) })
  return container
}

describe('the columns that paint task cards', () => {
  it('operator sees no task card in the To Do column', async () => {
    // Given a feature card with a waiting task under it
    const container = await renderBoard()

    // When the board paints its columns
    // Then the To Do column holds the feature card only
    expect(columnTitles(container, 'todo').join(' ')).toContain('Feature')
    expect(columnTitles(container, 'todo').join(' ')).not.toContain('Waiting task')
  })

  it('operator sees no task card in the Backlog column', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the board paints its columns
    // Then the Backlog column holds no task card
    expect(columnTitles(container, 'backlog').join(' ')).not.toContain('Waiting backlog task')
  })

  it('operator keeps the working task visible in In Progress', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the board paints its columns
    // Then the running task stands in the In Progress column
    expect(columnTitles(container, 'running').join(' ')).toContain('Running task')
  })

  it('operator keeps the tasks waiting in Test and Review visible in their own columns', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the board paints its columns
    // Then a task waiting for a person in the test stage stays in Test
    expect(columnTitles(container, 'test').join(' ')).toContain('Tested task')
    // And a task waiting for a person in the review stage stays in Review
    expect(columnTitles(container, 'review').join(' ')).toContain('Reviewed task')
  })

  it('operator sees the finished task in the Done column', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the board paints its columns
    // Then the settled column keeps the finished task: the history of a
    // feature holds its children
    expect(columnTitles(container, 'done').join(' ')).toContain('Finished task')
  })

  it('operator finds no show/hide switch in the board header', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the board is on screen
    // Then no button offers to show or hide the task cards
    expect(container.querySelector('button[data-dsh-part="subtask-filter"]')).toBeNull()
  })

  it('operator sees the working tasks counted in their column headers', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the column headers paint their counts
    // Then every column counts the cards it really paints: the planning
    // columns count the root cards only
    expect(columnCount(container, 'backlog')).toBe('0')
    expect(columnCount(container, 'todo')).toBe('1')
    expect(columnCount(container, 'running')).toBe('1')
    expect(columnCount(container, 'test')).toBe('1')
    expect(columnCount(container, 'review')).toBe('1')
    expect(columnCount(container, 'done')).toBe('1')
  })
})
