/**
 * Task board domain model: task lifecycle statuses, the task record shape,
 * and the pure transition functions the controller and tests share.
 * Framework-free (no cordis, no runtime imports) so the state machine is
 * unit-testable in isolation.
 */
import type { ReviewVerdict } from './review-verdict.ts'
import type { TestCheck, TestOutcome } from './test-report.ts'
import { isTestMode, normalizeTestAutoFix, type TestMode } from './test-gate.ts'
import { isReviewLevel, type GateMode, type ReviewLevel } from './review-level.ts'
import type { FreezeSnapshot } from './freeze-snapshot.ts'
import type { TaskHandover, TaskHandoverInput } from './handover.ts'
import { normalizeTaskIntegrations, type TasksFlowExtensionPayload } from './extension.ts'
import { normalizeAttachments, type TaskAttachment } from './attachment.ts'
import { normalizeSkillSelection } from './skill-selection.ts'
import type { CardIsolation, CardIsolationMode } from './branch-isolation.ts'
import { isCardIsolationMode } from './branch-isolation.ts'
import type { TestInfraWait } from './test-infra-queue.ts'
import { effectiveOutcome, failureAnswered, isReturnRework, phaseColumn, reportMissing, REPORT_MISSING_ERROR_CODE } from './card-phase.ts'
import { boundTextLength, DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH, DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH, DEFAULT_TEXT_LIMITS, isCutText, isDroppedTextLength, isUnlimitedTextLength, keepWholeText, splitTextByLimit, type TasksFlowTextLimits } from './text-limits.ts'

/**
 * Task lifecycle status, one per kanban column.
 *
 * `test` and `review` are the two workflow stages between the running column
 * and the settled ones: work that was implemented and now waits to be tested
 * or reviewed. They are ordinary hand-movable columns like Backlog and To Do —
 * the runner still settles a finished run into `done`, so the existing workflow
 * logic is unchanged by their presence.
 *
 * There is no `failed` column. A failed run does not change the column: the
 * card stays in `running`, because the work is not over — it is being fixed.
 * The decision "this cannot be done at all" is a human one, taken by closing
 * the card in `done` with a comment.
 */
export type TaskStatus = 'backlog' | 'todo' | 'running' | 'test' | 'review' | 'done'

/**
 * The kind of a card on the board.
 *
 * - `feature`: a root card that owns a list of tasks. It is the container the
 *   old "Task" entity became: the work of a feature is broken down into the
 *   tasks it owns.
 * - `task`: a leaf card. It hangs under exactly one feature, runs on its own
 *   once, and never owns a list of its own.
 * - `bug`: a standalone card that follows the board's shared workflow. It
 *   never hangs under anything and never owns anything.
 * - `research`: a standalone root card whose result is an answer about the
 *   project, not a change to it.
 * - `experiment`: a standalone root card whose work is tried out and thrown
 *   away: the answer it produces is what it leaves behind.
 *
 * The kind is chosen when the card is created and rides with it in the ledger,
 * so the board, the ledger and the agent tools all read the same kind of the
 * same card.
 */
export type TaskType = 'feature' | 'task' | 'bug' | 'research' | 'experiment'

/**
 * A kind name as it is STORED: a kind this build knows, or a kind a newer
 * build wrote.
 *
 * The stored field stays a plain string on purpose. A card written by a build
 * that knows a kind this build does not must keep the name it was written
 * with: the board marks such a card as a card of an unknown kind (it does not
 * run, and it waits for a human) instead of silently reading it as a feature
 * and losing its run prompt and its run.
 */
export type StoredTaskType = TaskType | (string & {})

/** Every card kind this build knows. */
export const ALL_TASK_TYPES: readonly TaskType[] = ['feature', 'task', 'bug', 'research', 'experiment']

/** Whether an unknown value names a card kind this build knows. */
export function isTaskType(value: unknown): value is TaskType {
  return typeof value === 'string' && (ALL_TASK_TYPES as readonly string[]).includes(value)
}

/**
 * Repair a persisted card kind.
 *
 * A known kind survives as it is, and a kind this build does not know survives
 * TOO — under the name it was written with, so the card keeps its mark and
 * the board can say "unknown kind" instead of degrading the card into the
 * kind its position implies. A value that is not a kind at all (a number, an
 * object, a blank string) loses itself: it says nothing about the card.
 *
 * @param value - the persisted kind.
 * @returns the kind the card keeps, or undefined when the value names none.
 */
export function normalizeTaskType(value: unknown): StoredTaskType | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Triage priority of a card: how urgently the board's owner wants it worked on.
 *
 * The priority is advisory, like the informational related-card links: it never
 * starts a run, never moves a card, and never changes what a card does. It is a
 * label the operator puts on the card so the detail window's caption and a
 * future sorter can see at a glance which work matters most.
 *
 * - `critical`: the work blocks everything else and must be taken up now.
 * - `high`: important, take it before ordinary cards.
 * - `medium`: ordinary urgency, the unranked default of an active card.
 * - `low`: useful but patient; run it when nothing above it is open.
 * - `background`: filler work, run it only when the board would otherwise idle.
 *
 * Absent on a card the operator has not ranked: "no priority" is not `medium`,
 * so a card written before the field existed (or left unranked on purpose)
 * shows no value instead of an invented one.
 */
export type TaskPriority = 'critical' | 'high' | 'medium' | 'low' | 'background'

/** Every priority name this build knows, most urgent first. */
export const ALL_TASK_PRIORITIES: readonly TaskPriority[] = ['critical', 'high', 'medium', 'low', 'background']

/** Whether an unknown value names a priority this build knows. */
export function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && (ALL_TASK_PRIORITIES as readonly string[]).includes(value)
}

/**
 * Repair a persisted priority: only a known name survives, so a hand-edited
 * ledger clears the ranking instead of carrying a value no rule can read.
 */
export function normalizeTaskPriority(value: unknown): TaskPriority | undefined {
  return isTaskPriority(value) ? value : undefined
}

/** Settled outcome of one execution attempt. */
export type ExecutionOutcome = 'succeeded' | 'failed' | 'cancelled'

/**
 * What one execution left behind: the text of the run's last assistant message
 * and the session event it was read from.
 *
 * The board records a verdict per execution but no output, so a parent card
 * could see that a subtask succeeded without seeing what it produced. Card
 * content cannot answer that (it is the plan and freezes at the first
 * execution), so the closing text rides the execution record instead.
 */
export interface ExecutionSummary {
  /**
   * Last assistant message text of the run, bounded by the board's
   * `executionSummaryMaxLength` setting (see `core/text-limits.ts`).
   */
  text: string
  /**
   * Seq of the session event that text came from. Absent on an external run's
   * conclusion, which was never read out of a Host session.
   */
  seq?: number
}

/**
 * Who sent the work back.
 *
 * The board knows seven reasons a run continues in the card's own session:
 * a reviewer rejected the work, the board's own test came out red, a person
 * answered a red test with the button that sends the card back to work
 * (`operator`), a person sent the card back to work with a comment of their
 * own (`return`), the board's own check of the report found that the report
 * does not match the change, and the two kinds of RETURN a reviewer may
 * order: the report has to be rewritten (`reformat`) or proved (`evidence`).
 * The reason decides what the run is told about itself, so a run the board
 * started by itself is never told that a human reviewer sent it back.
 */
export type ReworkOrigin = 'review' | 'test' | 'operator' | 'return' | 'report' | 'reformat' | 'evidence'

/**
 * The rework input recorded on the execution it opened: the reviewer's
 * instructions for redoing work in the card's own session.
 */
export interface ExecutionRework {
  /** The rework instructions this run was given, as the reviewer wrote them. */
  instructions: string
  /** Who sent the work back; absent means a reviewer did. */
  origin?: ReworkOrigin
}


/**
 * Repair a persisted rework block: only a non-blank instruction string
 * survives, so a hand-edited ledger loses the block instead of the execution.
 */
export function normalizeExecutionRework(value: unknown): ExecutionRework | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as { instructions?: unknown; origin?: unknown }
  const instructions = raw.instructions
  if (typeof instructions !== 'string') return undefined
  const trimmed = instructions.trim()
  if (trimmed === '') return undefined
  const origin = raw.origin
  return {
    instructions: trimmed,
    ...(origin === 'review' || origin === 'test' || origin === 'operator' || origin === 'return' || origin === 'report' || origin === 'reformat' || origin === 'evidence' ? { origin } : {}),
  }
}

/**
 * The gates ONE run obeys instead of the card's own.
 *
 * A continuation of an open question may ask for the full workflow — a review,
 * a test — without rewriting the card: the operator answers a question, and
 * the answer is work that has to be judged like any other work, but the card
 * they answered is not suddenly a card that always owes a review. The override
 * therefore travels with the RUN, and the phase rules read it there.
 */
export interface ExecutionRunGates {
  /** Whether this run owes a review; absent keeps the card's own answer. */
  needReview?: boolean
  /** The level of the review this run owes, when it owes one. */
  reviewLevel?: ReviewLevel
  /** The test gate this run obeys. */
  testMode?: TestMode
  /** How many automatic fixes the board may spend on a red test of this run. */
  testAutoFix?: number
}

/** What the operator asked a continuation of an open question for. */
export type QuestionContinuationIntent = 'explain' | 'instruction'

/** The conversation a continuation of an open question runs in. */
export type QuestionContinuationRoute = 'reuse' | 'new'

/**
 * The open question a run continues.
 *
 * A question is answered by a run of its own: the operator reads the question,
 * says something about it and asks the model either to explain it or to act on
 * it. Such a run is not the work of the card — it is an answer to a question
 * the work asked — so it carries its own record: which question it answers,
 * what was asked of it, in whose words, and the column the card stood in before
 * it started. That column is where a card that could not be answered returns
 * to, quietly, instead of wearing a failure it never had.
 */
export interface ExecutionQuestionContinuation {
  /** The question this run answers, as the card holds it. */
  questionId: string
  /** The number of that question within its card. */
  questionNumber: number
  /** What the operator asked for. */
  intent: QuestionContinuationIntent
  /** The operator's own words; the empty string when they said nothing extra. */
  words: string
  /** The conversation the operator chose for this answer. */
  route: QuestionContinuationRoute
  /** The column the card stood in when this run opened. */
  previousStatus: TaskStatus
  /** The gates this run obeys instead of the card's own, when it states any. */
  gates?: ExecutionRunGates
  /**
   * Whether the run the card already had absorbed the answer.
   *
   * A run that stopped to ask a person something is still the card's own run:
   * the answer goes into that very conversation and the run goes on with it, so
   * no second execution opens on the card. Such a run answers a question all
   * the same — it owes no report of its own, and the history says which question
   * it answered — but it settles like any other run of the card, because the
   * work it was doing is the work the card opened it for.
   */
  absorbed?: true
}

/** The longest "what to clarify" text a continuation of a question carries. */
export const CONTINUATION_WORDS_MAX_LENGTH = 4000

/**
 * Repair a persisted gate override: only the values this build knows survive,
 * so a hand-edited ledger loses the override instead of the run.
 * @param value - the stored value.
 * @returns the override, or undefined when nothing usable is left.
 */
export function normalizeExecutionRunGates(value: unknown): ExecutionRunGates | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const needReview = typeof raw.needReview === 'boolean' ? raw.needReview : undefined
  const reviewLevel = isReviewLevel(raw.reviewLevel) ? raw.reviewLevel : undefined
  const testMode = isTestMode(raw.testMode) ? raw.testMode : undefined
  const testAutoFix = normalizeTestAutoFix(raw.testAutoFix)
  if (needReview === undefined && reviewLevel === undefined && testMode === undefined && testAutoFix === undefined) return undefined
  return {
    ...(needReview === undefined ? {} : { needReview }),
    ...(reviewLevel === undefined ? {} : { reviewLevel }),
    ...(testMode === undefined ? {} : { testMode }),
    ...(testAutoFix === undefined ? {} : { testAutoFix }),
  }
}

/**
 * Repair a persisted question-continuation block of an execution record.
 *
 * Only a block that still names its question, a known intent and a known route
 * survives: the record is what makes a run a continuation, and a half-read
 * block would make the board treat the run as work it has to judge.
 * @param value - the stored value.
 * @returns the block, or undefined when the value is not one.
 */
export function normalizeExecutionContinuation(value: unknown): ExecutionQuestionContinuation | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const questionId = typeof raw.questionId === 'string' && raw.questionId.trim() !== '' ? raw.questionId.trim() : undefined
  if (questionId === undefined) return undefined
  const intent = raw.intent === 'explain' || raw.intent === 'instruction' ? raw.intent : undefined
  const route = raw.route === 'reuse' || raw.route === 'new' ? raw.route : undefined
  if (intent === undefined || route === undefined) return undefined
  const previousStatus = isTaskStatus(raw.previousStatus) ? raw.previousStatus : 'running'
  const questionNumber = typeof raw.questionNumber === 'number' && Number.isInteger(raw.questionNumber) && raw.questionNumber >= 1
    ? raw.questionNumber
    : 1
  return {
    questionId,
    questionNumber,
    intent,
    route,
    previousStatus,
    words: typeof raw.words === 'string' ? raw.words.slice(0, CONTINUATION_WORDS_MAX_LENGTH) : '',
    ...(raw.absorbed === true ? { absorbed: true as const } : {}),
    ...(() => {
      const gates = normalizeExecutionRunGates(raw.gates)
      return gates === undefined ? {} : { gates }
    })(),
  }
}

/**
 * Whether a run answers an open question instead of working the card.
 * @param execution - the run to read.
 * @returns whether the run is a continuation of a question.
 */
export function isQuestionContinuation(execution: ExecutionRecord | undefined): boolean {
  return execution?.continuation !== undefined
}

/**
 * One recorded run result: what one run of a card produced, in the shape a
 * reader needs — a short summary, the steps that were taken, the files and
 * commits the run touched, and the prompt it was given.
 *
 * A result is written while the run is still OPEN (the work is recorded before
 * the execution settles), so the field is not frozen card content: it says
 * what a past run did, not what the card hands to the next one.
 */
export interface RunResultRecord {
  /** Record id (uuid). */
  id: string
  /** When the record was written (ms epoch). */
  createdAt: number
  /**
   * Short outcome of the run, in the words of what became true after it.
   *
   * This is what a person reads first: one or two sentences, no report
   * boilerplate. A record may carry it alone (a new record needs nothing
   * else) or next to the full {@link RunResultRecord.summary}.
   */
  result?: string
  /**
   * Whether the board cut the short outcome of this record by the configured
   * limit.
   *
   * The cut is the board's own: the text a reader sees is a piece of a longer
   * text, and nothing on the card says so. The record remembers it, so the
   * board can ask the work to say it again within the limit.
   */
  resultTruncated?: boolean
  /**
   * Whether the board cut the full report text of this record by the
   * configured limit.
   */
  summaryTruncated?: boolean
  /**
   * The questions this run raised and left for a human to decide.
   *
   * The questions themselves live on the card (`CardOpenQuestion`), so they
   * outlive the record that raised them; this list is the record's own trace
   * of what it raised.
   */
  raisedQuestions?: string[]
  /**
   * The full report text of the run.
   *
   * New records do not need it; records written before the short outcome
   * existed carry it alone, and their visible outcome falls back to its first
   * line.
   */
  summary?: string
  /** The main steps the run took. */
  steps: string[]
  /** The files the run changed (paths). */
  files: string[]
  /**
   * The files the run touched, as the board reads them.
   *
   * The list is the enriched view of {@link RunResultRecord.files}: it says
   * what the run did to every file (created or modified), what the Host knows
   * about the file itself (its size, its format, whether it is still there) and
   * what the model had to say about it. The old list of paths stays as it is —
   * the window of the changed files and the counters of the history read it,
   * and they keep reading it the way they always did.
   *
   * The field is optional and additive: a record written before it existed
   * carries no such list and reads exactly as it did.
   */
  resultFiles?: RunResultFile[]
  /** The commits the run produced (hashes or short identifiers). */
  commits: string[]
  /** Snapshot of the prompt the run was given. */
  prompt?: string
  /** The execution this result belongs to. */
  executionId?: string
  /** The dsh session the run used. */
  sessionId?: string
  /** When the record was edited by hand (ms epoch). */
  editedAt?: number
}

/**
 * What one run did to one file.
 *
 * `created` says the file was not there before the run, `modified` says the
 * run changed a file that already existed. The operation is what the run
 * reports about itself; the facts of the file (its size, its format, whether
 * it is still on disk) are what the Host reads when it stores the record.
 */
