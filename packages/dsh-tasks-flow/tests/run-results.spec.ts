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
  DEFAULT_RUN_RESULT_FILE_MAX_LENGTH,
  DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_STEP_MAX_LENGTH,
  DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH,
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
    expect(onDisk.schemaVersion).toBe(18)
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
