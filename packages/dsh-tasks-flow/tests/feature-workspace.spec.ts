/**
 * The workspace of a task is the workspace of its feature.
 *
 * A task does not choose a project of its own: it works where its feature
 * works, and the value never depends on what the caller sent — a model that
 * names no workspace and a model that names another one get the same card.
 *
 * These cases drive the real ledger and the strict action gate over a scratch
 * directory, so what they observe is the shipped behaviour rather than a
 * re-implementation of it.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger, type LedgerState } from '../src/host-ledger.ts'
import { CARD_PROJECT_REQUIRED } from '../src/core/card-project.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import type { TaskUpdatePatch } from '../src/core/use-cases/task-update.ts'
import type { NewTaskInput, TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
const NOW = new Date(2026, 8, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-feature-workspace-'))
  roots.push(root)
  return root
}

/** Monotonic request ids: the ledger deduplicates by request id. */
let requestSeq = 0
function nextRequestId(kind: string): string {
  requestSeq += 1
  return kind + '-' + String(requestSeq)
}

/** The one card with `id`, or a failure when the board does not hold it. */
function cardOf(state: LedgerState, id: string): TaskRecord {
  const task = state.tasks.find(candidate => candidate.id === id)
  if (task === undefined) throw new Error('no card ' + id)
  return task
}

/** Create one card through the strict gate, exactly as a caller does. */
function createCard(ledger: HostTaskLedger, id: string, input: Partial<NewTaskInput> = {}): LedgerState {
  const parsed = parseActionEnvelope({
    requestId: nextRequestId('create'),
    action: { kind: 'create', id, input: { title: id, description: '', prompt: 'do work', ...input } },
  })
  if (parsed === undefined) throw new Error('the create action was refused by the gate')
  return ledger.applyRequest(parsed.requestId, parsed.action).state
}

/** Write the settings of an existing card, exactly as the detail view does. */
function updateCard(ledger: HostTaskLedger, id: string, patch: TaskUpdatePatch): LedgerState {
  const parsed = parseActionEnvelope({
    requestId: nextRequestId('update'),
    action: { kind: 'update', taskId: id, patch },
  })
  if (parsed === undefined) throw new Error('the update action was refused by the gate')
  return ledger.applyRequest(parsed.requestId, parsed.action).state
}

/** Hang one card under another, exactly as the linker does. */
function linkCard(ledger: HostTaskLedger, id: string, parentId: string): LedgerState {
  const parsed = parseActionEnvelope({
    requestId: nextRequestId('link'),
    action: { kind: 'set-parent', taskId: id, parentId },
  })
  if (parsed === undefined) throw new Error('the link action was refused by the gate')
  return ledger.applyRequest(parsed.requestId, parsed.action).state
}

describe('the workspace of a task is the workspace of its feature', () => {
  it('user creating a task under a feature sees the task work where the feature works, whatever they named', () => {
    // Given a feature that states a project
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })

    // When a task is created under that feature with another project named
    const state = createCard(ledger, 'task', { parentId: 'feature', workspaceId: 'ws-2' })

    // Then the task works in the project of its feature
    expect(cardOf(state, 'task').workspaceId).toBe('ws-1')
  })

  it('user creating a task under a feature without naming a project sees the same project anyway', () => {
    // Given a feature that states a project
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })

    // When a task is created under that feature with no project at all
    const state = createCard(ledger, 'task', { parentId: 'feature' })

    // Then the task works in the project of its feature, and its number is
    // counted in that project too
    const task = cardOf(state, 'task')
    expect(task.workspaceId).toBe('ws-1')
    expect(task.number).toBe(2)
  })

  it('user editing a task of a feature cannot move it to another project', () => {
    // Given a feature and a task that works where the feature works
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })
    createCard(ledger, 'task', { parentId: 'feature' })

    // When the task is edited with another project
    const state = updateCard(ledger, 'task', { workspaceId: 'ws-2' })

    // Then the task keeps the project of its feature
    expect(cardOf(state, 'task').workspaceId).toBe('ws-1')
  })

  it('user editing a task of a feature that states no project leaves the task without one', () => {
    // Given a task under a feature whose project an operator cleared: a feature
    // is created naming a project (core/card-project.ts), so the only board that
    // holds a projectless feature is one where somebody removed it afterwards.
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })
    createCard(ledger, 'task', { parentId: 'feature' })
    updateCard(ledger, 'feature', { workspaceId: '' })

    // When the task is edited with a project of its own
    const state = updateCard(ledger, 'task', { workspaceId: 'ws-2' })

    // Then the task names no project: it works where its feature works
    expect(cardOf(state, 'task').workspaceId).toBeUndefined()
  })

  it('user creating a task under a feature whose project was cleared is refused', () => {
    // Given a feature whose project an operator cleared with an update patch, and a task
    // that was created while the feature still had one: a create under a feature takes the
    // project of that feature (core/card-project.ts), so a card that arrives after the
    // project is gone has no project to be born with.
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })
    createCard(ledger, 'task', { parentId: 'feature' })
    updateCard(ledger, 'feature', { workspaceId: '' })

    // When a second task is created under that feature
    // Then the ledger refuses the card instead of minting one without a project, and the
    // board keeps the task that was created before the project was cleared
    expect(() => createCard(ledger, 'second', { parentId: 'feature' })).toThrow(CARD_PROJECT_REQUIRED)
    expect(ledger.state().tasks.map(task => task.id)).toEqual(['feature', 'task'])
  })

  it('user editing a feature keeps the project of the feature itself', () => {
    // Given a feature that states a project
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })

    // When the feature is edited with another project
    const state = updateCard(ledger, 'feature', { workspaceId: 'ws-2' })

    // Then the feature moves to that project: a feature chooses its own
    expect(cardOf(state, 'feature').workspaceId).toBe('ws-2')
  })

  it('user hanging a free card under a feature sees the card take the project of the feature', () => {
    // Given a feature of one project and a free card of another
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { workspaceId: 'ws-1' })
    createCard(ledger, 'free', { workspaceId: 'ws-2' })

    // When the free card is hung under the feature
    const state = linkCard(ledger, 'free', 'feature')

    // Then the card became a task of that feature and works where it works
    expect(cardOf(state, 'free').workspaceId).toBe('ws-1')
  })
})
