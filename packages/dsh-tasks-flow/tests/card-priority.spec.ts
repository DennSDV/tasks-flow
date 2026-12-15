/**
 * The card's triage priority (schema v17): how urgently the operator ranks
 * one card, shown in the detail caption instead of the old status badge.
 *
 * The priority is ADVISORY: it never starts a run, never moves a card and
 * never changes a gate, so it is not frozen card content — it stays editable
 * while a run is open, like the execution targets and the labels. These cases
 * pin the wire gate (five names, null clears, anything else refused), the
 * entry-by-entry repair of a hand-edited document (a bad value loses itself,
 * not the card), the update transition, the Host boundary (running accepts,
 * archived refuses), and the v16 to v17 migration that carries the field
 * without inventing a rank for the cards that never had one.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import { ALL_TASK_PRIORITIES, createTask, isTaskPriority, normalizeTaskPriority, type TaskRecord } from '../src/core/tasks.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { TASK_FROZEN_FIELDS, applyUpdateTask, hasContentPatch } from '../src/core/use-cases/task-update.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION, TASKS_FLOW_SCHEMA_VERSION, parseActionEnvelope } from '../src/protocol.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-priority-'))
  roots.push(root)
  return root
}

/** One card row as the ledger stores it. */
function cardRow(extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Triage the queue', description: 'desc', prompt: 'do it', type: 'bug' }, NOW, 'task-priority'),
    ...extra,
  }
}

/** One update envelope with the given patch. */
function updateEnvelope(patch: Record<string, unknown>, requestId = 'update-priority'): unknown {
  return { requestId, action: { kind: 'update', taskId: 'task-priority', patch } }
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

describe('the priority on the wire', () => {
  it('operator ranking a card gets the name carried; null clears it; a stranger is refused', () => {
    // Given update patches naming a known rank, the clear value, and an unknown one
    const set = parseActionEnvelope(updateEnvelope({ priority: 'critical' }))
    const cleared = parseActionEnvelope(updateEnvelope({ priority: null }, 'clear-priority'))

    // When the wire gate reads them
    // Then the known rank and the clear both pass the gate unchanged
    expect(actionField(set, 'patch', 'priority')).toBe('critical')
    expect(actionField(cleared, 'patch', 'priority')).toBeNull()

    // And a name this build does not know is refused rather than repaired
    expect(parseActionEnvelope(updateEnvelope({ priority: 'urgent' }))).toBeUndefined()
    // And a value of the wrong shape is refused too
    expect(parseActionEnvelope(updateEnvelope({ priority: 1 }))).toBeUndefined()
    // And a misspelled key never rides the patch
    expect(parseActionEnvelope(updateEnvelope({ prio: 'high' }))).toBeUndefined()
  })

  it('operator importing a ranked card keeps the rank; an unknown name refuses the import', () => {
    // Given imports carrying a known rank and an unknown one
    const good = parseActionEnvelope({
      requestId: 'import-priority',
      action: { kind: 'import', sourceId: 'source-1', tasks: [cardRow({ priority: 'background' })] },
    })

    // When the wire gate reads the import
    // Then the card keeps its rank
    const tasks = (good as { action?: { tasks?: { priority?: string }[] } } | undefined)?.action?.tasks
    expect(tasks?.[0]?.priority).toBe('background')

    // And a name this build does not know is refused, not repaired
    expect(parseActionEnvelope({
      requestId: 'import-priority-bad',
      action: { kind: 'import', sourceId: 'source-2', tasks: [cardRow({ priority: 'later' as TaskRecord['priority'] })] },
    })).toBeUndefined()
  })
})

describe('the priority in the closed set', () => {
  it('operator reading the rank roster finds exactly the five names, most urgent first', () => {
    // Given the closed set the board offers
    // When it is read
    // Then the roster names the five values and nothing else
    expect(ALL_TASK_PRIORITIES).toEqual(['critical', 'high', 'medium', 'low', 'background'])
    expect(ALL_TASK_PRIORITIES.every(name => isTaskPriority(name))).toBe(true)
    // And a repair pass keeps a known name and clears every other value
    expect(normalizeTaskPriority('low')).toBe('low')
    expect(normalizeTaskPriority('urgent')).toBeUndefined()
    expect(normalizeTaskPriority(undefined)).toBeUndefined()
    expect(normalizeTaskPriority(3)).toBeUndefined()
  })
})

describe('the priority in the ledger repair', () => {
  it('operator loading a hand-edited ledger keeps the card and loses the bad rank', () => {
    // Given rows whose priority is valid, unknown text, and the wrong type
    const parsed = parseLedger(JSON.stringify([
      cardRow({ priority: 'high' }),
      { ...cardRow({ id: 'task-unknown' }), priority: 'whenever' },
      { ...cardRow({ id: 'task-typed' }), priority: 2 },
    ]))

    // When the store repairs them
    // Then the known rank survives untouched
    expect(parsed[0]?.priority).toBe('high')
    // And an unknown name clears the field instead of dropping the row
    expect(parsed[1]?.id).toBe('task-unknown')
    expect(parsed[1]?.priority).toBeUndefined()
    // And a value of the wrong type clears it the same way
    expect(parsed[2]?.id).toBe('task-typed')
    expect(parsed[2]?.priority).toBeUndefined()
  })

  it('operator ranking a card on the board finds the rank in the stored document', () => {
    // Given a ledger document whose card carries a rank
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: 4,
      tasks: [cardRow({ priority: 'medium' })],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-priority' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)
    const loaded = ledger.state().tasks[0]

    // Then the rank survives the load and the Host rewrites the same document
    expect(loaded?.priority).toBe('medium')
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.tasks[0].priority).toBe('medium')
    ledger.dispose()
  })
})