export type RunResultFileAction = 'created' | 'modified'

/** Every operation of a result file this build knows. */
export const ALL_RUN_RESULT_FILE_ACTIONS: readonly RunResultFileAction[] = ['created', 'modified']

/**
 * The operation a run states when it says nothing about one file.
 *
 * A file the run touched and did not create is a modified one: the ordinary
 * case, and the reading every surface falls back to.
 */
export const DEFAULT_RUN_RESULT_FILE_ACTION: RunResultFileAction = 'modified'

/**
 * One file of a run result as a report action carries it.
 *
 * The operation and the comment are optional here: a model that names a file
 * without saying what it did to it names a modified file, and a run that says
 * nothing about a file leaves no comment behind.
 */
export interface RunResultFileInput {
  /** The path of the file. */
  path: string
  /** What the run did to the file. */
  action?: RunResultFileAction
  /** The model's own note about the file. */
  comment?: string
  /** The size of the file in bytes, when the Host could read it. */
  sizeBytes?: number
  /** The format of the file, read from its extension. */
  format?: string
  /** Whether the file was not there when the Host looked for it. */
  missing?: boolean
}

/**
 * Whether an unknown value names an operation of a result file this build knows.
 * @param value - the value to read.
 * @returns true when the value is a known operation.
 */
export function isRunResultFileAction(value: unknown): value is RunResultFileAction {
  return typeof value === 'string' && (ALL_RUN_RESULT_FILE_ACTIONS as readonly string[]).includes(value)
}

/**
 * One file of one run result: what the run did to it, and what the Host knows
 * about it.
 *
 * The path is stored the way the board reads paths: relative to the workspace
 * the work happened in when the file is inside it, absolute otherwise. A file
 * outside the workspace cannot be opened from the board, and the board says so
 * rather than pretending the path leads somewhere.
 */
export interface RunResultFile {
  /** The path of the file. */
  path: string
  /** What the run did to the file. */
  action: RunResultFileAction
  /** The model's own note about the file. */
  comment?: string
  /** The size of the file in bytes, when the Host could read it. */
  sizeBytes?: number
  /** The format of the file, read from its extension. */
  format?: string
  /** Whether the file was not there when the Host looked for it. */
  missing?: boolean
}

/**
 * Repair the list of result files of one run result, entry by entry.
 *
 * The list is the enriched view of the paths a run touched, so it is repaired
 * the way every other list of the board is repaired: an entry that names no
 * usable path loses ITSELF (a card never loses its history over one broken
 * file), the path is trimmed and bounded by the limit of a file path, the
 * comment is trimmed and bounded by the limit of a file comment, and the
 * facts of the file survive only when they are usable numbers and texts.
 *
 * A path named twice in one record is ONE file of that record: the run
 * created it and then changed it, and the file that exists after the run is a
 * created one. The other fields of the entry are the newer mention's, because
 * the later mention knows more about the file than the earlier one did.
 *
 * The number of files of one record is the board's own count and stays hard:
 * the same 200 files a record of paths may carry.
 *
 * @param value - the stored list, as it was written.
 * @param limits - the board's configured text-length limits.
 * @returns the repaired list, or undefined when there is nothing to keep.
 */
export function normalizeRunResultFiles(
  value: unknown,
  limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS,
): RunResultFile[] | undefined {
  if (!Array.isArray(value)) return undefined
  const files: RunResultFile[] = []
  const byPath = new Map<string, number>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const rawPath = typeof row.path === 'string' ? row.path.trim() : ''
    if (rawPath === '') continue
    const path = boundTextLength(rawPath, limits.runResultFileMaxLength)
    if (path === undefined || path === '') continue
    // The operation the run did not stated is the ordinary one: a file the run
    // touched and did not create is a modified one.
    const action: RunResultFileAction = row.action === 'created' ? 'created' : DEFAULT_RUN_RESULT_FILE_ACTION
    const comment = typeof row.comment === 'string'
      ? boundTextLength(row.comment.trim(), limits.runResultFileCommentMaxLength)
      : undefined
    const sizeBytes = typeof row.sizeBytes === 'number' && Number.isFinite(row.sizeBytes) && row.sizeBytes >= 0
      ? Math.trunc(row.sizeBytes)
      : undefined
    const format = typeof row.format === 'string' && row.format.trim() !== ''
      ? boundTextLength(row.format.trim(), limits.runResultFileMaxLength)
      : undefined
    const missing = row.missing === true
    const file: RunResultFile = {
      path,
      action,
      ...(comment === undefined || comment === '' ? {} : { comment }),
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
      ...(format === undefined || format === '' ? {} : { format }),
      ...(missing ? { missing: true } : {}),
    }
    const at = byPath.get(path)
    if (at === undefined) {
      if (files.length >= RUN_RESULT_FILES_LIMIT) break
      byPath.set(path, files.length)
      files.push(file)
      continue
    }
    const previous = files[at] as RunResultFile
    files[at] = {
      ...previous,
      // A file the run created stays created: the later mention of it does not
      // turn a new file into an old one.
      action: previous.action === 'created' || action === 'created' ? 'created' : 'modified',
      ...(comment === undefined || comment === '' ? {} : { comment }),
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
      ...(format === undefined || format === '' ? {} : { format }),
      ...(missing ? { missing: true } : {}),
    }
  }
  return files.length === 0 ? undefined : files
}

/** How many steps one run result may carry. */
export const RUN_RESULT_STEPS_LIMIT = 50
/** How many files one run result may carry. */
export const RUN_RESULT_FILES_LIMIT = 200
/** How many commits one run result may carry. */
export const RUN_RESULT_COMMITS_LIMIT = 100
/** How many questions one run result may raise. */
export const RUN_RESULT_RAISED_QUESTIONS_LIMIT = 20
/** How many open questions one card may carry. */
export const CARD_OPEN_QUESTIONS_LIMIT = 100

/**
 * Bound a prompt snapshot at a line boundary: the cut never leaves half a
 * line behind, so the stored snapshot stays a readable prefix of the prompt.
 * A prompt with no line break in reach is cut where the limit falls.
 *
 * The configured limit decides the reading: a negative limit keeps the
 * snapshot whole, a limit of zero says the snapshot is not stored at all
 * (undefined comes back), and a positive limit cuts at the line boundary.
 * @param text - the prompt snapshot to bound.
 * @param limit - the configured length limit.
 * @returns the bounded snapshot, or undefined when it is not stored at all.
 */
export function truncateRunResultPrompt(text: string, limit: number = DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH): string | undefined {
  const whole = keepWholeText(text, limit)
  if (whole === undefined) return undefined
  if (isUnlimitedTextLength(limit) || whole.length <= limit) return whole
  const head = whole.slice(0, limit)
  const lastBreak = head.lastIndexOf('\n')
  return lastBreak <= 0 ? head : head.slice(0, lastBreak)
}

/**
 * Repair one list of short strings of a run result: entries are trimmed, blank
 * entries are dropped, repeats are dropped (the first one wins), every entry
 * is bounded, and the list itself is capped.
 *
 * The configured length decides how an entry is bounded: a negative limit
 * keeps the entry whole, a limit of zero says the list is not stored at all
 * (nothing survives), and a positive limit cuts every entry to that many
 * characters. The count cap is the board's own and does not depend on it.
 */
function normalizeRunResultList(value: unknown, limit: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return []
  if (isDroppedTextLength(maxLength)) return []
  const items: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    const bounded = boundTextLength(trimmed, maxLength)
    if (bounded === undefined) continue
    items.push(bounded)
    if (items.length >= limit) break
  }
  return items
}

/**
 * Repair a persisted run-results list, entry by entry.
 *
 * The history of a card's runs is worth keeping, so a hand-edited or
 * half-written entry loses ITSELF rather than the card that carries it: an
 * entry without a usable outcome is dropped, and every other entry of the same
 * card survives untouched. A value that is not a list — and a list that
 * repairs to nothing — leaves the card without the field, exactly like a card
 * written before the field existed.
 *
 * The number of records is unbounded (the history of a card is the card's
 * own); the LENGTHS and the per-record list sizes are bounded, so one entry
 * cannot grow the ledger without limit. The lengths are the board's
 * configured ones (`core/text-limits.ts`): a length of zero says the text is
 * not stored at all, and a record whose outcome is not stored therefore loses
 * itself, exactly as a record without an outcome does.
 *
 * A record is ALIVE when it carries a non-empty short outcome OR a non-empty
 * full report: a new record may say only what became true, an old record
 * says only what it always said, and neither loses its text here.
 */
