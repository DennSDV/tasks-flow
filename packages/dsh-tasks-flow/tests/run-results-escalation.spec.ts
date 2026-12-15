/**
 * The escalation of an open question into a card of its own.
 *
 * The escalation is a write to the board, so it goes through the Host: the
 * registry is the only writer, the create rules of the board decide where the
 * new card may live, and an archived card accepts no change at all. These
 * cases pin the behaviour of that path — the title of the new card, the
 * description that names where the question came from, the place the card
 * lives in, and the state the question ends in.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyEscalateQuestion } from '../src/core/use-cases/task-escalation.ts'
import { CARD_PROJECT_REQUIRED } from '../src/core/card-project.ts'
import { hasOperatorMark } from '../src/core/card-results.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { createTask, type CardOpenQuestion, type TaskRecord } from '../src/core/tasks.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import { DEFAULT_TEXT_LIMITS, UNLIMITED_TEXT_LENGTH } from '../src/core/text-limits.ts'
import { questionEntryRuns, questionFullText } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/** One card, stamped before NOW. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id, workspaceId: 'ws-project' }, NOW - 1000, id),
    ...extra,
  }
}

/** The feature the escalated card joins when the source card hangs under one. */
function feature(id = 'feature-1', extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'the feature', description: '', prompt: '', type: 'feature', workspaceId: 'ws-project' }, NOW - 2000, id),
    ...extra,
  }
}

/** One open question of a card. */
function question(extra: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    raisedByResultId: 'result-1',
    status: 'open',
    number: 1,
    kind: 'decision',
    entries: [],
    ...extra,
  }
}

/** A card that hangs under a feature and carries one open question. */
function sourceCard(extra: Partial<TaskRecord> = {}): TaskRecord {
  return card('card-a', {
    type: 'task',
    parentId: 'feature-1',
    // The task of a feature names no project of its own: its project comes from
    // the feature, which is the shape the escalation reads with `cardScopeOf`.
    workspaceId: undefined,
    openQuestions: [question()],
    runResults: [{
      id: 'result-1',
      createdAt: NOW - 600,
      result: 'the work of the run',
      steps: [],
      files: [],
      commits: [],
      executionId: 'exec-1',
    }],
    ...extra,
  })
}

/** The id the escalated card takes in these cases. */
const NEW_CARD_ID = 'card-escalated'

/** The limits of the board these cases write with. */
function limits(extra: Partial<typeof DEFAULT_TEXT_LIMITS> = {}): typeof DEFAULT_TEXT_LIMITS {
  return { ...DEFAULT_TEXT_LIMITS, ...extra }
}

/** Several lines of a long text a person or a run wrote. */
function lines(count: number, word: string): string {
  return Array.from({ length: count }, (_, index) => `${word} ${String(index)}: the board keeps the head and carries the rest`).join('\n')
}

