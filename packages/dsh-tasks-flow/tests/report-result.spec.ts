/**
 * The rules of one card's run-result history.
 *
 * A card keeps what its runs produced, and these cases pin the rules that
 * decide what a report action may do to that history: what a record must
 * carry, how its text is bounded, which facts of the run no edit may
 * rewrite, and the two cards that refuse the write (one this board does not
 * know, one that is archived).
 *
 * The module under test is the single source of those rules: the Host ledger,
 * the wire gate and the agent tool all go through it, so a rule can never be
 * decided twice.
 */
import { describe, expect, it } from 'vitest'
import {
  applyReportResult,
  type ReportResultAction,
} from '../src/core/use-cases/task-result.ts'
import {
  RUN_RESULT_COMMITS_LIMIT,
  createTask,
  type CardOpenQuestion,
  type TaskRecord,
} from '../src/core/tasks.ts'
import { hasOperatorMark } from '../src/core/card-results.ts'
import { DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH, DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH } from '../src/core/text-limits.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

/** One card, stamped before NOW, optionally carrying a run history. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id),
    ...extra,
  }
}

/** One card whose run is still open: the execution has not settled. */
function cardWithOpenRun(id: string): TaskRecord {
  return card(id, {
    executions: [{
      id: 'exec-1',
      sessionId: 'session-1',
      startedAt: NOW - 500,
      endedAt: undefined,
      result: undefined,
      error: undefined,
    }],
  })
}

/** One record action. */
function recordAction(taskId: string, record: Partial<Extract<ReportResultAction, { operation: 'record' }>['record']> = {}): ReportResultAction {
  return {
    kind: 'report-result',
    taskId,
    operation: 'record',
    record: {
      resultId: 'result-1',
      summary: 'shipped the report tool',
      ...record,
    },
  }
}

