/**
 * The rules of one card's run-result history and of the questions it carries.
 *
 * A card keeps what its runs produced (see `RunResultRecord` in
 * `src/core/tasks.ts`) and the questions those runs left for a human. This
 * module is the ONE place that decides what a report action does to them: what
 * a record must carry, how its text is bounded, which facts of the run may
 * never be rewritten, which questions a run raises or closes, and when the card
 * refuses the write altogether. The Host ledger, the wire gate and the agent
 * tool all go through these rules, so no surface can decide them twice.
 *
 * Three facts shape every rule here:
 *
 * - A result is written while the run is still OPEN, so the history is NOT
 *   frozen card content: the write is legal under an open execution, which is
 *   exactly when the model has something to say. The one card that refuses
 *   every write is an ARCHIVED card, which is immutable as a whole.
 * - The facts of the run (when the record was written, the prompt it was
 *   given, the execution and the session it belongs to) are what the history
 *   is evidence OF. An edit rewrites the TEXT of a record; it never rewrites
 *   those facts, and a request that tries to is refused by name.
 * - The questions live on the CARD, not on the record: a question accumulates
 *   across the runs of one card and must not die with a record that is deleted
 *   or cleared. A record only carries the trace of the questions it raised.
 *
 * The module is pure: it rewrites the list of cards it is given and answers
 * with a refusal when it refuses, so the ledger stays the only writer.
 */
import { DEFAULT_RUN_RESULT_FILE_ACTION, RUN_RESULT_RAISED_QUESTIONS_LIMIT, appendOpenQuestions, appendQuestionEntry, carryQuestionText, explanationRunById, isSameQuestionText, questionEntryRuns, questionFullText, normalizeOpenQuestions, normalizeRaisedQuestions, normalizeRunResults, truncateRunResultPrompt, type CardOpenQuestion, type NewOpenQuestion, type QuestionEntry, type QuestionKind, type RaisedQuestion, type RunResultFile, type RunResultFileInput, type RunResultRecord, type TaskRecord } from '../tasks.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from '../text-limits.ts'

/** The text one recorded result carries; the only part an edit may rewrite. */
export interface RunResultTextPatch {
  /** The short outcome of the run: what became true after it. */
  result?: string
  /** The full report text of the run. */
  summary?: string
  /** The main steps the run took. */
  steps?: string[]
  /** The files the run changed. */
  files?: string[]
  /**
   * The files of the run, as the board reads them.
   *
   * The list is written by the Host, which knows the facts of every file it
   * names (whether the file is there, how big it is, what its format is), so
   * it arrives with the report rather than being derived by the reader.
   */
  resultFiles?: RunResultFileInput[]
  /** The commits the run produced. */
  commits?: string[]
}

/** What a record action writes. */
export interface RunResultRecordInput {
  /** The id the new record takes; the caller mints it, so it can be reported back. */
  resultId: string
  /** The short outcome of the run: what became true after it. */
  result?: string
  /** The full report text of the run. */
  summary?: string
  /** The main steps the run took. */
  steps?: string[]
  /** The files the run changed. */
  files?: string[]
  /**
   * The files of the run, as the board reads them.
   *
   * The Host writes this list next to the plain paths: it knows what the run
   * did to every file (created or modified), what the file itself is like
   * (its size, its format, whether it is still there) and what the model said
   * about it. The paths of {@link RunResultRecordInput.files} stay the plain
   * list they always were.
   */
  resultFiles?: RunResultFileInput[]
  /** The commits the run produced. */
  commits?: string[]
  /**
   * The questions this run leaves for a human to decide.
   *
   * They are appended to the card's own list of open questions (repeats are
   * dropped by text), and the record keeps the trace of what it raised.
   */
  openQuestions?: (string | RaisedQuestion)[]
  /** The ids of the card's open questions this run closes. */
  resolvedQuestions?: string[]
  /** A snapshot of the prompt the run was given. */
  prompt?: string
  /** The execution this result belongs to. */
  executionId?: string
  /** The session this result belongs to. */
  sessionId?: string
}

