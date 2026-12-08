// @vitest-environment jsdom
/**
 * The bug band of a board column: the horizontal divider that groups the bug
 * cards of a column, so the defects of a column read as one block and never
 * share a list with the cards of the other kinds.
 *
 * The band is a view decision of the browser: no card is moved, renamed or
 * hidden by it. What it decides is where a card is drawn — under the divider
 * or above it — and the divider is drawn only where the column really holds
 * bug cards.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { splitColumnBands } from '../src/client/board/bug-band.ts'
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
    title: 'Card A',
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

/** Mount the board and return its container. */
async function mountBoard(controller: BoardController): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(<TasksFlow controller={controller} />) })
  return container
}

/** The cards and the divider of one column, in the order the board draws them. */
function columnParts(container: HTMLElement, status: string): Array<{ kind: 'card' | 'divider'; title?: string }> {
  const column = container.querySelector(`section[data-status="${status}"]`)
  if (column === null) return []
  return [...column.querySelectorAll('[data-dsh-part="card"], [data-dsh-part="type-divider"]')].map(element => {
    if (element.getAttribute('data-dsh-part') === 'type-divider') return { kind: 'divider' as const }
    return {
      kind: 'card' as const,
      title: element.querySelector('[data-dsh-part="card-title"]')?.textContent ?? '',
    }
  })
}

/** The card elements of one column, in the order the board draws them. */
function columnCards(container: HTMLElement, status: string): Element[] {
  const column = container.querySelector(`section[data-status="${status}"]`)
  if (column === null) return []
  return [...column.querySelectorAll('[data-dsh-part="card"]')]
}

describe('the split of a column into its bands', () => {
  it('operator sees the bug cards apart from the cards of the other kinds', () => {
    // Given a column holding a bug card and a feature card
    // When the column is split into its two bands
    const bands = splitColumnBands([
      task({ id: 'feature-1', type: 'feature' }),
      task({ id: 'bug-1', type: 'bug' }),
      task({ id: 'task-1', type: 'task' }),
    ])

    // Then the bug card is in the bug band and the other two are in the regular flow
    expect(bands.bugs.map(card => card.id)).toEqual(['bug-1'])
    expect(bands.regular.map(card => card.id)).toEqual(['feature-1', 'task-1'])
  })

  it('operator sees the order of the cards kept inside both bands', () => {
    // Given a column holding two bug cards and two feature cards
    // When the column is split into its two bands
    const bands = splitColumnBands([
      task({ id: 'bug-1', type: 'bug' }),
      task({ id: 'feature-1', type: 'feature' }),
      task({ id: 'bug-2', type: 'bug' }),
      task({ id: 'feature-2', type: 'feature' }),
    ])

    // Then each band keeps the order the column listed its cards in
    expect(bands.bugs.map(card => card.id)).toEqual(['bug-1', 'bug-2'])
    expect(bands.regular.map(card => card.id)).toEqual(['feature-1', 'feature-2'])
  })

  it('operator sees a card written before the kind existed read by its position', () => {
    // Given a card that carries no kind field and hangs under a parent
    // When the column is split into its two bands
    const bands = splitColumnBands([task({ id: 'legacy-task', parentId: 'parent-1' })])

    // Then it is a task card, not a bug card, and stays in the regular flow
    expect(bands.bugs).toEqual([])
    expect(bands.regular.map(card => card.id)).toEqual(['legacy-task'])
  })
})

