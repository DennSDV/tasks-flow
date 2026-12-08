/**
 * The order of the cards inside a board column.
 *
 * A column is not one flat list: it is drawn in bands (the regular flow and
 * the block of bug cards), and the regular flow is split by the
 * provider-owned source groups. A card can only be reordered against a card it
 * shares that list with — a card of another band or another group is drawn in
 * another list, so moving it next to that card would change nothing the reader
 * can see, and would silently move the dragged card past the cards of its own
 * list.
 *
 * The order itself is the ledger's order (the Host owns it), so this module
 * only decides which drops the board accepts. The settled columns are the
 * exception: they are grouped by recency, so their order is the run history's
 * and not the operator's.
 */
import type { TasksFlowGroupingSelector } from '../../core/extension.ts'
import { canReorderTask, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'
import { isBugCard } from './bug-band.ts'
import { sourceGroupIdOf } from './source-group.ts'

/** The columns whose cards are grouped by recency instead of by board order. */
export const GROUPED_COLUMNS: ReadonlySet<TaskStatus> = new Set<TaskStatus>(['done', 'failed'])

/** Where a dropped card lands relative to the card under the pointer. */
export type DropEdge = 'before' | 'after'

/**
 * The edge a drop at `clientY` lands on: the upper half of the card takes the
 * card before it, the lower half the card after it.
 * @param clientY - the pointer's vertical position in the viewport.
 * @param rect - the card's own box.
 * @returns the edge the drop belongs to.
 */
export function dropEdgeOf(clientY: number, rect: { top: number; height: number }): DropEdge {
  return clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/**
 * The list a card is drawn in.
 *
 * Two cards may be reordered against each other only when they share this key:
 * the bug block of a column is one list, and the regular flow of a column is
 * one list per source group.
 * @param task - the card to place.
 * @param selectors - the provider grouping selectors, in registration order.
 * @returns the key of the list the card is drawn in.
 */
export function cardListKey(task: TaskRecord, selectors: readonly TasksFlowGroupingSelector[]): string {
  if (isBugCard(task)) return `${task.status}:bug`
  return `${task.status}:flow:${sourceGroupIdOf(task, selectors)}`
}

/**
 * Whether the board may reorder a card against the card it was dropped on.
 *
 * The two cards must be drawn in the same list of the same column, and both
 * must be movable: an archived card is read-only, and an executing card
 * belongs to its runner.
 * @param dragged - the card being dragged.
 * @param target - the card under the pointer.
 * @param selectors - the provider grouping selectors, in registration order.
 * @returns whether the drop may reorder the cards.
 */
export function reorderableTogether(
  dragged: TaskRecord,
  target: TaskRecord,
  selectors: readonly TasksFlowGroupingSelector[],
): boolean {
  if (dragged.status !== target.status) return false
  if (GROUPED_COLUMNS.has(dragged.status)) return false
  if (!canReorderTask(dragged) || !canReorderTask(target)) return false
  return cardListKey(dragged, selectors) === cardListKey(target, selectors)
}
