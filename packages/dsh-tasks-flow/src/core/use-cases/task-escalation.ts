/**
 * Escalation use case: turn one open question of a card into a card of its own.
 *
 * The escalation is a WRITE to the board, so it goes through the same path as
 * every other write: the Host ledger is the only writer, the create rules of
 * the board decide where the new card may live, and an archived card accepts
 * no change at all (the question included).
 *
 * The rules of the escalation:
 *
 * - the question lives on the card, so the card that raises it is the card the
 *   escalation starts from;
 * - the text of the question is copied into the DESCRIPTION of the new card and
 *   nowhere else: the description repeats the question and names where it came
 *   from (the card it was raised on and the run that raised it), while the
 *   title, the prompt and the expected result are built from the operator's
 *   own words and the kind of the card;
 * - the KIND of the new card is the human's choice (a task, a defect, a feature
 *   or a research card), and the kind decides where the card may live: a task
 *   hangs under the feature the source card hangs under, while a defect, a
 *   feature and a research card stand at the root, because the board's card
 *   kinds own nothing but tasks;
 * - the question ends as `escalated` and remembers the card it became;
 * - every kind states an expected result of its own wording, so a kind that
 *   MUST state one (a research card) is created through the ordinary create
 *   path without the question being copied into it.
 *
 * Pure ledger transition (no persistence or notify — the controller
 * orchestrates those), so it is unit-testable without any runtime face.
 */
import { type CardDefaults } from '../card-defaults.ts'
import { cardScopeOf } from '../card-number.ts'
import { canOwnChildren, carriesRunPrompt, taskTypeOf } from '../task-type.ts'
import { DEFAULT_SUBTASK_DEPTH, normalizeSubtaskDepth } from '../subtask.ts'
import { resolveHostTimeZone } from '../schedule.ts'
import { appendQuestionEntry, normalizeOpenQuestions, questionEntryRuns, questionFullText, type CardOpenQuestion, type QuestionEntry, type RunResultRecord, type TaskRecord } from '../tasks.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from '../text-limits.ts'
import type { ReviewLevel } from '../review-level.ts'
import type { TestMode } from '../test-gate.ts'
import { applyCreateTask } from './task-create.ts'

/**
 * The kinds a question may be escalated into.
 *
 * A research card is the kind of a question that needs to be studied before
 * anything can be built: it stands at the root, like a defect and a feature.
 */
export type EscalationCardType = 'task' | 'bug' | 'feature' | 'research'

/**
 * The gates the card a question becomes is born with.
 *
 * They are the permanent settings of a new card: a card created with a review
 * gate is reviewed, a card created without one is not. A gate that is not
 * stated is the default of the board, exactly as in the create dialog.
 */
export interface EscalationGates {
  /** Whether the new card is reviewed. */
  needReview?: boolean
  /** The level of the review the new card takes. */
  reviewLevel?: ReviewLevel
  /** The test gate of the new card. */
  testMode?: TestMode
  /** How many automatic fixes a red test of the new card may spend. */
  testAutoFix?: number
}

/** The action that escalates one open question of a card. */
export interface EscalateQuestionAction extends EscalationGates {
  kind: 'escalate-question'
  /** The card that holds the question. */
  taskId: string
  /** The question to escalate. */
  questionId: string
  /** The kind of the card the question becomes. */
  type: EscalationCardType
  /** The operator's own words; they shape the title and the prompt of the card. */
  words?: string
}

/** The outcome of one escalation. */
export interface EscalationResult {
  /** The cards after the escalation; the input unchanged when it was refused. */
  tasks: readonly TaskRecord[]
  /** Whether the escalation was carried out. */
  applied: boolean
  /** The refusal reason; the cards are unchanged when it is set. */
  error?: string
  /** The card the question became. */
  cardId?: string
  /** The question that was escalated. */
  questionId?: string
}

