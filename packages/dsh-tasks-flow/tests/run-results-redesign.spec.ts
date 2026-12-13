/**
 * The reshaped run result: the short outcome, the raised questions and the
 * prompt snapshot the Host writes.
 *
 * A run result of the new shape says two things: what is now true (`result`)
 * and what a human still has to decide (`openQuestions`, which live on the
 * card rather than on the record). The rules of both live in one module
 * (`core/use-cases/task-result.ts` and `core/tasks.ts`), so these cases pin the
 * behaviour of the core itself, not of one caller of it.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyReportResult, type ReportResultAction } from '../src/core/use-cases/task-result.ts'
import { mergeTaskRecords } from '../src/core/task-merge.ts'
import { reportMissing } from '../src/core/card-phase.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import {
  CARD_OPEN_QUESTIONS_LIMIT,
  RUN_RESULT_RAISED_QUESTIONS_LIMIT,
  createTask,
  normalizeOpenQuestions,
  normalizeRunResults,
  questionCarriesText,
  questionFullText,
  runResultOutcome,
  startExecution,
  type CardOpenQuestion,
  type TaskRecord,
} from '../src/core/tasks.ts'
import {
  DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH,
  DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH,
  DEFAULT_TEXT_LIMITS,
  type TasksFlowTextLimits,
} from '../src/core/text-limits.ts'
import { parseLedger } from '../src/core/store.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

/** One card, stamped before NOW. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id),
    ...extra,
  }
}

/** One record action. */
function recordAction(taskId: string, record: Partial<Extract<ReportResultAction, { operation: 'record' }>['record']> = {}): ReportResultAction {
  return {
    kind: 'report-result',
    taskId,
    operation: 'record',
    record: {
      resultId: 'result-1',
      result: 'the report tool now stores the outcome',
      ...record,
    },
  }
}

/** One card holding one open question. */
function cardWithQuestion(id: string, question: Partial<CardOpenQuestion> = {}): TaskRecord {
  return card(id, {
    openQuestions: [{
      id: 'question-1',
      text: 'which of the two report formats is the standard one?',
      raisedAt: NOW - 500,
      raisedByResultId: 'result-0',
      status: 'open',
      number: 1,
      kind: 'decision',
      entries: [],
      ...question,
    }],
  })
}

describe('the shape of a run result', () => {
  it('operator sees a record of a short outcome stay alive without a full report', () => {
    // Given a card without any history
    const tasks = [card('card-a')]

    // When the model records only what is now true
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the record lives and carries the short outcome
    expect(outcome.applied).toBe(true)
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.result).toBe('the report tool now stores the outcome')
    expect(record?.summary).toBeUndefined()
  })

  it('operator sees a record of a report without a short outcome stay alive too', () => {
    // Given a card without any history
    const tasks = [card('card-a')]

    // When the model records only the full report
    const outcome = applyReportResult(tasks, recordAction('card-a', { result: '   ', summary: 'the whole report' }), NOW)

    // Then the record lives and carries the report
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults?.[0]?.summary).toBe('the whole report')
  })

  it('operator sees a record of neither an outcome nor a report refused', () => {
    // Given a card without any history
    const tasks = [card('card-a')]

    // When the model records a record that says nothing
    const outcome = applyReportResult(tasks, recordAction('card-a', { result: '  ', summary: '  ' }), NOW)

    // Then the write is refused and the card holds no history
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('outcome or a summary')
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
  })

  it('operator sees a record that says nothing lose itself while the other records survive', () => {
    // Given a history of three records, one of which says nothing
    const history = [
      { id: 'result-1', createdAt: NOW - 300, result: 'the first outcome', steps: [], files: [], commits: [] },
      { id: 'result-2', createdAt: NOW - 200, summary: '', result: '', steps: [], files: [], commits: [] },
      { id: 'result-3', createdAt: NOW - 100, summary: 'the third report', steps: [], files: [], commits: [] },
    ]

    // When the history is repaired
    const repaired = normalizeRunResults(history)

    // Then the empty record lost itself and the other two are untouched
    expect(repaired?.map(entry => entry.id)).toEqual(['result-1', 'result-3'])
    expect(repaired?.[0]?.result).toBe('the first outcome')
    expect(repaired?.[1]?.summary).toBe('the third report')
  })

  it('operator reading an old record sees its first line as the outcome', () => {
    // Given a record written before the short outcome existed
    const old = { id: 'result-1', createdAt: NOW - 100, summary: 'the parser now reads UTF-8\n\nthe details follow', steps: [], files: [], commits: [] }

    // When a reader asks for the visible outcome
    const visible = runResultOutcome(old)

    // Then the first line of the report stands in for the short outcome
    expect(visible).toBe('the parser now reads UTF-8')
  })

  it('operator reading a record with a short outcome sees it and not the first line of its report', () => {
    // Given a record of the new shape
    const record = { id: 'result-1', createdAt: NOW - 100, result: 'what is now true', summary: 'the whole report', steps: [], files: [], commits: [] }

    // When a reader asks for the visible outcome
    const visible = runResultOutcome(record)

    // Then the short outcome is what the reader sees
    expect(visible).toBe('what is now true')
  })

  it('operator reading an old record from the ledger sees its report word for word', () => {
    // Given a document written before the short outcome existed
    const document = JSON.stringify([{
      id: 'card-a',
      title: 'card-a',
      description: '',
      prompt: 'do the work',
      status: 'todo',
      createdAt: NOW - 1000,
      updatedAt: NOW - 1000,
      executions: [],
      runResults: [{
        id: 'result-1',
        createdAt: NOW - 100,
        summary: 'the parser now reads UTF-8',
        steps: ['read the file'],
        files: ['src/parser.ts'],
        commits: ['abc1234'],
      }],
    }])

    // When the ledger is read
    const tasks = parseLedger(document)

    // Then the record keeps everything it carried and gains no new field
    const record = tasks[0]?.runResults?.[0]
    expect(record?.summary).toBe('the parser now reads UTF-8')
    expect(record?.result).toBeUndefined()
    expect(record?.steps).toEqual(['read the file'])
    expect(record?.files).toEqual(['src/parser.ts'])
    expect(record?.commits).toEqual(['abc1234'])
  })
})

