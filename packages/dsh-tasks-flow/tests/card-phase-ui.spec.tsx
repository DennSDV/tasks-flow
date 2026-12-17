// @vitest-environment jsdom
/**
 * The card-phase interface in the operator's own surface: the computed marks
 * on the card, the confirm button in the right column of the opened card, the
 * move that sends the card back to work with a comment, and the outcome of the
 * merge the board carried out.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { TaskCard, formatHostTimestamp } from '../src/client/board/TaskCard.tsx'
import { cardLabels } from '../src/client/board/card-view.ts'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type ExecutionRecord, type TaskRecord } from '../src/core/tasks.ts'
import type { CardIsolation } from '../src/core/branch-isolation.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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

/** One settled run of the card. */
function run(result: 'succeeded' | 'failed' | 'cancelled'): ExecutionRecord {
  return { id: 'e1', sessionId: 's1', startedAt: 1_000, endedAt: 2_000, result, error: undefined }
}

/** The isolation of a card whose branch was merged back. */
function mergedIsolation(): CardIsolation {
  return {
    branch: 'card/t1',
    worktreePath: 'C:/repo/.worktrees/t1',
    repositoryRoot: 'C:/repo',
    baseBranch: 'main',
    baseCommit: 'abc123',
    merge: { status: 'merged', commit: 'def456' },
  }
}

/** A controller that records the phase moves the card sends. */
function controllerFake(
  approvePhase = vi.fn(async () => true),
  returnToWork = vi.fn(async () => true),
  retryReview = vi.fn(async () => true),
  approveReview = vi.fn(async () => true),
): BoardController {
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
    createTaskConfirmed: vi.fn(async () => ({ id: 'created' } as TaskRecord)),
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
    updateTask: vi.fn(async () => true),
    approvePhase,
    returnToWork,
    retryReview,
    approveReview,
    isHostBacked: () => false,
  } as unknown as BoardController
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The confirm button of the phase section. */
function approveButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-phase"]')
  if (button === null) throw new Error('no approve button')
  return button
}

/** The comment field of the phase section. */
function commentField(container: HTMLElement): HTMLTextAreaElement {
  const field = container.querySelector<HTMLTextAreaElement>('[data-dsh-part="return-comment"]')
  if (field === null) throw new Error('no comment field')
  return field
}

/** The folded row of the return with the given number (counted from zero). */
function returnRow(container: HTMLElement, index: number): HTMLButtonElement {
  const row = returnRows(container)[index]
  if (row === undefined) throw new Error(`no return row ${index}`)
  return row
}

/** The rows of the returns the card carries. */
function returnRows(container: HTMLElement): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-part="card-comments"] li button')]
}

describe('the computed marks of a card', () => {
  it('user sees a card whose last run failed marked as a failed run', () => {
    // Given a card in the running column whose last run did not succeed
    const task = card({ status: 'running', executions: [run('failed')] })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a failed run
    expect(marks).toContain('card.label.runFailed')
  })

  it('user sees no failed-run mark on a card whose run succeeded', () => {
    // Given a card in the running column whose last run succeeded
    const task = card({ status: 'running', executions: [run('succeeded')] })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries no failed-run mark
    expect(marks).not.toContain('card.label.runFailed')
  })

  it('user sees a card whose review was rejected marked as rejected', () => {
    // Given a card in the review column whose review was rejected
    const task = card({
      status: 'review',
      isolation: { ...mergedIsolation(), merge: { status: 'pending' }, review: { status: 'rejected', reason: 'no test', round: 2, reviewedAt: 5_000 } },
    })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a rejected review
    expect(marks).toContain('card.label.reviewRejected')
  })

  it('user sees a card whose test failed marked as a failed test', () => {
    // Given a card in the test column whose board test came out red before any merge
    const task = card({
      status: 'test',
      isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      testResult: { outcome: 'failed', checks: [{ name: 'build', status: 'failed' }], attempt: 1 },
    })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a failed test
    expect(marks).toContain('card.label.testFailed')
  })

  it('user sees the mark painted on the card itself', () => {
    // Given a card whose last run failed
    const task = card({ status: 'running', executions: [run('failed')] })

    // When the card is rendered on the board
    const container = render(
      <TaskCard
        task={task}
        pending={false}
        onClick={() => {}}
      />,
    )

    // Then the card carries the mark as one of its labels
    const labels = [...container.querySelectorAll('[data-dsh-part="card-label"]')].map(item => item.textContent)
    expect(labels).toContain(t('card.label.runFailed'))
  })
})

