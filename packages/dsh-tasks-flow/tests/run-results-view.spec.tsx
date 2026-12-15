// @vitest-environment jsdom
/**
 * The open questions of a card, as the operator meets them.
 *
 * A question that waits for a decision is the one thing on a card that the
 * person at the board has to do something about, so its row carries everything
 * needed to decide and everything needed to find it again: the address of the
 * question (`#<card>/<question>`), the kind the model advises, the mark of a
 * decision the person made, the escalations the question went through, the
 * history of what was said about it, and the actions its state allows.
 *
 * The actions are five for a question that waits — explain it, escalate it in
 * a session, escalate it into a card, comment on it, close it — and two for a
 * question that no longer waits: reopen it and comment on it. Once the
 * explanation of a waiting question has arrived, its Explain action is replaced
 * in place by Show explanation; no second button is added under the row.
 *
 * Each action that needs words opens a dialog of its own, and the dialogs are
 * windows above the card: they take the keyboard, they close on Escape, and
 * they say what the write does before it is made.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type CardOpenQuestion, type QuestionEntry, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** A card that carries the given open questions. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'),
    number: 208,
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
    number: 3,
    kind: 'decision',
    entries: [],
    ...overrides,
  }
}

/** One entry of the history of a question. */
function entry(overrides: Partial<QuestionEntry> = {}): QuestionEntry {
  return {
    id: 'entry-1',
    at: Date.UTC(2026, 0, 2, 11, 0, 0),
    kind: 'comment',
    author: 'operator',
    text: 'the flag needs no default',
    ...overrides,
  }
}

/** One continuation the board was asked for. */
interface Continuation {
  taskId: string
  questionId: string
  intent: string
  route: string
  words: string
  gates: Record<string, unknown>
}

/** One escalation the board was asked for. */
interface Escalation {
  taskId: string
  questionId: string
  type: string
  words: string
  gates: Record<string, unknown>
}

/** One comment the board was asked for. */
interface Comment {
  taskId: string
  questionId: string
  text: string
  decision: boolean
  linksExplanation?: string
}

/**
 * A controller that serves a fixed snapshot and records what it is asked to do.
 */
function controllerFake(tasks: TaskRecord[] = []): {
  controller: BoardController
  continued: Continuation[]
  escalated: Escalation[]
  commented: Comment[]
  reopened: string[][]
  resolved: string[][]
  deleted: string[][]
  promoted: string[][]
} {
  const continued: Continuation[] = []
  const escalated: Escalation[] = []
  const commented: Comment[] = []
  const reopened: string[][] = []
  const resolved: string[][] = []
  const deleted: string[][] = []
  const promoted: string[][] = []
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
    reopenOpenQuestion: vi.fn(async (taskId: string, questionId: string) => {
      reopened.push([taskId, questionId])
      return true
    }),
    deleteOpenQuestionExplanation: vi.fn(async (taskId: string, questionId: string) => {
      deleted.push([taskId, questionId])
      return true
    }),
    replaceQuestionWithExplanation: vi.fn(async (taskId: string, questionId: string) => {
      promoted.push([taskId, questionId])
      return true
    }),
    commentOpenQuestion: vi.fn(async (taskId: string, questionId: string, text: string, decision = false, linksExplanation?: string) => {
      commented.push({ taskId, questionId, text, decision, ...(linksExplanation === undefined ? {} : { linksExplanation }) })
      return true
    }),
    escalateOpenQuestion: vi.fn(async (taskId: string, questionId: string, type: string, words?: string, gates: Record<string, unknown> = {}) => {
      escalated.push({ taskId, questionId, type, words: words ?? '', gates })
      return true
    }),
    continueOpenQuestion: vi.fn(async (
      taskId: string,
      questionId: string,
      intent: string,
      route: string,
      words?: string,
      gates: Record<string, unknown> = {},
    ) => {
      continued.push({ taskId, questionId, intent, route, words: words ?? '', gates })
      return true
    }),
    isHostBacked: () => true,
  } as unknown as BoardController
  return { controller, continued, escalated, commented, reopened, resolved, deleted, promoted }
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The row of one question. */
function questionRow(container: HTMLElement, id = 'question-1'): HTMLElement {
  const row = container.querySelector<HTMLElement>(`[data-run-question="${id}"]`)
  if (row === null) throw new Error('the card shows no such question')
  return row
}

