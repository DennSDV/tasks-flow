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
import { questionEntryRuns, runResultOutcome, type CardOpenQuestion, type ExecutionRecord, type QuestionEntry, type RunResultRecord, type TaskRecord } from './tasks.ts'

/** The card fields the derivations read. */
type QuestionCarrier = Pick<TaskRecord, 'openQuestions'>
type ResultCarrier = Pick<TaskRecord, 'runResults'> & Partial<Pick<TaskRecord, 'executions'>>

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
 * The questions of a card that no longer wait for a decision.
 *
 * Closing a question and escalating one both end its wait, so both live on the
 * same side of the split: the open ones are what a person still has to answer,
 * and these are what the card already answered. The card keeps them in one
 * list, so the reader sees what was asked after the waiting ends.
 * @param task - the card to read.
 * @returns the closed and the escalated questions, oldest first.
 */
export function settledQuestionsOf(task: QuestionCarrier): CardOpenQuestion[] {
  return (task.openQuestions ?? []).filter(question => question.status !== 'open')
}

/**
 * How many questions of a card stand in each state.
 *
 * The four numbers are read off one list, so they always sum up: nothing is
 * stored, and the line the reader sees cannot disagree with the questions the
 * card carries.
 */
export interface QuestionBreakdown {
  /** Every question the card keeps, whatever its state. */
  total: number
  /** The questions that still wait for a decision. */
  open: number
  /** The questions a person or a later run closed. */
  resolved: number
  /** The questions that became a card of their own. */
  escalated: number
}

/**
 * Split the questions of a card by the state they stand in.
 * @param task - the card to read.
 * @returns the total and the count of every state.
 */
export function questionBreakdown(task: QuestionCarrier): QuestionBreakdown {
  const questions = task.openQuestions ?? []
  const of = (status: CardOpenQuestion['status']): number =>
    questions.filter(question => question.status === status).length
  return {
    total: questions.length,
    open: of('open'),
    resolved: of('resolved'),
    escalated: of('escalated'),
  }
}

/**
 * Whether the person at the board said something about a question.
 *
 * The mark is the question's own history, not the fact that it ended: a
 * question closed as uninteresting, an escalation the board carried out and the
 * mandatory instruction of a session escalation are all service records the
 * model and the board write, and none of them says that a human took a
 * position. Only an entry the OPERATOR wrote as a comment or saved as an
 * architectural decision does — that is what the tile's mark and the briefs
 * trust, and why the author of an entry is repaired rather than guessed.
 * @param question - the question to read.
 * @returns true when the operator left a comment or a decision on it.
 */
export function hasOperatorMark(question: Pick<CardOpenQuestion, 'entries'>): boolean {
  return question.entries.some((entry: QuestionEntry) =>
    entry.author === 'operator' && (entry.kind === 'comment' || entry.kind === 'decision'))
}

/**
 * Whether the person at the board saved a position on a question.
 *
 * The decision is the strongest mark a question can carry: it says that the
 * person took a position and that this position is carried into the card the
 * question is escalated into. A plain comment says that the person said
 * something, which is a weaker fact, and the model's own words are no mark at
 * all.
 * @param question - the question to read.
 * @returns true when the operator saved an architectural decision on it.
 */
export function hasOperatorDecision(question: Pick<CardOpenQuestion, 'entries'>): boolean {
  return question.entries.some((entry: QuestionEntry) =>
    entry.author === 'operator' && entry.kind === 'decision')
}

/**
 * The explanation a run wrote on one question, if it wrote one.
 *
 * An explanation is the model's own voice, and it is the newest one that
 * counts: a question may be explained twice, and the reader comes for the last
 * answer. A long answer is stored in pieces (`appendQuestionEntry`), so this
 * returns the answer WHOLE — the head entry carrying the text of its run — and
 * a window that shows the explanation shows everything the run said, whether the
 * board wrote it in one entry or in four.
 * @param question - the question to read.
 * @returns the newest explanation entry with its whole text, or undefined.
 */
export function latestExplanationOf(question: Pick<CardOpenQuestion, 'entries'>): QuestionEntry | undefined {
  const runs = questionEntryRuns(question.entries).filter(run => run.entry.kind === 'explanation')
  const newest = runs[runs.length - 1]
  return newest === undefined ? undefined : { ...newest.entry, text: newest.text }
}

/**
 * Whether a run answers an open question with a run of its own.
 *
 * A run that merely ABSORBED the answer is not one of these: it was already the
 * card's own run, it stopped to ask, and it went on with the answer, so it is
 * read as the card's run like any other.
 * @param execution - the run to read.
 * @returns whether the run only carried an answer to a question.
 */
export function isStandaloneAnswer(execution: ExecutionRecord): boolean {
  return execution.continuation !== undefined && execution.continuation.absorbed !== true
}

/**
 * The run of the card whose outcome the card reports.
 *
 * A card's own work is its newest run, whichever way that run ended. An answer
 * to an open question is not that: it neither becomes the card's result nor
 * paints the tile red when the explanation could not be delivered, so the run
 * the card reports is the newest one that was not an answer.
 * @param executions - the run history of the card, oldest first.
 * @returns the newest run that is not a standalone answer, if any.
 */
export function cardRunOf(executions: readonly ExecutionRecord[]): ExecutionRecord | undefined {
  for (let index = executions.length - 1; index >= 0; index -= 1) {
    const candidate = executions[index]
    if (candidate !== undefined && !isStandaloneAnswer(candidate)) return candidate
  }
  return undefined
}

/**
 * The outcome of the card's last run.
 *
 * The last run is the newest record of the history. A record that says nothing
 * (neither an outcome nor a report) does not count as a run the reader can
 * read, so the search walks back to the newest record that says something.
 *
 * A record written by a continuation of an open question is skipped: answering
 * a question is not the work of the card, so it can never become the outcome
 * the card claims as its own. The card's result stays the work that produced it
 * — and the answer is read where it belongs, on the question itself.
 *
 * The one exception is the run that merely ABSORBED the answer: that run was
 * the card's own work, so what it reported is still the card's newest result.
 * @param task - the card to read.
 * @returns the newest record that carries a readable outcome, if any.
 */
export function latestRunResult(task: ResultCarrier): RunResultRecord | undefined {
  const answers = new Set((task.executions ?? [])
    .filter(isStandaloneAnswer)
    .map(execution => execution.id))
  const records = [...(task.runResults ?? [])].filter(record =>
    record.executionId === undefined || !answers.has(record.executionId))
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