describe('the bounds of a run result', () => {
  it('operator sees the short outcome cut to the configured length', () => {
    // Given a board that allows twenty characters of short outcome
    const limits: TasksFlowTextLimits = { ...DEFAULT_TEXT_LIMITS, runResultResultMaxLength: 20 }

    // When the model records a long outcome
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', {
      result: 'a short outcome that is longer than twenty characters',
    }), NOW, limits)

    // Then the outcome is cut to the configured length
    expect(outcome.tasks[0]?.runResults?.[0]?.result).toHaveLength(20)
  })

  it('operator sees the default bound of the short outcome at four hundred characters', () => {
    // Given the board's default limits
    // When they are read
    // Then the short outcome is bounded at four hundred characters
    expect(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH).toBe(400)
    expect(DEFAULT_TEXT_LIMITS.runResultResultMaxLength).toBe(400)
  })

  it('operator sees the questions of a run cut to the configured length', () => {
    // Given a board that allows ten characters of question text
    const limits: TasksFlowTextLimits = { ...DEFAULT_TEXT_LIMITS, runResultQuestionMaxLength: 10 }

    // When the model raises a long question
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', {
      openQuestions: ['a question that is much longer than ten characters'],
    }), NOW, limits)

    // Then the question is cut to the configured length
    expect(outcome.tasks[0]?.openQuestions?.[0]?.text).toHaveLength(10)
  })

  it('operator sees a raised question too long for its limit carry the rest of itself in its history', () => {
    // Given a board that holds two hundred characters of one question and a run
    // that has a long question to raise
    const limits: TasksFlowTextLimits = { ...DEFAULT_TEXT_LIMITS, runResultQuestionMaxLength: 200 }
    const asked = Array.from({ length: 8 }, (_, index) => `reason ${String(index)}: the run needs a decision here`).join('\n')

    // When the model raises that question
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', { openQuestions: [asked] }), NOW, limits)
    const raised = outcome.tasks[0]?.openQuestions?.[0]

    // Then the row of the card fits the limit and the whole of the question is
    // readable again from the history of the question
    expect((raised?.text.length ?? 0) <= 200).toBe(true)
    expect(questionCarriesText(raised ?? { entries: [] })).toBe(true)
    expect(questionFullText(raised ?? { text: '', raisedAt: 0, status: 'open', kind: 'decision', entries: [] })).toBe(asked)
  })

  it('operator sees a question longer than the board default read back whole', () => {
    // Given a board nobody configured (so the default length of a question is in
    // force) and a question three times that length
    const asked = Array.from({ length: 30 }, (_, index) => `reason ${String(index)}: the board used to drop this text`).join('\n')

    // When a run raises that question
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', { openQuestions: [asked] }), NOW)
    const raised = outcome.tasks[0]?.openQuestions?.[0]

    // Then the whole of it is still readable, and a reload of the card reads it
    // just as well: the board no longer throws away what does not fit
    expect(questionFullText(raised ?? { id: '', text: '', raisedAt: 0, status: 'open', kind: 'decision', entries: [] })).toBe(asked)
    const [reloaded] = normalizeOpenQuestions([raised]) ?? []
    expect(questionFullText(reloaded ?? raised ?? { id: '', text: '', raisedAt: 0, status: 'open', kind: 'decision', entries: [] })).toBe(asked)
  })

  it('operator sees the default bound of a question at five hundred characters', () => {
    // Given the board's default limits
    // When they are read
    // Then a question is bounded at five hundred characters
    expect(DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH).toBe(500)
    expect(DEFAULT_TEXT_LIMITS.runResultQuestionMaxLength).toBe(500)
  })

  it('operator sees the questions of a run lose their blanks and their repeats', () => {
    // Given a model that repeats itself and leaves a blank line
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', {
      openQuestions: ['which format is the standard one?', '   ', 'which format is the standard one?'],
    }), NOW)

    // When the board takes the questions of that run
    // Then the card holds one question
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
    expect(outcome.tasks[0]?.openQuestions?.[0]?.text).toBe('which format is the standard one?')
  })

  it('operator sees the questions of a run capped in count', () => {
    // Given a model that raises more questions than the board keeps
    const raised = Array.from({ length: RUN_RESULT_RAISED_QUESTIONS_LIMIT + 5 }, (_, index) => `question number ${String(index)}`)

    // When the model records them
    const outcome = applyReportResult([card('card-a')], recordAction('card-a', { openQuestions: raised }), NOW)

    // Then only the board's own number of questions survives, on the card and in
    // the trace of the record alike
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(RUN_RESULT_RAISED_QUESTIONS_LIMIT)
    expect(outcome.tasks[0]?.runResults?.[0]?.raisedQuestions).toHaveLength(RUN_RESULT_RAISED_QUESTIONS_LIMIT)
  })

  it('operator sees the questions of a card capped in count', () => {
    // Given a card carrying more questions than the board keeps
    const raised = Array.from({ length: CARD_OPEN_QUESTIONS_LIMIT + 5 }, (_, index) => ({
      id: `question-${String(index)}`,
      text: `question number ${String(index)}`,
      raisedAt: NOW - index,
      status: 'open' as const,
    }))

    // When the card's questions are repaired
    const questions = normalizeOpenQuestions(raised)

    // Then only the board's own number of questions survives
    expect(questions).toHaveLength(CARD_OPEN_QUESTIONS_LIMIT)
  })
})

