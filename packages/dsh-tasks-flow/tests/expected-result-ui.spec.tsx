// @vitest-environment jsdom
/**
 * The card's expected result in the operator's own surfaces: the create and
 * edit forms offer it as a field beside the prompt, the create payload sends
 * it only when it says something, the edit payload sends it only when it
 * changed, and the detail view shows it as its own section.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditTaskModal } from '../src/client/board/EditTaskModal.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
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

/** The textarea carrying the expected result, found by its localized label. */
function expectedResultField(container: HTMLElement): HTMLTextAreaElement {
  const field = [...container.querySelectorAll('label')]
    .find(label => label.textContent?.includes(t('new.expectedResult')))
  if (field === undefined) throw new Error('no expected-result field')
  return field.querySelector('textarea') as HTMLTextAreaElement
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
    archiveTask: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    isHostBacked: () => false,
  } as unknown as BoardController
}

describe('the expected result in the create dialog', () => {
  it('user filling in the expectation has the new card carry it', async () => {
    // Given the new-task dialog and the create payload it will send. The board
    // shows exactly one project, so the dialog opens with it preselected: a
    // root card must name its project or the create is blocked.
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} defaultWorkspaceId="w1" onClose={() => {}} />)
    const field = expectedResultField(container)

    // When the user writes the outcome and submits
    await act(async () => { setValue(field, 'The login page renders the accent color') })
    const title = container.querySelector('input') as HTMLInputElement
    await act(async () => { setValue(title, 'Fix the login page') })
    const submit = [...container.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the create payload carries the expectation
    expect(createTaskConfirmed).toHaveBeenCalledWith(
      expect.objectContaining({ expectedResult: 'The login page renders the accent color' }),
    )
  })

  it('user leaving the expectation empty creates a card that states none', async () => {
    // Given the new-task dialog with an empty expectation field (the single
    // shown project prefilled, so the create is not blocked for a missing one)
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const container = render(<NewTaskModal controller={controllerFake(createTaskConfirmed)} defaultWorkspaceId="w1" onClose={() => {}} />)

    // When the user submits a title and nothing else
    const title = container.querySelector('input') as HTMLInputElement
    await act(async () => { setValue(title, 'Fix the login page') })
    const submit = [...container.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
    await act(async () => { submit.click() })

    // Then the create payload carries no expectation at all
    const payload = createTaskConfirmed.mock.calls[0]?.[0] as unknown as { expectedResult?: string }
    expect(payload.expectedResult).toBeUndefined()
  })
})

describe('the expected result in the edit dialog', () => {
  it('user changing the expectation saves it, an untouched card sends nothing', async () => {
    // Given a card that states an expectation, edited without touching it
    const updateTask = vi.fn(async () => true)
    const subject = card({ expectedResult: 'The button turns green' })
    const container = render(
      <EditTaskModal controller={{ ...controllerFake(), updateTask } as unknown as BoardController} task={subject} onClose={() => {}} />,
    )

    // When the user saves the card unchanged
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch carries no expectation, so the card keeps what it had
    expect(updateTask).toHaveBeenCalledWith('t1', expect.not.objectContaining({ expectedResult: expect.anything() }))
  })

  it('user writing a new expectation saves it on the card', async () => {
    // Given a card without an expectation
    const updateTask = vi.fn(async () => true)
    const container = render(
      <EditTaskModal controller={{ ...controllerFake(), updateTask } as unknown as BoardController} task={card()} onClose={() => {}} />,
    )

    // When the user writes one and saves
    await act(async () => { setValue(expectedResultField(container), 'The button turns green') })
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch carries it
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ expectedResult: 'The button turns green' }))
  })

  it('user clearing the expectation removes it from the card', async () => {
    // Given a card that states an expectation
    const updateTask = vi.fn(async () => true)
    const container = render(
      <EditTaskModal
        controller={{ ...controllerFake(), updateTask } as unknown as BoardController}
        task={card({ expectedResult: 'The button turns green' })}
        onClose={() => {}}
      />,
    )

    // When the user empties the field and saves
    await act(async () => { setValue(expectedResultField(container), '   ') })
    const save = container.querySelector('button[type="submit"]') as HTMLButtonElement
    await act(async () => { save.click() })

    // Then the patch carries an empty expectation, which clears the field
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ expectedResult: '   ' }))
  })
})

describe('the expected result in the detail view', () => {
  it('user opening a card reads the outcome it asks for', async () => {
    // Given a card that states an expectation
    const container = render(<TaskDetail controller={controllerFake()} task={card({ expectedResult: 'The button turns green' })} />)

    // When the user reads the card
    // Then the expectation has its own section
    const section = container.querySelector('[data-dsh-part="expected-result"]')
    expect(section?.textContent).toContain('The button turns green')
    expect(section?.textContent).toContain(t('detail.expectedResult'))
  })

  it('user opening a card without an expectation sees no empty section', async () => {
    // Given a card that states none
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user reads the card
    // Then no expectation section is rendered
    expect(container.querySelector('[data-dsh-part="expected-result"]')).toBeNull()
  })
})
