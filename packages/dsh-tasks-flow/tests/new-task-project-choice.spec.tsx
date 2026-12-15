// @vitest-environment jsdom
/**
 * The project field of the new-task dialog.
 *
 * A card is born naming the project it works in (core/card-project.ts), and the
 * dialog mirrors that rule instead of sending a create the Host would refuse:
 * the board prefills the field only when it shows exactly one project, an
 * empty field blocks the submit and says why, a card created under a card of a
 * project takes that project without being asked, and a card whose lineage
 * names no project is blocked until the operator gives the lineage one.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { t } from '../src/client/locales.ts'
import { openFormSection } from './form-sections.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** One card of the deployment, of a kind and a project the case names. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: 'do it' }, 0, id),
    ...extra,
  }
}

/**
 * A controller serving the deployment's project roster and recording the create
 * payload. `tasks` is the board the lineage of a subtask is read from.
 */
function controllerFake(
  workspaces: readonly string[],
  tasks: readonly TaskRecord[] = [],
): { controller: BoardController; createTaskConfirmed: ReturnType<typeof vi.fn> } {
  const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
  const snapshot: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: {
      workspaces: workspaces.map((workspaceId, index) => ({ workspaceId, title: 'Project ' + String(index + 1) })),
      presets: [],
      models: [],
    },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    },
  }
  return {
    controller: {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      createTaskConfirmed,
      runTask: vi.fn(async () => true),
      openTask: vi.fn(),
      archiveTask: vi.fn(async () => true),
      updateTask: vi.fn(async () => true),
      isHostBacked: () => false,
    } as unknown as BoardController,
    createTaskConfirmed,
  }
}

/** The project picker the dialog offers, or undefined when it offers none. */
function projectSelect(container: HTMLElement): HTMLSelectElement | undefined {
  const label = [...container.querySelectorAll('label')]
    .find(candidate => candidate.querySelector('span')?.textContent === t('new.workspace'))
  return label?.querySelector('select') ?? undefined
}

/** Pick a project the way the operator does. */
function pickProject(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set
  setter?.call(select, value)
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Fill the title and submit, exactly as the operator who wants a card does. */
async function submitTitle(container: HTMLElement, title = 'A card of its own'): Promise<void> {
  const field = container.querySelector('input') as HTMLInputElement
  const prototype = window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  await act(async () => {
    setter?.call(field, title)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const submit = [...container.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
  await act(async () => { submit.click() })
}

describe('the project field of the new-task dialog', () => {
  it('operator opening the form while the board shows several projects meets an empty field and no create', async () => {
    // Given a deployment of two projects and a board that shows both, so the
    // dialog is passed no project to prefill (TasksFlow.tsx prefills one only
    // when a single project is shown)
    const { controller, createTaskConfirmed } = controllerFake(['w1', 'w2'])
    const onClose = vi.fn()
    const container = render(<NewTaskModal controller={controller} onClose={onClose} />)

    // Then the field starts empty and says what it asks for
    const select = projectSelect(container) as HTMLSelectElement
    expect(select.value).toBe('')
    expect(select.options[0]?.textContent).toBe(t('new.workspacePick'))
    expect(container.textContent).toContain(t('new.workspaceRequired'))

    // When the operator fills the title and submits without choosing
    await submitTitle(container)

    // Then no create is sent and the dialog stays open saying why: the card the
    // form would create names no project
    expect(createTaskConfirmed).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(container.textContent).toContain(t('new.workspaceRequired'))
  })

  it('operator choosing a project in the form has the card created in it', async () => {
    // Given the same dialog with several projects to choose from
    const { controller, createTaskConfirmed } = controllerFake(['w1', 'w2'])
    const container = render(<NewTaskModal controller={controller} onClose={() => {}} />)

    // When the operator names a project and submits
    pickProject(projectSelect(container) as HTMLSelectElement, 'w2')
    await submitTitle(container)

    // Then the create carries the chosen project
    expect(createTaskConfirmed).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w2' }))
  })

  it('operator opening the form while the board shows one project meets it prefilled', async () => {
    // Given a deployment of two projects and a board narrowed to one: the board
    // passes that project as the default of the form
    const { controller, createTaskConfirmed } = controllerFake(['w1', 'w2'])
    const container = render(<NewTaskModal controller={controller} defaultWorkspaceId="w2" onClose={() => {}} />)

    // When the operator opens the region the card's execution lives in
    await act(async () => { openFormSection(container, t('new.section.execution')) })

    // Then the field is prefilled and the dialog asks for nothing
    expect(projectSelect(container)?.value).toBe('w2')
    expect(container.textContent).not.toContain(t('new.workspaceRequired'))

    // When the operator submits without touching the field
    await submitTitle(container)

    // Then the card is created in the one project the board shows
    expect(createTaskConfirmed).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w2' }))
  })

  it('operator creating a card under a card of a project gets that project and is not asked', async () => {
    // Given a feature of a project and the dialog opened on it: the new card
    // works where the feature works, so it has no project of its own to pick
    const feature = card('feature-1', { type: 'feature', workspaceId: 'w1' })
    const { controller, createTaskConfirmed } = controllerFake(['w1', 'w2'], [feature])
    const container = render(<NewTaskModal controller={controller} parentTask={feature} onClose={() => {}} />)

    // Then the execution region offers no project field and blocks nothing: the
    // card takes the project of its feature, so there is nothing to pick here
    await act(async () => { openFormSection(container, t('new.section.execution')) })
    expect(projectSelect(container)).toBeUndefined()
    expect(container.textContent).not.toContain(t('new.workspaceRequired'))
    expect(container.textContent).not.toContain(t('new.workspaceParentMissing'))

    // When the operator submits the card
    await submitTitle(container, 'A task of that feature')

    // Then the create names no project: the board resolves it from the lineage,
    // which is the same rule core/use-cases/task-create.ts applies
    const payload = createTaskConfirmed.mock.calls[0]?.[0] as unknown as NewTaskInput
    expect(payload.workspaceId).toBeUndefined()
    expect(payload.parentId).toBe('feature-1')
  })

  it('operator creating a card under a lineage that names no project is stopped', async () => {
    // Given a feature whose project an operator cleared: nothing above the new
    // card names a project, so the card the board would create names none
    const feature = card('feature-1', { type: 'feature', workspaceId: undefined })
    const { controller, createTaskConfirmed } = controllerFake(['w1', 'w2'], [feature])
    const onClose = vi.fn()
    const container = render(<NewTaskModal controller={controller} parentTask={feature} onClose={onClose} />)

    // Then the dialog says what is missing even though it offers no picker, and
    // says it of the card this one hangs under, not of this card
    expect(container.textContent).toContain(t('new.workspaceParentMissing'))
    expect(container.textContent).not.toContain(t('new.workspaceRequired'))

    // When the operator submits anyway
    await submitTitle(container, 'A task under a projectless feature')

    // Then no create is sent, because the Host would refuse it
    expect(createTaskConfirmed).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
