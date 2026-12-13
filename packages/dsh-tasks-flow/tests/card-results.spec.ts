/**
 * The card's results as a reader sees them.
 *
 * Two facts of a card are computed, never stored: the questions that still
 * wait for a decision, and the outcome of the last run. Both are read from the
 * record the card already carries, so a counter on the board can never drift
 * away from the state it names. The write that closes a question travels the
 * same road the model's own report travels, so the Host keeps owning the rules.
 */
import { describe, expect, it, vi } from 'vitest'
import { BoardController, type SessionsControllerFace, type TasksFlowTransport } from '../src/core/controller.ts'
import { latestRunResult, openQuestionCount, openQuestionsOf, questionBreakdown, settledQuestionsOf } from '../src/core/card-results.ts'
import { InMemoryTaskStore } from '../src/core/store.ts'
import { createTask, type CardOpenQuestion, type RunResultRecord, type TaskRecord } from '../src/core/tasks.ts'
import { TASKS_FLOW_SCHEMA_VERSION, type TasksFlowSnapshot } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

/** One open question of a card. */
function question(overrides: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'q1',
    text: 'Does the flag need a default?',
    raisedAt: NOW,
    status: 'open',
    number: 1,
    kind: 'decision',
    entries: [],
    ...overrides,
  }
}

/** One recorded run result. */
function record(overrides: Partial<RunResultRecord> = {}): RunResultRecord {
  return { id: 'r1', createdAt: NOW, summary: 'the API is ready', steps: [], files: [], commits: [], ...overrides }
}