describe('the run-result rules of a card', () => {
  it('operator recording a result appends it to the end of the card history', () => {
    // Given a card that already holds one result
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-0', createdAt: NOW - 100, summary: 'the first run', steps: [], files: [], commits: [] }],
    })]

    // When the operator records another result
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the new result sits at the end and the older one is untouched
    expect(outcome.applied).toBe(true)
    expect(outcome.resultId).toBe('result-1')
    const history = outcome.tasks[0]?.runResults ?? []
    expect(history.map(entry => entry.id)).toEqual(['result-0', 'result-1'])
    expect(history[0]?.summary).toBe('the first run')
    expect(history[1]?.summary).toBe('shipped the report tool')
    expect(history[1]?.createdAt).toBe(NOW)
  })

  it('operator recording a result without a summary is refused', () => {
    // Given a card and a record that says nothing
    const tasks = [card('card-a')]

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', { summary: '   ' }), NOW)

    // Then the write is refused and the card keeps no history at all
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('summary')
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
  })

  it('operator recording a result keeps the facts the run asserted about itself', () => {
    // Given a card and a record that names its prompt, execution and session
    const tasks = [card('card-a')]

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      prompt: 'do the work',
      executionId: 'exec-1',
      sessionId: 'session-1',
      steps: ['read the card', 'wrote the tool'],
      files: ['src/host/agent-tools.ts'],
      commits: ['abc1234'],
    }), NOW)

    // Then the record carries the summary, the lists and the facts of the run
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.prompt).toBe('do the work')
    expect(record?.executionId).toBe('exec-1')
    expect(record?.sessionId).toBe('session-1')
    expect(record?.steps).toEqual(['read the card', 'wrote the tool'])
    expect(record?.files).toEqual(['src/host/agent-tools.ts'])
    expect(record?.commits).toEqual(['abc1234'])
  })

  it('operator recording a result sees its text trimmed, deduplicated and bounded', () => {
    // Given a record whose lists repeat entries and whose summary is overlong
    const tasks = [card('card-a')]

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      summary: 's'.repeat(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH + 100),
      steps: [' first ', 'second', 'first', '', 'second'],
      files: ['a.ts', 'a.ts'],
      commits: ['c1', ' c1 '],
    }), NOW)

    // Then the summary is bounded and every list holds one copy of each entry
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.summary?.length).toBe(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH)
    expect(record?.steps).toEqual(['first', 'second'])
    expect(record?.files).toEqual(['a.ts'])
    expect(record?.commits).toEqual(['c1'])
  })

  it('operator recording a result under an id the card already holds is refused', () => {
    // Given a card that already holds the result id
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, summary: 'the first run', steps: [], files: [], commits: [] }],
    })]

    // When the operator records another result under that id
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the write is refused and the history keeps its one record
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('already holds')
    expect(outcome.tasks[0]?.runResults).toHaveLength(1)
  })

  it('operator recording many results keeps every one of them', () => {
    // Given a card and ten recorded results
    const tasks = [card('card-a')]

    // When the operator records them one after another
    let current = tasks
    for (let index = 0; index < 10; index += 1) {
      const outcome = applyReportResult(current, recordAction('card-a', {
        resultId: `result-${String(index)}`,
        summary: `run ${String(index)}`,
      }), NOW + index)
      current = [...outcome.tasks]
    }

    // Then the card holds ten distinct results in the order they were written
    const history = current[0]?.runResults ?? []
    expect(history).toHaveLength(10)
    expect(history.map(entry => entry.id)).toEqual(Array.from({ length: 10 }, (_, index) => `result-${String(index)}`))
  })

  it('operator recording a result while the run is still open is allowed', () => {
    // Given a card whose execution has not settled yet
    const tasks = [cardWithOpenRun('card-a')]

    // When the operator records the result of that run
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the write lands: the history is not frozen card content
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults).toHaveLength(1)
  })

  it('operator editing a result rewrites its text and leaves the facts of the run alone', () => {
    // Given a card holding a recorded result with a prompt and an execution
    const tasks = [card('card-a', {
      runResults: [{
        id: 'result-1',
        createdAt: NOW - 100,
        summary: 'the first wording',
        steps: ['one step'],
        files: ['a.ts'],
        commits: ['abc1234'],
        prompt: 'do the work',
        executionId: 'exec-1',
        sessionId: 'session-1',
      }],
    })]

    // When the operator rewrites the text of that result
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'update',
      resultId: 'result-1',
      patch: { summary: 'the second wording', steps: ['two steps'], files: [], commits: [] },
    }, NOW)

    // Then the text changed and the facts of the run stayed what they were
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.summary).toBe('the second wording')
    expect(record?.steps).toEqual(['two steps'])
    expect(record?.files).toEqual([])
    expect(record?.commits).toEqual([])
    expect(record?.prompt).toBe('do the work')
    expect(record?.executionId).toBe('exec-1')
    expect(record?.sessionId).toBe('session-1')
    expect(record?.createdAt).toBe(NOW - 100)
    expect(record?.editedAt).toBe(NOW)
  })

  it('operator editing a result that tries to rewrite a fact of the run is refused', () => {
    // Given a card holding one recorded result
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, summary: 'the first wording', steps: [], files: [], commits: [] }],
    })]

    // When the operator tries to rewrite the prompt snapshot of that result
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'update',
      resultId: 'result-1',
      patch: { summary: 'the second wording', prompt: 'a different prompt' },
    } as unknown as ReportResultAction, NOW)

    // Then the write is refused and the record keeps its wording
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('facts of a run')
    expect(outcome.tasks[0]?.runResults?.[0]?.summary).toBe('the first wording')
  })

  it('operator recording a result the board cuts sees the record remember the cut', () => {
    // Given a record whose short outcome is longer than the limit of the board
    const tasks = [card('card-a')]

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      result: 'r'.repeat(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH + 50),
      summary: undefined,
    }), NOW)

    // Then the outcome is stored cut, and the record says that it is a piece
    // of a longer text
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.result?.length).toBe(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH)
    expect(record?.resultTruncated).toBe(true)
    expect(record?.summaryTruncated).toBeUndefined()
  })

  it('operator recording a result that fits sees no mark of a cut', () => {
    // Given a record whose texts are shorter than the limits of the board
    const tasks = [card('card-a')]

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      result: 'the widget is added',
    }), NOW)

    // Then the record carries no mark of a cut
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.resultTruncated).toBeUndefined()
    expect(record?.summaryTruncated).toBeUndefined()
  })

  it('operator editing a result that fits again sees the mark of the cut gone', () => {
    // Given a card whose only record was cut by the limit of the board
    const tasks = [card('card-a')]

    // When the operator records a long outcome and then rewrites it within the limit
    const recorded = applyReportResult(tasks, recordAction('card-a', {
      result: 'r'.repeat(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH + 50),
      summary: undefined,
    }), NOW)
    const outcome = applyReportResult(recorded.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'update',
      resultId: 'result-1',
      patch: { result: 'the widget is added, told plainly' },
    }, NOW)

    // Then the mark of the cut is gone: the text fits the limit now
    const record = outcome.tasks[0]?.runResults?.[0]
    expect(record?.result).toBe('the widget is added, told plainly')
    expect(record?.resultTruncated).toBeUndefined()
  })

  it('operator editing a result the card does not hold is refused', () => {
    // Given a card holding one recorded result
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, summary: 'the first wording', steps: [], files: [], commits: [] }],
    })]

    // When the operator edits another one
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'update',
      resultId: 'result-9',
      patch: { summary: 'the second wording' },
    }, NOW)

    // Then the write is refused and the history is unchanged
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('no run result with that id')
    expect(outcome.tasks[0]?.runResults?.[0]?.summary).toBe('the first wording')
  })

  it('operator deleting a result keeps the other results of the card', () => {
    // Given a card holding two recorded results
    const tasks = [card('card-a', {
      runResults: [
        { id: 'result-1', createdAt: NOW - 200, summary: 'the first run', steps: [], files: [], commits: [] },
        { id: 'result-2', createdAt: NOW - 100, summary: 'the second run', steps: [], files: [], commits: [] },
      ],
    })]

    // When the operator deletes the first one
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-1',
    }, NOW)

    // Then only the second result is left
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults?.map(entry => entry.id)).toEqual(['result-2'])
  })

  it('operator deleting the last result leaves the card without the field at all', () => {
    // Given a card holding one recorded result
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, summary: 'the only run', steps: [], files: [], commits: [] }],
    })]

    // When the operator deletes it
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-1',
    }, NOW)

    // Then the card carries no history, exactly like a card that never had one
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
    expect(Object.hasOwn(JSON.parse(JSON.stringify(outcome.tasks[0])), 'runResults')).toBe(false)
  })

  it('operator deleting a result the card does not hold is refused', () => {
    // Given a card holding one recorded result
    const tasks = [card('card-a', {
      runResults: [{ id: 'result-1', createdAt: NOW - 100, summary: 'the only run', steps: [], files: [], commits: [] }],
    })]

    // When the operator deletes another one
    const outcome = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-9',
    }, NOW)

    // Then the write is refused and the history is unchanged
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('no run result with that id')
    expect(outcome.tasks[0]?.runResults).toHaveLength(1)
  })

  it('operator clearing the history empties it and clearing again changes nothing', () => {
    // Given a card holding two recorded results
    const tasks = [card('card-a', {
      runResults: [
        { id: 'result-1', createdAt: NOW - 200, summary: 'the first run', steps: [], files: [], commits: [] },
        { id: 'result-2', createdAt: NOW - 100, summary: 'the second run', steps: [], files: [], commits: [] },
      ],
    })]

    // When the operator clears the history and clears it again
    const cleared = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'clear',
    }, NOW)
    const clearedAgain = applyReportResult(cleared.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'clear',
    }, NOW + 10)

    // Then the history is gone and the second clear is accepted without a change
    expect(cleared.applied).toBe(true)
    expect(cleared.tasks[0]?.runResults).toBeUndefined()
    expect(clearedAgain.applied).toBe(true)
    expect(clearedAgain.tasks[0]?.updatedAt).toBe(cleared.tasks[0]?.updatedAt)
  })

  it('operator reporting on an archived card is refused', () => {
    // Given an archived card
    const tasks = [{ ...card('card-a'), archivedAt: NOW - 100 }]

    // When the operator records a result on it
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the write is refused and the card keeps no history
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('archived')
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
  })

  it('operator reporting on a card this board does not know is refused', () => {
    // Given a board holding another card only
    const tasks = [card('card-b')]

    // When the operator records a result on an unknown card
    const outcome = applyReportResult(tasks, recordAction('card-a'), NOW)

    // Then the write is refused and nothing changed
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('task not found')
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
  })

  it('operator sees the number of commits a record may carry bounded', () => {
    // Given a record that names more commits than the board keeps
    const tasks = [card('card-a')]
    const commits = Array.from({ length: RUN_RESULT_COMMITS_LIMIT + 10 }, (_, index) => `commit ${String(index)}`)

    // When the operator records it
    const outcome = applyReportResult(tasks, recordAction('card-a', { commits }), NOW)

    // Then the record keeps as many commits as the board allows
    expect(outcome.tasks[0]?.runResults?.[0]?.commits).toHaveLength(RUN_RESULT_COMMITS_LIMIT)
  })
})

