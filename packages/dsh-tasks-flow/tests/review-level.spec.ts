/**
 * The level of a card's review (schema v19): `manual`, `light`, `standard`
 * and `full` replace the old `needReviewMode` pair.
 *
 * A level an older build wrote as a mode migrates without changing
 * behaviour: `auto` becomes `full` (exactly the review the card already
 * got), `manual` stays manual, and a card that says nothing keeps saying
 * nothing — an unset level reads as the default, `light`. The old field
 * stays on the wire for one release: an update patch that carries only
 * `needReviewMode` is translated into the level, and a card snapshot still
 * carries `needReviewMode` derived from its level, so a browser tab or an
 * extension that has not reloaded keeps working.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { GateMode } from '../src/core/review-level.ts'
import { DEFAULT_REVIEW_LEVEL, reviewLevelOf, stageIsManual } from '../src/core/card-phase.ts'
import { projectTaskForWire } from '../src/core/wire-projection.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { TASK_FROZEN_FIELDS, applyUpdateTask, hasContentPatch } from '../src/core/use-cases/task-update.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import {
  TASKS_FLOW_PRE_REVIEW_LEVEL_SCHEMA_VERSION,
  TASKS_FLOW_SCHEMA_VERSION,
  parseActionEnvelope,
} from '../src/protocol.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-review-level-'))
  roots.push(root)
  return root
}

/** One card as the pure factory mints it, with the given overrides. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 'task-level'),
    ...overrides,
  }
}

/** One stored row exactly as a ledger written by an older build carries it. */
function storedRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...card(), ...extra }
}

describe('the review level of a new card', () => {
  it('operator creating a card with a review gate gets the light level by default', () => {
    // Given a card created with a review gate and no level
    // When the board creates it
    const created = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p', needReview: true }, NOW, 'new-1')

    // Then the card carries the default level
    expect(created.task?.needReview).toBe(true)
    expect(created.task?.reviewLevel).toBe('light')
  })

  it('operator creating a card without a review gate still gets the default level', () => {
    // Given a card created without saying anything about a review
    // When the board creates it
    const created = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p' }, NOW, 'new-2')

    // Then the unset level is stored as the default, so the level a later
    // review reads is the light one
    expect(created.task?.reviewLevel).toBe('light')
  })

  it('operator creating a card that names a level keeps the level it named', () => {
    // Given a card created with an explicit level
    // When the board creates it
    const created = applyCreateTask([], { workspaceId: 'ws-1', title: 'A', description: '', prompt: 'p', needReview: true, reviewLevel: 'full' }, NOW, 'new-3')

    // Then the named level is the stored one
    expect(created.task?.reviewLevel).toBe('full')
  })

  it('operator creating a task under a feature that states a level gets that level', () => {
    // Given a feature that states a review level for its tasks
    const feature = applyCreateTask([], { workspaceId: 'ws-1', title: 'Feature', description: '', prompt: '', needReview: true, reviewLevel: 'standard' }, NOW, 'feature-1')
    if (feature.task === undefined) throw new Error('the feature was refused')

    // When a task is created under that feature
    const created = applyCreateTask([feature.task], { workspaceId: 'ws-1', title: 'Task', description: '', prompt: 'do', parentId: 'feature-1' }, NOW, 'task-1')

    // Then the task starts from the feature's level
    expect(created.task?.reviewLevel).toBe('standard')
    expect(created.task?.needReview).toBe(true)
  })

  it('operator opening a card that states no level reads the light level', () => {
    // Given a card that carries no level at all
    const task = card()

    // When its level is read
    // Then the default answers, and the card itself still states nothing
    expect(DEFAULT_REVIEW_LEVEL).toBe('light')
    expect(reviewLevelOf(task)).toBe('light')
    expect(task.reviewLevel).toBeUndefined()
  })
})