/** The report action the protocol carries. */
export type ReportResultAction =
  | { kind: 'report-result'; taskId: string; operation: 'record'; record: RunResultRecordInput }
  | { kind: 'report-result'; taskId: string; operation: 'update'; resultId: string; patch: RunResultTextPatch }
  | { kind: 'report-result'; taskId: string; operation: 'delete'; resultId: string }
  | { kind: 'report-result'; taskId: string; operation: 'clear' }
  | { kind: 'report-result'; taskId: string; operation: 'resolve-question'; questionId: string }
  | { kind: 'report-result'; taskId: string; operation: 'attach-prompt'; resultId: string; prompt: string }
  /**
   * Add the person's own words to the history of one open question.
   *
   * This is the OPERATOR's action alone: the Host actions carry it and the
   * agent tool does not, so a model cannot speak in the person's voice. The
   * `decision` flag is the person's own mark — a comment saved as an
   * architectural decision — and it is what the tile of the card reads as a
   * human position (see `hasOperatorMark` in `core/card-results.ts`).
   *
   * `linksExplanation` names the head entry of an explanation the question
   * carries: the comment is then the one line that links to it rather than a
   * copy of its text. An id that names no explanation on this question is
   * refused, so a link never points at nothing.
   */
  | { kind: 'report-result'; taskId: string; operation: 'comment-question'; questionId: string; text: string; decision?: boolean; linksExplanation?: string }
  /**
   * Answer one open question with what the run already knows.
   *
   * This is the MODEL's action: the answer lands in the history of the question
   * as an explanation, the question itself is not moved — only a person closes
   * a question — and the answer can never be marked as a decision.
   */
  | { kind: 'report-result'; taskId: string; operation: 'answer-question'; questionId: string; text: string }
  /**
   * Return one closed question to the open list, keeping its history.
   *
   * This is the OPERATOR's action alone: a question that was closed too early
   * waits for a decision again, with every entry it collected.
   */
  | { kind: 'report-result'; taskId: string; operation: 'reopen-question'; questionId: string }
  /**
   * Remove the latest explanation the model wrote on one open question.
   *
   * This is the OPERATOR's action alone: the person reads the explanation and
   * decides it says nothing worth keeping, so the entry goes away and the
   * question offers the Explain run again. The question itself is not moved.
   */
  | { kind: 'report-result'; taskId: string; operation: 'delete-explanation'; questionId: string }
  /**
   * Let the latest explanation of a question replace the text of the question.
   *
   * This is the OPERATOR's action alone: the explanation settled what the
   * question was really about, so it becomes the question's own text and the
   * explanation entry goes away — the question stays in the state it was in.
   */
  | { kind: 'report-result'; taskId: string; operation: 'question-from-explanation'; questionId: string }

/** The outcome of one report action. */
export interface ReportResultOutcome {
  /** The cards after the action; the input unchanged when the action was refused. */
  tasks: readonly TaskRecord[]
  /** Whether the action was accepted. */
  applied: boolean
  /** The refusal reason; the cards are unchanged when it is set. */
  error?: string
  /** The record the action produced or addressed. */
  resultId?: string
  /** The question the action produced or addressed. */
  questionId?: string
}

/** Refusal: the card this board does not know. */
const REFUSED_NO_CARD = 'task not found'
/** Refusal: an archived card is immutable as a whole. */
const REFUSED_ARCHIVED = 'archived task is read-only'
/** Refusal: a record without an outcome and without a summary says nothing. */
const REFUSED_NO_SUMMARY = 'a run result needs an outcome or a summary'
/** Refusal: no record with that id on this card. */
const REFUSED_NO_RESULT = 'this card holds no run result with that id'
/** Refusal: the id already names a record of this card. */
const REFUSED_DUPLICATE = 'this card already holds a run result with that id'
/** Refusal: an edit tried to rewrite a fact of the run. */
const REFUSED_FACT = 'the facts of a run are never rewritten by hand'
/** Refusal: the card holds no open question with that id. */
const REFUSED_NO_QUESTION = 'this card holds no open question with that id'
/** Refusal: the text an entry carries says nothing. */
const REFUSED_NO_TEXT = 'a question entry needs text'
/**
 * Refusal: only the person at the board marks a decision.
 *
 * The decision flag is what the tile of the card reads as a human position, so
 * it is never set by the model's own answer: the model explains, the person
 * decides.
 */
const REFUSED_DECISION = 'only the operator marks an architectural decision'
/** Refusal: the author of an entry is decided by the action that writes it. */
const REFUSED_AUTHOR = 'the author of a question entry is the action that writes it'
/** Refusal: the question carries no explanation to take away. */
const REFUSED_NO_EXPLANATION = 'this question carries no explanation'
/** The comment names an explanation this question does not hold; the link is refused. */
const REFUSED_NO_LINKED_EXPLANATION = 'this question carries no explanation entry with that id'

/**
 * The keys that hold a fact of the run. A record may CARRY the prompt, the
 * execution and the session (the model asserts them about its own run), but
 * the board's own stamps are never written by hand, and an edit never touches
 * any of them.
 */
