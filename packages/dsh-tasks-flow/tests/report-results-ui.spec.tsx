// @vitest-environment jsdom
/**
 * The card's report request in the operator's own surfaces: the create and
 * edit forms offer it as a switch beside the card's own content, the opened
 * card offers it in the run settings of the right column, a new card asks for
 * a report by default, and the edit form sends the value only when the
 * operator changed it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditTaskModal } from '../src/client/board/EditTaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import { openDefaultsForTasks } from './form-sections.ts'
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
function controllerFake(
  createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord)),
  updateTask = vi.fn(async () => true),
): BoardController {
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [{ workspaceId: 'w1', title: 'Alpha' }], presets: [], models: [] },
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
    closeTask: vi.fn(),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    archiveTask: vi.fn(async () => true),
    restoreTask: vi.fn(),
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    dispatchExtension: vi.fn(async () => true),
    updateTask,
    isHostBacked: () => false,
  } as unknown as BoardController
}

describe('the report request in the create dialog', () => {
  it('user creating a card gets the report request by default', async () => {
    // Given the new-task dialog and the create payload it will send. The board
    // shows one project, so the dialog opens with it preselected: a root card
    // without a project would be blocked before the create is sent.
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} defaultWorkspaceId="w1" onClose={() => {}} />)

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
    // Given the new-task dialog with the switch on (the one shown project
    // prefilled, so the create reaches the Host)
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} defaultWorkspaceId="w1" onClose={() => {}} />)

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

describe('the report request in the opened card', () => {
  it('user opening a card finds the request in the run settings of the right column', () => {
    // Given a card that asks for a report
    const container = render(<TaskDetail controller={controllerFake()} task={card({ reportResults: true })} />)

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then the switch sits with the launch parameters, in the right column
    const column = container.querySelector('[data-detail-column="execution"]') as HTMLElement
    const switchInput = reportRequestSwitch(container)
    expect(column.contains(switchInput)).toBe(true)
    expect(switchInput.checked).toBe(true)
    expect(column.textContent).toContain(t('new.reportResults'))
  })

  it('user turning the request off from the card saves it right away', async () => {
    // Given a card that asks for a report
    const updateTask = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake(undefined, updateTask)} task={card({ reportResults: true })} />)

    // When the user switches the request off
    openDefaultsForTasks(container)
    await act(async () => { reportRequestSwitch(container).click() })

    // Then the patch takes the request back explicitly
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ reportResults: false }))
  })

  it('user asking a card that had no report saves the request on it', async () => {
    // Given a card that asks for no report
    const updateTask = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake(undefined, updateTask)} task={card()} />)

    // When the user switches the request on
    openDefaultsForTasks(container)
    await act(async () => { reportRequestSwitch(container).click() })

    // Then the patch asks for a report
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ reportResults: true }))
  })

  it('user opening a card whose run is still open cannot change the request', () => {
    // Given a card with a run that has not settled
    const running = card({ executions: [{ id: 'e1', sessionId: 's1', startedAt: 1_000, endedAt: undefined, result: undefined, error: undefined }] })
    const container = render(<TaskDetail controller={controllerFake()} task={running} />)

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then the switch is locked, and says why
    const switchInput = reportRequestSwitch(container)
    expect(switchInput.disabled).toBe(true)
    expect(container.textContent).toContain(t('detail.reportResultsLocked'))
  })

  it('user opening an archived card sees no request switch at all', () => {
    // Given an archived card
    const container = render(<TaskDetail controller={controllerFake()} task={card({ reportResults: true, archivedAt: 5_000 })} />)

    // When the user opens the card
    // Then there is no switch to press: the archived card is read-only
    expect([...container.querySelectorAll('label')].some(label => label.textContent?.includes(t('new.reportResults')))).toBe(false)
  })
})
