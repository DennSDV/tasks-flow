/**
 * The execution settings of a feature ARE the defaults of its tasks: a task
 * created under a feature starts from what that feature states, and what the
 * caller states itself wins over it.
 *
 * These cases drive the real ledger and the strict action gate over a scratch
 * directory, so what they observe is the shipped behaviour rather than a
 * re-implementation of it. The binding of a feature is the one setting that
 * does NOT travel: it is resolved along the ancestor chain at launch, and the
 * launch resolution is checked here too.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger, type LedgerState } from '../src/host-ledger.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import { resolveExecutionTargets } from '../src/core/subtask.ts'
import type { CardDefaults } from '../src/core/card-defaults.ts'
import type { TaskUpdatePatch } from '../src/core/use-cases/task-update.ts'
import type { NewTaskInput, TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
const NOW = new Date(2026, 8, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-feature-defaults-'))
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

describe('the settings of a feature as the defaults of its tasks', () => {
  it('user creating a task under a feature sees the task start from the settings that feature states', () => {
    // Given a feature that states a project, a preset, a model, the report
    // request, the reuse of the session, the isolation and both gates
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    let state = createCard(ledger, 'feature', {
      workspaceId: 'ws-1',
      mode: 'preset-1',
      model: 'acme/a',
      reasoningEffort: 'high',
      reportResults: true,
      reuseSession: true,
      isolationMode: 'worktree',
    })
    state = updateCard(ledger, 'feature', {
      needTest: true,
      needTestMode: 'auto',
      needReview: true,
      needReviewMode: 'auto',
    })

    // When a task is created under that feature
    state = createCard(ledger, 'task', { parentId: 'feature' })

    // Then the task starts from every one of those settings
    const task = cardOf(state, 'task')
    expect(task.workspaceId).toBe('ws-1')
    expect(task.mode).toBe('preset-1')
    expect(task.model).toBe('acme/a')
    expect(task.reasoningEffort).toBe('high')
    expect(task.reportResults).toBe(true)
    expect(task.reuseSession).toBe(true)
    expect(task.isolationMode).toBe('worktree')
    expect(task.needTest).toBe(true)
    expect(task.needTestMode).toBe('auto')
    expect(task.needReview).toBe(true)
    expect(task.needReviewMode).toBe('auto')
  })

  it('user creating a task under a feature sees the binding of that feature inherited at launch, never copied onto the card', () => {
    // Given a feature that states an elevated binding and a board that
    // configures a different default binding
    const ledger = new HostTaskLedger(tempRoot(), () => NOW, {
      sessionDefaultPermission: 'read-only',
      cardDefaults: () => ({ permission: 'workspace-write' } as CardDefaults),
    })
    createCard(ledger, 'feature', { permission: 'danger-full-access' })
    const confirmed = ledger.applyRequest(nextRequestId('confirm'), { kind: 'confirm-permission', taskId: 'feature' })
    expect(cardOf(confirmed.state, 'feature').permissionConfirmedAt).toBe(NOW)

    // When a task is created under that feature, even asking for the board's
    // new-card defaults
    const state = createCard(ledger, 'task', { parentId: 'feature', applyCardDefaults: true })

    // Then the task stores no binding of its own - the board's default does
    // not stand in for the feature's - and the launch hands it the feature's
    // own binding together with the confirmation that went with it
    const task = cardOf(state, 'task')
    expect(task.permission).toBeUndefined()
    const launched = resolveExecutionTargets(task, state.tasks)
    expect(launched.permission).toBe('danger-full-access')
    expect(launched.permissionConfirmedAt).toBe(NOW)
  })

  it('user creating a task under a feature sees what they stated themselves win over the settings of the feature', () => {
    // Given a feature that asks for a report, for a reused session and for an
    // isolated run
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { reportResults: true, reuseSession: true, isolationMode: 'worktree' })

    // When the caller states the opposite for the new task
    const state = createCard(ledger, 'task', {
      parentId: 'feature',
      reportResults: false,
      reuseSession: false,
      isolationMode: 'off',
    })

    // Then the task keeps what the caller stated
    const task = cardOf(state, 'task')
    expect(task.reportResults).toBeUndefined()
    expect(task.reuseSession).toBeUndefined()
    expect(task.isolationMode).toBe('off')
  })

  it('user creating a task under a feature that states nothing sees the task left the ordinary way', () => {
    // Given a feature that states no execution setting at all
    const ledger = new HostTaskLedger(tempRoot(), () => NOW)
    createCard(ledger, 'feature', { title: 'plain feature' } as Partial<NewTaskInput>)

    // When a task is created under that feature
    const state = createCard(ledger, 'task', { parentId: 'feature' })

    // Then the task states no gate and no isolation either: a setting the
    // feature says nothing about keeps the ordinary way of a new card
    const task = cardOf(state, 'task')
    expect(task.needTest).toBeUndefined()
    expect(task.needTestMode).toBeUndefined()
    expect(task.needReview).toBeUndefined()
    expect(task.needReviewMode).toBeUndefined()
    expect(task.isolationMode).toBeUndefined()
    expect(task.reuseSession).toBeUndefined()
  })
})