const RECORD_FACT_KEYS = ['createdAt', 'editedAt'] as const
const PATCH_FACT_KEYS = ['prompt', 'createdAt', 'editedAt', 'executionId', 'sessionId'] as const

/**
 * The first fact key a payload carries, if any.
 * @param value - the payload to inspect.
 * @param keys - the fact keys that are refused in it.
 * @returns the offending key, or undefined.
 */
function factKeyOf(value: object, keys: readonly string[]): string | undefined {
  const row = value as Record<string, unknown>
  return keys.find(key => Object.hasOwn(row, key))
}

/**
 * The text of a list field, as a list of strings. A value that is not a list
 * of strings carries nothing; the bounds themselves belong to the repair pass
 * in `normalizeRunResults`, which every record goes through.
 */
function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/** A trimmed string, or an empty string for anything else. */
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The files of a report, as the record carries them.
 *
 * The list arrives from the Host with the facts of every file already on it,
 * and this read only turns the shape of the action into the shape of the
 * record: an operation the run did not state is the ordinary one (the file was
 * modified), and a path that is not a path at all is left empty so the repair
 * pass drops that entry and keeps the record.
 * @param value - the files the action carries.
 * @returns the files as the record holds them.
 */
function resultFilesOf(value: RunResultFileInput[] | undefined): RunResultFile[] {
  if (!Array.isArray(value)) return []
  return value.map(entry => ({
    path: typeof entry?.path === 'string' ? entry.path : '',
    action: entry?.action ?? DEFAULT_RUN_RESULT_FILE_ACTION,
    ...(entry?.comment === undefined ? {} : { comment: entry.comment }),
    ...(entry?.sizeBytes === undefined ? {} : { sizeBytes: entry.sizeBytes }),
    ...(entry?.format === undefined ? {} : { format: entry.format }),
    ...(entry?.missing === undefined ? {} : { missing: entry.missing }),
  }))
}

/**
 * The card that carries the history, with the given fields replaced.
 * @param task - the card to rewrite.
 * @param fields - the fields to replace.
 * @returns the rewritten card.
 */
function withFields(task: TaskRecord, fields: Partial<TaskRecord>): TaskRecord {
  return { ...task, ...fields }
}

/**
 * The questions of a card, with the given ones appended.
 *
 * A question the card already carries is not added twice: the question is one
 * thing that several runs may mention, and a run that reports the card again
 * reshapes the words of what it already asked instead of copying them. The match
 * therefore reads the WORDS of the two texts rather than their characters (see
 * `isSameQuestionText`), and it reads a stored question whole - the head and what
 * its own history carries. A repeat costs the card no number, and it moves no
 * state: what a person closed stays closed, because re-asking is not reopening,
 * and the trace of the run that re-asked stays in its own record. The appended question
 * gets a stable id derived from the record that raised it, so the id does not
 * change between two loads of the same document. The question carries no
 * number: the card mints it (see `appendOpenQuestions`), because a number is
 * the card's to hand out once.
 *
 * A text longer than the board's limit is not cut away: the question keeps its
 * head and the rest goes into the question's own history as the board's entries
 * (`carryQuestionText`), so a reader of the card finds the whole question and
 * the escalated card is given the whole of it.
 * @param existing - the questions the card already carries.
 * @param raised - the texts the run raised.
 * @param resultId - the id of the record that raised them.
 * @param now - the clock instant (ms epoch) the questions are stamped with.
 * @param limit - the configured length limit of one question.
 * @returns the questions the run adds, in the order it raised them.
 */
function appendQuestions(
  existing: readonly CardOpenQuestion[],
  raised: readonly { text: string; kind: QuestionKind }[],
  resultId: string,
  now: number,
  limit: number,
): NewOpenQuestion[] {
  const questions: NewOpenQuestion[] = []
  // Every text the card already asks, whole, plus every text this run adds: a
  // later question of the same run is measured against the earlier one too, so
  // one report cannot raise the same matter twice inside itself.
  const asked = existing.map(question => questionFullText(question))
  for (const raw of raised) {
    const body = raw.text.trim()
    if (body === '' || asked.some(item => isSameQuestionText(item, body))) continue
    asked.push(body)
    const carried = carryQuestionText(body, limit)
    const entries: QuestionEntry[] = carried.carried.map((text, index) => ({
      // The ids follow the scheme of `appendQuestionEntry`: the instant of the
      // write and the position in the history, so two loads derive the same ids.
      id: `question-entry-${String(now)}-${String(index + 1)}`,
      at: now,
      kind: 'comment' as const,
      author: 'board' as const,
      text,
      // The piece carries the rest of the question's own text; it is not
      // something a person said about it.
      carries: 'question' as const,
    }))
    questions.push({
      id: `open-question-${resultId}-${String(questions.length + 1)}`,
      text: carried.text,
      raisedAt: now,
      raisedByResultId: resultId,
      status: 'open',
      // The kind is the run's own advisory mark: a run that states none asks
      // for a decision, because the board must never hide a question a person
      // may have to answer.
      kind: raw.kind,
      entries,
    })
  }
  return questions
}