describe('the confirm button of the phase', () => {
  it('user opening a card that waits for a manual review finds the confirm button active', () => {
    // Given a card whose review stage is taken by hand
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user opens the card
    // Then the confirm button is there and active
    expect(approveButton(container).disabled).toBe(false)
  })

  it('user opening a card whose stage the board takes by itself finds no confirm button at all', () => {
    // Given a card whose review stage is taken by the board
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'full',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user opens the card
    // Then there is no confirm button: the board is on that stage
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
  })

  it('user opening a card whose failure was already answered finds no confirm button at all', () => {
    // Given a card whose last run failed and whose failure the operator answered
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'running',
        executions: [run('failed')],
        comments: [{ id: 'c1', text: 'the widget still has no test', createdAt: 3_000 }],
      })} />,
    )

    // When the user opens the card
    // Then there is no confirm button: the card waits for the next run now
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
    // And the return stays on the card as a folded row
    expect(container.querySelector('[data-dsh-part="card-comments"]')?.textContent).toContain('Return to work 1')
  })

  it('user opening a card whose run failed finds the confirm button active', () => {
    // Given a card whose last run did not succeed
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ status: 'running', executions: [run('failed')] })} />,
    )

    // When the user opens the card
    // Then the confirm button is active: a failed run waits for a person
    expect(approveButton(container).disabled).toBe(false)
  })

  it('user opening a card that waits for nobody finds no confirm button at all', () => {
    // Given a card in the queue
    const container = render(<TaskDetail controller={controllerFake()} task={card({ status: 'todo' })} />)

    // When the user opens the card
    // Then there is nothing to confirm
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
  })

  it('user confirming the phase sends the confirmation of that card', async () => {
    // Given a card that waits for a manual review
    const approvePhase = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(approvePhase)} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user presses the confirm button
    await act(async () => { approveButton(container).click() })

    // Then the card asks to be confirmed
    expect(approvePhase).toHaveBeenCalledWith('t1')
  })
})

describe('the move that sends a card back to work', () => {
  it('user of a finished card the board advanced finds the way to send it back to work', async () => {
    // Given a card that ran and was finished by the board, waiting for nobody
    const returnToWork = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(vi.fn(async () => true), returnToWork)} task={card({
        status: 'done',
        executions: [run('succeeded')],
      })} />,
    )

    // When the user writes a comment and sends the card back
    const field = commentField(container)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(field, 'one more thing')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-dsh-part="return-to-work"]')?.click()
    })

    // Then the card goes back to work with exactly that comment
    expect(returnToWork).toHaveBeenCalledWith('t1', 'one more thing')
  })

  it('user of a card in the queue finds no move to send it back to work', () => {
    // Given a card that never ran and waits in the queue
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ status: 'todo' })} />,
    )

    // When the panel paints the card
    // Then the panel offers nothing to send back: the card is not at work
    expect(container.querySelector('[data-dsh-part="return-to-work"]')).toBeNull()
  })

  it('user sending a card back to work writes the comment down', async () => {
    // Given a card that waits for a manual review
    const returnToWork = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(vi.fn(async () => true), returnToWork)} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user writes a comment and sends the card back
    const field = commentField(container)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(field, 'the widget still has no test')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-dsh-part="return-to-work"]')?.click()
    })

    // Then the card goes back to work with exactly that comment
    expect(returnToWork).toHaveBeenCalledWith('t1', 'the widget still has no test')
  })

  it('user sending a card back without a comment sends nothing', async () => {    // Given a card that waits for a manual review
    const returnToWork = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(vi.fn(async () => true), returnToWork)} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user presses the move without writing anything
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-dsh-part="return-to-work"]')?.click()
    })

    // Then nothing is sent and the panel says why
    expect(returnToWork).not.toHaveBeenCalled()
    expect(container.textContent).toContain(t('detail.phase.commentRequired'))
  })

  it('user opening a card with comments sees them on the card', () => {
    // Given a card that carries a comment
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
        comments: [{ id: 'c1', text: 'the widget still has no test', createdAt: 5_000 }],
      })} />,
    )

    // When the user opens the card
    // Then the return is on the card as a folded row, and the comment itself is
    // folded away until the row is opened
    const row = returnRow(container, 0)
    expect(row.textContent).toContain('Return to work 1')
    expect(row.textContent).toContain(formatHostTimestamp(5_000, 'UTC'))
    expect(container.textContent).not.toContain('the widget still has no test')
  })
})

