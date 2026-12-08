// @vitest-environment jsdom
/**
 * The card's report request in the operator's own surfaces: the create and
 * edit forms offer it as a switch beside the card's own content, a new card
 * asks for a report by default, and the edit form sends the value only when
 * the operator changed it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditTaskModal } from '../src/client/board/EditTaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'),
    ...overrides,
  }
}

/** The switch carrying the report request, found by its localized label. */
function reportRequestSwitch(container: HTMLElement): HTMLInputElement {
  const field = [...container.querySelectorAll('label')]
    .find(label => label.textContent?.includes(t('new.reportResults')))
  if (field === undefined) throw new Error('no report-request switch')
  return field.querySelector('input') as HTMLInputElement
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  setter?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** A controller that records the create payload and the update patch. */
function controllerFake(createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))): BoardController {
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed,
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    archiveTask: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    isHostBacked: () => false,
  } as unknown as BoardController
}

describe('the report request in the create dialog', () => {
  it('user creating a card gets the report request by default', async () => {
    // Given the new-task dialog and the create payload it will send
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} onClose={() => {}} />)

    // When the user submits a title and nothing else
    const title = container.querySelector('input') as HTMLInputElement
    await act(async () => { setValue(title, 'Fix the login page') })
    const submit = [...container.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the create payload asks for a report
    expect(reportRequestSwitch(container).checked).toBe(true)
    const payload = createTaskConfirmed.mock.calls[0]?.[0] as unknown as { reportResults?: boolean }
    expect(payload.reportResults).toBe(true)
  })

  it('user turning the report request off creates a card that asks for none', async () => {
    // Given the new-task dialog with the switch on
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} onClose={() => {}} />)

    // When the user switches the request off and submits
    await act(async () => { reportRequestSwitch(container).click() })
    const title = container.querySelector('input') as HTMLInputElement
    await act(async () => { setValue(title, 'Fix the login page') })
    const submit = [...container.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the create payload carries no report request at all
    const payload = createTaskConfirmed.mock.calls[0]?.[0] as unknown as { reportResults?: boolean }
    expect(payload.reportResults).toBeUndefined()
  })
})

describe('the report request in the edit dialog', () => {
  it('user saving a card that asks for a report sends nothing when the switch is untouched', async () => {
    // Given a card that asks for a report, edited without touching it
    const updateTask = vi.fn(async () => true)
    const container = render(
      <EditTaskModal
        controller={{ ...controllerFake(), updateTask } as unknown as BoardController}
        task={card({ reportResults: true })}
        onClose={() => {}}
      />,
    )

    // When the user saves the card unchanged
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch carries no report request, so the card keeps what it had
    expect(updateTask).toHaveBeenCalledWith('t1', expect.not.objectContaining({ reportResults: expect.anything() }))
  })

  it('user asking for a report on a card that had none saves it on the card', async () => {
    // Given a card that asks for no report
    const updateTask = vi.fn(async () => true)
    const container = render(
      <EditTaskModal controller={{ ...controllerFake(), updateTask } as unknown as BoardController} task={card()} onClose={() => {}} />,
    )

    // When the user switches the request on and saves
    await act(async () => { reportRequestSwitch(container).click() })
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch asks for a report
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ reportResults: true }))
  })

  it('user taking the report request back saves it on the card', async () => {
    // Given a card that asks for a report
    const updateTask = vi.fn(async () => true)
    const container = render(
      <EditTaskModal
        controller={{ ...controllerFake(), updateTask } as unknown as BoardController}
        task={card({ reportResults: true })}
        onClose={() => {}}
      />,
    )

    // When the user switches the request off and saves
    await act(async () => { reportRequestSwitch(container).click() })
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch takes the request back explicitly
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ reportResults: false }))
  })
})
