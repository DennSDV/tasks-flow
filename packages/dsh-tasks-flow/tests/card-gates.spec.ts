/**
 * The card's two workflow gates: the Test stage and the Review stage.
 *
 * The Test gate is ONE field now: the mode of the card's test stage. `off`
 * means the card has no test stage, `manual` means the board runs the script
 * and a person closes the stage, and `auto` means the board takes the stage by
 * itself and may spend the budget of automatic fixes it carries. The Review
 * gate keeps its switch and gains a level (`manual` / `light` / `standard` /
 * `full`); the old mode is still accepted on the wire and in a saved ledger
 * for one release cycle and is translated into the level it means.
 *
 * The field the gate was written with before (`needTest` / `needTestMode`) is
 * still read, so a card written by an older build keeps its stage; the rules
 * of that migration live in `src/core/test-gate.ts` and are pinned by
 * `tests/test-gate.spec.ts`.
 *
 * The column of the stage itself is derived by the phase rule in
 * `src/core/card-phase.ts`; this file pins the gates as card settings and the
 * column they leave behind.
 */
import { describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import { createTask, settledStatus, type TaskRecord } from '../src/core/tasks.ts'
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
        patch: { testMode: 'auto', testAutoFix: 2, needReview: true, reviewLevel: 'manual' },
      },
    })

    // When the wire gate reads the patch
    // Then the patch is accepted with both gates intact
    expect(accepted?.action.kind).toBe('update')
    const patch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { testMode?: string; testAutoFix?: number; needReview?: boolean; reviewLevel?: string } }).patch
    expect(patch?.testMode).toBe('auto')
    expect(patch?.testAutoFix).toBe(2)
    expect(patch?.needReview).toBe(true)
    expect(patch?.reviewLevel).toBe('manual')

    // And a mode this build does not know is refused rather than repaired
    expect(parseActionEnvelope({
      requestId: 'update-gates-bad',
      action: { kind: 'update', taskId: 'task-gates', patch: { testMode: 'later' } },
    })).toBeUndefined()
    // And a gate that is not a boolean is refused too
    expect(parseActionEnvelope({
      requestId: 'update-gates-worse',
      action: { kind: 'update', taskId: 'task-gates', patch: { needReview: 'yes' } },
    })).toBeUndefined()
    // And a budget of automatic fixes outside the range is refused
    expect(parseActionEnvelope({
      requestId: 'update-gates-budget',
      action: { kind: 'update', taskId: 'task-gates', patch: { testAutoFix: 21 } },
    })).toBeUndefined()
  })

  it('operator importing a card with gates gets them carried, an unusable value refused', () => {
    // Given an import carrying a card whose gates are on
    const imported = parseActionEnvelope({
      requestId: 'import-gates',
      action: {
        kind: 'import',
        sourceId: 'source-1',
        tasks: [{ ...card({ testMode: 'auto', reviewLevel: 'full' }) }],
      },
    })

    // When the wire gate reads the import
    // Then the card keeps its gates
    expect(imported?.action.kind).toBe('import')
    const tasks = imported === undefined
      ? undefined
      : (imported.action as { tasks: { testMode?: string; reviewLevel?: string }[] }).tasks
    expect(tasks?.[0].testMode).toBe('auto')
    expect(tasks?.[0].reviewLevel).toBe('full')

    // And a mode this build does not know is refused
    expect(parseActionEnvelope({
      requestId: 'import-gates-bad',
      action: {
        kind: 'import',
        sourceId: 'source-2',
        tasks: [{ ...card({ testMode: 'someday' as TaskRecord['testMode'] }) }],
      },
    })).toBeUndefined()
  })
})

