/**
 * The one line that sums up the questions of a card by their state, and the
 * mark the tile wears for the settled ones.
 *
 * The same line is read in two places — the collapsed head of the questions
 * block in the detail view and the hint of a card whose questions are all
 * closed — so it is built once here. The counts are passed in, never read from
 * a store: the caller always names the questions the line speaks about.
 *
 * The mark reads the card itself, and it reads a narrower fact than the line
 * does: the line counts every question the card already answered, while the
 * mark counts only the settled questions a person took a position on. A question
 * closed as trivia, an escalation the board carried out and the mandatory
 * instruction of a session escalation are records of the work, not the voice of
 * a human, so they leave no mark. The one predicate of that reading lives in the
 * core (`hasOperatorMark`), so the tile and the briefs never disagree about it.
 *
 * The locales own the words; a state with no questions contributes nothing, so
 * a card with five closed questions and no escalation never reads "0 escalated".
 *
 * The total carries the count of things asked, and Russian needs three forms of
 * that noun ("1 штука", "3 штуки", "5 штук"). The translator only swaps
 * placeholders, so the form is chosen here and named by its own key: the closed
 * and escalated parts need no such split, because their words are participles
 * and read the same at every count.
 *
 * @module @local/dsh-tasks-flow/client/board/question-summary
 */
import { hasOperatorMark, settledQuestionsOf } from '../../core/card-results.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t, type TasksFlowKey } from '../locales.ts'

/** The card fields the tile mark reads. */
type QuestionCarrier = Pick<TaskRecord, 'openQuestions'>

/**
 * How many settled questions of a card a person took a position on.
 *
 * The tile wears this count instead of the open counter once nothing waits
 * anymore, so a card that settled its questions on its own — closed them as
 * trivia, or handed them to a session with an instruction — reads exactly like
 * one that never asked anything. Only an explicit comment or an architectural
 * decision of the operator marks a question, which is the whole point of the
 * mark: it says that a human spoke here, not that the card finished a checklist.
 * @param task - the card to read.
 * @returns the number of settled questions carrying the mark of the operator.
 */
export function settledMarkCount(task: QuestionCarrier): number {
  return settledQuestionsOf(task).filter(question => hasOperatorMark(question)).length
}

/** The counts one summary line names. */
export interface QuestionSummaryCounts {
  /** Every question the line speaks about. */
  total: number
  /** How many of them were closed. */
  resolved: number
  /** How many of them became a card of their own. */
  escalated: number
}

/**
 * Which of the three forms of a counted noun a number takes.
 *
 * Only the Russian dictionary tells them apart; the other locales give the same
 * line for all three, so the choice never shows there.
 * @param count - the number the line names.
 * @returns the key of the form the number takes.
 */
export function totalCountKey(count: number): TasksFlowKey {
  const lastTwo = count % 100
  if (lastTwo >= 11 && lastTwo <= 14) return 'detail.runResults.questions.summary.total.many'
  switch (count % 10) {
    case 1: return 'detail.runResults.questions.summary.total.one'
    case 2:
    case 3:
    case 4: return 'detail.runResults.questions.summary.total.few'
    default: return 'detail.runResults.questions.summary.total.many'
  }
}

/**
 * Build the summary line of the given counts.
 * @param counts - the total and the per-state counts to name.
 * @returns the line, e.g. "5 in total, 3 closed, 2 escalated".
 */
export function questionSummaryLine(counts: QuestionSummaryCounts): string {
  return [
    t(totalCountKey(counts.total), { count: String(counts.total) }),
    counts.resolved > 0
      ? t('detail.runResults.questions.summary.resolved', { count: String(counts.resolved) })
      : '',
    counts.escalated > 0
      ? t('detail.runResults.questions.summary.escalated', { count: String(counts.escalated) })
      : '',
  ].filter(part => part !== '').join(', ')
}