describe('the escalation of an open question', () => {
  it('operator sees the question become a card whose title is their own words', () => {
    // Given a card that carries one open question and the operator's own words
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task with those words
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      words: 'decide which report format the board prints',
    }, NOW, { id: NEW_CARD_ID })

    // Then a card is born and its title is the first line of those words
    expect(outcome.applied).toBe(true)
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.title).toBe('decide which report format the board prints')
  })

  it('operator sees the question in the description only: neither the prompt nor the expected result repeats it', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the description carries the question and the other fields do not
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.description).toContain('which of the two report formats is the standard one?')
    expect(created?.prompt).not.toContain('which of the two report formats is the standard one?')
    expect(created?.expectedResult ?? '').not.toContain('which of the two report formats is the standard one?')
  })

  it('operator sees the prompt ask for what the kind of the new card asks for', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into each kind
    const instructionOf = (type: 'task' | 'bug' | 'feature' | 'research'): string => {
      const outcome = applyEscalateQuestion(tasks, {
        kind: 'escalate-question',
        taskId: 'card-a',
        questionId: 'question-1',
        type,
      }, NOW, { id: NEW_CARD_ID })
      const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
      // A feature carries no run prompt of its own (the board drops it), so
      // its instruction is appended to its description.
      return type === 'feature' ? (created?.description ?? '') : (created?.prompt ?? '')
    }

    // Then the research card is asked to explain, the defect to fix, and a
    // feature and a task to implement
    expect(instructionOf('research')).toMatch(/^Explain /)
    expect(instructionOf('bug')).toMatch(/^Fix /)
    expect(instructionOf('feature')).toContain('Implement ')
    expect(instructionOf('task')).toMatch(/^Implement /)
  })

  it('operator sees their own words carried into the prompt of the new card', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a defect with the operator's words
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'bug',
      words: 'the second format is printed with a broken header',
    }, NOW, { id: NEW_CARD_ID })

    // Then the prompt says what to fix and carries those words
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.prompt).toMatch(/^Fix /)
    expect(created?.prompt).toContain('the second format is printed with a broken header')
  })

  it('operator sees the description of the new card name the source card and the run', () => {
    // Given a card that carries one open question raised by a run
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the description repeats the question and names where it came from
    const description = outcome.tasks.find(task => task.id === NEW_CARD_ID)?.description ?? ''
    expect(description).toContain('which of the two report formats is the standard one?')
    expect(description).toContain('card-a')
    expect(description).toContain('exec-1')
  })

  it('operator sees the new card counted in the project the question was raised in', () => {
    // Given a card of a project that carries one open question
    const tasks = [feature('feature-1', { workspaceId: 'ws-project' }), sourceCard({ workspaceId: 'ws-project' })]

    // When the question is escalated into a defect
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'bug',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card names that project, so it is tested by that project's
    // own test passport and not by the passport of some other project
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.workspaceId).toBe('ws-project')
  })

  it('operator sees the new card take the project of the feature its source card hangs under', () => {
    // Given a card that hangs under a feature of a project and names no
    // project of its own
    const tasks = [feature('feature-1', { workspaceId: 'ws-project' }), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card works where its feature works
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.workspaceId).toBe('ws-project')
  })

  it('operator sees the escalation of a projectless source card refused', () => {
    // Given a card that names no project anywhere above it: a board created by
    // this build cannot hold one, so this is the legacy shape the migration of
    // the ledger closes (core/card-project.ts)
    const tasks = [feature('feature-1', { workspaceId: undefined }), sourceCard({ workspaceId: undefined })]

    // When the question is escalated into a defect
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'bug',
    }, NOW, { id: NEW_CARD_ID })

    // Then the create is refused by the rule every entry meets (a card works in
    // a project), and the escalation puts no card on the board: the question
    // stays open and unserved rather than becoming a card no project owns
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toBe(CARD_PROJECT_REQUIRED)
    expect(outcome.tasks.find(task => task.id === NEW_CARD_ID)).toBeUndefined()
    expect(outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]?.status).toBe('open')
  })

  it('operator sees the question end as escalated and point at the card it became', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the question is escalated and names the card it became
    const escalated = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    expect(escalated?.status).toBe('escalated')
    expect(escalated?.escalatedCardId).toBe(NEW_CARD_ID)
  })

  it('operator sees their comments and decisions carried into the description of the new card', () => {
    // Given a question the operator commented on and saved a decision about
    const tasks = [feature(), sourceCard({
      openQuestions: [question({
        entries: [
          { id: 'entry-1', at: NOW - 400, kind: 'comment', author: 'operator', text: 'the board prints the short format' },
          { id: 'entry-2', at: NOW - 300, kind: 'decision', author: 'operator', text: 'the short format is the standard' },
          { id: 'entry-3', at: NOW - 200, kind: 'explanation', author: 'model', text: 'both formats parse' },
        ],
      })],
    })]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the description carries the question and what the person decided,
    // and it never presents the model's explanation as the person's position
    const description = outcome.tasks.find(task => task.id === NEW_CARD_ID)?.description ?? ''
    expect(description).toContain('which of the two report formats is the standard one?')
    expect(description).toContain('the board prints the short format')
    expect(description).toContain('the short format is the standard')
    expect(description).not.toContain('both formats parse')
  })

  it('operator sees the escalation recorded in the history of the question it came from', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task with the operator's words
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      words: 'decide which report format the board prints',
    }, NOW, { id: NEW_CARD_ID })

    // Then the history of the question keeps a board record of the escalation
    const escalated = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    expect(escalated?.entries).toEqual([
      { id: expect.any(String), at: NOW, kind: 'escalation', author: 'board', text: 'decide which report format the board prints', cardId: NEW_CARD_ID },
    ])
    // And a clean escalation leaves no mark of a human position on the tile
    expect(hasOperatorMark(escalated as CardOpenQuestion)).toBe(false)
  })

  it('operator sees the gate options of the escalation on the new card', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated with the review and test gates turned on
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      needReview: true,
      testMode: 'auto',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card carries exactly the gates the escalation stated
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.needReview).toBe(true)
    expect(created?.testMode).toBe('auto')
  })

  it('operator escalating without stating a gate leaves the new card without it', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When the question is escalated without gate options
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card states no review gate of its own and no test mode
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.needReview).toBeUndefined()
    expect(created?.testMode ?? 'off').toBe('off')
  })

  it('operator sees the new card hang under the feature of the source card', () => {
    // Given a card that hangs under a feature
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card is a task of that feature
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.parentId).toBe('feature-1')
    expect(created?.type).toBe('task')
  })

  it('operator sees a defect or a feature created at the root, because the board owns nothing but tasks', () => {
    // Given a card that hangs under a feature
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a defect
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'bug',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card stands at the root
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.parentId).toBeUndefined()
    expect(created?.type).toBe('bug')
  })

  it('operator sees a question of a card outside every feature refuse the task kind', () => {
    // Given a card that stands outside every feature
    const tasks = [card('card-a', { type: 'bug', openQuestions: [question()] })]

    // When the question is escalated into a task
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and no card is born
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('a task must hang under a feature')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
  })

  it('operator sees a research card created at the root, because a question that needs studying owns nothing', () => {
    // Given a card that hangs under a feature
    const tasks = [feature(), sourceCard()]

    // When the question is escalated into a research card
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'research',
    }, NOW, { id: NEW_CARD_ID })

    // Then the new card stands at the root, and the question stays in its
    // description: the prompt and the expected result are its own
    expect(outcome.applied).toBe(true)
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    expect(created?.parentId).toBeUndefined()
    expect(created?.type).toBe('research')
    expect(created?.description).toContain('which of the two report formats is the standard one?')
    expect(created?.prompt).toMatch(/^Explain /)
    expect(created?.expectedResult ?? '').not.toContain('which of the two report formats is the standard one?')
    expect((created?.expectedResult ?? '').length).toBeGreaterThan(0)
  })

  it('operator sees an archived card refuse the escalation', () => {
    // Given an archived card that carries one open question
    const tasks = [feature(), sourceCard({ archivedAt: NOW - 100 })]

    // When the question is escalated
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and the question stays as it was
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('archived')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
    expect(outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]?.status).toBe('open')
  })

  it('operator sees the escalation of a question the card does not hold refused', () => {
    // Given a card that carries one open question
    const tasks = [feature(), sourceCard()]

    // When another question is escalated
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-9',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID })

    // Then the escalation is refused and no card is born
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('open question')
    expect(outcome.tasks.some(task => task.id === NEW_CARD_ID)).toBe(false)
  })

  it('operator sees the Host create the card and mark the question in one write', () => {
    // Given a board that holds a card with an open question
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-escalation-'))
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-feature', {
      kind: 'create',
      id: 'feature-1',
      // The feature names the project its cards work in: a card that names none
      // cannot be created any more (core/card-project.ts).
      input: { title: 'the feature', description: '', prompt: '', type: 'feature', workspaceId: 'ws-project' },
    })
    ledger.applyRequest('create-card', {
      kind: 'create',
      id: 'card-a',
      input: { title: 'the card', description: '', prompt: 'do it', type: 'task', parentId: 'feature-1' },
    })
    ledger.saveTaskRecord({
      ...ledger.getTask('card-a')!,
      openQuestions: [question()],
      runResults: [{
        id: 'result-1',
        createdAt: NOW - 600,
        result: 'the work of the run',
        steps: [],
        files: [],
        commits: [],
        executionId: 'exec-1',
      }],
    })

    // When the question is escalated through the registry with the operator's words
    ledger.applyRequest('escalate', {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      words: 'decide which report format the board prints',
    })

    // Then the registry holds the new card and the question points at it
    const created = ledger.allTasks().filter(task => task.id !== 'feature-1' && task.id !== 'card-a')
    expect(created).toHaveLength(1)
    expect(created[0]?.title).toBe('decide which report format the board prints')
    expect(created[0]?.description).toContain('which of the two report formats is the standard one?')
    expect(created[0]?.prompt).not.toContain('which of the two report formats is the standard one?')
    expect(created[0]?.parentId).toBe('feature-1')
    expect(ledger.getTask('card-a')?.openQuestions?.[0]?.status).toBe('escalated')
    expect(ledger.getTask('card-a')?.openQuestions?.[0]?.escalatedCardId).toBe(created[0]?.id)
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('operator sees the wire gate accept the escalation and refuse a kind it does not know', () => {
    // Given an escalation of a question into a task
    const accepted = parseActionEnvelope({
      requestId: 'request-1',
      action: { kind: 'escalate-question', taskId: 'card-a', questionId: 'question-1', type: 'task' },
    })

    // And an escalation into a kind this build does not know
    const refused = parseActionEnvelope({
      requestId: 'request-2',
      action: { kind: 'escalate-question', taskId: 'card-a', questionId: 'question-1', type: 'wizard' },
    })

    // When both actions are parsed
    // Then the first passes the gate and the second does not
    expect(accepted?.action.kind).toBe('escalate-question')
    expect(refused).toBeUndefined()
  })

  it('operator sees the wire gate accept the research kind', () => {
    // Given an escalation of a question into a research card
    const accepted = parseActionEnvelope({
      requestId: 'request-3',
      action: { kind: 'escalate-question', taskId: 'card-a', questionId: 'question-1', type: 'research' },
    })

    // When the action is parsed
    // Then it passes the gate with the kind the operator chose
    expect(accepted?.action).toMatchObject({ kind: 'escalate-question', type: 'research' })
  })

  it('operator sees the wire gate carry their own words', () => {
    // Given an escalation that carries the operator's words
    const accepted = parseActionEnvelope({
      requestId: 'request-4',
      action: {
        kind: 'escalate-question',
        taskId: 'card-a',
        questionId: 'question-1',
        type: 'bug',
        words: '  the header is broken  ',
      },
    })

    // When the action is parsed
    // Then the words pass the gate trimmed
    expect(accepted?.action).toMatchObject({ kind: 'escalate-question', type: 'bug', words: 'the header is broken' })
  })

  it('operator sees the wire gate carry the gate options of the new card, and refuse a test mode it does not know', () => {
    // Given an escalation that turns the review and test gates on
    const accepted = parseActionEnvelope({
      requestId: 'request-5',
      action: {
        kind: 'escalate-question',
        taskId: 'card-a',
        questionId: 'question-1',
        type: 'task',
        needReview: true,
        testMode: 'auto',
      },
    })

    // And one that names a test mode this build does not know
    const refused = parseActionEnvelope({
      requestId: 'request-6',
      action: {
        kind: 'escalate-question',
        taskId: 'card-a',
        questionId: 'question-1',
        type: 'task',
        testMode: 'sometimes',
      },
    })

    // When both actions are parsed
    // Then the gates pass and the unknown mode is refused
    expect(accepted?.action).toMatchObject({ kind: 'escalate-question', needReview: true, testMode: 'auto' })
    expect(refused).toBeUndefined()
  })
})