describe('the returns of a card', () => {
  it('user sees every return of the card as its own folded row, numbered in order', () => {
    // Given a card that was returned to work three times
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
        comments: [
          { id: 'c1', text: 'the first thing', createdAt: 3_000 },
          { id: 'c2', text: 'the second thing', createdAt: 4_000 },
          { id: 'c3', text: 'the third thing', createdAt: 5_000 },
        ],
      })} />,
    )

    // When the user opens the card
    // Then the rows carry the numbers of the returns and the moment of each of
    // them, in the order the returns happened
    expect(returnRow(container, 0).textContent).toContain('Return to work 1')
    expect(returnRow(container, 0).textContent).toContain(formatHostTimestamp(3_000, 'UTC'))
    expect(returnRow(container, 1).textContent).toContain('Return to work 2')
    expect(returnRow(container, 1).textContent).toContain(formatHostTimestamp(4_000, 'UTC'))
    expect(returnRow(container, 2).textContent).toContain('Return to work 3')
    expect(returnRow(container, 2).textContent).toContain(formatHostTimestamp(5_000, 'UTC'))
    // And no comment is unfolded
    expect(container.textContent).not.toContain('the first thing')
    expect(container.textContent).not.toContain('the second thing')
    expect(container.textContent).not.toContain('the third thing')
  })

  it('user clicking a folded row opens the comment of that return only', async () => {
    // Given a card that was returned to work twice
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
        comments: [
          { id: 'c1', text: 'the first thing', createdAt: 3_000 },
          { id: 'c2', text: 'the second thing', createdAt: 4_000 },
        ],
      })} />,
    )

    // When the user clicks the first row
    await act(async () => { returnRow(container, 0).click() })

    // Then the comment of that return is on the card, and the other one is not
    expect(container.textContent).toContain('the first thing')
    expect(container.textContent).not.toContain('the second thing')
  })

  it('user clicking a folded row twice folds the comment away again', async () => {
    // Given a card that was returned to work once
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'manual',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
        comments: [{ id: 'c1', text: 'the first thing', createdAt: 3_000 }],
      })} />,
    )

    // When the user clicks the row and clicks it again
    await act(async () => { returnRow(container, 0).click() })
    await act(async () => { returnRow(container, 0).click() })

    // Then the comment is folded away and no second block is left behind
    expect(container.textContent).not.toContain('the first thing')
    expect(returnRows(container)).toHaveLength(1)
  })
})

describe('the outcome of the merge', () => {
  it('user opening a card whose branch was merged sees the status, the commit and the branch', () => {
    // Given a card whose branch was merged back
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ status: 'done', isolation: mergedIsolation() })} />,
    )

    // When the user opens the card
    // Then the merge outcome is on the panel
    expect(container.querySelector('[data-dsh-part="merge-status"]')?.textContent).toBe(t('detail.merge.status.merged'))
    expect(container.querySelector('[data-dsh-part="merge-commit"]')?.textContent).toBe('def456')
    expect(container.querySelector('[data-dsh-part="merge-branch"]')?.textContent).toBe('card/t1')
  })

  it('user opening a card whose merge collided sees the conflict on the panel', () => {
    // Given a card whose merge collided with the base branch
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        isolation: { ...mergedIsolation(), merge: { status: 'conflict', conflicts: ['src/app.ts'] } },
      })} />,
    )

    // When the user opens the card
    // Then the panel says the merge collided
    expect(container.querySelector('[data-dsh-part="merge-status"]')?.textContent).toBe(t('detail.merge.status.conflict'))
  })
})