/** One open question of a card, as the card stores it. */
function question(extra: Partial<CardOpenQuestion> = {}): CardOpenQuestion {
  return {
    id: 'question-1',
    text: 'which of the two report formats is the standard one?',
    raisedAt: NOW - 500,
    number: 1,
    kind: 'decision',
    entries: [],
    status: 'open',
    ...extra,
  }
}

/** One question action. */
function questionAction(
  operation: 'comment-question' | 'answer-question' | 'reopen-question' | 'delete-explanation' | 'question-from-explanation',
  fields: Record<string, unknown> = {},
): ReportResultAction {
  return { kind: 'report-result', taskId: 'card-a', operation, questionId: 'question-1', ...fields } as unknown as ReportResultAction
}

describe('the question actions of a card', () => {
  it('operator writing a comment leaves it on the question and keeps the question open', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the operator writes a comment on it
    const outcome = applyReportResult(tasks, questionAction('comment-question', { text: '  use the short format  ' }), NOW)

    // Then the comment is in the history of the question, written by the person
    // in their own trimmed words, and the question still waits for a decision
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.status).toBe('open')
    expect(updated?.entries).toHaveLength(1)
    expect(updated?.entries[0]).toMatchObject({ kind: 'comment', author: 'operator', text: 'use the short format', at: NOW })
  })

  it('operator adding the explanation leaves ONE line in the history, anchored to it', () => {
    // Given a card whose question carries an explanation the run wrote
    const tasks = [card('card-a', {
      openQuestions: [question({
        entries: [{ id: 'question-entry-1-1', at: NOW - 400, kind: 'explanation', author: 'model', text: 'the short format is the standard' }],
      })],
    })]

    // When the operator adds the explanation to the comments as the link line
    const outcome = applyReportResult(tasks, questionAction('comment-question', { text: 'Open explanation', linksExplanation: 'question-entry-1-1' }), NOW)

    // Then the history carries one short comment of the person, pointing at the
    // explanation entry by its id — and not a copy of its text
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.entries).toHaveLength(2)
    expect(updated?.entries[1]).toMatchObject({ kind: 'comment', author: 'operator', text: 'Open explanation', linksExplanation: 'question-entry-1-1' })
  })

  it('operator linking an explanation the question does not carry is refused, entry and all', () => {
    // Given a card whose question carries an explanation and a plain comment
    const tasks = [card('card-a', {
      openQuestions: [question({
        entries: [
          { id: 'question-entry-1-1', at: NOW - 400, kind: 'explanation', author: 'model', text: 'the short format is the standard' },
          { id: 'question-entry-2-1', at: NOW - 300, kind: 'comment', author: 'operator', text: 'noted' },
        ],
      })],
    })]

    // When a comment names an anchor that is gone, and when it names a comment
    const stale = applyReportResult(tasks, questionAction('comment-question', { text: 'Open explanation', linksExplanation: 'question-entry-gone' }), NOW)
    const notExplanation = applyReportResult(tasks, questionAction('comment-question', { text: 'Open explanation', linksExplanation: 'question-entry-2-1' }), NOW)

    // Then both are refused by name: a link never points at nothing, and never
    // at a thing that was not an explanation
    expect(stale.applied).toBe(false)
    expect(stale.error).toBe('this question carries no explanation entry with that id')
    expect(stale.tasks).toBe(tasks)
    expect(notExplanation.applied).toBe(false)
    expect(notExplanation.error).toBe('this question carries no explanation entry with that id')
  })

  it('operator saving a comment as an architectural decision gives a decision entry', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the operator writes the same words with the decision flag
    const outcome = applyReportResult(tasks, questionAction('comment-question', { text: 'the short format is the standard', decision: true }), NOW)

    // Then the entry is a decision of the person, and the tile mark sees it
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.entries[0]).toMatchObject({ kind: 'decision', author: 'operator', text: 'the short format is the standard' })
    expect(hasOperatorMark(updated as CardOpenQuestion)).toBe(true)
  })

  it('operator seeing a run explain a question finds it unmoved and unmarked', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the model answers it with an explanation
    const outcome = applyReportResult(tasks, questionAction('answer-question', { text: 'the short format is used by the board', executionId: 'exec-1' }), NOW)

    // Then the explanation is in the history, written by the model, and the
    // question is exactly as open as it was, with no mark of a human position
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.status).toBe('open')
    expect(updated?.entries).toEqual([
      { id: expect.any(String), at: NOW, kind: 'explanation', author: 'model', text: 'the short format is used by the board', executionId: 'exec-1' },
    ])
    expect(hasOperatorMark(updated as CardOpenQuestion)).toBe(false)
  })

  it('operator sees a run explaining a closed question leave it closed', () => {
    // Given a question the operator already closed
    const tasks = [card('card-a', { openQuestions: [question({ status: 'resolved', resolvedAt: NOW - 100 })] })]

    // When the model writes an explanation on it
    const outcome = applyReportResult(tasks, questionAction('answer-question', { text: 'for the record: the short format won' }), NOW)

    // Then the explanation lands and the question keeps its closed state
    expect(outcome.applied).toBe(true)
    expect(outcome.tasks[0]?.openQuestions?.[0]?.status).toBe('resolved')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.entries?.[0]?.kind).toBe('explanation')
  })

  it('operator sees a run that marks a decision through its answer refused', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the model answers it and states the decision flag of the person
    const outcome = applyReportResult(tasks, questionAction('answer-question', { text: 'the short format is the standard', decision: true }), NOW)

    // Then the write is refused by name and the question remembers nothing
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('operator')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.entries).toEqual([])
  })

  it('operator sees a run that writes an entry in their name refused', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the model's answer claims the author of the person
    const outcome = applyReportResult(tasks, questionAction('answer-question', { text: 'the short format is the standard', author: 'operator' }), NOW)

    // Then the claim is refused: the author of an entry is the action's own
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('author')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.entries).toEqual([])
  })

  it('operator writing a comment without text is refused', () => {
    // Given a card whose run left one open question
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the operator sends a comment of blanks
    const outcome = applyReportResult(tasks, questionAction('comment-question', { text: '   ' }), NOW)

    // Then the write is refused and nothing is recorded
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('text')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.entries).toEqual([])
  })

  it('operator reopening a closed question brings it back with its history', () => {
    // Given a question the operator closed after leaving a decision on it
    const closed = question({
      status: 'resolved',
      resolvedAt: NOW - 200,
      escalatedCardId: 'card-escalated',
      entries: [{ id: 'entry-1', at: NOW - 300, kind: 'decision', author: 'operator', text: 'the short format is the standard' }],
    })
    const tasks = [card('card-a', { openQuestions: [closed] })]

    // When the operator reopens it
    const outcome = applyReportResult(tasks, questionAction('reopen-question'), NOW)

    // Then it waits for a decision again, its history and the decision intact
    expect(outcome.applied).toBe(true)
    const reopened = outcome.tasks[0]?.openQuestions?.[0]
    expect(reopened?.status).toBe('open')
    expect(reopened?.resolvedAt).toBeUndefined()
    expect(reopened?.escalatedCardId).toBeUndefined()
    expect(reopened?.entries?.map(entry => entry.text)).toEqual(['the short format is the standard'])
    expect(hasOperatorMark(reopened as CardOpenQuestion)).toBe(true)
  })

  it('operator reopening a question the card does not hold is refused', () => {
    // Given a card that holds no such question
    const tasks = [card('card-a')]

    // When the operator asks to reopen it
    const outcome = applyReportResult(tasks, questionAction('reopen-question'), NOW)

    // Then the write is refused by name
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('question')
  })

  it('operator deleting the explanation takes away the newest explanation entry only', () => {
    // Given a question whose model wrote two explanations, with a comment between
    const withEntries = question({
      entries: [
        { id: 'entry-1', at: NOW - 400, kind: 'explanation', author: 'model', text: 'the first answer' },
        { id: 'entry-2', at: NOW - 300, kind: 'comment', author: 'operator', text: 'not clear enough' },
        { id: 'entry-3', at: NOW - 200, kind: 'explanation', author: 'model', text: 'the second answer' },
      ],
    })
    const tasks = [card('card-a', { openQuestions: [withEntries] })]

    // When the operator deletes the explanation from the window
    const outcome = applyReportResult(tasks, questionAction('delete-explanation'), NOW)

    // Then the newest explanation is gone, the comment and the older explanation
    // stay, and the question keeps its text and its open state
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.status).toBe('open')
    expect(updated?.text).toBe('which of the two report formats is the standard one?')
    expect(updated?.entries?.map(e => [e.id, e.kind])).toEqual([
      ['entry-1', 'explanation'],
      ['entry-2', 'comment'],
    ])
  })

  it('operator deleting an explanation a question does not carry is refused', () => {
    // Given a question that carries no explanation
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the operator asks to delete the explanation anyway
    const outcome = applyReportResult(tasks, questionAction('delete-explanation'), NOW)

    // Then the write is refused by name and the card is untouched
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('explanation')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.entries).toEqual([])
  })

  it('operator changing the main question lets the explanation become the question text', () => {
    // Given a question whose last entry is the model's explanation
    const withEntry = question({
      entries: [
        { id: 'entry-1', at: NOW - 300, kind: 'comment', author: 'operator', text: 'say it plainly' },
        { id: 'entry-2', at: NOW - 200, kind: 'explanation', author: 'model', text: '  does the short format need a default?  ' },
      ],
    })
    const tasks = [card('card-a', { openQuestions: [withEntry] })]

    // When the operator asks that the explanation replace the question
    const outcome = applyReportResult(tasks, questionAction('question-from-explanation'), NOW)

    // Then the trimmed explanation is the question now, its entry is gone, the
    // comment stays, and the question keeps its open state
    expect(outcome.applied).toBe(true)
    const updated = outcome.tasks[0]?.openQuestions?.[0]
    expect(updated?.text).toBe('does the short format need a default?')
    expect(updated?.status).toBe('open')
    expect(updated?.entries?.map(e => [e.id, e.kind])).toEqual([['entry-1', 'comment']])
  })

  it('operator changing the main question of a question without an explanation is refused', () => {
    // Given a question that carries no explanation
    const tasks = [card('card-a', { openQuestions: [question()] })]

    // When the operator asks that its explanation replace the question
    const outcome = applyReportResult(tasks, questionAction('question-from-explanation'), NOW)

    // Then the write is refused and the question keeps its own text
    expect(outcome.applied).toBe(false)
    expect(outcome.error).toContain('explanation')
    expect(outcome.tasks[0]?.openQuestions?.[0]?.text).toBe('which of the two report formats is the standard one?')
  })
})