/** What the escalation needs from the Host around it. */
export interface EscalationOptions {
  /** The id the new card takes; the Host mints it. */
  id: string
  /** The deployment's subtask depth limit. */
  maxSubtaskDepth?: number
  /** The zone a schedule rule of the new card follows. */
  hostTimeZone?: string
  /** The deployment's new-card defaults. */
  cardDefaults?: CardDefaults
  /**
   * The text-length limits of the board, read live by the writer.
   *
   * The escalation is the one write that also REWRITES the question it takes
   * away, so it must bound the history it touches with the limits the board
   * actually has: an escalation that carried its own default would cut a card's
   * stored questions no matter what the operator configured.
   */
  limits?: TasksFlowTextLimits
}

/** Refusal: the card this board does not know. */
const REFUSED_NO_CARD = 'task not found'
/** Refusal: an archived card is immutable as a whole. */
const REFUSED_ARCHIVED = 'archived task is read-only'
/** Refusal: the card holds no such open question. */
const REFUSED_NO_QUESTION = 'this card holds no open question with that id'
/** Refusal: the kind cannot live where a question may be escalated. */
const REFUSED_NO_PLACE = 'a task must hang under a feature'

/** The longest title a card takes from the operator's own words. */
export const ESCALATION_TITLE_MAX_LENGTH = 120

/**
 * What the kind of the new card asks the model to do with the matter the open
 * question raises: a research card explains it, a defect fixes it, and a
 * feature or a task implements it.
 */
const ESCALATION_VERBS: Readonly<Record<EscalationCardType, string>> = {
  research: 'Explain',
  bug: 'Fix',
  feature: 'Implement',
  task: 'Implement',
}

/**
 * The feature the source card hangs under, when it hangs under one.
 *
 * Only a feature owns a list of tasks, so the parent of the source card is the
 * feature the escalated card joins — when the parent is a feature at all.
 * @param tasks - the cards of the board.
 * @param source - the card the question belongs to.
 * @returns the id of the feature, or undefined when the source stands alone.
 */
export function escalationFeatureId(tasks: readonly TaskRecord[], source: TaskRecord): string | undefined {
  if (source.parentId === undefined) return undefined
  const parent = tasks.find(task => task.id === source.parentId)
  if (parent === undefined) return undefined
  return canOwnChildren(taskTypeOf(parent)) ? parent.id : undefined
}

/**
 * The record that raised the question, when the card still holds it.
 *
 * The question names the record that raised it, and the record names the run
 * it belongs to. A record that was compressed away leaves the question without
 * its run, and the escalation then names the record itself.
 * @param source - the card the question belongs to.
 * @param question - the question to escalate.
 * @returns the record that raised the question, if the card still holds it.
 */
export function raisedRecordOf(source: TaskRecord, question: CardOpenQuestion): RunResultRecord | undefined {
  const id = question.raisedByResultId
  if (id === undefined) return undefined
  return (source.runResults ?? []).find(record => record.id === id)
}

/**
 * What the person said about the question, as the description repeats it.
 *
 * Only the OPERATOR's own entries are carried: a comment and a decision are
 * the position the new card must respect, while the model's explanation is not
 * a fact the person stated and is never presented as one. A long remark the
 * board stored in pieces is carried as the one thing it was, and the pieces of a
 * question text that the history carries are the question, not a remark, so they
 * never appear here. The entries keep the order they were written in.
 * @param question - the question to escalate.
 * @returns the operator's entries, oldest first.
 */
export function escalationCarriedEntries(question: CardOpenQuestion): QuestionEntry[] {
  return questionEntryRuns(question.entries)
    .filter(run => run.entry.author === 'operator' && (run.entry.kind === 'comment' || run.entry.kind === 'decision'))
    .map(run => ({ ...run.entry, text: run.text }))
}

/**
 * The description of the card a question becomes.
 *
 * The description repeats the question (so the card reads on its own), carries
 * what the person already said about it (so the decision they made is not
 * lost with the old card) and names where the question came from: the card it
 * was raised on and the run that raised it.
 *
 * The WHOLE question is repeated, including the part a length limit pushed into
 * its history: a card that starts from an escalated question must be able to
 * read the matter it is about, and a cut question is a different matter.
 * @param source - the card the question belongs to.
 * @param question - the question to escalate.
 * @param record - the record that raised the question, when it is still there.
 * @returns the description of the new card.
 */