describe('the review level in a loaded ledger', () => {
  it('operator reading a card written with the old automatic mode gets the full level', () => {
    // Given a stored row whose review was automatic
    const raw = JSON.stringify([storedRow({ needReview: true, needReviewMode: 'auto' })])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the card carries the full level — today's review, unchanged — and
    // the old field is gone from the record
    expect(loaded[0]?.reviewLevel).toBe('full')
    expect(Object.hasOwn(loaded[0] ?? {}, 'needReviewMode')).toBe(false)
  })

  it('operator reading a card written with the manual mode keeps it manual', () => {
    // Given a stored row whose review was manual
    const raw = JSON.stringify([storedRow({ needReview: true, needReviewMode: 'manual' })])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the card stays a manual review
    expect(loaded[0]?.reviewLevel).toBe('manual')
  })

  it('operator reading a card that states a level keeps it over the old mode', () => {
    // Given a stored row that carries both a level and the old field
    const raw = JSON.stringify([storedRow({ needReview: true, reviewLevel: 'standard', needReviewMode: 'auto' })])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the level the card states wins
    expect(loaded[0]?.reviewLevel).toBe('standard')
  })

  it('operator reading a card that says nothing about a review keeps it that way', () => {
    // Given a stored row with neither a level nor the old field
    const raw = JSON.stringify([storedRow()])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then no level is invented for the card: unset still reads as the default
    expect(loaded[0]?.reviewLevel).toBeUndefined()
    expect(reviewLevelOf(loaded[0] as TaskRecord)).toBe('light')
  })

  it('operator reading a hand-edited ledger gets a stranger level dropped, not the card lost', () => {
    // Given a stored row whose level this build does not know
    const raw = JSON.stringify([storedRow({ needReview: true, reviewLevel: 'clone' })])

    // When the document is loaded
    const loaded = parseLedger(raw)

    // Then the card survives and the level is unset, reading as the default
    expect(loaded).toHaveLength(1)
    expect(loaded[0]?.reviewLevel).toBeUndefined()
    expect(reviewLevelOf(loaded[0] as TaskRecord)).toBe('light')
  })
})

describe('the review level in an updated patch', () => {
  it('operator with an old client patching only the old automatic mode gets the full level', () => {
    // Given a card at the light level
    const before = [card({ needReview: true, reviewLevel: 'light' })]

    // When a stale caller patches the old field to automatic
    const after = applyUpdateTask(before, 'task-level', { needReviewMode: 'auto' }, NOW + 1)

    // Then the level becomes full, the review the old mode always meant
    expect(after[0].reviewLevel).toBe('full')
  })

  it('operator with an old client patching only the old manual mode gets the manual level', () => {
    // Given a card at the standard level
    const before = [card({ needReview: true, reviewLevel: 'standard' })]

    // When a stale caller patches the old field to manual
    const after = applyUpdateTask(before, 'task-level', { needReviewMode: 'manual' }, NOW + 1)

    // Then the level becomes manual
    expect(after[0].reviewLevel).toBe('manual')
  })

  it('operator with an old client patching both the level and the old field gets the level it named', () => {
    // Given a card at the light level
    const before = [card({ needReview: true, reviewLevel: 'light' })]

    // When a patch names the level and the old field in one breath
    const after = applyUpdateTask(before, 'task-level', { reviewLevel: 'standard', needReviewMode: 'auto' }, NOW + 1)

    // Then the named level wins
    expect(after[0].reviewLevel).toBe('standard')
  })

  it('operator clearing the level returns the card to the default', () => {
    // Given a card at the full level
    const before = [card({ needReview: true, reviewLevel: 'full' })]

    // When the operator clears the level
    const after = applyUpdateTask(before, 'task-level', { reviewLevel: undefined }, NOW + 1)

    // Then the card states no level and reads as the default again
    expect(after[0].reviewLevel).toBeUndefined()
    expect(reviewLevelOf(after[0] as TaskRecord)).toBe('light')
  })

  it('operator with an old client patching a level this build does not know keeps the level it had', () => {
    // Given a card at the full level
    const before = [card({ needReview: true, reviewLevel: 'full' })]

    // When a stale caller sends a level this build does not know
    const after = applyUpdateTask(before, 'task-level', { reviewLevel: 'clone' as TaskRecord['reviewLevel'] }, NOW + 1)

    // Then the card keeps its level
    expect(after[0].reviewLevel).toBe('full')
  })

  it('operator changing the level of a running card is not editing frozen content', () => {
    // Given the freeze the board puts on a running card's content
    // When the field roster is read
    // Then the level is not one of the frozen content fields
    expect(TASK_FROZEN_FIELDS).not.toContain('reviewLevel')
    expect(hasContentPatch({ reviewLevel: 'standard' })).toBe(false)
  })

  it('operator with an old client patching the old field on a card that states no level gets the translated level', () => {
    // Given a card that states no level
    const before = [card({ needReview: true })]

    // When a stale caller patches the old field to automatic
    const after = applyUpdateTask(before, 'task-level', { needReviewMode: 'auto' }, NOW + 1)

    // Then the level is the translation of the old mode
    expect(after[0].reviewLevel).toBe('full')
  })
})