describe('the bug band on the board', () => {
  it('operator sees the divider between the regular cards and the bug cards', async () => {
    // Given a column holding a feature card and a bug card
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 'feature-1', title: 'Feature card', type: 'feature' }),
        task({ id: 'bug-1', title: 'Bug card', type: 'bug' }),
      ],
    }))

    // When the board is on screen
    // Then the divider sits between the two cards: the bug card is below it
    expect(columnParts(container, 'todo').map(part => part.kind)).toEqual(['card', 'divider', 'card'])
    const cards = columnCards(container, 'todo')
    expect(cards[0]?.querySelector('[data-dsh-part="card-title"]')?.textContent).toBe('Feature card')
    expect(cards[1]?.querySelector('[data-dsh-part="card-title"]')?.textContent).toBe('Bug card')
  })

  it('operator sees no divider in a column without bug cards', async () => {
    // Given a column holding two cards of the other kinds
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 'feature-1', title: 'Feature card', type: 'feature' }),
        task({ id: 'task-1', title: 'Task card', type: 'task' }),
      ],
    }))

    // When the board is on screen
    // Then the column is one list and the divider is not drawn
    expect(container.querySelectorAll('[data-dsh-part="type-divider"]')).toHaveLength(0)
    expect(columnCards(container, 'todo')).toHaveLength(2)
  })

  it('operator sees the subtask cards kept out of the bug band', async () => {
    // Given a column holding a bug card and a subtask card
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 'bug-1', title: 'Bug card', type: 'bug' }),
        task({ id: 'task-1', title: 'Task card', type: 'task', parentId: 'feature-1' }),
      ],
    }))

    // When the board is on screen
    // Then only the bug card sits under the divider
    const band = container.querySelector('[data-dsh-part="type-band"]')
    expect(band?.querySelectorAll('[data-dsh-part="card"]')).toHaveLength(1)
    expect(band?.querySelector('[data-dsh-part="card-title"]')?.textContent).toBe('Bug card')
  })

  it('operator sees one divider per column that holds bug cards', async () => {
    // Given two columns, each holding a bug card and a card of another kind
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 'todo-bug', title: 'Todo bug', status: 'todo', type: 'bug' }),
        task({ id: 'todo-feature', title: 'Todo feature', status: 'todo', type: 'feature' }),
        task({ id: 'failed-bug', title: 'Failed bug', status: 'failed', type: 'bug' }),
        task({ id: 'failed-feature', title: 'Failed feature', status: 'failed', type: 'feature' }),
      ],
    }))

    // When the board is on screen
    // Then each of the two columns carries its own divider
    expect(container.querySelectorAll('[data-dsh-part="type-divider"]')).toHaveLength(2)
    expect(columnParts(container, 'todo')).toEqual([
      { kind: 'card', title: 'Todo feature' },
      { kind: 'divider' },
      { kind: 'card', title: 'Todo bug' },
    ])
    expect(columnParts(container, 'failed')).toEqual([
      { kind: 'card', title: 'Failed feature' },
      { kind: 'divider' },
      { kind: 'card', title: 'Failed bug' },
    ])
  })

  it('operator sees the band named and its cards counted', async () => {
    // Given a column holding two bug cards
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 'bug-1', title: 'Bug one', type: 'bug' }),
        task({ id: 'bug-2', title: 'Bug two', type: 'bug' }),
      ],
    }))

    // When the board is on screen
    // Then the divider names the band and reports how many cards it holds
    const divider = container.querySelector('[data-dsh-part="type-divider"]')
    expect(divider?.textContent).toContain('Bugs')
    expect(divider?.textContent).toContain('2')
    expect(divider?.getAttribute('aria-label')).toBe('Bug card group, 2 in total')
  })

  it('operator sees the bug cards of the archive column grouped as well', async () => {
    // Given an archive holding a bug card and a feature card
    const container = await mountBoard(fakeController({
      archiveView: true,
      tasks: [
        task({ id: 'archived-bug', title: 'Archived bug', archivedAt: 1, type: 'bug' }),
        task({ id: 'archived-feature', title: 'Archived feature', archivedAt: 2, type: 'feature' }),
      ],
    }))

    // When the board is on screen
    // Then the archive column draws the divider between the two cards
    expect(columnParts(container, 'archived').map(part => part.kind)).toEqual(['card', 'divider', 'card'])
  })
})