export function escalationDescription(
  source: TaskRecord,
  question: CardOpenQuestion,
  record: RunResultRecord | undefined,
): string {
  const run = record?.executionId ?? record?.id ?? 'unknown'
  const carried = escalationCarriedEntries(question)
  return [
    questionFullText(question),
    ...(carried.length === 0
      ? []
      : [
        '',
        'What the operator said about it:',
        ...carried.map(entry => `- ${entry.kind === 'decision' ? 'Decision' : 'Comment'}: ${entry.text}`),
      ]),
    '',
    `Escalated from card ${source.id}: ${source.title}`,
    `Raised by run ${run}.`,
  ].join('\n')
}

/**
 * The title of the card a question becomes.
 *
 * The text of the question belongs to the description alone, so the title is
 * built from what the operator wrote: the first line of their own words, cut
 * with an ellipsis so a title stays a title. A question escalated without a
 * word of the operator falls back to the card it came from.
 * @param source - the card the question belongs to.
 * @param words - the operator's own words, when they wrote any.
 * @returns the title of the new card.
 */
export function escalationTitle(source: TaskRecord, words: string | undefined): string {
  const line = (words ?? '').split('\n').map(entry => entry.trim()).find(entry => entry !== '') ?? ''
  const title = line === '' ? `Escalated from ${source.title}` : line
  if (title.length <= ESCALATION_TITLE_MAX_LENGTH) return title
  return `${title.slice(0, ESCALATION_TITLE_MAX_LENGTH - 1).trimEnd()}…`
}

/**
 * The run prompt of the card a question becomes.
 *
 * The prompt never repeats the question: it says what the kind of the card
 * asks for (explain / fix / implement), points at the description that carries
 * the question, and adds the operator's own words when there are any.
 * @param type - the kind of the new card.
 * @param words - the operator's own words, when they wrote any.
 * @returns the prompt of the new card.
 */
export function escalationPrompt(type: EscalationCardType, words: string | undefined): string {
  const head = `${ESCALATION_VERBS[type]} the matter the open question of this card raises. The text of the question is in the description of this card: read the card before you start.`
  const own = (words ?? '').trim()
  return own === '' ? head : `${head}\n\nThe operator's own words:\n${own}`
}

/**
 * The expected result of the card a question becomes.
 *
 * The expectation is the wording of the KIND, never a copy of the question:
 * the question itself lives in the description, and a yardstick that repeated
 * it would say the same thing twice.
 * @param type - the kind of the new card.
 * @returns the expected result of the new card.
 */
export function escalationExpectedResult(type: EscalationCardType): string {
  if (type === 'research') {
    return 'The open question from the description of the card is explained and answered, with the evidence the answer rests on.'
  }
  if (type === 'bug') {
    return 'The defect the open question from the description of the card points at is fixed, and the project still passes its checks.'
  }
  return 'What the open question from the description of the card asks for is implemented and verified.'
}

/**
 * Escalate one open question of a card into a card of its own.
 *
 * The new card is created through the ordinary create path, so every rule of
 * card creation applies to it: the position decides the allowed kinds, the
 * number is minted from the project the card lands in, and the card inherits
 * what its place inherits. A refusal of that path leaves the board — and the
 * question — exactly as they were.
 *
 * @param tasks - the cards of the board.
 * @param action - the question to escalate and the kind it becomes.
 * @param now - the clock instant (ms epoch).
 * @param options - what the Host mints and configures around the new card,
 * including the text limits of the board: the escalation stores nothing wider
 * than the board allows and loses nothing the limit does not fit.
 * @returns the cards after the escalation, or the refusal.
 */
