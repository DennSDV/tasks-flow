// @vitest-environment jsdom
/**
 * The window of a card and the confirm button of its phase.
 *
 * The button is the end of the operator's business with a card that waits for a
 * person: the card goes where its own gates send it, so the window that lived
 * only to show that phase closes. The board is mounted here for that reason —
 * the window is the board's own surface, and its closing is what the operator
 * sees.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type ExecutionRecord, type TaskRecord } from '../src/core/tasks.ts'
import type { CardIsolation } from '../src/core/branch-isolation.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The board's copy follows the document language; the English table keeps
  // this spec's assertions readable.
  document.documentElement.lang = 'en'
  // The window closes through an exit leg of its own, so time has to be driven
  // rather than waited for.
  vi.useFakeTimers()
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  document.documentElement.removeAttribute('lang')
  vi.useRealTimers()
})

/** One card with the fields the board reads. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'body', prompt: 'do it', type: 'task' }, 0, 't1'),
    ...overrides,
  }
}

/** One settled run of the card. */
function run(result: 'succeeded' | 'failed' | 'cancelled'): ExecutionRecord {
  return { id: 'e1', sessionId: 's1', startedAt: 1_000, endedAt: 2_000, result, error: undefined }
}

/** The isolation of a card whose branch waits for the approval of a person. */
function pendingIsolation(): CardIsolation {
  return {
    branch: 'card/t1',
    worktreePath: 'C:/repo/.worktrees/t1',
    repositoryRoot: 'C:/repo',
    baseBranch: 'main',
    baseCommit: 'abc123',
    merge: { status: 'pending' },
  }
}

/** The board state the test drives: which card the window shows. */
interface BoardState {
  snapshot: ControllerSnapshot
  listeners: Set<() => void>
}

/**
 * A board over one card.
 *
 * The selection is the board's own state, so closing a card and opening another
 * one is a move of that selection, not a call the test has to count.
 */
function board(
  tasks: readonly TaskRecord[],
  selected: string | undefined,
  approve: () => Promise<boolean>,
  transportError?: string,
  returnToWork: () => Promise<boolean> = async () => true,
): {
  controller: BoardController
  state: BoardState
} {
  const state: BoardState = {
    snapshot: {
      tasks: [...tasks],
      boardOpen: true,
      archiveView: false,
      selectedTaskId: selected,
      executionOptions: { workspaces: [], presets: [], models: [] },
      pendingTaskIds: [],
      transportError,
      host: {
        revision: 1,
        scheduler: { timeZone: 'UTC' },
        power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
        sessionDefaultPermission: 'read-only',
      },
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
    approvePhase: approve,
    returnToWork,
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => true,
    openSession: () => {},
    confirmPermission: async () => true,
    updateTask: async () => true,
    moveTask: () => {},
    reorderTask: () => {},
    deleteTask: () => {},
    archiveTask: async () => true,
    restoreTask: () => {},
    rerunTask: async () => {},
    setSchedule: () => true,
    setParent: async () => true,
    setRelated: async () => true,
    createTaskConfirmed: async () => undefined,
    dispatchExtension: async () => true,
  } as unknown as BoardController
  return { controller, state }
}

/** Mount the board over one card and return its container. */
function render(
  tasks: readonly TaskRecord[],
  selected: string | undefined,
  approve: () => Promise<boolean>,
  transportError?: string,
  returnToWork: () => Promise<boolean> = async () => true,
): {
  container: HTMLElement
  state: BoardState
} {
  const { controller, state } = board(tasks, selected, approve, transportError, returnToWork)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TasksFlow controller={controller} />) })
  return { container, state }
}

/**
 * The confirm button of the phase section.
 *
 * The window of a card that waits for a person always shows one, so a missing
 * button is a broken board and not a state of the test.
 */
function approveButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-phase"]')
  if (button === null) throw new Error('no approve button')
  return button
}

/** Whether the window of the card is on the screen. */
function cardWindowOpen(container: HTMLElement): boolean {
  return container.querySelector('[data-dsh-part="card-phase"]') !== null
}

