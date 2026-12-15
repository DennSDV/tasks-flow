/**
 * The defaults the KIND of a card brings with it, as the create path stores them.
 *
 * A kind is not a label: a `research` card works read-only, an `experiment`
 * card works in a checkout of its own, and both owe the board an account of
 * what they found. These cases drive the real ledger, so what they observe is
 * the stored card, not a re-implementation of the rule.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger, type LedgerState } from '../src/host-ledger.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import type { NewTaskInput, TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
const NOW = new Date(2026, 7, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-card-kind-'))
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

/**
 * Create one card through the strict gate, exactly as a caller does.
 *
 * @param id - the id of the new card.
 * @param input - what the caller says about the card.
 * @returns the state of the board after the creation.
 */
function createCard(id: string, input: Partial<NewTaskInput> = {}): LedgerState {
  const ledger = new HostTaskLedger(tempRoot(), () => NOW)
  const parsed = parseActionEnvelope({
    requestId: nextRequestId('create'),
    action: { kind: 'create', id, input: { workspaceId: 'ws-1', title: id, description: '', prompt: 'do work', ...input } },
  })
  if (parsed === undefined) throw new Error('the create action was refused by the gate')
  return ledger.applyRequest(parsed.requestId, parsed.action).state
}

describe('a card created of a kind that brings its own defaults', () => {
  it('operator creating a research card finds it working read-only and reporting', () => {
    // Given a card of the kind `research`
    // When a research card is created
    const state = createCard('research-card', { type: 'research', expectedResult: 'the answer names the file and the line' })

    // Then the card works read-only, asks for a report and owes no gate
    const card = cardOf(state, 'research-card')
    expect({
      permission: card.permission,
      reportResults: card.reportResults,
      testMode: card.testMode,
      needReview: card.needReview,
    }).toEqual({
      permission: 'read-only',
      reportResults: true,
      testMode: 'off',
      needReview: undefined,
    })
  })

  it('operator creating an experiment card finds it working in a checkout of its own', () => {
    // Given a card of the kind `experiment`
    // When an experiment card is created
    const state = createCard('experiment-card', { type: 'experiment', expectedResult: 'the finding names the file and the line' })

    // Then the card asks for its own checkout, works with the project and
    // reports what it found
    const card = cardOf(state, 'experiment-card')
    expect({
      isolationMode: card.isolationMode,
      permission: card.permission,
      reportResults: card.reportResults,
      testMode: card.testMode,
      needReview: card.needReview,
    }).toEqual({
      isolationMode: 'worktree',
      permission: 'workspace-write',
      reportResults: true,
      testMode: 'off',
      needReview: undefined,
    })
  })

  it('operator creating an ordinary card finds it unchanged', () => {
    // Given a card of an ordinary kind
    // When a feature card is created
    const state = createCard('feature-card', { type: 'feature' })

    // Then the card brings no defaults of its own
    const card = cardOf(state, 'feature-card')
    expect({
      isolationMode: card.isolationMode,
      permission: card.permission,
      reportResults: card.reportResults,
    }).toEqual({
      isolationMode: undefined,
      permission: undefined,
      reportResults: undefined,
    })
  })

  it('operator creating an experiment card with a permission of its own keeps it', () => {
    // Given a card of the kind `experiment` and a permission of its own
    // When an experiment card is created with an explicit permission
    const state = createCard('experiment-card', { type: 'experiment', permission: 'danger-full-access', expectedResult: 'the finding names the file and the line' })

    // Then the explicit choice wins over the one the kind brings
    expect(cardOf(state, 'experiment-card').permission).toBe('danger-full-access')
  })
})