describe('the review level on the wire', () => {
  it('operator with an old client sending an update with only the old field gets it accepted and translated', () => {
    // Given an update patch carrying only the old field
    const accepted = parseActionEnvelope({
      requestId: 'update-legacy-level',
      action: { kind: 'update', taskId: 'task-level', patch: { needReviewMode: 'auto' } },
    })

    // When the wire gate reads it and the patch is applied
    expect(accepted?.action.kind).toBe('update')
    const patch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { needReviewMode?: string } }).patch
    const after = applyUpdateTask(
      [card({ needReview: true })],
      'task-level',
      (patch ?? {}) as { needReviewMode?: GateMode },
      NOW + 1,
    )

    // Then the patch passed the gate and landed as the full level
    expect(after[0].reviewLevel).toBe('full')
  })

  it('operator with an old client sending an update with a level gets it accepted; a stranger is refused', () => {
    // Given an update patch naming a known level, and one naming a stranger
    const accepted = parseActionEnvelope({
      requestId: 'update-level',
      action: { kind: 'update', taskId: 'task-level', patch: { reviewLevel: 'standard' } },
    })

    // When the wire gate reads them
    // Then the known level passes and the stranger is refused
    const patch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { reviewLevel?: string } }).patch
    expect(patch?.reviewLevel).toBe('standard')
    expect(parseActionEnvelope({
      requestId: 'update-level-bad',
      action: { kind: 'update', taskId: 'task-level', patch: { reviewLevel: 'clone' } },
    })).toBeUndefined()
  })

  it('operator importing a card written with the old field gets the level it meant', () => {
    // Given an import carrying a card with the old automatic field
    const imported = parseActionEnvelope({
      requestId: 'import-legacy-level',
      action: {
        kind: 'import',
        sourceId: 'source-1',
        tasks: [storedRow({ needReview: true, needReviewMode: 'auto' })],
      },
    })

    // When the wire gate reads the import
    // Then the card carries the full level and no old field
    expect(imported?.action.kind).toBe('import')
    const tasks = imported === undefined
      ? undefined
      : (imported.action as { tasks: TaskRecord[] }).tasks
    expect(tasks?.[0].reviewLevel).toBe('full')
    expect(Object.hasOwn(tasks?.[0] ?? {}, 'needReviewMode')).toBe(false)
  })

  it('operator importing a card that states a level keeps it; a stranger is refused', () => {
    // Given an import carrying a card with a stated level
    const imported = parseActionEnvelope({
      requestId: 'import-level',
      action: {
        kind: 'import',
        sourceId: 'source-2',
        tasks: [storedRow({ needReview: true, reviewLevel: 'light' })],
      },
    })

    // When the wire gate reads the imports
    // Then the stated level survives and a stranger level refuses the import
    const tasks = imported === undefined
      ? undefined
      : (imported.action as { tasks: TaskRecord[] }).tasks
    expect(tasks?.[0].reviewLevel).toBe('light')
    expect(parseActionEnvelope({
      requestId: 'import-level-bad',
      action: {
        kind: 'import',
        sourceId: 'source-3',
        tasks: [{ ...storedRow({ needReview: true }), reviewLevel: 'clone' }],
      },
    })).toBeUndefined()
  })
})

describe('the review level in a published snapshot', () => {
  it('operator with an old tab sees the old field derived from the level', () => {
    // Given cards at three levels
    const light = projectTaskForWire(card({ needReview: true, reviewLevel: 'light' }))
    const manual = projectTaskForWire(card({ needReview: true, reviewLevel: 'manual' }))
    const full = projectTaskForWire(card({ needReview: true, reviewLevel: 'full' }))

    // When the snapshot projection derives the old field
    // Then a manual level reads manual and every automatic level reads auto,
    // while the level itself rides along
    expect(light.needReviewMode).toBe('auto')
    expect(light.reviewLevel).toBe('light')
    expect(manual.needReviewMode).toBe('manual')
    expect(manual.reviewLevel).toBe('manual')
    expect(full.needReviewMode).toBe('auto')
    expect(full.reviewLevel).toBe('full')
  })

  it('operator with an old tab sees no invented mode on a card that states nothing', () => {
    // Given a card with no review gate and no level
    const projected = projectTaskForWire(card())

    // When the snapshot projection derives the old field
    // Then the card still states nothing, exactly as it did before
    expect(Object.hasOwn(projected, 'needReviewMode')).toBe(false)
    expect(projected.reviewLevel).toBeUndefined()
  })

  it('operator with an old tab sees the default mode on a card that owes a review but states no level', () => {
    // Given a card that owes a review and states no level
    const projected = projectTaskForWire(card({ needReview: true }))

    // When the snapshot projection derives the old field
    // Then the unset level reads as the default automatic level
    expect(projected.needReviewMode).toBe('auto')
    expect(projected.reviewLevel).toBeUndefined()
  })
})