export function normalizeRunResults(value: unknown, limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS): RunResultRecord[] | undefined {
  if (!Array.isArray(value)) return undefined
  const results: RunResultRecord[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    // The outcome is the one thing a record cannot do without: without a short
    // outcome and without a full report the entry says nothing, so it is
    // dropped on its own.
    const summaryRaw = typeof row.summary === 'string' ? row.summary : undefined
    const resultRaw = typeof row.result === 'string' ? row.result : undefined
    const summary = summaryRaw === undefined
      ? undefined
      : boundTextLength(summaryRaw.trim(), limits.runResultSummaryMaxLength)
    const result = resultRaw === undefined
      ? undefined
      : boundTextLength(resultRaw.trim(), limits.runResultResultMaxLength)
    // The board's own cut is remembered: a stored text that was cut is a piece
    // of a longer text, and the reader of the card cannot see that. A record
    // that already carries the mark keeps it, so a text that was cut stays cut
    // across the loads of the ledger.
    const summaryTruncated = (summaryRaw !== undefined && isCutText(summaryRaw, limits.runResultSummaryMaxLength))
      || row.summaryTruncated === true
    const resultTruncated = (resultRaw !== undefined && isCutText(resultRaw, limits.runResultResultMaxLength))
      || row.resultTruncated === true
    if ((summary === undefined || summary === '') && (result === undefined || result === '')) continue
    const createdAt = typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : 0
    // A record without a usable id keeps a derived one instead of losing the
    // summary it does carry; the derivation is stable, so the id does not
    // change between two loads of the same document.
    const id = typeof row.id === 'string' && row.id.trim() !== ''
      ? row.id.trim()
      : `run-result-${String(createdAt)}-${String(results.length + 1)}`
    const prompt = typeof row.prompt === 'string' && row.prompt.trim() !== ''
      ? truncateRunResultPrompt(row.prompt, limits.runResultPromptMaxLength)
      : undefined
    // The questions this run raised are a list of short strings, repaired the
    // same way the steps are: blanks dropped, repeats dropped, every entry
    // bounded, the list itself capped.
    const raisedQuestions = normalizeRunResultList(row.raisedQuestions, RUN_RESULT_RAISED_QUESTIONS_LIMIT, limits.runResultQuestionMaxLength)
    const executionId = typeof row.executionId === 'string' && row.executionId.trim() !== ''
      ? row.executionId.trim()
      : undefined
    const sessionId = typeof row.sessionId === 'string' && row.sessionId.trim() !== ''
      ? row.sessionId.trim()
      : undefined
    const editedAt = typeof row.editedAt === 'number' && Number.isFinite(row.editedAt) ? row.editedAt : undefined
    // The files of the run, as the board reads them: repaired entry by entry,
    // so one broken file loses itself and the record that carries it survives.
    const resultFiles = normalizeRunResultFiles(row.resultFiles, limits)
    results.push({
      id,
      createdAt,
      ...(result === undefined || result === '' ? {} : { result }),
      ...(resultTruncated ? { resultTruncated: true } : {}),
      ...(summary === undefined || summary === '' ? {} : { summary }),
      ...(summaryTruncated ? { summaryTruncated: true } : {}),
      steps: normalizeRunResultList(row.steps, RUN_RESULT_STEPS_LIMIT, limits.runResultStepMaxLength),
      files: normalizeRunResultList(row.files, RUN_RESULT_FILES_LIMIT, limits.runResultFileMaxLength),
      ...(resultFiles === undefined ? {} : { resultFiles }),
      commits: normalizeRunResultList(row.commits, RUN_RESULT_COMMITS_LIMIT, limits.runResultCommitMaxLength),
      ...(raisedQuestions.length === 0 ? {} : { raisedQuestions }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(executionId === undefined ? {} : { executionId }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(editedAt === undefined ? {} : { editedAt }),
    })
  }
  return results.length === 0 ? undefined : results
}

/**
 * What one open question asks of the reader.
 *
 * The kind is the MODEL's advisory mark, never a decision: `decision` says the
 * question waits for a person's choice, `info` says the run only had to tell
 * the reader something. Both are always shown — the model may be wrong, and
 * the board never hides what a run asked — and only a person closes a question.
 * Nothing said otherwise reads as `decision`, so a question written before the
 * field existed needs a decision.
 */
export type QuestionKind = 'decision' | 'info'

/** Every question kind this build knows. */
export const ALL_QUESTION_KINDS: readonly QuestionKind[] = ['decision', 'info']

/**
 * Whether an unknown value names a question kind this build knows.
 * @param value - the value to read.
 * @returns true when the value is a known kind.
 */
export function isQuestionKind(value: unknown): value is QuestionKind {
  return typeof value === 'string' && (ALL_QUESTION_KINDS as readonly string[]).includes(value)
}

/**
 * What one entry of a question's history records.
 *
 * The history is the question's own: a comment of the operator, a comment the
 * operator saved as an architectural decision, an explanation the model wrote,
 * the operator's instruction when the question is escalated into a session
 * run, and the record of an escalation into a card of its own.
 */
export type QuestionEntryKind = 'comment' | 'decision' | 'explanation' | 'instruction' | 'escalation'

/** Every question entry kind this build knows. */
export const ALL_QUESTION_ENTRY_KINDS: readonly QuestionEntryKind[] = ['comment', 'decision', 'explanation', 'instruction', 'escalation']

/**
 * Whether an unknown value names a question entry kind this build knows.
 * @param value - the value to read.
 * @returns true when the value is a known kind.
 */
export function isQuestionEntryKind(value: unknown): value is QuestionEntryKind {
  return typeof value === 'string' && (ALL_QUESTION_ENTRY_KINDS as readonly string[]).includes(value)
}

/**
 * Who wrote one entry of a question's history.
 *
 * `operator` is the person at the board and the only author whose comment or
 * decision marks the question as answered by a human; `model` is the work or
 * the reviewer; `board` is the Host's own record (an escalation, a carried
 * instruction) and the repair value for an entry whose author cannot be read —
 * an unknown author is never read as the person.
 */
export type QuestionEntryAuthor = 'operator' | 'model' | 'board'

/** Every question entry author this build knows. */
export const ALL_QUESTION_ENTRY_AUTHORS: readonly QuestionEntryAuthor[] = ['operator', 'model', 'board']

/**
 * Whether an unknown value names an author of a question entry this build knows.
 * @param value - the value to read.
 * @returns true when the value is a known author.
 */
export function isQuestionEntryAuthor(value: unknown): value is QuestionEntryAuthor {
  return typeof value === 'string' && (ALL_QUESTION_ENTRY_AUTHORS as readonly string[]).includes(value)
}

/**
 * One thing that was said about an open question.
 *
 * The entries are the ONE home of the question's history: they live on the
 * question, so they survive the compression of the card's run history and a
 * whole-card write, and a reader of the question sees who said what and when
 * without reading a session.
 */
export interface QuestionEntry {
  /** Stable id of the entry within its question. */
  id: string
  /** When the entry was written (ms epoch). */
  at: number
  /** What the entry records. */
  kind: QuestionEntryKind
  /** Who wrote it. */
  author: QuestionEntryAuthor
  /** The text of the entry. */
  text: string
  /** The card the entry points at (an escalation into a card of its own). */
  cardId?: string
  /** The run the entry points at (an explanation a run wrote). */
  executionId?: string
  /**
   * Whether this entry continues the text of the entry before it.
   *
   * A long answer is worth keeping whole, and a text limit says how much ONE
   * entry may hold: the head therefore becomes the entry that was asked for and
   * every further piece is appended as its own entry marked here. A reader who
   * wants the answer reads the run (`entryRunText`); the pieces are the storage,
   * never a second thing that was said.
   */
  continues?: boolean
  /**
   * What this entry carries when it is not a thing that was said.
   *
   * The board is the only writer of this mark: a question whose text does not fit
   * the limit keeps its head and moves the rest of it into the history, where the
   * pieces stand as the board's own entries. A reader therefore learns that the
   * text continues without anyone having to guess whose words these are, and an
   * escalated card is told the whole question (`questionFullText`).
   */
  carries?: 'question'
  /**
   * The explanation this entry links to, by the id of its head entry.
   *
   * The text of an explanation lives in its own entry and is read in the window
   * of the explanation; what a person ADDS to the comments is one line pointing
   * at it. This mark is what the line points to: the id of the head entry of
   * the explanation run, minted by the board and stable across reloads. A reader
   * resolves the id back to the run (`explanationRunById`); when the explanation
   * has since been taken away, the line stays as the comment it is.
   */
  linksExplanation?: string
}

/**
 * How many entries one question's history keeps at most.
 *
 * A history is not a text: the cap is a fixed counter, like the cap of the
 * card's questions, so it does not follow the configured text limits.
 */
export const CARD_QUESTION_ENTRIES_LIMIT = 100

/**
 * One question a run left for a human to decide.
 *
 * The questions live on the card rather than on the record that raised them:
 * a question accumulates across the runs of one card, it must not die with a
 * record that is deleted or cleared, and it has a life of its own — it can be
 * closed, and (later) escalated into a card of its own.
 */
export interface CardOpenQuestion {
  /** Stable id of the question within its card. */
  id: string
  /** The text of the question. */
  text: string
  /** When the question was raised (ms epoch). */
  raisedAt: number
  /**
   * The number of the question within its card (schema v20).
   *
   * It is minted once, it is never reused and it never changes, so the link a
   * reader writes down (`#<card number>/<question number>`) keeps pointing at
   * the same question for as long as the card lives.
   */
  number: number
  /** What the question asks of the reader (the model's advisory mark). */
  kind: QuestionKind
  /** What people and runs said about the question, oldest first. */
  entries: QuestionEntry[]
  /** The record that raised the question. */
  raisedByResultId?: string
  /** The state of the question. */
  status: 'open' | 'escalated' | 'resolved'
  /**
   * Who raised the question.
   *
   * `run` is the default: the work itself asked something. `review` means a
   * reviewer raised it — a non-critical remark of the review, which the board
   * keeps on the card exactly like a question of the work: a person can close
   * it and can escalate it into a card of its own, and the reviewer may not.
   */
  source?: 'run' | 'review'
  /** The card the question was escalated into. */
  escalatedCardId?: string
  /** When the question was closed (ms epoch). */
  resolvedAt?: number
}

/**
 * The number the next question of a card is minted from.
 *
 * A number is minted once and never reused, so the card remembers the one it
 * has not spent yet: the counter is the greater of what the card stored and
 * one past the highest number its questions carry. A card that never asked
 * anything and stores no counter has none — the first question it raises is
 * number one.
 * @param questions - the questions the card keeps.
 * @param stored - the counter values the card (or a snapshot of it) carries.
 * @returns the next number, or undefined when nothing was ever minted.
 */
export function nextQuestionNumber(
  questions: readonly CardOpenQuestion[] | undefined,
  stored: readonly (number | undefined)[] = [],
): number | undefined {
  const counters = stored.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1)
  const kept = questions ?? []
  if (counters.length === 0 && kept.length === 0) return undefined
  const floor = kept.reduce((max, question) => Math.max(max, question.number + 1), 1)
  return Math.max(1, floor, ...counters)
}

/**
 * One question as a writer states it: everything but the number, which the
 * card mints.
 */
export type NewOpenQuestion = Omit<CardOpenQuestion, 'number'>

/**
 * One thing a writer adds to the history of a question.
 *
 * The writer states WHAT was said and WHO said it; the id and the instant
 * belong to the board, so a caller never mints them and two entries written in
 * one action never share one.
 */
export interface NewQuestionEntry {
  /** What the entry records. */
  kind: QuestionEntryKind
  /** Who wrote it. */
  author: QuestionEntryAuthor
  /** The text of the entry. */
  text: string
  /** The card the entry points at (an escalation into a card of its own). */
  cardId?: string
  /** The run the entry points at (an explanation a run wrote). */
  executionId?: string
  /** What the entry carries when it is not a thing a person or a run said. */
  carries?: 'question'
  /** The explanation this entry links to, by the id of its head entry. */
  linksExplanation?: string
}

/**
 * Add one entry to the history of a question.
 *
 * The history is a bounded list, and a reader needs the NEWEST words: a
 * question that already holds the cap loses its oldest entry rather than the
 * one being written. A text that says nothing adds nothing, so the question is
 * returned exactly as it was.
 *
 * A text longer than the limit is NOT cut away. What the person or the run
 * wrote is worth more than one entry's length, so the text is split into pieces
 * the limit keeps (`splitTextByLimit`): the first piece becomes the entry that
 * was asked for and every further piece is appended after it marked as a
 * continuation. A reader who wants the answer reads the run back (`entryRunText`),
 * so the board stores within its limit and loses nothing.
 * @param question - the question the entry belongs to.
 * @param entry - what was said and who said it.
 * @param now - the clock instant (ms epoch) the entry is stamped with.
 * @param limit - the configured length limit of one entry's text.
 * @returns the question with the entry in its history.
 */
export function appendQuestionEntry(
  question: CardOpenQuestion,
  entry: NewQuestionEntry,
  now: number,
  limit: number = DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH,
): CardOpenQuestion {
  const body = entry.text.trim()
  if (body === '') return question
  const pieces = splitTextByLimit(body, limit)
  if (pieces.length === 0) return question
  const cardId = entry.cardId?.trim() ?? ''
  const executionId = entry.executionId?.trim() ?? ''
  const written: QuestionEntry[] = pieces.map((text, index) => {
    return {
      // The id is derived from the instant and the position, so two entries of
      // one write never share one and a reload derives the same ids.
      id: `question-entry-${String(now)}-${String(question.entries.length + index + 1)}`,
      at: now,
      kind: entry.kind,
      author: entry.author,
      text,
      ...(cardId === '' ? {} : { cardId }),
      ...(executionId === '' ? {} : { executionId }),
      ...(index === 0 ? {} : { continues: true }),
      // The mark of what an entry carries belongs to the head of its run: the
      // pieces after it are read back into it, not as a thing said of their own.
      ...(index === 0 && entry.carries !== undefined ? { carries: entry.carries } : {}),
      // The same for the explanation a link points at: one line links once.
      ...(index === 0 && entry.linksExplanation !== undefined ? { linksExplanation: entry.linksExplanation } : {}),
    }
  })
  const entries = [...question.entries, ...written]
  return {
    ...question,
    entries: entries.length > CARD_QUESTION_ENTRIES_LIMIT ? entries.slice(-CARD_QUESTION_ENTRIES_LIMIT) : entries,
  }
}

/**
 * The question text and the history entries that carry the rest of it.
 *
 * The one place the board decides what a question whose text does not fit the
 * limit looks like: its head stays the text of the question, and the rest goes
 * into the history of that same question as the board's own entries (marked
 * `carries: 'question'`, so neither a reader nor a surface that counts what was
 * said mistakes them for a comment of a person). A text the limit keeps whole
 * comes back with nothing to carry.
 *
 * Nothing of the text is rewritten here: the pieces are joined back by
 * `questionFullText`, which is what an escalated card and every brief quote.
 * @param text - the question text as it was written.
 * @param limit - the configured length limit of one question.
 * @returns the bounded text and the pieces that carry the rest, in order.
 */
export function carryQuestionText(text: string, limit: number): { text: string; carried: string[] } {
  const body = text.trim()
  if (body === '' || isDroppedTextLength(limit)) return { text: '', carried: [] }
  if (isUnlimitedTextLength(limit) || body.length <= limit) return { text: body, carried: [] }
  const [head = '', ...rest] = splitTextByLimit(body, limit)
  return { text: head, carried: rest }
}

/**
 * Whether an entry is the board's own carry of a question text.
 *
 * The pieces are the board's words about the question, not something a person
 * said: they never stand as the operator's position, never count as a thing that
 * was said, and never travel to an escalated card as a comment of theirs.
 * @param entry - the entry to read.
 * @returns true when the entry carries the rest of the question's own text.
 */
export function isCarriedQuestionText(entry: Pick<QuestionEntry, 'carries'>): boolean {
  return entry.carries === 'question'
}

/**
 * The whole text of a question, including what its history carries.
 *
 * A question that did not fit the limit keeps its head and carries the rest as
 * board entries; this is the text the reader of the card asked for, so the
 * escalation and every brief quote the question rather than its first piece. The
 * carry is read as a RUN (`questionEntryRuns`): a carried piece the entry limit
 * split again is still one passage of the question's own text.
 * @param question - the question to read.
 * @returns the question text with its carried pieces, oldest carry last.
 */
export function questionFullText(question: Pick<CardOpenQuestion, 'text' | 'entries'>): string {
  const carried = questionEntryRuns(question.entries)
    .filter(run => isCarriedQuestionText(run.entry))
    .map(run => run.text)
    .filter(entry => entry !== '')
  return [question.text, ...carried].filter(part => part !== '').join('\n')
}

/**
 * Whether the rest of a question's text lives in its history.
 *
 * The row of the card says so out loud rather than leaving the reader with a
 * text that simply stops: this is the one question the surface asks.
 * @param question - the question to read.
 * @returns true when the history carries a piece of the question's own text.
 */
export function questionCarriesText(question: Pick<CardOpenQuestion, 'entries'>): boolean {
  return question.entries.some(entry => isCarriedQuestionText(entry))
}

/**
 * The entries that continue the text of the entry at `index`.
 *
 * A split answer is one thing that was said, stored in pieces; this is the one
 * way to read it back. The run is the entry itself plus every following entry
 * marked as a continuation, so an entry list that never split reads as one
 * piece.
 * @param entries - the history of a question, oldest first.
 * @param index - the position of the entry whose run is wanted.
 * @returns the indices of the run, in order; empty when there is no entry.
 */
export function entryRunIndices(entries: readonly QuestionEntry[], index: number): number[] {
  if (index < 0 || index >= entries.length) return []
  const run = [index]
  for (let next = index + 1; next < entries.length; next += 1) {
    if (entries[next]?.continues !== true) break
    run.push(next)
  }
  return run
}

/**
 * The whole text of one entry, continuations joined back.
 * @param entries - the history of a question, oldest first.
 * @param index - the position of the entry whose text is wanted.
 * @returns the text of the entry as it was written.
 */
export function entryRunText(entries: readonly QuestionEntry[], index: number): string {
  return entryRunIndices(entries, index)
    .map(position => entries[position]?.text ?? '')
    .filter(part => part !== '')
    .join('\n')
}

/** One thing that was said about a question, however many entries hold it. */
export interface QuestionEntryRun {
  /** The head entry, the one a reader anchors the run to. */
  entry: QuestionEntry
  /** The whole text, the pieces joined back. */
  text: string
  /** The positions of the pieces in the history, head first. */
  indices: number[]
}

/**
 * The history of a question as the things that were said about it.
 *
 * A long answer is stored in pieces, and a reader counts answers, not pieces:
 * this is the list the card renders, one item per thing said, with its text
 * whole. An entry marked as a continuation is never its own item.
 * @param entries - the history of a question, oldest first.
 * @returns the runs of the history, oldest first.
 */
export function questionEntryRuns(entries: readonly QuestionEntry[]): QuestionEntryRun[] {
  const runs: QuestionEntryRun[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (entry === undefined) continue
    // A continuation belongs to the entry before it — unless it stands first,
    // where the head of its run is no longer on the card at all.
    if (entry.continues === true && index > 0) continue
    const indices = entryRunIndices(entries, index)
    runs.push({
      entry,
      text: indices.map(position => entries[position]?.text ?? '').filter(part => part !== '').join('\n'),
      indices,
    })
  }
  return runs
}

/**
 * The explanation a comment line points at, read back by its anchor.
 *
 * A link entry names the head entry of the explanation run it was added for;
 * this resolves the id to that run, whole and joined. An id that names no
 * explanation the question still carries (a run that never wrote one, or an
 * explanation since taken away) states nothing: the link then reads as the
 * plain comment line it stored.
 * @param entries - the history of a question, oldest first.
 * @param entryId - the id the link entry carries in `linksExplanation`.
 * @returns the explanation run the id names, or undefined when it names none.
 */
export function explanationRunById(entries: readonly QuestionEntry[], entryId: string | undefined): QuestionEntryRun | undefined {
  const anchor = entryId?.trim() ?? ''
  if (anchor === '') return undefined
  return questionEntryRuns(entries).find(run => run.entry.kind === 'explanation' && run.entry.id === anchor)
}

/**
 * One question a run states as it raises it.
 *
 * The text is what a reader sees; the kind is the run's own advisory mark. A
 * run that raises a question as plain text states no kind, and a question
 * without a kind waits for a decision.
 */
export interface RaisedQuestion {
  /** The text of the question. */
  text: string
  /** What the question asks of the reader. */
  kind?: QuestionKind
}

/**
 * Read the questions a run raised, however they were written.
 *
 * A question is stated either as its own text (the older form, which always
 * means a decision) or as an object that names the text and the kind. A value
 * of neither shape states nothing, and a kind this build does not know reads
 * as a decision: the repair pass of the ledger decides the same way.
 * @param value - the raised questions, as they arrived.
 * @returns the questions the run raised, in the order it raised them.
 */
export function normalizeRaisedQuestions(value: unknown): RaisedQuestion[] {
  if (!Array.isArray(value)) return []
  const raised: RaisedQuestion[] = []
  for (const entry of value) {
    if (typeof entry === 'string') {
      raised.push({ text: entry })
      continue
    }
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    if (typeof row.text !== 'string') continue
    raised.push({ text: row.text, ...(isQuestionKind(row.kind) ? { kind: row.kind } : {}) })
  }
  return raised
}

/**
 * How alike two question texts must read to be the one question.
 *
 * A card that goes round a second time - after a review, after an answer - tends
 * to report again what it already asked, in words slightly reshaped. An exact
 * text test catches only the copy, so the second ask lands on the card as a
 * second question: the person answers the same matter twice, and an escalation
 * of either copy opens a second card for it. The board therefore compares the
 * WORDS of the two texts rather than their characters.
 *
 * The number sits well above what two genuinely different questions of one card
 * share by chance (their subject words alone) and below what a reworded repeat
 * keeps (the whole vocabulary of the first ask). It is a fixed rule of the
 * board, like the counters of items, and it does not follow the configured text
 * lengths, which bound what is STORED and never what is read as the same.
 */
export const QUESTION_TEXT_SIMILARITY = 0.75

/**
 * How many words two texts must hold for their words to be weighed at all.
 *
 * A short text turns on a single word: "does the run need a report" and "does the
 * run need a reviewer" share almost all of theirs and ask about different things.
 * The overlap of words is evidence only where there are words enough to be
 * evidence, so below this count the board asks for the very same set of words,
 * which is the rule that never merges two different questions.
 */
export const QUESTION_TEXT_MIN_WORDS = 8

/** The words one question text is compared by, whatever its case and punctuation. */
function questionWords(text: string): Set<string> {
  return new Set(text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word !== ''))
}

/**
 * Whether two question texts state the one question.
 *
 * The measure is the overlap of the two sets of words (the Dice coefficient):
 * twice the shared words over their total. It ignores case, punctuation and the
 * order of the words, and it reads any language the same way, because it never
 * leans on one language's spelling. A text too short to carry evidence is matched
 * by its words alone, identical sets or nothing (`QUESTION_TEXT_MIN_WORDS`), and a
 * text of no words at all is matched by its characters.
 * @param left - one question text.
 * @param right - the other question text.
 * @returns true when the two ask about the same matter.
 */
export function isSameQuestionText(left: string, right: string): boolean {
  if (left.trim() === right.trim()) return true
  const words = questionWords(left)
  const other = questionWords(right)
  if (words.size === 0 || other.size === 0) return false
  if (words.size < QUESTION_TEXT_MIN_WORDS || other.size < QUESTION_TEXT_MIN_WORDS) {
    if (words.size !== other.size) return false
    for (const word of words) if (!other.has(word)) return false
    return true
  }
  let shared = 0
  for (const word of words) if (other.has(word)) shared += 1
  return (2 * shared) / (words.size + other.size) >= QUESTION_TEXT_SIMILARITY
}

/**
 * Add questions to a card, numbering them from the card's own counter.
 *
 * The numbering is the board's, not the writer's: a question takes the number
 * the card has not spent yet and the counter moves past it, so two questions
 * never share a number and a number is never handed out twice.
 * @param task - the card the questions are raised on.
 * @param added - the questions to add, in the order they were raised.
 * @returns the questions of the card and the counter after them.
 */
