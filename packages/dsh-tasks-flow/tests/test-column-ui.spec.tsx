// @vitest-environment jsdom
/**
 * The test column in the operator's own surface: the marks the card carries
 * while the board's script is at work, the report the card shows, and the two
 * answers a person gives to a card that waits in that column.
 *
 * The marks are computed on the fly — nothing about the phase is stored on the
 * card — and the buttons answer only when the card really waits for a person:
 * while the script runs, or while the board may still fix a red test by itself,
 * the card waits for nobody.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { FoldSection } from '../src/client/board/FoldSection.tsx'
import { OVERLAY_EXIT_MS } from '../src/client/board/overlay.tsx'
import { cardLabels } from '../src/client/board/card-view.ts'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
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

/** A controller that records the answers the operator gives. */
function controllerFake(overrides: Partial<BoardController> = {}): BoardController {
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
    approvePhase: vi.fn(async () => true),
    returnToWork: vi.fn(async () => true),
    testRework: vi.fn(async () => true),
    testAccept: vi.fn(async () => true),
    isHostBacked: () => false,
    ...overrides,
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

/** The button that sends a red card back to work. */
function reworkButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="test-rework"]')
  if (button === null) throw new Error('no rework button')
  return button
}

/** The button that takes the red test as it is. */
function acceptButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="test-accept"]')
  if (button === null) throw new Error('no accept button')
  return button
}

/** A card that waits in the test column with a red test of its own. */
function redCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return card({
    status: 'test',
    testMode: 'auto',
    testAutoFix: 1,
    testAutoFixSpent: 1,
    isolation: mergedIsolation(),
    executions: [{ id: 'e1', sessionId: 's1', startedAt: 1_000, endedAt: 2_000, result: 'succeeded', error: undefined }],
    testResult: {
      outcome: 'failed',
      command: 'npm test',
      exitCode: 1,
      durationMs: 1_200,
      attempt: 2,
      commit: 'abcdef1234567890',
      outputTail: 'the widget does not work',
      checks: [
        { name: 'unit', status: 'failed', message: 'the widget does not work' },
        { name: 'lint', status: 'skipped' },
      ],
    },
    ...overrides,
  })
}

/** The fold row of the test report, wherever the panel put it. */
function reportHeader(container: HTMLElement): HTMLButtonElement {
  const header = container.querySelector<HTMLButtonElement>('[data-dsh-part="test-report"] > button')
  if (header === null) throw new Error('no test report fold')
  return header
}

/** The folded test report section itself. */
function reportSection(container: HTMLElement): Element {
  const section = container.querySelector('[data-dsh-part="test-report"]')
  if (section === null) throw new Error('no test report fold')
  return section
}

/** Open the folded test report so its detail is in the DOM. */
function openReport(container: HTMLElement): void {
  act(() => { reportHeader(container).click() })
}

/** Close the fold and run its exit leg to the end on deterministic timers. */
function closeReport(header: HTMLButtonElement): void {
  vi.useFakeTimers()
  try {
    act(() => { header.click() })
    act(() => { vi.advanceTimersByTime(OVERLAY_EXIT_MS + 1) })
  } finally {
    vi.useRealTimers()
  }
}

