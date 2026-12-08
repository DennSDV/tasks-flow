// @vitest-environment jsdom
/**
 * The Test and Review columns: two workflow stages between the running column
 * and the settled ones.
 *
 * The board keeps its existing workflow intact — a settled run still lands in
 * Done (or Failed), the running column still belongs to the runner alone, and
 * every gate that reads a column reads the same closed union it read before.
 * What the two new columns add is a place for work that was implemented and
 * now waits to be tested or reviewed, and the ordinary hand-move that puts a
 * card there.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { en, zh } from '../src/client/locales.ts'
import { STATUS_KEY } from '../src/client/board/status-key.ts'
import { readHiddenColumns, visibleColumns } from '../src/client/board/column-visibility.ts'
import {
  ALL_STATUSES, ARCHIVABLE_STATUSES, COLUMNS, MANUAL_STATUSES,
  canMoveManually, canMoveTask, isTaskStatus, type TaskRecord,
} from '../src/core/tasks.ts'
import { parseLedger } from '../src/core/store.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const tempRoots: string[] = []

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
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A scratch ledger directory for the Host-side assertions. */
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-columns-'))
  tempRoots.push(dir)
  return dir
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Task A',
    description: '',
    prompt: 'do it',
    status: 'todo',
    createdAt: 0,
    updatedAt: 1,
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

describe('the workflow columns', () => {
  it('operator sees the two new stages between the running column and the settled ones', () => {
    // Given the board's column list
    // When the board's column list is read
    // Then Test and Review sit between Running and Done, and nothing else moved
    expect(COLUMNS.map(column => column.status)).toEqual([
      'backlog', 'todo', 'running', 'test', 'review', 'done', 'failed',
    ])
  })

  it('operator finds the closed status union in step with the columns', () => {
    // Given the closed status lists the board keeps
    // When the board asks whether the two new columns are part of the workflow
    // Then the guard list, the manual-move list and the archive list all know
    // the two new columns
    expect(ALL_STATUSES).toContain('test')
    expect(ALL_STATUSES).toContain('review')
    expect(MANUAL_STATUSES).toContain('test')
    expect(MANUAL_STATUSES).toContain('review')
    expect(ARCHIVABLE_STATUSES).toContain('test')
    expect(ARCHIVABLE_STATUSES).toContain('review')
    expect(isTaskStatus('test')).toBe(true)
    expect(isTaskStatus('review')).toBe(true)
  })

  it('operator moves a card into either new column by hand', () => {
    // Given a card in the to-do column
    const card = task()
    // When the operator picks Test or Review as the target column
    // Then both are legal manual moves
    expect(canMoveManually('todo', 'test')).toBe(true)
    expect(canMoveManually('todo', 'review')).toBe(true)
    expect(canMoveManually('test', 'review')).toBe(true)
    expect(canMoveManually('test', 'test')).toBe(false)
    expect(canMoveTask(card, 'test')).toBe(true)
    expect(canMoveTask(card, 'review')).toBe(true)
  })
})

describe('the Host ledger', () => {
  it('operator moves a card into the Test column without inventing an execution', () => {
    // Given a card that has never been run
    const ledger = new HostTaskLedger(tempRoot(), () => 1)
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { title: 'A', description: '', prompt: '' } })

    // When the operator moves it to Test
    ledger.applyRequest('test', { kind: 'move', taskId: 'task-a', status: 'test' })

    // Then the column follows and the run history stays empty
    const stored = ledger.state().tasks[0]
    expect(stored.status).toBe('test')
    expect(stored.executions).toHaveLength(0)
  })

  it('operator keeps a card that waits for a review out of the settled columns', () => {
    // Given a card the operator moved to Review
    const ledger = new HostTaskLedger(tempRoot(), () => 1)
    ledger.applyRequest('create', { kind: 'create', id: 'task-a', input: { title: 'A', description: '', prompt: '' } })
    ledger.applyRequest('review', { kind: 'move', taskId: 'task-a', status: 'review' })

    // When the ledger is read back
    // Then the card is in the Review column, not in Done
    expect(ledger.state().tasks[0].status).toBe('review')
  })
})

describe('the wire gate', () => {
  it('operator moves a card into either new column and is refused an unknown one', () => {
    // Given a move action naming a new column
    const accepted = parseActionEnvelope({
      requestId: 'to-test',
      action: { kind: 'move', taskId: 'task-a', status: 'test' },
    })
    const review = parseActionEnvelope({
      requestId: 'to-review',
      action: { kind: 'move', taskId: 'task-a', status: 'review' },
    })
    const refused = parseActionEnvelope({
      requestId: 'to-nowhere',
      action: { kind: 'move', taskId: 'task-a', status: 'qa' },
    })

    // When the three move actions pass the wire gate
    // Then the two real columns pass and the unknown one does not
    expect(accepted?.action).toEqual({ kind: 'move', taskId: 'task-a', status: 'test' })
    expect(review?.action).toEqual({ kind: 'move', taskId: 'task-a', status: 'review' })
    expect(refused).toBeUndefined()
  })
})

