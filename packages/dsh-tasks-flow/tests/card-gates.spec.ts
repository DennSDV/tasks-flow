/**
 * The card's two workflow gates: the Test stage and the Review stage.
 *
 * Each gate is two independent facts on the card: whether the stage applies
 * at all, and who takes it. `auto` means the board takes the stage by itself;
 * `manual` means the operator takes it. Both facts are additive and optional,
 * so a card written before the gates existed keeps settling exactly as it did.
 *
 * The column of the stage itself is derived by the phase rule in
 * `src/core/card-phase.ts`; this file pins the gates as card settings and the
 * column they leave behind.
 */
import { describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import { createTask, settledStatus, type GateMode, type TaskRecord } from '../src/core/tasks.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 'task-gates'),
    ...overrides,
  }
}

describe('the card gates on the wire', () => {
  it('operator editing the gates gets them carried, an unusable value refused', () => {
    // Given an update patch carrying both gates and their modes
    const accepted = parseActionEnvelope({
      requestId: 'update-gates',
      action: {
        kind: 'update',
        taskId: 'task-gates',
        patch: { needTest: true, needTestMode: 'auto', needReview: true, needReviewMode: 'manual' },
      },
    })

    // When the wire gate reads the patch
    // Then the patch is accepted with both gates intact
    expect(accepted?.action.kind).toBe('update')
    const patch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { needTest?: boolean; needTestMode?: GateMode; needReview?: boolean; needReviewMode?: GateMode } }).patch
    expect(patch?.needTest).toBe(true)
    expect(patch?.needTestMode).toBe('auto')
    expect(patch?.needReview).toBe(true)
    expect(patch?.needReviewMode).toBe('manual')

    // And a mode this build does not know is refused rather than repaired
    expect(parseActionEnvelope({
      requestId: 'update-gates-bad',
      action: { kind: 'update', taskId: 'task-gates', patch: { needTestMode: 'later' } },
    })).toBeUndefined()
    // And a gate that is not a boolean is refused too
    expect(parseActionEnvelope({
      requestId: 'update-gates-worse',
      action: { kind: 'update', taskId: 'task-gates', patch: { needReview: 'yes' } },
    })).toBeUndefined()
  })

  it('operator importing a card with gates gets them carried, an unusable value refused', () => {
    // Given an import carrying a card whose gates are on
    const imported = parseActionEnvelope({
      requestId: 'import-gates',
      action: {
        kind: 'import',
        sourceId: 'source-1',
        tasks: [{ ...card({ needTest: true, needReviewMode: 'auto' }) }],
      },
    })

    // When the wire gate reads the import
    // Then the card keeps its gates
    expect(imported?.action.kind).toBe('import')
    const tasks = imported === undefined
      ? undefined
      : (imported.action as { tasks: { needTest?: boolean; needReviewMode?: GateMode }[] }).tasks
    expect(tasks?.[0].needTest).toBe(true)
    expect(tasks?.[0].needReviewMode).toBe('auto')

    // And a mode this build does not know is refused
    expect(parseActionEnvelope({
      requestId: 'import-gates-bad',
      action: {
        kind: 'import',
        sourceId: 'source-2',
        tasks: [{ ...card({ needTestMode: 'someday' as GateMode }) }],
      },
    })).toBeUndefined()
  })
})

