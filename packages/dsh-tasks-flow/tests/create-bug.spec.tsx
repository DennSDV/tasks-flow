// @vitest-environment jsdom
/**
 * The bug button of a finished card: the button that stands where the
 * settlement stamp stood in the task list of the owning card, the dialog it
 * opens, and the card of the Bug kind that comes out of the operator's answer.
 *
 * The board's own card wears no such button: a card of the done column is
 * history, and its row carries the settlement stamp and nothing else. The
 * button lives in the task list of the card that owns the finished task, where
 * the operator reads what the task was about.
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

/** The deployment's one project; the owning feature of these lists names it. */
const PROJECT = { workspaceId: 'w1', title: 'Alpha' }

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
    executionOptions: { workspaces: [PROJECT], presets: [] },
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

/**
 * Mount the task list of the card that owns the finished task.
 *
 * The list is the home of the bug button: the board's own card of the done
 * column carries no button, so the list is where the operator reads a finished
 * task and finds the action on it.
 */
function mountTaskList(controller: BoardController, owner: TaskRecord): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TaskDetail controller={controller} task={owner} />) })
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
 * Open one status group of a card's own task list.
 *
 * Every list of that list but the To Do queue starts folded, so a test that
 * wants to read a card of a settled group opens it first — exactly what the
 * operator does.
 */
