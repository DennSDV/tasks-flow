/**
 * The bug band of a board column.
 *
 * A column holds cards of several kinds, and the bug cards used to be mixed
 * into the column's regular flow: a reader scanning a column saw a defect, a
 * feature and another defect in one list and could not tell which cards the
 * defects were. The board therefore draws every column in two bands — the
 * regular flow and the bug block under a horizontal divider — so the defect
 * cards of a column read as one group and never share a list with the cards of
 * the other kinds.
 *
 * The split lives here, in one pure module, so the board renders the two bands
 * this module returns and nothing else decides which card belongs to which
 * band. The kind of a card is read from the shared rule (`taskTypeOf`), never
 * from the badge the card happens to paint.
 */
import { taskTypeOf } from '../../core/task-type.ts'
import type { TaskRecord } from '../../core/tasks.ts'

/** The two bands a column is drawn in. */
export interface ColumnBands {
  /** The cards of every kind but the bug kind: the column's regular flow. */
  regular: TaskRecord[]
  /** The cards of the bug kind: the block under the divider. */
  bugs: TaskRecord[]
}

/**
 * Whether a card is of the bug kind.
 * @param task - the card to read.
 * @returns whether the card is a bug.
 */
export function isBugCard(task: TaskRecord): boolean {
  return taskTypeOf(task) === 'bug'
}

/**
 * Split a column's cards into its regular flow and its bug band.
 *
 * Both bands keep the order of the incoming cards, and a card lands in
 * exactly one of them: the bug cards are never mixed with the cards of the
 * other kinds.
 * @param tasks - the cards of one column, in board order.
 * @returns the two bands of that column.
 */
export function splitColumnBands(tasks: readonly TaskRecord[]): ColumnBands {
  const regular: TaskRecord[] = []
  const bugs: TaskRecord[] = []
  for (const task of tasks) {
    if (isBugCard(task)) bugs.push(task)
    else regular.push(task)
  }
  return { regular, bugs }
}
