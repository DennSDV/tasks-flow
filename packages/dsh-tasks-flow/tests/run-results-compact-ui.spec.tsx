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
    number: 1,
    kind: 'decision',
    entries: [],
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
    escalateOpenQuestion: vi.fn(async (taskId: string, questionId: string, type: string, words?: string) => {
      escalated.push([taskId, questionId, type, words ?? ''])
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

  it('operator reading a card with only closed questions reads them as one folded line', () => {
    // Given a card whose only question was already closed
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved' })] })}
    />)

    // When the operator reads the card
    // Then the question stays on the card, folded, and the head names the total
    const block = questionBlock(container)
    expect(block?.getAttribute('data-count')).toBe('1')
    expect(block?.getAttribute('data-open')).toBe('0')
    const fold = block?.querySelector<HTMLElement>('[data-dsh-part="form-section"]')
    expect(fold?.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false')
    // And the folded head says how many questions the card went through and how
    // many of them are closed
    const head = fold?.textContent ?? ''
    expect(head).toContain(t('detail.runResults.questions'))
    expect(head).toContain(t('detail.runResults.questions.summary.total.one', { count: '1' }))
    expect(head).toContain(t('detail.runResults.questions.summary.resolved', { count: '1' }))
    // And the closed row is not painted until the fold is opened
    expect(questionRows(container)).toEqual([])
  })

  it('operator opening the fold of closed questions reads what was asked and how it ended', () => {
    // Given a card whose question was closed
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved' })] })}
    />)

    // When the operator opens the folded part
    const header = questionBlock(container)?.querySelector<HTMLButtonElement>('[aria-expanded]')
    act(() => { header?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the question is there, wearing its closed state and offering no action
    const rows = questionRows(container)
    expect(rows.map(row => row.getAttribute('data-state'))).toEqual(['resolved'])
    expect(rows[0]?.textContent).toContain('Does the flag need a default?')
    expect(rows[0]?.textContent).toContain(t('detail.runResults.question.resolved'))
    expect(container.querySelector('[data-run-question-resolve]')).toBeNull()
  })

  it('operator reading a card with open and closed questions sees the open ones first', () => {
    // Given a card with one waiting question and two answered ones
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [
          question({ id: 'q-open' }),
          question({ id: 'q-closed', status: 'resolved' }),
          question({ id: 'q-escalated', status: 'escalated' }),
        ],
      })}
    />)

    // When the operator reads the card
    const block = questionBlock(container)
    const rows = questionRows(container)

    // Then only the waiting one is painted, and it is painted in full
    expect(block?.getAttribute('data-count')).toBe('3')
    expect(block?.getAttribute('data-open')).toBe('1')
    expect(rows.map(row => row.getAttribute('data-state'))).toEqual(['open'])
    // And the answered ones fold away under it, the head naming what it holds
    const fold = block?.querySelector<HTMLElement>('[data-dsh-part="form-section"]')
    expect(fold?.textContent).toContain(t('detail.runResults.questions.settled'))
    expect(fold?.textContent).toContain(t('detail.runResults.questions.summary.total.few', { count: '2' }))
    expect(fold?.textContent).toContain(t('detail.runResults.questions.summary.resolved', { count: '1' }))
    expect(fold?.textContent).toContain(t('detail.runResults.questions.summary.escalated', { count: '1' }))
  })

  it('operator reading a card whose questions are all escalated reads the breakdown of the card', () => {
    // Given a card whose questions all became cards of their own
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [
          question({ id: 'q1', status: 'escalated' }),
          question({ id: 'q2', status: 'escalated' }),
        ],
      })}
    />)

    // When the operator reads the card
    const head = questionBlock(container)?.textContent ?? ''

    // Then the folded line names the total and the escalation, and never a
    // state the card has no question in
    expect(head).toContain(t('detail.runResults.questions.summary.total.few', { count: '2' }))
    expect(head).toContain(t('detail.runResults.questions.summary.escalated', { count: '2' }))
    expect(head).not.toContain(t('detail.runResults.questions.summary.resolved', { count: '0' }))
  })

  it('operator escalating a question opens the window that asks for the kind of the new card', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks to escalate the question
    const escalate = container.querySelector<HTMLButtonElement>('[data-run-question-escalate="question-1"]')
    if (escalate === null) throw new Error('the question has no escalate button')
    await act(async () => { escalate.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the window offers the four kinds a question may become
    const kinds = [...document.body.querySelectorAll<HTMLElement>('[data-run-escalate-kind]')]
    expect(kinds.map(kind => kind.getAttribute('data-run-escalate-kind'))).toEqual(['task', 'bug', 'feature', 'research'])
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
    expect(escalated).toEqual([['t1', 'question-1', 'bug', '']])
  })

  it('operator writing their own words hands them to the board with the kind', async () => {
    // Given a card with one open question
    const { controller, escalated } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks to escalate the question
    const escalate = container.querySelector<HTMLButtonElement>('[data-run-question-escalate="question-1"]')
    if (escalate === null) throw new Error('the question has no escalate button')
    await act(async () => { escalate.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // And writes their own words into the window
    const words = document.body.querySelector<HTMLTextAreaElement>('[data-run-escalate-words]')
    if (words === null) throw new Error('the window asks for no words of the operator')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(words, 'decide which format the board prints')
      words.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // And confirms it
    const submit = document.body.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (submit === null) throw new Error('the window has no submit button')
    await act(async () => { submit.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board is asked to escalate with those words
    // (the card hangs under no feature, so the window starts with a defect)
    expect(escalated).toEqual([['t1', 'question-1', 'bug', 'decide which format the board prints']])
  })

  it('operator choosing the research kind asks the board to escalate the question into it', async () => {
    // Given a card with one open question
    const { controller, escalated } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks to escalate the question
    const escalate = container.querySelector<HTMLButtonElement>('[data-run-question-escalate="question-1"]')
    if (escalate === null) throw new Error('the question has no escalate button')
    await act(async () => { escalate.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // And picks the research kind: the question needs to be studied first
    const kind = document.body.querySelector<HTMLButtonElement>('[data-run-escalate-kind="research"]')
    if (kind === null) throw new Error('the window offers no research kind')
    expect(kind.disabled).toBe(false)
    await act(async () => { kind.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // And confirms it
    const submit = document.body.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (submit === null) throw new Error('the window has no submit button')
    await act(async () => { submit.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    // Then the board is asked to escalate that question of that card into a research card
    expect(escalated).toEqual([['t1', 'question-1', 'research', '']])
  })

  it('operator reading an escalated question sees a short link to the card that took it over', () => {
    // Given a card whose question became a card with a very long title
    const longTitle = 'decide which report format the board prints and which one it keeps for the archive'
    const escalatedCard = { ...card({ id: 't2', title: longTitle, number: 42 }) }
    const { controller } = controllerFake([escalatedCard])
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'escalated', escalatedCardId: 't2' })] })}
    />)

    // When the operator opens the folded part and reads the question
    const header = questionBlock(container)?.querySelector<HTMLButtonElement>('[aria-expanded]')
    act(() => { header?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const link = container.querySelector<HTMLButtonElement>('[data-run-escalated-card="t2"]')
    if (link === null) throw new Error('the escalated question has no link to its card')

    // Then the link names the card by its number and a short head of its title
    expect(link.textContent).toContain('#42')
    expect(link.textContent).not.toContain(longTitle)
    expect(link.textContent).toContain('…')
    // And the whole title stays on the link itself
    expect(link.getAttribute('title')).toBe(`#42 ${longTitle}`)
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
    controllerFake()
    const container = render(
      <TaskCard
        task={card({
          openQuestions: [
            question({ id: 'q1' }),
            question({ id: 'q2' }),
            question({ id: 'q3', status: 'resolved' }),
          ],
        })}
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

  it('operator scanning the board sees the stamp of a card whose questions are all answered', () => {
    // Given a card whose only question is closed and carries a comment of the operator
    controllerFake()
    const container = render(
      <TaskCard
        task={card({
          openQuestions: [question({
            status: 'resolved',
            entries: [{ id: 'e1', at: Date.UTC(2026, 0, 2, 11, 0, 0), kind: 'comment', author: 'operator', text: 'Keep the operator default.' }],
          })],
        })}
        pending={false}
        onClick={() => {}}
      />,
    )

    // When the operator reads the tile
    // Then there is no counter of waiting questions
    expect(container.querySelector('[data-open-questions]')).toBeNull()
    // And the tile still says the card went through a question, and that the
    // question is answered
    const stamp = container.querySelector<HTMLElement>('[data-settled-questions]')
    expect(stamp?.getAttribute('data-settled-questions')).toBe('1')
    expect(stamp?.textContent).toContain('1')
    expect(stamp?.getAttribute('title')).toBe(t('card.questions.settled.hint'))
  })

  it('operator scanning the board sees no question mark on a card that never asked anything', () => {
    // Given a card whose runs left no question behind
    controllerFake()
    const container = render(
      <TaskCard task={card()} pending={false} onClick={() => {}} />,
    )

    // When the operator reads the tile
    // Then neither the counter nor the stamp is there
    expect(container.querySelector('[data-open-questions]')).toBeNull()
    expect(container.querySelector('[data-settled-questions]')).toBeNull()
  })

  it('operator reading the label of a settled card hears that its questions are answered', () => {
    // Given a card whose only question is closed after the operator saved a decision
    controllerFake()
    const container = render(
      <TaskCard
        task={card({
          openQuestions: [question({
            status: 'resolved',
            entries: [{ id: 'e1', at: Date.UTC(2026, 0, 2, 11, 0, 0), kind: 'decision', author: 'operator', text: 'One module stays.' }],
          })],
        })}
        pending={false}
        onClick={() => {}}
      />,
    )

    // When the operator reads the tile
    const open = container.querySelector<HTMLElement>('[data-dsh-part="card-open"]')

    // Then its accessible name names the settled questions instead of a count
    // of questions that would make the card sound like it still waits
    expect(open?.getAttribute('aria-label')).toContain(t('card.questions.settled', { count: '1' }))
    expect(open?.getAttribute('aria-label')).not.toContain(t('card.questions', { count: '0' }))
  })
})
