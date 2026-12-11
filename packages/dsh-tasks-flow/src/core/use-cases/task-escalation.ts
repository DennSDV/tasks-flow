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
import { canOwnChildren, carriesRunPrompt, taskTypeOf } from '../task-type.ts'
import { DEFAULT_SUBTASK_DEPTH, normalizeSubtaskDepth } from '../subtask.ts'
import { resolveHostTimeZone } from '../schedule.ts'
import { normalizeOpenQuestions, type CardOpenQuestion, type RunResultRecord, type TaskRecord } from '../tasks.ts'
import { applyCreateTask } from './task-create.ts'

/**
 * The kinds a question may be escalated into.
 *
 * A research card is the kind of a question that needs to be studied before
 * anything can be built: it stands at the root, like a defect and a feature.
 */
export type EscalationCardType = 'task' | 'bug' | 'feature' | 'research'

/** The action that escalates one open question of a card. */
export interface EscalateQuestionAction {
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
 * The description of the card a question becomes.
 *
 * The description repeats the question (so the card reads on its own) and
 * names where the question came from: the card it was raised on and the run
 * that raised it.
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
  return [
    question.text,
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
 * @param options - what the Host mints and configures around the new card.
 * @returns the cards after the escalation, or the refusal.
 */
export function applyEscalateQuestion(
  tasks: readonly TaskRecord[],
  action: EscalateQuestionAction,
  now: number,
  options: EscalationOptions,
): EscalationResult {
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
      title: escalationTitle(source, words),
      description,
      // The question itself stays in the description: the prompt says what the
      // kind of the card asks for and carries the operator's own words.
      prompt,
      type: action.type,
      // A kind that MUST state its expected result (a research card) states
      // one of its own wording, so the create path never refuses it.
      expectedResult: escalationExpectedResult(action.type),
      ...(parentId === undefined ? {} : { parentId }),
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
  const marked = created.tasks.map(task => {
    if (task.id === card.id) return linked
    if (task.id !== source.id) return task
    const questions = normalizeOpenQuestions((task.openQuestions ?? []).map(entry => entry.id === question.id
      ? { ...entry, status: 'escalated', escalatedCardId: card.id }
      : entry)) ?? []
    return { ...task, openQuestions: questions, updatedAt: now }
  })
  return { tasks: marked, applied: true, cardId: card.id, questionId: question.id }
}