describe('the priority at creation', () => {
  it('operator creating a ranked card gets the rank carried; an unknown name is refused', () => {
    // Given a create request naming a known rank and one naming an unknown one
    const ranked = parseActionEnvelope({
      requestId: 'create-priority',
      action: { kind: 'create', id: 'new-card', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 'critical' } },
    })
    const stranger = parseActionEnvelope({
      requestId: 'create-priority-bad',
      action: { kind: 'create', id: 'new-card', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 'urgent' } },
    })

    // When the wire gate reads them
    // Then the known rank rides the create request unchanged
    expect(actionField(ranked, 'input', 'priority')).toBe('critical')
    // And a name this build does not know is refused rather than repaired
    expect(stranger).toBeUndefined()
    // And a value of the wrong shape is refused too
    expect(parseActionEnvelope({
      requestId: 'create-priority-typed',
      action: { kind: 'create', id: 'new-card', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 3 } },
    })).toBeUndefined()
  })

  it('operator creating a card gets the rank stored with it', () => {
    // Given a create input naming a rank
    // When the card is created
    const result = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 'high' }, NOW, 'task-created')

    // Then the new card carries that rank from the start
    expect(result.task?.priority).toBe('high')
  })

  it('operator creating a card without a rank gets the card it always got', () => {
    // Given a create input that states no rank
    // When the card is created
    const result = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug' }, NOW, 'task-created')

    // Then the card has no rank at all
    expect(result.task?.priority).toBeUndefined()
  })

  it('operator naming a rank this build does not know gets an unranked card, not a broken one', () => {
    // Given a create input naming an unknown rank
    // When the card is created
    const result = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 'whenever' as TaskRecord['priority'] }, NOW, 'task-created')

    // Then the card is created and simply carries no rank
    expect(result.task?.title).toBe('A')
    expect(result.task?.priority).toBeUndefined()
  })

  it('operator creating a ranked card through the Host finds the rank in the stored document', () => {
    // Given a Host that creates a ranked card
    // When the create request is applied
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'ranked', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug', priority: 'medium' } })

    // Then the rank is in the ledger and in the document on disk
    expect(ledger.state().tasks[0]?.priority).toBe('medium')
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.tasks[0].priority).toBe('medium')
    ledger.dispose()
  })
})