describe('the open questions of a card', () => {
  it('operator sees a raised question appended to the card and traced in the record', () => {
    // Given a card without any question
    const tasks = [card('card-a')]

    // When the model records a run that raised one question
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      openQuestions: ['which of the two report formats is the standard one?'],
    }), NOW)

    // Then the card carries the question and the record traces what it raised
    const question = outcome.tasks[0]?.openQuestions?.[0]
    expect(question?.text).toBe('which of the two report formats is the standard one?')
    expect(question?.status).toBe('open')
    expect(question?.raisedAt).toBe(NOW)
    expect(question?.raisedByResultId).toBe('result-1')
    expect(outcome.tasks[0]?.runResults?.[0]?.raisedQuestions).toEqual(['which of the two report formats is the standard one?'])
  })

  it('operator sees the same question raised twice kept as one question on the card', () => {
    // Given a card that already carries the question
    const tasks = [cardWithQuestion('card-a')]

    // When a later run raises the same question
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      openQuestions: ['which of the two report formats is the standard one?'],
    }), NOW)

    // Then the card still carries one question
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
  })

  it('operator sees a closed question closed on the card', () => {
    // Given a card carrying an open question
    const tasks = [cardWithQuestion('card-a')]

    // When a later run closes that question
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      resolvedQuestions: ['question-1'],
    }), NOW)

    // Then the question is closed and keeps its text
    const question = outcome.tasks[0]?.openQuestions?.[0]
    expect(question?.status).toBe('resolved')
    expect(question?.resolvedAt).toBe(NOW)
    expect(question?.text).toBe('which of the two report formats is the standard one?')
  })

  it('operator closing a question sees it closed on the card', () => {
    // Given a card carrying an open question
    const tasks = [cardWithQuestion('card-a')]

    // When the human closes it by id
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'resolve-question',
      questionId: 'question-1',
    }, NOW)

    // Then the question is closed
    expect(outcome.applied).toBe(true)
    expect(outcome.questionId).toBe('question-1')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.status).toBe('resolved')
  })

  it('operator closing a question the card does not carry sees the close refused', () => {
    // Given a card carrying one question
    const tasks = [cardWithQuestion('card-a')]

    // When the human closes another one
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'resolve-question',
      questionId: 'question-9',
    }, NOW)

    // Then the write is refused and the question stays open
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('no open question with that id')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.status).toBe('open')
  })

  it('operator sees the questions of a card survive the deletion of the record that raised them', () => {
    // Given a card whose run raised a question
    const recorded = applyReportResult([card('card-a')], recordAction('card-a', {
      openQuestions: ['which of the two report formats is the standard one?'],
    }), NOW)

    // When that record is deleted
    const outcome = applyReportResult(recorded.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-1',
    }, NOW + 1)

    // Then the card holds no record and still carries the question
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
  })

  it('operator sees the questions of a card survive the clearing of the whole history', () => {
    // Given a card whose run raised a question
    const recorded = applyReportResult([card('card-a')], recordAction('card-a', {
      openQuestions: ['which of the two report formats is the standard one?'],
    }), NOW)

    // When the history is cleared
    const outcome = applyReportResult(recorded.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'clear',
    }, NOW + 1)

    // Then the card holds no record and still carries the question
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
    expect(outcome.tasks[0]?.openQuestions).toHaveLength(1)
  })

  it('operator sees an archived card refuse to raise a question', () => {
    // Given an archived card
    const tasks = [card('card-a', { archivedAt: NOW - 100 })]

    // When a run tries to raise a question on it
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      openQuestions: ['which of the two report formats is the standard one?'],
    }), NOW)

    // Then the write is refused and the card carries no question
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('read-only')
    expect(outcome.tasks[0]?.openQuestions).toBeUndefined()
  })

  it('operator sees a whole-card write merge the questions of both sides by id', () => {
    // Given a card the board holds and a snapshot taken before a question was raised
    const existing = cardWithQuestion('card-a')
    const incoming = card('card-a', {
      openQuestions: [{
        id: 'question-2',
        text: 'shall the card keep the old format as well?',
        raisedAt: NOW - 100,
        raisedByResultId: 'result-2',
        status: 'open',
        number: 2,
        kind: 'decision',
        entries: [],
      }],
    })

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then both questions survive
    expect(merged.openQuestions?.map(question => question.id)).toEqual(['question-1', 'question-2'])
  })

  it('operator sees a whole-card write keep a question the snapshot does not carry', () => {
    // Given a card the board holds with one question and a snapshot without any
    const existing = cardWithQuestion('card-a')
    const incoming = card('card-a')

    // When the snapshot is written back
    const merged = mergeTaskRecords(existing, incoming)

    // Then the question of the board survives
    expect(merged.openQuestions).toHaveLength(1)
    expect(merged.openQuestions?.[0]?.id).toBe('question-1')
  })

  it('operator restoring a browser backup that carries the questions sees them carried into the board', () => {
    // Given a browser document that carries one card with one question
    const envelope = {
      requestId: 'request-1',
      action: {
        kind: 'import',
        sourceId: 'browser',
        tasks: [{
          id: 'card-a',
          title: 'card-a',
          description: '',
          prompt: 'do the work',
          status: 'todo',
          createdAt: NOW - 1000,
          updatedAt: NOW - 1000,
          executions: [],
          openQuestions: [{
            id: 'question-1',
            text: 'which of the two report formats is the standard one?',
            raisedAt: NOW - 500,
            status: 'open',
          }],
        }],
      },
    }

    // When the action is parsed
    const parsed = parseActionEnvelope(envelope)

    // Then the imported card carries the question
    const action = parsed?.action
    expect(action?.kind).toBe('import')
    const tasks = action?.kind === 'import' ? action.tasks : []
    expect(tasks[0]?.openQuestions?.[0]?.text).toBe('which of the two report formats is the standard one?')
  })
})

