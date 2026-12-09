// @vitest-environment jsdom
/**
 * The bug button of a settled card: the button that stands where the
 * settlement stamp stood, the dialog it opens, and the card of the Bug kind
 * that comes out of the operator's answer.
 *
 * The button belongs to the two settled columns (done and failed) and to the
 * settled groups of a feature's own task list. A card in any other column
 * keeps its stamp: its run is not over, so there is nothing settled to report
 * a defect about.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { bugTitleFrom } from '../src/client/board/CreateBugControl.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The board's copy follows the document language; the English table keeps
  // this spec's assertions readable.
  document.documentElement.lang = 'en'
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  document.documentElement.removeAttribute('lang')
})

/** One card with the fields the board reads. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Card A', description: 'body', prompt: 'do it', type: 'task' }, 0, 'card-1'),
    ...overrides,
  }
}

/** A settled run: the card carries the moment its work ended. */
function settledRun(id: string, endedAt: number): TaskRecord['executions'][number] {
  return { id, sessionId: `session-${id}`, startedAt: endedAt - 1000, endedAt, result: 'succeeded', error: undefined }
}

/** A controller whose snapshot is the board state the test needs. */
function fakeController(tasks: TaskRecord[], extra: Partial<BoardController> = {}): BoardController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
  }
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    isHostBacked: () => false,
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: () => {},
    reorderTask: () => {},
    createTaskConfirmed: vi.fn(async () => undefined),
    setRelated: vi.fn(async () => true),
    ...extra,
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

/** The card of one column, or undefined when the column holds none. */
function cardOf(container: ParentNode, status: string): Element | undefined {
  return container.querySelector(`section[data-status="${status}"] [data-dsh-part="card"]`) ?? undefined
}

/** The bug button of a card, if it wears one. */
function bugButtonOf(container: ParentNode): HTMLButtonElement | null {
  return container.querySelector('[data-bug-create="trigger"]')
}

/** Click one element the way the browser reports it. */
function click(node: Element): void {
  act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}

/**
 * Unfold a column's source group.
 *
 * The done column folds its cards by default, so a test that wants to read a
 * card of that column unfolds it first — exactly what the operator does.
 */
function unfold(container: ParentNode, status: string): void {
  const column = container.querySelector(`section[data-status="${status}"]`)
  const toggle = column?.querySelector('[data-dsh-part="card-group-toggle"]')
  // The toggle reads "Show N" while the group is folded and "Collapse" while it
  // is open, so an open group is left alone: the fold is a choice the browser
  // remembers, and a test must not undo it.
  if (toggle === null || toggle === undefined) return
  if (toggle.getAttribute('aria-expanded') === 'true') return
  click(toggle)
}

/**
 * Open one status group of a feature's own task list.
 *
 * Every list of that list but the To Do queue starts folded, so a test that
 * wants to read a card of a settled group opens it first — exactly what the
 * operator does.
 */
function openGroup(container: ParentNode, status: string): void {
  const toggle = container.querySelector(`[data-subtask-group="${status}"] button[aria-expanded]`)
  if (toggle === null) throw new Error('no disclosure for group ' + status)
  click(toggle)
}

/** Type into a controlled field. */
function typeInto(node: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(node, value)
  act(() => { node.dispatchEvent(new Event('input', { bubbles: true })) })
}

/** The dialog's own textarea, wherever the dialog is mounted. */
function bugField(): HTMLTextAreaElement {
  const field = document.body.querySelector('[data-bug-create="field"]')
  if (field === null) throw new Error('the bug dialog is not open')
  return field as HTMLTextAreaElement
}

/** The dialog's submit button. */
function bugSubmit(): HTMLButtonElement {
  const dialog = document.body.querySelector('[role="dialog"]')
  const submit = dialog?.querySelector('button[type="submit"]')
  if (submit === undefined) throw new Error('the bug dialog has no submit button')
  return submit as HTMLButtonElement
}

describe('the title of a bug card', () => {
  it('operator sees the first line of their own words as the card title', () => {
    // Given a defect described in two lines
    // When the title is derived from it
    const title = bugTitleFrom('the stamp does not move\n\nand the row jumps', 'fallback')

    // Then the first line is the title
    expect(title).toBe('the stamp does not move')
  })

  it('operator sees a long line cut and an empty description fall back', () => {
    // Given a defect whose first line is longer than a title may be
    const long = 'x'.repeat(200)
    // When the title is derived from it
    const title = bugTitleFrom(long, 'fallback')
    // Then the title is cut with an ellipsis
    expect(title.length).toBe(120)
    expect(title.endsWith('…')).toBe(true)
    // And a description that names nothing falls back to the caller's wording
    expect(bugTitleFrom('   \n  ', 'fallback')).toBe('fallback')
  })
})

