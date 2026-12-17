/**
 * The workspace of a card that hangs under a feature.
 *
 * A card of a feature works in the project of its feature: the feature states
 * where the work inside it happens, and a task, a research card or a defect
 * has no project of its own to choose. The rule is therefore ONE line, and
 * every surface reads it here — the create path (which mints the card), the
 * update path (which must refuse a project of its own), the re-parenting path
 * (which moves a card under a feature) and the browser (which therefore
 * offers no project picker for a card of a feature).
 *
 * The project of the feature is the feature's OWN workspace: the nearest card
 * of kind `feature` above the task. A card that hangs under nothing (a
 * standalone defect, a research card, an experiment card) and a root feature
 * keep the project of their own — they have no feature to inherit from.
 *
 * The rule does not depend on what a caller sent: a model that names no
 * workspace at all and a model that names another one get the same card, the
 * one that runs where its feature runs.
 *
 * @module @local/dsh-tasks-flow/core/feature-workspace
 */
import { featureCardOf, isChildType, taskTypeOf } from './task-type.ts'
import type { TaskRecord } from './tasks.ts'

/**
 * The feature whose workspace the card follows.
 *
 * Only a card that hangs under a feature follows one: a task, a research card
 * or a defect — the three kinds a feature owns. A root card (a feature, a
 * defect, a research card, an experiment card) has no feature above it, and a
 * card whose parent row is gone has none either — such a card keeps the
 * project it names.
 *
 * @param tasks - every card the board holds.
 * @param card - the card to place.
 * @returns the feature the card belongs to, or undefined when it has none.
 */
export function featureWorkspaceSource(
  tasks: readonly TaskRecord[],
  card: TaskRecord,
): TaskRecord | undefined {
  if (!isChildType(taskTypeOf(card))) return undefined
  return featureCardOf(tasks, card)
}

/**
 * The workspace a card of a feature runs in.
 *
 * The answer is the feature's own workspace — including "no project at all",
 * which is what a feature that names none passes down. A card with no feature
 * above it has no inherited workspace either: it keeps the one it names.
 *
 * @param tasks - every card the board holds.
 * @param card - the card to read.
 * @returns the workspace the card runs in, or undefined when it names none.
 */
export function inheritedWorkspaceId(
  tasks: readonly TaskRecord[],
  card: TaskRecord,
): string | undefined {
  return featureWorkspaceSource(tasks, card)?.workspaceId
}
