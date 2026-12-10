// @vitest-environment jsdom
/**
 * The compact view of a card's results.
 *
 * A reader of a card comes for three things and must find all three without a
 * click: the outcome of the last run, the questions that wait for a decision,
 * and the history of the runs — one line per run. The board tile carries a
 * counter of the open questions, computed on the spot, and an archived card
 * stays a document to read: it offers no control that would change it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { TaskCard } from '../src/client/board/TaskCard.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type CardOpenQuestion, type RunResultRecord, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** A card that carries the given run results and open questions. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'),
    ...overrides,
  }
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

/** One open question of the card. */
function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'Does the flag need a default?',
    raisedAt: Date.UTC(2026, 0, 2, 10, 0, 0),
    status: 'open',
    ...overrides,
  }
}

/** A controller that serves a fixed snapshot and records what it is asked to do. */
function controllerFake(tasks: TaskRecord[] = []): { controller: BoardController; resolved: string[][]; escalated: string[][] } {
  const resolved: string[][] = []
  const escalated: string[][] = []
  const snapshot: ControllerSnapshot = {
    tasks,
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
    resolveOpenQuestion: vi.fn(async (taskId: string, questionId: string) => {
      resolved.push([taskId, questionId])
      return true
    }),
    escalateOpenQuestion: vi.fn(async (taskId: string, questionId: string, type: string) => {
      escalated.push([taskId, questionId, type])
      return true
    }),
    isHostBacked: () => false,
  } as unknown as BoardController
  return { controller, resolved, escalated }
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The results section of the detail view. */
function resultsSection(container: HTMLElement): HTMLElement {
  const section = container.querySelector<HTMLElement>('[data-run-results]')
  if (section === null) throw new Error('the detail view has no results section')
  return section
}

/** The outcome block of the results section. */
function outcomeBlock(container: HTMLElement): HTMLElement {
  const block = container.querySelector<HTMLElement>('[data-run-outcome]')
  if (block === null) throw new Error('the results section has no outcome block')
  return block
}

/** The block of the questions that wait for a decision. */
function questionBlock(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-run-questions]')
}

/** The questions of the card, as the detail view lists them. */
function questionRows(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-run-question]')]
}

/** The history rows of the results section. */
function historyRows(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-run-result]')]
}

describe('the outcome of the last run', () => {
  it('operator opening a card reads the outcome of its last run right away', () => {
    // Given a card whose last run wrote a short outcome
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ runResults: [record({ result: 'the API is ready' })] })}
    />)

    // When the operator reads the card
    // Then the outcome block shows that outcome without any click
    const outcome = outcomeBlock(container)
    expect(outcome.textContent).toContain('the API is ready')
    expect(outcome.textContent).toContain(t('detail.runResults.outcome'))
  })

  it('operator reading an old record sees the first line of its report', () => {
    // Given a card whose only record predates the short outcome
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ runResults: [record({ summary: 'the API is ready\nthe edge cases are not covered' })] })}
    />)

    // When the operator reads the card
    // Then the outcome block falls back to the first line of the report
    const outcome = outcomeBlock(container)
    expect(outcome.textContent).toContain('the API is ready')
    expect(outcome.textContent).not.toContain('the edge cases are not covered')
  })

  it('operator opening a card that never ran reads an empty outcome', () => {
    // Given a card without any recorded run
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card()} />)

    // When the operator reads the card
    // Then the outcome block says that there is nothing yet
    expect(outcomeBlock(container).textContent).toContain(t('detail.runResults.outcome.empty'))
  })
})

