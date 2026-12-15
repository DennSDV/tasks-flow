/**
 * The compression contract of the run-result history.
 *
 * Two rules hold the history of a card together, and both are pinned here:
 *
 * - the OPEN QUESTIONS of a card live on the card, not inside a record, so
 *   compressing, deleting or clearing the records of the card never touches
 *   them: a question that waits for a decision must not die with the record
 *   that raised it;
 * - a COMPRESSED record must not leave a run without its report. The report of
 *   a run is the record bound to it (or the record written no earlier than
 *   the run started), so the summary record that replaces several records
 *   either keeps the execution binding of one of the runs it replaces, or
 *   carries none at all and is written later than the run started. A summary
 *   bound to a FOREIGN run leaves the compressed run without a report, and the
 *   run fails with the code `report-missing`.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyReportResult } from '../src/core/use-cases/task-result.ts'
import { REPORT_MISSING_ERROR_CODE } from '../src/core/card-phase.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { createTask, startExecution, type CardOpenQuestion, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/** A temporary registry directory for one case. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-compression-'))
}

/** One card, stamped before NOW. */
function card(id: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id),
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

/**
 * A board that holds one card with an open run and one open question.
 * @returns the registry and the id of the card.
 */
function boardWithOpenRun(): { ledger: HostTaskLedger; root: string } {
  const root = tempRoot()
  const ledger = new HostTaskLedger(root, () => NOW)
  ledger.applyRequest('create', {
    kind: 'create',
    id: 'card-1',
    input: { workspaceId: 'ws-1', title: 'Card', description: '', prompt: 'do it', reportResults: true },
  })
  const opened = startExecution(ledger.getTask('card-1') as TaskRecord, NOW - 1000, 'exec-1').task
  ledger.saveTaskRecord({
    ...opened,
    openQuestions: [question()],
  })
  return { ledger, root }
}

describe('the questions of a card survive the compression of its history', () => {
  it('operator who compresses several records into one sees the open questions of the card survive', () => {
    // Given a card that holds two records and one open question
    const tasks = [card('card-a', {
      openQuestions: [question()],
      runResults: [
        { id: 'result-1', createdAt: NOW - 300, result: 'the first run', steps: [], files: [], commits: [] },
        { id: 'result-2', createdAt: NOW - 200, result: 'the second run', steps: [], files: [], commits: [] },
      ],
    })]

    // When the first record is deleted, the second one is deleted and one
    // summary record replaces both
    const first = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-1',
    }, NOW)
    const second = applyReportResult(first.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'delete',
      resultId: 'result-2',
    }, NOW)
    const compressed = applyReportResult(second.tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-3', result: 'both runs in one line' },
    }, NOW)

    // Then the history holds the summary alone and the question is still there
    expect(compressed.tasks[0]?.runResults?.map(entry => entry.id)).toEqual(['result-3'])
    expect(compressed.tasks[0]?.openQuestions?.[0]?.id).toBe('question-1')
    expect(compressed.tasks[0]?.openQuestions?.[0]?.status).toBe('open')
  })

  it('operator who clears the history sees the open questions of the card survive', () => {
    // Given a card that holds one record and one open question
    const tasks = [card('card-a', {
      openQuestions: [question()],
      runResults: [{ id: 'result-1', createdAt: NOW - 300, result: 'the first run', steps: [], files: [], commits: [] }],
    })]

    // When the history is cleared
    const cleared = applyReportResult(tasks, {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'clear',
    }, NOW)

    // Then the history is gone and the question is still there
    expect(cleared.tasks[0]?.runResults).toBeUndefined()
    expect(cleared.tasks[0]?.openQuestions?.[0]?.id).toBe('question-1')
  })

  it('operator who compresses the history of a card on the board sees the open questions of the card survive', () => {
    // Given a board that holds a card with two records and one open question
    const { ledger, root } = boardWithOpenRun()
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', result: 'the first run' },
    })
    ledger.applyRequest('report-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-2', result: 'the second run' },
    })

    // When the records are compressed into one
    ledger.applyRequest('delete-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-1',
    })
    ledger.applyRequest('delete-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-2',
    })
    ledger.applyRequest('summary', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-3', result: 'both runs in one line' },
    })

    // Then the card holds the summary alone and still owes its question
    const task = ledger.getTask('card-1')
    expect(task?.runResults?.map(entry => entry.id)).toEqual(['result-3'])
    expect(task?.openQuestions?.[0]?.id).toBe('question-1')
    expect(task?.openQuestions?.[0]?.status).toBe('open')
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })
})

describe('the compression of a history never breaks the report of a run', () => {
  it('operator who compresses the records of a run sees the run stay successful', () => {
    // Given a board whose card runs and has written two records
    const { ledger, root } = boardWithOpenRun()
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', result: 'the first run', executionId: 'exec-1' },
    })
    ledger.applyRequest('report-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-2', result: 'the second run' },
    })

    // When the records are compressed into one summary that keeps no binding
    ledger.applyRequest('delete-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-1',
    })
    ledger.applyRequest('delete-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-2',
    })
    ledger.applyRequest('summary', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-3', result: 'both runs in one line' },
    })

    // And the run closes
    ledger.settle('card-1', 'exec-1', 'succeeded')

    // Then the run earned its success: the compressed record is the report of
    // the run, because it was written no earlier than the run started
    const task = ledger.getTask('card-1')
    expect(task?.executions[0]?.result).toBe('succeeded')
    expect(task?.executions[0]?.errorCode).toBeUndefined()
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('operator who compresses the records of a run into one that keeps the binding sees the run stay successful', () => {
    // Given a board whose card runs and has written two records
    const { ledger, root } = boardWithOpenRun()
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', result: 'the first run', executionId: 'exec-1' },
    })
    ledger.applyRequest('report-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-2', result: 'the second run', executionId: 'exec-1' },
    })

    // When the records are compressed into one summary that keeps the binding
    // of one of the runs it replaces
    ledger.applyRequest('delete-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-1',
    })
    ledger.applyRequest('delete-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-2',
    })
    ledger.applyRequest('summary', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-3', result: 'both runs in one line', executionId: 'exec-1' },
    })

    // And the run closes
    ledger.settle('card-1', 'exec-1', 'succeeded')

    // Then the run earned its success: the compressed record names the run
    const task = ledger.getTask('card-1')
    expect(task?.executions[0]?.result).toBe('succeeded')
    expect(task?.executions[0]?.errorCode).toBeUndefined()
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('operator who compresses the records of a run into one bound to another run sees the run lose its report', () => {
    // Given a board whose card runs and has written two records
    const { ledger, root } = boardWithOpenRun()
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-1', result: 'the first run', executionId: 'exec-1' },
    })
    ledger.applyRequest('report-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-2', result: 'the second run', executionId: 'exec-1' },
    })

    // When the records are compressed into one summary bound to a foreign run
    ledger.applyRequest('delete-1', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-1',
    })
    ledger.applyRequest('delete-2', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'delete',
      resultId: 'result-2',
    })
    ledger.applyRequest('summary', {
      kind: 'report-result',
      taskId: 'card-1',
      operation: 'record',
      record: { resultId: 'result-3', result: 'both runs in one line', executionId: 'exec-other' },
    })

    // And the run closes
    ledger.settle('card-1', 'exec-1', 'succeeded')

    // Then the run lost its report: this is why the compressed record has to
    // keep the binding of one of the runs it replaces
    const task = ledger.getTask('card-1')
    expect(task?.executions[0]?.result).toBe('failed')
    expect(task?.executions[0]?.errorCode).toBe(REPORT_MISSING_ERROR_CODE)
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  })
})
