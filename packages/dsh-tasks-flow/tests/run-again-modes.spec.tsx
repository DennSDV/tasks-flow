// @vitest-environment jsdom
/**
 * The run selector of a card that has already run: the button opens the two
 * ways to run the card again - with the prompt it carries now, or with a new
 * prompt the operator writes.
 *
 * The new prompt replaces the prompt of the card (the card keeps the snapshot
 * of every run, so the record of what ran stays what it was) and the card is
 * then started exactly as the plain choice starts it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { t } from '../src/client/locales.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { TaskUpdatePatch } from '../src/core/use-cases/task-update.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** A card with the fields the detail view reads. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'body', prompt: 'do it', type: 'task' }, 0, 'task-1'),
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
    closeTask: vi.fn(),
    retryHostSync: async () => {},
    openTask: vi.fn(),
    moveTask: vi.fn(),
    updateTask: vi.fn(async () => true),
    rerunTask: vi.fn(async () => {}),
    ...extra,
  } as unknown as BoardController
}

/** Mount the detail view of one card. */
async function renderDetail(task: TaskRecord, controller: BoardController): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(<TaskDetail controller={controller} task={task} />) })
  return container
}

/** Click one element the way the browser reports it. */
function click(node: Element): void {
  act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}

/** The run-again trigger of the card footer. */
function footerTrigger(container: HTMLElement): HTMLButtonElement {
  const footer = container.querySelector('footer')
  if (footer === null) throw new Error('the card has no footer')
  const found = [...footer.querySelectorAll('button')].find(button => button.textContent?.trim() === t('detail.rerun'))
  if (found === undefined) throw new Error('the footer has no run-again trigger')
  return found as HTMLButtonElement
}

/**
 * The choices of the open run selector.
 *
 * The selector floats on the document body, so its choices are looked up
 * there and not in the panel that opened it.
 */
function menuItems(): string[] {
  return [...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent ?? '')
}

/** Type into a controlled field. */
function typeInto(node: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(node, value)
  act(() => { node.dispatchEvent(new Event('input', { bubbles: true })) })
}

/** The new-prompt window, wherever it is mounted. */
function promptDialog(): HTMLElement {
  const dialog = document.body.querySelector(`[role="dialog"][aria-label="${t('detail.newPrompt.title')}"]`)
  if (dialog === null) throw new Error('the new-prompt window is not open')
  return dialog as HTMLElement
}

