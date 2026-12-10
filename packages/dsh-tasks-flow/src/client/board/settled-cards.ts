/**
 * The settled column: when a card settled and how the settled cards are
 * ordered.
 *
 * The settled column (Done) is not the operator's list: it is the history of
 * what finished. Its order is therefore the order of the settlements, newest
 * first, and the instant a card settled is a fact of its own record — the
 * settlement of its latest finished run, or the moment it last changed when it
 * never ran.
 *
 * The rules are pure functions of the card records, so they are unit-testable
 * without mounting React and they hold the same meaning for every surface
 * that shows settled work (the board's column and the task list of a card).
 *
 * @module @local/dsh-tasks-flow/client/board/settled-cards
 */
import type { TaskRecord } from '../../core/tasks.ts'

/**
 * The settlement of the card's latest finished run, or undefined when the card
 * never finished one.
 *
 * Reading the newest settlement rather than the newest execution keeps an
 * open run from hiding the run that finished before it.
 * @param task - the card.
 * @returns the settlement instant (ms epoch), or undefined when the card never
 * finished a run.
 */
export function latestSettledRunAt(task: TaskRecord): number | undefined {
  let latest: number | undefined
  for (const execution of task.executions) {
    if (execution.endedAt === undefined) continue
    if (latest === undefined || execution.endedAt > latest) latest = execution.endedAt
  }
  return latest
}

/**
 * The instant a card settled: the settlement of its latest finished run, or
 * the moment the card last changed when it never ran.
 *
 * A card moved to the settled column by hand has no run to settle, so its own
 * last change is the moment it was finished.
 * @param task - the card.
 * @returns the settlement instant (ms epoch).
 */
export function settledAt(task: TaskRecord): number {
  return latestSettledRunAt(task) ?? task.updatedAt
}
