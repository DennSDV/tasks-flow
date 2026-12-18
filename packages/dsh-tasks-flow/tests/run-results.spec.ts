/**
 * The run results a card keeps: what each of its runs produced.
 *
 * A card carries the history of its runs — a summary, the steps, the files and
 * commits the run touched, the prompt it was given and the execution it
 * belongs to. These cases pin the model, the entry-by-entry repair of a
 * hand-edited document (a broken entry loses itself, the card does not), the
 * limits every entry is bounded by, and the v9 to v10 ledger migration that
 * carries the field without touching the cards that never had it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  RUN_RESULT_COMMITS_LIMIT,
  RUN_RESULT_FILES_LIMIT,
  RUN_RESULT_STEPS_LIMIT,
  normalizeRunResults,
} from '../src/core/tasks.ts'
import {
  DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_FILE_MAX_LENGTH,
  DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_STEP_MAX_LENGTH,
  DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH,
  DEFAULT_TEXT_LIMITS,
  DROPPED_TEXT_LENGTH,
} from '../src/core/text-limits.ts'
import { parseLedger } from '../src/core/store.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'
import { TASK_FROZEN_FIELDS } from '../src/core/use-cases/task-update.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-run-results-'))
  roots.push(root)
  return root
}

/** One card row as the ledger stores it. */
function cardRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'card-a',
    title: 'A card',
    description: 'A description',
    prompt: 'do the work',
    status: 'todo',
    createdAt: NOW,
    updatedAt: NOW,
    executions: [],
    ...extra,
  }
}

/** One well-formed run result. */
function result(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'result-1',
    createdAt: NOW,
    summary: 'shipped the run results field',
    steps: ['read the card', 'wrote the field'],
    files: ['src/core/tasks.ts'],
    commits: ['abc1234'],
    ...extra,
  }
}

describe('the run results a card keeps', () => {
  it('operator reads a well-formed run result back with every field it carries', () => {
    // Given a card that recorded what one run produced
    const record = result({ prompt: 'do the work', executionId: 'exec-1', sessionId: 'session-1', editedAt: NOW + 10 })

    // When the stored history is repaired
    const repaired = normalizeRunResults([record])

    // Then every field of the record survives unchanged
    expect(repaired).toEqual([record])
  })

  it('operator keeps the card and its good results when one stored entry is broken', () => {
    // Given a card whose stored history holds one broken entry among good ones
    const document = JSON.stringify([cardRow({ runResults: [result(), { id: 'broken' }, { summary: '   ' }] })])

    // When the ledger document is parsed
    const [task] = parseLedger(document)

    // Then the card survives and only the usable entry is kept
    expect(task.title).toBe('A card')
    expect(task.runResults?.map(entry => entry.id)).toEqual(['result-1'])
  })

  it('operator sees a run result bounded by the length and count limits', () => {
    // Given a run result that exceeds every limit
    const overlong = {
      ...result(),
      summary: 's'.repeat(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH + 100),
      steps: Array.from({ length: RUN_RESULT_STEPS_LIMIT + 10 }, (_, index) => `step ${String(index)} ${'x'.repeat(DEFAULT_RUN_RESULT_STEP_MAX_LENGTH)}`),
      files: Array.from({ length: RUN_RESULT_FILES_LIMIT + 10 }, (_, index) => `file ${String(index)} ${'y'.repeat(DEFAULT_RUN_RESULT_FILE_MAX_LENGTH)}`),
      commits: Array.from({ length: RUN_RESULT_COMMITS_LIMIT + 10 }, (_, index) => `commit ${String(index)} ${'z'.repeat(DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH)}`),
    }

    // When it is repaired
    const [repaired] = normalizeRunResults([overlong]) ?? []

    // Then the summary and every list are bounded in length and in count
    expect(repaired?.summary?.length).toBe(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH)
    expect(repaired?.steps).toHaveLength(RUN_RESULT_STEPS_LIMIT)
    expect(repaired?.steps[0].length).toBe(DEFAULT_RUN_RESULT_STEP_MAX_LENGTH)
    expect(repaired?.files).toHaveLength(RUN_RESULT_FILES_LIMIT)
    expect(repaired?.files[0].length).toBe(DEFAULT_RUN_RESULT_FILE_MAX_LENGTH)
    expect(repaired?.commits).toHaveLength(RUN_RESULT_COMMITS_LIMIT)
    expect(repaired?.commits[0].length).toBe(DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH)
  })

  it('operator sees the prompt snapshot cut at a line boundary', () => {
    // Given a prompt snapshot longer than the limit, with a line break inside it
    const prompt = `${'a'.repeat(DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH - 10)}\n${'b'.repeat(100)}`

    // When the run result is repaired
    const [repaired] = normalizeRunResults([result({ prompt })]) ?? []

    // Then the snapshot stops at the last line break inside the limit
    expect(repaired?.prompt).toBe('a'.repeat(DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH - 10))
  })

  it('operator sees the lists of a run result deduplicated in their original order', () => {
    // Given a run result whose lists repeat entries and carry blank ones
    const stored = result({
      steps: [' first ', 'second', 'first', '', 'second'],
      files: ['a.ts', 'a.ts'],
      commits: ['c1', ' c1 '],
    })

    // When the run result is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then every list keeps one copy of each entry, in the original order
    expect(repaired?.steps).toEqual(['first', 'second'])
    expect(repaired?.files).toEqual(['a.ts'])
    expect(repaired?.commits).toEqual(['c1'])
  })

  it('operator reads a card written before the field existed unchanged', () => {
    // Given a card stored before the run results existed
    const document = JSON.stringify([cardRow()])

    // When the ledger document is parsed
    const [task] = parseLedger(document)

    // Then the card keeps its prompt and carries no run results at all
    expect(task.prompt).toBe('do the work')
    expect(task.runResults).toBeUndefined()
    expect(Object.hasOwn(JSON.parse(JSON.stringify(task)), 'runResults')).toBe(false)
  })

  it('operator writes a run result outside the frozen content gate', () => {
    // Given the fields that freeze with the first run
    const frozen = TASK_FROZEN_FIELDS as readonly string[]

    // When the board decides which fields the content gate covers
    const gated = frozen.includes('runResults')

    // Then the run results are not among them: a result is recorded while the
    // run is still open, so it never falls under the content gate
    expect(frozen.includes('prompt')).toBe(true)
    expect(gated).toBe(false)
  })
})

