// @vitest-environment jsdom
/**
 * The feature a card belongs to, shown under the card's name in the task
 * window.
 *
 * The heading of the task window carries two lines: the card's name and, right
 * under it, the feature the card is part of. The feature is a link, and one
 * press on it closes the task window and opens the feature's own window. A
 * card that hangs under nothing — a standalone bug — has no feature, and the
 * second line says so instead of naming a card that is not there.
 */
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import { selectedTaskOf, type BoardController, type ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** The feature of the test board: a root card that owns a list of tasks. */
const feature: TaskRecord = createTask({ title: 'Board feature', description: '', prompt: '', type: 'feature', number: 7 }, 0, 'feature-1')

/** A task of that feature: a leaf that hangs under it. */
const task: TaskRecord = createTask({ title: 'Board task', description: '', prompt: '', type: 'task', parentId: 'feature-1', number: 8 }, 0, 'task-1')

/** A bug: a root card that hangs under nothing and belongs to no feature. */
const bug: TaskRecord = createTask({ title: 'Lone bug', description: '', prompt: '', type: 'bug', number: 9 }, 0, 'bug-1')

/** The board state the test drives: which card the detail window shows. */
interface BoardState {
  snapshot: ControllerSnapshot
  listeners: Set<() => void>
}

/**
 * A board over the given cards.
 *
 * The selection is the board's own state, so the window follows it exactly as
 * it does on the real board: closing a card and opening another one is a move
 * of that selection, not a call the test has to count.
 */
function board(cards: readonly TaskRecord[], selected: string): { controller: BoardController; state: BoardState } {
  const state: BoardState = {
    snapshot: {
      tasks: cards,
      boardOpen: true,
      archiveView: false,
      selectedTaskId: selected,
      executionOptions: { workspaces: [], presets: [] },
      pendingTaskIds: [],
    },
    listeners: new Set(),
  }
  const notify = (): void => { for (const listener of state.listeners) listener() }
  const controller = {
    getSnapshot: () => state.snapshot,
    isHostBacked: () => false,
    subscribe: (listener: () => void) => {
      state.listeners.add(listener)
      return () => { state.listeners.delete(listener) }
    },
    closeTask: () => { state.snapshot = { ...state.snapshot, selectedTaskId: undefined }; notify() },
    openTask: (id: string) => { state.snapshot = { ...state.snapshot, selectedTaskId: id }; notify() },
    retryHostSync: async () => true,
    openSession: () => {},
    confirmPermission: async () => true,
    updateTask: async () => true,
    moveTask: () => {},
    deleteTask: () => {},
    archiveTask: () => {},
    restoreTask: () => {},
    rerunTask: async () => {},
    setSchedule: () => true,
    setParent: async () => true,
    setRelated: async () => true,
    dispatchExtension: async () => true,
  } as unknown as BoardController
  return { controller, state }
}

/** The detail window over the board's selected card. */
function DetailWindow({ controller }: { controller: BoardController }) {
  const [snapshot, setSnapshot] = useState(() => controller.getSnapshot())
  useEffect(() => controller.subscribe(() => { setSnapshot(controller.getSnapshot()) }), [controller])
  const selected = selectedTaskOf(snapshot)
  if (selected === undefined) return null
  return <TaskDetail controller={controller} task={selected} />
}

/** Open the detail window over one board state. */
function render(cards: readonly TaskRecord[], selected: string): { container: HTMLElement; controller: BoardController; state: BoardState } {
  const { controller, state } = board(cards, selected)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<DetailWindow controller={controller} />) })
  return { container, controller, state }
}

/** The title of the detail window's heading. */
function headingOf(container: HTMLElement): HTMLHeadingElement {
  const title = container.querySelector('header h2')
  if (title === null) throw new Error('no heading in the detail window')
  return title as HTMLHeadingElement
}

describe('the feature under the card name', () => {
  it('user opening a task reads the feature it belongs to on the second line of the heading', () => {
    // Given a task that hangs under a feature
    const { container } = render([feature, task], task.id)

    // When the detail window renders
    const title = headingOf(container)
    const featureLine = title.nextElementSibling

    // Then the second line under the name names the feature the task belongs to
    expect(featureLine?.textContent).toContain(t('detail.feature'))
    expect(featureLine?.textContent).toContain('Board feature')
    expect(featureLine?.querySelector('button')?.textContent).toContain('Board feature')
  })

  it('user pressing the feature closes the task window and opens the feature window', () => {
    // Given a task that hangs under a feature, opened in the detail window
    const { container, state } = render([feature, task], task.id)

    // When the reader presses the feature
    const link = headingOf(container).nextElementSibling?.querySelector('button')
    act(() => { (link as HTMLButtonElement).click() })

    // Then the board shows the feature's own window instead of the task's
    expect(state.snapshot.selectedTaskId).toBe(feature.id)
    expect(headingOf(container).textContent).toContain('Board feature')
  })

  it('user opening a card that belongs to no feature is told so instead of an empty line', () => {
    // Given a bug: a root card that hangs under nothing
    const { container } = render([bug], bug.id)

    // When the detail window renders
    const title = headingOf(container)
    const featureLine = title.nextElementSibling

    // Then the second line says that no feature is assigned, and offers nothing to press
    expect(featureLine?.textContent).toContain(t('detail.feature.none'))
    expect(featureLine?.querySelector('button')).toBeNull()
  })

  it('user opening a feature reads no feature of its own under the name', () => {
    // Given a feature card, opened in the detail window
    const { container } = render([feature], feature.id)

    // When the detail window renders
    const title = headingOf(container)

    // Then the heading carries the name alone: a feature belongs to no feature
    expect(title.nextElementSibling).toBeNull()
  })
})