describe('the run selector of a card that has already run', () => {
  it('operator pressing Run Again sees the two ways to run the card', async () => {
    // Given a card whose run is over
    const controller = fakeController([card({ executions: [settledRun('e1', 1_000)] })])
    const container = await renderDetail(card({ executions: [settledRun('e1', 1_000)] }), controller)

    // When the operator presses the run-again button
    click(footerTrigger(container))

    // Then the selector carries both choices
    expect(menuItems()).toEqual([t('detail.rerun'), t('detail.runWithNewPrompt')])
  })

  it('operator picking Run Again runs the card with the prompt it carries', async () => {
    // Given a card whose run is over
    const rerunTask = vi.fn(async () => {})
    const updateTask = vi.fn(async () => true)
    const controller = fakeController([card({ executions: [settledRun('e1', 1_000)] })], { rerunTask, updateTask })
    const container = await renderDetail(card({ executions: [settledRun('e1', 1_000)] }), controller)

    // When the operator opens the selector and picks the plain run
    click(footerTrigger(container))
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find(candidate => candidate.textContent === t('detail.rerun'))
    click(item!)

    // Then the card runs again and its prompt is not touched
    expect(rerunTask).toHaveBeenCalledWith('task-1')
    expect(updateTask).not.toHaveBeenCalled()
  })

  it('operator picking Run with new Prompt writes the prompt and runs the card', async () => {
    // Given a card whose run is over
    const rerunTask = vi.fn(async () => {})
    const updateTask = vi.fn(async (_id: string, _patch: TaskUpdatePatch) => true)
    const controller = fakeController([card({ executions: [settledRun('e1', 1_000)] })], { rerunTask, updateTask })
    const container = await renderDetail(card({ executions: [settledRun('e1', 1_000)] }), controller)

    // When the operator opens the selector and picks the new prompt
    click(footerTrigger(container))
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find(candidate => candidate.textContent === t('detail.runWithNewPrompt'))
    click(item!)

    // Then the window opens with the prompt of the card in its field
    const field = promptDialog().querySelector('textarea') as HTMLTextAreaElement
    expect(field.value).toBe('do it')

    // And the new prompt replaces the prompt of the card
    typeInto(field, 'do it differently')
    const submit = promptDialog().querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the card carries the new prompt and runs again
    expect(updateTask).toHaveBeenCalledWith('task-1', { prompt: 'do it differently' })
    expect(rerunTask).toHaveBeenCalledWith('task-1')
  })

  it('operator writing nothing runs nothing', async () => {
    // Given a card whose run is over
    const rerunTask = vi.fn(async () => {})
    const updateTask = vi.fn(async () => true)
    const controller = fakeController([card({ executions: [settledRun('e1', 1_000)] })], { rerunTask, updateTask })
    const container = await renderDetail(card({ executions: [settledRun('e1', 1_000)] }), controller)

    // When the operator clears the field and confirms
    click(footerTrigger(container))
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find(candidate => candidate.textContent === t('detail.runWithNewPrompt'))
    click(item!)
    typeInto(promptDialog().querySelector('textarea') as HTMLTextAreaElement, '   ')
    const submit = promptDialog().querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then nothing is written and nothing runs, and the window says why
    expect(updateTask).not.toHaveBeenCalled()
    expect(rerunTask).not.toHaveBeenCalled()
    expect(promptDialog().textContent ?? '').toContain(t('detail.newPrompt.empty'))
  })

  it('operator whose new prompt the authority refuses runs nothing', async () => {
    // Given a card whose run is over and an authority that refuses the write
    const rerunTask = vi.fn(async () => {})
    const controller = fakeController([card({ executions: [settledRun('e1', 1_000)] })], {
      rerunTask,
      updateTask: vi.fn(async () => false),
    })
    const container = await renderDetail(card({ executions: [settledRun('e1', 1_000)] }), controller)

    // When the operator writes a new prompt and confirms
    click(footerTrigger(container))
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find(candidate => candidate.textContent === t('detail.runWithNewPrompt'))
    click(item!)
    typeInto(promptDialog().querySelector('textarea') as HTMLTextAreaElement, 'do it differently')
    const submit = promptDialog().querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the card does not run and the window stays open
    expect(rerunTask).not.toHaveBeenCalled()
    expect(promptDialog().textContent ?? '').toContain(t('detail.newPrompt.refused'))
  })
})

describe('the run selector of a task in the list of a feature', () => {
  it('operator pressing Run Again on a task row sees the two ways to run it', async () => {
    // Given a feature with a task that has already run
    const feature = card({ id: 'feature-1', type: 'feature' })
    const child = card({ id: 'task-2', parentId: 'feature-1', executions: [settledRun('e1', 1_000)] })
    const controller = fakeController([feature, child])
    const container = await renderDetail(feature, controller)

    // When the operator presses the run-again button of the row
    const row = container.querySelector('[data-dsh-part="subtasks"]') as HTMLElement
    const trigger = [...row.querySelectorAll('button')].find(button => button.textContent?.trim() === t('detail.rerun'))
    click(trigger!)

    // Then the selector carries both choices
    expect(menuItems()).toEqual([t('detail.rerun'), t('detail.runWithNewPrompt')])
  })

  it('operator picking Run Again on a task row runs exactly that task', async () => {
    // Given a feature with a task that has already run
    const feature = card({ id: 'feature-1', type: 'feature' })
    const child = card({ id: 'task-2', parentId: 'feature-1', executions: [settledRun('e1', 1_000)] })
    const rerunTask = vi.fn(async () => {})
    const controller = fakeController([feature, child], { rerunTask })
    const container = await renderDetail(feature, controller)

    // When the operator picks the plain run in the row
    const row = container.querySelector('[data-dsh-part="subtasks"]') as HTMLElement
    const trigger = [...row.querySelectorAll('button')].find(button => button.textContent?.trim() === t('detail.rerun'))
    click(trigger!)
    const item = [...document.querySelectorAll('[role="menuitem"]')]
      .find(candidate => candidate.textContent === t('detail.rerun'))
    click(item!)

    // Then that task runs again
    expect(rerunTask).toHaveBeenCalledWith('task-2')
  })
})
