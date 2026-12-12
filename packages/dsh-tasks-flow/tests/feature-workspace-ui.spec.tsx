// @vitest-environment jsdom
/**
 * The workspace picker in the browser: a card of a feature has no project of
 * its own to choose, so the detail view offers no workspace picker for it,
 * while a card that stands alone keeps its own.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { openDefaultsForTasks } from './form-sections.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

function fakeController(tasks: TaskRecord[]): BoardController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: {
      workspaces: [{ workspaceId: 'ws-1', title: 'Project one' }],
      presets: [],
      models: [],
    },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    isHostBacked: () => true,
    openTask: () => {},
    closeTask: () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    moveTask: () => {},
    reorderTask: () => {},
    rerunTask: async () => {},
    archiveTask: () => false,
    restoreTask: () => false,
    deleteTask: () => {},
    updateTask: async () => true,
    setSchedule: () => true,
    retryHostSync: async () => true,
    confirmPermission: async () => true,
    setParent: async () => true,
    setRelated: async () => true,
    createTaskConfirmed: async () => ({ id: 'created' }) as TaskRecord,
  } as unknown as BoardController
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** Whether the detail view shows a workspace picker. */
function hasWorkspacePicker(container: HTMLElement): boolean {
  return [...container.querySelectorAll('label')].some(label =>
    label.querySelector('span')?.textContent === t('new.workspace'))
}

describe('the workspace picker in the detail view', () => {
  it('operator opening a task of a feature sees no workspace picker', () => {
    // Given a feature and a task that hangs under it
    const feature = task('feature', { type: 'feature', workspaceId: 'ws-1' })
    const child = task('child', { type: 'task', parentId: 'feature', workspaceId: 'ws-1' })

    // When the operator opens the task
    const container = render(<TaskDetail controller={fakeController([feature, child])} task={child} />)

    // Then the card has no project of its own to choose
    expect(hasWorkspacePicker(container)).toBe(false)
  })

  it('operator opening a standalone card sees the workspace picker', () => {
    // Given a defect that stands on its own
    const bug = task('bug', { type: 'bug', workspaceId: 'ws-1' })

    // When the operator opens it
    const container = render(<TaskDetail controller={fakeController([bug])} task={bug} />)

    // Then it still chooses its own project
    expect(hasWorkspacePicker(container)).toBe(true)
  })

  it('operator opening a feature sees the workspace picker, for the tasks inside it', () => {
    // Given a feature
    const feature = task('feature', { type: 'feature', workspaceId: 'ws-1' })

    // When the operator opens it
    const container = render(<TaskDetail controller={fakeController([feature])} task={feature} />)
    openDefaultsForTasks(container)

    // Then it still chooses the project its tasks work in
    expect(hasWorkspacePicker(container)).toBe(true)
  })
})