export function appendOpenQuestions(
  task: Pick<TaskRecord, 'openQuestions' | 'questionNextNumber'>,
  added: readonly NewOpenQuestion[],
): { openQuestions: CardOpenQuestion[]; questionNextNumber: number } {
  const openQuestions = [...(task.openQuestions ?? [])]
  let next = nextQuestionNumber(openQuestions, [task.questionNextNumber]) ?? 1
  for (const question of added) {
    openQuestions.push({ ...question, number: next })
    next += 1
  }
  return { openQuestions, questionNextNumber: next }
}

/**
 * Repair the history one question carries.
 *
 * Only a readable entry survives: a non-blank text, an id the entry states or a
 * derived one that stays the same between two loads of the same document. An
 * entry of a kind this build does not know reads as a comment, and an entry
 * whose author cannot be read belongs to the board — an unknown author is never
 * taken for the person whose comment marks the question as decided.
 *
 * The repair does NOT re-cut a stored text. The configured limit bounds what the
 * board WRITES; what is already in the ledger is history, and lowering a limit
 * must not destroy what a person and a run already said (the settings window
 * promises the stored history is not cut). Only the reading of a limit that says
 * the text is not stored at all takes a stored entry away, and the mark of an
 * entry that continues the one before it survives so a long answer stays one
 * answer.
 * @param value - the persisted entries.
 * @param limit - the configured length limit of one entry's text.
 * @returns the repaired history, oldest first, capped in count.
 */
function normalizeQuestionEntries(value: unknown, limit: number): QuestionEntry[] {
  if (!Array.isArray(value)) return []
  const entries: QuestionEntry[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    if (typeof row.text !== 'string') continue
    const text = keepStoredText(row.text.trim(), limit)
    if (text === undefined || text === '') continue
    const at = typeof row.at === 'number' && Number.isFinite(row.at) ? row.at : 0
    const id = typeof row.id === 'string' && row.id.trim() !== ''
      ? row.id.trim()
      : `question-entry-${String(at)}-${String(entries.length + 1)}`
    if (seen.has(id)) continue
    seen.add(id)
    const cardId = typeof row.cardId === 'string' && row.cardId.trim() !== '' ? row.cardId.trim() : undefined
    const executionId = typeof row.executionId === 'string' && row.executionId.trim() !== '' ? row.executionId.trim() : undefined
    entries.push({
      id,
      at,
      kind: isQuestionEntryKind(row.kind) ? row.kind : 'comment',
      author: isQuestionEntryAuthor(row.author) ? row.author : 'board',
      text,
      ...(cardId === undefined ? {} : { cardId }),
      ...(executionId === undefined ? {} : { executionId }),
      ...(row.continues === true ? { continues: true } : {}),
      ...(row.carries === 'question' ? { carries: 'question' as const } : {}),
      ...(typeof row.linksExplanation === 'string' && row.linksExplanation.trim() !== ''
        ? { linksExplanation: row.linksExplanation.trim() }
        : {}),
    })
    if (entries.length >= CARD_QUESTION_ENTRIES_LIMIT) break
  }
  return entries
}

/**
 * A text the ledger already holds, read under a limit that only writes.
 *
 * The stored word is kept whole; the one reading that takes it away is the limit
 * that says this text is not stored at all.
 * @param text - the stored text, trimmed.
 * @param limit - the configured length limit.
 * @returns the stored text, or undefined when the text is not stored at all.
 */
function keepStoredText(text: string, limit: number): string | undefined {
  return isDroppedTextLength(limit) ? undefined : text
}

/**
 * Number the repaired questions of one card.
 *
 * A question that states a usable number keeps it (the first one to state it
 * wins, like every other list repair of the board); the rest are numbered in
 * the order they were RAISED, after the highest number in use. The pass is
 * what numbers the questions of a card written before the number existed, and
 * it is idempotent: a numbered card reads back exactly as it was.
 * @param pending - the repaired questions with the number each one states.
 * @returns the questions, every one of them numbered.
 */
function numberQuestions(pending: readonly { question: NewOpenQuestion; number: number | undefined }[]): CardOpenQuestion[] {
  const taken = new Set<number>()
  const chosen: (number | undefined)[] = pending.map(item => {
    if (item.number === undefined || taken.has(item.number)) return undefined
    taken.add(item.number)
    return item.number
  })
  let next = taken.size === 0 ? 1 : Math.max(...taken) + 1
  const unnumbered = pending
    .map((_, index) => index)
    .filter(index => chosen[index] === undefined)
    .sort((left, right) => (pending[left]?.question.raisedAt ?? 0) - (pending[right]?.question.raisedAt ?? 0) || left - right)
  for (const index of unnumbered) {
    chosen[index] = next
    next += 1
  }
  return pending.map((item, index) => ({ ...item.question, number: chosen[index] ?? 1 }))
}

/**
 * Repair the open questions one card carries.
 *
 * The list follows the rules of the card's other lists: blank text is
 * dropped, repeats are dropped (the first one wins), and the list itself is
 * capped. A question without a usable text loses ITSELF: the card that carries
 * it survives. A stored text is bounded by no limit here (the settings window
 * promises the stored history is not cut): what the board's own limit means is
 * decided where a question is WRITTEN, by `carryQuestionText`, which moves the
 * rest of a long text into that question's history rather than dropping it.
 *
 * A question without a usable id keeps a derived one, so it stays addressable
 * — the derivation is stable, so the id does not change between two loads of
 * the same document. A question without a number is numbered in the order the
 * questions were raised (see {@link numberQuestions}), and its kind and its
 * history are repaired entry by entry (see {@link normalizeQuestionEntries}).
 * @param value - the persisted list.
 * @param limit - the configured length limit of one question, read here only for
 * the value that says this text is not stored at all; the same limit bounds what
 * the board writes into one history entry.
 * @returns the repaired questions, or undefined when none survive.
 */
export function normalizeOpenQuestions(value: unknown, limit: number = DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH): CardOpenQuestion[] | undefined {
  if (!Array.isArray(value)) return undefined
  const pending: { question: NewOpenQuestion; number: number | undefined }[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    if (typeof row.text !== 'string') continue
    // The text of a stored question is kept whole (see `normalizeQuestionEntries`
    // for the same rule on an entry): the limit bounds what the board WRITES, and
    // a question whose text did not fit it carries its rest in its own history.
    const text = keepStoredText(row.text.trim(), limit)
    if (text === undefined || text === '' || seen.has(text)) continue
    seen.add(text)
    const raisedAt = typeof row.raisedAt === 'number' && Number.isFinite(row.raisedAt) ? row.raisedAt : 0
    const id = typeof row.id === 'string' && row.id.trim() !== ''
      ? row.id.trim()
      : `open-question-${String(raisedAt)}-${String(pending.length + 1)}`
    const status = row.status === 'escalated' || row.status === 'resolved' ? row.status : 'open'
    const raisedByResultId = typeof row.raisedByResultId === 'string' && row.raisedByResultId.trim() !== ''
      ? row.raisedByResultId.trim()
      : undefined
    const escalatedCardId = typeof row.escalatedCardId === 'string' && row.escalatedCardId.trim() !== ''
      ? row.escalatedCardId.trim()
      : undefined
    const resolvedAt = typeof row.resolvedAt === 'number' && Number.isFinite(row.resolvedAt) ? row.resolvedAt : undefined
    const source = row.source === 'review' ? 'review' : undefined
    const number = typeof row.number === 'number' && Number.isInteger(row.number) && row.number >= 1 ? row.number : undefined
    pending.push({
      number,
      question: {
        id,
        raisedAt,
        text,
        kind: isQuestionKind(row.kind) ? row.kind : 'decision',
        entries: normalizeQuestionEntries(row.entries, limit),
        status,
        ...(raisedByResultId === undefined ? {} : { raisedByResultId }),
        ...(escalatedCardId === undefined ? {} : { escalatedCardId }),
        ...(resolvedAt === undefined ? {} : { resolvedAt }),
        ...(source === undefined ? {} : { source }),
      },
    })
    if (pending.length >= CARD_OPEN_QUESTIONS_LIMIT) break
  }
  return pending.length === 0 ? undefined : numberQuestions(pending)
}

/**
 * The outcome a reader sees for one record.
 *
 * A record that carries a short outcome shows it. A record written before the
 * short outcome existed shows the first line of its full report instead, so
 * the visible part of a record is never empty.
 * @param record - the record to read.
 * @returns the visible outcome, or undefined when the record says nothing.
 */
export function runResultOutcome(record: Pick<RunResultRecord, 'result' | 'summary'>): string | undefined {
  const result = record.result?.trim()
  if (result !== undefined && result !== '') return result
  const summary = record.summary?.trim()
  if (summary === undefined || summary === '') return undefined
  const firstLine = summary.split('\n').find(line => line.trim() !== '')
  const trimmed = firstLine?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
}

/**
 * One real execution attempt: the run's own id, the dsh session that ran it
 * (filled once the session is created), and the settled outcome once the
 * session's turn ended.
 */
export interface ExecutionRecord {
  /** Execution attempt id (uuid). */
  id: string
  /** The dsh session that ran this attempt; absent until creation resolves. */
  sessionId: string | undefined
  /** When the run started (ms epoch). */
  startedAt: number
  /** When the run settled; absent while still running. */
  endedAt: number | undefined
  /** Outcome once settled. */
  result: ExecutionOutcome | undefined
  /**
   * Human failure text when the run failed (prompt rejection or agent error).
   * Only a failure writes it: an external run's success conclusion rides
   * {@link ExecutionRecord.summary}.
   */
  error: string | undefined
  /** Stable machine-readable failure code a provider reported with the verdict. */
  errorCode?: string
  /** One line telling the caller whether and how to retry a failed external run. */
  retryHint?: string
  /**
   * Session id of the DSH session that issued the run/rerun action (issue #6
   * audit origin). Client-asserted, not a trust boundary; absent when the run
   * was triggered by cron (source unknown).
   *
   * On an EXTERNAL record (issue #1826) this names the agent that completed the
   * work outside the Host instead, which is what makes the history readable.
   */
  initiatedBy?: string
  /**
   * True when this outcome was recorded from outside the Host by
   * `record-external-outcome` rather than observed from a DSH session
   * (issue #1826).
   *
   * The board never manufactures one of these itself: every Host-side path
   * (`run`, `settle`, cascade folding, restart recovery) writes an execution
   * without it, so `external` is the single field separating work this Host ran
   * from work an outside agent reported. Such a record never carries a
   * `sessionId` and never claims a verdict the Host observed.
   */
  external?: boolean
  /**
   * Rework instructions this execution carries as extra input: a reviewer sent
   * the previous run back, so the card re-ran in the same session with these
   * instructions instead of having its frozen content rewritten. Absent on
   * every ordinary run.
   */
  rework?: ExecutionRework
  /**
   * The open question this run answers, when it is a continuation rather than a
   * run of the card's own work.
   *
   * The block is what makes the board treat the run as an answer: it is exempt
   * from the report request, it never becomes the card's own outcome, and a
   * card whose answer could not be delivered returns quietly to the column it
   * stood in. Absent on every ordinary run.
   */
  continuation?: ExecutionQuestionContinuation
  /** Freeze instant captured from the card snapshot when the run opened. */
  frozenAt?: number
  /** Freeze source session captured from the card snapshot when the run opened. */
  frozenBy?: string
  /**
   * The prompt this execution was opened with, captured at run start. The
   * card's prompt stays editable between runs; this snapshot — not the live
   * field — is the record of what actually ran. Absent on executions recorded
   * before snapshots were introduced.
   */
  promptSnapshot?: string
  /** Title captured alongside {@link promptSnapshot} when the run opened. */
  titleSnapshot?: string
  /**
   * The assembled prompt this run was actually given, captured when the run
   * opened.
   *
   * The card's own prompt is only one section of what a run receives: the
   * board adds the isolation note, the launch context and the work-report
   * instruction. This field is the whole of it, and the run result the model
   * writes carries a bounded copy of it — the Host writes that copy, so the
   * model spends no tokens on an echo of its own prompt.
   *
   * Absent on executions recorded before the assembled prompt was captured.
   */
  assembledPrompt?: string
  /**
   * Cascade run group shared by the parent execution and every descendant
   * execution one run request opened. Absent on a plain single-task run.
   */
  runGroupId?: string
  /**
   * A cascade parent's own session outcome, recorded as soon as its own turn
   * settles and held while its subtask executions finish. The execution stays
   * open (no `endedAt`) until the last child settles; the Host monitor skips
   * an execution whose own outcome is already recorded.
   */
  ownResult?: ExecutionOutcome
  /** Human failure text that arrived with {@link ownResult}. */
  ownError?: string
  /**
   * What this run left behind: the text of its last assistant message, taken
   * when the settlement read the session and recorded with the verdict.
   *
   * Absent — never an empty string — when the session could not be read or
   * carried no assistant prose, so "recorded nothing" stays distinguishable
   * from "produced nothing". Settling never fails over it: a summary is
   * informational, and every field above is what the board decides with.
   */
  summary?: ExecutionSummary
}

/**
 * Maximum number of execution records retained per task. Older settled runs
 * are trimmed when a new execution starts so per-action ledger cost stays
 * bounded regardless of how often a task ran before.
 */
export const EXECUTION_HISTORY_LIMIT = 20

/**
 * Trim an execution list to at most {@link EXECUTION_HISTORY_LIMIT} records,
 * most recent last. A running (unsettled) execution is never trimmed: the
 * Host monitor and restart recovery depend on the active record, and a task
 * cannot start a new run while one is still open.
 */
export function retainRecentExecutions(executions: readonly ExecutionRecord[]): ExecutionRecord[] {
  if (executions.length <= EXECUTION_HISTORY_LIMIT) return [...executions]
  const open = executions.filter(execution => execution.endedAt === undefined)
  const settled = executions.filter(execution => execution.endedAt !== undefined)
  const keepSettled = Math.max(EXECUTION_HISTORY_LIMIT - open.length, 0)
  return [...settled.slice(Math.max(settled.length - keepSettled, 0)), ...open]
}

/**
 * How a rule produces its triggers: a recurring cron rule, or one single
 * planned instant. The distinction is stored rather than inferred so a
 * one-shot is never represented as a date-restricted cron expression.
 */
export type ScheduleMode = 'cron' | 'once'

/**
 * Why a due occurrence produced no run, or why a rule stopped on its own.
 *
 * These are stable codes, not display text: the board renders them through its
 * locale dictionary, so the ledger never carries a translated string.
 */
export type ScheduleStopReason =
  /** The single planned instant produced its run. */
  | 'fired'
  /** The recurring rule reached its run budget. */
  | 'limit'
  /** The plan has no reachable instant any more (an impossible cron). */
  | 'no-target'
  /** The instant passed while the board was not running through it. */
  | 'missed'
  /** The task already had an open execution, so this occurrence was skipped. */
  | 'busy'
  /** An above-default permission was still unconfirmed, so this occurrence was skipped. */
  | 'permission'
  /**
   * A scheduled launch failed before any session existed, so the occurrence
   * created no execution and its run was refunded rather than spent.
   */
  | 'launch-failed'

/** Every stop reason this build understands; the repair and wire gates share it. */
export const SCHEDULE_STOP_REASONS: readonly ScheduleStopReason[] = [
  'fired', 'limit', 'no-target', 'missed', 'busy', 'permission', 'launch-failed',
]

/**
 * A scheduled-run rule attached to a task. The Host scheduler triggers the
 * task when `nextRunAt` is due and persists the rule in the Host ledger.
 *
 * A rule is either `cron` (the historical shape: a 5-field expression with an
 * explicit IANA zone, optionally capped by `maxRuns`) or `once` (one planned
 * instant, `at`, with an implicit budget of one run). Both modes count the
 * executions the scheduler actually started in `runCount`; a rule that reaches
 * its budget stops itself in the ledger (`enabled: false` + `endedReason`)
 * instead of relying on the execution agent to disable it.
 */
