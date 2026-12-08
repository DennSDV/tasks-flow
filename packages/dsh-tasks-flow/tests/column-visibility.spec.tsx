// @vitest-environment jsdom
/**
 * Hiding unused board columns: the browser-side view choice and the picker
 * that makes it.
 *
 * The board always owns seven kanban columns, but a workflow does not always
 * use them all. Which columns are painted is a per-browser view choice (the
 * same kind of state as the per-column density and the source-group folds),
 * and hiding a column never moves, deletes or hides a card: the picker counts
 * the cards of a hidden column so a hidden column is never a lost column.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import {
  HIDDEN_COLUMNS_KEY,
  readHiddenColumns,
  toggleHiddenColumn,
  visibleColumns,
  writeHiddenColumns,
} from '../src/client/board/column-visibility.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskRecord, TaskStatus } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The board's copy follows the document language; the English table keeps
  // this spec's assertions readable.
  document.documentElement.lang = 'en'
  globalThis.localStorage?.removeItem(HIDDEN_COLUMNS_KEY)
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  document.documentElement.removeAttribute('lang')
  globalThis.localStorage?.removeItem(HIDDEN_COLUMNS_KEY)
})

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Task A',
    description: '',
    prompt: 'do it',
    status: 'todo',
    createdAt: 0,
    updatedAt: Date.now(),
    executions: [],
    ...overrides,
  }
}

function fakeController(
  snapshot?: Partial<ControllerSnapshot>,
  overrides?: Partial<BoardController>,
): BoardController {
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
    ...overrides,
  } as unknown as BoardController
}

/** Mount the board and return its container. */
async function mountBoard(controller: BoardController): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(<TasksFlow controller={controller} />) })
  return container
}

/** The columns the board paints, in display order. */
function paintedColumns(container: HTMLElement): string[] {
  return [...container.querySelectorAll('section[data-status]')]
    .map(column => column.getAttribute('data-status') ?? '')
}

/** The picker the operator opened, or the empty list when it is closed. */
function pickerRows(container: HTMLElement): HTMLElement[] {
  const picker = container.querySelector('[data-dsh-part="column-picker-dialog"]')
  return picker === null ? [] : [...picker.querySelectorAll('li')]
}

