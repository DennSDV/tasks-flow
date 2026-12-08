/**
 * Column visibility: which kanban columns the board paints.
 *
 * The board always has seven columns, but a workflow rarely uses all of them: a
 * team that never plans in a backlog column, or one that never archives
 * failures, pays for the empty column on every screen and every scroll. Which
 * columns are shown is therefore a *view* choice, not a workflow rule — it
 * belongs to the browser that made it, exactly like the per-column density
 * choice and the source-group folds next to it. Nothing here writes to the
 * Host ledger, and no card is moved, deleted or hidden by hiding a column:
 * the cards of a hidden column stay in the ledger and are counted in the
 * column picker, so a hidden column never becomes a lost column.
 *
 * @module @local/dsh-tasks-flow/client/board/column-visibility
 */
import { COLUMNS, type TaskStatus } from '../../core/tasks.ts'

/** Browser storage key of the hidden-column choice. */
export const HIDDEN_COLUMNS_KEY = 'dsh.tasksFlow.hiddenColumns.v1'

/** Columns hidden on a board that never chose: none — every column is shown. */
export const DEFAULT_HIDDEN_COLUMNS: readonly TaskStatus[] = []

/** The board's columns in display order. */
const BOARD_COLUMNS: readonly TaskStatus[] = COLUMNS.map(column => column.status)

/**
 * Read the columns the operator hid. A missing, unreadable or malformed value
 * falls back to the default rather than failing the board.
 * @param storage - browser storage (absent outside a browser).
 * @returns the hidden columns, in board order.
 */
export function readHiddenColumns(storage: Pick<Storage, 'getItem'> | undefined): TaskStatus[] {
  try {
    const raw = storage?.getItem(HIDDEN_COLUMNS_KEY)
    if (raw === null || raw === undefined) return [...DEFAULT_HIDDEN_COLUMNS]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_HIDDEN_COLUMNS]
    return BOARD_COLUMNS.filter(status => parsed.includes(status))
  } catch {
    return [...DEFAULT_HIDDEN_COLUMNS]
  }
}

/**
 * Persist the hidden columns; a storage failure (quota, privacy mode) only
 * loses the choice, never the board.
 * @param storage - browser storage (absent outside a browser).
 * @param columns - the hidden columns.
 */
export function writeHiddenColumns(storage: Pick<Storage, 'setItem'> | undefined, columns: readonly TaskStatus[]): void {
  try {
    storage?.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(BOARD_COLUMNS.filter(status => columns.includes(status))))
  } catch {
    // View preference only: the board keeps working with the in-memory choice.
  }
}

/**
 * The columns the board paints, in display order.
 * @param hidden - the hidden columns.
 * @returns the visible columns.
 */
export function visibleColumns(hidden: readonly TaskStatus[]): readonly { status: TaskStatus; label: string }[] {
  return COLUMNS.filter(column => !hidden.includes(column.status))
}

/**
 * Toggle one column's visibility.
 * @param hidden - the currently hidden columns.
 * @param status - the column to toggle.
 * @returns the new hidden-column set, in board order.
 */
export function toggleHiddenColumn(hidden: readonly TaskStatus[], status: TaskStatus): TaskStatus[] {
  const next = hidden.includes(status)
    ? hidden.filter(entry => entry !== status)
    : [...hidden, status]
  return BOARD_COLUMNS.filter(entry => next.includes(entry))
}
