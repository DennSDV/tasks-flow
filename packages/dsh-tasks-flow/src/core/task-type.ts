/**
 * Card kinds and the shape of the tree they form.
 *
 * Five kinds exist:
 *
 * - `feature`: a root card that owns a list of cards. It is the container the
 *   old "Task" entity became.
 * - `task`: a leaf card. It hangs under exactly one feature, runs on its own
 *   once, and never owns a list of its own.
 * - `bug`: a card that follows the same workflow and the same board columns as
 *   every other card. It may stand at the root of the board or hang under a
 *   feature as one of the cards that feature owns.
 * - `research`: a card whose result is an answer about the project rather than
 *   a change to it. It may stand at the root of the board or hang under a
 *   feature as one of the cards that feature owns.
 * - `experiment`: a standalone root card whose work is tried out and thrown
 *   away; the answer it produces is what it leaves behind.
 *
 * This module is the single source of the shape rules. The create and the
 * parent-link use cases, the board UI and the agent tools all ask it, so no
 * surface can accept a tree the others refuse.
 *
 * Two rules live here that the rest of the board depends on:
 *
 * - **the position decides the set of allowed kinds** (root: four kinds, under
 *   a feature: a task, a research card or a bug card), not the kind alone; and
 * - **a kind this build does not know is not a kind at all**: such a card is
 *   marked and waits for a human instead of being degraded into the kind its
 *   position implies.
 *
 * A card keeps the kind it was born with wherever it stands: a research card
 * under a feature is a research card of that feature, and a defect under a
 * feature is a defect of that feature. Only the experiment card is left out of
 * a feature: its work is tried out and thrown away, so it belongs to nothing.
 */
import { ancestorChain, buildLineageIndex } from './subtask.ts'
import { isTaskType, type TaskRecord, type TaskType } from './tasks.ts'

/**
 * The kind a card really has.
 *
 * A card written before the kind existed carries no field; its position
 * decides: a card without a parent is a feature, a card under one is a task.
 *
 * A card that states a kind THIS BUILD DOES NOT KNOW has no kind at all: the
 * answer is undefined. Such a card is not degraded into the kind its position
 * implies — a root card of an unknown kind would lose its run prompt and its
 * run — it stays a card of an unknown kind, and the board marks it and waits
 * for a human (see {@link unknownTypeOf}).
 *
 * @param task - the card to read.
 * @returns the effective kind of the card, or undefined when the card states a
 *   kind this build does not know.
 */
export function taskTypeOf(task: TaskRecord): TaskType | undefined {
  if (task.type !== undefined) return isTaskType(task.type) ? task.type : undefined
  return task.parentId === undefined ? 'feature' : 'task'
}

/**
 * The name of the kind a card states that this build does not know.
 *
 * The name is kept as it was written: it is what the human has to read to
 * know what the card claims to be.
 *
 * @param task - the card to read.
 * @returns the unknown kind name, or undefined when the card states a kind
 *   this build knows or states none at all.
 */
export function unknownTypeOf(task: TaskRecord): string | undefined {
  if (task.type === undefined) return undefined
  return isTaskType(task.type) ? undefined : task.type
}

/**
 * Whether the card states a kind this build does not know.
 *
 * Such a card is refused by every rule that depends on the kind: it does not
 * run, it is not re-parented, and the board shows it as a card of an unknown
 * kind.
 *
 * @param task - the card to read.
 * @returns whether the card states an unknown kind.
 */
