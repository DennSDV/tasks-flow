// @vitest-environment jsdom
/**
 * The card's run results in the operator's detail view.
 *
 * The section sits right after the card's description and reads the card's
 * recorded runs: one folded record per run, the record's summary, its steps
 * and its counters, the run's prompt in its own window, and the order the
 * records are listed in.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type RunResultRecord, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** A card that carries the given run results. */
function card(runResults?: RunResultRecord[]): TaskRecord {
  const base = createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1')
  return runResults === undefined ? base : { ...base, runResults }
}

/** One recorded run result. */
function record(overrides: Partial<RunResultRecord> = {}): RunResultRecord {
  return {
    id: 'result-1',
    createdAt: Date.UTC(2026, 0, 2, 10, 0, 0),
    summary: 'the first run did the thing',
    steps: ['read the code', 'write the code'],
    files: ['src/a.ts'],
    commits: ['abc1234'],
    ...overrides,
  }
}

/** A controller that serves a fixed snapshot and does nothing else. */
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
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    openSession: vi.fn(),
    archiveTask: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    isHostBacked: () => false,
  } as unknown as BoardController
}

/** Render a tree and return its container. */
function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The folded region that carries the given title. */
function fold(container: HTMLElement, title: string): HTMLElement {
  const section = [...container.querySelectorAll<HTMLElement>('section[data-dsh-part="form-section"]')]
    .find(candidate => (candidate.querySelector('button')?.textContent ?? '').includes(title))
  if (section === undefined) throw new Error(`no folded region titled ${title}`)
  return section
}

/** The header button of the folded results region. */
function resultsHeader(container: HTMLElement): HTMLButtonElement {
  const header = fold(container, t('detail.runResults')).querySelector('button')
  if (header === null) throw new Error('the results region has no header')
  return header as HTMLButtonElement
}

/** Open the folded results region, the way an operator does. */
function openResults(container: HTMLElement): HTMLElement {
  const header = resultsHeader(container)
  if (header.getAttribute('aria-expanded') !== 'true') {
    act(() => { header.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  }
  return fold(container, t('detail.runResults'))
}

/** The record rows of the open results region, in the order they are listed. */
function recordRows(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-run-result]')]
}

/** The head button of one record row. */
function recordHead(row: HTMLElement): HTMLButtonElement {
  const head = row.querySelector('button')
  if (head === null) throw new Error('the record has no head')
  return head as HTMLButtonElement
}

/** The button carrying the given copy, when the tree carries one. */
function buttonWithText(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => (candidate.textContent ?? '').trim() === label)
}

/** The button carrying the given copy; the tree must carry one. */
function requireButtonWithText(container: HTMLElement, label: string): HTMLButtonElement {
  const button = buttonWithText(container, label)
  if (button === undefined) throw new Error(`no button labeled ${label}`)
  return button
}

/** The button carrying the given accessible label; the tree must carry one. */
function requireButtonWithLabel(container: HTMLElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => candidate.getAttribute('aria-label') === label)
  if (button === undefined) throw new Error(`no button labeled ${label}`)
  return button
}

