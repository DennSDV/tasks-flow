/**
 * The one line that sums up the questions of a card by their state.
 *
 * The same line is read in two places — the collapsed head of the questions
 * block in the detail view and the hint of a card whose questions are all
 * closed — so it is built once here. The counts are passed in, never read from
 * a store: the caller always names the questions the line speaks about.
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
import { t, type TasksFlowKey } from '../locales.ts'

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