describe('the review level and who waits for the review', () => {
  it('operator with a card at the default level does not wait for the review', () => {
    // Given a card that owes a review and states no level
    const task = card({ needReview: true })

    // When the phase rules are asked who takes the review
    // Then the board takes it: the unset level is the light, automatic one
    expect(stageIsManual(task, 'review')).toBe(false)
  })

  it('operator with a card at the manual level waits for the review', () => {
    // Given a card that owes a review at the manual level
    const task = card({ needReview: true, reviewLevel: 'manual' })

    // When the phase rules are asked who takes the review
    // Then the operator takes it
    expect(stageIsManual(task, 'review')).toBe(true)
  })

  it('operator with a card that owes no review waits for nobody at any level', () => {
    // Given a card with no review gate at the manual level
    const task = card({ reviewLevel: 'manual' })

    // When the phase rules are asked who takes the review
    // Then nobody does: the stage is not owed at all
    expect(stageIsManual(task, 'review')).toBe(false)
  })

  it('operator sees the review of the run an answer opened taken at the level that run asked for', () => {
    // Given a card reviewed automatically, and an answer that asked for the
    // full workflow of its own run
    const task = card({ needReview: true, reviewLevel: 'full', runGates: { needReview: true, reviewLevel: 'manual' } })

    // When the phase rules are asked who takes the review and how
    // Then the run the answer opened is the one that decides: the operator
    // takes its review, though the card itself never would
    expect(reviewLevelOf(task)).toBe('manual')
    expect(stageIsManual(task, 'review')).toBe(true)
  })
})

describe('the review level at the Host boundary', () => {
  it('operator upgrading a v18 ledger keeps every card at the level its old mode meant', () => {
    // Given a v18 document: one card automatic, one manual, one already on a
    // level, and one that says nothing
    const root = tempRoot()
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: TASKS_FLOW_PRE_REVIEW_LEVEL_SCHEMA_VERSION,
      revision: 7,
      tasks: [
        { ...card({ id: 'auto-card', title: 'Automatic' }), needReview: true, needReviewMode: 'auto' },
        { ...card({ id: 'manual-card', title: 'Manual' }), needReview: true, needReviewMode: 'manual' },
        { ...card({ id: 'level-card', title: 'Levelled' }), needReview: true, reviewLevel: 'standard' },
        card({ id: 'quiet-card', title: 'Quiet' }),
      ],
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-v18' },
      recentRequests: [],
    }), 'utf8')

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)
    const state = ledger.state()

    // Then every card survives, each at the level its old mode meant, and
    // the one that said nothing still says nothing
    expect(state.revision).toBe(7)
    expect(state.tasks.map(task => task.id)).toEqual(['auto-card', 'manual-card', 'level-card', 'quiet-card'])
    const byId = new Map(state.tasks.map(task => [task.id, task]))
    expect(byId.get('auto-card')?.reviewLevel).toBe('full')
    expect(byId.get('manual-card')?.reviewLevel).toBe('manual')
    expect(byId.get('level-card')?.reviewLevel).toBe('standard')
    expect(byId.get('quiet-card')?.reviewLevel).toBeUndefined()
    // And no card carries the retired field any more
    for (const task of state.tasks) expect(Object.hasOwn(task, 'needReviewMode')).toBe(false)

    // And the document is written back as the current generation
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect((onDisk.tasks[0] as TaskRecord).reviewLevel).toBe('full')
    expect(Object.hasOwn(onDisk.tasks[0] as object, 'needReviewMode')).toBe(false)
    ledger.dispose()
  })
})