describe('the card gates in the ledger', () => {
  it('operator turning a gate on and off keeps every other gate alone', () => {
    // Given a card whose Test gate is on and whose Review gate is off
    const before = [card({ needTest: true, needReview: false })]

    // When the operator turns the Test gate off and leaves the Review gate alone
    const after = applyUpdateTask(before, 'task-gates', { needTest: false }, NOW + 1)

    // Then only that gate changed
    expect(after[0].needTest).toBe(false)
    expect(after[0].needReview).toBe(false)
  })

  it('operator switching a gate mode keeps the mode of the other gate', () => {
    // Given a card whose Test gate is automatic and whose Review gate is manual
    const before = [card({ needTest: true, needTestMode: 'auto', needReview: true, needReviewMode: 'manual' })]

    // When the operator switches the Review gate to automatic
    const after = applyUpdateTask(before, 'task-gates', { needReviewMode: 'auto' }, NOW + 1)

    // Then both modes are on the card, the switched one included
    expect(after[0].needTestMode).toBe('auto')
    expect(after[0].needReviewMode).toBe('auto')
  })

  it('operator editing a card that has no gate keeps it without one', () => {
    // Given a card written before the gates existed
    const before = [card()]

    // When the operator edits something else on it
    const after = applyUpdateTask(before, 'task-gates', { title: 'Another title' }, NOW + 1)

    // Then the card still declares no gate
    expect(after[0].needTest).toBeUndefined()
    expect(after[0].needTestMode).toBeUndefined()
    expect(after[0].needReview).toBeUndefined()
    expect(after[0].needReviewMode).toBeUndefined()
  })

  it('operator switching a gate to a mode this build does not know keeps the mode it had', () => {
    // Given a card whose Test gate is automatic
    const before = [card({ needTest: true, needTestMode: 'auto' })]

    // When a stale caller sends a mode this build does not know
    const after = applyUpdateTask(before, 'task-gates', { needTestMode: 'someday' as GateMode }, NOW + 1)

    // Then the card keeps the mode the operator picked
    expect(after[0].needTestMode).toBe('auto')
  })
})

describe('the card gates in a loaded ledger', () => {
  it('operator reading a saved card gets its gates back unchanged', () => {
    // Given a ledger document carrying both gates and their modes
    const raw = JSON.stringify([{
      ...card({ needTest: true, needTestMode: 'auto', needReview: true, needReviewMode: 'manual' }),
    }])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then every gate comes back as it was saved
    expect(loaded[0].needTest).toBe(true)
    expect(loaded[0].needTestMode).toBe('auto')
    expect(loaded[0].needReview).toBe(true)
    expect(loaded[0].needReviewMode).toBe('manual')
  })

  it('operator reading a hand-edited ledger gets the gates repaired instead of the card lost', () => {
    // Given a ledger document whose gate values are not the ones this build knows
    const raw = JSON.stringify([{
      ...card(),
      needTest: 'yes',
      needTestMode: 'someday',
      needReview: true,
      needReviewMode: 'auto',
    }])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the card survives, the broken gate is cleared and the known one is kept
    expect(loaded).toHaveLength(1)
    expect(loaded[0].needTest).toBeUndefined()
    expect(loaded[0].needTestMode).toBeUndefined()
    expect(loaded[0].needReview).toBe(true)
    expect(loaded[0].needReviewMode).toBe('auto')
  })
})

describe('the card gates in the column a settled run leaves behind', () => {
  it('operator running a card whose Test gate is automatic finds the card in the Test column', () => {
    // Given a card whose Test gate is automatic
    const task = card({ needTest: true, needTestMode: 'auto' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Test column instead of being done
    expect(status).toBe('test')
  })

  it('operator running a card whose Review gate is automatic finds the card in the Review column', () => {
    // Given a card whose Review gate is automatic
    const task = card({ needReview: true, needReviewMode: 'auto' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Review column
    expect(status).toBe('review')
  })

  it('operator running a card whose gate is manual waits for the operator in the stage column', () => {
    // Given a card whose Test gate the operator takes by hand
    const task = card({ needTest: true, needTestMode: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Test column until the operator takes the stage
    expect(status).toBe('test')
  })

  it('operator running a card with a manual Test gate and an automatic Review gate waits for the review first', () => {
    // Given a card whose Test gate is manual and whose Review gate is automatic
    const task = card({ needTest: true, needTestMode: 'manual', needReview: true, needReviewMode: 'auto' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits for the review, and the test behind it is not skipped
    expect(status).toBe('review')
  })

  it('operator running a card without gates settles it as it always did', () => {
    // Given a card that declares no gate
    const task = card()

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card is done and no gate claims a column
    expect(status).toBe('done')
  })

  it('operator whose card fails sees the card stay in the running column, not a gate column', () => {
    // Given a card whose Test gate is automatic and that is running
    const task = card({ needTest: true, needTestMode: 'auto', status: 'running' })

    // When the run fails
    const status = settledStatus(task, 'failed')

    // Then the card stays where the failure found it: a gate waits for work
    // that succeeded, and a failed run moves the card nowhere.
    expect(status).toBe('running')
  })
})
