// @vitest-environment jsdom
/**
 * The board's "Hide tasks" switch and the running task it must not hide.
 *
 * The board hides the task cards of a feature by default, so a tree of dozens
 * of children does not turn a column into a wall. A task that is already
 * running is the one card the operator has to watch, so it stays on the board
 * in its own column (In Progress) even while the switch is on. Every other
 * task keeps the hiding behaviour.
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

describe('the board hide-tasks switch and the running task', () => {
  it('operator keeps the running task visible in In Progress while the other tasks stay hidden', async () => {
    // Given a feature card with a running task and a waiting task under it
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [
        task({ id: 'f1', title: 'Feature', status: 'todo' }),
        task({ id: 'c-running', title: 'Running task', status: 'running', parentId: 'f1' }),
        task({ id: 'c-todo', title: 'Waiting task', status: 'todo', parentId: 'f1' }),
      ],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // When the board paints its columns with the switch on
    // Then the running task stands in the In Progress column
    const running = columnTitles(container, 'running').join(' ')
    expect(running).toContain('Running task')

    // And the waiting task is still hidden by the switch
    expect(columnTitles(container, 'todo').join(' ')).not.toContain('Waiting task')
  })

  it('operator turning the switch off sees every task again', async () => {
    // Given the same board
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [
        task({ id: 'f1', title: 'Feature', status: 'todo' }),
        task({ id: 'c-running', title: 'Running task', status: 'running', parentId: 'f1' }),
        task({ id: 'c-todo', title: 'Waiting task', status: 'todo', parentId: 'f1' }),
      ],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // When the operator presses the hide-tasks switch
    const toggle = container.querySelector('button[data-dsh-part="subtask-filter"]') as HTMLButtonElement
    const pressedBefore = toggle.getAttribute('aria-pressed')
    await act(async () => { toggle.click() })

    // Then the waiting task joins the To Do column, and the switch says it is off
    expect(columnTitles(container, 'todo').join(' ')).toContain('Waiting task')
    expect(toggle.getAttribute('aria-pressed')).not.toBe(pressedBefore)
  })

  it('operator sees the running task counted in the In Progress column header', async () => {
    // Given the same board
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [
        task({ id: 'f1', title: 'Feature', status: 'todo' }),
        task({ id: 'c-running', title: 'Running task', status: 'running', parentId: 'f1' }),
        task({ id: 'c-todo', title: 'Waiting task', status: 'todo', parentId: 'f1' }),
      ],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // When the column headers paint their counts
    // Then the In Progress column counts the running task, and the To Do
    // column counts only the feature card
    const countOf = (status: string): string => {
      const column = container.querySelector(`section[data-status="${status}"] header`)
      return column?.querySelector('span:not([data-status])')?.textContent ?? ''
    }
    expect(countOf('running')).toBe('1')
    expect(countOf('todo')).toBe('1')
  })
})