describe('the marks of a card in the test column', () => {
  it('user sees a card the board is testing marked as running', () => {
    // Given a card the board's own script is at work on
    const task = redCard({ testRunning: true })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card says the test is at work
    expect(marks).toContain('card.label.testRunning')
  })

  it('user sees a card whose test came out red marked as a failed test', () => {
    // Given a card whose test came out red
    const task = redCard()

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a red test
    expect(marks).toContain('card.label.testFailed')
  })

  it('user sees a card whose test came out green marked as a passed test', () => {
    // Given a card whose test came out green
    const task = redCard({ testResult: { outcome: 'passed', checks: [{ name: 'unit', status: 'passed' }] } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a green test
    expect(marks).toContain('card.label.testPassed')
  })

  it('user sees a card whose report never arrived marked as such', () => {
    // Given a card whose script wrote no report
    const task = redCard({ testResult: { outcome: 'no-report' } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card says the report never came
    expect(marks).toContain('card.label.reportNotReceived')
  })

  it('user sees a card with no test command marked as not configured', () => {
    // Given a card of a board without a test command
    const task = redCard({ testResult: { outcome: 'not-configured' } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card says there is no test to run
    expect(marks).toContain('card.label.testNotConfigured')
  })

  it('user sees a card whose script ran out of time marked as timed out', () => {
    // Given a card whose script timed out
    const task = redCard({ testResult: { outcome: 'timeout' } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card says the script ran out of time
    expect(marks).toContain('card.label.testTimedOut')
  })

  it('user sees a card whose synchronization collided marked as a conflict with the base', () => {
    // Given a card whose branch collided with the base branch
    const task = redCard({ isolation: { ...mergedIsolation(), sync: { status: 'conflict', conflicts: ['src/app.ts'] } } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of the collision with the base branch
    expect(marks).toContain('card.label.baseConflict')
  })

  it('user sees a card whose merge collided marked as a merge conflict', () => {
    // Given a card whose merge collided with the base branch
    const task = redCard({ isolation: { ...mergedIsolation(), merge: { status: 'conflict', conflicts: ['src/app.ts'] } } })

    // When the marks of the card are derived
    const marks = cardLabels(task).map(label => label.key)

    // Then the card carries the mark of a collided merge
    expect(marks).toContain('card.label.mergeConflict')
  })
})

describe('the report the card shows', () => {
  it('user opening a card with a report finds the outcome, the command and the exit code', () => {
    // Given a card whose test came out red
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the folded report
    openReport(container)

    // Then the report says what the test found
    expect(container.querySelector('[data-dsh-part="test-outcome"]')?.textContent).toBe(t('detail.test.outcome.failed'))
    expect(container.querySelector('[data-dsh-part="test-command"]')?.textContent).toBe('npm test')
    expect(container.querySelector('[data-dsh-part="test-exit-code"]')?.textContent).toBe('1')
    expect(container.querySelector('[data-dsh-part="test-duration"]')?.textContent).toBe(t('detail.test.durationValue', { ms: 1_200 }))
    expect(container.querySelector('[data-dsh-part="test-commit"]')?.textContent).toBe('abcdef1234567890')
    expect(container.querySelector('[data-dsh-part="test-attempt"]')?.textContent).toBe('2')
  })

  it('user opening a card with a red test finds the red check right away', () => {
    // Given a card whose test came out red
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the card
    // Then the folded row already names the check that fell
    expect(reportHeader(container).textContent).toContain('unit')

    // When the user opens the folded report
    openReport(container)

    // Then the failed check is on the card, with what it said
    const failed = container.querySelector('[data-dsh-part="test-check-failed"]')
    expect(failed?.textContent).toContain('unit')
    expect(failed?.textContent).toContain('the widget does not work')
  })

  it('user opening a card with a skipped check finds it on the card', () => {
    // Given a card whose test came out red with a skipped check
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the folded report
    openReport(container)

    // Then the skipped check is on the card too
    expect(container.querySelector('[data-dsh-part="test-check-skipped"]')?.textContent).toContain('lint')
  })

  it('user opening a card with a report finds the tail of the output', () => {
    // Given a card whose test came out red
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the folded report
    openReport(container)

    // Then the tail of the script's output is on the card
    expect(container.querySelector('[data-dsh-part="test-output"]')?.textContent).toContain('the widget does not work')
  })

  it('user opening a card a person accepted finds the mark of that acceptance', () => {
    // Given a card whose test a person took as it is
    const task = redCard({
      testResult: {
        outcome: 'failed',
        acceptedByHuman: true,
        acceptedChecks: [{ name: 'unit', status: 'failed' }],
        checks: [{ name: 'unit', status: 'failed' }],
      },
    })

    // When the user opens the folded report
    const container = render(<TaskDetail controller={controllerFake()} task={task} />)
    openReport(container)

    // Then the card says that a person took it as it is
    expect(container.querySelector('[data-dsh-part="test-accepted"]')?.textContent).toBe(t('detail.test.acceptedByHuman'))
  })
})

describe('the folded test report row', () => {
  it('user opening a card finds the report folded to one row and the detail not there', () => {
    // Given a card whose test came out red
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the card
    // Then the report is one closed row: the detail is not mounted yet
    expect(reportHeader(container).getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-dsh-part="test-outcome"]')).toBeNull()
  })

  it('user of a red test finds the folded row painted red, naming the failed checks', () => {
    // Given a card whose test came out red on the unit check
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user looks at the folded row
    // Then the row wears the failed verdict, and the summary names the outcome and the check
    expect(reportSection(container).getAttribute('data-tone')).toBe('error')
    expect(reportHeader(container).textContent).toContain(t('detail.test.outcome.failed'))
    expect(reportHeader(container).textContent).toContain('unit')
  })

  it('user of a passed test finds the folded row painted green', () => {
    // Given a card whose test came out green
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({
      testResult: { outcome: 'passed', checks: [{ name: 'unit', status: 'passed' }] },
    })} />)

    // When the user looks at the folded row
    // Then the row wears the passed verdict
    expect(reportSection(container).getAttribute('data-tone')).toBe('success')
    expect(reportHeader(container).textContent).toContain(t('detail.test.outcome.passed'))
  })

  it('user of a waiting outcome finds the folded row without a verdict color', () => {
    // Given a card whose report never arrived, and one whose script ran out of time
    const noReport = render(<TaskDetail controller={controllerFake()} task={redCard({ testResult: { outcome: 'no-report' } })} />)
    const timedOut = render(<TaskDetail controller={controllerFake()} task={redCard({ testResult: { outcome: 'timeout' } })} />)

    // When the user looks at the folded row
    // Then the row stays neutral: a waiting card is not a red test
    expect(reportSection(noReport).hasAttribute('data-tone')).toBe(false)
    expect(reportSection(timedOut).hasAttribute('data-tone')).toBe(false)
  })

  it('user clicking the row finds the detail open, and clicking it again folds it back', () => {
    // Given a card whose report is folded
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)
    const header = reportHeader(container)

    // When the user clicks the row
    act(() => { header.click() })

    // Then the detail of the report is there
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[data-dsh-part="test-outcome"]')?.textContent).toBe(t('detail.test.outcome.failed'))

    // When the user clicks the row again and the exit leg plays out
    closeReport(header)

    // Then the card is back to the one folded row
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-dsh-part="test-outcome"]')).toBeNull()
  })

  it('user toggling the fold finds the card around it never re-rendered', () => {
    // Given a fold inside a card that counts its own renders
    let cardRenders = 0
    function FakeCard() {
      cardRenders += 1
      return (
        <div>
          <span data-dsh-part="card-marker">untouched</span>
          <FoldSection title="Test result" summary="Failed" tone="error" part="test-report">
            <p data-dsh-part="fold-body">the detail</p>
          </FoldSection>
        </div>
      )
    }
    const container = render(<FakeCard />)
    expect(cardRenders).toBe(1)

    // When the user opens and closes the fold
    const header = reportHeader(container)
    act(() => { header.click() })
    act(() => { header.click() })

    // Then the card itself re-rendered not once: the open state lives in the fold
    expect(cardRenders).toBe(1)
    expect(container.querySelector('[data-dsh-part="card-marker"]')?.textContent).toBe('untouched')
  })
})

describe('the confirm button in the test column', () => {
  it('user of a card a person judges finds the confirm button active', () => {
    // Given a card whose test a person judges
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({
      testMode: 'manual',
      testAutoFix: undefined,
      testAutoFixSpent: undefined,
      testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
    })} />)

    // When the user opens the card
    // Then the phase may be confirmed: the card waits for a person
    const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-phase"]')
    expect(button?.disabled).toBe(false)
  })

  it('user of a card whose automatic fixes are spent finds the confirm button active', () => {
    // Given a red test the board cannot fix any more
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the card
    // Then the phase may be confirmed: the card waits for a person
    const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="approve-phase"]')
    expect(button?.disabled).toBe(false)
  })

  it('user of a card the board may still fix finds no confirm button', () => {
    // Given a red test the board may still spend a fix on
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({ testAutoFixSpent: 0 })} />)

    // When the user opens the card
    // Then there is nothing to confirm: the board is on the stage
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
  })

  it('user of a card the board is testing right now finds no confirm button', () => {
    // Given a card the board's own script is at work on
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({ testRunning: true })} />)

    // When the user opens the card
    // Then there is nothing to confirm: the card waits for nobody now
    expect(container.querySelector('[data-dsh-part="approve-phase"]')).toBeNull()
  })
})