export function hasUnknownType(task: TaskRecord): boolean {
  return unknownTypeOf(task) !== undefined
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
 * Only a feature owns a list; a task is a leaf and a standalone kind stands
 * alone. A card of an unknown kind owns nothing either: this build does not
 * know what that card is, so it does not let it hold a list.
 * @param type - the kind to ask about.
 * @returns whether children may hang under such a card.
 */
export function canOwnChildren(type: TaskType | undefined): boolean {
  return type === 'feature'
}

/**
 * The kind a child of this kind gets.
 *
 * A feature owns cards, and a task is the kind a child gets unless the
 * caller names another kind the feature accepts ({@link childTaskTypes}).
 * Nothing else owns anything.
 * @param type - the kind of the parent.
 * @returns the kind of its children, or undefined when it owns none.
 */
export function childTaskType(type: TaskType | undefined): TaskType | undefined {
  return type === 'feature' ? 'task' : undefined
}

/**
 * The kinds a child of this kind may have.
 *
 * A feature owns a task, a research card and a bug card: the three kinds that
 * are a piece of one feature's work. A card that hangs under a feature keeps
 * the kind it was born with, so the set is a set and not a single kind. No
 * other kind owns anything, and the experiment card is never one of them: its
 * work is tried out and thrown away, so it belongs to no feature.
 *
 * @param type - the kind of the parent.
 * @returns the kinds its children may have; an empty list when it owns none.
 */
export function childTaskTypes(type: TaskType | undefined): readonly TaskType[] {
  return type === 'feature' ? CHILD_TASK_TYPES : []
}

/**
 * Whether the kind is one that may hang under a feature.
 *
 * The three kinds a feature owns are the three kinds this rule names: a task,
 * a research card and a bug card. A feature and an experiment card are never
 * children of anything, and a kind this build does not know is not one either.
 *
 * @param type - the kind to ask about.
 * @returns whether such a card may hang under a feature.
 */
export function isChildType(type: TaskType | undefined): boolean {
  return type === 'task' || type === 'research' || type === 'bug'
}

/**
 * Whether the kind is standalone: it hangs under nothing and owns nothing.
 *
 * Only the experiment card stands on its own: its work is tried out and thrown
 * away, so it belongs to no feature and is never re-parented. A defect and a
 * research card may hang under a feature — that is where the work they stand
 * for lives — and they keep their kind when they do.
 * @param type - the kind to ask about.
 * @returns whether the card is standalone.
 */
export function isStandaloneType(type: TaskType | undefined): boolean {
  return type === 'experiment'
}

/**
 * Whether a card of this kind carries a run prompt.
 *
 * A feature is a container: it is not run on its own, it only runs the tasks
 * inside it, so it has no run prompt of its own. A task, a defect and the
 * other root kinds are run on their own and carry one.
 *
 * A card of an unknown kind keeps its prompt: this build does not know
 * whether the card is a container, and it never throws away the work of a
 * card it cannot read.
 *
 * This is the one rule every surface asks: the create form, the edit form and
 * the detail view do not offer the field for a feature, and the create and
 * update paths drop a prompt a caller sent for one.
 * @param type - the kind to ask about.
 * @returns whether the kind has a run prompt.
 */
export function carriesRunPrompt(type: TaskType | undefined): boolean {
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
 * A root card is a feature, a defect, a research card or an experiment card.
 * The list is what the create dialog offers for a root card and what the
 * agent tool accepts.
 */
export const ROOT_TASK_TYPES: readonly TaskType[] = ['feature', 'bug', 'research', 'experiment']

/**
 * The kinds a card may be created as when it hangs under a parent.
 *
 * A card under a feature may be a task, a research card or a bug card: the
 * three kinds that are one piece of the feature's work. The list is what the
 * create dialog offers under a feature and what the agent tool accepts there.
 */
export const CHILD_TASK_TYPES: readonly TaskType[] = ['task', 'research', 'bug']

/**
 * The kinds a card may have at the given position.
 *
 * The position decides the SET of allowed kinds, not the kind itself: a root
 * card may be any of the four root kinds, and a card under a feature may be a
 * task, a research card or a bug card and nothing else.
 *
 * @param hasParent - whether the card hangs under a parent.
 * @returns the kinds allowed at that position.
 */
export function allowedTaskTypes(hasParent: boolean): readonly TaskType[] {
  return hasParent ? CHILD_TASK_TYPES : ROOT_TASK_TYPES
}

/**
 * Whether a kind is one this build allows at the given position.
 *
 * @param type - the kind to ask about.
 * @param hasParent - whether the card hangs under a parent.
 * @returns whether the kind is allowed there.
 */
export function isAllowedTaskType(type: TaskType, hasParent: boolean): boolean {
  return allowedTaskTypes(hasParent).includes(type)
}

/**
 * The locale key the board paints the kind of a card with.
 *
 * A card of an unknown kind has no kind of its own: the board says so with
 * the "unknown kind" label rather than with the label of some other kind.
 *
 * @param task - the card to read.
 * @returns the locale key of the card's kind.
 */
export function typeKeyOf(task: TaskRecord): string {
  const kind = taskTypeOf(task)
  return kind === undefined ? 'type.unknown' : `type.${kind}`
}

/**
 * The locale key of the sentence that explains what the kind of a card means.
 *
 * Every kind gets its own sentence: a card that shows the sentence of another
 * kind is told something false about itself.
 *
 * @param task - the card to read.
 * @returns the locale key of the card's kind explanation.
 */
export function typeHintKeyOf(task: TaskRecord): string {
  const kind = taskTypeOf(task)
  if (kind === undefined) return 'new.typeUnknownHint'
  return TYPE_HINT_KEYS[kind]
}

/**
 * The locale key of the sentence that explains a kind, asked by the kind
 * itself.
 *
 * The picker of the new-card dialog offers one sentence per kind it offers,
 * and the sentence comes from here: a kind without a sentence of its own would
 * be shown with the sentence of another kind, which is worse than no sentence
 * at all.
 *
 * @param type - the kind to ask about.
 * @returns the locale key of that kind's explanation.
 */
export function typeHintKeyOfType(type: TaskType): string {
  return TYPE_HINT_KEYS[type]
}

/** The sentence each kind is explained by. */
const TYPE_HINT_KEYS: Record<TaskType, string> = {
  feature: 'new.typeFeatureHint',
  task: 'new.typeTaskHint',
  bug: 'new.typeBugHint',
  research: 'new.typeResearchHint',
  experiment: 'new.typeExperimentHint',
}
