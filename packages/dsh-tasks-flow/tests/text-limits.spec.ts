/**
 * The text-length limits the board's configuration document states.
 *
 * The board used to bound every text it stored by constants baked into the
 * code, so an operator could neither widen a limit that was too tight nor
 * switch the storage of a text off. These cases pin the MEANING of the
 * configured values (the one home both halves of the board read it from), the
 * way each text answers to its limit, and the fact that the Host — the sole
 * arbiter — is the one that applies them.
 *
 * The three readings are the contract:
 *
 * - a negative limit (-1) means NO length limit: the text is stored whole;
 * - a limit of 0 means the text is NOT stored at all;
 * - a positive limit is the number of characters the text is cut to.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_TEXT_LIMITS,
  DROPPED_TEXT_LENGTH,
  UNLIMITED_TEXT_LENGTH,
  boundTextLength,
  normalizeTextLength,
  resolveTextLimits,
  splitTextByLimit,
} from '../src/core/text-limits.ts'
import {
  appendQuestionEntry,
  carryQuestionText,
  normalizeOpenQuestions,
  normalizeRunResults,
  questionCarriesText,
  questionEntryRuns,
  questionFullText,
  type CardOpenQuestion,
  type QuestionEntry,
} from '../src/core/tasks.ts'
import { normalizeExecutionSummary, truncateExecutionSummary } from '../src/core/execution-summary.ts'
import { applyReportResult, type ReportResultAction } from '../src/core/use-cases/task-result.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { parseLedger } from '../src/core/store.ts'
import { Config, readConfigField } from '../src/index.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-text-limits-'))
  roots.push(root)
  return root
}

/** One card, stamped before NOW. */
function card(id: string): TaskRecord {
  return createTask({ title: id, description: '', prompt: id }, NOW - 1000, id)
}

/** One record action. */
function recordAction(taskId: string, summary: string): ReportResultAction {
  return {
    kind: 'report-result',
    taskId,
    operation: 'record',
    record: { resultId: 'result-1', summary },
  }
}

describe('the meaning of a configured text length', () => {
  it('operator reads a negative length as "no limit" and zero as "not stored"', () => {
    // Given the two special readings the board's configuration uses
    const unlimited = UNLIMITED_TEXT_LENGTH
    const dropped = DROPPED_TEXT_LENGTH

    // When they are read as lengths
    const whole = boundTextLength('the whole text', unlimited)
    const none = boundTextLength('the whole text', dropped)

    // Then the negative one keeps the text whole and the zero one drops it
    expect(whole).toBe('the whole text')
    expect(none).toBeUndefined()
  })

  it('operator reading a hand-edited configuration keeps a usable limit', () => {
    // Given values a hand-edited document may carry
    const broken = normalizeTextLength(-5, 4000)
    const fractional = normalizeTextLength(12.7, 4000)
    const absent = normalizeTextLength(undefined, 4000)
    const infinite = normalizeTextLength(Number.POSITIVE_INFINITY, 4000)

    // When each of them is read as a limit
    // Then a value that cannot be a length falls back to the default
    expect(broken).toBe(4000)
    expect(fractional).toBe(12)
    expect(absent).toBe(4000)
    expect(infinite).toBe(4000)
  })

  it('operator configuring nothing keeps the board its own defaults', () => {
    // Given a configuration document that states no length at all
    const limits = resolveTextLimits(undefined)

    // When the limits are read as the board stores by
    // Then every length is the default the board used before the settings existed
    expect(limits).toEqual(DEFAULT_TEXT_LIMITS)
    expect(limits.runResultSummaryMaxLength).toBe(4000)
    expect(limits.runResultStepMaxLength).toBe(1000)
    expect(limits.runResultFileMaxLength).toBe(500)
    expect(limits.runResultFileCommentMaxLength).toBe(500)
    expect(limits.runResultCommitMaxLength).toBe(200)
    expect(limits.runResultPromptMaxLength).toBe(64 * 1024)
    expect(limits.executionSummaryMaxLength).toBe(4000)
  })
})

