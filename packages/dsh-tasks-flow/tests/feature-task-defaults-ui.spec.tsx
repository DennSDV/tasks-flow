// @vitest-environment jsdom
/**
 * The new-task dialog of a feature: the dialog opens on the execution settings
 * the feature states, and what the operator changes in the dialog wins over
 * them.
 *
 * The dialog is the surface a user meets, so these cases drive the shipped
 * component over a controller double and read what the create action would
 * actually send.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot, ExecutionModelOption, ExecutionPresetOption, ExecutionWorkspaceOption } from '../src/core/controller.ts'
import type { TaskRecord } from '../src/core/tasks.ts'
import { openFormSection } from './form-sections.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  window.localStorage.clear()
})

/** The deployment roster the dialog's mode picker lists. */
const PRESETS: ExecutionPresetOption[] = [
  { id: 'standard', isDefault: true },
  { id: 'ptc', isDefault: false },
  { id: 'minimal', isDefault: false },
]

/** The deployment model roster: one route declaring levels, one declaring none. */
const MODELS: ExecutionModelOption[] = [
  { id: 'alpha/fast', name: 'Fast', provider: 'alpha', reasoning: { supported: true, efforts: ['low', 'high'] } },
  { id: 'beta/plain', name: 'Plain', provider: 'beta', reasoning: { supported: false } },
]

/** The one project the fake deployment serves; every card works in a project. */
const WORKSPACES: ExecutionWorkspaceOption[] = [{ workspaceId: 'ws-1', title: 'Project one' }]

interface DialogHarness {
  container: HTMLElement
  createTaskConfirmed: ReturnType<typeof vi.fn>
}

/**
 * Render the dialog over a controller double.
 * @param options - the feature the new task belongs to.
 */
function renderDialog(options: { parentTask: TaskRecord }): DialogHarness {
  const snapshot: ControllerSnapshot = {
    tasks: [options.parentTask],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: WORKSPACES, presets: PRESETS, models: MODELS },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    },
  }
  const createTaskConfirmed = vi.fn(async () => ({ id: 'created' } as TaskRecord))
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed,
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    archiveTask: vi.fn(async () => true),
  } as unknown as BoardController
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => {
    root.render(
      <NewTaskModal
        controller={controller}
        onClose={() => {}}
        parentTask={options.parentTask}
      />,
    )
  })
  openFormSection(container, t('new.section.execution'))
  openFormSection(container, t('new.section.run'))
  return { container, createTaskConfirmed }
}

/** One checkbox of the dialog, found by the label copy beside it. */
function checkboxOf(container: HTMLElement, label: string): HTMLInputElement {
  const field = [...container.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === label)
  const box = field?.querySelector('input')
  if (box === null || box === undefined) throw new Error(`no checkbox labelled ${label}`)
  return box
}

/** The permission picker of the dialog. */
function permissionSelect(container: HTMLElement): HTMLSelectElement {
  const field = [...container.querySelectorAll('label')].find(node => node.querySelector('span')?.textContent === t('new.permission'))
  const select = field?.querySelector('select')
  if (select === null || select === undefined) throw new Error('no permission picker')
  return select
}

/** Submit the dialog's plain create action and read the payload it sent. */
async function submit(container: HTMLElement, createTaskConfirmed: ReturnType<typeof vi.fn>): Promise<Record<string, unknown>> {
  const form = container.querySelector('form')
  if (form === null) throw new Error('no dialog form')
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  return createTaskConfirmed.mock.calls[0]![0] as Record<string, unknown>
}

describe('the new-task dialog of a feature', () => {
  it('user opening the dialog under a feature sees the settings that feature states', () => {
    // Given a feature of one project that asks for a report, continues in its
    // own session and states an elevated binding
    const parent = {
      id: 'feature',
      title: 'Feature',
      type: 'feature',
      // A card under a feature works in the project of that feature, so the
      // feature names one (core/card-project.ts).
      workspaceId: 'ws-1',
      reportResults: true,
      reuseSession: true,
      permission: 'danger-full-access',
      model: 'alpha/fast',
      reasoningEffort: 'high',
    } as unknown as TaskRecord
    const { container } = renderDialog({ parentTask: parent })

    // When the dialog opens
    // Then it opens on exactly those settings
    expect(checkboxOf(container, t('new.reportResults')).checked).toBe(true)
    expect(checkboxOf(container, t('exec.reuseSession')).checked).toBe(true)
    expect(permissionSelect(container).value).toBe('')
  })

  it('user clearing the report request of a feature sees the create state it, not the feature setting', async () => {
    // Given a feature of one project that asks for a report
    const parent = {
      id: 'feature',
      title: 'Feature',
      type: 'feature',
      // The task this dialog creates takes its project from this feature.
      workspaceId: 'ws-1',
      reportResults: true,
    } as unknown as TaskRecord
    const { container, createTaskConfirmed } = renderDialog({ parentTask: parent })

    // When the operator clears the report box and creates the task
    const box = checkboxOf(container, t('new.reportResults'))
    act(() => {
      box.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const payload = await submit(container, createTaskConfirmed)

    // Then the create carries the cleared choice: the operator's own pick wins
    // over the feature's setting
    expect(payload.reportResults).toBe(false)
  })
})