export interface ScheduleRule {
  /** Whether the schedule is armed. */
  enabled: boolean
  /**
   * Which kind of plan this rule carries. A rule loaded from a ledger written
   * before the field existed normalizes to `cron` (its `cron` is the plan).
   */
  mode: ScheduleMode
  /**
   * 5-field cron expression: `minute hour day month weekday`. Present on a `cron` rule and
   * absent on a `once` rule.
   */
  cron?: string
  /**
   * The instant a `once` rule executes (ms epoch). Kept after the run so the
   * detail view can still show the planned time once the rule has ended.
   */
  at?: number
  /**
   * IANA zone the wall clock is read in (issue #1722). Absent means the
   * Host process zone, which is what a rule written before zones were
   * persisted keeps using; the Host stamps its own zone at ledger migration so
   * a later `TZ` change cannot silently move an existing rule.
   */
  timeZone?: string
  /** Next due instant (ms epoch); maintained by the scheduler/controller. */
  nextRunAt: number | undefined
  /** Instant of the latest scheduled trigger (ms epoch). */
  lastTriggeredAt: number | undefined
  /**
   * Scheduled executions the Host has created under this rule. This is the
   * run budget's counter: it counts executions that were successfully opened
   * (whatever their later outcome), never completions, and a manual run never
   * touches it. A skipped occurrence (busy / permission / missed / no target)
   * creates no execution and therefore consumes nothing.
   */
  runCount: number
  /**
   * Maximum scheduled executions for a `cron` rule; absent means unlimited
   * (the historical behavior). A `once` rule has an implicit budget of one and
   * stores no `maxRuns`.
   */
  maxRuns?: number
  /** Instant the rule stopped itself (ms epoch); absent while it may still fire. */
  endedAt?: number
  /** Why the rule stopped itself; present with `endedAt`. */
  endedReason?: ScheduleStopReason
  /** Instant of the latest occurrence that produced no run. */
  skippedAt?: number
  /** Why that occurrence produced no run; present with `skippedAt`. */
  skippedReason?: ScheduleStopReason
}

/**
 * The rule's total run budget: one for a one-shot, the stored cap for a
 * recurring rule, and undefined when the rule is unlimited.
 * @param rule - the schedule rule.
 * @returns the budget, or undefined for an uncapped rule.
 */
export function scheduleRunBudget(rule: ScheduleRule): number | undefined {
  if (rule.mode === 'once') return 1
  return rule.maxRuns
}

/**
 * Whether a rule has no runs left. The scheduler refuses to open another
 * execution for an exhausted rule, which is what makes the budget terminal
 * regardless of restarts or repeated timer fires.
 * @param rule - the schedule rule.
 * @returns true when the run budget is spent.
 */
export function scheduleExhausted(rule: ScheduleRule): boolean {
  const budget = scheduleRunBudget(rule)
  return budget !== undefined && rule.runCount >= budget
}

/**
 * The instant a rule plans to fire next, for display, whatever its mode: the
 * planned `at` of a one-shot, or the stored `nextRunAt` of a recurring rule.
 * @param rule - the schedule rule.
 * @returns the planned instant, or undefined when the rule carries none.
 */
export function schedulePlannedAt(rule: ScheduleRule): number | undefined {
  if (rule.mode === 'once') return rule.at
  return rule.nextRunAt
}

/**
 * Frozen context snapshot carried by a continuation card (issue #4): the
 * goal/progress/next text (already sanitized by the freeze gates) plus the
 * freeze instant and the redaction warning flag.
 */
export interface TaskFreeze extends FreezeSnapshot {
  /** When the snapshot was frozen (ms epoch, stamped by the create/update use case). */
  frozenAt: number
  /** True when the freeze gates redacted sensitive patterns out of the text. */
  redacted?: boolean
  /**
   * Session id of the DSH session that authored the frozen snapshot (issue #6
   * provenance): stamped by the Host ledger from the create/update action's
   * initiator, or kept from the wire payload when no initiator was asserted.
   */
  frozenBy?: string
}

/**
 * Who takes a card's test or review stage: the board or the operator.
 *
 * - `auto`: the board moves the card into the stage itself when a run succeeds.
 * - `manual`: the operator moves it into the stage by hand.
 */
/** Every gate mode this build understands. */
export const GATE_MODES: readonly GateMode[] = ['auto', 'manual']

/**
 * The mode a card that declares none falls back to: the operator moves the
 * card into the stage by hand.
 *
 * The value lives with the phase rules, which answer "who takes this stage";
 * it is re-exported here because the card record is where the mode is read.
 */
export { DEFAULT_GATE_MODE } from './card-phase.ts'

/** Whether an unknown value names a gate mode this build knows. */
export function isGateMode(value: unknown): value is GateMode {
  return typeof value === 'string' && (GATE_MODES as readonly string[]).includes(value)
}

/**
 * The gate mode (`auto` / `manual`) and the level of a card's review
 * (`manual` / `light` / `standard` / `full`) — re-exported here because the
 * card record is where both are read; the rules themselves live with the
 * review gate (see `core/review-level.ts`).
 */
export { DEFAULT_REVIEW_LEVEL, REVIEW_LEVELS, gateModeFromReviewLevel, isReviewLevel, normalizeReviewLevel, reviewIsAutomatic, reviewLevelFromGateMode, reviewLevelOf, type GateMode, type ReviewLevel } from './review-level.ts'

/**
 * Repair a persisted gate mode: only a known mode survives, so a hand-edited
 * ledger degrades to "the operator moves it" instead of carrying a value no
 * rule can read.
 */
export function normalizeGateMode(value: unknown): GateMode | undefined {
  return isGateMode(value) ? value : undefined
}

/**
 * One task label (issue #1521). The name is the badge and the tag-filter key;
 * the optional prompt line rides the execution prompt, so a label may be
 * display-only (no prefix) or carry an instruction (business-line routing,
 * output directory, house style) that every run of the task inherits.
 */
export interface TaskTag {
  /** Display name; trimmed, non-empty, unique within the task. */
  name: string
  /**
   * Prompt line injected into the instruction block of the execution prompt. Absent (or blank
   * after trimming) keeps the tag display-only: it never touches the prompt,
   * so a label with no prefix has zero execution side effects.
   */
  promptPrefix?: string
}

/** Maximum number of tags carried by one task. */
export const TASK_TAG_LIMIT = 8

/**
 * How a parent card passes its labels down to the subtasks created under it.
 *
 * - `all`: every label of the parent is copied onto the subtask.
 * - `prompt`: only the labels that carry a prompt line are copied, because
 *   only those change what the run does.
 * - `none`: nothing is copied; the subtask keeps its own labels only.
 *
 * The mode lives on the PARENT card and is absent on a card that never
 * declared one, which reads as `none`: a card written before the field
 * existed keeps its children exactly as they were.
 */
export type TagInheritanceMode = 'all' | 'prompt' | 'none'

/** Every inheritance mode this build understands. */
export const TAG_INHERITANCE_MODES: readonly TagInheritanceMode[] = ['all', 'prompt', 'none']

/** The mode a card that declares none falls back to. */
export const DEFAULT_TAG_INHERITANCE_MODE: TagInheritanceMode = 'none'

/** Whether an unknown value names an inheritance mode this build knows. */
export function isTagInheritanceMode(value: unknown): value is TagInheritanceMode {
  return typeof value === 'string' && (TAG_INHERITANCE_MODES as readonly string[]).includes(value)
}

/**
 * Repair a persisted inheritance mode: only a known mode survives, so a
 * hand-edited ledger degrades to "inherit nothing" instead of carrying a
 * value no rule can read.
 */
export function normalizeTagInheritanceMode(value: unknown): TagInheritanceMode | undefined {
  return isTagInheritanceMode(value) ? value : undefined
}
/** Maximum length of a tag name. */
export const TAG_NAME_MAX_LENGTH = 32
/** Maximum length of a tag's injected prompt line. */
export const TAG_PROMPT_MAX_LENGTH = 200

/** Whether an unknown value is a well-formed tag (strict: the wire gate). */
export function isTaskTag(value: unknown): value is TaskTag {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const tag = value as Record<string, unknown>
  if (Object.keys(tag).some(key => key !== 'name' && key !== 'promptPrefix')) return false
  if (typeof tag.name !== 'string') return false
  const name = tag.name.trim()
  if (name === '' || name.length > TAG_NAME_MAX_LENGTH) return false
  if (tag.promptPrefix !== undefined && typeof tag.promptPrefix !== 'string') return false
  return tag.promptPrefix === undefined || (tag.promptPrefix as string).trim().length <= TAG_PROMPT_MAX_LENGTH
}

/**
 * Whether an unknown value is a well-formed tag list (strict: the wire gate).
 * An empty list is rejected — clearing tags is expressed by omitting the field
 * (create) or by an explicit null (update), never by an empty array.
 */
export function isTaskTagList(value: unknown): value is TaskTag[] {
  return Array.isArray(value) && value.length > 0 && value.length <= TASK_TAG_LIMIT && value.every(isTaskTag)
}

/**
 * Repair a persisted tag list: keep the well-formed entries, trim, drop
 * blanks and repeats, cap the count, and collapse a blank prompt line to
 * "display-only". Returns undefined when nothing usable remains, so the caller
 * clears the field instead of storing an empty array.
 */
export function normalizeTags(value: unknown): TaskTag[] | undefined {
  if (!Array.isArray(value)) return undefined
  const tags: TaskTag[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    if (typeof row.name !== 'string') continue
    const name = row.name.trim()
    if (name === '' || name.length > TAG_NAME_MAX_LENGTH || seen.has(name)) continue
    const raw = typeof row.promptPrefix === 'string' ? row.promptPrefix.trim() : ''
    const promptPrefix = raw === '' ? undefined : raw.slice(0, TAG_PROMPT_MAX_LENGTH)
    seen.add(name)
    tags.push(promptPrefix === undefined ? { name } : { name, promptPrefix })
    if (tags.length >= TASK_TAG_LIMIT) break
  }
  return tags.length === 0 ? undefined : tags
}

/**
 * Stable palette slot (0..5) for a tag name. The same label always lands on the
 * same tone, so a badge needs no stored colour and two tasks sharing a label
 * cannot disagree about it.
 */
export function tagTone(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return hash % 6
}

/**
 * Union of the labels already carried by `tasks`, first occurrence wins (the
 * oldest task's hint is the one offered). Feeds the editor's name datalist and
 * the board's tag filter, so a label defined once can be reused everywhere.
 */
export function collectKnownTags(tasks: readonly TaskRecord[]): TaskTag[] {
  const known: TaskTag[] = []
  const seen = new Set<string>()
  for (const task of tasks) {
    for (const tag of task.tags ?? []) {
      if (seen.has(tag.name)) continue
      seen.add(tag.name)
      known.push(tag)
    }
  }
  return known
}

/**
 * What the board's own test run found on a card.
 *
 * The record is written by the Host after the board ran the test script in a
 * temporary checkout and read the report the script left behind. Every field
 * is optional: a run that never started, a run that timed out and a run whose
 * report was missing all leave a record that says what is known and nothing
 * more.
 */
export interface CardTestResult {
  /** How the run ended. */
  outcome: TestOutcome
  /** The command the board ran. */
  command?: string
  /** The exit code the script ended with, when it ended at all. */
  exitCode?: number
  /** How long the run took, in milliseconds. */
  durationMs?: number
  /** The checks of the report, when a report was received. */
  checks?: TestCheck[]
  /**
   * The checks a person accepted as they are.
   *
   * The list is written when a person presses "Accept" on a card whose test
   * was red: the red checks are what the person looked at and took as they
   * are, so the card keeps them next to the mark that says so.
   */
  acceptedChecks?: TestCheck[]
  /** The tail of the script's output, bounded. */
  outputTail?: string
  /** The commit the test ran on. */
  commit?: string
  /** Which attempt this was. */
  attempt?: number
  /** Whether a person accepted this result as it is. */
  acceptedByHuman?: boolean
  /** Why the run could not conclude, when it could not. */
  error?: string
  /** When the run ended. */
  ranAt?: number
}

/**
 * How many results of the board's own test a card keeps in its archive.
 *
 * The archive is history, not a queue: the newest verdicts are the ones a
 * person reads, so when the bound is reached the OLDEST entries fall off.
 * The number follows the review history cap: one card explains a handful of
 * rounds, not an unbounded scroll.
 */
export const MAX_TEST_HISTORY = 8

/**
 * The identity of one test result on a card.
 *
 * The attempt number is what tells two board tests of one card apart — it is
 * minted by `runBoardTest` and never reused. A record without an attempt (a
 * conclusion the board wrote outside a scripted run) is identified by when it
 * ended and what it said.
 *
 * @param result - the record to key.
 * @returns the identity string.
 */
export function testResultKey(result: CardTestResult): string {
  return result.attempt !== undefined
    ? `attempt:${String(result.attempt)}`
    : `ranAt:${String(result.ranAt ?? '')}|${result.outcome}`
}

/**
 * Archive one board-test result on the card's test history.
 *
 * A result whose key the archive already holds is REPLACED, not repeated: the
 * same attempt re-archived with a human acceptance stamp updates its entry
 * instead of growing a second row. The archive is bounded at
 * {@link MAX_TEST_HISTORY}, oldest entries first.
 *
 * @param history - the archive as the card holds it, when it has one.
 * @param result - the record to keep.
 * @returns the new archive, oldest first.
 */
export function appendTestHistory(
  history: readonly CardTestResult[] | undefined,
  result: CardTestResult,
): CardTestResult[] {
  const kept = [...(history ?? [])]
  const key = testResultKey(result)
  const at = kept.findIndex(entry => testResultKey(entry) === key)
  // A re-archived result takes the PLACE of the entry it re-states: the order
  // of the archive is the order the runs happened in, not the order the
  // rewrites happened in.
  if (at === -1) kept.push(result)
  else kept[at] = result
  return kept.length > MAX_TEST_HISTORY ? kept.slice(kept.length - MAX_TEST_HISTORY) : kept
}

/**
 * The archived test results the card shows below its current verdict.
 *
 * The current verdict is never repeated here: the card shows it as its own
 * row already. Once a new run has cleared the verdict, the whole archive
 * reads, newest first — the fallen report a person sent to rework stays on
 * the card exactly as the passed one does.
 *
 * @param task - the card to read.
 * @returns the archived results, newest first, without the current verdict.
 */
export function archivedTestResults(task: TaskRecord): CardTestResult[] {
  const history = task.testHistory ?? []
  if (task.testResult === undefined) return [...history].reverse()
  const key = testResultKey(task.testResult)
  return history.filter(entry => testResultKey(entry) !== key).reverse()
}