/** The button carrying the given test anchor. */
function buttonBy(container: HTMLElement, selector: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(selector)
  if (button === null) throw new Error(`no control matches ${selector}`)
  return button
}

/** The dialog carrying the given accessible name, in the document. */
function dialogByLabel(label: string): HTMLElement | undefined {
  return [...document.body.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .find(dialog => dialog.getAttribute('aria-label') === label)
}

/** Press a control the way a person would. */
async function press(control: HTMLElement): Promise<void> {
  await act(async () => { control.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** Set the value of a text field the way a person typing into it would. */
function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  act(() => {
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** The labels of the actions a question row carries. */
function actionLabels(row: HTMLElement): string[] {
  const actions = row.querySelector<HTMLElement>('[data-run-question-actions]')
  if (actions === null) return []
  return [...actions.querySelectorAll<HTMLButtonElement>('button')]
    .map(button => (button.textContent ?? '').trim())
}

/** The button carrying the given copy, when the tree carries one. */
function buttonWithText(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => (candidate.textContent ?? '').includes(label))
}

/** Open the fold that holds the questions which no longer wait. */
async function openSettledFold(container: HTMLElement): Promise<void> {
  const head = buttonWithText(container, t('detail.runResults.questions.settled'))
    ?? buttonWithText(container, t('detail.runResults.questions'))
  if (head === undefined) throw new Error('the card has no fold of the answered questions')
  await press(head)
}

describe('the row of an open question', () => {
  it('operator reads the question by the address of the card and of the question', () => {
    // Given a card numbered 208 that carries one open question numbered 3
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the row names the question by the card and by its own number
    const address = row.querySelector('[data-run-question-number]')
    expect(address?.textContent).toBe('#208/3')
  })

  it('operator following the address of the question brings the question into view', async () => {
    // Given a card that carries one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)
    const scrolled: Element[] = []
    const original = (Element.prototype as unknown as { scrollIntoView?: () => void }).scrollIntoView
    ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this)
    }

    // When the operator follows the address of the question
    await press(buttonBy(container, '[data-run-question-number="question-1"]'))

    // Then the question itself is what was brought into view
    ;(Element.prototype as unknown as { scrollIntoView?: () => void }).scrollIntoView = original
    expect(scrolled.map(element => element.getAttribute('data-run-question'))).toContain('question-1')
  })

  it('operator reads the kind the model advises on the question', () => {
    // Given a card whose question asks for a decision
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ kind: 'decision' })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the row carries the advisory mark of that kind
    const kind = row.querySelector('[data-kind="decision"]')
    expect(kind?.textContent).toBe(t('detail.runResults.question.kind.decision'))
  })

  it('operator sees the mark of a decision the person made', () => {
    // Given a card whose question carries a decision of the operator
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'decision' })] })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the row carries the mark of an architectural decision
    expect(row.querySelector('[data-run-question-decision]')?.textContent)
      .toBe(t('detail.runResults.question.decision'))
  })

  it('operator sees no decision mark on a question nobody decided on', () => {
    // Given a card whose question carries only a comment of the operator
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry()] })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then no decision mark is on the row
    expect(row.querySelectorAll('[data-run-question-decision]')).toHaveLength(0)
  })

  it('operator reads the history of the question under a fold', () => {
    // Given a card whose question carries one comment
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry()] })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the history is there, folded, and it names what was said
    expect(row.textContent).toContain(t('detail.runResults.question.history.count', { count: '1' }))
    expect(row.textContent).toContain(t('detail.runResults.question.history'))
  })

  it('operator opening the history of the question reads what was said about it', async () => {
    // Given a card whose question carries one comment
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry()] })] })}
    />)

    // When the operator opens the history of the question
    const row = questionRow(container)
    const fold = buttonWithText(row, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question has no history')
    await press(fold)

    // Then the entry is there, with its kind and its author
    const history = row.querySelector('[data-run-question-history="question-1"]')
    expect(history?.textContent).toContain('the flag needs no default')
    expect(history?.querySelector('[data-run-question-entry-kind="comment"]')?.textContent)
      .toBe(t('detail.runResults.question.entry.comment'))
    expect(history?.querySelector('[data-run-question-entry-author="operator"]')?.textContent)
      .toBe(t('detail.runResults.question.author.operator'))
  })

  it('operator reads the comments of the question before its actions', async () => {
    // Given a card whose question carries one comment
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry()] })] })}
    />)

    // When the operator reads the question and opens the history
    const row = questionRow(container)
    const fold = buttonWithText(row, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question has no history')
    await press(fold)
    const history = row.querySelector<HTMLElement>('[data-run-question-history="question-1"]')
    const actions = row.querySelector<HTMLElement>('[data-run-question-actions="question-1"]')
    const head = row.firstElementChild as HTMLElement

    // Then the comments sit right after the text and above the buttons
    if (history === null || actions === null) throw new Error('the row has no history block or no actions')
    expect((head.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)
    expect((history.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)
  })

  it('operator reads a question without comments as one piece of text and actions', () => {
    // Given a card whose question carries no comment at all
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator reads the question
    const row = questionRow(container)
    const head = row.firstElementChild as HTMLElement
    const actions = row.querySelector<HTMLElement>('[data-run-question-actions="question-1"]')

    // Then there is no history block, and the buttons still follow the text
    expect(row.querySelector('[data-run-question-history]')).toBeNull()
    if (actions === null) throw new Error('the row has no actions')
    expect(head.textContent).toContain('Does the flag need a default?')
    expect((head.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)
  })
})