describe('the run result answering to its configured limits', () => {
  it('operator setting a negative summary length keeps the whole summary', () => {
    // Given a run result whose summary is longer than the board's default
    const stored = [{ id: 'r1', createdAt: NOW, summary: 's'.repeat(5000) }]

    // When it is repaired under a limit that states no limit
    const [repaired] = normalizeRunResults(stored, {
      ...DEFAULT_TEXT_LIMITS,
      runResultSummaryMaxLength: UNLIMITED_TEXT_LENGTH,
    }) ?? []

    // Then the summary is stored whole
    expect(repaired?.summary).toHaveLength(5000)
  })

  it('operator setting the summary length to zero stores no summary, so the record drops itself', () => {
    // Given a run result that carries a summary
    const stored = [{ id: 'r1', createdAt: NOW, summary: 'the run produced a report' }]

    // When it is repaired under a limit that says the summary is not stored
    const repaired = normalizeRunResults(stored, {
      ...DEFAULT_TEXT_LIMITS,
      runResultSummaryMaxLength: DROPPED_TEXT_LENGTH,
    })

    // Then the record has no usable summary and loses itself, while the card survives
    expect(repaired).toBeUndefined()
  })

  it('operator setting a list length to zero stores no list at all', () => {
    // Given a run result whose lists carry entries
    const stored = [{
      id: 'r1',
      createdAt: NOW,
      summary: 'the run produced a report',
      steps: ['read the card'],
      files: ['src/core/tasks.ts'],
      commits: ['abc1234'],
    }]

    // When it is repaired under limits that say the lists are not stored
    const [repaired] = normalizeRunResults(stored, {
      ...DEFAULT_TEXT_LIMITS,
      runResultStepMaxLength: DROPPED_TEXT_LENGTH,
      runResultFileMaxLength: DROPPED_TEXT_LENGTH,
      runResultCommitMaxLength: DROPPED_TEXT_LENGTH,
    }) ?? []

    // Then the record keeps its summary and carries no list
    expect(repaired?.summary).toBe('the run produced a report')
    expect(repaired?.steps).toEqual([])
    expect(repaired?.files).toEqual([])
    expect(repaired?.commits).toEqual([])
  })

  it('operator setting the prompt length to zero stores no prompt snapshot', () => {
    // Given a run result that carries a prompt snapshot
    const stored = [{ id: 'r1', createdAt: NOW, summary: 'the run produced a report', prompt: 'do the work' }]

    // When it is repaired under a limit that says the snapshot is not stored
    const [repaired] = normalizeRunResults(stored, {
      ...DEFAULT_TEXT_LIMITS,
      runResultPromptMaxLength: DROPPED_TEXT_LENGTH,
    }) ?? []

    // Then the record carries no snapshot at all
    expect(repaired?.prompt).toBeUndefined()
  })

  it('operator setting a positive length cuts the text to that many characters', () => {
    // Given a run result whose summary is long
    const stored = [{ id: 'r1', createdAt: NOW, summary: 'abcdefghij' }]

    // When it is repaired under a limit of four characters
    const [repaired] = normalizeRunResults(stored, {
      ...DEFAULT_TEXT_LIMITS,
      runResultSummaryMaxLength: 4,
    }) ?? []

    // Then the summary is cut to those characters
    expect(repaired?.summary).toBe('abcd')
  })

  it('operator recording a result under a zero summary limit sees the record refused', () => {
    // Given a card and a record that says what the run produced
    const tasks = [card('card-a')]

    // When the operator records it under a limit that keeps no summary
    const outcome = applyReportResult(tasks, recordAction('card-a', 'the run produced a report'), NOW, {
      ...DEFAULT_TEXT_LIMITS,
      runResultSummaryMaxLength: DROPPED_TEXT_LENGTH,
    })

    // Then the write is refused, because a record without a summary says nothing
    expect(outcome.applied).toBe(false)
    expect(outcome.tasks[0]?.runResults).toBeUndefined()
  })
})