describe('the persisted ledger', () => {
  it('operator keeps a card that was stored in either new column', () => {
    // Given a card persisted in the Test column
    const raw = JSON.stringify([task({ status: 'test' })])

    // When the document is read back
    const parsed = parseLedger(raw)

    // Then the column survives the load
    expect(parsed).toHaveLength(1)
    expect(parsed[0].status).toBe('test')
  })
})

describe('the board window', () => {
  it('operator sees the two new columns with their own titles and counts', async () => {
    // Given a board with one card waiting for a test and one waiting for a review
    const container = await mountBoard(fakeController({
      tasks: [
        task({ id: 't-test', status: 'test', title: 'Test card' }),
        task({ id: 't-review', status: 'review', title: 'Review card' }),
      ],
    }))

    // When the board is on screen
    // Then the seven columns are painted in the workflow order
    expect(paintedColumns(container)).toEqual(['backlog', 'todo', 'running', 'test', 'review', 'done', 'failed'])

    // And each new column carries its own title and its own card count
    const testColumn = container.querySelector('section[data-status="test"]')!
    expect(testColumn.querySelector('h3')?.textContent).toBe('Test')
    expect(testColumn.querySelectorAll('article[data-dsh-part="card"]')).toHaveLength(1)
    const review = container.querySelector('section[data-status="review"]')!
    expect(review.querySelector('h3')?.textContent).toBe('Review')
    expect(review.querySelectorAll('article[data-dsh-part="card"]')).toHaveLength(1)
  })

  it('operator drops a card on either new column like any other column', async () => {
    // Given a board that records every move the board asks for
    const moveCalls: Array<{ id: string; status: string }> = []
    const container = await mountBoard(fakeController(
      { tasks: [task({ id: 't-todo', status: 'todo', title: 'Todo card' })] },
      { moveTask: (id, status) => { moveCalls.push({ id, status }) } },
    ))

    // When the operator drops the card on the Test column
    const testColumn = container.querySelector('section[data-status="test"]')!
    const dataTransfer = {
      getData: (type: string) => (type === 'text/plain' ? 't-todo' : ''),
    }
    await act(async () => {
      testColumn.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }),
      )
    })

    // Then the board asks the controller for the Test column
    expect(moveCalls).toEqual([{ id: 't-todo', status: 'test' }])
  })

  it('operator sees the two new columns in the column picker with their counts', async () => {
    // Given a board with one card in the Review column
    const container = await mountBoard(fakeController({
      tasks: [task({ id: 't-review', status: 'review', title: 'Review card' })],
    }))

    // When the operator opens the picker
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-dsh-part="column-picker"]')!.click()
    })
    const picker = container.querySelector('[data-dsh-part="column-picker-dialog"]')!
    const rows = [...picker.querySelectorAll('li')].map(row => row.textContent)

    // Then both new columns are listed and the Review column counts its card
    expect(rows).toContain('Test0 cards')
    expect(rows).toContain('Review1 cards')
  })

  it('operator hides the two new columns like any other column', () => {
    // Given the columns the operator hid
    // When the operator hid one of the new columns
    // Then it leaves the board without losing the other columns
    const hidden = readHiddenColumns(undefined)
    expect(visibleColumns([...hidden, 'test']).map(column => column.status)).not.toContain('test')
  })
})

describe('the copy', () => {
  it('operator sees both new columns named in every language the board ships', () => {
    // Given the locale tables the board ships
    // When the column titles and move labels are read
    // Then the column titles and the move labels exist in zh and en
    expect(zh['board.status.test']).toBe('测试中')
    expect(zh['board.status.review']).toBe('评审中')
    expect(zh['status.move.test']).toBe('移到测试中')
    expect(zh['status.move.review']).toBe('移到评审中')
    expect(en['board.status.test']).toBe('Test')
    expect(en['board.status.review']).toBe('Review')
    expect(en['status.move.test']).toBe('Move to Test')
    expect(en['status.move.review']).toBe('Move to Review')
  })

  it('operator sees both new columns mapped to their title key', () => {
    // Given the status-to-title map the board renders with
    // When the two new columns are looked up
    // Then each carries its own title key
    expect(STATUS_KEY.test).toBe('board.status.test')
    expect(STATUS_KEY.review).toBe('board.status.review')
  })
})