describe('the actions of a question', () => {
  it('operator reads five actions on a question that waits', () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the question carries the five actions its state allows
    expect(actionLabels(row)).toEqual([
      t('detail.runResults.question.explain'),
      t('detail.runResults.question.escalateInSession'),
      t('detail.runResults.question.escalate'),
      t('detail.runResults.question.comment'),
      t('detail.runResults.question.resolve'),
    ])
  })

  it('operator reads a reopening and a comment on a question that no longer waits', async () => {
    // Given a card whose question was closed
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved' })] })}
    />)

    // When the operator opens the fold of the answered questions and reads the question
    await openSettledFold(container)
    const row = questionRow(container)

    // Then the row carries the two actions that still make sense
    expect(actionLabels(row)).toEqual([
      t('detail.runResults.question.comment'),
      t('detail.runResults.question.reopen'),
    ])
  })

  it('operator reopening a question asks the board to return it to the open list', async () => {
    // Given a card whose question was closed
    const { controller, reopened } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved' })] })}
    />)

    // When the operator reopens the question
    await openSettledFold(container)
    await press(buttonBy(container, '[data-run-question-reopen="question-1"]'))

    // Then the board is asked to return that question to the open list
    expect(reopened).toEqual([['t1', 'question-1']])
  })
})

describe('the dialog of the explanation', () => {
  it('operator asking for an explanation is asked what to clarify and offered the two routes', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks for an explanation
    await press(buttonBy(container, '[data-run-question-explain="question-1"]'))

    // Then the dialog asks what to clarify and offers both routes
    const dialog = dialogByLabel(t('detail.runResults.question.explain.title'))
    expect(dialog?.querySelector('[data-run-question-explain-words]')?.tagName).toBe('TEXTAREA')
    expect(dialog?.querySelectorAll('[data-run-question-explain-route="reuse"]')).toHaveLength(1)
    expect(dialog?.querySelectorAll('[data-run-question-explain-route="new"]')).toHaveLength(1)
  })

  it('operator asking for an explanation is offered no gate', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks for an explanation
    await press(buttonBy(container, '[data-run-question-explain="question-1"]'))

    // Then the dialog carries no gate: an explanation is judged by nobody
    const dialog = dialogByLabel(t('detail.runResults.question.explain.title'))
    expect(dialog?.querySelectorAll('[data-run-question-gates]')).toHaveLength(0)
  })

  it('operator asking for an explanation in a new conversation gives the words and the route to the board', async () => {
    // Given a card with one open question
    const { controller, continued } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator asks for an explanation in a new conversation
    await press(buttonBy(container, '[data-run-question-explain="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.explain.title'))
    if (dialog === undefined) throw new Error('the dialog of the explanation is not open')
    const words = dialog.querySelector<HTMLTextAreaElement>('[data-run-question-explain-words]')
    if (words === undefined || words === null) throw new Error('the dialog has no words field')
    setFieldValue(words, 'explain the flag in simple words')
    await press(buttonBy(dialog, '[data-run-question-explain-route="new"]'))

    // Then the board is asked for an explanation in that route
    expect(continued).toHaveLength(1)
    expect(continued[0]?.intent).toBe('explain')
    expect(continued[0]?.route).toBe('new')
    expect(continued[0]?.words).toBe('explain the flag in simple words')
  })
})

