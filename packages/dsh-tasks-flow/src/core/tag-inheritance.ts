/**
 * Label inheritance from a parent card down to its subtasks.
 *
 * A label is not only a badge: a label with a `promptPrefix` is injected ahead
 * of the execution prompt, so it steers every run of the card that carries it.
 * The labels a parent card holds therefore already describe its children's
 * work, and a child that does not carry them runs under a different premise
 * than its parent did.
 *
 * The rule is ONE rule with three modes, declared on the parent card
 * ({@link TaskRecord.tagInheritance}): `all` copies every label, `prompt`
 * copies only the ones that carry a prompt line, `none` copies nothing. A card
 * that declares no mode inherits nothing, which is what every card written
 * before the field existed does.
 *
 * The child's own labels stay the child's own: the inherited copies live in
 * the same list (so the board shows one set of badges and the prompt builder
 * reads one list), and {@link TaskRecord.inheritedTags} names the ones that
 * came from the parent. That split is what makes the inheritance live rather
 * than a one-shot copy at creation time: re-deriving the child's list can drop
 * a label the parent no longer holds, pick up one the parent added, or narrow
 * the set when the parent's mode changed - without ever eating a label the
 * child picked for itself.
 *
 * A child's own label wins over an inherited one of the same name: the child's
 * label is the more specific statement, and the inherited copy is not recorded
 * as inherited in that case, so a later change on the parent side cannot take
 * it away.
 */

import { TASK_TAG_LIMIT, type TaskRecord, type TaskTag, type TagInheritanceMode } from './tasks.ts'

/**
 * The labels a child inherits from a parent under one mode.
 *
 * `prompt` keeps only the labels that actually reach the run: a label with no
 * prompt line is decoration, and copying decoration onto every subtask hides
 * which labels steer the work. `all` copies the whole set.
 * @param parentTags - the labels the parent carries.
 * @param mode - the parent's inheritance mode; absent means nothing is copied.
 * @returns the labels the child receives.
 */
export function selectInheritedTags(
  parentTags: readonly TaskTag[] | undefined,
  mode: TagInheritanceMode | undefined,
): TaskTag[] {
  if (mode === undefined || mode === 'none') return []
  const tags = parentTags ?? []
  if (mode === 'prompt') {
    return tags.filter(tag => tag.promptPrefix !== undefined && tag.promptPrefix.trim() !== '')
  }
  return [...tags]
}

/** What one card ends up carrying, split into its own labels and the inherited ones. */
interface ResolvedLabels {
  /** The card's own labels, without the inherited copies. */
  own: TaskTag[]
  /** The card's own labels plus the inherited ones, capped at the label limit. */
  effective: TaskTag[]
  /** Names of the inherited copies actually applied. */
  inheritedNames: string[]
}

/** Whether two label lists carry the same labels in the same order. */
function sameTags(left: readonly TaskTag[] | undefined, right: readonly TaskTag[] | undefined): boolean {
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) return false
  return a.every((tag, index) => tag.name === b[index]?.name && tag.promptPrefix === b[index]?.promptPrefix)
}

/** Whether two name lists carry the same names in the same order. */
function sameNames(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) return false
  return a.every((name, index) => name === b[index])
}

/**
 * Re-derive every card's inherited labels from its parent's labels and mode.
 *
 * The whole ledger is read at once, because the rule is relative: a parent's
 * own labels may themselves be inherited from ITS parent, and a child's labels
 * follow from the effective set the parent carries. Cards whose parent row is
 * missing (or whose lineage loops) are treated as roots - they keep their own
 * labels and inherit nothing.
 *
 * Only cards whose labels actually change are rewritten, so a card that is
 * unaffected keeps its `updatedAt` and its identity in the ledger.
 * @param tasks - current ledger.
 * @param now - clock instant (ms epoch) stamped on the cards that change.
 * @returns the ledger with the inherited labels re-derived.
 */
export function applyTagInheritance(tasks: readonly TaskRecord[], now: number): readonly TaskRecord[] {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const resolved = new Map<string, ResolvedLabels>()
  const visiting = new Set<string>()

  const resolve = (id: string): ResolvedLabels => {
    const known = resolved.get(id)
    if (known !== undefined) return known
    const task = byId.get(id)
    if (task === undefined) return { own: [], effective: [], inheritedNames: [] }
    const parent = task.parentId === undefined ? undefined : byId.get(task.parentId)
    // A root card (or a card whose parent row is gone) owns its labels whole.
    if (parent === undefined) {
      const own = task.tags ?? []
      const result: ResolvedLabels = { own, effective: own, inheritedNames: [] }
      resolved.set(id, result)
      return result
    }
    // A lineage loop cannot be stored, but a hand-edited ledger may hold one:
    // stop the walk there instead of recursing forever.
    if (visiting.has(id)) {
      const own = task.tags ?? []
      const result: ResolvedLabels = { own, effective: own, inheritedNames: [] }
      resolved.set(id, result)
      return result
    }
    visiting.add(id)
    const parentLabels = resolve(parent.id)
    visiting.delete(id)
    const desired = selectInheritedTags(parentLabels.effective, parent.tagInheritance)
    // The card's own labels are what is left after the inherited copies (the
    // ones the last derivation recorded) are taken out.
    const recorded = task.inheritedTags ?? []
    const own = (task.tags ?? []).filter(tag => !recorded.includes(tag.name))
    const taken = new Set(own.map(tag => tag.name))
    const inherited: TaskTag[] = []
    for (const tag of desired) {
      // The child's own label of the same name wins: it is the more specific
      // statement, and it is not recorded as inherited, so a later change on
      // the parent side cannot take it away.
      if (taken.has(tag.name)) continue
      if (own.length + inherited.length >= TASK_TAG_LIMIT) break
      inherited.push(tag)
      taken.add(tag.name)
    }
    const result: ResolvedLabels = {
      own,
      effective: [...own, ...inherited],
      inheritedNames: inherited.map(tag => tag.name),
    }
    resolved.set(id, result)
    return result
  }

  return tasks.map(task => {
    const labels = resolve(task.id)
    const tags = labels.effective.length === 0 ? undefined : labels.effective
    const inheritedTags = labels.inheritedNames.length === 0 ? undefined : labels.inheritedNames
    if (sameTags(task.tags, tags) && sameNames(task.inheritedTags, inheritedTags)) return task
    return { ...task, tags, inheritedTags, updatedAt: now }
  })
}