describe('the two answers of the test column', () => {
  it('user of a card that waits in the test column finds both answers active', () => {
    // Given a card whose red test the board cannot fix any more
    const container = render(<TaskDetail controller={controllerFake()} task={redCard()} />)

    // When the user opens the card
    // Then both answers are there and active
    expect(reworkButton(container).disabled).toBe(false)
    expect(acceptButton(container).disabled).toBe(false)
  })

  it('user of a card in the manual mode finds both answers active after a report', () => {
    // Given a card whose test a person judges
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({
      testMode: 'manual',
      testAutoFix: undefined,
      testAutoFixSpent: undefined,
      testResult: { outcome: 'failed', checks: [{ name: 'unit', status: 'failed' }] },
    })} />)

    // When the user opens the card
    // Then both answers are active: the card waits for a person either way
    expect(reworkButton(container).disabled).toBe(false)
    expect(acceptButton(container).disabled).toBe(false)
  })

  it('user of a card the board is testing right now finds both answers inactive', () => {
    // Given a card the board's own script is at work on
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({ testRunning: true })} />)

    // When the user opens the card
    // Then the answers are inactive: the card waits for nobody now
    expect(reworkButton(container).disabled).toBe(true)
    expect(acceptButton(container).disabled).toBe(true)
  })

  it('user of a card the board may still fix finds both answers inactive', () => {
    // Given a red test the board may still spend a fix on
    const container = render(<TaskDetail controller={controllerFake()} task={redCard({ testAutoFixSpent: 0 })} />)

    // When the user opens the card
    // Then the answers are inactive: the board is about to fix the card itself
    expect(reworkButton(container).disabled).toBe(true)
    expect(acceptButton(container).disabled).toBe(true)
  })

  it('user sending a red card back finds the card asked to go back to work', async () => {
    // Given a card whose red test the board cannot fix any more
    const testRework = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake({ testRework })} task={redCard()} />)

    // When the user presses the answer that sends the card back
    await act(async () => { reworkButton(container).click() })

    // Then the card goes back to work
    expect(testRework).toHaveBeenCalledWith('t1')
  })

  it('user accepting a red test finds the card asked to take it as it is', async () => {
    // Given a card whose red test the board cannot fix any more
    const testAccept = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake({ testAccept })} task={redCard()} />)

    // When the user presses the answer that takes the test as it is
    await act(async () => { acceptButton(container).click() })

    // Then the card is accepted as it is
    expect(testAccept).toHaveBeenCalledWith('t1')
  })

  it('user of a card outside the test column finds no answers of that column', () => {
    // Given a card that waits in the review column
    const container = render(<TaskDetail controller={controllerFake()} task={card({
      status: 'review',
      needReview: true,
      reviewLevel: 'manual',
      isolation: { ...mergedIsolation(), merge: { status: 'pending' } },
    })} />)

    // When the user opens the card
    // Then the answers of the test column are not there
    expect(container.querySelector('[data-dsh-part="test-actions"]')).toBeNull()
  })
})
