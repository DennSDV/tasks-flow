import type { TaskStatus } from '../../core/tasks.ts'
import type { TasksFlowKey } from '../locales.ts'

/**
 * Column title of the bug board.
 *
 * The bug lane uses the board's seven shared columns but names them after the
 * bug workflow: a bug is reported, then triaged, then fixed, then verified,
 * and finally resolved or rejected.
 */
export const BUG_COLUMN_KEY: Record<TaskStatus, TasksFlowKey> = {
  backlog: 'bug.column.backlog',
  todo: 'bug.column.todo',
  running: 'bug.column.running',
  test: 'bug.column.test',
  review: 'bug.column.review',
  done: 'bug.column.done',
  failed: 'bug.column.failed',
}
