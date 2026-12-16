/**
 * The history of the board's own test on a card.
 *
 * The bug this file pins: the card used to carry a single test verdict, and a
 * status change that opened a new run (the move to rework) wiped it, while a
 * repeated test overwrote it. The verdict belongs to the work it judged, but
 * the RECORD of what the board's script found belongs to the card: the history
 * of the tests must survive the moves of the card and the runs it goes through.
 *
 * The rules tested here:
 * - every result the board writes is archived on the card (`testHistory`);
 * - opening a run clears the CURRENT verdict but never the archive;
 * - a whole-card snapshot taken before a result was written cannot throw the
 *   archive away (the merge of `saveTaskRecord`);
 * - the archive is bounded (the oldest entries fall off, not the newest);
 * - the card shows the archive below its current verdict, without repeating
 *   that verdict, and the mark of a human acceptance lands on the archived
 *   copy too.
 */
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLedger } from '../src/core/store.ts'
import { mergeTaskRecords } from '../src/core/task-merge.ts'
import { applyTestAccept } from '../src/core/use-cases/task-phase.ts'
import {
  appendTestHistory,
  archivedTestResults,
  createTask,
  MAX_TEST_HISTORY,
  startExecution,
  type CardTestResult,
  type TaskRecord,
} from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import type { CardIsolation } from '../src/core/branch-isolation.ts'

const NOW = 1_700_000_000_000

/** A card with the given fields. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 't1'),
    ...overrides,
  }
}

/** A red board test of attempt `n`. */
function failedResult(attempt: number): CardTestResult {
  return {
    outcome: 'failed',
    command: 'npm test',
    exitCode: 1,
    checks: [{ name: 'unit', status: 'failed', message: 'the widget does not work' }],
    outputTail: 'the widget does not work',
    attempt,
    ranAt: NOW + attempt,
  }
}

/** A green board test of attempt `n`. */
function passedResult(attempt: number): CardTestResult {
  return {
    outcome: 'passed',
    command: 'npm test',
    checks: [{ name: 'unit', status: 'passed' }],
    attempt,
    ranAt: NOW + attempt,
  }
}

/** The isolation of a card whose branch was merged back. */
function mergedIsolation(): CardIsolation {
  return {
    branch: 'tasks-flow/t1',
    worktreePath: '/tmp/dsh-tasks-flow/t1',
    repositoryRoot: '/tmp/dsh-tasks-flow/repo',
    baseBranch: 'main',
    baseCommit: '0123456789abcdef',
    merge: { status: 'merged', commit: 'fedcba9876543210' },
  }
}

/** A card that waits in the test column with a red test of its own. */
function redCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return card({
    status: 'test',
    testMode: 'auto',
    testAutoFix: 1,
    testAutoFixSpent: 1,
    isolation: mergedIsolation(),
    executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
    ...overrides,
  })
}

/** A ledger rooted in a temporary directory. */
function tempLedger(name: string, fn: (ledger: HostTaskLedger, root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), `dsh-tasks-flow-${name}-`))
  const ledger = new HostTaskLedger(root, () => NOW)
  try {
    fn(ledger, root)
  } finally {
    // Release the lock and the heartbeat before the directory goes away: an
    // undisposed instance keeps handles on the deleted tree, which Windows
    // reports to the next ledger constructor as a foreign lock.
    ledger.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}

