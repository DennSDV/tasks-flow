// @vitest-environment jsdom
/**
 * The ReFix of a bug card: the button that stands where the settlement stamp
 * stood on a card that already IS a defect.
 *
 * A defect of a defect is the same defect, worked on again: the button writes
 * back into the card it stands on — its account of the defect and the run
 * prompt that carries that account — and sends the card back to To Do. No
 * second card is born out of one defect, and the fields the card carries
 * besides those two stay as they were.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { refixDescriptionFrom, refixPromptFrom } from '../src/client/board/CreateBugControl.tsx'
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
    toggleBoard: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: () => {},
    reorderTask: () => {},
    createTaskConfirmed: vi.fn(async () => undefined),
    setRelated: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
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
  if (toggle === null || toggle === undefined) return
  if (toggle.getAttribute('aria-expanded') === 'true') return
  click(toggle)
}

/** Type into a controlled field. */
function typeInto(node: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(node, value)
  act(() => { node.dispatchEvent(new Event('input', { bubbles: true })) })
}

/** The dialog's own description textarea. */
function bugField(): HTMLTextAreaElement {
  const field = document.body.querySelector('[data-bug-create="field"]')
  if (field === null) throw new Error('the bug dialog is not open')
  return field as HTMLTextAreaElement
}

/** The dialog's own textarea for what this attempt changes. */
function noteField(): HTMLTextAreaElement {
  const field = document.body.querySelector('[data-bug-create="note"]')
  if (field === null) throw new Error('the bug dialog has no change field')
  return field as HTMLTextAreaElement
}

/** The dialog's submit button. */
function bugSubmit(): HTMLButtonElement {
  const dialog = document.body.querySelector('[role="dialog"]')
  const submit = dialog?.querySelector('button[type="submit"]')
  if (submit === undefined) throw new Error('the bug dialog has no submit button')
  return submit as HTMLButtonElement
}

describe('the account of a defect after a ReFix', () => {
  it('operator keeps what the defect already said and gains what this attempt changes', () => {
    // Given a defect with an account of itself and a note about this attempt
    // When the account of the defect is composed
    const account = refixDescriptionFrom('the stamp does not move', 'the row jumps')

    // Then the old account is kept and the change is added to it
    expect(account).toBe('the stamp does not move\n\nthe row jumps')
  })

  it('operator leaves the account alone when there is nothing to change', () => {
    // Given a defect with an account of itself and no note
    // When the account of the defect is composed
    // Then the account stays as it was
    expect(refixDescriptionFrom('the stamp does not move', '   ')).toBe('the stamp does not move')
    // And a note the account already holds is not repeated
    expect(refixDescriptionFrom('the stamp does not move', 'the stamp does not move')).toBe('the stamp does not move')
  })

  it('operator sees the next run of the defect carry the account and the instruction', () => {
    // Given a defect with an account of itself and a note about this attempt
    // When the run prompt of the next attempt is composed
    const prompt = refixPromptFrom('the stamp does not move', 'the row jumps', 'Fix it')

    // Then the instruction comes first and the account follows
    expect(prompt).toBe('Fix it\n\nthe stamp does not move\n\nthe row jumps')
  })
})

describe('the ReFix of a bug card', () => {
  it('operator refreshes the defect itself instead of reporting a new one', async () => {
    // Given a settled defect card and a controller that records the writes
    const updateTask = vi.fn<BoardController['updateTask']>(async () => true)
    const moveTask = vi.fn()
    const createTaskConfirmed = vi.fn<BoardController['createTaskConfirmed']>(async () => undefined)
    const container = await mountBoard(fakeController(
      [card({
        id: 'bug-1',
        type: 'bug',
        status: 'done',
        description: 'the stamp does not move',
        prompt: '',
        executions: [settledRun('e1', 1_000)],
      })],
      { updateTask, moveTask, createTaskConfirmed },
    ))

    // When the operator presses ReFix, amends the account and confirms
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)
    // The account the card already carries is in the field already
    expect(bugField().value).toBe('the stamp does not move')
    typeInto(noteField(), 'the row jumps')
    await act(async () => { bugSubmit().click() })

    // Then the card itself is written to: its account and its run prompt
    expect(updateTask).toHaveBeenCalledTimes(1)
    const patch = updateTask.mock.calls[0]?.[1] as { description?: string; prompt?: string }
    expect(patch.description).toBe('the stamp does not move\n\nthe row jumps')
    expect(patch.prompt).toContain('the stamp does not move\n\nthe row jumps')
    // And the defect goes back to To Do, where the next attempt waits
    expect(moveTask).toHaveBeenCalledWith('bug-1', 'todo')
    // And no second card is born out of one defect
    expect(createTaskConfirmed).not.toHaveBeenCalled()
  })

  it('operator leaves the other fields of the defect as they were', async () => {
    // Given a settled defect card and a controller that records the writes
    const updateTask = vi.fn<BoardController['updateTask']>(async () => true)
    const container = await mountBoard(fakeController(
      [card({
        id: 'bug-1',
        type: 'bug',
        status: 'done',
        title: 'the stamp does not move',
        description: 'the stamp does not move',
        prompt: '',
        executions: [settledRun('e1', 1_000)],
      })],
      { updateTask },
    ))

    // When the operator confirms a ReFix without changing anything
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)
    await act(async () => { bugSubmit().click() })

    // Then the write touches the account and the prompt, and nothing else
    expect(updateTask).toHaveBeenCalledTimes(1)
    const [id, patch] = updateTask.mock.calls[0] ?? []
    expect(id).toBe('bug-1')
    expect(Object.keys(patch as object).sort()).toEqual(['description', 'prompt'])
  })

  it('operator sees no write from an empty account', async () => {
    // Given a settled defect card with no account and a controller that records the writes
    const updateTask = vi.fn<BoardController['updateTask']>(async () => true)
    const container = await mountBoard(fakeController(
      [card({ id: 'bug-1', type: 'bug', status: 'done', description: '', prompt: '', executions: [settledRun('e1', 1_000)] })],
      { updateTask },
    ))

    // When the operator confirms without saying anything
    unfold(container, 'done')
    click(bugButtonOf(cardOf(container, 'done') ?? container)!)
    await act(async () => { bugSubmit().click() })

    // Then nothing is written and the dialog says why
    expect(updateTask).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="dialog"]')?.textContent ?? '').toContain('Describe the defect or write what this attempt changes')
  })

  it('operator sees the label of the next attempt on a defect', async () => {
    // Given a settled defect card and a settled task
    const container = await mountBoard(fakeController([
      card({ id: 'bug-1', type: 'bug', status: 'done', executions: [settledRun('e1', 1_000)] }),
      card({ id: 'done-1', status: 'done', executions: [settledRun('e2', 2_000)] }),
    ]))

    // When the board is on screen and the settled column is unfolded
    unfold(container, 'done')

    // Then the defect offers the next attempt and the task offers to report one
    const buttons = [...container.querySelectorAll('[data-bug-create="trigger"]')]
    expect(buttons.map(button => button.textContent)).toContain(t('bug.create.refix'))
    expect(buttons.map(button => button.textContent)).toContain(t('bug.create.button'))
  })
})