/**
 * The questions of a card, with the given ones closed.
 *
 * A question that is not on the card is left alone: closing is by id, and an
 * unknown id costs nothing. A closed question keeps its text and remembers
 * when it was closed.
 * @param existing - the questions the card carries.
 * @param resolved - the ids to close.
 * @param now - the clock instant (ms epoch) the closure is stamped with.
 * @returns the questions of the card after the closure.
 */
function closeQuestions(
  existing: readonly CardOpenQuestion[],
  resolved: readonly string[],
  now: number,
): CardOpenQuestion[] {
  if (resolved.length === 0) return [...existing]
  const ids = new Set(resolved.map(id => id.trim()).filter(id => id !== ''))
  return existing.map(question => (ids.has(question.id) && question.status !== 'resolved'
    ? { ...question, status: 'resolved' as const, resolvedAt: now }
    : question))
}

/**
 * Apply one report action to the ledger.
 *
 * The card must exist and must not be archived; every other rule belongs to
 * the operation itself. The history is a list the card carries: a record is
 * appended at the END (the order is the order the runs happened in), an edit
 * replaces one entry in place, a delete removes one entry, and a clear leaves
 * the card without the field at all - exactly like a card that never had one.
 *
 * The questions are a list of their own: a record raises them, and closing one
 * is an operation of its own. Neither the delete nor the clear touches them:
 * they are different entities.
 *
 * @param tasks - the current cards.
 * @param action - the report action to apply.
 * @param now - the clock instant (ms epoch) the record is stamped with.
 * @param limits - the board's configured text-length limits.
 * @returns the rewritten cards, or the refusal.
 */
export function applyReportResult(
  tasks: readonly TaskRecord[],
  action: ReportResultAction,
  now: number,
  limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS,
): ReportResultOutcome {
  const task = tasks.find(item => item.id === action.taskId)
  if (task === undefined) return { tasks, applied: false, error: REFUSED_NO_CARD }
  // An archived card is immutable as a whole: the history and the questions
  // are part of it.
  if (task.archivedAt !== undefined) return { tasks, applied: false, error: REFUSED_ARCHIVED }
  switch (action.operation) {
    case 'record':
      return recordResult(tasks, task, action.record, now, limits)
    case 'update':
      return updateResult(tasks, task, action.resultId, action.patch, now, limits)
    case 'delete':
      return deleteResult(tasks, task, action.resultId, now)
    case 'clear':
      return clearResults(tasks, task, now)
    case 'resolve-question':
      return resolveQuestion(tasks, task, action.questionId, now)
    case 'comment-question':
      return commentQuestion(tasks, task, action, now, limits)
    case 'answer-question':
      return answerQuestion(tasks, task, action, now, limits)
    case 'reopen-question':
      return reopenQuestion(tasks, task, action.questionId, now)
    case 'delete-explanation':
      return deleteExplanation(tasks, task, action.questionId, now)
    case 'question-from-explanation':
      return questionFromExplanation(tasks, task, action.questionId, now, limits)
    case 'attach-prompt':
      return attachPrompt(tasks, task, action.resultId, action.prompt, now, limits)
    default:
      return { tasks, applied: false, error: 'unknown run result operation' }
  }
}

/**
 * Append one record to the card's history.
 *
 * The record goes through the same repair pass every stored record goes
 * through (`normalizeRunResults`), so the bounds of one record are decided in
 * one place: the outcome and the summary are trimmed and bounded, the lists
 * lose blanks and repeats, and the prompt snapshot is cut at a line boundary.
 *
 * The questions the run raises go to the card's own list, and the questions it
 * closes are closed there too: the record itself only keeps the trace of what
 * it raised.
 */