describe('the dialog of the escalation into a session', () => {
  it('operator escalating a question without an instruction is refused', async () => {
    // Given a card with one open question
    const { controller, continued } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator escalates the question without saying what to do
    await press(buttonBy(container, '[data-run-question-session="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.session.title'))
    if (dialog === undefined) throw new Error('the dialog of the escalation is not open')
    await press(buttonBy(dialog, '[data-run-question-session-route="new"]'))

    // Then the board is asked for nothing and the dialog says why
    expect(continued).toHaveLength(0)
    expect(dialogByLabel(t('detail.runResults.question.session.title'))?.textContent)
      .toContain(t('detail.runResults.question.session.instructionRequired'))
  })

  it('operator escalating a question with an instruction gives the words and the route to the board', async () => {
    // Given a card with one open question
    const { controller, continued } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator escalates the question with an instruction
    await press(buttonBy(container, '[data-run-question-session="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.session.title'))
    if (dialog === undefined) throw new Error('the dialog of the escalation is not open')
    const words = dialog.querySelector<HTMLTextAreaElement>('[data-run-question-session-words]')
    if (words === undefined || words === null) throw new Error('the dialog has no instruction field')
    setFieldValue(words, 'add the default and write it down')
    await press(buttonBy(dialog, '[data-run-question-session-route="reuse"]'))

    // Then the board is asked for an instruction in that route
    expect(continued).toHaveLength(1)
    expect(continued[0]?.intent).toBe('instruction')
    expect(continued[0]?.route).toBe('reuse')
    expect(continued[0]?.words).toBe('add the default and write it down')
  })

  it('operator escalating a question of a card that works in a branch is offered the gates of the run', async () => {
    // Given a card that works in a branch of its own
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question()], isolationMode: 'worktree' })}
    />)

    // When the operator escalates the question into a session
    await press(buttonBy(container, '[data-run-question-session="question-1"]'))

    // Then the dialog offers the gates of that run
    const dialog = dialogByLabel(t('detail.runResults.question.session.title'))
    expect(dialog?.querySelector('[data-run-question-gates]')?.getAttribute('data-run-question-gates')).toBe('')
  })

  it('operator escalating a question of a card that works in the checkout is offered no gate', async () => {
    // Given a card that works in the checkout of the operator
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question()], isolationMode: 'off' })}
    />)

    // When the operator escalates the question into a session
    await press(buttonBy(container, '[data-run-question-session="question-1"]'))

    // Then the dialog offers no gate, and says why
    const dialog = dialogByLabel(t('detail.runResults.question.session.title'))
    expect(dialog?.querySelectorAll('[data-run-question-gates]')).toHaveLength(0)
    expect(dialog?.querySelectorAll('[data-run-question-gates-unavailable]')).toHaveLength(1)
  })
})

describe('the dialog of the comment', () => {
  it('operator commenting on a question is asked for the words and offered the decision flag', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator comments on the question
    await press(buttonBy(container, '[data-run-question-comment="question-1"]'))

    // Then the dialog asks for the comment and offers the decision flag
    const dialog = dialogByLabel(t('detail.runResults.question.comment.title'))
    expect(dialog?.querySelector('[data-run-question-comment-text]')?.tagName).toBe('TEXTAREA')
    expect(dialog?.querySelector('[data-run-question-comment-decision]')?.getAttribute('type')).toBe('checkbox')
  })

  it('operator saving a comment as a decision gives the words and the flag to the board', async () => {
    // Given a card with one open question
    const { controller, commented } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator comments on the question and saves it as a decision
    await press(buttonBy(container, '[data-run-question-comment="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.comment.title'))
    if (dialog === undefined) throw new Error('the dialog of the comment is not open')
    const text = dialog.querySelector<HTMLTextAreaElement>('[data-run-question-comment-text]')
    if (text === undefined || text === null) throw new Error('the dialog has no comment field')
    setFieldValue(text, 'the flag needs no default')
    const decision = dialog.querySelector<HTMLInputElement>('[data-run-question-comment-decision]')
    if (decision === undefined || decision === null) throw new Error('the dialog has no decision flag')
    await act(async () => { decision.click() })
    await press(buttonBy(dialog, '[data-run-question-comment-submit]'))

    // Then the board is asked for that comment of that question, marked as a decision
    expect(commented).toHaveLength(1)
    expect(commented[0]?.taskId).toBe('t1')
    expect(commented[0]?.questionId).toBe('question-1')
    expect(commented[0]?.text).toBe('the flag needs no default')
    expect(commented[0]?.decision).toBe(true)
  })
})