describe('the closing summary answering to its configured limit', () => {
  it('operator setting a negative length keeps the whole closing summary', () => {
    // Given a closing text longer than the board's default
    const text = 'x'.repeat(5000)

    // When it is bounded under a limit that states no limit
    const bounded = truncateExecutionSummary(text, UNLIMITED_TEXT_LENGTH)

    // Then the text is kept whole
    expect(bounded).toBe(text)
  })

  it('operator setting the closing length to zero records no closing summary', () => {
    // Given a closing text
    const text = 'the run finished'

    // When it is bounded under a limit that says it is not stored
    const bounded = truncateExecutionSummary(text, DROPPED_TEXT_LENGTH)

    // Then nothing is kept, and a stored summary is therefore dropped
    expect(bounded).toBe('')
    expect(normalizeExecutionSummary({ text }, DROPPED_TEXT_LENGTH)).toBeUndefined()
  })

  it('operator setting a positive length cuts the closing summary to that many characters', () => {
    // Given a closing text
    const text = 'abcdefghij'

    // When it is bounded under a limit of four characters
    const bounded = truncateExecutionSummary(text, 4)

    // Then the text is cut to those characters
    expect(bounded).toHaveLength(4)
  })
})

describe('the Host applying the configured limits', () => {
  it('operator recording a result sees it bounded by the limits the configuration states', () => {
    // Given a ledger whose board states a short summary length
    const ledger = new HostTaskLedger(tempRoot(), () => NOW, {
      textLimits: () => ({ ...DEFAULT_TEXT_LIMITS, runResultSummaryMaxLength: 5 }),
    })
    ledger.applyRequest('create-1', { kind: 'create', id: 'card-a', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })

    // When the operator records a result
    ledger.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'abcdefghij' },
    })

    // Then the ledger stores the cut summary
    expect(ledger.state().tasks[0]?.runResults?.[0]?.summary).toBe('abcde')
    ledger.dispose()
  })

  it('operator settling a run under a zero closing length sees no closing summary stored', () => {
    // Given a ledger whose board states that no closing summary is stored
    const ledger = new HostTaskLedger(tempRoot(), () => NOW, {
      textLimits: () => ({ ...DEFAULT_TEXT_LIMITS, executionSummaryMaxLength: DROPPED_TEXT_LENGTH }),
    })
    ledger.applyRequest('create-1', { kind: 'create', id: 'card-a', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
    const executionId = ledger.applyRequest('run-1', { kind: 'run', taskId: 'card-a' }).state.tasks[0].executions[0].id

    // When the run settles with the text it left behind
    ledger.settle('card-a', executionId, 'succeeded', undefined, { text: 'the run finished', seq: 7 })

    // Then the execution carries its verdict and no closing summary
    const execution = ledger.state().tasks[0]?.executions[0]
    expect(execution?.result).toBe('succeeded')
    expect(execution?.summary).toBeUndefined()
    ledger.dispose()
  })

  it('operator loading a ledger under a zero summary limit keeps the card and drops the records', () => {
    // Given a ledger that already holds a run result
    const root = tempRoot()
    const writer = new HostTaskLedger(root, () => NOW)
    writer.applyRequest('create-1', { kind: 'create', id: 'card-a', input: { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' } })
    writer.applyRequest('report-1', {
      kind: 'report-result',
      taskId: 'card-a',
      operation: 'record',
      record: { resultId: 'result-1', summary: 'the run produced a report' },
    })
    writer.dispose()

    // When the board loads it under a limit that says no summary is stored
    const reloaded = new HostTaskLedger(root, () => NOW, {
      textLimits: () => ({ ...DEFAULT_TEXT_LIMITS, runResultSummaryMaxLength: DROPPED_TEXT_LENGTH }),
    })

    // Then the card survives and the record that cannot carry a summary is gone
    expect(reloaded.state().tasks[0]?.title).toBe('A')
    expect(reloaded.state().tasks[0]?.runResults).toBeUndefined()
    reloaded.dispose()
  })
})

describe('the configuration document carrying the limits', () => {
  it('operator opening the settings sees the board defaults until they write one', () => {
    // Given a row the Host hands without a limit configured
    const value = Config({})

    // When the keys are read the way the plugin reads them
    // Then they carry the board's own defaults
    expect(readConfigField(value.runResultSummaryMaxLength, 0)).toBe(4000)
    expect(readConfigField(value.runResultStepMaxLength, 0)).toBe(1000)
    expect(readConfigField(value.runResultFileMaxLength, 0)).toBe(500)
    expect(readConfigField(value.runResultFileCommentMaxLength, 0)).toBe(500)
    expect(readConfigField(value.runResultCommitMaxLength, 0)).toBe(200)
    expect(readConfigField(value.runResultPromptMaxLength, 0)).toBe(64 * 1024)
    expect(readConfigField(value.executionSummaryMaxLength, 0)).toBe(4000)
  })

  it('operator writing the two special readings sees them stored as configured', () => {
    // Given a row that configures "no limit" and "not stored"
    const value = Config({
      runResultSummaryMaxLength: UNLIMITED_TEXT_LENGTH,
      executionSummaryMaxLength: DROPPED_TEXT_LENGTH,
    })

    // When the keys are read back
    // Then they carry what was configured
    expect(readConfigField(value.runResultSummaryMaxLength, 0)).toBe(-1)
    expect(readConfigField(value.executionSummaryMaxLength, 0)).toBe(0)
  })

  it('admin sees every limit served as a live-editable setting', () => {
    // Given the Config schema the Host serves as this entry's settings page
    const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}

    // When the limit keys' schema nodes are read
    // Then every one of them is volatile, which is what a settings write is
    // fenced on: an edit reaches the next write without a remount
    for (const key of [
      'runResultSummaryMaxLength',
      'runResultStepMaxLength',
      'runResultFileMaxLength',
      'runResultFileCommentMaxLength',
      'runResultCommitMaxLength',
      'runResultPromptMaxLength',
      'executionSummaryMaxLength',
    ]) {
      expect(dict[key]?.meta?.volatile).toBe(true)
    }
  })

  it('admin writing a length below the floor is refused by the schema', () => {
    // Given a row that configures a length below the "no limit" reading
    // When the schema reads it
    // Then it refuses the value, because such a value is not a length at all
    expect(() => Config({ runResultSummaryMaxLength: -2 })).toThrow()
  })
})

describe('the browser mirror without a configuration', () => {
  it('operator reading a document the browser parses keeps the board defaults', () => {
    // Given a stored card whose run result is longer than the default
    const document = JSON.stringify([{
      id: 'card-a',
      title: 'A card',
      description: '',
      prompt: 'p',
      status: 'todo',
      createdAt: NOW,
      updatedAt: NOW,
      executions: [],
      runResults: [{ id: 'r1', createdAt: NOW, summary: 's'.repeat(5000) }],
    }])

    // When the browser parses it
    const [task] = parseLedger(document)

    // Then the summary is bounded by the default, because the browser knows no configuration
    expect(task.runResults?.[0]?.summary).toHaveLength(4000)
  })
})

describe('the pieces a text longer than its limit is kept in', () => {
  it('operator writing a text that fits sees one piece holding the whole of it', () => {
    // Given a text of twenty characters and a limit that holds fifty
    const text = 'x'.repeat(20)

    // When the text is cut into the pieces the limit keeps
    const pieces = splitTextByLimit(text, 50)

    // Then there is one piece, and it is the text
    expect(pieces).toEqual([text])
  })

  it('operator writing under no limit sees the whole text as one piece', () => {
    // Given a text far past the board's default and the "no limit" reading
    const text = 'y'.repeat(5000)

    // When it is cut under that reading
    // Then nothing of it is split
    expect(splitTextByLimit(text, UNLIMITED_TEXT_LENGTH)).toEqual([text])
  })

  it('operator writing under a limit that stores nothing sees no piece at all', () => {
    // Given the reading that says this text is not stored
    // When a text is cut under it
    // Then nothing is kept
    expect(splitTextByLimit('whatever was written', DROPPED_TEXT_LENGTH)).toEqual([])
  })

  it('operator writing a long line sees pieces that each fit the limit and hold the whole text', () => {
    // Given a single line of ninety characters and a limit of twenty
    const text = 'z'.repeat(90)

    // When the line is cut into pieces
    const pieces = splitTextByLimit(text, 20)

    // Then every piece fits, none is empty, and together they are the line
    expect(pieces).toHaveLength(5)
    expect(pieces.every(piece => piece.length <= 20)).toBe(true)
    expect(pieces.join('')).toBe(text)
  })

  it('operator writing several lines sees the cut land on a line boundary', () => {
    // Given a text of whole lines and a limit that fits three of them
    const text = Array.from({ length: 7 }, (_, index) => `line ${String(index)} here`).join('\n')

    // When it is cut by that limit
    const pieces = splitTextByLimit(text, 36)

    // Then no line is broken, and the pieces are the text read back
    expect(pieces.every(piece => piece.length <= 36 && !piece.includes('\n\n'))).toBe(true)
    expect(pieces.every(piece => piece.split('\n').every(part => /^line \d here$/.test(part)))).toBe(true)
    expect(pieces.join('\n')).toBe(text)
  })
})

describe('the question whose text is longer than its limit', () => {
  /** A question as the board stores it, with the pieces it carries. */
  function carriedQuestion(text: string, carried: string[], at = NOW): CardOpenQuestion {
    return {
      id: 'question-1',
      text,
      raisedAt: at,
      number: 1,
      status: 'open',
      kind: 'decision',
      entries: carried.map((piece, index): QuestionEntry => ({
        id: `question-entry-${String(at)}-${String(index + 1)}`,
        at,
        kind: 'comment',
        author: 'board',
        text: piece,
        carries: 'question',
      })),
    }
  }

  it('operator writing a question that fits sees no carry of any kind', () => {
    // Given a short question and a generous limit
    const carried = carryQuestionText('which format is the standard one?', 500)

    // When the board asks what the question keeps and what it carries
    // Then the question is its whole text and there is nothing to carry
    expect(carried).toEqual({ text: 'which format is the standard one?', carried: [] })
  })

  it('operator writing a longer question sees its head bounded and the rest carried', () => {
    // Given a question of several lines and the board's default limit
    const text = Array.from({ length: 30 }, (_, index) => `reason ${String(index)}: the board keeps the head of this text`).join('\n')
    const carried = carryQuestionText(text, 500)

    // When the board bounds it
    // Then the question's own text fits the limit, and the carried pieces are the
    // remainder in order, each of them within the limit as well
    expect(carried.text.length).toBeLessThanOrEqual(500)
    expect(carried.carried.length).toBeGreaterThan(1)
    expect(carried.carried.every(piece => piece.length <= 500)).toBe(true)

    // And a question stored that way says its own text continues
    expect(questionCarriesText(carriedQuestion(carried.text, carried.carried))).toBe(true)
    expect(questionCarriesText(carriedQuestion('which format?', []))).toBe(false)
  })

  it('operator reading the card back sees the whole question, not its head', () => {
    // Given a question stored with the pieces that carry the rest of it
    const text = Array.from({ length: 30 }, (_, index) => `reason ${String(index)}: the board keeps the head of this text`).join('\n')
    const carried = carryQuestionText(text, 500)

    // When the board reads the question's whole text
    const full = questionFullText(carriedQuestion(carried.text, carried.carried))

    // Then it is the text the person wrote
    expect(full).toBe(text)
  })

  it('operator widening the limit afterwards still reads the whole question', () => {
    // Given a question stored under a limit of 500
    const text = Array.from({ length: 12 }, (_, index) => `line ${String(index)} of the long question`).join('\n')
    const stored = carryQuestionText(text, 500)
    const questions = [carriedQuestion(stored.text, stored.carried)]

    // When the card is repaired under no limit at all
    const [repaired] = normalizeOpenQuestions(questions, UNLIMITED_TEXT_LENGTH) ?? []

    // Then the stored text is kept whole and the carry of the history stays with
    // it, so the question reads as the one thing that was asked
    expect(repaired?.text).toBe(stored.text)
    expect(questionFullText(repaired ?? questions[0] ?? { text: '', entries: [] })).toBe(text)
  })

  it('operator reading the carried pieces as history sees the question, not a comment', () => {
    // Given a question whose carry was stored as several entries of the history
    const text = Array.from({ length: 12 }, (_, index) => `line ${String(index)} of the long question`).join('\n')
    const stored = carryQuestionText(text, 200)
    const question = carriedQuestion(stored.text, stored.carried)

    // When the history is read as the things that were said
    const runs = questionEntryRuns(question.entries)

    // Then the carry is marked as the question's own text, so a surface that
    // counts what people said about it can tell the two apart
    expect(runs).toHaveLength(stored.carried.length)
    expect(runs.every(run => run.entry.carries === 'question')).toBe(true)
    expect(questionFullText(question)).toBe(text)
  })
})

describe('the history entry longer than its limit', () => {
  /** A question with no history yet. */
  function empty(): CardOpenQuestion {
    return { id: 'question-1', text: 'which format?', raisedAt: NOW, number: 1, status: 'open', kind: 'decision', entries: [] }
  }

  it('operator writing a long comment sees it stored in pieces that read back as one', () => {
    // Given a question and a comment longer than the limit of one entry
    const words = Array.from({ length: 40 }, (_, index) => `note ${String(index)} about the report format`).join('\n')

    // When the comment is written under a limit of 120
    const written = appendQuestionEntry(empty(), { kind: 'comment', author: 'operator', text: words }, NOW, 120)

    // Then no entry is longer than the limit, and the history reads back as the
    // one comment the person wrote
    expect(written.entries.length).toBeGreaterThan(1)
    expect(written.entries.every(entry => entry.text.length <= 120)).toBe(true)
    const runs = questionEntryRuns(written.entries)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.text).toBe(words)
  })

  it('operator writing two comments sees two things said, however many pieces each took', () => {
    // Given a question that already holds a long comment
    const first = Array.from({ length: 20 }, (_, index) => `first note ${String(index)} on the question`).join('\n')
    const written = appendQuestionEntry(empty(), { kind: 'comment', author: 'operator', text: first }, NOW, 120)

    // When a second long comment is written after it
    const second = Array.from({ length: 20 }, (_, index) => `second note ${String(index)} on the question`).join('\n')
    const both = appendQuestionEntry(written, { kind: 'decision', author: 'operator', text: second }, NOW + 1, 120)

    // Then the history holds two things said, each read back whole, in order
    const runs = questionEntryRuns(both.entries)
    expect(runs).toHaveLength(2)
    expect(runs[0]?.entry.kind).toBe('comment')
    expect(runs[0]?.text).toBe(first)
    expect(runs[1]?.entry.kind).toBe('decision')
    expect(runs[1]?.text).toBe(second)
  })

  it('operator writing under no limit sees the entry stored as it was written', () => {
    // Given a long comment and the "no limit" reading
    const words = 'x'.repeat(5000)

    // When it is written
    const written = appendQuestionEntry(empty(), { kind: 'comment', author: 'operator', text: words }, NOW, UNLIMITED_TEXT_LENGTH)

    // Then the board stored one entry holding everything
    expect(written.entries).toHaveLength(1)
    expect(written.entries[0]?.text).toBe(words)
  })
})
