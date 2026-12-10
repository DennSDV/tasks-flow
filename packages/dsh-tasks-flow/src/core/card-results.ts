/**
 * The card's results as a reader sees them.
 *
 * Two facts of a card are computed, never stored: the questions that still wait
 * for a decision, and the outcome of its last run. Both are read from the
 * record the card already carries — the questions live on the card itself
 * (`TaskRecord.openQuestions`), the outcomes live in the run history
 * (`TaskRecord.runResults`) — so a counter on the board can never drift away
 * from the state it names.
 *
 * The module is pure and framework-free: the board tile, the detail view and
 * the tests all read the same numbers from the same place.
 *
 * @module @local/dsh-tasks-flow/core/card-results
 */
import { runResultOutcome, type CardOpenQuestion, type RunResultRecord, type TaskRecord } from './tasks.ts'

/** The card fields the derivations read. */
type QuestionCarrier = Pick<TaskRecord, 'openQuestions'>
type ResultCarrier = Pick<TaskRecord, 'runResults'>

/**
 * The questions of a card that still wait for a decision.
 *
 * A question that was closed or escalated is not open any more: the card keeps
 * it in its history, but the reader is only asked about what still needs a
 * person.
 * @param task - the card to read.
 * @returns the open questions, oldest first.
 */
export function openQuestionsOf(task: QuestionCarrier): CardOpenQuestion[] {
  return (task.openQuestions ?? []).filter(question => question.status === 'open')
}

/**
 * How many questions of a card still wait for a decision.
 *
 * The count is computed on the spot from the card's own questions: nothing is
 * stored, so the number cannot disagree with the list it counts.
 * @param task - the card to count.
 * @returns the number of open questions.
 */
export function openQuestionCount(task: QuestionCarrier): number {
  return openQuestionsOf(task).length
}

/**
 * The questions of a card that already became a card of their own.
 *
 * An escalated question is not open any more: it waits for nobody, and the
 * card it became is the thing that is worked on now. The question is still
 * read: the reader of the card has to see WHAT the card decided to escalate
 * and WHICH card took the work over.
 * @param task - the card to read.
 * @returns the escalated questions, oldest first.
 */
export function escalatedQuestionsOf(task: QuestionCarrier): CardOpenQuestion[] {
  return (task.openQuestions ?? []).filter(question => question.status === 'escalated')
}

/**
 * The outcome of the card's last run.
 *
 * The last run is the newest record of the history. A record that says nothing
 * (neither an outcome nor a report) does not count as a run the reader can
 * read, so the search walks back to the newest record that says something.
 * @param task - the card to read.
 * @returns the newest record that carries a readable outcome, if any.
 */
export function latestRunResult(task: ResultCarrier): RunResultRecord | undefined {
  const records = [...(task.runResults ?? [])]
  records.sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))
  return records.find(record => (runResultOutcome(record) ?? '') !== '')
}

/**
 * The escalation of one question: the card it would become and the card it
 * comes from.
 *
 * The escalation is PREPARED here and carried out by the escalation step: this
 * module names the source card, the question and the feature the new card
 * belongs under, so the action that finally creates the card already knows
 * where it comes from.
 */
export interface QuestionEscalation {
  /** The card the question belongs to; the new card keeps the link to it. */
  sourceTaskId: string
  /** The question to escalate. */
  questionId: string
  /** The text of the question; it becomes the title of the new card. */
  text: string
  /** The feature the source card belongs under, when it has one. */
  featureId?: string
  /** The record that raised the question. */
  raisedByResultId?: string
  /** The run that raised the question, when the record still names it. */
  executionId?: string
}

/**
 * Prepare the escalation of one question.
 * @param task - the card the question belongs to.
 * @param question - the question to escalate.
 * @returns the prepared escalation, naming the source card.
 */
export function escalationOf(
  task: Pick<TaskRecord, 'id' | 'parentId' | 'runResults'>,
  question: CardOpenQuestion,
): QuestionEscalation {
  const record = question.raisedByResultId === undefined
    ? undefined
    : (task.runResults ?? []).find(entry => entry.id === question.raisedByResultId)
  return {
    sourceTaskId: task.id,
    questionId: question.id,
    text: question.text,
    ...(task.parentId === undefined ? {} : { featureId: task.parentId }),
    ...(question.raisedByResultId === undefined ? {} : { raisedByResultId: question.raisedByResultId }),
    ...(record?.executionId === undefined ? {} : { executionId: record.executionId }),
  }
}
