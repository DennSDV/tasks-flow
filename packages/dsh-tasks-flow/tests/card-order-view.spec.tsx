// @vitest-environment jsdom
/**
 * The board's drag and drop: a card dragged inside its own column changes its
 * place there, and a card dragged onto another column still moves between the
 * columns.
 *
 * The board owns the order of a column, and the order is the ledger's order —
 * so the fake controller behind this spec applies the same order use case the
 * Host applies. What the spec certifies is therefore the board's own reading
 * of the gesture: which drop lands where, and which drop is refused.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { applyReorderTask } from '../src/core/use-cases/task-order.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskRecord, TaskStatus } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  document.documentElement.lang = 'en'
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  document.documentElement.removeAttribute('lang')
})

function task(id: string, title: string, status: TaskStatus = 'todo'): TaskRecord {
  return {
    id,
    title,
    description: '',
    prompt: 'do it',
    status,
    createdAt: 0,
    updatedAt: 0,
    executions: [],
  }
}

/**
 * A board controller that keeps the ledger's order and applies the same order
 * use case the Host applies, so the board's own decision is what the spec sees.
 */
function fakeController(tasks: TaskRecord[]): BoardController {
  let state: ControllerSnapshot = {
    tasks: [...tasks],
    boardOpen: false,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
  }
  const listeners: Array<() => void> = []
  const notify = (): void => { for (const listener of listeners) listener() }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.push(listener)
      return () => { listeners.splice(listeners.indexOf(listener), 1) }
    },
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: (id: string, status: TaskStatus) => {
      state = { ...state, tasks: state.tasks.map(entry => entry.id === id ? { ...entry, status } : entry) }
      notify()
    },
    reorderTask: (id: string, anchorTaskId: string | undefined, position: 'before' | 'after' = 'before') => {
      const result = applyReorderTask(state.tasks, id, anchorTaskId, position)
      if (!result.applied) return
      state = { ...state, tasks: [...result.tasks] }
      notify()
    },
  } as unknown as BoardController
}

/** Mount the board and return its container. */
async function mountBoard(controller: BoardController): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(<TasksFlow controller={controller} />) })
  return container
}

/** The titles of the cards of one column, in the order the board draws them. */
function columnTitles(container: HTMLElement, status: string): string[] {
  const column = container.querySelector(`section[data-status="${status}"]`)
  if (column === null) return []
  return [...column.querySelectorAll('[data-dsh-part="card"]')]
    .map(card => card.querySelector('[data-dsh-part="card-title"]')?.textContent ?? '')
}

/** The card element of one column that shows the given title. */
function cardOf(container: HTMLElement, status: string, title: string): Element {
  const card = [...container.querySelectorAll(`section[data-status="${status}"] [data-dsh-part="card"]`)]
    .find(entry => entry.querySelector('[data-dsh-part="card-title"]')?.textContent === title)
  if (card === undefined) throw new Error(`the board shows no card titled ${title} in the ${status} column`)
  return card
}

/** The data transfer of one drag; jsdom has none, so the board gets a stand-in. */
function dragTransfer(): {
  data: Record<string, string>
  effectAllowed: string
  dropEffect: string
  setData(type: string, value: string): void
  getData(type: string): string
} {
  const data: Record<string, string> = {}
  return {
    data,
    effectAllowed: 'none',
    dropEffect: 'none',
    setData(type: string, value: string) { data[type] = value },
    getData(type: string) { return data[type] ?? '' },
  }
}

/**
 * Drag the card of `source` onto `target` and release it there.
 *
 * The pointer's height decides the side of the target the card lands on, so the
 * target's box is stated: its upper half takes the card before it.
 */
async function dragOnto(source: Element, target: Element, clientY: number): Promise<void> {
  const dataTransfer = dragTransfer()
  Object.defineProperty(target, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) }),
  })
  await act(async () => {
    source.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer, clientY: 0 }))
  })
  await act(async () => {
    target.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer, clientY }))
  })
  await act(async () => {
    target.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer, clientY }))
  })
}

describe('the board reorders the cards of a column', () => {
  it('operator drags a card onto another card of the same column', async () => {
    // Given a column holding three cards
    const container = await mountBoard(fakeController([
      task('t1', 'Card A'),
      task('t2', 'Card B'),
      task('t3', 'Card C'),
    ]))

    // When the operator drags the last card onto the first one and releases it above
    await dragOnto(cardOf(container, 'todo', 'Card C'), cardOf(container, 'todo', 'Card A'), 10)

    // Then the card lands above the card it was dropped on
    expect(columnTitles(container, 'todo')).toEqual(['Card C', 'Card A', 'Card B'])
  })

  it('operator drags a card below another card of the same column', async () => {
    // Given a column holding three cards
    const container = await mountBoard(fakeController([
      task('t1', 'Card A'),
      task('t2', 'Card B'),
      task('t3', 'Card C'),
    ]))

    // When the operator drags the first card onto the last one and releases it below
    await dragOnto(cardOf(container, 'todo', 'Card A'), cardOf(container, 'todo', 'Card C'), 90)

    // Then the card lands below the card it was dropped on
    expect(columnTitles(container, 'todo')).toEqual(['Card B', 'Card C', 'Card A'])
  })

  it('operator drops a card on the empty space of its column', async () => {
    // Given a column holding two cards and another column holding one card
    const container = await mountBoard(fakeController([
      task('t1', 'Card A'),
      task('t2', 'Card B'),
      task('t3', 'Card X', 'backlog'),
    ]))

    // When the operator drops the first card on the empty space of its own column
    const column = container.querySelector('section[data-status="todo"]')!
    const dataTransfer = dragTransfer()
    dataTransfer.setData('text/plain', 't1')
    await act(async () => {
      column.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }))
    })

    // Then the card lands at the end of its own column and the other column keeps its card
    expect(columnTitles(container, 'todo')).toEqual(['Card B', 'Card A'])
    expect(columnTitles(container, 'backlog')).toEqual(['Card X'])
  })

  it('operator sees the place a dropped card would take while dragging', async () => {
    // Given a column holding two cards
    const container = await mountBoard(fakeController([
      task('t1', 'Card A'),
      task('t2', 'Card B'),
    ]))

    // When the operator drags a card over the upper half of the other card
    const dataTransfer = dragTransfer()
    const source = cardOf(container, 'todo', 'Card B')
    const target = cardOf(container, 'todo', 'Card A')
    Object.defineProperty(target, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) }),
    })
    await act(async () => {
      source.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer, clientY: 0 }))
    })
    await act(async () => {
      target.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer, clientY: 10 }))
    })

    // Then the card under the pointer shows the edge the drop would take
    expect(target.getAttribute('data-drop')).toBe('before')
  })
})

describe('the board keeps moving cards between the columns', () => {
  it('operator drags a card onto another column', async () => {
    // Given a column holding two cards and another column holding one card
    const container = await mountBoard(fakeController([
      task('t1', 'Card A'),
      task('t2', 'Card B'),
      task('t3', 'Card X', 'backlog'),
    ]))

    // When the operator drags the card of the other column onto this one
    const source = cardOf(container, 'backlog', 'Card X')
    const target = container.querySelector('section[data-status="todo"]')!
    await dragOnto(source, target, 10)

    // Then the card lands in the column it was dropped on
    expect(columnTitles(container, 'todo')).toEqual(['Card A', 'Card B', 'Card X'])
    expect(columnTitles(container, 'backlog')).toEqual([])
  })
})
