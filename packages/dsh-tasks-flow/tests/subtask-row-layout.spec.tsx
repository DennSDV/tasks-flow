// @vitest-environment jsdom
/**
 * The row of a task in the feature's own list: a long name stays on one line,
 * the run button and the row menu stay on that same line, and the full name
 * stays reachable.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** One card with a title of its own. */
function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

/** A controller fake that only carries the card list. */
function fakeController(tasks: TaskRecord[]): BoardController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [{ id: 'p/m', name: 'p/m' }] },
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
    createTaskConfirmed: async () => undefined,
  } as unknown as BoardController
}

/** The feature detail, with the given cards on the board. */
function renderFeature(feature: TaskRecord, tasks: TaskRecord[]): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TaskDetail controller={fakeController(tasks)} task={feature} />) })
  return container
}

/** The row of one task in the list of the feature. */
function row(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-dsh-part="subtask-row"]')
  if (found === null) throw new Error('no task row')
  return found
}

describe('the title of a task in the list of the feature', () => {
  it('operator reading a task with a long name sees the run button and the menu in the same row', () => {
    // Given a feature whose task carries a name far longer than the row
    const parent = task('parent')
    const child = task('child', { parentId: 'parent', title: 'a name that does not fit into the row of the list' })

    // When the user opens the feature
    const container = renderFeature(parent, [parent, child])

    // Then the name, the run button and the row menu all stand in one row
    const line = row(container)
    expect(line.textContent).toContain('a name that does not fit into the row of the list')
    const buttons = [...line.querySelectorAll('button')]
    expect(buttons.some(candidate => candidate.textContent === t('detail.run'))).toBe(true)
    expect(buttons.some(candidate => candidate.getAttribute('aria-label') === t('detail.more'))).toBe(true)
  })

  it('operator reading a task with a long name can still see the whole name', () => {
    // Given a feature whose task carries a long name
    const parent = task('parent')
    const title = 'a name that does not fit into the row of the list'
    const child = task('child', { parentId: 'parent', title })

    // When the user opens the feature
    const container = renderFeature(parent, [parent, child])

    // Then the name of the row carries the whole name in its hint
    const titleButton = [...row(container).querySelectorAll('button')]
      .find(candidate => candidate.textContent?.includes(title))
    expect(titleButton?.getAttribute('title')).toBe(title)
  })
})