/** One task on the board. */
export interface TaskRecord {
  /** Stable task id (uuid). */
  id: string
  /** Short display title. */
  title: string
  /** Longer human description shown in the detail view. */
  description: string
  /** The prompt sent to dsh when this task is executed. */
  prompt: string
  /**
   * What a correct outcome of this card looks like, written by the person who
   * created it. The Host hands this text to the running model, so the run can
   * judge its own work against it and check that every requirement of the
   * card is met before it finishes. Absent on every card written before the
   * field existed: such a card runs exactly as it did.
   */
  expectedResult?: string
  /**
   * Whether the run of this card is asked to write down what it produced.
   * `true` adds a report section to the prompt; `false` states explicitly that
   * no report is wanted; absent (the field did not exist when the card was
   * written) keeps the prompt exactly as it was.
   */
  reportResults?: boolean
  /**
   * Whether this card's work has to be tested before it counts as finished.
   * `true` says the card needs the Test stage, `false` says explicitly that it
   * does not, and an absent field (a card written before the gate existed)
   * says nothing about it.
   */
  needTest?: boolean
  /**
   * Who takes the Test stage of this card: `auto` (the board moves the card
   * into the Test column itself when a run succeeds) or `manual` (the operator
   * moves it by hand). Absent means `manual`.
   *
   * LEGACY: this pair of fields (`needTest` and `needTestMode`) is what the
   * card's test gate was written as before the gate became the single field
   * {@link TaskRecord.testMode}. They are still read (the migration of the old
   * cards is built on them) and are kept in step with the new field, so a card
   * written before the change and a card written after it mean the same thing.
   */
  needTestMode?: GateMode
  /**
   * How the board takes this card's test stage: `off` (no test stage at all),
   * `manual` (the board runs the test script and the card waits for a person)
   * or `auto` (the board runs the test script and may spend automatic fixes on
   * a red test).
   *
   * This is the card's own gate; the test SCRIPT and the path of its report
   * belong to the board (the deployment's configuration), so a card cannot
   * change them.
   *
   * Absent on a card written before the field existed: such a card is migrated
   * when the ledger is read (see `core/test-gate.ts`), and keeps the gate it
   * was written with.
   */
  testMode?: TestMode
  /**
   * How many automatic fixes this card may spend on a red test (0..20).
   *
   * The number is meaningful only in the `auto` mode: the other modes carry
   * none. Absent means the card has not spent one yet — the automatic mode
   * starts with none.
   */
  testAutoFix?: number
  /**
   * How many automatic fixes this card has already spent on a red test, IN A
   * ROW.
   *
   * The counter belongs to the card and not to the test result: the result of a
   * run belongs to the work that run judged, and a new run clears it, while
   * the counter has to survive the runs the board spends on a red test.
   *
   * A person who sends the card back to work resets it: the fixes a person
   * ordered are not the fixes the board may spend by itself.
   *
   * Absent means the card has spent none yet.
   */
  testAutoFixSpent?: number
  /**
   * Which attempt of the board's own test this card is on.
   *
   * The number counts the test runs of this card: the first test of a card is
   * attempt one, and every later test raises it. It lives on the card for the
   * same reason the counter of spent fixes does — a run of the card clears the
   * test result, and the attempt the card is on must not be forgotten by that.
   */
  testAttempt?: number
  /**
   * Whether the board's own test script is running on this card right now.
   *
   * The flag is what tells a card that waits for a person apart from a card
   * the board is still testing: while the script runs, nobody is waited for,
   * and the moves of a person are not offered.
   */
  testRunning?: boolean
  /**
   * Whether a person confirmed the test stage of this card.
   *
   * A card without isolation has no merge and no synchronization: the test
   * stage is the last thing it goes through, and in the manual mode only a
   * person may close it. The mark is what says the stage is behind the card,
   * so the column of the card does not open the test stage again by itself.
   */
  testConfirmed?: boolean
  /**
   * What the board's own test run found on this card.
   *
   * The record is written by the Host when the board ran the test script and
   * read its report: the outcome, the command, the exit code, the duration,
   * the checks of the report, the tail of the script's output, the commit the
   * test ran on and the number of the attempt.
   *
   * Additive and absent on every card written before the field existed.
   */
  testResult?: CardTestResult
  /**
   * The archive of what the board's own test runs found on this card.
   *
   * The current verdict belongs to the work it judged and a fresh run clears
   * it; this archive belongs to the CARD: every result the board writes is
   * archived here, and neither a status change nor a new run throws it away.
   * That is how a card sent back to work keeps saying what its last test
   * found, and how a passed card keeps the fallen runs before it. Oldest
   * first, bounded at {@link MAX_TEST_HISTORY}; the entry of the current
   * verdict rides here too, so the archive never loses a verdict that was
   * once on the card.
   *
   * Additive and absent on every card written before the field existed.
   */
  testHistory?: CardTestResult[]
  /**
   * What the board remembers while it holds this card's launch because the
   * project has no usable test infrastructure (design 2026-12-13 §4.4).
   *
   * The wait is a STATE, never a column: the held card stays in the planning
   * column it was in, and the board releases it when the bootstrap card lands
   * in the base branch with a passport the probe accepts.
   *
   * Additive and absent on every card written before the field existed.
   */
  testInfraWait?: TestInfraWait
  /**
   * Whether this card's work has to be reviewed before it counts as finished.
   * `true` says the card needs the Review stage, `false` says explicitly that
   * it does not, and an absent field says nothing about it.
   */
  needReview?: boolean
  /**
   * The level of this card's review: `manual` (a person takes the stage),
   * `light` (the board judges the run's report against the card), `standard`
   * (the board reads the change and the code around it, with limits) or
   * `full` (no limits — the review an old automatic card always got).
   *
   * Absent means the default level (`light`): a card written before the
   * level existed — or one that states none — is reviewed at the light
   * level. A card written with the old `needReviewMode` is migrated when the
   * ledger is read (see `core/review-level.ts`), so it keeps the review it
   * always had, and from then on states a level.
   */
  reviewLevel?: ReviewLevel
  /**
   * Who took the Review stage of this card before the level existed: `auto`
   * (the board moved the card into the Review column itself when a run
   * succeeded) or `manual` (the operator moved it by hand).
   *
   * LEGACY: the ledger record no longer stores this field — a loaded card
   * migrates it into {@link TaskRecord.reviewLevel} and never writes it back.
   * The field stays on the type only at the wire edge: a published snapshot
   * carries it derived from the level (see `core/wire-projection.ts`), so a
   * browser tab or an extension that has not reloaded keeps rendering and
   * updating cards correctly for one release cycle.
   */
  needReviewMode?: GateMode
  /**
   * The kind of this card: `feature` (a root card that owns a list of
   * tasks), `task` (a leaf under a feature, run on its own once) or `bug` (a
   * standalone card that follows the board's shared workflow).
   *
   * Absent on a card written before the field existed: such a card keeps the
   * kind its position implies (a root card is a feature, a card under one is a
   * task), so the ledger migration can stamp the kind on every row.
   *
   * A card may also carry a kind THIS BUILD DOES NOT KNOW: the name is kept
   * as it is written, so the card is marked as a card of an unknown kind
   * instead of being degraded into the kind its position implies.
   */
  type?: StoredTaskType
  /**
   * The number of this card inside its project.
   *
   * The Host mints it once, when the card is created, and never changes it
   * afterwards: it is not part of the card's editable content, no update patch
   * can carry it, and the board paints it in front of the title wherever a
   * title is shown. Two projects number their own cards independently, so the
   * same number names one card per project and never two cards of one.
   *
   * Absent on a card written before the field existed; the ledger back-fills
   * those on load, so a loaded card always carries one.
   */
  number?: number
  /**
   * Parent task id: present only on a subtask. The Host owns the lineage gate
   * (see `core/subtask.ts`), which refuses a cycle, an archived parent, and
   * any link that would exceed `maxSubtaskDepth` — so every chain the Host
   * wrote under the current setting is at most that many links long. Lowering
   * the limit later neither rewrites nor deletes an already stored link.
   */
  parentId?: string
  /**
   * The cards this card is logically related to (issue: the informational
   * links between cards).
   *
   * A link here is INFORMATION ONLY: it says that this card and the named
   * cards belong to the same piece of work, so a run of this card may take
   * their functionality and context into account. It grants no power over the
   * linked cards: a run never starts one, never changes its state, never
   * manages it and never creates a subtask under it.
   *
   * The ids point at cards on the same board; an id whose card is gone is
   * dropped when the ledger loads, so the list never names a card that is not
   * there. Absent on every card written before the field existed, so an old
   * card behaves exactly as it did.
   */
  relatedTaskIds?: string[]
  /**
   * Triage priority of the card (see {@link TaskPriority}).
   *
   * Advisory only: the value ranks the card for its owner (the detail window
   * paints it in the caption next to the More actions button) and changes no
   * execution, ordering or gate behavior of the board.
   *
   * Absent means "not ranked": a card written before the field existed, or one
   * the operator cleared on purpose, shows no priority instead of a default.
   */
  priority?: TaskPriority
  /** Current column. */
  status: TaskStatus
  /** Creation instant (ms epoch). */
  createdAt: number
  /** Last mutation instant (ms epoch). */
  updatedAt: number
  /**
   * Execution history retained on the task, most recent last: the latest
   * {@link EXECUTION_HISTORY_LIMIT} attempts, oldest trimmed on append.
   */
  executions: ExecutionRecord[]
  /** Optional scheduled-run rule (absent on tasks without a schedule). */
  schedule?: ScheduleRule
  /**
   * Workspace the execution must run in (a workspace-list id); absent means
   * the recent-workspace fallback at execution time.
   */
  workspaceId?: string
  /**
   * Agent preset the execution session must be composed from (an
   * `agentPreset.list` id); absent means the deployment default.
   */
  mode?: string
  /**
   * Permission preset applied to the execution session through the
   * `/permission <id>` slash command; absent leaves the session default.
   */
  permission?: TaskPermission
  /**
   * Pinned model selection for the execution session (format: "provider/model" or model id);
   * absent falls back to the host default (agent-default-model).
   */
  model?: string
  /**
   * Reasoning effort pinned for that execution route (an adapter-owned id such
   * as "high"). Absent (or blank) means INHERIT: the session runs at the
   * model's own default level, exactly as a card written before the field
   * existed does. The launch sends the value only when the target model's
   * adapter declares that exact id, so switching a card to a model without
   * that level never pushes an invalid selection (see core/reasoning-effort.ts).
   */
  reasoningEffort?: string
  /**
   * The skills this card names for its runs (kebab-case names of skills the
   * deployment serves).
   *
   * The names are an instruction, not a load: every run of the card is told
   * in its own prompt to load exactly these skills before it acts, so the
   * card's owner picks the skills from a dropdown of the deployment's roster
   * and the run obeys the pick. Absent means the card names no skill, and the
   * run prompt stays exactly what it was before the field existed.
   */
  skills?: string[]
  /**
   * Whether later executions continue in the previous execution's session
   * (issue #1419) instead of minting a fresh conversation per run. Absent or
   * false keeps the historical one-session-per-execution behavior; the reuse
   * itself only happens when that session is idle, still present, and not
   * archived (issue #2068; see {@link reusableSessionId}).
   */
  reuseSession?: boolean
  /**
   * Historical Agent Team opt-in. New runs never write it and the Host never
   * reads it to decide how to run: a run with unfinished subtasks opens one
   * session whose own agent dispatches subagents. The field is kept so cards
   * already on disk keep their record, and so the ledger can still fold a team
   * run group it opened before this behavior changed.
   */
  teamRun?: boolean
  /**
   * Frozen context snapshot for a continuation card; absent on plain tasks.
   * Sanitized before it enters the ledger (redaction, slash-command taint,
   * 8 KiB per-field cap) by the protocol gate and re-normalized on load.
   */
  freeze?: TaskFreeze
  /**
   * Handover bundle carried by a continuation card (issue #5): the pinned
   * execution triplet plus doc/script references. Sanitized before it
   * enters the ledger by the protocol gate and re-normalized on load; the
   * bundle's triplet overrides the legacy pin fields at execution time.
   */
  handover?: TaskHandover
  /**
   * Task labels (issue #1521): optional, additive, and absent on every task
   * created before the field existed. A tag whose `promptPrefix` is set is
   * prepended to the execution prompt; a bare name is display and filter only.
   */
  tags?: TaskTag[]
  /**
   * Which of this card's labels its subtasks inherit (see
   * {@link TagInheritanceMode}). Absent means "inherit nothing": a card
   * written before the field existed never pushes labels onto its children.
   *
   * The mode is the parent's own statement about its children, so it lives on
   * the parent, not on the child: changing it re-derives the children's
   * labels (see `core/tag-inheritance.ts`).
   */
  tagInheritance?: TagInheritanceMode
  /**
   * Names of the labels this card inherited from its parent (issue #1521
   * follow-up). The inherited copies live in {@link TaskRecord.tags} together
   * with the card's own labels, so the board shows one list; this field is
   * what tells the two apart, which is what lets a parent's labels be
   * re-derived (removed, renamed, re-scoped) without eating the child's own
   * labels.
   */
  inheritedTags?: string[]
  /**
   * Human confirmation stamp for an above-default effective permission
   * (ms epoch). Absent while the binding awaits confirmation; any permission
   * or handover change re-arms the gate by clearing it.
   */
  permissionConfirmedAt?: number
  /**
   * When the task was archived (ms epoch). Archived tasks keep their status
   * and execution history, leave the main board, and cannot run until restored;
   * absent means on-board.
   */
  archivedAt?: number
  /**
   * Opaque external-provider metadata, keyed by extension id; optional and
   * additive so existing tasks require no ledger migration. The board stores
   * and forwards it without interpreting the keys — each provider owns the
   * shape and validation of its own entry.
   */
  integrations?: Record<string, TasksFlowExtensionPayload>
  /**
   * Whether the card is held off the board: it exists in the ledger (and its
   * execution history is intact) but no column ever renders it. Providers
   * create hidden cards for work they materialize but do not want displayed;
   * absent means on-board.
   */
  hidden?: boolean
  /**
   * Files and images the card carries (issue #1979). Metadata only: the bytes
   * live in the board's own attachment storage, and this record names the
   * stored object, its size and the digest of the exact bytes the Host
   * verified there. Additive and absent on every card written before the field
   * existed, so an old card keeps running exactly as it did.
   */
  attachments?: TaskAttachment[]
  /**
   * What the card's runs produced (the run history): one record per run,
   * carrying the summary, the steps, the files and commits it touched, the
   * prompt it was given and the execution it belongs to.
   *
   * Additive and absent on every card written before the field existed, so an
   * old card behaves exactly as it did. The field is NOT frozen card content:
   * a result is recorded while the run is still open, therefore it never falls
   * under the content gate (`canEditTaskContent`) that guards the prompt.
   */
  runResults?: RunResultRecord[]
  /**
   * The questions this card's runs raised and left for a human to decide.
   *
   * The questions live on the card, not on the record that raised them: a
   * question accumulates across the runs of one card, it outlives a record
   * that is deleted or cleared, and it can be closed or escalated on its own.
   *
   * Additive and absent on every card written before the field existed, so an
   * old card behaves exactly as it did.
   */
  openQuestions?: CardOpenQuestion[]
  /**
   * The number the next question of this card is minted from (schema v20).
   *
   * A question number is minted once and never reused — a link `#12/3` must
   * keep pointing at the same question — so the card remembers the number it
   * has not spent yet instead of deriving it from the questions it currently
   * keeps: closing, escalating or losing the highest-numbered question must not
   * make its number available again.
   *
   * Additive and absent on a card that never asked anything; a card written
   * before the field existed gets it on load from the questions it carries.
   */
  questionNextNumber?: number
  /**
   * The gates the card's CURRENT run obeys instead of the card's own.
   *
   * A continuation of an open question may be asked to go through the full
   * workflow: the answer is work like any other, and a person who asked for it
   * wants it reviewed and tested. That request belongs to the RUN, not to the
   * card — the operator answered a question, they did not turn the card into
   * one that always owes a review — so it is kept apart from the card's own
   * `needReview` / `testMode` and is read only while that run and the stages it
   * opened are the card's present. The Host writes it when a continuation
   * starts and clears it when the card closes or an ordinary run begins.
   */
  runGates?: ExecutionRunGates
  /**
   * What the operator wrote down on this card by hand.
   *
   * A comment is the operator's own word about the card: why it was sent back
   * to work, what has to change, what was accepted. It is written by the
   * person and read by the next person — and by the model, when the card is
   * run again with the comment attached.
   *
   * Additive and absent on every card written before the field existed, so an
   * old card behaves exactly as it did.
   */
  comments?: TaskComment[]
  /**
   * The isolated checkout this card's work happened in, when the board ran it
   * on its own branch (the branch-isolation setting).
   *
   * The record names the branch, the checkout, the repository and the base
   * branch the work was merged back into, and carries the outcome of that
   * merge. It is written by the Host, not by the operator: the branch belongs
   * to the card, and the merge outcome belongs to the run that produced it.
   *
   * Additive and absent on every card written before the field existed, so a
   * card that never ran in isolation behaves exactly as it did.
   */
  isolation?: CardIsolation
  /**
   * How this card asks for its next run to be isolated (schema v18).
   *
   * This is the card's REQUEST, not the record of what happened: the run that
   * went through an isolated checkout is written to {@link TaskRecord.isolation}
   * by the Host. `worktree` asks the Host to give the next run its own branch
   * in its own checkout; `off` asks for the plain run in the card's own
   * workspace.
   *
   * Absent (the field did not exist when the card was written, or the operator
   * cleared it) means the default: the run happens in the card's own
   * workspace, exactly as it did before the isolation existed.
   */
  isolationMode?: CardIsolationMode
  /**
   * The verdict of the automatic review of a card that ran WITHOUT isolation,
   * when the card was reviewed at all.
   *
   * An isolated card carries its review verdict on its isolation record,
   * because the review judges its branch. A card without isolation has no
   * branch and no isolation record, but its review gate still runs: the
   * reviewer reads the card's own workspace and the run's report, and its
   * verdict has to live somewhere the column, the labels and the next run can
   * all read it. This field is that place; it is written by the Host, never
   * by the operator, and it is cleared when the card is launched again, so a
   * verdict never closes the phase of work it did not judge.
   */
  phaseReview?: ReviewVerdict
  /**
   * How many RETURNS the current review cycle of this card has spent.
   *
   * A `reformat` and an `evidence` return together are limited to three per
   * card review: the counter lives on the card, so it survives a restart of
   * the Host, and it starts again at zero when the review approves the work,
   * when a person sends the card back to work and when a person starts a new
   * run. A rejection with its automatic fix does NOT start it again.
   *
   * Additive and absent on every card written before the field existed, so a
   * card that never spent a return behaves exactly as it did.
   */
  reviewReturns?: number
  /**
   * What the concluded reviews of this card said, oldest first (schema v20).
   *
   * The review verdict a card carries is the state of the CURRENT round: a
   * rework overwrites it, and a confirmed card keeps only its last word. The
   * operator reading a card asks a different question: WHEN was this card
   * reviewed and WHAT came out of each of those reviews. This list is that
   * answer: every verdict that concluded a round (approved, rejected, a
   * return, a silence, a crash, a stop) is appended here once, capped at
   * {@link MAX_REVIEW_HISTORY}.
   *
   * The field is written by the board, never by the operator, and it belongs
   * to the card rather than to one run: a fresh run does not clear it, because
   * the reviews of the earlier runs are the history of the card.
   *
   * Additive and absent on every card written before the field existed, so a
   * card the board never concluded a review on behaves exactly as it did.
   */
  reviewHistory?: ReviewVerdict[]
  /**
   * Whether a person confirmed the review stage of a card whose KIND forbids
   * the merge.
   *
   * The result of a `research` card is its answer and the result of an
   * `experiment` card is its finding: both are TEXT the operator created the
   * card to read, so a finished run does not close such a card — the reading
   * does. The mark is what says the stage is behind the card, exactly as
   * `testConfirmed` says it for the test stage: the column is derived from it,
   * and it is cleared when a new run opens because fresh work owes a fresh
   * read.
   *
   * Only the kinds whose work never reaches the base branch carry this mark:
   * an ordinary card is passed by a review verdict, and the confirmation of
   * its review writes one.
   *
   * Additive and absent on every card written before the field existed.
   */
  reviewConfirmed?: boolean
}

