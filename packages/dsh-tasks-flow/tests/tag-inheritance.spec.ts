/**
 * Label inheritance from a parent card down to its subtasks.
 *
 * The rule is one rule with three modes declared on the parent card, and it
 * is LIVE rather than a one-shot copy at creation: changing the parent's
 * labels, the parent's mode, or the link between the two re-derives the
 * children's labels in the same transition.
 *
 * The child's own labels stay the child's own: the inherited copies are
 * recorded apart, so a parent that drops a label takes back only the copy it
 * put there.
 */
import { describe, expect, it } from 'vitest'
import { applyTagInheritance, selectInheritedTags } from '../src/core/tag-inheritance.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { applySetParent } from '../src/core/use-cases/task-parent.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import { applyDeleteTag, applyRenameTag } from '../src/core/use-cases/task-tag.ts'
import { createTask, type TaskRecord, type TaskTag } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/**
 * One card carrying the given labels and (optionally) an inheritance mode.
 *
 * A card names its project (core/card-project.ts) and a subtask takes the
 * project of its chain, so the seeded parent names one: a create under it is
 * about the labels here, not about the missing-project refusal.
 */
function card(id: string, tags?: TaskTag[], extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ workspaceId: 'ws-1', title: id, description: '', prompt: id }, NOW - 1000, id),
    ...(tags === undefined ? {} : { tags }),
    ...extra,
  }
}

/** The labels one card carries, by name. */
function names(task: TaskRecord | undefined): string[] {
  return (task?.tags ?? []).map(tag => tag.name)
}

/** The card with the given id in a ledger. */
function find(tasks: readonly TaskRecord[], id: string): TaskRecord | undefined {
  return tasks.find(task => task.id === id)
}