describe('the exit of a question dialog', () => {
  it('operator cancelling a comment while the write is on its way closes the window', async () => {
    // Given a card with one open question whose comment write is still on its way
    const { controller } = controllerFake()
    let answer: (written: boolean) => void = () => undefined
    controller.commentOpenQuestion = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator sends the comment and cancels the window before the board answered
    await press(buttonBy(container, '[data-run-question-comment="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.comment.title'))
    if (dialog === undefined) throw new Error('the dialog of the comment is not open')
    const text = dialog.querySelector<HTMLTextAreaElement>('[data-run-question-comment-text]')
    if (text === undefined || text === null) throw new Error('the dialog has no comment field')
    setFieldValue(text, 'the flag needs no default')
    await press(buttonBy(dialog, '[data-run-question-comment-submit]'))
    const cancel = buttonWithText(dialog, t('new.cancel'))
    if (cancel === undefined) throw new Error('the dialog has no cancel button')

    // Then the dialog gates its own action, the cancel button stays open and the window closes
    expect(buttonBy(dialog, '[data-run-question-comment-submit]').disabled).toBe(true)
    expect(cancel.disabled).toBe(false)
    await press(cancel)
    expect(dialogByLabel(t('detail.runResults.question.comment.title'))).toBeUndefined()
    await act(async () => { answer(true) })
  })
})