describe('the kind of a question a run raises', () => {
  it('operator sees a raised question state its kind, and a plain text read as a decision', () => {
    // Given a card with no questions yet
    const tasks = [card('card-a')]

    // When the run raises one informational question and one plain text
    const outcome = applyReportResult(tasks, recordAction('card-a', {
      openQuestions: [{ text: 'the build takes a minute', kind: 'info' }, 'which format is the standard one?'],
    }) as ReportResultAction, NOW)

    // Then both questions are on the card, each with the kind it was given
    expect(outcome.applied).toBe(true)
    const questions = outcome.tasks[0]?.openQuestions ?? []
    expect(questions.map(entry => [entry.text, entry.kind])).toEqual([
      ['the build takes a minute', 'info'],
      ['which format is the standard one?', 'decision'],
    ])
    // And the record still traces the texts it raised
    expect(outcome.tasks[0]?.runResults?.[0]?.raisedQuestions).toEqual(['the build takes a minute', 'which format is the standard one?'])
  })
})

describe('the run-result wire gate', () => {
  it('operator sending a well-formed report action gets it accepted', () => {
    // Given a record action that carries the fields of one result
    const action = {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'shipped it', steps: ['one step'] },
    }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'report-ok', action })

    // Then the action survives the gate with its own shape
    expect(parsed?.action).toEqual({
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'shipped it', steps: ['one step'] },
    })
  })

  it('operator sending an unknown key with a report action gets it refused', () => {
    // Given a record action that carries a key the protocol does not define
    const action = {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'shipped it', command: 'rm -rf /' },
    }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'report-unknown-key', action })

    // Then the action is refused instead of landing with the key dropped
    expect(parsed).toBeUndefined()
  })

  it('operator sending a wrongly typed report action gets it refused', () => {
    // Given report actions whose fields carry the wrong types
    const rejected = [
      { kind: 'report-result', taskId: 'card-a', operation: 'record', record: { resultId: 42, summary: 'shipped it' } },
      { kind: 'report-result', taskId: 'card-a', operation: 'record', record: { resultId: 'result-1', summary: 42 } },
      { kind: 'report-result', taskId: 'card-a', operation: 'record', record: { resultId: 'result-1', summary: 'shipped it', steps: 'one step' } },
      { kind: 'report-result', taskId: 'card-a', operation: 'record', record: { resultId: 'result-1', summary: 'shipped it', prompt: 42 } },
      { kind: 'report-result', taskId: 'card-a', operation: 'update', resultId: 'result-1', patch: { steps: 'one step' } },
      { kind: 'report-result', taskId: 'card-a', operation: 'update', resultId: 'result-1', patch: { summary: 'rewritten', createdAt: 1 } },
      { kind: 'report-result', taskId: 'card-a', operation: 'update', resultId: 'result-1', patch: { summary: 'rewritten', prompt: 'other' } },
      { kind: 'report-result', taskId: 'card-a', operation: 'delete', resultId: 42 },
      { kind: 'report-result', taskId: 'card-a', operation: 'later' },
    ]

    // When each action envelope is parsed
    const parsed = rejected.map((action, index) => parseActionEnvelope({ requestId: `report-bad-${String(index)}`, action }))

    // Then every one of them is refused
    expect(parsed).toEqual(rejected.map(() => undefined))
  })

  it('operator sending the clear operation gets it accepted', () => {
    // Given a clear action
    const action = { kind: 'report-result', taskId: 'card-a', operation: 'clear' }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'report-clear', action })

    // Then the action survives the gate
    expect(parsed?.action).toEqual({ kind: 'report-result', taskId: 'card-a', operation: 'clear' })
  })

  it('operator sending a comment with a decision flag gets it accepted, trimmed', () => {
    // Given a comment the person saved as an architectural decision
    const action = {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'comment-question',
      questionId: 'question-1',
      text: '  the short format is the standard  ',
      decision: true,
    }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'comment-ok', action })

    // Then the action survives with the flag and the trimmed words
    expect(parsed?.action).toEqual({
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'comment-question',
      questionId: 'question-1',
      text: 'the short format is the standard',
      decision: true,
    })
  })

  it('operator sending a comment that links to an explanation gets the link through the gate', () => {
    // Given a comment line the explanation window writes: its anchor names the
    // head entry of the explanation, and the gate lets the bounded id through
    const action = {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'comment-question',
      questionId: 'question-1',
      text: 'Open explanation',
      linksExplanation: 'question-entry-9-2',
    }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'comment-link-ok', action })
    const blank = parseActionEnvelope({ requestId: 'comment-link-blank', action: { ...action, linksExplanation: '   ' } })

    // Then the link travels as it was, and a link that says nothing is dropped
    // rather than stored as a pointer at nowhere
    expect(parsed?.action).toEqual(action)
    expect(blank?.action).toEqual({ ...action, linksExplanation: undefined })
    expect(blank?.action).not.toHaveProperty('linksExplanation')
  })

  it('operator sending a comment link of the wrong type or past the id bound gets it refused', () => {
    // Given comment actions whose link is not readable text or too long to be an id
    const rejected = [
      { kind: 'report-result', taskId: 'card-a', operation: 'comment-question', questionId: 'question-1', text: 'Open explanation', linksExplanation: 42 },
      { kind: 'report-result', taskId: 'card-a', operation: 'comment-question', questionId: 'question-1', text: 'Open explanation', linksExplanation: 'x'.repeat(129) },
    ]

    // When each action envelope is parsed
    const parsed = rejected.map((action, index) => parseActionEnvelope({ requestId: `comment-link-bad-${String(index)}`, action }))

    // Then every one of them is refused
    expect(parsed).toEqual(rejected.map(() => undefined))
  })

  it('operator sending a reopen gets it accepted', () => {
    // Given a reopen action
    const action = { kind: 'report-result', taskId: 'card-a', operation: 'reopen-question', questionId: 'question-1' }

    // When the action envelope is parsed
    const parsed = parseActionEnvelope({ requestId: 'reopen-ok', action })

    // Then the action survives the gate
    expect(parsed?.action).toEqual(action)
  })

  it('operator sending the explanation actions gets them accepted', () => {
    // Given the two explanation actions of the explanation window
    const deleteAction = { kind: 'report-result', taskId: 'card-a', operation: 'delete-explanation', questionId: 'question-1' }
    const promoteAction = { kind: 'report-result', taskId: 'card-a', operation: 'question-from-explanation', questionId: 'question-1' }

    // When each action envelope is parsed
    const deleted = parseActionEnvelope({ requestId: 'explain-del-ok', action: deleteAction })
    const promoted = parseActionEnvelope({ requestId: 'explain-promote-ok', action: promoteAction })

    // Then both survive the gate exactly as they were
    expect(deleted?.action).toEqual(deleteAction)
    expect(promoted?.action).toEqual(promoteAction)
  })

  it('operator sending an explanation action with an extra key or no question is refused', () => {
    // Given explanation actions that carry a key of their own or name no question
    const rejected = [
      { kind: 'report-result', taskId: 'card-a', operation: 'delete-explanation', questionId: 'question-1', text: 'extra' },
      { kind: 'report-result', taskId: 'card-a', operation: 'question-from-explanation' },
    ]

    // When each action envelope is parsed
    const parsed = rejected.map((action, index) => parseActionEnvelope({ requestId: `explain-bad-${String(index)}`, action }))

    // Then every one of them is refused
    expect(parsed).toEqual(rejected.map(() => undefined))
  })

  it('operator sending a question action with an unknown key or a blank text gets it refused', () => {
    // Given question actions that carry a key of their own or say nothing
    const rejected = [
      { kind: 'report-result', taskId: 'card-a', operation: 'comment-question', questionId: 'question-1', text: 'the standard', author: 'model' },
      { kind: 'report-result', taskId: 'card-a', operation: 'answer-question', questionId: 'question-1', text: 'the standard', decision: true },
      { kind: 'report-result', taskId: 'card-a', operation: 'comment-question', questionId: 'question-1', text: '   ' },
      { kind: 'report-result', taskId: 'card-a', operation: 'comment-question', questionId: 'question-1', text: 'the standard', decision: 'yes' },
      { kind: 'report-result', taskId: 'card-a', operation: 'reopen-question' },
    ]

    // When each action envelope is parsed
    const parsed = rejected.map((action, index) => parseActionEnvelope({ requestId: `question-bad-${String(index)}`, action }))

    // Then every one of them is refused
    expect(parsed).toEqual(rejected.map(() => undefined))
  })

  it('operator sending a raised question with its kind gets it accepted, and a kind this build does not know is refused', () => {
    // Given a record that states the kind of the question it raises
    const accepted = {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'shipped it', openQuestions: [{ text: 'the build takes a minute', kind: 'info' }, 'which format is the standard one?'] },
    }

    // When that record, and one with a kind this build does not know, is parsed
    const good = parseActionEnvelope({ requestId: 'raised-kind-ok', action: accepted })
    const bad = parseActionEnvelope({
      requestId: 'raised-kind-bad',
      action: { ...accepted, record: { ...accepted.record, openQuestions: [{ text: 'the build takes a minute', kind: 'trivial' }] } },
    })

    // Then the known kind passes and the unknown one is refused
    expect(good?.action).toEqual(accepted)
    expect(bad).toBeUndefined()
  })
})