function recordResult(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  input: RunResultRecordInput,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const fact = factKeyOf(input, RECORD_FACT_KEYS)
  if (fact !== undefined) return { tasks, applied: false, error: REFUSED_FACT }
  const id = text(input.resultId)
  if (id === '') return { tasks, applied: false, error: 'a run result needs an id' }
  const result = text(input.result)
  const summary = text(input.summary)
  if (result === '' && summary === '') return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  const history = task.runResults ?? []
  if (history.some(entry => entry.id === id)) {
    return { tasks, applied: false, error: REFUSED_DUPLICATE }
  }
  // A question a run raises may state its kind (`info` for something the run
  // only had to tell). A question that states none asks for a decision.
  const raised = normalizeRaisedQuestions(input.openQuestions)
    .map(entry => ({ text: entry.text.trim(), kind: entry.kind ?? 'decision' as QuestionKind }))
    .filter(entry => entry.text !== '')
    .slice(0, RUN_RESULT_RAISED_QUESTIONS_LIMIT)
  const candidate: RunResultRecord = {
    id,
    createdAt: now,
    ...(result === '' ? {} : { result }),
    ...(summary === '' ? {} : { summary }),
    steps: textList(input.steps),
    files: textList(input.files),
    ...(input.resultFiles === undefined ? {} : { resultFiles: resultFilesOf(input.resultFiles) }),
    commits: textList(input.commits),
    ...(raised.length === 0 ? {} : { raisedQuestions: raised.map(entry => entry.text) }),
    ...(text(input.prompt) === '' ? {} : { prompt: text(input.prompt) }),
    ...(text(input.executionId) === '' ? {} : { executionId: text(input.executionId) }),
    ...(text(input.sessionId) === '' ? {} : { sessionId: text(input.sessionId) }),
  }
  const [record] = normalizeRunResults([candidate], limits) ?? []
  if (record === undefined) return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  // The questions of the card are repaired the way every stored list of the
  // board is repaired: a question without a usable text loses itself. The
  // questions this run raised are numbered by the card, from the number it has
  // not spent yet, so a number is never handed out twice.
  const raisedQuestions = appendQuestions(task.openQuestions ?? [], raised, record.id, now, limits.runResultQuestionMaxLength)
  const numbered = raisedQuestions.length === 0
    ? { openQuestions: task.openQuestions ?? [], questionNextNumber: task.questionNextNumber }
    : appendOpenQuestions(task, raisedQuestions)
  const questions = normalizeOpenQuestions(closeQuestions(
    numbered.openQuestions,
    textList(input.resolvedQuestions),
    now,
  ), limits.runResultQuestionMaxLength) ?? []
  return {
    tasks: tasks.map(item => (item.id === task.id
      ? withFields(item, {
        runResults: [...history, record],
        ...(questions.length === 0 ? {} : { openQuestions: questions }),
        ...(numbered.questionNextNumber === undefined ? {} : { questionNextNumber: numbered.questionNextNumber }),
        updatedAt: now,
      })
      : item)),
    applied: true,
    resultId: record.id,
  }
}

/**
 * Rewrite the text of one record.
 *
 * Only the outcome, the summary and the three lists change. The writing time,
 * the prompt snapshot, the execution and the session are facts of the run:
 * they stay exactly as they were, and an edit that names one of them is
 * refused.
 */
function updateResult(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  resultId: string,
  patch: RunResultTextPatch,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const fact = factKeyOf(patch, PATCH_FACT_KEYS)
  if (fact !== undefined) return { tasks, applied: false, error: REFUSED_FACT }
  const history = task.runResults ?? []
  const index = history.findIndex(entry => entry.id === text(resultId))
  if (index < 0) return { tasks, applied: false, error: REFUSED_NO_RESULT }
  const current = history[index] as RunResultRecord
  const result = patch.result === undefined ? current.result : text(patch.result)
  const summary = patch.summary === undefined ? current.summary : text(patch.summary)
  // A record lives on its outcome or on its report: an edit that leaves it
  // with neither costs the record its life, so it is refused.
  if ((result ?? '') === '' && (summary ?? '') === '') {
    return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  }
  const candidate: RunResultRecord = {
    ...current,
    // The text that is rewritten here is judged anew: the mark of a cut that
    // the board put on the old wording says nothing about the new one, while
    // the wording the edit leaves alone keeps its own mark.
    ...(patch.result === undefined ? {} : { result, resultTruncated: undefined }),
    ...(patch.summary === undefined ? {} : { summary, summaryTruncated: undefined }),
    steps: patch.steps === undefined ? current.steps : textList(patch.steps),
    files: patch.files === undefined ? current.files : textList(patch.files),
    // The files of the run are the Host's own list: an edit that carries one
    // replaces it, and an edit that says nothing about the files keeps the
    // list the last report left behind.
    ...(patch.resultFiles === undefined ? {} : { resultFiles: resultFilesOf(patch.resultFiles) }),
    commits: patch.commits === undefined ? current.commits : textList(patch.commits),
    // The edit itself is stamped; the writing time of the record is not moved.
    editedAt: now,
  }
  const [record] = normalizeRunResults([candidate], limits) ?? []
  if (record === undefined) return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  const next = [...history]
  next[index] = record
  return {
    tasks: tasks.map(item => (item.id === task.id ? withFields(item, { runResults: next, updatedAt: now }) : item)),
    applied: true,
    resultId: record.id,
  }
}