describe('the explanation a run wrote', () => {
  it('operator reading a question with an explanation is offered the window of that explanation', () => {
    // Given a card whose question carries an explanation of the model
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the question offers the window of the explanation from its actions,
    // and no second button was added for it under the row
    const view = row.querySelector('[data-run-question-explanation="question-1"]')
    expect(view?.textContent).toBe(t('detail.runResults.question.explain.show'))
    expect(row.querySelectorAll('[data-run-question-explanation="question-1"]')).toHaveLength(1)
    expect(row.querySelector('[data-run-question-actions]')?.contains(view ?? null)).toBe(true)
    expect(row.querySelector('[data-run-question-explain="question-1"]')).toBeNull()
  })

  it('operator reads Show explanation in place of Explain once the explanation has arrived', () => {
    // Given a card whose open question carries an explanation of the model
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator reads the actions of the question
    const row = questionRow(container)

    // Then the waiting question still carries five actions, and the first is
    // Show explanation where Explain stood before the answer came
    expect(actionLabels(row)).toEqual([
      t('detail.runResults.question.explain.show'),
      t('detail.runResults.question.escalateInSession'),
      t('detail.runResults.question.escalate'),
      t('detail.runResults.question.comment'),
      t('detail.runResults.question.resolve'),
    ])
  })

  it('operator opening the window of the explanation reads it with the three actions of the window', async () => {
    // Given a card whose question carries an explanation of the model
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator opens the window of the explanation
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))

    // Then the window shows the explanation and offers to add it to the comments,
    // to delete it and to let it replace the question — and nothing that moves
    // the question itself (no close, no escalate)
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    expect(dialog?.querySelector('[data-run-explanation-text]')?.textContent).toContain('the flag is read once')
    expect(dialog?.querySelectorAll('[data-run-explanation-save]')).toHaveLength(1)
    expect(dialog?.querySelectorAll('[data-run-explanation-delete]')).toHaveLength(1)
    expect(dialog?.querySelectorAll('[data-run-explanation-promote]')).toHaveLength(1)
    expect(dialog?.querySelectorAll('[data-run-explanation-close]')).toHaveLength(0)
    expect(dialog?.querySelectorAll('[data-run-explanation-escalate]')).toHaveLength(0)
    // And the way out of the window is named for what it does
    const footerButtons = dialog?.querySelectorAll<HTMLButtonElement>('footer button') ?? []
    expect(footerButtons[0]?.textContent).toBe(t('detail.runResults.question.explanation.closeWindow'))
  })

  it('operator keeping the explanation on the card asks for one link line and the button is gone after', async () => {
    // Given a card whose question carries an explanation of the model
    const { controller, commented } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator opens the window and adds the explanation to the comments
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    if (dialog === undefined) throw new Error('the window of the explanation is not open')
    await press(buttonBy(dialog, '[data-run-explanation-save]'))

    // Then the board is asked for ONE comment once, its text is the link label
    // and its anchor names THIS explanation entry, and it is not a decision:
    // the wall of the explanation itself never travels to the comments
    expect(commented).toHaveLength(1)
    expect(commented[0]?.text).toBe(t('detail.runResults.question.explanation.link'))
    expect(commented[0]?.linksExplanation).toBe('entry-1')
    expect(commented[0]?.decision).toBe(false)
    // And the window stays open for its other actions with the add button gone
    expect(dialog.querySelector('[data-run-explanation-save]')).toBeNull()
    expect(dialog.querySelectorAll('[data-run-explanation-delete]')).toHaveLength(1)
  })

  it('operator reopening the window of an already added explanation reads no add button', async () => {
    // Given a question whose explanation the operator has already added as a comment
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          entries: [
            entry({ id: 'entry-1', kind: 'explanation', author: 'model', text: 'the flag is read once' }),
            entry({ id: 'entry-2', kind: 'comment', author: 'operator', text: 'the flag is read once' }),
          ],
        })],
      })}
    />)

    // When the operator opens the window of the explanation
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))

    // Then the window shows the explanation but offers it to the comments no more
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    expect(dialog?.querySelector('[data-run-explanation-save]')).toBeNull()
    expect(dialog?.querySelectorAll('[data-run-explanation-delete]')).toHaveLength(1)
  })

  it('operator receiving an explanation finds the comments of the question clean', () => {
    // Given a question whose only entry is the explanation the run wrote
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator reads the question
    const row = questionRow(container)

    // Then the comments area carries nothing: the explanation is in its window
    // alone, and no wall of its text has been copied under the question
    expect(row.querySelector('[data-run-question-history]')).toBeNull()
    expect(row.textContent).not.toContain('the flag is read once')
  })

  it('operator opening the history of a question with an explanation reads the comments without it', async () => {
    // Given a question whose run answered and on which the operator commented
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          entries: [
            entry({ id: 'entry-1', kind: 'explanation', author: 'model', text: 'the flag is read once' }),
            entry({ id: 'entry-2', kind: 'comment', author: 'operator', text: 'then we keep it' }),
          ],
        })],
      })}
    />)

    // When the operator opens the history of the question
    const row = questionRow(container)
    const fold = buttonWithText(row, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question has no history')
    await press(fold)
    const history = row.querySelector('[data-run-question-history="question-1"]')

    // Then the person's words are there and the explanation text is not, and the
    // fold counts what was said rather than what the model wrote
    expect(history?.textContent).toContain('then we keep it')
    expect(history?.textContent).not.toContain('the flag is read once')
    expect(history?.querySelectorAll('[data-run-question-entry]')).toHaveLength(1)
  })

  it('operator who added the explanation reads it in the comments as one link line opening its window', async () => {
    // Given a question whose explanation the operator added as a link line
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          entries: [
            entry({ id: 'entry-1', kind: 'explanation', author: 'model', text: 'the flag is read once' }),
            entry({ id: 'entry-2', kind: 'comment', author: 'operator', text: t('detail.runResults.question.explanation.link'), linksExplanation: 'entry-1' }),
          ],
        })],
      })}
    />)

    // When the operator opens the history and reads the line
    const row = questionRow(container)
    const fold = buttonWithText(row, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question has no history')
    await press(fold)
    const history = row.querySelector('[data-run-question-history="question-1"]')
    const link = history?.querySelector<HTMLElement>('[data-run-question-explanation-link="entry-2"]')

    // Then the line is one link, not a wall: the explanation text stays out of it
    expect(link?.textContent).toBe(t('detail.runResults.question.explanation.link'))
    expect(history?.textContent).not.toContain('the flag is read once')

    // When the operator clicks the link
    if (link === undefined || link === null) throw new Error('the line is not a link')
    await press(link)

    // Then the window of the explanation opens with the LINKED explanation, and
    // it offers the same explanation to the comments no more
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    expect(dialog?.querySelector('[data-run-explanation-text]')?.textContent).toContain('the flag is read once')
    expect(dialog?.querySelector('[data-run-explanation-save]')).toBeNull()
  })

  it('operator reading a link line whose explanation was deleted sees the plain line it stored', async () => {
    // Given a question whose operator line links an explanation that is gone
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          entries: [
            entry({ id: 'entry-2', kind: 'comment', author: 'operator', text: t('detail.runResults.question.explanation.link'), linksExplanation: 'entry-1' }),
          ],
        })],
      })}
    />)

    // When the operator opens the history of the question
    const row = questionRow(container)
    const fold = buttonWithText(row, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question has no history')
    await press(fold)
    const history = row.querySelector('[data-run-question-history="question-1"]')

    // Then the line stands as the comment it was: short, readable, not a link
    // that opens nothing
    expect(history?.querySelectorAll('[data-run-question-explanation-link]')).toHaveLength(0)
    expect(history?.querySelector('[data-run-question-entry="entry-2"]')?.textContent)
      .toContain(t('detail.runResults.question.explanation.link'))
  })

  it('operator deleting the explanation from the window asks the board to take it away', async () => {
    // Given a card whose question carries an explanation of the model
    const { controller, deleted } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator opens the window and deletes the explanation
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    if (dialog === undefined) throw new Error('the window of the explanation is not open')
    await press(buttonBy(dialog, '[data-run-explanation-delete]'))

    // Then the board is asked to take that explanation away, and the window is gone
    expect(deleted).toEqual([['t1', 'question-1']])
    expect(dialogByLabel(t('detail.runResults.question.explanation.title'))).toBeUndefined()
  })

  it('operator changing the main question from the window asks the board to make the explanation the question', async () => {
    // Given a card whose question carries an explanation of the model
    const { controller, promoted } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator opens the window and changes the main question
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    if (dialog === undefined) throw new Error('the window of the explanation is not open')
    await press(buttonBy(dialog, '[data-run-explanation-promote]'))

    // Then the board is asked to let that explanation become the question, and the
    // window is gone
    expect(promoted).toEqual([['t1', 'question-1']])
    expect(dialogByLabel(t('detail.runResults.question.explanation.title'))).toBeUndefined()
  })

  it('operator reading a closed question with an explanation gets the small view button in the row of actions', async () => {
    // Given a card whose closed question carries an explanation of the model
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ status: 'resolved', entries: [entry({ kind: 'explanation', author: 'model', text: 'the flag is read once' })] })] })}
    />)

    // When the operator opens the fold of the answered questions and reads the row
    await openSettledFold(container)
    const row = questionRow(container)

    // Then no separate button row was added: the view sits inside the actions,
    // on one line with the comment and the reopening
    const view = row.querySelector('[data-run-question-explanation="question-1"]')
    expect(row.querySelectorAll('[data-run-question-explanation="question-1"]')).toHaveLength(1)
    expect(row.querySelector('[data-run-question-actions]')?.contains(view ?? null)).toBe(true)
    expect(actionLabels(row)).toEqual([
      t('detail.runResults.question.explain.show'),
      t('detail.runResults.question.comment'),
      t('detail.runResults.question.reopen'),
    ])
  })
})