describe('the bug button on the board', () => {
  it('operator sees the bug button instead of the settlement stamp on a done card', async () => {
    // Given a card whose run is over
    const container = await mountBoard(fakeController([
      card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] }),
    ]))

    // When the board is on screen and the settled column is unfolded
    unfold(container, 'done')
    // Then the card wears the bug button and no settlement stamp
    const done = cardOf(container, 'done')
    expect(bugButtonOf(done ?? container)?.textContent).toBe(t('bug.create.button'))
    expect(done?.querySelector('[data-dsh-part="card-time"]')?.textContent ?? '').not.toContain('Settled')
  })

  it('operator sees no bug button on a card whose run failed, because that card is still in progress', async () => {
    // Given a card whose run failed: it stays in the running column
    const container = await mountBoard(fakeController([
      card({ id: 'failed-1', status: 'running', executions: [settledRun('e1', 1_000)] }),
    ]))

    // When the board is on screen
    // Then the card wears no bug button: its work is not over
    expect(bugButtonOf(cardOf(container, 'running') ?? container)).toBeNull()
  })

  it('operator sees ReFix on a card that is a defect already, and + Bug on a task', async () => {
    // Given a settled card of the Bug kind and a settled task
    const container = await mountBoard(fakeController([
      card({ id: 'bug-1', type: 'bug', status: 'done', executions: [settledRun('e1', 1_000)] }),
      card({ id: 'done-1', status: 'done', executions: [settledRun('e2', 2_000)] }),
    ]))

    // When the board is on screen and the settled column is unfolded
    unfold(container, 'done')

    // Then the card that is a defect offers the next attempt
    const buttons = [...container.querySelectorAll('[data-bug-create="trigger"]')]
    expect(buttons.map(button => button.textContent)).toContain(t('bug.create.refix'))
    // And the task offers to report a defect
    expect(buttons.map(button => button.textContent)).toContain(t('bug.create.button'))
    expect(t('bug.create.refix')).not.toBe(t('bug.create.button'))
  })

  it('operator sees no bug button on a card whose run is not over', async () => {
    // Given a card that waits in the todo column
    const container = await mountBoard(fakeController([
      card({ id: 'todo-1', status: 'todo' }),
    ]))

    // When the board is on screen
    // Then the card keeps its stamp and wears no bug button
    const todo = cardOf(container, 'todo')
    expect(bugButtonOf(todo ?? container)).toBe(null)
    expect(todo?.querySelector('[data-dsh-part="card-time"]')?.textContent ?? '').not.toBe('')
  })
})

describe('the bug dialog', () => {
  it('operator sees a field for the defect when the button is pressed', async () => {
    // Given a settled card on the board
    const container = await mountBoard(fakeController([
      card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] }),
    ]))

    // When the bug button is pressed
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)

    // Then the dialog is open with a field for the defect
    expect(document.body.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(t('bug.create.title'))
    expect(bugField().tagName).toBe('TEXTAREA')
  })

  it('operator creates a bug card with their own description, linked to the source', async () => {
    // Given a settled card and a controller that records the create
    const created = card({ id: 'bug-1', type: 'bug', title: 'the stamp does not move' })
    const createTaskConfirmed = vi.fn<BoardController['createTaskConfirmed']>(async () => created)
    const setRelated = vi.fn(async () => true)
    const container = await mountBoard(fakeController(
      [card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] })],
      { createTaskConfirmed, setRelated },
    ))

    // When the operator describes the defect and confirms
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)
    typeInto(bugField(), 'the stamp does not move')
    await act(async () => { bugSubmit().click() })

    // Then a card of the Bug kind is created with that description
    expect(createTaskConfirmed).toHaveBeenCalledTimes(1)
    const input = createTaskConfirmed.mock.calls[0]?.[0] as { type?: string; description?: string; title?: string }
    expect(input.type).toBe('bug')
    expect(input.description).toBe('the stamp does not move')
    expect(input.title).toBe('the stamp does not move')
    // And the new card is linked to the card it was reported from, both ways
    expect(setRelated).toHaveBeenCalledWith('bug-1', 'done-1', true)
    expect(setRelated).toHaveBeenCalledWith('done-1', 'bug-1', true)
  })

  it('operator sees no card created from an empty description', async () => {
    // Given a settled card and a controller that records the create
    const createTaskConfirmed = vi.fn(async () => undefined)
    const container = await mountBoard(fakeController(
      [card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] })],
      { createTaskConfirmed },
    ))

    // When the operator confirms without describing the defect
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)
    await act(async () => { bugSubmit().click() })

    // Then no card is created and the dialog says why
    expect(createTaskConfirmed).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="dialog"]')?.textContent ?? '').toContain('Describe the defect first')
  })
})

describe('the bug button in the task list of a feature', () => {
  it('operator sees the bug button on a finished task of the list, and no settlement stamp beside it', () => {
    // Given a feature with one finished task
    const feature = card({ id: 'feature-1', type: 'feature' })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const controller = fakeController([feature, done])
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    act(() => { root.render(<TaskDetail controller={controller} task={feature} />) })

    // When the feature's own list is on screen
    openGroup(container, 'done')
    // Then the finished task wears the bug button
    expect(bugButtonOf(container)?.textContent).toBe(t('bug.create.button'))
    // And the settlement stamp is gone: the button stands in its place, and
    // the stamp's reading moved into the button's own hint
    expect(container.textContent ?? '').not.toContain(t('card.time.settled', { time: '' }))
    expect(bugButtonOf(container)?.getAttribute('title') ?? '').toContain(t('card.time.settled', { time: '' }))
  })
})

