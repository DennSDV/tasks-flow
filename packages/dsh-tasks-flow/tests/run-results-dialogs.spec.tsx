// @vitest-environment jsdom
/**
 * The windows of a card's run results.
 *
 * A record of a run carries more than the detail panel can hold: the prompt
 * the run was given (tens of kilobytes), the files it changed and the commits
 * it made. Each of those lives in its own window, and what a human is allowed
 * to rewrite - the summary and the steps - lives in the editor, which saves
 * through the board's own action protocol.
 */
import { act, useMemo, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { RunResultTextPatch } from '../src/core/use-cases/task-result.ts'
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

/** One edit the operator made, as the board received it. */
interface RecordedEdit {
  taskId: string
  resultId: string
  patch: RunResultTextPatch
}

/**
 * A controller that serves a fixed snapshot and records the edits it is asked
 * to make; a refused edit answers false, the way the Host refuses one.
 */
function controllerFake(accept: boolean = true): { controller: BoardController; edits: RecordedEdit[] } {
  const edits: RecordedEdit[] = []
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
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    openSession: vi.fn(),
    archiveTask: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    updateRunResult: vi.fn(async (taskId: string, resultId: string, patch: RunResultTextPatch) => {
      edits.push({ taskId, resultId, patch })
      return accept
    }),
    isHostBacked: () => false,
  } as unknown as BoardController
  return { controller, edits }
}

/**
 * The board's own shape: the card lives in the browser's mirror and the
 * controller writes into it, so a saved edit shows up without a reload.
 */
function ResultsBoard({ initial, onEdit }: { initial: TaskRecord; onEdit: (edit: RecordedEdit) => void }) {
  const [task, setTask] = useState(initial)
  const controller = useMemo(() => {
    const fake = controllerFake()
    const inner = fake.controller as unknown as { updateRunResult: (taskId: string, resultId: string, patch: RunResultTextPatch) => Promise<boolean> }
    inner.updateRunResult = async (taskId: string, resultId: string, patch: RunResultTextPatch): Promise<boolean> => {
      const edit = { taskId, resultId, patch }
      onEdit(edit)
      setTask(current => ({
        ...current,
        runResults: current.runResults?.map(entry => entry.id === resultId
          ? { ...entry, summary: patch.summary ?? entry.summary, steps: patch.steps ?? entry.steps }
          : entry),
      }))
      return true
    }
    return fake.controller
  }, [onEdit])
  return <TaskDetail controller={controller} task={task} />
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

/** Open the folded results region, the way an operator does. */
function openResults(container: HTMLElement): HTMLElement {
  const header = fold(container, t('detail.runResults')).querySelector('button')
  if (header === null) throw new Error('the results region has no header')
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

/** The button carrying the given accessible label, when the tree carries one. */
function buttonWithLabel(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => candidate.getAttribute('aria-label') === label)
}

/** The button carrying the given accessible label; the tree must carry one. */
function requireButtonWithLabel(container: HTMLElement, label: string): HTMLButtonElement {
  const button = buttonWithLabel(container, label)
  if (button === undefined) throw new Error(`no button labeled ${label}`)
  return button
}

/** The modal window carrying the given accessible name. */
function windowByLabel(container: HTMLElement, label: string): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .find(dialog => dialog.getAttribute('aria-label') === label)
}