describe('the escalations of a question', () => {
  it('operator reading a question that was escalated twice reads one list of two escalations', async () => {
    // Given a card whose question was escalated twice
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          status: 'escalated',
          entries: [
            entry({ id: 'entry-1', kind: 'escalation', author: 'board', text: 'the first card', cardId: 't2' }),
            entry({ id: 'entry-2', kind: 'escalation', author: 'board', text: 'the second card', cardId: 't3' }),
          ],
        })],
      })}
    />)

    // When the operator opens the fold of the answered questions and reads the question
    await openSettledFold(container)
    const row = questionRow(container)

    // Then the escalations read as one group of two
    const group = row.querySelector('[data-run-question-escalations="question-1"]')
    expect(group?.querySelectorAll('[data-run-question-escalation]')).toHaveLength(2)
  })
})

describe('the window of the escalation into a card', () => {
  it('operator escalating a question into a card asks for a test and the board gets the gate', async () => {
    // Given a card with one open question
    const { controller, escalated } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator escalates the question into a card and asks for a test
    await press(buttonBy(container, '[data-run-question-escalate="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.escalate.title'))
    if (dialog === undefined) throw new Error('the window of the escalation is not open')
    const gates = dialog.querySelector<HTMLElement>('[data-run-question-gates]')
    if (gates === null) throw new Error('the window carries no gates')
    const testMode = gates.querySelector('select')
    if (testMode === undefined || testMode === null) throw new Error('the gates carry no test picker')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set
      setter?.call(testMode, 'auto')
      testMode.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await press(buttonBy(dialog, 'button[type="submit"]'))

    // Then the board is asked to create the card with that test gate
    expect(escalated).toHaveLength(1)
    expect(escalated[0]?.gates.testMode).toBe('auto')
  })

  it('operator escalating a question into a research card is offered no gate', async () => {
    // Given a card with one open question
    const { controller } = controllerFake()
    const container = render(<TaskDetail controller={controller} task={card({ openQuestions: [question()] })} />)

    // When the operator picks the research kind of the new card
    await press(buttonBy(container, '[data-run-question-escalate="question-1"]'))
    const dialog = dialogByLabel(t('detail.runResults.question.escalate.title'))
    if (dialog === undefined) throw new Error('the window of the escalation is not open')
    await press(buttonBy(dialog, '[data-run-escalate-kind="research"]'))

    // Then the window offers no gate: a research card never reaches the base branch
    const open = dialogByLabel(t('detail.runResults.question.escalate.title'))
    expect(open?.querySelectorAll('[data-run-question-gates]')).toHaveLength(0)
    expect(open?.querySelectorAll('[data-run-escalate-gates-unavailable]')).toHaveLength(1)
  })
})