describe('the archive of the board test results', () => {
  it('operator reads a card the board tested twice and finds both results kept', () => {
    // Given a card whose first test came out red and whose second went green
    tempLedger('test-history-record', (ledger) => {
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })

      // When the board writes the red result, then the green one
      ledger.setTestResult('t1', failedResult(1))
      ledger.setTestResult('t1', passedResult(2))

      // Then the card shows the current verdict AND keeps the fallen one
      const stored = ledger.getTask('t1')
      expect(stored?.testResult?.outcome).toBe('passed')
      expect(stored?.testHistory?.map(result => result.outcome)).toEqual(['failed', 'passed'])
    })
  })

  it('operator sending a red card to rework finds the failed result still on the card', () => {
    // Given a card that waits in the test column with a red result of attempt one
    tempLedger('test-history-rework', (ledger) => {
      ledger.applyRequest('create', { kind: 'create', id: 't1', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
      ledger.saveTaskRecord({
        ...ledger.getTask('t1')!,
        status: 'test',
        testMode: 'auto',
        testAutoFix: 1,
        testAutoFixSpent: 1,
        isolation: mergedIsolation(),
        executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
      })
      ledger.setTestResult('t1', failedResult(1))

      // When the operator sends the card back to work (the move opens a run)
      ledger.applyRequest('rework', { kind: 'test-rework', taskId: 't1' })

      // Then the current verdict of the finished work is cleared, but the
      // archive of what the test found survives
      const stored = ledger.getTask('t1')
      expect(stored?.status).toBe('running')
      expect(stored?.testResult).toBeUndefined()
      expect(stored?.testHistory?.map(result => result.outcome)).toEqual(['failed'])
      expect(archivedTestResults(stored!).map(result => result.attempt)).toEqual([1])

      // And when the card is tested again and passes, both results are on it
      ledger.setTestResult('t1', passedResult(2))
      const after = ledger.getTask('t1')
      expect(after?.testResult?.outcome).toBe('passed')
      expect(after?.testHistory?.map(result => result.outcome)).toEqual(['failed', 'passed'])
    })
  })

  it('operator starting a fresh run finds the current verdict cleared and the archive kept', () => {
    // Given a card that carries a verdict and its archive
    const task = card({
      executions: [{ id: 'e1', sessionId: 's1', startedAt: NOW, endedAt: NOW + 10, result: 'succeeded', error: undefined }],
      testResult: failedResult(1),
      testHistory: [failedResult(1)],
    })

    // When a fresh execution opens on the card
    const opened = startExecution(task, NOW + 20, 'e2')

    // Then the verdict that judged the OLD work goes, and the archive stays
    expect(opened.task.testResult).toBeUndefined()
    expect(opened.task.testHistory).toEqual([failedResult(1)])
  })

  it('operator merging a stale whole-card snapshot finds the archive kept', () => {
    // Given a card whose archive holds both results
    const current = card({ testResult: passedResult(2), testHistory: [failedResult(1), passedResult(2)] })
    // And a snapshot taken before the green result was written
    const stale = card({ testResult: failedResult(1) })

    // When the board merges that snapshot into the card
    const merged = mergeTaskRecords(current, stale)

    // Then both archived results survive the merge
    expect(merged.testHistory?.map(result => result.attempt)).toEqual([1, 2])

    // And a snapshot carrying only the newer half of the archive still keeps
    // the older archived results of the card
    const shorter = card({ testResult: passedResult(2), testHistory: [passedResult(2)] })
    const mergedBack = mergeTaskRecords(current, shorter)
    expect(mergedBack.testHistory?.map(result => result.attempt)).toEqual([1, 2])
  })

  it('operator archiving more results than the bound finds the oldest fall off, not the newest', () => {
    // Given an empty archive
    let history: CardTestResult[] = []

    // When the board archives two results more than the bound can hold
    for (let attempt = 1; attempt <= MAX_TEST_HISTORY + 2; attempt += 1) {
      history = appendTestHistory(history, failedResult(attempt))
    }

    // Then only the newest results are kept, in time order
    expect(history).toHaveLength(MAX_TEST_HISTORY)
    expect(history[0]?.attempt).toBe(3)
    expect(history.at(-1)?.attempt).toBe(MAX_TEST_HISTORY + 2)
  })

  it('operator archiving a stamp of the shown result finds it replaced, not repeated', () => {
    // Given a card whose archive ends with the red result of attempt one
    let history = appendTestHistory([], failedResult(1))

    // When the board archives a stamp of that very result (a person accepted it)
    const accepted: CardTestResult = { ...failedResult(1), acceptedByHuman: true }
    history = appendTestHistory(history, accepted)

    // Then the archive holds one entry for that attempt, with the mark on it
    expect(history).toHaveLength(1)
    expect(history[0]?.acceptedByHuman).toBe(true)
  })

  it('operator reads the archived results newest first, without the current one', () => {
    // Given a card whose archive holds the verdict it also shows
    const task = card({
      testResult: passedResult(2),
      testHistory: [failedResult(1), passedResult(2)],
    })

    // When the panel asks the card for its archive reading
    const listed = archivedTestResults(task)

    // Then the reading of the archive skips the current verdict and leads with
    // the newest fallen result
    expect(listed.map(result => result.attempt)).toEqual([1])

    // And once a run clears the current verdict, the whole archive is shown
    const cleared = card({ testHistory: [failedResult(1), passedResult(2)] })
    expect(archivedTestResults(cleared).map(result => result.attempt)).toEqual([2, 1])
  })

  it('operator accepting a red test finds the mark on the archived copy too', () => {
    // Given a card that waits in the test column with its result archived
    const tasks = [redCard({ testResult: failedResult(2), testHistory: [failedResult(2)] })]

    // When a person takes the red test as it is
    const result = applyTestAccept(tasks, 't1', NOW + 100)

    // Then the archived record of that attempt carries the acceptance too
    expect(result.tasks[0]?.testHistory?.[0]?.acceptedByHuman).toBe(true)
    expect(result.tasks[0]?.testHistory?.[0]?.acceptedChecks?.map(check => check.name)).toEqual(['unit'])
  })

  it('operator loads a ledger with a broken archive entry and sees the card kept', () => {
    // Given a card whose archive mixes a usable record with a hand-edited one
    const broken = card({
      testHistory: [failedResult(1), { outcome: 'later' } as unknown as CardTestResult, 'nope' as unknown as CardTestResult],
    })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([broken]))

    // Then the usable record survives, the broken ones drop, the card stays
    expect(parsed).toHaveLength(1)
    expect(parsed[0]?.testHistory?.map(result => result.attempt)).toEqual([1])
  })

  it('operator loads a ledger written before the archive existed and loses nothing', () => {
    // Given a card of an old document: a current verdict, no archive at all
    const old = card({ testResult: failedResult(1) })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([old]))

    // Then the card keeps its verdict and carries no archive field
    expect(parsed[0]?.testResult?.outcome).toBe('failed')
    expect(parsed[0]?.testHistory).toBeUndefined()
  })
})
