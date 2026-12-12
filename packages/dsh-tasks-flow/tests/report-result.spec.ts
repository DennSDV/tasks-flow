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
  type TaskRecord,
} from '../src/core/tasks.ts'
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
})