describe('the prompt snapshot of a run', () => {
  it('operator sees the Host write the snapshot of the run into the record of that run', () => {
    // Given a card that holds the record of a finished run
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, result: 'the outcome', steps: [], files: [], commits: [] }],
    })]

    // When the Host attaches the assembled prompt of that run
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'attach-prompt',
      resultId: 'result-1',
      prompt: 'do the work\n\nReport this run on card card-a.',
    }, NOW)

    // Then the record carries the snapshot
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults?.[0]?.prompt).toBe('do the work\n\nReport this run on card card-a.')
  })

  it('operator sees the Host keep the snapshot the model brought itself', () => {
    // Given a card whose record already carries the model's own snapshot
    const tasks = [card('card-a', {
      runResults: [{
        id: 'result-1',
        createdAt: NOW - 100,
        result: 'the outcome',
        steps: [],
        files: [],
        commits: [],
        prompt: 'the prompt the model saw',
      }],
    })]

    // When the Host attaches the assembled prompt of that run
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'attach-prompt',
      resultId: 'result-1',
      prompt: 'the assembled prompt of the run',
    }, NOW)

    // Then the record keeps the snapshot it had
    expect(outcome.tasks[0]?.runResults?.[0]?.prompt).toBe('the prompt the model saw')
  })

  it('operator sees the snapshot of the run cut to the configured length', () => {
    // Given a board that allows twenty characters of snapshot
    const limits: TasksFlowTextLimits = { ...DEFAULT_TEXT_LIMITS, runResultPromptSnapshotMaxLength: 20 }

    // Given a card that holds the record of a finished run
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, result: 'the outcome', steps: [], files: [], commits: [] }],
    })]

    // When the Host attaches a long prompt
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'attach-prompt',
      resultId: 'result-1',
      prompt: 'a very long assembled prompt of the run',
    }, NOW, limits)

    // Then the snapshot is cut to the configured length
    expect(outcome.tasks[0]?.runResults?.[0]?.prompt).toHaveLength(20)
  })

  it('operator sees the Host write the snapshot into the record of the run that closed', () => {
    // Given a ledger holding a card whose run is still open
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-snapshot-'))
    const ledger = new HostTaskLedger(root, () => NOW)
    const opened = startExecution(card('card-a'), NOW - 100, 'exec-1').task
    ledger.saveTaskRecord(opened)
    // And the Host composed the prompt of that run
    ledger.attachPrompt('card-a', 'exec-1', 'do the work\n\nReport this run on card card-a.')

    // When the model writes the record of the run and the run closes
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', result: 'the outcome of the run' },
    })
    ledger.settle('card-a', 'exec-1', 'succeeded')

    // Then the record of that run carries the snapshot of its prompt
    const record = ledger.getTask('card-a')?.runResults?.[0]
    expect(record?.prompt).toBe('do the work\n\nReport this run on card card-a.')
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })
})

