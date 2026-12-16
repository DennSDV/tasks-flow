// @vitest-environment jsdom
/**
 * The test archive in the detail panel: every result the board's own test
 * found stays visible on the card as its own folded row, collapsed by
 * default and opened on a click.
 *
 * The bug this pins: the report section used to hang on the single current
 * verdict only, so the move to rework (which opens a run and clears that
 * verdict) made the column disappear, and a repeated test replaced the fallen
 * one. The card shows the current verdict first and the archived results
 * below it, newest first.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { archivedTestResults } from '../src/core/tasks.ts'
import { createTask, type CardTestResult, type TaskRecord } from '../src/core/tasks.ts'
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

/** A controller the panel can call without a Host behind it. */
function controllerFake(): BoardController {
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
    openTask: vi.fn(),
    closeTask: vi.fn(),
    openSession: vi.fn(),
    moveTask: vi.fn(),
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

const failedResult: CardTestResult = {
  outcome: 'failed',
  command: 'npm test',
  exitCode: 1,
  attempt: 1,
  checks: [{ name: 'unit', status: 'failed', message: 'the widget does not work' }],
  outputTail: 'the widget does not work',
}

const passedResult: CardTestResult = {
  outcome: 'passed',
  command: 'npm test',
  attempt: 2,
  checks: [{ name: 'unit', status: 'passed' }],
}

/** All the folded report rows the panel shows. */
function reportSections(container: HTMLElement): Element[] {
  return [...container.querySelectorAll('[data-dsh-part="test-report"]')]
}

/** The header row of one folded report. */
function reportHeaderOf(section: Element): HTMLButtonElement {
  const header = section.querySelector('button')
  if (header === null) throw new Error('no report fold header')
  return header as HTMLButtonElement
}

describe('the archive of test results on the card', () => {
  it('user of a retested card finds both the green verdict and the fallen red one, folded', () => {
    // Given a card whose first test fell and whose second one passed
    const task = card({
      status: 'review',
      isolation: mergedIsolation(),
      testResult: passedResult,
      testHistory: [failedResult, passedResult],
    })

    // When the user opens the card
    const container = render(<TaskDetail controller={controllerFake()} task={task} />)
    const sections = reportSections(container)

    // Then both results are on the card: the current one first, the fallen one
    // below it, each folded to one row
    expect(sections).toHaveLength(2)
    expect(sections[0]?.getAttribute('data-tone')).toBe('success')
    expect(sections[1]?.getAttribute('data-tone')).toBe('error')
    expect(reportHeaderOf(sections[0]!).getAttribute('aria-expanded')).toBe('false')
    expect(reportHeaderOf(sections[1]!).getAttribute('aria-expanded')).toBe('false')

    // And the fallen row names its outcome and its red check even while closed
    expect(reportHeaderOf(sections[1]!).textContent).toContain(t('detail.test.outcome.failed'))
    expect(reportHeaderOf(sections[1]!).textContent).toContain('unit')
  })

  it('user opening the archived row finds the detail of that fallen test', () => {
    // Given a card whose current verdict is green and whose archive holds the red one
    const task = card({
      status: 'review',
      isolation: mergedIsolation(),
      testResult: passedResult,
      testHistory: [failedResult, passedResult],
    })

    // When the user opens the archived row
    const container = render(<TaskDetail controller={controllerFake()} task={task} />)
    const archived = reportSections(container)[1]!
    act(() => { reportHeaderOf(archived).click() })

    // Then the detail of the fallen result shows: its attempt and its red check
    expect(archived.querySelector('[data-dsh-part="test-attempt"]')?.textContent).toBe('1')
    expect(archived.querySelector('[data-dsh-part="test-check-failed"]')?.textContent).toContain('the widget does not work')

    // And the current verdict of the card is untouched, still folded
    expect(reportHeaderOf(reportSections(container)[0]!).getAttribute('aria-expanded')).toBe('false')
  })

  it('user of a card sent to rework finds the fallen report still on it', () => {
    // Given a card whose run opened after the rework and cleared the current
    // verdict, leaving only the archive
    const task = card({
      status: 'running',
      testHistory: [failedResult],
    })

    // When the user opens the card
    const container = render(<TaskDetail controller={controllerFake()} task={task} />)
    const sections = reportSections(container)

    // Then the fallen report is still there, folded
    expect(sections).toHaveLength(1)
    expect(sections[0]?.getAttribute('data-tone')).toBe('error')
    expect(reportHeaderOf(sections[0]!).getAttribute('aria-expanded')).toBe('false')
  })

  it('user of a card with no test ever run finds no report row at all', () => {
    // Given a plain card
    // When the user opens the card
    const container = render(<TaskDetail controller={controllerFake()} task={card({ status: 'todo' })} />)

    // Then the panel shows no report rows
    expect(reportSections(container)).toHaveLength(0)
  })

  it('user reads the archive of a card and never finds its current verdict repeated', () => {
    // Given a card whose archive ends with the verdict it also shows
    const task = card({ testResult: passedResult, testHistory: [failedResult, passedResult] })

    // When the panel asks the card for its archive reading
    const listed = archivedTestResults(task)

    // Then the reading of the archive holds only the fallen one
    expect(listed.map(result => result.attempt)).toEqual([1])
  })
})