describe('the review that failed', () => {
  /** A card whose automatic review ended without a verdict. */
  function failedReview(status: 'crashed' | 'silent' | 'unisolated' | 'stopped'): TaskRecord {
    return card({
      status: 'review',
      needReview: true,
      reviewLevel: 'full',
      isolation: {
        ...mergedIsolation(),
        merge: { status: 'pending' },
        review: { status, reason: 'the reviewer session ended without finishing', round: 1, reviewedAt: 5_000 },
      },
    })
  }

  it('user opening a card whose review failed is told the review was not performed', () => {
    // Given a card whose reviewer session died
    const container = render(<TaskDetail controller={controllerFake()} task={failedReview('crashed')} />)

    // When the user opens the card
    // Then the panel says the review was not performed, and not that it waits for one
    const message = container.querySelector('[data-dsh-part="phase-waiting"]')?.textContent
    expect(message).toBe(t('detail.phase.reviewFailed'))
    expect(container.textContent).not.toContain(t('detail.phase.waiting.review'))
  })

  it('user opening a card whose review failed finds both of its moves', () => {
    // Given a card whose reviewer session died
    const container = render(<TaskDetail controller={controllerFake()} task={failedReview('crashed')} />)

    // When the user opens the card
    // Then the panel offers to repeat the review and to approve the work by hand
    expect(container.querySelector('[data-dsh-part="retry-review"]')?.textContent).toBe(t('detail.phase.retryReview'))
    expect(container.querySelector('[data-dsh-part="approve-review"]')?.textContent).toBe(t('detail.phase.approveReview'))
    // And neither of them is a control the board takes away
    expect(container.querySelector<HTMLButtonElement>('[data-dsh-part="retry-review"]')?.disabled).toBe(false)
    expect(container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-review"]')?.disabled).toBe(false)
    // And the generic confirm button is not there as well: it would approve the same phase twice
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
  })

  it('user repeating the review of a failed card sends that card', async () => {
    // Given a card whose reviewer session died
    const retryReview = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(vi.fn(async () => true), vi.fn(async () => true), retryReview)} task={failedReview('crashed')} />,
    )

    // When the user presses the repeat button
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-dsh-part="retry-review"]')?.click() })

    // Then the card is sent to the review again
    expect(retryReview).toHaveBeenCalledWith('t1')
  })

  it('user approving a failed card by hand sends that card', async () => {
    // Given a card whose reviewer session died
    const approveReview = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(vi.fn(async () => true), vi.fn(async () => true), vi.fn(async () => true), approveReview)} task={failedReview('crashed')} />,
    )

    // When the user presses the approve button
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-review"]')?.click() })

    // Then the card is approved by hand
    expect(approveReview).toHaveBeenCalledWith('t1')
  })

  it('user opening a card that waits for its review finds neither of the two moves', () => {
    // Given a card whose review has not opened yet
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'full',
        isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
      })} />,
    )

    // When the user opens the card
    // Then the panel says the card waits for a review, and offers nothing else
    expect(container.querySelector('[data-dsh-part="phase-waiting"]')?.textContent).toBe(t('detail.phase.waiting.review'))
    expect(container.querySelector('[data-dsh-part="retry-review"]')).toBeNull()
    expect(container.querySelector('[data-dsh-part="approve-review"]')).toBeNull()
  })

  it('user opening a card whose review is running finds neither of the two moves', () => {
    // Given a card whose reviewer is reading the work right now
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'full',
        isolation: {
          ...mergedIsolation(),
          merge: { status: 'pending' },
          review: { status: 'pending', reason: '', round: 1, reviewedAt: 5_000, sessionId: 'r1' },
        },
      })} />,
    )

    // When the user opens the card
    // Then the panel offers nothing: the board is on that review
    expect(container.querySelector('[data-dsh-part="retry-review"]')).toBeNull()
    expect(container.querySelector('[data-dsh-part="approve-review"]')).toBeNull()
  })

  it('user opening a card whose review was rejected finds neither of the two moves', () => {
    // Given a card whose reviewer rejected the work
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({
        status: 'review',
        needReview: true,
        reviewLevel: 'full',
        isolation: {
          ...mergedIsolation(),
          merge: { status: 'pending' },
          review: { status: 'rejected', reason: 'the widget has no test', round: 2, reviewedAt: 5_000 },
        },
      })} />,
    )

    // When the user opens the card
    // Then the panel offers nothing: a review that spoke did not fail
    expect(container.querySelector('[data-dsh-part="retry-review"]')).toBeNull()
    expect(container.querySelector('[data-dsh-part="approve-review"]')).toBeNull()
  })
})
