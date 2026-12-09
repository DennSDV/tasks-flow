/**
 * Card kinds and the shape of the tree they form.
 *
 * Three kinds exist:
 *
 * - `feature`: a root card that owns a list of tasks. It is the container the
 *   old "Task" entity became.
 * - `task`: a leaf card. It hangs under exactly one feature, runs on its own
 *   once, and never owns a list of its own.
 * - `bug`: a standalone card. It hangs under nothing and owns nothing, and it
 *   follows the same workflow and the same board columns as every other card.
 *
 * This module is the single source of the shape rules. The create and the
 * parent-link use cases, the board UI and the agent tools all ask it, so no
 * surface can accept a tree the others refuse.
 */
import { ancestorChain, buildLineageIndex } from './subtask.ts'
import type { TaskRecord, TaskType } from './tasks.ts'

/**
 * The kind a card really has.
 *
 * A card written before the kind existed carries no field; its position
 * decides: a card without a parent is a feature, a card under one is a task.
 * @param task - the card to read.
 * @returns the effective kind of the card.
 */
export function taskTypeOf(task: TaskRecord): TaskType {
  return task.type ?? (task.parentId === undefined ? 'feature' : 'task')
}

/**
 * The feature a card belongs to: the nearest card of kind `feature` above it.
 *
 * A task hangs under exactly one feature, so this is the card that owns it —
 * the same card the launch context names and the same card the task window
 * shows under its title. The card is never its own feature: a feature names
 * no feature of its own, and a card that hangs under nothing (a standalone
 * bug, or a task whose parent row is gone) has none.
 *
 * @param tasks - every card the board holds.
 * @param card - the card to place.
 * @returns the owning feature, or undefined when the card has none.
 */
export function featureCardOf(tasks: readonly TaskRecord[], card: TaskRecord): TaskRecord | undefined {
  const lineage = buildLineageIndex(tasks)
  return ancestorChain(tasks, card, lineage).find(ancestor => taskTypeOf(ancestor) === 'feature')
}

/**
 * Whether a card of this kind may own children.
 *
 * Only a feature owns a list; a task is a leaf and a bug stands alone.
 * @param type - the kind to ask about.
 * @returns whether children may hang under such a card.
 */
export function canOwnChildren(type: TaskType): boolean {
  return type === 'feature'
}

/**
 * The kind a child of this kind gets.
 *
 * A feature owns tasks; nothing else owns anything.
 * @param type - the kind of the parent.
 * @returns the kind of its children, or undefined when it owns none.
 */
export function childTaskType(type: TaskType): TaskType | undefined {
  return type === 'feature' ? 'task' : undefined
}

/**
 * Whether the kind is standalone: it hangs under nothing and owns nothing.
 * @param type - the kind to ask about.
 * @returns whether the card is standalone.
 */
export function isStandaloneType(type: TaskType): boolean {
  return type === 'bug'
}

/**
 * Whether a card of this kind carries a run prompt.
 *
 * A feature is a container: it is not run on its own, it only runs the tasks
 * inside it, so it has no run prompt of its own. A task and a bug are run on
 * their own and carry one.
 *
 * This is the one rule every surface asks: the create form, the edit form and
 * the detail view do not offer the field for a feature, and the create and
 * update paths drop a prompt a caller sent for one.
 * @param type - the kind to ask about.
 * @returns whether the kind has a run prompt.
 */
export function carriesRunPrompt(type: TaskType): boolean {
  return type !== 'feature'
}

/**
 * Clear the run prompt of every card that does not carry one.
 *
 * The create and the update paths drop a prompt a caller sent for a feature,
 * but a row that was written before that rule (or that arrived through the
 * import) can still hold one. The ledger re-derives this fact on every load,
 * the way it re-derives the kind of a card and the inherited labels: the rule
 * is a property of the kind, so a feature carries no run prompt whatever the
 * row says.
 *
 * Only the cards that change are rewritten, so a card that is unaffected keeps
 * its identity and its `updatedAt`.
 * @param tasks - current ledger.
 * @returns the ledger with the run prompt of a feature cleared.
 */
export function withoutFeatureRunPrompts(tasks: readonly TaskRecord[]): readonly TaskRecord[] {
  return tasks.map(task => task.prompt === '' || carriesRunPrompt(taskTypeOf(task))
    ? task
    : { ...task, prompt: '' })
}

/**
 * The kinds a card may be created as.
 *
 * A root card is a feature or a bug; a card under a feature is a task. The
 * list is what the create dialog offers and what the agent tool accepts.
 */
export const ROOT_TASK_TYPES: readonly TaskType[] = ['feature', 'bug']

/**
 * The kinds a card may be created as when it hangs under a parent.
 */
export const CHILD_TASK_TYPES: readonly TaskType[] = ['task']