describe('the files a run result carries', () => {
  it('operator reads the files of a run result with every fact the Host read about them', () => {
    // Given a record whose files carry what the run did to them and what the
    // Host knows about the files themselves
    const stored = result({
      resultFiles: [
        { path: 'src/core/tasks.ts', action: 'modified', comment: 'the model of the record', sizeBytes: 4096, format: 'ts' },
        { path: 'docs/features/result-files.md', action: 'created', sizeBytes: 128, format: 'md' },
      ],
    })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then every file keeps its operation, its comment and its facts
    expect(repaired?.resultFiles).toEqual([
      { path: 'src/core/tasks.ts', action: 'modified', comment: 'the model of the record', sizeBytes: 4096, format: 'ts' },
      { path: 'docs/features/result-files.md', action: 'created', sizeBytes: 128, format: 'md' },
    ])
  })

  it('operator sees a file the run did not create treated as a modified one', () => {
    // Given a file whose operation the run did not state
    const stored = result({ resultFiles: [{ path: 'src/core/tasks.ts' }] })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the file is the ordinary case: a file the run touched and did not create
    expect(repaired?.resultFiles?.[0]?.action).toBe('modified')
  })

  it('operator keeps the record when one stored file entry is broken', () => {
    // Given a record whose file list holds one entry that names no path
    const stored = result({ resultFiles: [{ path: 'src/core/tasks.ts' }, { comment: 'no path at all' }] })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the record survives and only the usable file is kept
    expect(repaired?.summary).toBe('shipped the run results field')
    expect(repaired?.resultFiles).toEqual([{ path: 'src/core/tasks.ts', action: 'modified' }])
  })

  it('operator sees a file named twice counted once, as the file the run created', () => {
    // Given a record that mentions one file twice: once created, once modified
    const stored = result({
      resultFiles: [
        { path: 'src/core/tasks.ts', action: 'created', comment: 'the first mention' },
        { path: 'src/core/tasks.ts', action: 'modified', comment: 'the second mention' },
      ],
    })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the file is one file of the record, and it stays the created one
    expect(repaired?.resultFiles).toHaveLength(1)
    expect(repaired?.resultFiles?.[0]?.action).toBe('created')
    expect(repaired?.resultFiles?.[0]?.comment).toBe('the second mention')
  })

  it('operator sees the files of a run result bounded by the count limit', () => {
    // Given a record whose file list exceeds the limit of the board
    const stored = result({
      resultFiles: Array.from({ length: RUN_RESULT_FILES_LIMIT + 10 }, (_, index) => ({ path: `src/file-${String(index)}.ts` })),
    })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the list is bounded by the same count the plain paths are bounded by
    expect(repaired?.resultFiles).toHaveLength(RUN_RESULT_FILES_LIMIT)
  })

  it('operator sees the comment of a file bounded by its own limit', () => {
    // Given a file whose comment is longer than the limit of a comment
    const stored = result({
      resultFiles: [{ path: 'src/core/tasks.ts', comment: 'c'.repeat(DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH + 100) }],
    })

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the comment is cut and the file itself stays
    expect(repaired?.resultFiles?.[0]?.comment).toHaveLength(DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH)
    expect(repaired?.resultFiles?.[0]?.path).toBe('src/core/tasks.ts')
  })

  it('operator setting the comment limit to zero keeps the files and drops the comments', () => {
    // Given a record whose files carry a comment
    const stored = result({ resultFiles: [{ path: 'src/core/tasks.ts', comment: 'the note of the run' }] })

    // When the record is repaired under a limit that keeps no comment
    const [repaired] = normalizeRunResults([stored], {
      ...DEFAULT_TEXT_LIMITS,
      runResultFileCommentMaxLength: DROPPED_TEXT_LENGTH,
    }) ?? []

    // Then the file survives without its comment
    expect(repaired?.resultFiles).toEqual([{ path: 'src/core/tasks.ts', action: 'modified' }])
  })

  it('operator reads a record written before the files existed unchanged', () => {
    // Given a record that carries no list of files at all
    const stored = result()

    // When the stored history is repaired
    const [repaired] = normalizeRunResults([stored]) ?? []

    // Then the record carries no such list, and the plain paths stay as they were
    expect(repaired?.resultFiles).toBeUndefined()
    expect(repaired?.files).toEqual(['src/core/tasks.ts'])
  })
})