/**
 * One comment the operator left on a card.
 *
 * The record is deliberately small: the text, the moment it was written and
 * the session that wrote it. It carries no verdict and no status — what a
 * comment MEANS is decided by the action that wrote it, not by the comment
 * itself.
 */
export interface TaskComment {
  /** Stable id of the comment. */
  id: string
  /** What the operator wrote. */
  text: string
  /** When the comment was written (ms epoch). */
  createdAt: number
  /** The session that wrote it, when one is known. */
  author?: string
}

/** The longest comment a card keeps. */
export const MAX_COMMENT_LENGTH = 2000

/**
 * Statuses a task may be archived from: every status but `running`, whose
 * execution the runner still owns until it settles. A settled-only gate made
 * the duplicate-and-archive flow a silent no-op for scheduled tasks, which
 * return to `todo` after every successful run (issue #1447).
 */
export const ARCHIVABLE_STATUSES: readonly TaskStatus[] = ['backlog', 'todo', 'test', 'review', 'done']


/** Permission presets a task may pin on its execution session (the `/permission <id>` ids). */
export const TASK_PERMISSIONS = ['read-only', 'workspace-write', 'danger-full-access'] as const

/** One permission preset id. */
export type TaskPermission = typeof TASK_PERMISSIONS[number]

/** Whether an unknown value is a known permission preset id. */
export function isTaskPermission(value: unknown): value is TaskPermission {
  return typeof value === 'string' && (TASK_PERMISSIONS as readonly string[]).includes(value)
}

/** Input for creating a task. */
export interface NewTaskInput {
  title: string
  description: string
  prompt: string
  /**
   * Optional statement of what a correct outcome looks like, handed to the
   * running model so it can assess its own work. Blank text is stored as
   * "no expectation" rather than as an empty section.
   */
  expectedResult?: string
  /**
   * Whether the run of this card is asked to write down what it produced.
   * Only `true` is stored: an absent or false value means the card asks for no
   * report section, and such a card runs exactly as it did.
   */
  reportResults?: boolean
  /**
   * Whether the card's work has to be tested before it counts as finished.
   * Absent means the card says nothing about it, exactly as on a card written
   * before the gate existed.
   */
  needTest?: boolean
  /**
   * Who takes the Test stage of this card: `auto` or `manual`. Absent means
   * `manual`, the way it means `manual` on a card written before the gate.
   */
  needTestMode?: GateMode
  /**
   * How the board takes the test stage of the card to create: `off`, `manual`
   * or `auto`. Absent means the gate the card's own feature states, and `off`
   * when nothing states one.
   */
  testMode?: TestMode
  /**
   * How many automatic fixes the card to create may spend on a red test.
   * Meaningful only together with the `auto` mode.
   */
  testAutoFix?: number
  /**
   * Whether the card's work has to be reviewed before it counts as finished.
   * Absent means the card says nothing about it.
   */
  needReview?: boolean
  /**
   * The level of this card's review: `manual`, `light`, `standard` or
   * `full`. Absent means the default level, `light`.
   */
  reviewLevel?: ReviewLevel
  /**
   * The kind of card to create: `feature`, `bug`, `research` or `experiment`
   * for a root card, `task` for a card created under a feature. Absent means
   * the kind the position implies (a root card is a feature, a card under a
   * feature is a task); the create use case refuses a kind its position does
   * not allow.
   */
  type?: TaskType
  /**
   * Board-internal only: the one exception to "a task must hang under a
   * feature". The test-infrastructure bootstrap card is a ROOT task by design
   * (design 2026-12-13 §4.4), and only the Host's own creation path may say
   * so — the wire gate never lets the flag through, so no client, model or
   * extension can place a root task with it.
   */
  boardOwned?: boolean
  /**
   * The number the card is created with. The create use case mints it from the
   * project the card lands in, so a caller never states one; the field exists
   * only so the use case can hand the minted number to `createTask`.
   */
  number?: number
  /**
   * Parent task id, turning this creation into a subtask. Absent keeps a root
   * task; the create use case validates the link (existence, depth) and
   * inherits the parent's unset execution targets.
   */
  parentId?: string
  /**
   * The project the card works in. Obligatory for a root card: a create that
   * names none is refused, because no new-card default, no creating session and
   * no most recently used project stands in for the operator's choice
   * (`core/card-project.ts`). A card created under a feature ignores this field -
   * it works in the project of its feature.
   */
  workspaceId?: string
  /** Agent preset the execution session must be composed from; empty/absent = deployment default. */
  mode?: string
  /** Permission preset applied to the execution session; absent = session default. */
  permission?: TaskPermission
  /** Optional pinned model for the execution session; absent = host default. */
  model?: string
  /**
   * Optional skills the card names for its runs: the kebab-case names of the
   * skills every run of the card is told to load. Absent means the card names
   * no skill.
   */
  skills?: string[]
  /** Optional reasoning effort for that model route; empty/absent = the model's own default. */
  reasoningEffort?: string
  /**
   * Opt in to the deployment's new-card defaults: a target this input leaves
   * out is filled from the configured default (agent preset, permission, model
   * and the level bound to that model). Absent means the create stores exactly
   * what it was given, which is what the extension provider's own create path
   * and the legacy import rely on.
   */
  applyCardDefaults?: boolean
  /** Reuse the previous execution's session for later runs (issue #1419). */
  reuseSession?: boolean
  /**
   * How the card asks for its run to be isolated: `worktree` gives the run its
   * own branch in its own checkout, `off` keeps it in the card's own
   * workspace. Absent means the default (no isolation), so a card created
   * without the request runs exactly as it did before.
   */
  isolationMode?: CardIsolationMode
  /**
   * Optional scheduling rule requested at creation time (the new-task
   * dialog): an enable flag, the kind of plan (a recurring 5-field cron
   * expression, or one planned instant for a one-shot), an optional run cap,
   * and the IANA zone its wall clock is read in (absent means the Host zone).
   * The create use case arms it only when enabled and the plan is valid.
   */
  schedule?: {
    enabled: boolean
    mode?: ScheduleMode
    cron?: string
    /** Planned instant of a one-shot rule (ms epoch). */
    at?: number
    timeZone?: string
    /** Run cap of a recurring rule; absent means unlimited. */
    maxRuns?: number
  }
  /**
   * Optional frozen context snapshot (goal/progress/next, sanitized by the
   * protocol gate) turning the new task into a continuation card.
   */
  freeze?: FreezeSnapshot & { redacted?: boolean; frozenBy?: string }
  /**
   * Optional handover bundle (pinned triplet + doc/script references,
   * sanitized by the protocol gate) attached at creation.
   */
  handover?: TaskHandoverInput
  /**
   * Optional task labels. A tag with a non-blank `promptPrefix` is injected
   * into the instruction block of the execution prompt; a bare name changes nothing at run time.
   */
  tags?: TaskTag[]
  /**
   * Which of this card's labels its subtasks inherit. Absent means the card
   * inherits nothing (and its children inherit nothing from it).
   */
  tagInheritance?: TagInheritanceMode
  /** Opaque external-provider metadata keyed by extension id. */
  integrations?: Record<string, TasksFlowExtensionPayload>
  /**
   * The triage rank the card is born with (see {@link TaskPriority}).
   *
   * Absent means "not ranked": the card is created exactly as it was before
   * the field existed, and the operator may rank it later from the card's own
   * detail view (the pill in the caption, the mark in a feature's task list).
   */
  priority?: TaskPriority
  /** Column the created card opens in; absent means the board default (todo). */
  status?: TaskStatus
  /** Create the card off-board (held in the ledger, never rendered). */
  hidden?: boolean
  /**
   * Files and images the new card carries (issue #1979). The metadata is
   * host-verified against the board's own attachment storage before it
   * reaches the ledger, so a create never records a claim the storage cannot
   * prove.
   */
  attachments?: TaskAttachment[]
}

/** The six kanban columns, in display order. */
export const COLUMNS: readonly { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'todo', label: 'To Do' },
  { status: 'running', label: 'In Progress' },
  { status: 'test', label: 'Test' },
  { status: 'review', label: 'Review' },
  { status: 'done', label: 'Done' },
]

/**
 * Statuses a card may be moved to by hand: every column. The board UI and the
 * agent tool surface share this one list, so no column can be manual on one
 * surface and locked on the other.
 *
 * The column is a board statement, not a claim about a run. A hand-written
 * `done` declares that the work finished outside a Host-run execution — human
 * hands, an external system — and a hand-written `running` says the work is
 * under way without a tracked session. None of them creates an
 * {@link ExecutionRecord}, which is what keeps a declaration distinguishable
 * from a recorded outcome in the card's execution history; the next settled
 * run overwrites the column with the real one.
 */
export const MANUAL_STATUSES: readonly TaskStatus[] = ['backlog', 'todo', 'running', 'test', 'review', 'done']

/**
 * Statuses the runner may move a card to from 'running'.
 *
 * Only `done`: a failed run moves the card nowhere. The card stays in
 * `running`, because the work is not finished — it is being fixed — and the
 * operator decides what happens next.
 */
export const RUNNER_SETTLE_STATUSES: readonly TaskStatus[] = ['done']

/** All valid statuses (closed union guard). */
export const ALL_STATUSES: readonly TaskStatus[] = [
  'backlog', 'todo', 'running', 'test', 'review', 'done',
]

/** Brand an unknown string as a status; undefined when it is not one. */
export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (ALL_STATUSES as readonly string[]).includes(value)
}

/**
 * Repair a persisted card status.
 *
 * A card written before the `failed` column was retired lands in `running`
 * when it still holds an open execution — the work is in flight and the error
 * will be fixed — and in `todo` otherwise. Any other unknown value (a column
 * of a future build) lands in `todo` as well, so a hand-edited ledger
 * degrades instead of carrying a value no rule can read.
 *
 * @param status - the persisted status.
 * @param hasOpenExecution - whether the card still holds an unsettled run.
 * @returns the status the card shows after the repair.
 */
export function normalizePersistedStatus(status: unknown, hasOpenExecution: boolean): TaskStatus {
  if (isTaskStatus(status)) return status
  if (status === 'failed') return hasOpenExecution ? 'running' : 'todo'
  return 'todo'
}

/**
 * Whether the manual move `from` -> `to` is a legal *column* change: any
 * column, and never the one the card already shows.
 *
 * Whether the card may be moved at all is a separate question. The lock an
 * executing card carries belongs to its open execution, never to the column
 * text, so it is {@link canMoveTask} — not this predicate — that expresses it.
 */
export function canMoveManually(from: TaskStatus, to: TaskStatus): boolean {
  return from !== to && (MANUAL_STATUSES as readonly TaskStatus[]).includes(to)
}

/**
 * Whether the board may move `task` to `to` by hand: the card is on-board,
 * holds no open execution, and the target is a legal column change. The ledger,
 * the detail view's status buttons and the board's drop handler all decide
 * through this one predicate, so no two surfaces can disagree about a card.
 */
export function canMoveTask(task: TaskRecord, to: TaskStatus): boolean {
  return task.archivedAt === undefined && !hasOpenExecution(task) && canMoveManually(task.status, to)
}

/**
 * Whether the board may change the card's place inside its column: the card is
 * on-board and holds no open execution.
 *
 * Reordering is a reading of the column, not a change of the card's workflow,
 * so it is not a column change (`canMoveManually`): a card in the column it
 * already shows can still be moved up or down. The lock is the same one the
 * column move obeys — the runner owns an executing card — and an archived card
 * is read-only.
 */
export function canReorderTask(task: TaskRecord): boolean {
  return task.archivedAt === undefined && !hasOpenExecution(task)
}

/**
 * Whether the task still has an execution the runner has not settled. This —
 * not the `running` column — is what "the runner owns this card" means: a card
 * parked in `running` by hand has no session and stays fully movable.
 */
export function hasOpenExecution(task: TaskRecord): boolean {
  return task.executions.some(execution => execution.endedAt === undefined)
}

/**
 * Whether the card's own last run ended in failure.
 *
 * A failed run moves no column: the card keeps its place — for a run the
 * runner owns, the `running` column — while the error is being fixed. Nothing
 * is in flight after such a run, so the card is not *busy*: unlike a card
 * parked in `running` by hand or by an outside run, it holds no work that
 * anybody is waiting for, and the scheduler may serve it again.
 *
 * The run read here is the card's own: an answer to an open question is a run
 * of its own kind, and its failure is about the answer, not about the card.
 */
export function lastRunFailed(task: TaskRecord): boolean {
  for (let index = task.executions.length - 1; index >= 0; index -= 1) {
    const execution = task.executions[index]
    if (execution === undefined) continue
    // An answer to an open question is a run of its own kind: its failure is
    // about the answer, not about the card.
    if (execution.continuation !== undefined && execution.continuation.absorbed !== true) continue
    return execution.result === 'failed'
  }
  return false
}