/**
 * Remove one record from the card's history.
 *
 * The last record leaves the card without the field at all, exactly like a
 * card that never recorded anything. The card's questions stay where they are:
 * a question outlives the record that raised it.
 */
function deleteResult(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  resultId: string,
  now: number,
): ReportResultOutcome {
  const history = task.runResults ?? []
  const id = text(resultId)
  const next = history.filter(entry => entry.id !== id)
  if (next.length === history.length) return { tasks, applied: false, error: REFUSED_NO_RESULT }
  return {
    tasks: tasks.map(item => {
      if (item.id !== task.id) return item
      const { runResults: _dropped, ...rest } = item
      return withFields(rest, { ...(next.length === 0 ? {} : { runResults: next }), updatedAt: now })
    }),
    applied: true,
    resultId: id,
  }
}

/**
 * Empty the card's history.
 *
 * Clearing is idempotent: a card that holds nothing is already in the state
 * the clear asks for, so it is accepted and left alone. The card's questions
 * are not part of the history and stay where they are.
 */
function clearResults(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  now: number,
): ReportResultOutcome {
  if (task.runResults === undefined) return { tasks, applied: true }
  return {
    tasks: tasks.map(item => {
      if (item.id !== task.id) return item
      const { runResults: _dropped, ...rest } = item
      return withFields(rest, { updatedAt: now })
    }),
    applied: true,
  }
}

/**
 * Attach the Host's own snapshot of the run's prompt to one record.
 *
 * The Host composes the prompt of every run, so the snapshot of what the run
 * was asked to do is the Host's to write — the model spends no tokens on an
 * echo of it. A record that already carries a prompt keeps it: a snapshot the
 * model brought is never overwritten.
 *
 * This is the Host's operation alone: the wire gate and the agent tool do not
 * expose it, so a model cannot rewrite the facts of a run.
 *
 * @param tasks - the current cards.
 * @param task - the card that carries the record.
 * @param resultId - the id of the record the snapshot belongs to.
 * @param prompt - the assembled prompt of the run.
 * @param now - the clock instant (ms epoch).
 * @param limits - the board's configured text-length limits.
 * @returns the rewritten cards, or the refusal.
 */
function attachPrompt(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  resultId: string,
  prompt: string,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const history = task.runResults ?? []
  const index = history.findIndex(entry => entry.id === text(resultId))
  if (index < 0) return { tasks, applied: false, error: REFUSED_NO_RESULT }
  const current = history[index] as RunResultRecord
  // A snapshot the model brought is never overwritten.
  if (current.prompt !== undefined && current.prompt !== '') {
    return { tasks, applied: true, resultId: current.id }
  }
  const snapshot = truncateRunResultPrompt(prompt, limits.runResultPromptSnapshotMaxLength)
  // A limit of zero says the snapshot is not stored at all: the record keeps
  // the facts it has, and the prompt stays on the execution itself.
  if (snapshot === undefined) {
    return {
      tasks: tasks.map(item => (item.id === task.id ? withFields(item, { updatedAt: now }) : item)),
      applied: true,
      resultId: current.id,
    }
  }
  if (snapshot === '') {
    return { tasks, applied: false, error: 'the run prompt snapshot is not stored' }
  }
  const candidate: RunResultRecord = { ...current, prompt: snapshot }
  const [record] = normalizeRunResults([candidate], limits) ?? []
  if (record === undefined) return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  const next = [...history]
  next[index] = record
  return {
    tasks: tasks.map(item => (item.id === task.id ? withFields(item, { runResults: next, updatedAt: now }) : item)),
    applied: true,
    resultId: record.id,
  }
}

/**
 * Close one open question of the card.
 *
 * The question keeps its text and remembers when it was closed; a question
 * that is not on the card is refused by name, so a caller knows its id names
 * nothing.
 */
