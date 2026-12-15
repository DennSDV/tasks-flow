/**
 * The card's own isolation request (schema v18): where the NEXT run of one
 * card is supposed to happen.
 *
 * The request replaces the deployment-wide mode: the card states it, the card
 * carries it, and a card that states nothing asks for no isolation. These
 * cases pin the wire gate (the two names, null clears, anything else refused),
 * the repair of a hand-edited document (a bad value loses itself, not the
 * card), the update transition, the fact that the request is NOT frozen card
 * content (it says where the next run happens, not what the run is asked to
 * do), and the v17 to v18 migration that carries the field without inventing
 * a mode for the cards that never had one.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { TASK_FROZEN_FIELDS, applyUpdateTask, hasContentPatch } from '../src/core/use-cases/task-update.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_PRE_ISOLATION_MODE_SCHEMA_VERSION, TASKS_FLOW_SCHEMA_VERSION, parseActionEnvelope } from '../src/protocol.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-isolation-mode-'))
  roots.push(root)
  return root
}

/** One card row as the ledger stores it. */
function cardRow(extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Work in isolation', description: 'desc', prompt: 'do it', type: 'bug' }, NOW, 'task-isolation'),
    ...extra,
  }
}

/** One create envelope with the given input. */
function createEnvelope(input: Record<string, unknown>, requestId = 'create-isolation'): unknown {
  return { requestId, action: { kind: 'create', id: 'task-isolation', input } }
}

/** One update envelope with the given patch. */
function updateEnvelope(patch: Record<string, unknown>, requestId = 'update-isolation'): unknown {
  return { requestId, action: { kind: 'update', taskId: 'task-isolation', patch } }
}

/**
 * The named field of the action of an envelope.
 * @param envelope - the parsed envelope, or nothing when the gate refused it.
 * @param part - the part of the action that holds the field.
 * @param field - the name of the field.
 * @returns the value of the field, or undefined when the envelope carries none.
 */
function actionField(envelope: unknown, part: 'input' | 'patch', field: string): unknown {
  const action = (envelope as { action?: Record<string, Record<string, unknown>> } | undefined)?.action
  return action?.[part]?.[field]
}

describe('the isolation request on the wire', () => {
  it('operator asking for an isolated run gets the mode carried; null clears it; a stranger is refused', () => {
    // Given a create naming a known mode and an update naming the clear value
    const created = parseActionEnvelope(createEnvelope({ title: 'A', description: 'd', prompt: 'p', isolationMode: 'worktree' }))
    const cleared = parseActionEnvelope(updateEnvelope({ isolationMode: null }, 'clear-isolation'))

    // When the wire gate reads them
    // Then the known mode and the clear both pass the gate unchanged
    expect(actionField(created, 'input', 'isolationMode')).toBe('worktree')
    expect(actionField(cleared, 'patch', 'isolationMode')).toBeNull()

    // And a mode this build does not know is refused by the gate
    expect(parseActionEnvelope(updateEnvelope({ isolationMode: 'clone' }, 'unknown-isolation'))).toBeUndefined()
    expect(parseActionEnvelope(createEnvelope({ title: 'A', description: 'd', prompt: 'p', isolationMode: 'clone' }, 'unknown-create'))).toBeUndefined()
  })

  it('operator asking for the plain run gets the mode carried too', () => {
    // Given an update naming the plain mode
    const plain = parseActionEnvelope(updateEnvelope({ isolationMode: 'off' }))

    // When the wire gate reads it
    // Then the gate passes it unchanged
    expect(actionField(plain, 'patch', 'isolationMode')).toBe('off')
  })
})

describe('the isolation request in a hand-edited document', () => {
  it('operator editing the mode by hand keeps a known mode and loses a stranger', () => {
    // Given a stored row with a known mode and one with an unknown name
    const rows = [
      { ...cardRow({ id: 'known' }), isolationMode: 'worktree' },
      { ...cardRow({ id: 'stranger' }), isolationMode: 'clone' },
    ]

    // When the store repairs them
    // Then the known mode survives untouched
    const parsed = parseLedger(JSON.stringify(rows))
    expect(parsed[0]?.isolationMode).toBe('worktree')
    // And an unknown name clears the request instead of dropping the row
    expect(parsed[1]?.id).toBe('stranger')
    expect(parsed[1]?.isolationMode).toBeUndefined()
  })
})