describe('the report request of a card', () => {
  it('operator sees a card that asks for a report satisfied by a record that carries only the short outcome', () => {
    // Given a card that asks for a report and a run that started at NOW
    const asking = card('card-a', { reportResults: true })
    const execution = { id: 'exec-1', sessionId: 'session-1', startedAt: NOW - 100, endedAt: undefined, result: undefined, error: undefined }

    // When the run wrote only the short outcome
    const answered = { ...asking, runResults: [{ id: 'result-1', createdAt: NOW, result: 'the outcome', steps: [], files: [], commits: [] }] }

    // Then the card owes no report any more
    expect(reportMissing(asking, execution)).toBe(true)
    expect(reportMissing(answered, execution)).toBe(false)
  })
})

describe('the wire gate of a report', () => {
  it('operator sees a record that carries only the short outcome pass the gate', () => {
    // Given a report action whose record carries only the short outcome
    const envelope = {
      requestId: 'request-1',
      action: {
        kind: 'report-result',
        taskId: 'card-a',
        operation: 'record',
        record: { resultId: 'result-1', result: 'the outcome of the run' },
      },
    }

    // When the action is parsed
    const parsed = parseActionEnvelope(envelope)

    // Then the action passes
    expect(parsed?.action.kind).toBe('report-result')
  })

  it('operator sees a record that carries neither the short outcome nor the report refused by the gate', () => {
    // Given a report action whose record says nothing
    const envelope = {
      requestId: 'request-1',
      action: {
        kind: 'report-result',
        taskId: 'card-a',
        operation: 'record',
        record: { resultId: 'result-1', result: '  ', summary: '  ' },
      },
    }

    // When the action is parsed
    const parsed = parseActionEnvelope(envelope)

    // Then the gate refuses it
    expect(parsed).toBeUndefined()
  })

  it('operator sees a report action that carries the questions of the run pass the gate', () => {
    // Given a report action whose record carries the questions of the run
    const envelope = {
      requestId: 'request-1',
      action: {
        kind: 'report-result',
        taskId: 'card-a',
        operation: 'record',
        record: {
          resultId: 'result-1',
          result: 'the outcome of the run',
          openQuestions: ['which of the two report formats is the standard one?'],
        },
      },
    }

    // When the action is parsed
    const parsed = parseActionEnvelope(envelope)

    // Then the action passes
    expect(parsed?.action.kind).toBe('report-result')
  })
})