describe('the stored column choice', () => {
  it('operator sees every column on a board that never chose otherwise', () => {
    // Given a browser that never made a choice
    // When the board reads the stored choice
    const hidden = readHiddenColumns(globalThis.localStorage)

    // Then no column is hidden and every column is on the board
    expect(hidden).toEqual([])
    expect(visibleColumns(hidden).map(column => column.status)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'])
  })

  it('operator keeps every column when the stored choice is broken', () => {
    // Given a browser whose stored choice cannot be read
    globalThis.localStorage?.setItem(HIDDEN_COLUMNS_KEY, 'not json')

    // When the board reads it
    const hidden = readHiddenColumns(globalThis.localStorage)

    // Then the choice falls back to "nothing is hidden"
    expect(hidden).toEqual([])
  })

  it('operator keeps only the real columns of a stored choice', () => {
    // Given a stored choice that names a column the board does not have
    globalThis.localStorage?.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(['failed', 'not-a-column']))

    // When the board reads it
    const hidden = readHiddenColumns(globalThis.localStorage)

    // Then only the board's own column survives
    expect(hidden).toEqual(['failed'])
    expect(visibleColumns(hidden).map(column => column.status)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done'])
  })

  it('operator finds the same choice again after a reload', () => {
    // Given a choice of two hidden columns
    writeHiddenColumns(globalThis.localStorage, ['done', 'failed'])

    // When the browser is read again
    const hidden = readHiddenColumns(globalThis.localStorage)

    // Then it holds exactly those columns, in board order
    expect(globalThis.localStorage?.getItem(HIDDEN_COLUMNS_KEY)).toBe('["done","failed"]')
    expect(hidden).toEqual(['done', 'failed'])
  })

  it('operator hides one column and shows it again', () => {
    // Given a board with no hidden column
    // When one column is hidden and another one afterwards
    const afterFirst = toggleHiddenColumn([], 'failed')
    const afterSecond = toggleHiddenColumn(afterFirst, 'done')

    // Then both are hidden, in the board's own order
    expect(afterSecond).toEqual(['done', 'failed'])

    // And when a hidden column is toggled again, it is shown
    expect(toggleHiddenColumn(afterSecond, 'failed')).toEqual(['done'])
  })
})

describe('the board column picker', () => {
  it('operator sees all seven columns on a board that never chose otherwise', async () => {
    // Given a board with a card in two of its columns
    const container = await mountBoard(fakeController({
      tasks: [task({ id: 't-todo', status: 'todo' }), task({ id: 't-done', status: 'done' })],
    }))

    // When the board is on screen
    // Then all seven columns are painted
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'])
  })

  it('operator sees every column with its card count in the picker', async () => {
    // Given a board with one failed card
    const container = await mountBoard(fakeController({
      tasks: [task({ id: 't-todo', status: 'todo' }), task({ id: 't-failed', status: 'failed', title: 'Failed card' })],
    }))

    // When the operator opens the picker
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-dsh-part="column-picker"]')!.click()
    })

    // Then every column has a row, and the failed column counts its one card
    const rows = pickerRows(container)
    expect(rows).toHaveLength(7)
    expect(rows.map(row => row.textContent)).toEqual([
      'Backlog0 cards',
      'To Do1 cards',
      'In Progress0 cards',
      'Test0 cards',
      'Review0 cards',
      'Done0 cards',
      'Failed1 cards',
    ])
  })

  it('operator takes a column off the board and puts it back', async () => {
    // Given a board with one failed card
    const container = await mountBoard(fakeController({
      tasks: [task({ id: 't-todo', status: 'todo' }), task({ id: 't-failed', status: 'failed', title: 'Failed card' })],
    }))

    // When the operator opens the picker and unticks the failed column
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-dsh-part="column-picker"]')!.click()
    })
    const toggle = [...container.querySelectorAll<HTMLInputElement>('input[data-dsh-part="column-toggle"]')]
      .find(input => input.getAttribute('data-status') === 'failed')!
    expect(toggle.checked).toBe(true)
    await act(async () => { toggle.click() })

    // Then that column leaves the board, the other columns stay, and the choice is stored
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done'])
    expect(readHiddenColumns(globalThis.localStorage)).toEqual(['failed'])

    // And the hidden column's card is still counted by the picker, never lost
    expect(pickerRows(container).map(row => row.textContent)).toContain('Failed1 cards')
  })

  it('operator brings every column back with one action', async () => {
    // Given a board with two hidden columns
    globalThis.localStorage?.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(['done', 'failed']))
    const container = await mountBoard(fakeController())
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review'])

    // When the operator opens the picker and asks for every column
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-dsh-part="column-picker"]')!.click()
    })
    const showAll = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent?.includes('Show all columns'))
    expect(showAll?.textContent).toContain('Show all columns')
    await act(async () => { showAll?.click() })

    // Then every column is back and the stored choice is empty
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'])
    expect(readHiddenColumns(globalThis.localStorage)).toEqual([])
  })

  it('operator still moves a card onto a visible column while a column is hidden', async () => {
    // Given a board whose backlog column is hidden
    globalThis.localStorage?.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(['backlog']))
    const moveCalls: Array<{ id: string; status: string }> = []
    const container = await mountBoard(fakeController(
      { tasks: [task({ id: 't-backlog', status: 'backlog', title: 'Backlog card' })] },
      { moveTask: (id, status) => { moveCalls.push({ id, status }) } },
    ))

    // Then the backlog column is not painted, while the others are
    expect(paintedColumns(container)).toEqual(['todo', 'running', 'test', 'review', 'done', 'failed'])

    // When a card is dropped on a visible column
    const todoColumn = container.querySelector('section[data-status="todo"]')!
    const dataTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-backlog' : ''),
    }
    await act(async () => {
      todoColumn.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }),
      )
    })

    // Then the card moves as it did before the column was hidden
    expect(moveCalls).toEqual([{ id: 't-backlog', status: 'todo' }])
  })

  it('operator finds the way back when every column is hidden', async () => {
    // Given a board with all seven columns hidden
    const hidden: TaskStatus[] = ['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed']
    globalThis.localStorage?.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(hidden))
    const container = await mountBoard(fakeController())

    // Then the board says that every column is hidden
    expect(paintedColumns(container)).toEqual([])
    expect(container.textContent).toContain('Every column is hidden')

    // And when the operator asks for the columns back from the board itself
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-dsh-part="columns-hidden"] button')!.click()
    })

    // Then every column is painted again
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'])
  })
})