describe('the ledger that keeps the files of a run result', () => {
  it('operator upgrading a v21 ledger keeps every card and writes the document as the current generation', () => {
    // Given a v21 document whose card carries run results without the files
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: 21,
      revision: 7,
      tasks: [cardRow({ runResults: [result()] })],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v21' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the record survives and carries no list of files it never had
    const [task] = ledger.state().tasks
    expect(task.runResults?.map(entry => entry.id)).toEqual(['result-1'])
    expect(task.runResults?.[0]?.resultFiles).toBeUndefined()

    // And the document is written back as the current generation
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    ledger.dispose()
  })

  it('operator upgrading a v21 ledger keeps the files a record already carried', () => {
    // Given a v21 document whose card already carries the files of a run
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: 21,
      revision: 8,
      tasks: [cardRow({ runResults: [result({ resultFiles: [{ path: 'src/core/tasks.ts', action: 'created', sizeBytes: 12, format: 'ts' }] })] })],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v21-files' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the files survive the migration untouched
    const [task] = ledger.state().tasks
    expect(task.runResults?.[0]?.resultFiles).toEqual([{ path: 'src/core/tasks.ts', action: 'created', sizeBytes: 12, format: 'ts' }])
    ledger.dispose()
  })
})

describe('the ledger that keeps the run results', () => {
  it('operator upgrading a v9 ledger keeps every card and writes the document as the current generation', () => {
    // Given a v9 document whose cards carry no run results
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: 9,
      revision: 12,
      tasks: [
        cardRow({ id: 'card-a', title: 'Legacy card' }),
        cardRow({ id: 'card-b', title: 'Second card' }),
      ],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v9' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then every card survives and none of them grows a run history
    expect(ledger.state().revision).toBe(12)
    expect(ledger.state().tasks.map(task => task.title)).toEqual(['Legacy card', 'Second card'])
    expect(ledger.state().tasks[0].runResults).toBeUndefined()

    // And the document is written back as the current generation
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect(onDisk.schemaVersion).toBe(22)
    expect(Object.hasOwn(onDisk.tasks[0], 'runResults')).toBe(false)
    ledger.dispose()
  })

  it('operator loading a ledger with a broken run result keeps the card and drops the entry', () => {
    // Given a v10 document whose card holds one broken run result
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: 10,
      revision: 3,
      tasks: [cardRow({ runResults: [result(), { id: 'broken' }] })],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v10' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the card survives with its usable result and the broken one is gone
    const [task] = ledger.state().tasks
    expect(task.title).toBe('A card')
    expect(task.runResults?.map(entry => entry.id)).toEqual(['result-1'])
    ledger.dispose()
  })
})