describe('the text limit answering to the board rather than to the escalation', () => {
  it('operator escalating with no question limit sees their own words stored whole', () => {
    // Given a card whose question carries one open question, the board storing no
    // limit on a question, and the operator writing at length
    const tasks = [feature(), sourceCard()]
    const words = lines(40, 'because')

    // When the question is escalated with those words
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      words,
    }, NOW, { id: NEW_CARD_ID, limits: limits({ runResultQuestionMaxLength: UNLIMITED_TEXT_LENGTH }) })

    // Then the history of the question holds the whole of what the person wrote,
    // in one entry — the board's default length is no longer applied to a board
    // that configured none
    const escalated = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    expect(escalated?.entries.some(entry => entry.kind === 'escalation' && entry.text === words)).toBe(true)
    expect(questionEntryRuns(escalated?.entries ?? [])).toHaveLength(1)
  })

  it('operator escalating under a short limit sees their words in pieces that read back whole', () => {
    // Given a board that stores one question entry of at most 120 characters
    const tasks = [feature(), sourceCard()]
    const words = lines(12, 'because')

    // When the question is escalated with those words
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
      words,
    }, NOW, { id: NEW_CARD_ID, limits: limits({ runResultQuestionMaxLength: 120 }) })

    // Then every stored piece fits the limit and the run of them is the whole
    // of what the person wrote
    const escalated = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    const entries = escalated?.entries ?? []
    expect(entries.length).toBeGreaterThan(1)
    expect(entries.every(entry => entry.text.length <= 120)).toBe(true)
    expect(questionEntryRuns(entries).map(run => run.text)).toEqual([words])
  })

  it('operator escalating a question too long for its limit sees the new card told the whole question', () => {
    // Given a board that stores a question of at most 120 characters and a card
    // whose question had to be carried into its own history
    const asked = lines(10, 'reason')
    const stored = question({ text: asked })
    const tasks = [feature(), sourceCard({ openQuestions: [stored] })]

    // When the question is escalated
    const outcome = applyEscalateQuestion(tasks, {
      kind: 'escalate-question',
      taskId: 'card-a',
      questionId: 'question-1',
      type: 'task',
    }, NOW, { id: NEW_CARD_ID, limits: limits({ runResultQuestionMaxLength: 120 }) })

    // Then the new card reads the question as it was written: the board kept the
    // head of a stored text it already holds, and the description repeats the
    // head plus every part the history carries
    const created = outcome.tasks.find(task => task.id === NEW_CARD_ID)
    const kept = outcome.tasks.find(task => task.id === 'card-a')?.openQuestions?.[0]
    expect(created?.description).toContain(questionFullText(kept ?? stored))
    expect(created?.description).toContain('reason 9: the board keeps the head and carries the rest')
  })
})