describe('the open questions of the card', () => {
  it('operator opening a card sees its open questions outside the history', () => {
    // Given a card whose run left a question for a person
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question()] })}
    />)

    // When the operator reads the card
    // Then the questions are visible in their own block, marked as waiting
    const block = questionBlock(container)
    expect(block?.getAttribute('data-count')).toBe('1')
    expect(block?.textContent).toContain('Does the flag need a default?')
    expect(block?.textContent).toContain(t('detail.runResults.question.mark'))
  })

  it('operator closing a question asks the board to close it', async () => {
    // Given a card with one open question
    const { controller, resolved } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator closes the question
    const close = container.querySelector<HTMLButtonElement>('[data-run-question-resolve="question-1"]')
    if (close === null) throw new Error('the question has no close button')
    await act(async () => { close.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board is asked to close that question of that card
    expect(resolved).toEqual([['t1', 'question-1']])
  })

  it('operator reading a card with a closed question does not see it as open', () => {
    // Given a card whose question was already closed
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved' })] })}
    />)

    // When the operator reads the card
    // Then the question block is gone
    expect(questionBlock(container)).toBeNull()
  })

  it('operator escalating a question opens the window that asks for the kind of the new card', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks to escalate the question
    const escalate = container.querySelector<HTMLButtonElement>('[data-run-question-escalate="question-1"]')
    if (escalate === null) throw new Error('the question has no escalate button')
    await act(async () => { escalate.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the window offers the three kinds a question may become
    const kinds = [...document.body.querySelectorAll<HTMLElement>('[data-run-escalate-kind]')]
    expect(kinds.map(kind => kind.getAttribute('data-run-escalate-kind'))).toEqual(['task', 'bug', 'feature'])
    // And the task kind is marked as the one with no place: this card hangs
    // under no feature
    expect(kinds[0]?.getAttribute('data-available')).toBe('false')
  })

  it('operator choosing the kind of the new card asks the board to escalate the question into it', async () => {
    // Given a card with one open question
    const { controller, escalated } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks to escalate the question
    const escalate = container.querySelector<HTMLButtonElement>('[data-run-question-escalate="question-1"]')
    if (escalate === null) throw new Error('the question has no escalate button')
    await act(async () => { escalate.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // And picks the kind of the card the question becomes
    const kind = document.body.querySelector<HTMLButtonElement>('[data-run-escalate-kind="bug"]')
    if (kind === null) throw new Error('the window offers no defect kind')
    await act(async () => { kind.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // And confirms it
    const submit = document.body.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (submit === null) throw new Error('the window has no submit button')
    await act(async () => { submit.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board is asked to escalate that question of that card into that kind
    expect(escalated).toEqual([['t1', 'question-1', 'bug']])
  })

  it('operator reading an archived card finds no control that would change it', () => {
    // Given an archived card with an open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ archivedAt: Date.UTC(2026, 0, 3, 10, 0, 0), openQuestions: [question()] })}
    />)

    // When the operator reads the card
    // Then the question is still shown, but nothing can be closed or escalated
    expect(questionBlock(container)?.textContent).toContain('Does the flag need a default?')
    expect(container.querySelector('[data-run-question-resolve]')).toBeNull()
    expect(container.querySelector('[data-run-question-escalate]')).toBeNull()
  })

  it('operator reading an archived card finds no editor for the recorded result', () => {
    // Given an archived card with a recorded run
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ archivedAt: Date.UTC(2026, 0, 3, 10, 0, 0), runResults: [record()] })}
    />)

    // When the operator opens the record
    const row = historyRows(container)[0]
    act(() => { row.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the record offers no edit control
    expect(row.textContent).not.toContain(t('detail.runResults.edit'))
  })
})

describe('the history of the runs', () => {
  it('operator reading a run sees one line with its time, its outcome and its counters', () => {
    // Given a card whose run left a question, changed a file and made a commit
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        runResults: [record({
          result: 'the API is ready',
          raisedQuestions: ['Does the flag need a default?'],
        })],
      })}
    />)

    // When the operator reads the history
    const head = historyRows(container)[0].querySelector('button')

    // Then the line carries the outcome and the counters of the run
    expect(head?.textContent).toContain('the API is ready')
    expect(head?.textContent).toContain(t('detail.runResults.row.questions', { count: '1' }))
    expect(head?.textContent).toContain(t('detail.runResults.row.files', { count: '1' }))
    expect(head?.textContent).toContain(t('detail.runResults.row.commits', { count: '1' }))
  })

  it('operator opening a run reads its steps behind the click', () => {
    // Given a card with one recorded run
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ runResults: [record()] })} />)

    // When the operator opens the run
    const row = historyRows(container)[0]
    act(() => { row.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the steps are in the open body, not in the line
    const steps = [...row.querySelectorAll('ol li')].map(step => step.textContent)
    expect(steps).toEqual(['read the code', 'write the code'])
  })

  it('operator opening an old run reads the whole report behind the click', () => {
    // Given a card whose only record predates the short outcome
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ runResults: [record({ summary: 'the API is ready\nthe edge cases are not covered' })] })}
    />)

    // When the operator opens the run
    const row = historyRows(container)[0]
    act(() => { row.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the whole report is in the open body, not only its first line
    const report = row.querySelector('[data-run-report]')
    expect(report?.textContent).toContain('the edge cases are not covered')
  })
})

describe('the expectation of the card', () => {
  it('operator reading a card finds its expectation beside the outcome', () => {
    // Given a card that states what it expects
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ expectedResult: 'The button turns green' })}
    />)

    // When the operator reads the results section
    const section = resultsSection(container)

    // Then the expectation is a part of it
    const expectation = section.querySelector('[data-dsh-part="expected-result"]')
    expect(expectation?.textContent).toContain('The button turns green')
  })
})

describe('the open questions on the board tile', () => {
  it('operator scanning the board sees the counter of the open questions', () => {
    // Given a card with two open questions and one closed one
    const { controller } = controllerFake()
    const container = render(
      <TaskCard
        task={card({
          openQuestions: [
            question({ id: 'q1' }),
            question({ id: 'q2' }),
            question({ id: 'q3', status: 'resolved' }),
          ],
        })}
        controller={controller}
        pending={false}
        onClick={() => {}}
      />,
    )

    // When the operator reads the tile
    const counter = container.querySelector<HTMLElement>('[data-open-questions]')

    // Then the counter names the questions that still wait
    expect(counter?.getAttribute('data-open-questions')).toBe('2')
    expect(counter?.textContent).toContain('2')
  })

  it('operator scanning the board sees no counter on a card without open questions', () => {
    // Given a card whose questions are all closed
    const { controller } = controllerFake()
    const container = render(
      <TaskCard
        task={card({ openQuestions: [question({ status: 'resolved' })] })}
        controller={controller}
        pending={false}
        onClick={() => {}}
      />,
    )

    // When the operator reads the tile
    // Then there is no counter
    expect(container.querySelector('[data-open-questions]')).toBeNull()
  })
})