describe('the isolation request as an editable field', () => {
  it('operator asking for an isolated run moves the field and keeps every other field alone', () => {
    // Given a card that asks for nothing
    const before = [cardRow()]

    // When the operator asks for an isolated run
    const after = applyUpdateTask(before, 'task-isolation', { isolationMode: 'worktree' }, NOW + 1)

    // Then only the request and the edit stamp move
    expect(after[0].isolationMode).toBe('worktree')
    expect(after[0].title).toBe('Work in isolation')
    expect(after[0].updatedAt).toBe(NOW + 1)
  })

  it('operator clearing the request returns the card to the default', () => {
    // Given a card that asks for an isolated run
    const before = [cardRow({ isolationMode: 'worktree' })]

    // When the operator clears it with an explicit null
    const after = applyUpdateTask(before, 'task-isolation', { isolationMode: null }, NOW + 1)

    // Then the card asks for nothing again
    expect(after[0].isolationMode).toBeUndefined()
  })

  it('operator replaying a stale unknown mode cannot overwrite the current choice', () => {
    // Given a card that asks for an isolated run
    const before = [cardRow({ isolationMode: 'worktree' })]

    // When a patch names a mode this build does not know
    const after = applyUpdateTask(before, 'task-isolation', { isolationMode: 'clone' as TaskRecord['isolationMode'] }, NOW + 1)

    // Then the current choice stays
    expect(after[0].isolationMode).toBe('worktree')
  })

  it('operator asking for an isolated run works while a run is open', () => {
    // Given the freeze the board puts on a running card's content
    // When the field roster is read
    // Then the request is not one of the frozen content fields
    expect(TASK_FROZEN_FIELDS).not.toContain('isolationMode')
    // And a patch that only asks for isolation touches no frozen content
    expect(hasContentPatch({ isolationMode: 'worktree' })).toBe(false)
  })
})

describe('the isolation request at the Host boundary', () => {
  it('operator asking for an isolated run succeeds where content is locked', () => {
    // Given a card whose run is open
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'live', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug' } })
    ledger.applyRequest('run', { kind: 'run', taskId: 'live' })
    const running = ledger.state().tasks[0]
    expect(running?.executions[0]?.result).toBeUndefined()

    // When the operator asks for an isolated run mid-run (and tries to edit the content)
    const asked = ledger.applyRequest('ask-isolated', { kind: 'update', taskId: 'live', patch: { isolationMode: 'worktree' } })

    // Then the request lands while the frozen content is refused
    expect(asked.state.tasks[0]?.isolationMode).toBe('worktree')
    expect(() => ledger.applyRequest('edit-live', { kind: 'update', taskId: 'live', patch: { prompt: 'other' } }))
      .toThrow('task has already been executed')
    ledger.dispose()
  })

  it('operator upgrading a v17 ledger keeps every card and writes the document as the current generation', () => {
    // Given a v17 document whose cards carry no isolation request at all
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: TASKS_FLOW_PRE_ISOLATION_MODE_SCHEMA_VERSION,
      revision: 12,
      tasks: [
        cardRow({ id: 'card-a', title: 'Legacy card' }),
        cardRow({ id: 'card-b', title: 'Second card' }),
      ],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v17' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then every card survives and none of them grows an invented request
    expect(ledger.state().revision).toBe(12)
    expect(ledger.state().tasks.map(task => task.title)).toEqual(['Legacy card', 'Second card'])
    expect(ledger.state().tasks[0]?.isolationMode).toBeUndefined()

    // And the document is written back as the current generation
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect(Object.hasOwn(onDisk.tasks[0], 'isolationMode')).toBe(false)
    ledger.dispose()
  })
})