describe('the run results in the detail view', () => {
  it('operator opening a card reads the results right after the description', () => {
    // Given a card whose description is followed by the results section
    const container = render(<TaskDetail controller={controllerFake()} task={card([record()])} />)

    // When the operator reads the card
    const description = [...container.querySelectorAll<HTMLElement>('section')]
      .find(section => (section.querySelector('h4')?.textContent ?? '') === t('detail.description'))
    const results = fold(container, t('detail.runResults'))

    // Then the results section is the description's next section
    expect(description?.textContent).toContain('desc')
    expect(description?.nextElementSibling).toBe(results)
  })

  it('operator opening a card without results sees an empty state', () => {
    // Given a card that recorded no run result
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the operator opens the results section
    const section = openResults(container)

    // Then the section states that there is nothing recorded yet
    expect(section.textContent).toContain(t('detail.runResults.empty'))
    expect(recordRows(container)).toHaveLength(0)
  })

  it('operator opening a record reads its summary, its steps and its counters', () => {
    // Given a card with one recorded run result
    const container = render(<TaskDetail controller={controllerFake()} task={card([record()])} />)
    openResults(container)

    // When the operator opens that record
    const row = recordRows(container)[0]
    act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the record shows the whole summary, the numbered steps and the counters
    expect(recordHead(row).getAttribute('aria-expanded')).toBe('true')
    expect(row.textContent).toContain('the first run did the thing')
    const steps = [...row.querySelectorAll('ol li')].map(step => step.textContent)
    expect(steps).toEqual(['read the code', 'write the code'])
    expect(row.textContent).toContain(t('detail.runResults.counts', { files: '1', commits: '1' }))
  })

  it('operator closing a record folds its body away again', () => {
    // Given a card with one recorded run result, opened
    const container = render(<TaskDetail controller={controllerFake()} task={card([record()])} />)
    openResults(container)
    const row = recordRows(container)[0]
    act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // When the operator closes the record again
    act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the record reports itself as closed
    expect(recordHead(row).getAttribute('aria-expanded')).toBe('false')
  })

  it('operator with several results reads the newest one first', () => {
    // Given a card with two recorded run results
    const older = record({ id: 'result-old', createdAt: Date.UTC(2026, 0, 1, 10, 0, 0), summary: 'the older run' })
    const newer = record({ id: 'result-new', createdAt: Date.UTC(2026, 0, 3, 10, 0, 0), summary: 'the newer run' })
    const container = render(<TaskDetail controller={controllerFake()} task={card([older, newer])} />)
    openResults(container)

    // When the operator reads the list
    const rows = recordRows(container)

    // Then the newest record comes first
    expect(rows.map(row => row.getAttribute('data-run-result'))).toEqual(['result-new', 'result-old'])
  })

  it('operator switching the order reads the oldest record first', () => {
    // Given a card with two recorded run results
    const older = record({ id: 'result-old', createdAt: Date.UTC(2026, 0, 1, 10, 0, 0), summary: 'the older run' })
    const newer = record({ id: 'result-new', createdAt: Date.UTC(2026, 0, 3, 10, 0, 0), summary: 'the newer run' })
    const container = render(<TaskDetail controller={controllerFake()} task={card([older, newer])} />)
    openResults(container)

    // When the operator asks for the oldest first
    const oldest = requireButtonWithText(container, t('detail.runResults.sort.oldest'))
    act(() => { oldest.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the oldest record comes first
    expect(recordRows(container).map(row => row.getAttribute('data-run-result'))).toEqual(['result-old', 'result-new'])
    expect(oldest.getAttribute('aria-pressed')).toBe('true')
  })

  it('operator with a single result is offered no order switch', () => {
    // Given a card with exactly one recorded run result
    const container = render(<TaskDetail controller={controllerFake()} task={card([record()])} />)

    // When the operator opens the results section
    openResults(container)

    // Then no order switch is offered
    expect(buttonWithText(container, t('detail.runResults.sort.newest'))).toBeUndefined()
    expect(buttonWithText(container, t('detail.runResults.sort.oldest'))).toBeUndefined()
  })

  it('operator opening the run prompt reads the whole prompt in its own window', () => {
    // Given a recorded run result whose prompt has five lines
    const prompt = 'line one\nline two\nline three\nline four\nline five'
    const container = render(<TaskDetail controller={controllerFake()} task={card([record({ prompt })])} />)
    openResults(container)
    const row = recordRows(container)[0]
    act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // When the operator opens the prompt preview
    const preview = requireButtonWithLabel(row, t('detail.runResults.prompt.open'))
    act(() => { preview.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the prompt window shows the whole prompt
    const window = [...container.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(dialog => dialog.getAttribute('aria-label') === t('detail.runResults.prompt'))
    expect(window?.textContent).toContain('line five')
  })

  it('operator hovering the prompt preview reads a longer fragment of it', () => {
    // Given a recorded run result whose prompt has five lines
    const prompt = 'line one\nline two\nline three\nline four\nline five'
    const container = render(<TaskDetail controller={controllerFake()} task={card([record({ prompt })])} />)
    openResults(container)
    const row = recordRows(container)[0]
    act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // When the operator reads the prompt preview and its hover hint
    const preview = requireButtonWithLabel(row, t('detail.runResults.prompt.open'))
    const shown = preview.textContent ?? ''
    const hint = preview.getAttribute('title') ?? ''

    // Then the preview keeps the first lines and the hint shows more of them
    expect(shown).toContain('line one')
    expect(shown).not.toContain('line four')
    expect(hint).toContain('line four')
  })
})