describe('the window of a card whose phase a person confirms', () => {
  it('user confirming the phase of a card that waits for a manual review sees the window close', async () => {
    // Given a card that waits for a manual review, opened in its window
    const approve = vi.fn(async () => true)
    const { container } = render([card({
      status: 'review',
      needReview: true,
      reviewLevel: 'manual',
      isolation: pendingIsolation(),
    })], 't1', approve)

    // When the user presses the confirm button
    await act(async () => { approveButton(container).click() })
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the card is confirmed and its window is gone
    expect(approve).toHaveBeenCalledWith('t1')
    expect(cardWindowOpen(container)).toBe(false)
  })

  it('user confirming the phase of a card whose run failed sees the window close', async () => {
    // Given a card whose last run did not succeed, opened in its window
    const approve = vi.fn(async () => true)
    const { container } = render([card({ status: 'running', executions: [run('failed')] })], 't1', approve)

    // When the user presses the confirm button
    await act(async () => { approveButton(container).click() })
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the card is confirmed and its window is gone
    expect(approve).toHaveBeenCalledWith('t1')
    expect(cardWindowOpen(container)).toBe(false)
  })

  it('user whose confirmation did not reach the board still reads the window', async () => {
    // Given a card whose confirmation the board refused to take
    const approve = vi.fn(async () => false)
    const { container } = render([card({
      status: 'review',
      needReview: true,
      reviewLevel: 'manual',
      isolation: pendingIsolation(),
    })], 't1', approve, 'the board refused the confirmation')

    // When the user presses the confirm button
    await act(async () => { approveButton(container).click() })
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the window stays open, so the operator still reads why it failed
    expect(cardWindowOpen(container)).toBe(true)
  })

  it('user who leaves the phase alone keeps the window open', async () => {
    // Given a card that waits for a manual review, opened in its window
    const approve = vi.fn(async () => true)
    const { container } = render([card({
      status: 'review',
      needReview: true,
      reviewLevel: 'manual',
      isolation: pendingIsolation(),
    })], 't1', approve)

    // When the user reads the card and presses nothing
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the window is still there and the card is still waiting
    expect(cardWindowOpen(container)).toBe(true)
    expect(approve).not.toHaveBeenCalled()
  })
})

describe('the window of a card that goes back to work', () => {
  /**
   * The comment field of the phase section.
   *
   * The field is always there for a card that can be sent back, so a missing
   * one is a broken board and not a state of the test.
   */
  function commentField(container: HTMLElement): HTMLTextAreaElement {
    const field = container.querySelector<HTMLTextAreaElement>('[data-dsh-part="return-comment"]')
    if (field === null) throw new Error('no comment field')
    return field
  }

  /** The button that sends the card back to work. */
  function returnButton(container: HTMLElement): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="return-to-work"]')
    if (button === null) throw new Error('no return-to-work button')
    return button
  }

  /** Write a comment into the field of the phase section. */
  async function writeComment(container: HTMLElement, text: string): Promise<void> {
    const field = commentField(container)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('user sending a finished card back to work sees the window close', async () => {
    // Given a card that ran and was finished by the board, opened in its window
    const { container } = render([card({ status: 'done', executions: [run('succeeded')] })], 't1', async () => true)

    // When the user writes a comment and sends the card back
    await writeComment(container, 'the widget still has no test')
    await act(async () => { returnButton(container).click() })
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the card is back at work and its window is gone
    expect(cardWindowOpen(container)).toBe(false)
  })

  it('user whose comment did not reach the board still reads the window', async () => {
    // Given a card whose comment the board refused to take
    const { container } = render(
      [card({ status: 'done', executions: [run('succeeded')] })],
      't1',
      async () => true,
      'the board refused the comment',
      async () => false,
    )

    // When the user writes a comment and sends the card back
    await writeComment(container, 'the widget still has no test')
    await act(async () => { returnButton(container).click() })
    await act(async () => { vi.advanceTimersByTime(500) })

    // Then the window stays open, so the operator still reads why it failed
    expect(cardWindowOpen(container)).toBe(true)
  })
})