/** Set the value of a text field the way a person typing into it would. */
function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  act(() => {
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Open one record of the results section and return its row. */
function openRecord(container: HTMLElement): HTMLElement {
  openResults(container)
  const row = recordRows(container)[0]
  if (row === undefined) throw new Error('the results section holds no record')
  act(() => { recordHead(row).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  return row
}

describe('the windows of a run result', () => {
  it('operator opening the run prompt reads the whole prompt in its own window', () => {
    // Given a recorded run result whose prompt is far larger than a screenful
    const prompt = Array.from({ length: 400 }, (_, index) => `line ${index} of the prompt`).join('\n')
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ prompt })])} />)
    const row = openRecord(container)

    // When the operator opens the prompt preview
    const preview = requireButtonWithLabel(row, t('detail.runResults.prompt.open'))
    act(() => { preview.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the window carries the whole prompt in a scrollable block
    const window = windowByLabel(container, t('detail.runResults.prompt'))
    const body = window?.querySelector('pre')
    expect(body?.textContent).toBe(prompt)
    expect(body?.textContent).toContain('line 399 of the prompt')
  })

  it('operator opening the prompt heading reads the whole prompt in its own window', () => {
    // Given a recorded run result with a prompt
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ prompt: 'the whole prompt' })])} />)
    const row = openRecord(container)

    // When the operator opens the prompt heading instead of the preview
    const heading = requireButtonWithLabel(row, t('detail.runResults.prompt.openHeading'))
    act(() => { heading.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the prompt window shows the prompt
    const window = windowByLabel(container, t('detail.runResults.prompt'))
    expect(window?.textContent).toContain('the whole prompt')
  })

  it('operator with a run that had a session can open that session from the prompt window', () => {
    // Given a recorded run result that belongs to a session
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ prompt: 'the prompt', sessionId: 'session-7' })])} />)
    const row = openRecord(container)
    const preview = requireButtonWithLabel(row, t('detail.runResults.prompt.open'))
    act(() => { preview.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const window = windowByLabel(container, t('detail.runResults.prompt'))

    // When the operator asks for the session the run happened in
    const open = requireButtonWithText(window as HTMLElement, t('detail.runResults.prompt.openSession'))
    act(() => { open.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board opens that session
    expect(controller.openSession).toHaveBeenCalledWith('session-7')
  })

  it('operator opening the counters reads the changed files and the commits', () => {
    // Given a recorded run result that changed files and made commits
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ files: ['src/a.ts', 'src/b.ts'], commits: ['abc1234'] })])} />)
    const row = openRecord(container)

    // When the operator opens the counters
    const counters = requireButtonWithLabel(row, t('detail.runResults.files.open'))
    act(() => { counters.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the window lists the files and the commits
    const window = windowByLabel(container, t('detail.runResults.filesWindow'))
    expect(window?.textContent).toContain('src/a.ts')
    expect(window?.textContent).toContain('src/b.ts')
    expect(window?.textContent).toContain('abc1234')
  })

  it('operator with a run that touched nothing is offered no counters', () => {
    // Given a recorded run result without files and without commits
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ files: [], commits: [] })])} />)
    const row = openRecord(container)

    // When the operator reads the record
    const counters = buttonWithLabel(row, t('detail.runResults.files.open'))

    // Then the record shows no counters and opens no files window
    expect(counters).toBeUndefined()
    expect(windowByLabel(container, t('detail.runResults.filesWindow'))).toBeUndefined()
  })

  it('operator editing a result rewrites its summary and its steps through the board', async () => {
    // Given a card with one recorded run result
    const edits: RecordedEdit[] = []
    const container = render(<ResultsBoard initial={card([record()])} onEdit={edit => { edits.push(edit) }} />)
    const row = openRecord(container)

    // When the operator opens the editor and rewrites the summary and a step
    act(() => { requireButtonWithText(row, t('detail.runResults.edit')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const editor = windowByLabel(container, t('detail.runResults.edit.title'))
    const summary = editor?.querySelector('textarea')
    if (summary === null || summary === undefined) throw new Error('the editor has no summary field')
    setFieldValue(summary, 'the corrected summary')
    const steps = [...(editor?.querySelectorAll<HTMLInputElement>('ol li input') ?? [])]
    if (steps.length !== 2) throw new Error('the editor does not carry both steps')
    setFieldValue(steps[0] as HTMLInputElement, 'read the code again')
    await act(async () => { requireButtonWithText(editor as HTMLElement, t('edit.save')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board receives the new summary and the new steps
    expect(edits).toHaveLength(1)
    expect(edits[0]?.resultId).toBe('result-1')
    expect(edits[0]?.patch.summary).toBe('the corrected summary')
    expect(edits[0]?.patch.steps).toEqual(['read the code again', 'write the code'])
  })

  it('operator editing a result sees the corrected summary in the list without a reload', async () => {
    // Given a card with one recorded run result
    const container = render(<ResultsBoard initial={card([record()])} onEdit={() => {}} />)
    const row = openRecord(container)

    // When the operator corrects the summary and saves
    act(() => { requireButtonWithText(row, t('detail.runResults.edit')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const editor = windowByLabel(container, t('detail.runResults.edit.title'))
    const summary = editor?.querySelector('textarea')
    if (summary === null || summary === undefined) throw new Error('the editor has no summary field')
    setFieldValue(summary, 'the corrected summary')
    await act(async () => { requireButtonWithText(editor as HTMLElement, t('edit.save')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the record carries the new summary and the editor is gone
    expect(recordRows(container)[0]?.textContent).toContain('the corrected summary')
    expect(windowByLabel(container, t('detail.runResults.edit.title'))).toBeUndefined()
  })

  it('operator whose save is refused is told and keeps the editor open', async () => {
    // Given a board that refuses the edit
    const { controller } = controllerFake(false)
    const container = render(<TaskDetail controller={controller} task={card([record()])} />)
    const row = openRecord(container)
    act(() => { requireButtonWithText(row, t('detail.runResults.edit')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const editor = windowByLabel(container, t('detail.runResults.edit.title'))
    const summary = editor?.querySelector('textarea')
    if (summary === null || summary === undefined) throw new Error('the editor has no summary field')
    setFieldValue(summary, 'the corrected summary')

    // When the operator saves
    await act(async () => { requireButtonWithText(editor as HTMLElement, t('edit.save')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the editor stays open and says the board refused the change
    expect(windowByLabel(container, t('detail.runResults.edit.title'))?.textContent)
      .toContain(t('detail.runResults.edit.refused'))
  })

  it('operator editing a result reorders and removes its steps', async () => {
    // Given a card with one recorded run result that lists two steps
    const edits: RecordedEdit[] = []
    const container = render(<ResultsBoard initial={card([record()])} onEdit={edit => { edits.push(edit) }} />)
    const row = openRecord(container)
    act(() => { requireButtonWithText(row, t('detail.runResults.edit')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const editor = windowByLabel(container, t('detail.runResults.edit.title'))

    // When the operator moves the second step up and saves
    act(() => { requireButtonWithLabel(editor as HTMLElement, t('detail.runResults.edit.moveStepUp', { index: '2' })).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => { requireButtonWithText(editor as HTMLElement, t('edit.save')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board receives the steps in their new order
    expect(edits[0]?.patch.steps).toEqual(['write the code', 'read the code'])
  })

  it('operator editing a result cannot rewrite the prompt the run was given', () => {
    // Given a card with one recorded run result that carries a prompt
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card([record({ prompt: 'the prompt of the run' })])} />)
    const row = openRecord(container)

    // When the operator opens the editor
    act(() => { requireButtonWithText(row, t('detail.runResults.edit')).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const editor = windowByLabel(container, t('detail.runResults.edit.title'))

    // Then the prompt is shown as text, and the only editable fields are the summary and the steps
    expect(editor?.textContent).toContain('the prompt of the run')
    expect(editor?.querySelectorAll('textarea')).toHaveLength(1)
    expect(editor?.querySelectorAll('ol li input')).toHaveLength(2)
    expect(editor?.querySelector('pre')?.textContent).toContain('the prompt of the run')
  })

  it('operator on an archived card is offered no edit control', () => {
    // Given an archived card that carries a recorded run result
    const { controller } = controllerFake()
    const archived = { ...card([record()]), archivedAt: Date.UTC(2026, 0, 3, 10, 0, 0) }
    const container = render(<TaskDetail controller={controller} task={archived} />)
    const row = openRecord(container)

    // When the operator reads the record
    const edit = buttonWithText(row, t('detail.runResults.edit'))

    // Then the record offers no way to edit it
    expect(edit).toBeUndefined()
  })
})