describe('the card gates in the ledger', () => {
  it('operator turning the test stage off keeps every other gate alone', () => {
    // Given a card whose Test stage is automatic and whose Review gate is off
    const before = [card({ testMode: 'auto', needReview: false })]

    // When the operator switches the Test stage off and leaves the Review gate alone
    const after = applyUpdateTask(before, 'task-gates', { testMode: 'off' }, NOW + 1)

    // Then only that gate changed
    expect(after[0].testMode).toBe('off')
    expect(after[0].needReview).toBe(false)
  })

  it('operator switching a gate mode keeps the mode of the other gate', () => {
    // Given a card whose Test stage is automatic and whose Review gate is manual
    const before = [card({ testMode: 'auto', needReview: true, reviewLevel: 'manual' })]

    // When the operator switches the Review gate to the full level
    const after = applyUpdateTask(before, 'task-gates', { reviewLevel: 'full' }, NOW + 1)

    // Then both modes are on the card, the switched one included
    expect(after[0].testMode).toBe('auto')
    expect(after[0].reviewLevel).toBe('full')
  })

  it('operator giving the automatic mode a budget of automatic fixes keeps that budget', () => {
    // Given a card whose Test stage is automatic
    const before = [card({ testMode: 'auto' })]

    // When the operator allows three automatic fixes
    const after = applyUpdateTask(before, 'task-gates', { testAutoFix: 3 }, NOW + 1)

    // Then the card carries the budget
    expect(after[0].testAutoFix).toBe(3)
  })

  it('operator editing a card that has no gate keeps it without one', () => {
    // Given a card written before the gates existed
    const before = [card()]

    // When the operator edits something else on it
    const after = applyUpdateTask(before, 'task-gates', { title: 'Another title' }, NOW + 1)

    // Then the card still declares no gate
    expect(after[0].testMode).toBeUndefined()
    expect(after[0].testAutoFix).toBeUndefined()
    expect(after[0].needReview).toBeUndefined()
    expect(after[0].reviewLevel).toBeUndefined()
  })

  it('operator switching a gate to a mode this build does not know keeps the mode it had', () => {
    // Given a card whose Test stage is automatic
    const before = [card({ testMode: 'auto' })]

    // When a stale caller sends a mode this build does not know
    const after = applyUpdateTask(before, 'task-gates', { testMode: 'someday' as TaskRecord['testMode'] }, NOW + 1)

    // Then the card keeps the mode the operator picked
    expect(after[0].testMode).toBe('auto')
  })
})

describe('the card gates in a loaded ledger', () => {
  it('operator reading a saved card gets its gates back unchanged', () => {
    // Given a ledger document carrying both gates and their modes
    const raw = JSON.stringify([{
      ...card({ testMode: 'auto', testAutoFix: 2, needReview: true, reviewLevel: 'manual' }),
    }])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then every gate comes back as it was saved
    expect(loaded[0].testMode).toBe('auto')
    expect(loaded[0].testAutoFix).toBe(2)
    expect(loaded[0].needReview).toBe(true)
    expect(loaded[0].reviewLevel).toBe('manual')
  })

  it('operator reading a hand-edited ledger gets the gates repaired instead of the card lost', () => {
    // Given a ledger document whose gate values are not the ones this build knows
    const raw = JSON.stringify([{
      ...card(),
      testMode: 'later',
      testAutoFix: 99,
      needReview: true,
      reviewLevel: 'full',
    }])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the card survives, the broken test stage falls back to the one that
    // owes nothing, and the known gate is kept
    expect(loaded).toHaveLength(1)
    expect(loaded[0].testMode).toBe('off')
    expect(loaded[0].testAutoFix).toBeUndefined()
    expect(loaded[0].needReview).toBe(true)
    expect(loaded[0].reviewLevel).toBe('full')
  })
})

describe('the card gates in the column a settled run leaves behind', () => {
  it('operator running a card whose Test stage is automatic finds the card in the Test column', () => {
    // Given a card whose Test stage is automatic
    const task = card({ testMode: 'auto' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Test column instead of being done
    expect(status).toBe('test')
  })

  it('operator running a card whose Review gate is automatic finds the card in the Review column', () => {
    // Given a card whose Review gate is automatic (the full level)
    const task = card({ needReview: true, reviewLevel: 'full' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Review column
    expect(status).toBe('review')
  })

  it('operator running a card whose stage is manual waits for the operator in the stage column', () => {
    // Given a card whose Test stage the operator takes by hand
    const task = card({ testMode: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the Test column until the operator takes the stage
    expect(status).toBe('test')
  })

  it('operator running a card with a manual Test stage and an automatic Review gate waits for the review first', () => {
    // Given a card whose Test stage is manual and whose Review gate is automatic (the full level)
    const task = card({ testMode: 'manual', needReview: true, reviewLevel: 'full' })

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
    // Given a card whose Test stage is automatic and that is running
    const task = card({ testMode: 'auto', status: 'running' })

    // When the run fails
    const status = settledStatus(task, 'failed')

    // Then the card stays where the failure found it: a gate waits for work
    // that succeeded, and a failed run moves the card nowhere.
    expect(status).toBe('running')
  })
})
