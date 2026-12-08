/**
 * The rules of one card's run-result history.
 *
 * A card keeps what its runs produced (see `RunResultRecord` in
 * `src/core/tasks.ts`). This module is the ONE place that decides what a
 * report action does to that history: what a record must carry, how its text
 * is bounded, which facts of the run may never be rewritten, and when the
 * card refuses the write altogether. The Host ledger, the wire gate and the
 * agent tool all go through these rules, so no surface can decide them twice.
 *
 * Two facts shape every rule here:
 *
 * - A result is written while the run is still OPEN, so the history is NOT
 *   frozen card content: the write is legal under an open execution, which is
 *   exactly when the model has something to say. The one card that refuses
 *   every write is an ARCHIVED card, which is immutable as a whole.
 * - The facts of the run (when the record was written, the prompt it was
 *   given, the execution and the session it belongs to) are what the history
 *   is evidence OF. An edit rewrites the TEXT of a record; it never rewrites
 *   those facts, and a request that tries to is refused by name.
 *
 * The module is pure: it rewrites the list of cards it is given and answers
 * with a refusal when it refuses, so the ledger stays the only writer.
 */
import { normalizeRunResults, type RunResultRecord, type TaskRecord } from '../tasks.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from '../text-limits.ts'

/** The text one recorded result carries; the only part an edit may rewrite. */
export interface RunResultTextPatch {
  /** What the run produced. */
  summary?: string
  /** The main steps the run took. */
  steps?: string[]
  /** The files the run changed. */
  files?: string[]
  /** The commits the run produced. */
  commits?: string[]
}

/** What a record action writes. */
export interface RunResultRecordInput {
  /** The id the new record takes; the caller mints it, so it can be reported back. */
  resultId: string
  /** What the run produced; the one field a record cannot do without. */
  summary: string
  /** The main steps the run took. */
  steps?: string[]
  /** The files the run changed. */
  files?: string[]
  /** The commits the run produced. */
  commits?: string[]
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
}

/** Refusal: the card this board does not know. */
const REFUSED_NO_CARD = 'task not found'
/** Refusal: an archived card is immutable as a whole. */
const REFUSED_ARCHIVED = 'archived task is read-only'
/** Refusal: a record without a summary says nothing. */
const REFUSED_NO_SUMMARY = 'a run result needs a summary'
/** Refusal: no record with that id on this card. */
const REFUSED_NO_RESULT = 'this card holds no run result with that id'
/** Refusal: the id already names a record of this card. */
const REFUSED_DUPLICATE = 'this card already holds a run result with that id'
/** Refusal: an edit tried to rewrite a fact of the run. */
const REFUSED_FACT = 'the facts of a run are never rewritten by hand'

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
 * The card that carries the history, with the given fields replaced.
 * @param task - the card to rewrite.
 * @param fields - the fields to replace.
 * @returns the rewritten card.
 */
function withFields(task: TaskRecord, fields: Partial<TaskRecord>): TaskRecord {
  return { ...task, ...fields }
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
  // An archived card is immutable as a whole: the history is part of it.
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
    default:
      return { tasks, applied: false, error: 'unknown run result operation' }
  }
}

/**
 * Append one record to the card's history.
 *
 * The record goes through the same repair pass every stored record goes
 * through (`normalizeRunResults`), so the bounds of one record are decided in
 * one place: the summary is trimmed and bounded, the lists lose blanks and
 * repeats, and the prompt snapshot is cut at a line boundary.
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
  const summary = text(input.summary)
  if (summary === '') return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  const history = task.runResults ?? []
  if (history.some(entry => entry.id === id)) {
    return { tasks, applied: false, error: REFUSED_DUPLICATE }
  }
  const candidate: RunResultRecord = {
    id,
    createdAt: now,
    summary,
    steps: textList(input.steps),
    files: textList(input.files),
    commits: textList(input.commits),
    ...(text(input.prompt) === '' ? {} : { prompt: text(input.prompt) }),
    ...(text(input.executionId) === '' ? {} : { executionId: text(input.executionId) }),
    ...(text(input.sessionId) === '' ? {} : { sessionId: text(input.sessionId) }),
  }
  const [record] = normalizeRunResults([candidate], limits) ?? []
  if (record === undefined) return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  return {
    tasks: tasks.map(item => (item.id === task.id
      ? withFields(item, { runResults: [...history, record], updatedAt: now })
      : item)),
    applied: true,
    resultId: record.id,
  }
}

/**
 * Rewrite the text of one record.
 *
 * Only the summary and the three lists change. The writing time, the prompt
 * snapshot, the execution and the session are facts of the run: they stay
 * exactly as they were, and an edit that names one of them is refused.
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
  const summary = patch.summary === undefined ? current.summary : text(patch.summary)
  if (summary === '') return { tasks, applied: false, error: REFUSED_NO_SUMMARY }
  const candidate: RunResultRecord = {
    ...current,
    summary,
    steps: patch.steps === undefined ? current.steps : textList(patch.steps),
    files: patch.files === undefined ? current.files : textList(patch.files),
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
 * card that never recorded anything.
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
 * the clear asks for, so it is accepted and left alone.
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