/** Normalize one optional execution-target string: trim; blank collapses to undefined. */
export function normalizeTargetId(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

/**
 * Build the persisted freeze snapshot from a sanitized input, stamping the
 * freeze instant (shared by the create and update use cases).
 */
export function freezeOf(
  input: FreezeSnapshot & { redacted?: boolean; frozenBy?: string },
  now: number,
): TaskFreeze {
  return {
    goal: input.goal,
    progress: input.progress,
    next: input.next,
    frozenAt: now,
    ...(input.redacted === true ? { redacted: true } : {}),
    ...(input.frozenBy === undefined || input.frozenBy === '' ? {} : { frozenBy: input.frozenBy }),
  }
}

/** Create a task from user input. */
export function createTask(input: NewTaskInput, now: number, id: string): TaskRecord {
  const tags = normalizeTags(input.tags)
  const tagInheritance = normalizeTagInheritanceMode(input.tagInheritance)
  const integrations = normalizeTaskIntegrations(input.integrations)
  const attachments = normalizeAttachments(input.attachments)
  // The triage rank rides with the card from the moment it is created, so the
  // operator never has to open the card to rank it. A name this build does not
  // know loses itself: the card is then simply "not ranked", never broken.
  const priority = normalizeTaskPriority(input.priority)
  // The skills the card names for its runs: a well-formed list survives, a
  // malformed one is repaired to nothing, and a card that names no skill keeps
  // the prompt it always had.
  const skills = normalizeSkillSelection(input.skills)
  return {
    id,
    title: input.title.trim(),
    description: input.description.trim(),
    prompt: input.prompt.trim(),
    ...(input.expectedResult === undefined || input.expectedResult.trim() === ''
      ? {}
      : { expectedResult: input.expectedResult.trim() }),
    // The report opt-in is a plain boolean: only an explicit true is stored,
    // so a card without it keeps the prompt it always had.
    ...(input.reportResults === true ? { reportResults: true } : {}),
    // The two workflow gates ride with the card: a plain boolean says whether
    // the stage applies at all, and the mode beside it says who takes it.
    // Both are stored only when the card says something about them, so a card
    // written before the gates existed keeps saying nothing.
    ...(input.needTest === undefined ? {} : { needTest: input.needTest }),
    ...(input.needTestMode === undefined ? {} : { needTestMode: input.needTestMode }),
    // The test gate of the card: the mode the board takes its test stage in,
    // and the number of automatic fixes it may spend on a red test. The mode
    // is stored only when it says something the legacy pair does not already
    // say, so a card written before the gate existed keeps its old fields.
    ...(input.testMode === undefined ? {} : { testMode: input.testMode }),
    ...(input.testMode === 'auto' && input.testAutoFix !== undefined ? { testAutoFix: input.testAutoFix } : {}),
    ...(input.needReview === undefined ? {} : { needReview: input.needReview }),
    // The review level rides with the card: it says what the Review stage of
    // this card is. Absent means the default level, which the create use case
    // stamps (see `core/review-level.ts`).
    ...(input.reviewLevel === undefined ? {} : { reviewLevel: input.reviewLevel }),
    // The kind of the card rides with it: a feature owns a list of tasks, a
    // task is a leaf under one, and a defect, a research card and an
    // experiment card stand on their own. A card created without a stated kind
    // keeps the kind its position implies.
    ...(input.type === undefined ? {} : { type: input.type }),
    // The number is minted by the create use case and carried through as is:
    // it is immutable, so nothing on this path may derive or normalize it.
    ...(input.number === undefined ? {} : { number: input.number }),
    parentId: normalizeTargetId(input.parentId),
    status: input.status ?? 'todo',
    ...(priority === undefined ? {} : { priority }),
    createdAt: now,
    updatedAt: now,
    executions: [],
    workspaceId: normalizeTargetId(input.workspaceId),
    mode: normalizeTargetId(input.mode),
    permission: isTaskPermission(input.permission) ? input.permission : undefined,
    model: normalizeTargetId(input.model),
    reasoningEffort: normalizeTargetId(input.reasoningEffort),
    ...(skills === undefined ? {} : { skills }),
    reuseSession: input.reuseSession === true ? true : undefined,
    // The isolation request rides with the card: it says where the next run
    // of this card is supposed to happen. A card that states none keeps the
    // default (no isolation).
    ...(isCardIsolationMode(input.isolationMode) ? { isolationMode: input.isolationMode } : {}),
    ...(input.freeze === undefined ? {} : { freeze: freezeOf(input.freeze, now) }),
    ...(input.handover === undefined ? {} : { handover: { ...input.handover, bundledAt: now } }),
    ...(tags === undefined ? {} : { tags }),
    ...(tagInheritance === undefined ? {} : { tagInheritance }),
    ...(integrations === undefined ? {} : { integrations }),
    ...(attachments === undefined ? {} : { attachments }),
    ...(input.hidden === true ? { hidden: true } : {}),
  }
}

/** Clone a task with an updated status and a fresh updatedAt. */
export function withStatus(task: TaskRecord, status: TaskStatus, now: number): TaskRecord {
  return { ...task, status, updatedAt: now }
}

/** Every field a schedule patch may carry; the rest of the rule is carried over. */
const SCHEDULE_PATCH_KEYS = [
  'enabled', 'mode', 'cron', 'at', 'timeZone', 'nextRunAt', 'lastTriggeredAt',
  'runCount', 'maxRuns', 'endedAt', 'endedReason', 'skippedAt', 'skippedReason',
] as const satisfies ReadonlyArray<keyof ScheduleRule>

/**
 * Merge a schedule patch into a task's schedule rule (creating it when
 * absent), with a fresh updatedAt. Keys present in the patch overwrite the
 * current value — including explicit `undefined`, which clears a field (used
 * to disarm `nextRunAt` or to drop an ended/skip record); absent keys keep
 * their current value.
 */
export function withSchedule(
  task: TaskRecord,
  patch: Partial<ScheduleRule>,
  now: number,
): TaskRecord {
  const schedule: ScheduleRule = task.schedule === undefined
    ? { enabled: false, mode: 'cron', nextRunAt: undefined, lastTriggeredAt: undefined, runCount: 0 }
    : { ...task.schedule }
  const fields = schedule as unknown as Record<string, unknown>
  const next = patch as unknown as Record<string, unknown>
  for (const key of SCHEDULE_PATCH_KEYS) {
    if (!(key in patch)) continue
    if (next[key] === undefined) delete fields[key]
    else fields[key] = next[key]
  }
  // The three non-optional fields can never be cleared into an unusable rule.
  if (schedule.enabled !== true) schedule.enabled = false
  if (schedule.mode !== 'once') schedule.mode = 'cron'
  if (!Number.isFinite(schedule.runCount) || schedule.runCount < 0) schedule.runCount = 0
  return { ...task, updatedAt: now, schedule }
}

/**
 * Open a fresh execution on a task: move it to 'running' and append a
 * running execution record. Returns the new task and the new execution.
 * @param runGroupId - cascade run group, when this run also opened executions
 *   for the task's subtasks (see `core/subtask.ts`).
 * @param rework - the reviewer's instructions, when this run is a rework of the
 *   card's previous work; recorded on the execution it opens.
 * @param sessionId - the session this run continues, when the board already
 *   knows it: a conversation the operator went on with is the session this step
 *   belongs to, and the board records it as it is.
 * @param startedAt - the instant the run really began, when that is not the
 *   instant the record was written: a continued conversation began when the
 *   operator asked for it, not when the board noticed.
 * @param continuation - the open question this run answers, when it answers
 *   one; the column the card stands in now is stamped on it as the column the
 *   answer returns to.
 */
export function startExecution(
  task: TaskRecord,
  now: number,
  executionId: string,
  initiatedBy?: string,
  runGroupId?: string,
  rework?: ExecutionRework,
  sessionId?: string,
  startedAt?: number,
  continuation?: ExecutionQuestionContinuation,
): { task: TaskRecord; execution: ExecutionRecord } {
  const execution: ExecutionRecord = {
    id: executionId,
    sessionId: sessionId,
    startedAt: startedAt ?? now,
    endedAt: undefined,
    result: undefined,
    error: undefined,
    ...(rework === undefined ? {} : { rework }),
    // The column the card stands in NOW is the one an answer that never arrives
    // returns to, so it is stamped here: the caller decides what a continuation
    // is, and the card decides where it was.
    ...(continuation === undefined ? {} : { continuation: { ...continuation, previousStatus: task.status } }),
    ...(runGroupId === undefined || runGroupId === '' ? {} : { runGroupId }),
    ...(initiatedBy === undefined || initiatedBy === '' ? {} : { initiatedBy }),
    // Capture the card's freeze provenance on the execution record so the
    // audit trail stays queryable even if the snapshot is replaced later.
    ...(task.freeze === undefined ? {} : {
      frozenAt: task.freeze.frozenAt,
      ...(task.freeze.frozenBy === undefined ? {} : { frozenBy: task.freeze.frozenBy }),
    }),
    // Freeze the content this run was opened with; the card may be edited
    // between runs, but history answers from these snapshots, not the card.
    promptSnapshot: task.prompt,
    titleSnapshot: task.title,
  }
  // A fresh run starts its phases from nothing: the verdicts of a card
  // without isolation belong to the work they judged, so a verdict from an
  // earlier run must never close this run's review or test. An isolated
  // card's fresh isolation record already carries no verdict. The record of
  // what the board's own test run found belongs to the work it judged too.
  //
  // A RETURN is the one exception: the card keeps the verdict that sent it
  // back, so the card says what happened to it while the work session is
  // rewriting the report. The next review overwrites that verdict with its
  // own.
  const keepsReview = rework !== undefined && isReturnRework(rework.origin)
  // The gates a run obeys are the CARD's, unless this run brought its own
  // override: an ordinary run therefore never inherits the override a
  // continuation of a question asked for, and the card goes back to its own
  // gates the moment the next piece of work opens.
  const runGates = continuation?.gates
  // The mark that a person read the answer of a card whose kind forbids the
  // merge belongs to the answer that was read: fresh work owes a fresh read,
  // so a new run clears it unconditionally — a rework included.
  const { phaseReview, testResult: _testResult, reviewReturns, runGates: _runGates, reviewConfirmed: _reviewConfirmed, ...rest } = task
  return {
    task: {
      ...rest,
      ...(keepsReview && phaseReview !== undefined ? { phaseReview } : {}),
      ...(runGates === undefined ? {} : { runGates }),
      // A NEW run starts the review cycle of the card again: the returns of the
      // cycle that just ended do not count against the next one. A rework is
      // not a new run — a rejection with its automatic fix keeps the counter
      // exactly as it was.
      ...(rework !== undefined && reviewReturns !== undefined ? { reviewReturns } : {}),
      status: 'running',
      updatedAt: now,
      executions: retainRecentExecutions([...task.executions, execution]),
    },
    execution,
  }
}

/**
 * The open execution of a card, if it has one.
 * @param task - the card to read.
 * @returns the run that has not settled yet, or undefined.
 */
export function openExecutionOf(task: TaskRecord): ExecutionRecord | undefined {
  return task.executions.find(execution => execution.endedAt === undefined)
}

/**
 * Hand the answer to an open question to the run that is already on the card.
 *
 * A run stops to ask a person something and waits for the answer; the answer is
 * not new work but a step of that same run, so no second execution is opened.
 * The run then carries the question it answered, the gates the answer asked for
 * (they judge the stages this run opens from here), and the operator's words in
 * the history of the question.
 *
 * @param task - the card whose run absorbs the answer.
 * @param executionId - the run that is waiting.
 * @param continuation - the answer, as the board prepared it.
 * @param now - the clock instant (ms epoch).
 * @returns the card with the answer written onto the run.
 */
export function absorbQuestionContinuation(
  task: TaskRecord,
  executionId: string,
  continuation: ExecutionQuestionContinuation,
  now: number,
): TaskRecord {
  const absorbed: ExecutionQuestionContinuation = { ...continuation, absorbed: true, previousStatus: task.status }
  const runGates = absorbed.gates
  const { runGates: _previous, ...rest } = task
  return {
    ...rest,
    ...(runGates === undefined ? {} : { runGates }),
    updatedAt: now,
    executions: task.executions.map(execution => execution.id === executionId
      ? { ...execution, continuation: absorbed }
      : execution),
  }
}

/**
 * The column a card waits in, derived from the card's own gates and from the
 * state of its merge.
 *
 * The rule itself lives in `src/core/card-phase.ts`: review, then the test of
 * the branch synchronized with the base, then the merge that carries the
 * tested tree. This is the shortcut for a surface that has the card in hand
 * and wants the column of its current phase.
 *
 * @param task - the card whose column is derived.
 * @returns the column the card waits in.
 */
export function phaseColumnOfTask(task: TaskRecord): TaskStatus {
  return phaseColumn(task, task.isolation?.merge.status)
}

/**
 * The column a settled outcome puts a card in. The ONE derivation shared by
 * every settlement path (issue #1826): a Host-run execution and an outcome an
 * outside agent reported both land in the same column from the same rule, so
 * the column never becomes a second, independent piece of state.
 *
 * The column is the place the card waits for its current phase: review, then
 * the test of the branch, then the merge. A card that owes a review waits in
 * the review column even when it also owes a test, and a manual stage leaves
 * the card in the column of that stage until a human takes it.
 *
 * A card whose phase is `done` and that carries an armed schedule returns to
 * the queue instead of closing: the rule is due again.
 *
 * A FAILED run moves the card nowhere: it stays where it was, which for a run
 * the runner owns is the `running` column. The work is not finished — it is
 * being fixed — and the operator decides what happens next.
 *
 * @param task - the card being settled.
 * @param outcome - the settled outcome.
 * @returns the status the card shows afterwards.
 */
export function settledStatus(task: TaskRecord, outcome: ExecutionOutcome): TaskStatus {
  if (outcome === 'succeeded') {
    const column = phaseColumnOfTask(task)
    if (column === 'done' && task.schedule?.enabled === true) return 'todo'
    return column
  }
  // A failed run never changes the column: the card keeps its place and the
  // error is fixed in place.
  if (outcome === 'failed') return task.status
  return task.status === 'running' ? 'todo' : task.status
}

/**
 * The column a settled continuation of an open question leaves the card in,
 * when the run itself does not decide it.
 *
 * A question is not the work of the card: answering it neither closes the card
 * nor fails it. An answer that was asked to go through the workflow (it carries
 * gates of its own) and that came through is therefore the only one the phase
 * rules judge; every other answer — one that asked for no stage, and one that
 * never arrived — puts the card back exactly where the question found it.
 *
 * @param execution - the run that settled.
 * @param outcome - the outcome the run earned.
 * @returns the column to restore, or undefined to let the phase rules decide.
 */
function continuationStatus(execution: ExecutionRecord, outcome: ExecutionOutcome): TaskStatus | undefined {
  const continuation = execution.continuation
  if (continuation === undefined) return undefined
  // A run the card already had, which only absorbed the answer to its own
  // question, settles like any other run of the card: the work it was doing is
  // still the work the card opened it for, and its gates still judge it.
  if (continuation.absorbed === true) return undefined
  if (continuation.gates === undefined || outcome !== 'succeeded') return continuation.previousStatus
  return undefined
}

/**
 * Settle a running execution: record the outcome and move the task into the
 * matching column. No-op (returns the input task) when the execution is not
 * the task's latest or is already settled.
 */
export function settleExecution(
  task: TaskRecord,
  executionId: string,
  outcome: ExecutionOutcome,
  now: number,
  error: string | undefined,
  summary?: ExecutionSummary,
): TaskRecord {
  const index = task.executions.findIndex(execution => execution.id === executionId)
  if (index === -1) return task
  const execution = task.executions[index]
  if (execution.endedAt !== undefined) return task
  // A settle without one keeps whatever an earlier settle already recorded: a
  // cascade parent's final fold has no session of its own to read.
  //
  // The outcome the card records is the one the run EARNED: a run the card
  // asked to write its result down and that wrote none failed, whatever the
  // session said about the turn itself (see `core/card-phase.ts`).
  const earned = effectiveOutcome(task, execution, outcome)
  const settled: ExecutionRecord = {
    ...execution,
    endedAt: now,
    result: earned.result,
    error: earned.error ?? error,
    ...(earned.errorCode === undefined ? {} : { errorCode: earned.errorCode }),
    ...(summary === undefined ? {} : { summary }),
  }
  const executions = [...task.executions]
  executions[index] = settled
  const restored = continuationStatus(execution, earned.result)
  const status = restored ?? settledStatus(task, earned.result)
  // The gates a continuation asked for belong to its run and to the stages that
  // run opened: a card that reached its final column carries none any more, so
  // the next work of the card obeys the card's own gates again.
  const { runGates: _spent, ...closed } = task
  return { ...(status === 'done' ? closed : task), status, updatedAt: now, executions }
}

/**
 * The card as it stands once the report it owed has arrived.
 *
 * A run that failed ONLY for want of its report (the code `report-missing`)
 * did not really fail: the account the run left is on the card now, so the run
 * earns the success it was denied. The card then follows the rules of a
 * successful run from there — the column comes from the card's own phase
 * (`phaseColumn`), not from the failure that no longer is.
 *
 * A card whose failure the operator has already answered with a comment keeps
 * its column: that answer says what happens next, and a late report does not
 * overrule it — the card waits for the next run.
 *
 * @param task - the card whose report arrived.
 * @param now - the clock instant (ms epoch).
 * @returns the repaired card, or the input card when nothing changed.
 */
export function settleSatisfiedReport(task: TaskRecord, now: number): TaskRecord {
  const latest = task.executions.at(-1)
  if (latest === undefined) return task
  // Only a failure that was about the missing report can be cured by the
  // report: any other failure is the one the run really had.
  if (latest.errorCode !== REPORT_MISSING_ERROR_CODE) return task
  // The report that arrived belongs to another run: this one still owes its own.
  if (reportMissing(task, latest)) return task
  const executions = [...task.executions]
  executions[executions.length - 1] = { ...latest, result: 'succeeded', error: undefined, errorCode: undefined }
  const repaired: TaskRecord = { ...task, executions, updatedAt: now }
  if (failureAnswered(task)) return repaired
  return { ...repaired, status: settledStatus(repaired, 'succeeded') }
}

/** A settled-execution summary string for the detail view. */
export function executionLabel(execution: ExecutionRecord): string {
  if (execution.result === 'succeeded') return 'succeeded'
  if (execution.result === 'failed') return 'failed'
  if (execution.result === 'cancelled') return 'cancelled'
  return 'running'
}