/** A card that carries the given questions and results. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: 'Task A', description: '', prompt: '' }, NOW, 'task-a'), ...overrides }
}

describe('the open questions of a card', () => {
  it('operator sees only the questions that still wait for a decision', () => {
    // Given a card whose question was already closed
    const task = card({ openQuestions: [question({ status: 'resolved' })] })

    // When the reader counts them
    // Then the closed question is not among them
    expect(openQuestionsOf(task)).toHaveLength(0)
    expect(openQuestionCount(task)).toBe(0)
  })

  it('operator sees the escalated question as no longer open', () => {
    // Given a card whose question was escalated into a card of its own
    const task = card({ openQuestions: [question({ status: 'escalated', escalatedCardId: 'task-b' })] })

    // When the reader counts them
    // Then the question is not among the open ones
    expect(openQuestionCount(task)).toBe(0)
  })

  it('operator sees the count of a card whose questions are still open', () => {
    // Given a card with two open questions
    const task = card({ openQuestions: [question({ id: 'q1' }), question({ id: 'q2' })] })

    // When the reader counts them
    // Then the count is the number of the questions
    expect(openQuestionCount(task)).toBe(2)
  })
})

describe('the questions of a card that no longer wait', () => {
  it('operator sees a closed question as answered, not as waiting', () => {
    // Given a card whose question was closed
    const task = card({ openQuestions: [question({ status: 'resolved' })] })

    // When the reader splits the questions of the card
    // Then the closed question is among the answered ones
    expect(settledQuestionsOf(task).map(entry => entry.id)).toEqual(['q1'])
  })

  it('operator sees an escalated question as answered, not as waiting', () => {
    // Given a card whose question became a card of its own
    const task = card({ openQuestions: [question({ status: 'escalated', escalatedCardId: 'task-b' })] })

    // When the reader splits the questions of the card
    // Then the escalated question is among the answered ones
    expect(settledQuestionsOf(task).map(entry => entry.id)).toEqual(['q1'])
  })

  it('operator sees the breakdown of a card whose questions stand in every state', () => {
    // Given a card with one question in each of the three states
    const task = card({
      openQuestions: [
        question({ id: 'q-open' }),
        question({ id: 'q-closed', status: 'resolved' }),
        question({ id: 'q-escalated', status: 'escalated' }),
      ],
    })

    // When the reader counts them
    // Then every state is counted and the numbers sum up
    expect(questionBreakdown(task)).toEqual({ total: 3, open: 1, resolved: 1, escalated: 1 })
  })

  it('operator sees an empty breakdown on a card that never asked anything', () => {
    // Given a card without any question
    // When the reader counts them
    // Then every state is empty
    expect(questionBreakdown(card())).toEqual({ total: 0, open: 0, resolved: 0, escalated: 0 })
  })
})

describe('the outcome of the last run', () => {
  it('operator sees the newest record that says something', () => {
    // Given a card whose newest record says nothing and whose older one does
    const task = card({ runResults: [
      record({ id: 'old', createdAt: NOW, result: 'the API is ready' }),
      record({ id: 'new', createdAt: NOW + 1, summary: '   ' }),
    ] })

    // When the reader looks for the last run
    // Then the record that says something is the one it finds
    expect(latestRunResult(task)?.id).toBe('old')
  })

  it('operator sees nothing on a card that never ran', () => {
    // Given a card without any recorded run
    // When the reader looks for the last run
    // Then there is none
    expect(latestRunResult(card())).toBeUndefined()
  })
})

describe('closing an open question', () => {
  it('operator closing a question asks the Host to close that question of that card', async () => {
    // Given a Host-backed controller whose card holds one open question
    const task = card({ openQuestions: [question()] })
    const action = vi.fn(async () => snapshot(2, [task]))
    const transport: TasksFlowTransport = {
      bootstrap: async () => snapshot(1, [task]),
      state: async () => snapshot(1, [task]),
      action,
      subscribe: () => () => undefined,
    }
    const controller = new BoardController({
      store: new InMemoryTaskStore(), sessions: sessions(), transport, now: () => NOW,
    })
    controller.start()
    await controller.retryHostSync()

    // When the operator closes the question
    await controller.resolveOpenQuestion('task-a', 'q1')

    // Then the Host is asked to close exactly that question
    expect(action).toHaveBeenCalledWith({
      kind: 'report-result', taskId: 'task-a', operation: 'resolve-question', questionId: 'q1',
    }, undefined)
    controller.dispose()
  })

  it('operator closing a question of an archived card sees the close refused', async () => {
    // Given a legacy controller whose card is archived
    const archived = { ...card({ openQuestions: [question()] }), archivedAt: NOW }
    const store = new InMemoryTaskStore()
    store.save([archived])
    const controller = new BoardController({ store, sessions: sessions(), now: () => NOW })
    controller.start()

    // When the operator closes the question
    const accepted = await controller.resolveOpenQuestion('task-a', 'q1')

    // Then the write is refused and the card is untouched
    expect(accepted).toBe(false)
    expect(controller.getSnapshot().tasks[0]?.openQuestions?.[0]?.status).toBe('open')
  })
})

describe('writing on an open question', () => {
  it('operator commenting asks the Host for a comment on that question of that card', async () => {
    // Given a Host-backed controller whose card holds one open question
    const task = card({ openQuestions: [question()] })
    const action = vi.fn(async () => snapshot(2, [task]))
    const transport: TasksFlowTransport = {
      bootstrap: async () => snapshot(1, [task]),
      state: async () => snapshot(1, [task]),
      action,
      subscribe: () => () => undefined,
    }
    const controller = new BoardController({
      store: new InMemoryTaskStore(), sessions: sessions(), transport, now: () => NOW,
    })
    controller.start()
    await controller.retryHostSync()

    // When the operator writes a comment and saves it as a decision
    await controller.commentOpenQuestion('task-a', 'q1', '  the flag defaults to off  ', true)

    // Then the Host is asked for exactly that comment, flagged as a decision
    expect(action).toHaveBeenCalledWith({
      kind: 'report-result',
      taskId: 'task-a',
      operation: 'comment-question',
      questionId: 'q1',
      text: 'the flag defaults to off',
      decision: true,
    }, undefined)
    controller.dispose()
  })

  it('operator sees an explanation stay an explanation, and a reclosed question reopen', async () => {
    // Given a legacy controller whose card holds one open question
    const store = new InMemoryTaskStore()
    store.save([card({ openQuestions: [question()] })])
    const controller = new BoardController({ store, sessions: sessions(), now: () => NOW })
    controller.start()

    // When an explanation is written on the question
    const explained = await controller.answerOpenQuestion('task-a', 'q1', 'the flag reads its default from the board')

    // Then the question keeps its place and the words land in its history
    expect(explained).toBe(true)
    const afterAnswer = controller.getSnapshot().tasks[0]?.openQuestions?.[0]
    expect(afterAnswer?.status).toBe('open')
    expect(afterAnswer?.entries[0]).toMatchObject({ kind: 'explanation', author: 'model', text: 'the flag reads its default from the board' })

    // When the question is closed and then reopened
    await controller.resolveOpenQuestion('task-a', 'q1')
    const reopened = await controller.reopenOpenQuestion('task-a', 'q1')

    // Then it waits for a decision again with its history intact
    expect(reopened).toBe(true)
    const afterReopen = controller.getSnapshot().tasks[0]?.openQuestions?.[0]
    expect(afterReopen?.status).toBe('open')
    expect(afterReopen?.entries).toHaveLength(1)
  })

  it('operator escalating with gates asks the Host for a card born with them', async () => {
    // Given a Host-backed controller whose card holds one open question
    const task = card({ openQuestions: [question()] })
    const action = vi.fn(async () => snapshot(2, [task]))
    const transport: TasksFlowTransport = {
      bootstrap: async () => snapshot(1, [task]),
      state: async () => snapshot(1, [task]),
      action,
      subscribe: () => () => undefined,
    }
    const controller = new BoardController({
      store: new InMemoryTaskStore(), sessions: sessions(), transport, now: () => NOW,
    })
    controller.start()
    await controller.retryHostSync()

    // When the operator escalates the question with the review gate on
    await controller.escalateOpenQuestion('task-a', 'q1', 'task', '  make the flag explicit  ', { needReview: true })

    // Then the Host is asked for that card, with the operator's words and the gate
    expect(action).toHaveBeenCalledWith({
      kind: 'escalate-question',
      taskId: 'task-a',
      questionId: 'q1',
      type: 'task',
      words: 'make the flag explicit',
      needReview: true,
    }, undefined)
    controller.dispose()
  })
})

/** The sessions face the controller needs. */
function sessions(): SessionsControllerFace {
  return { current: () => undefined, subscribe: () => () => undefined, open: vi.fn() }
}

/** A Host snapshot of the given cards. */
function snapshot(revision: number, tasks: TaskRecord[] = []): TasksFlowSnapshot {
  return {
    schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
    revision,
    tasks,
    scheduler: { timeZone: 'UTC', ledgerId: 'ledger-a' },
    power: {
      platform: 'linux', phase: 'unsupported', enabled: false,
      holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true,
    },
  }
}