function resolveQuestion(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  questionId: string,
  now: number,
): ReportResultOutcome {
  const id = text(questionId)
  if (id === '') return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const questions = task.openQuestions ?? []
  const found = questions.find(question => question.id === id)
  if (found === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const next = closeQuestions(questions, [id], now)
  return {
    tasks: tasks.map(item => (item.id === task.id ? withFields(item, { openQuestions: next, updatedAt: now }) : item)),
    applied: true,
    questionId: id,
  }
}

/**
 * The card with one question of it rewritten in place.
 *
 * The question keeps its place in the list of the card, so the reader of the
 * card sees the same order of questions before and after the write.
 * @param tasks - the current cards.
 * @param task - the card that holds the question.
 * @param question - the question after the write.
 * @param now - the clock instant (ms epoch).
 * @returns the rewritten cards and the question the action addressed.
 */
function withQuestion(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  question: CardOpenQuestion,
  now: number,
): ReportResultOutcome {
  const next = (task.openQuestions ?? []).map(entry => (entry.id === question.id ? question : entry))
  return {
    tasks: tasks.map(item => (item.id === task.id ? withFields(item, { openQuestions: next, updatedAt: now }) : item)),
    applied: true,
    questionId: question.id,
  }
}

/**
 * The question of a card that the given id names.
 * @param task - the card to read.
 * @param questionId - the id to look for.
 * @returns the question, or undefined when the card holds none with that id.
 */
function questionById(task: TaskRecord, questionId: string): CardOpenQuestion | undefined {
  const id = text(questionId)
  if (id === '') return undefined
  return (task.openQuestions ?? []).find(question => question.id === id)
}

/**
 * The keys an action arrived with, as the payload they are.
 *
 * The action type states what a surface may send; this read is what the rules
 * check, because a caller that is not the Host (a test, an embedder, a bug in a
 * surface) may send more than the type allows and the rule must refuse it
 * rather than drop it silently.
 * @param action - the action as it arrived.
 * @returns the action as its own row of keys.
 */
function payloadOf(action: object): Record<string, unknown> {
  return action as Record<string, unknown>
}

/**
 * Add the operator's own words to the history of one open question.
 *
 * The comment is the PERSON's voice: the entry is written as the operator's,
 * and the decision flag — the mark of an architectural decision the tile of the
 * card reads — is only honoured from this action. A question that the card does
 * not hold is refused by name; a comment that says nothing is refused too, so
 * the history never carries an empty entry.
 */
function commentQuestion(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  action: Extract<ReportResultAction, { operation: 'comment-question' }>,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const row = payloadOf(action)
  // The flag is a plain boolean of the person. A value this build cannot read
  // is refused rather than taken for a decision, and an entry that claims
  // another author is refused by name.
  if (row.decision !== undefined && typeof row.decision !== 'boolean') {
    return { tasks, applied: false, error: REFUSED_DECISION }
  }
  if (row.author !== undefined && row.author !== 'operator') {
    return { tasks, applied: false, error: REFUSED_AUTHOR }
  }
  const body = text(action.text)
  if (body === '') return { tasks, applied: false, error: REFUSED_NO_TEXT }
  const question = questionById(task, action.questionId)
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  // A comment that links to an explanation names the head entry of a run this
  // question really carries: a stale or invented anchor is refused rather than
  // stored as a link that opens nothing.
  const link = typeof row.linksExplanation === 'string' ? row.linksExplanation.trim() : ''
  if (row.linksExplanation !== undefined && link === '') {
    return { tasks, applied: false, error: REFUSED_NO_LINKED_EXPLANATION }
  }
  if (link !== '' && explanationRunById(question.entries, link) === undefined) {
    return { tasks, applied: false, error: REFUSED_NO_LINKED_EXPLANATION }
  }
  const written = appendQuestionEntry(question, {
    kind: row.decision === true ? 'decision' : 'comment',
    author: 'operator',
    text: body,
    ...(link === '' ? {} : { linksExplanation: link }),
  }, now, limits.runResultQuestionMaxLength)
  return withQuestion(tasks, task, written, now)
}

/**
 * Answer one open question with what the run already knows.
 *
 * The answer is the MODEL's voice and nothing more: it lands in the history as
 * an explanation, the question keeps the state it had (only a person closes a
 * question), and the decision flag of the person is refused by name, so a
 * model's own words are never read as a human decision.
 */
function answerQuestion(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  action: Extract<ReportResultAction, { operation: 'answer-question' }>,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const row = payloadOf(action)
  if (row.decision !== undefined) return { tasks, applied: false, error: REFUSED_DECISION }
  if (row.author !== undefined) return { tasks, applied: false, error: REFUSED_AUTHOR }
  const body = text(action.text)
  if (body === '') return { tasks, applied: false, error: REFUSED_NO_TEXT }
  const question = questionById(task, action.questionId)
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const executionId = typeof row.executionId === 'string' ? row.executionId.trim() : ''
  const written = appendQuestionEntry(question, {
    kind: 'explanation',
    author: 'model',
    text: body,
    ...(executionId === '' ? {} : { executionId }),
  }, now, limits.runResultQuestionMaxLength)
  return withQuestion(tasks, task, written, now)
}

/**
 * Return one closed question to the open list, keeping its history.
 *
 * A question closed too early waits for a decision again. Its entries stay —
 * the history is the reason the question is worth reopening — while the marks
 * of a closure and of the card it was escalated into go away, because the
 * question is not closed and not escalated any more.
 */
function reopenQuestion(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  questionId: string,
  now: number,
): ReportResultOutcome {
  const question = questionById(task, questionId)
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const { resolvedAt: _closed, escalatedCardId: _escalated, ...rest } = question
  return withQuestion(tasks, task, { ...rest, status: 'open' }, now)
}

/**
 * The newest explanation a run wrote on one question, whole.
 *
 * A long answer is stored in pieces (`appendQuestionEntry`), and the newest
 * piece of an answer is not the answer: this reads the RUN, so a person who
 * opens the window of the explanation, deletes it or turns it into the question
 * works with everything the run said.
 * @param question - the question to read.
 * @returns the positions and the whole text of the newest explanation.
 */
function latestExplanationRun(question: CardOpenQuestion): { indices: number[]; text: string } | undefined {
  const runs = questionEntryRuns(question.entries).filter(run => run.entry.kind === 'explanation')
  const newest = runs[runs.length - 1]
  return newest === undefined ? undefined : { indices: newest.indices, text: newest.text }
}

/**
 * Remove the latest explanation the model wrote on one open question.
 *
 * The person reads the explanation and decides it is worth nothing: the entry
 * goes away, every other entry stays, and the question keeps the state it had
 * — deleting an answer is not answering. An answer the board stored in pieces
 * goes away whole, because it was one answer. A question without an explanation
 * is refused by name, so a stale window never rewrites the card.
 */
function deleteExplanation(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  questionId: string,
  now: number,
): ReportResultOutcome {
  const question = questionById(task, questionId)
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const run = latestExplanationRun(question)
  if (run === undefined) return { tasks, applied: false, error: REFUSED_NO_EXPLANATION }
  const entries = question.entries.filter((_, position) => !run.indices.includes(position))
  return withQuestion(tasks, task, { ...question, entries }, now)
}

/**
 * Let the latest explanation of a question replace the text of the question.
 *
 * The explanation settled what the question was really about, so it becomes the
 * question's own text: the person reads the new question in the row of the
 * card, the explanation entry goes away (the window that showed it has nothing
 * left to show), and the Explain action of the row returns. A text longer than
 * the limit of one question is not cut away here: the question keeps its head,
 * marked as continuing, and the rest of it goes into the question's own history
 * as the board's entries, so the move loses nothing a person can read nowhere.
 * The state of the question is not moved: replacing a text is not a decision.
 */
function questionFromExplanation(
  tasks: readonly TaskRecord[],
  task: TaskRecord,
  questionId: string,
  now: number,
  limits: TasksFlowTextLimits,
): ReportResultOutcome {
  const question = questionById(task, questionId)
  if (question === undefined) return { tasks, applied: false, error: REFUSED_NO_QUESTION }
  const run = latestExplanationRun(question)
  if (run === undefined) return { tasks, applied: false, error: REFUSED_NO_EXPLANATION }
  const body = run.text.trim()
  if (body === '') return { tasks, applied: false, error: REFUSED_NO_TEXT }
  const carried = carryQuestionText(body, limits.runResultQuestionMaxLength)
  if (carried.text === '') return { tasks, applied: false, error: REFUSED_NO_TEXT }
  let moved: CardOpenQuestion = {
    ...question,
    text: carried.text,
    entries: question.entries.filter((_, position) => !run.indices.includes(position)),
  }
  for (const piece of carried.carried) {
    moved = appendQuestionEntry(moved, {
      kind: 'comment',
      author: 'board',
      text: piece,
      carries: 'question',
    }, now, limits.runResultQuestionMaxLength)
  }
  return withQuestion(tasks, task, moved, now)
}