function openGroup(container: ParentNode, status: string): void {
  const toggle = container.querySelector(`[data-subtask-group="${status}"] button[aria-expanded]`)
  if (toggle === null) throw new Error('no disclosure for group ' + status)
  // The fold is a choice the browser remembers, so an open group is left
  // alone: a test must not undo the choice of an earlier one.
  if (toggle.getAttribute('aria-expanded') === 'true') return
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

/** The bug dialog itself, wherever it is mounted. */
function bugDialog(): HTMLElement {
  const dialog = bugField().closest('[role="dialog"]')
  if (dialog === null) throw new Error('the bug dialog is not open')
  return dialog as HTMLElement
}

/** The dialog's submit button. */
function bugSubmit(): HTMLButtonElement {
  const submit = bugDialog().querySelector('button[type="submit"]')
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

describe('the board card of the done column', () => {
  it('operator sees no bug button on a settled card, and the settlement stamp instead', async () => {
    // Given a card whose run is over
    const container = await mountBoard(fakeController([
      card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] }),
    ]))

    // When the board is on screen and the settled column is unfolded
    unfold(container, 'done')
    // Then the card wears no bug button, and the settlement stamp stands in
    // its own place again
    const done = cardOf(container, 'done')
    expect(bugButtonOf(done ?? container)).toBeNull()
    // And the settlement stamp stands in its own place again: the card of the
    // settled column wears exactly one stamp
    expect([...(done?.querySelectorAll('[data-dsh-part="card-time"]') ?? [])].length).toBe(1)
  })

  it('operator sees no bug button anywhere on the board', async () => {
    // Given cards in the done column and in a working one
    const container = await mountBoard(fakeController([
      card({ id: 'done-1', status: 'done', executions: [settledRun('e1', 1_000)] }),
      card({ id: 'todo-1', status: 'todo' }),
    ]))

    // When the board is on screen and the settled column is unfolded
    unfold(container, 'done')
    // Then no card of the board offers one
    expect(container.querySelectorAll('[data-bug-create="trigger"]')).toHaveLength(0)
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
})

describe('the bug button in the task list of a card', () => {
  it('operator sees the bug button on a finished task of the list, and no settlement stamp beside it', () => {
    // Given a feature with one finished task
    const feature = card({ id: 'feature-1', type: 'feature' })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const controller = fakeController([feature, done])
    const container = mountTaskList(controller, feature)

    // When the feature's own list is on screen
    openGroup(container, 'done')
    // Then the finished task wears the bug button
    expect(bugButtonOf(container)?.textContent).toBe(t('bug.create.button'))
    // And the settlement stamp is gone: the button stands in its place, and
    // the stamp's reading moved into the button's own hint
    expect(container.textContent ?? '').not.toContain(t('card.time.settled', { time: '' }))
    expect(bugButtonOf(container)?.getAttribute('title') ?? '').toContain(t('card.time.settled', { time: '' }))
  })

  it('operator sees + Bug on a finished task of the list', () => {
    // Given a feature whose list holds a finished task
    const feature = card({ id: 'feature-1', type: 'feature' })
    const task = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e2', 2_000)] })
    const container = mountTaskList(fakeController([feature, task]), feature)

    // When the feature's own list is on screen
    openGroup(container, 'done')

    // Then the finished task offers to report a defect
    const buttons = [...container.querySelectorAll('[data-bug-create="trigger"]')]
    expect(buttons.map(button => button.textContent)).toContain(t('bug.create.button'))
  })
})

describe('the bug dialog', () => {
  it('operator sees a field for the defect when the button is pressed', () => {
    // Given a feature with one finished task
    const feature = card({ id: 'feature-1', type: 'feature' })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const container = mountTaskList(fakeController([feature, done]), feature)

    // When the bug button is pressed
    openGroup(container, 'done')
    click(bugButtonOf(container)!)

    // Then the dialog is open with a field for the defect
    expect(bugDialog().getAttribute('aria-label')).toBe(t('bug.create.title'))
    expect(bugField().tagName).toBe('TEXTAREA')
  })

  it('operator creates a bug card with their own description, linked to the source', async () => {
    // Given a finished task and a controller that records the create
    const created = card({ id: 'bug-1', type: 'bug', title: 'the stamp does not move' })
    const createTaskConfirmed = vi.fn<BoardController['createTaskConfirmed']>(async () => created)
    const setRelated = vi.fn(async () => true)
    // The owning feature names the project: the defect of one of its tasks
    // belongs to that same project (core/card-project.ts).
    const feature = card({ id: 'feature-1', type: 'feature', workspaceId: PROJECT.workspaceId })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const container = mountTaskList(fakeController([feature, done], { createTaskConfirmed, setRelated }), feature)

    // When the operator describes the defect and confirms
    openGroup(container, 'done')
    click(bugButtonOf(container)!)
    typeInto(bugField(), 'the stamp does not move')
    await act(async () => { bugSubmit().click() })

    // Then a card of the Bug kind is created with that description
    expect(createTaskConfirmed).toHaveBeenCalledTimes(1)
    const input = createTaskConfirmed.mock.calls[0]?.[0] as { type?: string; description?: string; title?: string; workspaceId?: string }
    expect(input.type).toBe('bug')
    expect(input.description).toBe('the stamp does not move')
    expect(input.title).toBe('the stamp does not move')
    // And the create names the project of the source card's chain: a card is
    // only born when it says which project it works in.
    expect(input.workspaceId).toBe(PROJECT.workspaceId)
    // And the new card is linked to the card it was reported from, both ways
    expect(setRelated).toHaveBeenCalledWith('bug-1', 'task-1', true)
    expect(setRelated).toHaveBeenCalledWith('task-1', 'bug-1', true)
  })

  it('operator reporting a defect on a card whose chain names no project is refused locally', async () => {
    // Given a finished task whose chain names no project: the board refuses a
    // card born without one (core/card-project.ts), so the dialog says it there
    // instead of sending a create the Host turns down.
    const createTaskConfirmed = vi.fn<BoardController['createTaskConfirmed']>(async () => undefined)
    const feature = card({ id: 'feature-1', type: 'feature' })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const container = mountTaskList(fakeController([feature, done], { createTaskConfirmed }), feature)

    // When the operator describes the defect and confirms
    openGroup(container, 'done')
    click(bugButtonOf(container)!)
    typeInto(bugField(), 'the stamp does not move')
    await act(async () => { bugSubmit().click() })

    // Then no create is sent and the dialog states the reason
    expect(createTaskConfirmed).not.toHaveBeenCalled()
    expect(bugDialog().textContent ?? '').toContain(t('bug.create.noProject'))
  })

  it('operator sees no card created from an empty description', async () => {
    // Given a finished task and a controller that records the create
    const createTaskConfirmed = vi.fn<BoardController['createTaskConfirmed']>(async () => undefined)
    const feature = card({ id: 'feature-1', type: 'feature' })
    const done = card({ id: 'task-1', parentId: 'feature-1', status: 'done', executions: [settledRun('e1', 1_000)] })
    const container = mountTaskList(fakeController([feature, done], { createTaskConfirmed }), feature)

    // When the operator confirms without describing the defect
    openGroup(container, 'done')
    click(bugButtonOf(container)!)
    await act(async () => { bugSubmit().click() })

    // Then no card is created and the dialog says why
    expect(createTaskConfirmed).not.toHaveBeenCalled()
    expect(bugDialog().textContent ?? '').toContain('Describe the defect first')
  })
})