describe('a text the board had to store in pieces', () => {
  /** The answer of a run, long enough that the board stores it in several entries. */
  const answer = Array.from({ length: 12 }, (_, index) => `because ${String(index)}: the board stores one answer whole`).join('\n')

  /** The answer split the way the ledger stores it: a head and its continuations. */
  function pieces(): QuestionEntry[] {
    // The board cuts at a line rather than in the middle of a word, and joins the
    // pieces back with a line break — so this is what a stored long answer looks
    // like in the ledger.
    const rows = answer.split('\n')
    const parts: string[] = []
    for (let start = 0; start < rows.length; start += 2) parts.push(rows.slice(start, start + 2).join('\n'))
    return parts.map((text, index) => entry({
      id: `entry-${String(index + 1)}`,
      kind: 'explanation',
      author: 'model',
      text,
      ...(index === 0 ? {} : { continues: true }),
    }))
  }

  it('operator opening the window of a stored-in-pieces explanation reads the whole answer', async () => {
    // Given a card whose question carries one answer the board stored in pieces
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: pieces() })] })}
    />)

    // When the operator opens the window of that explanation
    await press(buttonBy(container, '[data-run-question-explanation="question-1"]'))

    // Then the window shows the whole of what the run said, not its last piece:
    // the beginning and the end of the answer are both there
    const dialog = dialogByLabel(t('detail.runResults.question.explanation.title'))
    expect(dialog?.querySelector('[data-run-explanation-text]')?.textContent).toBe(answer)
  })

  it('operator opening the history of a long comment reads one entry, not its pieces', async () => {
    // Given a card whose question carries a comment the board stored in pieces
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({ openQuestions: [question({ entries: pieces().map(row => ({ ...row, kind: 'comment', author: 'operator' })) })] })}
    />)

    // When the operator opens the fold of what was said about the question
    const fold = buttonWithText(container, t('detail.runResults.question.history'))
    if (fold === undefined) throw new Error('the question carries no fold of its history')
    await press(fold)
    const row = questionRow(container)

    // Then the history counts the comment as one thing said and shows it whole
    const history = row.querySelector('[data-run-question-history="question-1"]')
    expect(history?.querySelectorAll('[data-run-question-entry]')).toHaveLength(1)
    expect(history?.querySelector('[data-run-question-entry]')?.textContent).toContain(answer)
  })

  it('operator reading a question whose text continues in its history is told so', () => {
    // Given a question whose own text the board could only keep by half
    const { controller } = controllerFake()
    const container = render(<TaskDetail
      controller={controller}
      task={card({
        openQuestions: [question({
          text: answer.slice(0, 120),
          entries: [entry({ id: 'entry-1', kind: 'comment', author: 'board', text: answer.slice(120), carries: 'question' })],
        })],
      })}
    />)

    // When the operator reads the row of the question
    const row = questionRow(container)

    // Then the row says the rest of the question lives in its history
    expect(row.querySelector('[data-run-question-carries="question-1"]')?.textContent)
      .toBe(t('detail.runResults.question.text.carries'))
  })
})
