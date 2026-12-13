// @vitest-environment jsdom
/**
 * L2 semantic attributes of the board view (issue #506): the mounted board
 * container, the board root, every status column, and every task card opt
 * into the semantic-attrs/v1 enum (data-dsh-plugin / data-dsh-part) so skins
 * can target them without hash-class selectors.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlowPanel } from '../src/client/native-panel.tsx'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { CardOpenQuestion, QuestionEntry, TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The marks of unread results are the browser's own state: every case here
  // starts from a browser that has not looked at the board yet.
  globalThis.localStorage?.removeItem('dsh.tasksFlow.seenCards.v1')
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  document.documentElement.removeAttribute('data-dsh-tasks-flow-active')
  globalThis.localStorage?.removeItem('dsh.tasksFlow.seenCards.v1')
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

describe('TasksFlow L2 semantic attributes (#506)', () => {
  it('tags the board root, the status columns, and the task cards', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => { root.render(<TasksFlow controller={fakeController()} />) })

    const board = container.querySelector('[data-dsh-tasks-flow-board]')
    expect(board).not.toBeNull()
    expect(board!.getAttribute('data-dsh-plugin')).toBe('tasks-flow')
    expect(board!.querySelector('button[data-dsh-center-view-back]')).not.toBeNull()

    const columns = container.querySelectorAll('section[data-status]')
    expect(columns.length).toBeGreaterThan(0)
    for (const column of columns) {
      expect(column.getAttribute('data-dsh-part')).toBe('column')
    }

    const card = container.querySelector('[data-dsh-part="card"]')
    expect(card).not.toBeNull()
    expect(card!.textContent).toContain('Task A')
  })

  it('tags the archive column as a column too', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      archiveView: true,
      tasks: [task({ archivedAt: Date.now(), status: 'done' })],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const archive = container.querySelector('section[data-status="archived"]')
    expect(archive).not.toBeNull()
    expect(archive!.getAttribute('data-dsh-part')).toBe('column')
  })
})

describe('TasksFlow card drag-and-drop status changes (#1195)', () => {
  const openExecution = () => ({
    id: 'e-open', sessionId: undefined, startedAt: 0, endedAt: undefined, result: undefined, error: undefined,
  })

  it('operator sees cards draggable unless the runner is executing them or the board is pending', async () => {
    // Given a board holding a todo card, an executing card, a card parked in
    // the running column by hand, and a card awaiting a Host reply
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    const controller = fakeController({
      tasks: [
        task({ id: 't-todo', status: 'todo', title: 'Todo card' }),
        task({ id: 't-executing', status: 'running', title: 'Executing card', executions: [openExecution()] }),
        task({ id: 't-parked', status: 'running', title: 'Parked card' }),
        task({ id: 't-pending', status: 'todo', title: 'Pending card' }),
      ],
      pendingTaskIds: ['t-pending'],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const cardOf = (title: string) => Array.from(
      container.querySelectorAll('article[data-dsh-part="card"]'),
    ).find(card => card.textContent?.includes(title))

    // Then only the executing and the pending card refuse the drag
    expect(cardOf('Todo card')?.getAttribute('draggable')).toBe('true')
    expect(cardOf('Parked card')?.getAttribute('draggable')).toBe('true')
    expect(cardOf('Executing card')?.getAttribute('draggable')).toBe('false')
    expect(cardOf('Pending card')?.getAttribute('draggable')).toBe('false')
  })

  it('drops a backlog card onto the todo column and triggers controller.moveTask', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    const moveCalls: Array<{ id: string; status: string }> = []
    const controller = fakeController(
      {
        tasks: [task({ id: 't-backlog', status: 'backlog', title: 'Task Backlog' })],
      },
      {
        moveTask: (id, status) => { moveCalls.push({ id, status }) },
      },
    )
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const todoColumn = container.querySelector('section[data-status="todo"]')
    expect(todoColumn).not.toBeNull()

    // Simulate drag and drop
    const dataTransfer = {
      data: { 'text/plain': 't-backlog' } as Record<string, string>,
      setData(type: string, val: string) { this.data[type] = val },
      getData(type: string) { return this.data[type] ?? '' },
      dropEffect: 'none',
    }

    await act(async () => {
      todoColumn!.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }),
      )
    })

    expect(moveCalls).toEqual([{ id: 't-backlog', status: 'todo' }])
  })

  it('operator cannot drop a card on its own column or drop an executing card', async () => {
    // Given a board holding a todo card and a card the runner is executing
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    const moveCalls: Array<{ id: string; status: string }> = []
    const controller = fakeController(
      {
        tasks: [
          task({ id: 't-todo', status: 'todo' }),
          task({ id: 't-running', status: 'running', executions: [openExecution()] }),
        ],
      },
      {
        moveTask: (id, status) => { moveCalls.push({ id, status }) },
      },
    )
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const todoColumn = container.querySelector('section[data-status="todo"]')

    // Dropping on the same column does nothing
    const sameColTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-todo' : ''),
    }
    await act(async () => {
      todoColumn!.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: sameColTransfer }),
      )
    })
    expect(moveCalls).toHaveLength(0)

    // Dropping a card the runner is executing does nothing
    const runningTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-running' : ''),
    }
    await act(async () => {
      todoColumn!.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: runningTransfer }),
      )
    })
    expect(moveCalls).toHaveLength(0)
  })

  it('operator drops a todo card onto the done column and the board dispatches the move', async () => {
    // Given a board holding a todo card
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    const moveCalls: Array<{ id: string; status: string }> = []
    const controller = fakeController(
      {
        tasks: [task({ id: 't-todo', status: 'todo', title: 'Task Todo' })],
      },
      {
        moveTask: (id, status) => { moveCalls.push({ id, status }) },
      },
    )
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const doneColumn = container.querySelector('section[data-status="done"]')
    expect(doneColumn).not.toBeNull()

    // When the operator drops the card on the Done column
    const dataTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-todo' : ''),
    }
    await act(async () => {
      doneColumn!.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }),
      )
    })

    // Then the board asks the controller for the done column
    expect(moveCalls).toEqual([{ id: 't-todo', status: 'done' }])
  })

  it('operator drops a todo card onto the running column and the board dispatches the move', async () => {
    // Given a board holding a todo card
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    const moveCalls: Array<{ id: string; status: string }> = []
    const controller = fakeController(
      { tasks: [task({ id: 't-todo', status: 'todo', title: 'Task Todo' })] },
      { moveTask: (id, status) => { moveCalls.push({ id, status }) } },
    )
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const runningColumn = container.querySelector('section[data-status="running"]')

    // When the operator parks the card in the running column by hand
    const dataTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-todo' : ''),
    }
    await act(async () => {
      runningColumn!.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }),
      )
    })

    // Then the board dispatches the manual move without opening a run
    expect(moveCalls).toEqual([{ id: 't-todo', status: 'running' }])
  })
})

describe('TasksFlow panel page lifecycle & interaction (#506, #1233)', () => {
  it('tags the panel page container with the L2 semantic anchor and plugin id', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    // The layout mounts this component as the keyed 'main' page; it carries the
    // container-query context the board's responsive rules read, so the board
    // lays out against the center column instead of the viewport.
    await act(async () => { root.render(<TasksFlowPanel controller={fakeController()} />) })

    const view = container.querySelector('[data-dsh-tasks-flow-view]')
    expect(view).not.toBeNull()
    expect(view!.getAttribute('data-dsh-plugin')).toBe('tasks-flow')
    expect(view!.querySelector('[data-dsh-tasks-flow-board]')).not.toBeNull()
  })

  it('clicking the back button calls controller.closeBoard() (#1233)', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    let closed = 0
    const controller = fakeController({}, {
      closeBoard: () => { closed += 1 },
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    const backButton = container.querySelector('button[data-dsh-center-view-back]') as HTMLButtonElement
    expect(backButton).not.toBeNull()
    await act(async () => { backButton.click() })
    expect(closed).toBe(1)
  })
})

describe('TasksFlow settled-column density and recency groups', () => {
  const settledRun = (endedAt: number) => ({ id: 'e-' + String(endedAt), sessionId: 's', startedAt: endedAt - 1, endedAt, result: 'succeeded' as const, error: undefined })

  it('operator sees a long done column compact, grouped, with the oldest group folded until expanded', async () => {
    // Given 31 done cards: one settled now and thirty settled a month ago, and no saved density
    globalThis.localStorage?.removeItem('dsh.tasksFlow.compactColumns.v1')
    const now = Date.now()
    const old = now - 30 * 24 * 60 * 60 * 1000
    const tasks = [
      task({ id: 'fresh', title: 'Fresh card', status: 'done', executions: [settledRun(now)] }),
      ...Array.from({ length: 30 }, (_, index) => task({ id: 'old-' + String(index), title: 'Old card ' + String(index), status: 'done', executions: [settledRun(old - index)] })),
    ]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => { root.render(<TasksFlow controller={fakeController({ tasks })} />) })
    const done = container.querySelector('section[data-status="done"]')!
    const cards = () => [...done.querySelectorAll('article[data-dsh-part="card"]')]

    // When the board renders
    // Then the done column starts compact, shows the recent group and folds the earlier one
    expect(cards().map(card => card.getAttribute('data-compact'))).toEqual(['true'])
    expect([...done.querySelectorAll('[data-dsh-part="card-group"][data-group]')].map(group => group.getAttribute('data-group'))).toEqual(['today', 'earlier'])
    const toggle = done.querySelector<HTMLButtonElement>('[data-group="earlier"] [data-dsh-part="card-group-toggle"]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // When the operator expands the folded group and switches the column to full cards
    await act(async () => { toggle.click() })
    await act(async () => { done.querySelector<HTMLButtonElement>('[data-dsh-part="density-toggle"]')!.click() })

    // Then every card renders full-size and the choice is stored
    expect(cards()).toHaveLength(31)
    expect(cards().every(card => card.getAttribute('data-compact') === null)).toBe(true)
    expect(globalThis.localStorage?.getItem('dsh.tasksFlow.compactColumns.v1')).toBe('[]')
  })
})

describe('TasksFlow card rows, density switches and column rails', () => {
  const openRun = { id: 'e-open', sessionId: 'session-1', startedAt: 0, endedAt: undefined, result: undefined, error: undefined }
  const settledRun = (result: 'succeeded' | 'failed') => ({
    id: 'e-' + result, sessionId: 'session-1', startedAt: 0, endedAt: 1, result, error: undefined,
  })

  it('operator sees the same card rows in every column, whether a card idles, runs or has settled', async () => {
    // Given every column at full density and a board whose cards are idle,
    // running, succeeded and failed
    globalThis.localStorage?.setItem('dsh.tasksFlow.compactColumns.v1', '[]')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [
        task({ id: 't-todo', status: 'todo', title: 'Todo card' }),
        task({ id: 't-running', status: 'running', title: 'Running card', executions: [openRun] }),
        task({ id: 't-done', status: 'done', title: 'Done card', executions: [settledRun('succeeded')] }),
        task({ id: 't-failed', status: 'running', title: 'Failed run card', executions: [settledRun('failed')] }),
      ],
    })
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // When the board paints the four columns
    // Then every card shows the same rows: the status rail is reserved in all
    // of them, so a column never reflows when a card changes state
    const shapes = [...container.querySelectorAll('article[data-dsh-part="card"]')].map(
      card => [...card.children].map(node => node.tagName).join(','),
    )
    expect(shapes).toHaveLength(4)
    expect(new Set(shapes)).toEqual(new Set(['BUTTON,SPAN,SPAN,SPAN']))
  })

  it('operator finds one density switch in every board column header, and none in the archive header', async () => {
    // Given the board view
    const board = document.createElement('div')
    document.body.appendChild(board)
    const boardRoot = createRoot(board)
    roots.push(boardRoot)
    await act(async () => { boardRoot.render(<TasksFlow controller={fakeController()} />) })

    // When each column header paints
    // Then every board column offers exactly one density switch
    const boardColumns = [...board.querySelectorAll('section[data-status]')]
    expect(boardColumns.length).toBeGreaterThan(0)
    for (const column of boardColumns) {
      const header = column.querySelector('header')!
      // The header is the column's own: the count it paints is the number of
      // cards the column just rendered, so the switch sits on that column
      expect(header.querySelector('h3 + span')?.textContent).toBe(String(column.querySelectorAll('article[data-dsh-part="card"]').length))
      expect(header.querySelectorAll('button[data-dsh-part="density-toggle"]')).toHaveLength(1)
    }

    // And the archive column keeps its header without a density switch, so the
    // header height is the only thing the two views have to agree on
    const archive = document.createElement('div')
    document.body.appendChild(archive)
    const archiveRoot = createRoot(archive)
    roots.push(archiveRoot)
    await act(async () => {
      archiveRoot.render(<TasksFlow controller={fakeController({
        archiveView: true,
        tasks: [task({ archivedAt: Date.now(), status: 'done' })],
      })} />)
    })
    const archiveColumn = archive.querySelector('section[data-status="archived"]')!
    // The archive keeps the column header shape and counts its one card, while
    // the density switch stays out of it
    expect(archiveColumn.querySelector('header h3 + span')?.textContent).toBe('1')
    expect(archiveColumn.querySelectorAll('button[data-dsh-part="density-toggle"]')).toHaveLength(0)
  })
})

describe('TasksFlow tile mark of the settled questions', () => {
  const settledRun = { id: 'e-settled', sessionId: 's', startedAt: 1, endedAt: 2, result: 'succeeded' as const, error: undefined }

  /** One question of a card, closed unless the case says otherwise. */
  function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
    return {
      id: 'q1',
      text: 'Does the flag need a default?',
      raisedAt: 1,
      status: 'resolved',
      number: 1,
      kind: 'decision',
      entries: [],
      ...overrides,
    }
  }

  /** One thing said about a question, written by the operator unless said otherwise. */
  function entry(overrides: Partial<QuestionEntry> = {}): QuestionEntry {
    return { id: 'e1', at: 2, kind: 'comment', author: 'operator', text: 'Keep the operator default.', ...overrides }
  }

  /** The tile of the card carrying the given title. */
  function tileOf(container: HTMLElement, title: string): HTMLElement {
    const tile = [...container.querySelectorAll<HTMLElement>('article[data-dsh-part="card"]')]
      .find(card => card.textContent?.includes(title) === true)
    if (tile === undefined) throw new Error(`the board paints no card titled ${title}`)
    return tile
  }

  it('operator scanning the board sees no mark on a card whose questions settled without their word', async () => {
    // Given a done card whose trivia question was closed silently and whose
    // other question was escalated into a session with an instruction alone
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [task({
        id: 't-quiet',
        title: 'Quiet card',
        status: 'done',
        executions: [settledRun],
        openQuestions: [
          question({ id: 'q1', kind: 'info', entries: [] }),
          question({
            id: 'q2',
            number: 2,
            status: 'escalated',
            escalatedCardId: 't-child',
            entries: [
              entry({ id: 'e1', kind: 'instruction', text: 'Rename the flag and update the docs.' }),
              entry({ id: 'e2', kind: 'escalation', author: 'board', cardId: 't-child', text: 'Rename the flag' }),
            ],
          }),
        ],
      })],
    })

    // When the board paints the tile
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // Then the card says nothing about waiting questions
    const tile = tileOf(container, 'Quiet card')
    expect(tile.querySelector('[data-open-questions]')).toBeNull()
    // And it wears no mark either: no person took a position on those questions
    expect(tile.querySelector('[data-settled-questions]')).toBeNull()
  })

  it('operator scanning the board sees the mark name the settled questions they spoke on', async () => {
    // Given a done card with three settled questions: one carrying a comment of
    // the operator, one a saved decision, and one closed as trivia
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    const controller = fakeController({
      tasks: [task({
        id: 't-spoken',
        title: 'Spoken card',
        status: 'done',
        executions: [settledRun],
        openQuestions: [
          question({ id: 'q1', entries: [entry({ id: 'e1', kind: 'comment' })] }),
          question({ id: 'q2', number: 2, entries: [entry({ id: 'e2', kind: 'decision' })] }),
          question({ id: 'q3', number: 3, kind: 'info', entries: [] }),
        ],
      })],
    })

    // When the board paints the tile
    await act(async () => { root.render(<TasksFlow controller={controller} />) })

    // Then the mark counts the two questions the operator answered, not the
    // third one the card closed on its own
    const stamp = tileOf(container, 'Spoken card').querySelector<HTMLElement>('[data-settled-questions]')
    expect(stamp?.getAttribute('data-settled-questions')).toBe('2')
    expect(stamp?.textContent).toContain('2')
    // And its hint names what the number means
    expect(stamp?.getAttribute('title')).toBe(t('card.questions.settled.hint'))
  })
})