export function applyEscalateQuestion(
  tasks: readonly TaskRecord[],
  action: EscalateQuestionAction,
  now: number,
  options: EscalationOptions,
): EscalationResult {
  const limits = options.limits ?? DEFAULT_TEXT_LIMITS
  const source = tasks.find(task => task.id === action.taskId)
  if (source === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  // An archived card is immutable as a whole: its questions are visible, but
  // they are not changed any more — an escalated question included.
  if (source.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  const question = (source.openQuestions ?? []).find(entry => entry.id === action.questionId && entry.status === 'open')
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const featureId = escalationFeatureId(tasks, source)
  // The kind decides the place: a task hangs under the feature of the source
  // card, a defect, a feature and a research card stand at the root. A task
  // without a feature to hang under has no place on this board at all.
  const parentId = action.type === 'task' ? featureId : undefined
  if (action.type === 'task' && parentId === undefined) {
    return { tasks, applied: false, error: REFUSED_NO_PLACE }
  }
  const record = raisedRecordOf(source, question)
  const words = action.words
  const prompt = escalationPrompt(action.type, words)
  const title = escalationTitle(source, words)
  // The project of the source card travels with the escalation. The card a
  // question becomes is counted in the project the question was raised in and
  // is judged by THAT project's test passport: a card that names no project
  // would be counted among the cards without one and would fall back to
  // whatever project the deployment touched last, so its test would read a
  // passport of a project the work never touched. A task says the same
  // through its feature, which is where a task works anyway.
  const scope = cardScopeOf(tasks, source)
  // A feature is a container: the board's own rule drops the run prompt of
  // such a card (`carriesRunPrompt`), so the instruction the escalation built
  // and the operator's words would vanish with it. They are appended to the
  // description of that card instead, which is the one place a feature is
  // read from — the text of the question stays there alone and is still
  // copied nowhere else.
  const description = carriesRunPrompt(action.type)
    ? escalationDescription(source, question, record)
    : `${escalationDescription(source, question, record)}\n\n${prompt}`
  const created = applyCreateTask(
    tasks,
    {
      title,
      description,
      // The question itself stays in the description: the prompt says what the
      // kind of the card asks for and carries the operator's own words.
      prompt,
      type: action.type,
      // A kind that MUST state its expected result (a research card) states
      // one of its own wording, so the create path never refuses it.
      expectedResult: escalationExpectedResult(action.type),
      ...(parentId === undefined ? {} : { parentId }),
      ...(scope === '' ? {} : { workspaceId: scope }),
      // The gates of the new card are the settings of a card, so the create
      // path owns them (and the defaults of the board) exactly as it does for a
      // card the person creates by hand.
      ...(action.needReview === undefined ? {} : { needReview: action.needReview }),
      ...(action.reviewLevel === undefined ? {} : { reviewLevel: action.reviewLevel }),
      ...(action.testMode === undefined ? {} : { testMode: action.testMode }),
      ...(action.testAutoFix === undefined ? {} : { testAutoFix: action.testAutoFix }),
    },
    now,
    options.id,
    normalizeSubtaskDepth(options.maxSubtaskDepth ?? DEFAULT_SUBTASK_DEPTH),
    options.hostTimeZone ?? resolveHostTimeZone(),
    options.cardDefaults,
  )
  if (created.task === undefined) return { tasks, applied: false, error: created.error ?? 'invalid task' }
  const card = created.task
  // The new card names the card it came from, so the pair reads as one piece
  // of work from either side.
  const linked = { ...card, relatedTaskIds: [source.id] }
  // The question ends as escalated and points at the card it became. What the
  // operator wrote about the escalation itself goes into the history of the
  // question as the board's own record — the reason the question became a card
  // stays readable after the question is reopened and escalated again. An
  // escalation without the operator's words is recorded by the title of the
  // card it became, so the history never carries a sentence the Host invented
  // about the matter itself.
  const escalated = appendQuestionEntry(
    { ...question, status: 'escalated', escalatedCardId: card.id },
    { kind: 'escalation', author: 'board', text: words ?? title, cardId: card.id },
    now,
    limits.runResultQuestionMaxLength,
  )
  const marked = created.tasks.map(task => {
    if (task.id === card.id) return linked
    if (task.id !== source.id) return task
    const questions = normalizeOpenQuestions((task.openQuestions ?? []).map(entry => entry.id === question.id
      ? escalated
      : entry), limits.runResultQuestionMaxLength) ?? []
    return { ...task, openQuestions: questions, updatedAt: now }
  })
  return { tasks: marked, applied: true, cardId: card.id, questionId: question.id }
}
