/**
 * The bug workflow: the stages a bug card passes through.
 *
 * A bug is a standalone card with a workflow of its own. The board's columns
 * stay the seven shared ones (the runner settles a run into them), but a bug
 * reads them through its own stages: a bug is reported, then triaged, then
 * fixed, then verified, and finally either resolved or rejected.
 *
 * This module is the single source of that reading, so the card, the board
 * lane and the tests cannot disagree about what stage a bug is in.
 */
import type { TaskStatus } from './tasks.ts'

/** The stages of the bug workflow. */
export type BugStage = 'reported' | 'triaged' | 'fixing' | 'verifying' | 'resolved' | 'rejected'

/** Every bug stage, in workflow order. */
export const ALL_BUG_STAGES: readonly BugStage[] = ['reported', 'triaged', 'fixing', 'verifying', 'resolved', 'rejected']

/**
 * The bug stage a column stands for.
 *
 * The two gate columns (test and review) are one stage: a bug is verified
 * before it is resolved, and which of the two columns holds it is a detail of
 * the board's own gates.
 */
const STAGE_BY_STATUS: Record<TaskStatus, BugStage> = {
  backlog: 'reported',
  todo: 'triaged',
  running: 'fixing',
  test: 'verifying',
  review: 'verifying',
  done: 'resolved',
  failed: 'rejected',
}

/**
 * The stage a bug card is in, read from the column it sits in.
 * @param status - the column of the bug card.
 * @returns the stage of the bug workflow that column stands for.
 */
export function bugStageOf(status: TaskStatus): BugStage {
  return STAGE_BY_STATUS[status]
}
