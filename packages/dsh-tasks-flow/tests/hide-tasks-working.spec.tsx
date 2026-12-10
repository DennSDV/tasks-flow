// @vitest-environment jsdom
/**
 * The board's "Hide tasks" switch and the working task it must not hide.
 *
 * The board hides the task cards of a feature by default, so a tree of dozens
 * of children does not turn a column into a wall. A task that already moves
 * through the workflow is the one card the operator has to watch: it is being
 * worked on (the In Progress column), or it waits in a stage a person takes by
 * hand (the Test and Review columns). Such a task stays on the board in its own
 * column even while the switch is on; every other task keeps the hiding
 * behaviour.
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

/** A feature card and every child state the switch has an opinion about. */
function boardTasks(): TaskRecord[] {
  return [
    task({ id: 'f1', title: 'Feature', status: 'todo' }),
    task({ id: 'c-running', title: 'Running task', status: 'running', parentId: 'f1' }),
    task({ id: 'c-test', title: 'Tested task', status: 'test', parentId: 'f1' }),
    task({ id: 'c-review', title: 'Reviewed task', status: 'review', parentId: 'f1' }),
    task({ id: 'c-todo', title: 'Waiting task', status: 'todo', parentId: 'f1' }),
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

describe('the board hide-tasks switch and the working task', () => {
  it('operator keeps the running task visible in In Progress while the other tasks stay hidden', async () => {
    // Given a feature card with a running task and a waiting task under it
    const container = await renderBoard()

    // When the board paints its columns with the switch on
    // Then the running task stands in the In Progress column
    expect(columnTitles(container, 'running').join(' ')).toContain('Running task')

    // And the waiting task is still hidden by the switch
    expect(columnTitles(container, 'todo').join(' ')).not.toContain('Waiting task')
  })

  it('operator keeps the tasks waiting in Test and Review visible in their own columns', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the switch is on
    // Then a task waiting for a person in the test stage stays in Test
    expect(columnTitles(container, 'test').join(' ')).toContain('Tested task')
    // And a task waiting for a person in the review stage stays in Review
    expect(columnTitles(container, 'review').join(' ')).toContain('Reviewed task')
  })

  it('operator keeps the finished task hidden while the switch is on', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the switch is on
    // Then a child that already finished stays folded away: the switch is
    // exactly what keeps a long done column short
    expect(columnTitles(container, 'done').join(' ')).not.toContain('Finished task')
  })

  it('operator turning the switch off sees every task again', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the operator presses the hide-tasks switch
    const toggle = container.querySelector('button[data-dsh-part="subtask-filter"]') as HTMLButtonElement
    const pressedBefore = toggle.getAttribute('aria-pressed')
    await act(async () => { toggle.click() })

    // Then the waiting task joins the To Do column, and the switch says it is off
    expect(columnTitles(container, 'todo').join(' ')).toContain('Waiting task')
    expect(toggle.getAttribute('aria-pressed')).not.toBe(pressedBefore)
  })

  it('operator sees the working tasks counted in their column headers', async () => {
    // Given the same board
    const container = await renderBoard()

    // When the column headers paint their counts
    // Then every working column counts its task, and the To Do column counts
    // only the feature card: the waiting child stays hidden
    const countOf = (status: string): string => {
      const column = container.querySelector(`section[data-status="${status}"] header`)
      return column?.querySelector('span:not([data-status])')?.textContent ?? ''
    }
    expect(countOf('running')).toBe('1')
    expect(countOf('test')).toBe('1')
    expect(countOf('review')).toBe('1')
    expect(countOf('todo')).toBe('1')
  })
})
