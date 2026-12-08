/**
 * Card order use case: move one card up or down inside its OWN column.
 *
 * The board's order inside a column is the ledger's order: the ledger keeps
 * its cards in one array, and a column is the run of that array's cards which
 * share a status. A reorder therefore moves the card inside that array — it
 * never rewrites the card, never touches another column, and never changes
 * what the card means (its status, its content, its executions).
 *
 * The rules are narrow on purpose:
 * - the moved card and the anchor card must share a column (a card cannot be
 *   reordered across columns; moving between columns is the `move` action);
 * - an archived card is read-only and cannot be reordered;
 * - without an anchor the card lands at the END of its own column, which is
 *   what a drop on the empty space of a column means.
 *
 * Pure ledger transition (no persistence, no notify): the controller and the
 * Host ledger orchestrate around it, so the rule is unit-testable on its own.
 */
import type { TaskRecord } from '../tasks.ts'

/** Where the moved card lands relative to the card it was dropped on. */
export type CardOrderPosition = 'before' | 'after'

/** Result of an order transition. */
export interface ReorderTaskResult {
  /** The next ledger; the same order when the transition was refused. */
  tasks: readonly TaskRecord[]
  /** Whether the order transition was applied. */
  applied: boolean
  /** Why it was refused; absent when it was applied. */
  error?: string
}

/**
 * Move one card inside its own column.
 *
 * The card is taken out of the ledger array and put back next to the anchor
 * card: before it, after it, or (without an anchor) at the end of the
 * column. Every other card keeps its place, so the other columns and the
 * other cards of this column are untouched.
 * @param tasks - the current ledger, in board order.
 * @param taskId - the card to move.
 * @param anchorTaskId - the card it lands next to; absent means the end of the column.
 * @param position - whether the card lands before or after the anchor.
 * @returns the next ledger and the outcome of the transition.
 */
export function applyReorderTask(
  tasks: readonly TaskRecord[],
  taskId: string,
  anchorTaskId: string | undefined,
  position: CardOrderPosition = 'before',
): ReorderTaskResult {
  const moved = tasks.find(task => task.id === taskId)
  if (moved === undefined) return { tasks, applied: false, error: 'task not found' }
  if (moved.archivedAt !== undefined) return { tasks, applied: false, error: 'archived task is read-only' }
  // Dropping a card onto itself asks for the order it already has.
  if (anchorTaskId === taskId) return { tasks, applied: true }
  const rest = tasks.filter(task => task.id !== taskId)
  let insertAt: number
  if (anchorTaskId === undefined) {
    // The end of the moved card's own column: the last card of that column in
    // the remaining ledger, not the end of the whole ledger.
    let last = -1
    for (let index = 0; index < rest.length; index += 1) {
      if (rest[index]!.status === moved.status) last = index
    }
    insertAt = last < 0 ? rest.length : last + 1
  } else {
    const anchor = tasks.find(task => task.id === anchorTaskId)
    if (anchor === undefined) return { tasks, applied: false, error: 'anchor task not found' }
    if (anchor.archivedAt !== undefined) return { tasks, applied: false, error: 'anchor task is read-only' }
    if (anchor.status !== moved.status) return { tasks, applied: false, error: 'cards must share a column' }
    const anchorAt = rest.findIndex(task => task.id === anchorTaskId)
    insertAt = position === 'before' ? anchorAt : anchorAt + 1
  }
  return { tasks: [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)], applied: true }
}