describe('the priority as an editable field', () => {
  it('operator ranking a card moves the field and keeps every other field alone', () => {
    // Given a card with no rank
    const before = [cardRow()]

    // When the operator ranks it
    const after = applyUpdateTask(before, 'task-priority', { priority: 'critical' }, NOW + 1)

    // Then only the rank and the edit stamp move
    expect(after[0].priority).toBe('critical')
    expect(after[0].title).toBe('Triage the queue')
    expect(after[0].updatedAt).toBe(NOW + 1)
  })

  it('operator clearing a rank returns the card to not ranked', () => {
    // Given a ranked card
    const before = [cardRow({ priority: 'high' })]

    // When the operator clears the rank with an explicit null
    const after = applyUpdateTask(before, 'task-priority', { priority: null }, NOW + 1)

    // Then the card has no rank again
    expect(after[0].priority).toBeUndefined()
  })

  it('operator replaying a stale unknown rank cannot overwrite the current choice', () => {
    // Given a card ranked low
    const before = [cardRow({ priority: 'low' })]

    // When a patch names a rank this build does not know
    const after = applyUpdateTask(before, 'task-priority', { priority: 'whenever' as TaskRecord['priority'] }, NOW + 1)

    // Then the current rank stays
    expect(after[0].priority).toBe('low')
  })

  it('operator ranking a card works outside the frozen content of a run', () => {
    // Given the freeze the board puts on a running card's content
    // When the field roster is read
    // Then the priority is not one of the frozen content fields
    expect(TASK_FROZEN_FIELDS).not.toContain('priority')
    // And a patch that only ranks the card touches no frozen content
    expect(hasContentPatch({ priority: 'high' })).toBe(false)
  })
})

describe('the priority at the Host boundary', () => {
  it('operator ranking a running card succeeds where content is locked', () => {
    // Given a card whose run is open
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'live', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug' } })
    const opened = ledger.applyRequest('run', { kind: 'run', taskId: 'live' })
    const running = opened.state.tasks[0]
    expect(running?.executions[0]?.result).toBeUndefined()

    // When the operator ranks the card mid-run (and tries to edit its content)
    const ranked = ledger.applyRequest('rank-live', { kind: 'update', taskId: 'live', patch: { priority: 'critical' } })

    // Then the advisory rank lands while the frozen content is refused
    expect(ranked.state.tasks[0]?.priority).toBe('critical')
    expect(() => ledger.applyRequest('edit-live', { kind: 'update', taskId: 'live', patch: { prompt: 'other' } }))
      .toThrow('task has already been executed')
    ledger.dispose()
  })

  it('operator ranking an archived card is refused', () => {
    // Given a settled card sent to the archive
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'gone', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug' } })
    ledger.applyRequest('finish', { kind: 'move', taskId: 'gone', status: 'done' })
    ledger.applyRequest('archive', { kind: 'archive', taskId: 'gone' })

    // When the operator tries to rank it
    // Then the ledger refuses and the card keeps its shape
    expect(() => ledger.applyRequest('rank-archived', { kind: 'update', taskId: 'gone', patch: { priority: 'low' } }))
      .toThrow('archived task is read-only')
    expect(ledger.state().tasks[0]?.priority).toBeUndefined()
    ledger.dispose()
  })

  it('operator upgrading a v16 ledger keeps every card and writes the document as the current generation', () => {
    // Given a v16 document whose cards carry no priority at all
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION,
      revision: 12,
      tasks: [
        cardRow({ id: 'card-a', title: 'Legacy card' }),
        cardRow({ id: 'card-b', title: 'Second card' }),
      ],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v16' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then every card survives and none of them grows an invented rank
    expect(ledger.state().revision).toBe(12)
    expect(ledger.state().tasks.map(task => task.title)).toEqual(['Legacy card', 'Second card'])
    expect(ledger.state().tasks[0]?.priority).toBeUndefined()

    // And the document is written back as the current generation
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect(Object.hasOwn(onDisk.tasks[0], 'priority')).toBe(false)
    ledger.dispose()
  })

  it('operator ranking a card keeps the rank across a ledger reload', () => {
    // Given a card ranked through the Host
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create', { kind: 'create', id: 'kept', input: { workspaceId: 'ws-1', title: 'A', description: 'd', prompt: 'p', type: 'bug' } })
    ledger.applyRequest('rank', { kind: 'update', taskId: 'kept', patch: { priority: 'background' } })
    ledger.dispose()

    // When a fresh Host loads the same directory
    const reopened = new HostTaskLedger(root, () => NOW)

    // Then the rank reads back from the stored document
    expect(reopened.state().tasks[0]?.priority).toBe('background')
    reopened.dispose()
  })
})