describe('label inheritance: the three modes', () => {
  it('user sees a parent that declares no mode hand nothing down', () => {
    // Given a parent with two labels and a child under it
    const parent = card('p', [{ name: 'ship' }])
    const child = card('c', undefined, { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([parent, child], NOW)

    // Then the child keeps its own (empty) set
    expect(names(find(tasks, 'c'))).toEqual([])
  })

  it('user sees the all mode copy every label of the parent', () => {
    // Given a parent with a plain and a hinted label, and a child under it
    const parent = card('p', [{ name: 'ship' }, { name: 'work', promptPrefix: 'archive to 02-work/' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([parent, child], NOW)

    // Then both labels reached the child
    expect(names(find(tasks, 'c'))).toEqual(['ship', 'work'])
  })

  it('user sees the prompt mode copy only the labels that carry an execution hint', () => {
    // Given a parent with a plain and a hinted label, and a child under it
    const parent = card('p', [{ name: 'ship' }, { name: 'work', promptPrefix: 'archive to 02-work/' }], { tagInheritance: 'prompt' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([parent, child], NOW)

    // Then only the hinted label reached the child
    expect(names(find(tasks, 'c'))).toEqual(['work'])
  })

  it('user sees the none mode copy nothing even from a parent full of labels', () => {
    // Given a parent with labels and a child under it
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'none' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([parent, child], NOW)

    // Then the child carries nothing
    expect(names(find(tasks, 'c'))).toEqual([])
  })

  it('user sees a parent inherit the labels it inherited itself', () => {
    // Given a grandparent handing its labels to a parent that hands them on
    const grandparent = card('g', [{ name: 'ship' }], { tagInheritance: 'all' })
    const parent = card('p', undefined, { parentId: 'g', tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([grandparent, parent, child], NOW)

    // Then the label reached both the parent and the child
    expect(names(find(tasks, 'p'))).toEqual(['ship'])
    expect(names(find(tasks, 'c'))).toEqual(['ship'])
  })

  it("user sees the child's own label of the same name win over the inherited one", () => {
    // Given a child that already carries a label its parent also has
    const parent = card('p', [{ name: 'ship', promptPrefix: 'from the parent' }], { tagInheritance: 'all' })
    const child = card('c', [{ name: 'ship', promptPrefix: 'the child says otherwise' }], { parentId: 'p' })

    // When the labels are re-derived
    const tasks = applyTagInheritance([parent, child], NOW)

    // Then the child's own label survived, and it is not recorded as inherited
    expect(find(tasks, 'c')?.tags).toEqual([{ name: 'ship', promptPrefix: 'the child says otherwise' }])
    expect(find(tasks, 'c')?.inheritedTags).toBeUndefined()
  })
})

describe('label inheritance: the selection rule', () => {
  it('user sees a label without an execution hint stay out of the prompt mode', () => {
    // Given a parent whose only label carries no hint
    const parent = [{ name: 'ship' }]

    // When the inherited set is selected
    const selected = selectInheritedTags(parent, 'prompt')

    // Then nothing is selected
    expect(selected).toEqual([])
  })

  it('user sees a blank execution hint count as no hint', () => {
    // Given a parent whose label carries a blank hint
    const parent = [{ name: 'ship', promptPrefix: '   ' }]

    // When the inherited set is selected
    const selected = selectInheritedTags(parent, 'prompt')

    // Then nothing is selected
    expect(selected).toEqual([])
  })

  it('user sees an absent mode select nothing', () => {
    // Given a parent with labels and no mode
    const parent = [{ name: 'ship' }]

    // When the inherited set is selected
    const selected = selectInheritedTags(parent, undefined)

    // Then nothing is selected
    expect(selected).toEqual([])
  })
})

describe('label inheritance: creation', () => {
  it('user creating a subtask under a handing parent sees the labels from the start', () => {
    // Given a parent whose labels are handed down
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })

    // When a subtask is created under it
    const result = applyCreateTask([parent], { workspaceId: 'ws-1', title: 'c', description: '', prompt: 'c', parentId: 'p' }, NOW, 'c')

    // Then the new card already carries the parent's labels
    expect(names(result.task)).toEqual(['ship'])
    expect(result.task?.inheritedTags).toEqual(['ship'])
  })

  it('user creating a subtask under a silent parent sees only its own labels', () => {
    // Given a parent that hands nothing down
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'none' })

    // When a subtask is created under it with its own label
    const result = applyCreateTask([parent], { workspaceId: 'ws-1', title: 'c', description: '', prompt: 'c', parentId: 'p', tags: [{ name: 'own' }] }, NOW, 'c')

    // Then only its own label is there
    expect(names(result.task)).toEqual(['own'])
  })

  it('user creating a card with a mode sees that mode kept', () => {
    // Given no parent at all
    // When a card is created with an inheritance mode
    const result = applyCreateTask([], { workspaceId: 'ws-1', title: 'c', description: '', prompt: 'c', tagInheritance: 'all' }, NOW, 'c')

    // Then the mode is stored
    expect(result.task?.tagInheritance).toBe('all')
  })
})

describe('label inheritance: the parent link', () => {
  it('user attaching a card to a parent sees the parent labels inherited', () => {
    // Given a root card and a parent that hands its labels down
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const root = card('r')

    // When the root card is attached under the parent
    const result = applySetParent([parent, root], 'r', 'p', NOW)

    // Then it carries the parent's labels
    expect(names(find(result.tasks, 'r'))).toEqual(['ship'])
  })

  it('user detaching a card sees the inherited labels go and the own ones stay', () => {
    // Given a parent and a child that inherited one label and owns another
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', [{ name: 'own' }], { parentId: 'p', inheritedTags: ['ship'] })

    // When the child is detached
    const result = applySetParent([parent, child], 'c', null, NOW)

    // Then only its own label is left
    expect(names(find(result.tasks, 'c'))).toEqual(['own'])
    expect(find(result.tasks, 'c')?.inheritedTags).toBeUndefined()
  })
})

describe('label inheritance: the parent changes', () => {
  it('user changing the parent labels sees the dropped label taken back', () => {
    // Given a parent and a child that inherited its label
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p', inheritedTags: ['ship'], tags: [{ name: 'ship' }] })

    // When the parent's labels are replaced with a different one
    const result = applyUpdateTask([parent, child], 'p', { tags: [{ name: 'other' }] }, NOW)

    // Then the child no longer carries the dropped label, and carries the
    // parent's new one instead
    expect(names(find(result, 'c'))).toEqual(['other'])
    expect(find(result, 'c')?.inheritedTags).toEqual(['other'])
  })

  it('user adding a parent label sees it reach the child', () => {
    // Given a parent and a child that inherited nothing yet
    const parent = card('p', [], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the parent gains a label
    const result = applyUpdateTask([parent, child], 'p', { tags: [{ name: 'ship' }] }, NOW)

    // Then the child carries it
    expect(names(find(result, 'c'))).toEqual(['ship'])
  })

  it('user clearing the parent labels sees every inherited label taken back', () => {
    // Given a parent and a child that inherited its label
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p', inheritedTags: ['ship'], tags: [{ name: 'ship' }] })

    // When the parent's labels are cleared
    const result = applyUpdateTask([parent, child], 'p', { tags: null }, NOW)

    // Then the child carries nothing
    expect(names(find(result, 'c'))).toEqual([])
    expect(find(result, 'c')?.inheritedTags).toBeUndefined()
  })

  it('user narrowing the parent mode sees the child carry less', () => {
    // Given a parent with a plain and a hinted label, handing both down
    const parent = card('p', [{ name: 'ship' }, { name: 'work', promptPrefix: 'archive to 02-work/' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the parent's mode narrows to the hinted labels only
    const result = applyUpdateTask([parent, child], 'p', { tagInheritance: 'prompt' }, NOW)

    // Then the child keeps only the hinted label
    expect(names(find(result, 'c'))).toEqual(['work'])
  })

  it('user clearing the parent mode sees everything taken back', () => {
    // Given a parent handing its labels down
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })

    // When the parent's mode is cleared
    const result = applyUpdateTask([parent, child], 'p', { tagInheritance: null }, NOW)

    // Then the child carries nothing
    expect(names(find(result, 'c'))).toEqual([])
  })

  it("user changing the parent labels sees the child's own label kept", () => {
    // Given a parent and a child that owns a label the parent does not have
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', [{ name: 'own' }], { parentId: 'p' })

    // When the parent's labels are replaced
    const result = applyUpdateTask([parent, child], 'p', { tags: [] }, NOW)

    // Then the child's own label is still there
    expect(names(find(result, 'c'))).toEqual(['own'])
  })
})

describe('label inheritance: the board-wide label edits', () => {
  it('user renaming a label sees the inherited copies follow the new name', () => {
    // Given a parent and a child that inherited its label
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p', inheritedTags: ['ship'], tags: [{ name: 'ship' }] })

    // When the label is renamed board-wide
    const result = applyRenameTag([parent, child], 'ship', 'release', NOW)

    // Then the child carries the renamed label
    expect(names(find(result.tasks, 'c'))).toEqual(['release'])
    expect(find(result.tasks, 'c')?.inheritedTags).toEqual(['release'])
  })

  it('user deleting a label sees it disappear from the children', () => {
    // Given a parent and a child that inherited its label
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p', inheritedTags: ['ship'], tags: [{ name: 'ship' }] })

    // When the label is deleted board-wide
    const result = applyDeleteTag([parent, child], 'ship', NOW)

    // Then the child carries nothing
    expect(names(find(result.tasks, 'c'))).toEqual([])
  })

  it('user renaming a label sees the cards without it left untouched', () => {
    // Given a parent, a child and an unrelated card
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })
    const other = card('o', [{ name: 'other' }], { updatedAt: NOW - 10 })

    // When the parent's label is renamed
    const result = applyRenameTag([parent, child, other], 'ship', 'release', NOW)

    // Then the unrelated card kept its timestamp
    expect(find(result.tasks, 'o')?.updatedAt).toBe(NOW - 10)
  })
})

describe('label inheritance: idempotence', () => {
  it('user re-deriving a consistent ledger sees nothing move', () => {
    // Given a ledger that was already derived
    const parent = card('p', [{ name: 'ship' }], { tagInheritance: 'all' })
    const child = card('c', undefined, { parentId: 'p' })
    const first = applyTagInheritance([parent, child], NOW)

    // When it is derived again
    const second = applyTagInheritance(first, NOW + 10)

    // Then nothing moved
    expect(second.every((task, index) => task.updatedAt === first[index]?.updatedAt)).toBe(true)
  })
})
