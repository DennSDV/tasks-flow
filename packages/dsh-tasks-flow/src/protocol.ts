import type { TaskUpdatePatch } from './core/use-cases/task-update.ts'
import type { SetSchedulePatch } from './core/use-cases/task-schedule.ts'
import type { RunResultRecordInput, RunResultTextPatch } from './core/use-cases/task-result.ts'
import { MAX_COMMENT_LENGTH, SCHEDULE_STOP_REASONS, TAG_NAME_MAX_LENGTH, isGateMode, isQuestionKind, isReviewLevel, isRunResultFileAction, isTaskPermission, isTaskPriority, isTaskStatus, isTaskTagList, isTaskType, isTagInheritanceMode, type NewTaskInput, type QuestionContinuationIntent, type QuestionContinuationRoute, type ReworkOrigin, type ReviewLevel, type ScheduleStopReason, type TaskPermission, type TaskRecord, type TaskStatus, type TaskType } from './core/tasks.ts'
import { parseLedger } from './core/store.ts'
import { isValidTimeZone } from './core/schedule.ts'
import { sanitizeFreezeSnapshot, type FreezeSnapshot } from './core/freeze-snapshot.ts'
import { sanitizeHandover, type TaskHandoverInput } from './core/handover.ts'
import { TASKS_FLOW_MESSAGE_MAX_LENGTH, isTasksFlowExtensionPayload, normalizeTaskIntegrations, type TasksFlowExtensionPayload } from './core/extension.ts'
import type { ModelCatalogView } from './core/model-catalog.ts'
import type { TestInfraMode } from './core/test-infra.ts'
import type { TestInfraStatus } from './host/test-infra.ts'
import type { DoctorRunRecord } from './core/test-doctor.ts'
import type { TasksFlowTextLimits } from './core/text-limits.ts'
import { isTaskAttachmentList } from './core/attachment.ts'
import { isSkillSelectionList } from './core/skill-selection.ts'
import type { TasksFlowParseAnalysis } from './core/parse-analysis.ts'
import { normalizeParseAnalysis } from './core/parse-analysis.ts'
import type { ParseReportEnglishDraft } from './core/parse-report.ts'

export type { TasksFlowParseAnalysis, TasksFlowParseFeatureProposal } from './core/parse-analysis.ts'
import { isCardNumber } from './core/card-number.ts'
import { isCardIsolationMode } from './core/branch-isolation.ts'
import { isTestMode, normalizeTestAutoFix, type TestMode } from './core/test-gate.ts'
import type { FeatureSpendReport } from './core/feature-spend.ts'

/** Freeze payload carried by create/update actions after the gate (redacted in place). */
type FreezePayload = FreezeSnapshot & { redacted?: boolean; frozenBy?: string }

export const TASKS_FLOW_SCHEMA_VERSION = 22 as const
/** Ledger documents written before v22 (the files of a run result). */
export const TASKS_FLOW_PRE_RESULT_FILES_SCHEMA_VERSION = 21 as const
/** Ledger documents written before v21 (the card's archive of board test results). */
export const TASKS_FLOW_PRE_TEST_HISTORY_SCHEMA_VERSION = 20 as const
/** Ledger documents written before v20 (the number, the kind and the history of a question). */
export const TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION = 19 as const
/** Ledger documents written before v19 (the card's review level). */
export const TASKS_FLOW_PRE_REVIEW_LEVEL_SCHEMA_VERSION = 18 as const
/** Ledger documents written before v18 (the card's own isolation request). */
export const TASKS_FLOW_PRE_ISOLATION_MODE_SCHEMA_VERSION = 17 as const
/** Ledger documents written before v17 (the card's triage priority). */
export const TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION = 16 as const
/** Ledger documents written before v16 (the immutable card number). */
export const TASKS_FLOW_PRE_CARD_NUMBER_SCHEMA_VERSION = 15 as const
/** Ledger documents written before v15 (the card's informational related-card links). */
export const TASKS_FLOW_PRE_RELATED_LINKS_SCHEMA_VERSION = 14 as const
/** Ledger documents written before v14 (the card's branch isolation record). */
export const TASKS_FLOW_PRE_BRANCH_ISOLATION_SCHEMA_VERSION = 13 as const
/** Ledger documents written before v13 (the card kinds: feature, task, bug). */
export const TASKS_FLOW_PRE_TASK_TYPE_SCHEMA_VERSION = 12 as const
/** Ledger documents written before v12 (the card's test and review gates). */
export const TASKS_FLOW_PRE_GATES_SCHEMA_VERSION = 11 as const
/** Ledger documents written before v11 (the card's report request). */
export const TASKS_FLOW_LEGACY_SCHEMA_VERSION = 10 as const
/** Ledger documents written before v10 (the card run results). */
export const TASKS_FLOW_PRE_RUN_RESULTS_SCHEMA_VERSION = 9 as const
/** Ledger documents written before v9 (the label inheritance mode). */
export const TASKS_FLOW_PRE_TAG_INHERITANCE_SCHEMA_VERSION = 8 as const
/** Ledger documents written before v8 (the card's expected result). */
export const TASKS_FLOW_PRE_EXPECTED_RESULT_SCHEMA_VERSION = 7 as const
/** Ledger documents written before v7 (the card attachment metadata). */
export const TASKS_FLOW_PRE_ATTACHMENT_SCHEMA_VERSION = 6 as const
/** Ledger documents written before v6 (the scheduling mode and run budget). */
export const TASKS_FLOW_PRE_RUN_BUDGET_SCHEMA_VERSION = 5 as const
/** Ledger documents written before v5; migrated through the v5 normalization too. */
export const TASKS_FLOW_PRE_ACCEPTANCE_SCHEMA_VERSION = 4 as const
/** Ledger documents written before v4; migrated through the v4 normalization too. */
export const TASKS_FLOW_OLDER_SCHEMA_VERSION = 3 as const
/** Ledger documents written before v3; migrated through every later normalization too. */
export const TASKS_FLOW_OLDEST_SCHEMA_VERSION = 2 as const
/**
 * The last generation whose rules still need the Host zone stamped on them at
 * migration: v4 introduced the stored zone but a rule written without one must
 * stop following a later TZ change. A v5 rule already carries its zone (or
 * deliberately follows the Host), so it is NOT stamped again.
 */
export const TASKS_FLOW_ZONE_STAMP_SCHEMA_VERSION = 4 as const
/**
 * Every older generation the loader migrates in place. v5 only added the
 * per-execution acceptance block, v6 only added the scheduling mode and run
 * budget, v7 only added the card attachment metadata, v8 only added the
 * card's expected result, v9 only added the label inheritance mode, v10
 * only added the card run results, v11 only added the card's report
 * request, v12 only added the card's test and review gates, v13 only added
 * the card's kind, v14 only added the card's branch isolation record, v15
 * only added the card's informational related-card links, v16 only added
 * the card's immutable number, v17 only added the card's triage priority,
 * v18 only added the card's own isolation request, and v19 only added the
 * card's review level, v20 only added the number, the kind and the history of
 * a card question, v21 only added the card's archive of board test results, and
 * v22 only added the files of a run result (the list the board reads them by:
 * what the run did to every file and what the Host knows about the file
 * itself), so the migration is the normalization pass
 * that re-validates each row, stamps the kind its position implies, numbers
 * the cards written before numbers existed and numbers the questions of a
 * card written before the questions had numbers (a card written before the
 * priority simply has none, so nothing is back-filled for it, and a card
 * written before the review level carries the level its old gate mode meant,
 * so the retired field does not survive the load); a document from any listed
 * generation upgrades losslessly.
 */
export const TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS: readonly number[] = [
  TASKS_FLOW_PRE_RESULT_FILES_SCHEMA_VERSION,
  TASKS_FLOW_PRE_TEST_HISTORY_SCHEMA_VERSION,
  TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION,
  TASKS_FLOW_PRE_REVIEW_LEVEL_SCHEMA_VERSION,
  TASKS_FLOW_PRE_ISOLATION_MODE_SCHEMA_VERSION,
  TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION,
  TASKS_FLOW_PRE_CARD_NUMBER_SCHEMA_VERSION,
  TASKS_FLOW_PRE_RELATED_LINKS_SCHEMA_VERSION,
  TASKS_FLOW_PRE_BRANCH_ISOLATION_SCHEMA_VERSION,
  TASKS_FLOW_PRE_TASK_TYPE_SCHEMA_VERSION,
  TASKS_FLOW_PRE_GATES_SCHEMA_VERSION,
  TASKS_FLOW_LEGACY_SCHEMA_VERSION,
  TASKS_FLOW_PRE_RUN_RESULTS_SCHEMA_VERSION,
  TASKS_FLOW_PRE_TAG_INHERITANCE_SCHEMA_VERSION,
  TASKS_FLOW_PRE_EXPECTED_RESULT_SCHEMA_VERSION,
  TASKS_FLOW_PRE_ATTACHMENT_SCHEMA_VERSION,
  TASKS_FLOW_PRE_RUN_BUDGET_SCHEMA_VERSION,
  TASKS_FLOW_PRE_ACCEPTANCE_SCHEMA_VERSION,
  TASKS_FLOW_OLDER_SCHEMA_VERSION,
  TASKS_FLOW_OLDEST_SCHEMA_VERSION,
]
/**
 * HTTP route prefix the host half owns. Route paths live in one global
 * namespace, so this package claims a prefix of its own: two boards in one
 * profile must not answer each other's requests.
 */
export const TASKS_FLOW_API_PREFIX = '/api/tasks-flow'

/** Longest accepted caller identity on an external outcome record. */
export const EXTERNAL_INITIATOR_MAX_LENGTH = 200

/** Longest accepted free-text summary on an external outcome record. */
export const EXTERNAL_SUMMARY_MAX_LENGTH = 1_000

export type PowerPhase = 'disabled' | 'idle' | 'acquiring' | 'active' | 'error' | 'unsupported'

export interface TasksFlowPowerSnapshot {
  platform: string
  phase: PowerPhase
  enabled: boolean
  /** Identity of the board that owns this hold. */
  holder: string
  /** The board's own card runs that own a live session right now. */
  runningTasks: number
  /** The board's own launches that have not attached a session yet. */
  pendingLaunches: number
  /** The board's own armed schedules. */
  armedSchedules: number
  /** Whether the board could confirm its own running state. */
  sessionStateKnown: boolean
  lastError?: string
}

export interface TasksFlowSchedulerSnapshot {
  timeZone: string
  /** Opaque identity of the current Host ledger generation. */
  ledgerId?: string
  lastTickAt?: number
  error?: string
}

export interface TasksFlowSnapshot {
  schemaVersion: typeof TASKS_FLOW_SCHEMA_VERSION
  revision: number
  tasks: TaskRecord[]
  scheduler: TasksFlowSchedulerSnapshot
  power: TasksFlowPowerSnapshot
  /** Session-default permission the confirmation gate compares against. */
  sessionDefaultPermission?: TaskPermission
  /**
   * Deployment subtask depth limit (1..3). The browser mirrors it to enable or
   * disable the subtask controls; the Host ledger is the authority.
   */
  maxSubtaskDepth?: number
  /**
   * New-card defaults this deployment configures: what the create dialog opens
   * with, and what the create path fills an omitted target from when the caller
   * opts in (`applyCardDefaults`). A target the board configures nothing for is
   * omitted rather than published blank, so the browser can tell "no default
   * model" from "a blank one".
   */
  cardDefaults?: { mode?: string; permission?: TaskPermission; model?: string; reasoningEffort?: string }
  /**
   * Read-only summaries published by running extensions, keyed by extension id.
   * The board forwards them verbatim; it never interprets their shape.
   */
  extensions?: Record<string, unknown>
  /**
   * Monotonic counter bumped whenever any extension publishes, updates, or
   * withdraws its summary. Carried on both full snapshots and SSE frames so
   * browsers refetch `/state` when a provider publishes without touching the
   * task ledger revision.
   */
  extensionsRevision?: number
  /**
   * The attachment limits this deployment enforces, so the browser can refuse
   * an oversized selection before it uploads anything. The board's own caps
   * are the ceiling; a deployment whose attachment storage publishes stricter
   * image limits lowers the bounds it publishes here.
   */
  attachmentLimits?: {
    /** Maximum number of attachments one card may carry. */
    maxAttachments: number
    /** Maximum byte length of one attachment. */
    maxBytes: number
    /** Maximum byte length of all attachments of one card together. */
    maxTotalBytes: number
    /** Maximum number of IMAGES one card may carry (the per-message budget). */
    maxImages: number
    /** Maximum byte length of one image. */
    maxImageBytes: number
    /** Maximum byte length of all images of one card together (the per-message budget). */
    maxMessageImageBytes: number
  }
  /**
   * The text-length limits this board stores what a run produced under.
   *
   * The Host is the writer and the browser mirrors its board, so the limits
   * travel with the snapshot: a surface that applies the rules of a write
   * locally must bound the text the SAME way the Host does, or the card the
   * person sees before a refresh and the card the ledger holds are two
   * different texts.
   */
  textLimits?: Partial<TasksFlowTextLimits>
  /**
   * What every feature card cost: the tokens the feature and the cards inside
   * it spent, and the models those tokens came from.
   *
   * Only features are counted — a task is a leaf and a bug stands alone, so
   * neither has an inside to add up. The key is the feature's card id.
   */
  featureSpend?: Record<string, FeatureSpendReport>
  /**
   * What every card of a kind that spends tokens on its own cost.
   *
   * A research card and an experiment card stand alone: they own no list, so
   * there is nothing to add up inside them, but their own runs spend tokens
   * like any other card. Their spend is therefore counted IN the card, and
   * this map holds one report per such card, keyed by card id. The feature
   * summary above stays what it was: a total per feature, features only.
   */
  cardSpend?: Record<string, FeatureSpendReport>
  /**
   * The spend's revision: a counter that moves whenever the measured spend
   * moves.
   *
   * A card that runs spends tokens without writing a card, so the task
   * revision does not move while the numbers do. This counter is what tells
   * the browser that the spend it mirrors has gone stale. Absent means the
   * board measures no spend at all.
   */
  spendRevision?: number
}

/**
 * Body of `GET {TASKS_FLOW_API_PREFIX}/model-catalog`: the host model catalog the
 * board's model and reasoning-level choices come from. Served through the same
 * loopback / authenticated-proxy guard as the rest of the board API, and it
 * carries no credential material — model routes and level ids only.
 */
export interface TasksFlowModelCatalog {
  catalog: ModelCatalogView
}

/**
 * Body of `GET {TASKS_FLOW_API_PREFIX}/test-infra` (task T4, design 2026-12-13
 * §4.2, §4.5): the board's per-workspace test-infrastructure facts the settings
 * surface shows, served from the Host so the two settings surfaces cannot
 * disagree. It carries no new logic: every entry is the read of a Host method
 * the board already runs (`testInfraStatus`, `testDoctorStatus`), just gathered
 * for the browser. The workspace roster rides along because the plugin-page
 * settings surface has no workspace list of its own.
 */
export interface TasksFlowTestInfraSnapshot {
  /** One entry per workspace the deployment's registry knows, in registry order. */
  workspaces: TasksFlowTestInfraWorkspace[]
}

/** The test-infrastructure facts of one workspace, as the settings surface reads them. */
export interface TasksFlowTestInfraWorkspace {
  workspaceId: string
  title: string
  /** The configured mode: `auto` probes and holds, `off` silences the board. */
  mode: TestInfraMode
  /**
   * The fresh probe outcome, present only in mode `auto` when a base branch
   * could be read: `ready` / `missing` / `broken` / `no-code`. `no-code` is the
   * reason the settings surface shows instead of a bootstrap prompt.
   */
  status?: TestInfraStatus
  /** The one-line probe reason, when the probe carried one. */
  reason?: string
  /** Whether the doctor runs for this workspace (mode `off` always reads false). */
  doctorEnabled: boolean
  /** The cron the doctor follows; the daily default when none is configured. */
  doctorCron: string
  /** When the armed timer next fires (board clock, ms), while one is armed. */
  nextRunAt?: number
  /** The last recorded doctor run, absent until the first tick records one. */
  last?: DoctorRunRecord
}

/** SSE event frame: revision/scheduler/power (plus extension summary revision), never the task list. */
export interface TasksFlowEventPayload {
  revision: number
  extensionsRevision?: number
  /** The spend's revision, so a browser that mirrors an older one reads again. */
  spendRevision?: number
  scheduler: TasksFlowSchedulerSnapshot
  power: TasksFlowPowerSnapshot
}

/**
 * Request body of `POST {TASKS_FLOW_API_PREFIX}/parse` (issue #1540): the text
 * the user pasted plus the `provider/model` route that should parse it.
 */
export interface TasksFlowParseRequest {
  text: string
  /** Qualified route from the model picker; absent when no route was chosen. */
  model?: string
  /**
   * The language of the operator's interface.
   *
   * The browser reads the language its interface shows and sends the code;
   * the Host names it to the model as a FALLBACK for a note whose language
   * cannot be told. The wording of the report follows the note itself, so
   * the operator reads the report in the language they wrote in, and the
   * English wording rides beside it. An absent code leaves the choice to
   * the note the user pasted.
   */
  language?: string
  /**
   * The workspace the form targets, so the Host reads the skill roster of the
   * project the card would work in. The Host resolves the id to a path itself;
   * a path the browser names is never trusted.
   */
  workspaceId?: string
  /** The agent preset the form targets; the roster is read in its scope. */
  mode?: string
  /**
   * What the form is about to create: the kind of the card plus the cards
   * around it (the feature a task nests under, the source a duplicate copies).
   * The model reads it as prompt context only; every member is bounded and
   * untrusted, and an unusable block is dropped, never rejected outright.
   */
  context?: TasksFlowParseContext
}

/** One card the parse context names (the parent feature, the duplicate source). */
export interface TasksFlowParseCardRef {
  /** The kind of that card, one of the five known kinds. */
  type: TaskType
  /** Its title, bounded; prompt context only, never a lookup key. */
  title: string
}

/** The shape of the card the form is creating, as context for the model. */
export interface TasksFlowParseContext {
  /** The kind the form will create (a subtask form says "task"). */
  type: TaskType
  /** The feature the new task would nest under, when the form has one. */
  parent?: TasksFlowParseCardRef
  /** The card a duplicate started from, when the form is a copy. */
  source?: TasksFlowParseCardRef
}

/** Longest title the parse context carries for one related card. */
const PARSE_CONTEXT_TITLE_LIMIT = 200
/** Longest language code the parse request carries (characters). */
const PARSE_LANGUAGE_LIMIT = 16

/** The same draft in English: the wording the parse returned beside the user's. */
export type TasksFlowParseEnglishDraft = ParseReportEnglishDraft

/** Read one bounded card ref of the parse context; undefined when unusable. */
function parseContextRef(value: unknown): TasksFlowParseCardRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as { type?: unknown; title?: unknown }
  if (typeof record.type !== 'string' || !isTaskType(record.type)) return undefined
  if (typeof record.title !== 'string') return undefined
  const title = record.title.replace(/\s+/g, ' ').trim().slice(0, PARSE_CONTEXT_TITLE_LIMIT)
  if (title === '') return undefined
  return { type: record.type, title }
}

/** Read the bounded card context of a parse request; undefined drops it. */
function parseCardContext(value: unknown): TasksFlowParseContext | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as { type?: unknown; parent?: unknown; source?: unknown }
  if (typeof record.type !== 'string' || !isTaskType(record.type)) return undefined
  const context: TasksFlowParseContext = { type: record.type }
  const parent = record.parent === undefined ? undefined : parseContextRef(record.parent)
  if (parent !== undefined) context.parent = parent
  const source = record.source === undefined ? undefined : parseContextRef(record.source)
  if (source !== undefined) context.source = source
  return context
}

/** Draft fields a parse returns; the user reviews them before creating the task. */
export interface TasksFlowParseDraft {
  title: string
  description: string
  prompt: string
  /**
   * The kind of card the note asks for, when the note says one.
   *
   * A note about a change that stays in the project is a `feature`, a note
   * about what is broken is a `bug`, a note that asks to figure something out
   * is a `research`, and a note that asks to try a change out is an
   * `experiment`. The kind is absent when the note says nothing about it, and
   * the form then keeps the kind the operator picked.
   */
  type?: TaskType
  /**
   * What a correct outcome of the card looks like, when the note carries one.
   *
   * A research card and an experiment card must state it, so a parse that
   * lands on one of those kinds fills this field too.
   */
  expectedResult?: string
  /**
   * The structured review of the work, when the model returned a usable one:
   * skills, tools, a feature-container proposal, context, constraints,
   * dependencies, risks, unknowns and the definition of done. The form shows
   * it for review; nothing in it reaches the ledger without the operator.
   */
  analysis?: TasksFlowParseAnalysis
  /**
   * The same draft in English, when the model returned one.
   *
   * The report the operator reviews is bilingual: every section carries the
   * wording of the user's language and the English one beside it, and the
   * operator adds either version to the card. The kind is not repeated
   * here: a kind is a name of a type, not a wording.
   */
  english?: TasksFlowParseEnglishDraft
  /**
   * The language the main wording is written in, when the model named it.
   *
   * The wording follows the note the operator pasted, so this is the
   * language of that note and not the language of the interface. The board
   * uses the code to label the wording it shows; an absent code leaves the
   * report unlabelled rather than guessing.
   */
  language?: string
}

/** Strict parse of a `/parse` request body; undefined rejects the request. */
export function parseTaskParseRequest(value: unknown): TasksFlowParseRequest | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as { text?: unknown; model?: unknown; workspaceId?: unknown; mode?: unknown; language?: unknown; context?: unknown }
  if (typeof record.text !== 'string' || record.text.trim() === '') return undefined
  if (record.model !== undefined && typeof record.model !== 'string') return undefined
  if (record.workspaceId !== undefined && typeof record.workspaceId !== 'string') return undefined
  if (record.mode !== undefined && typeof record.mode !== 'string') return undefined
  if (record.language !== undefined && typeof record.language !== 'string') return undefined
  const model = typeof record.model === 'string' ? record.model.trim() : ''
  const workspaceId = typeof record.workspaceId === 'string' ? record.workspaceId.trim() : ''
  const mode = typeof record.mode === 'string' ? record.mode.trim() : ''
  // The interface language is a code the browser read from its own
  // interface: an unusable one is dropped, so the parse falls back to the
  // language of the note instead of failing.
  const language = typeof record.language === 'string' ? record.language.trim().slice(0, PARSE_LANGUAGE_LIMIT) : ''
  // The card context is advisory prompt material: an unusable block is
  // dropped so a stale form still parses, never rejected with the request.
  const context = record.context === undefined ? undefined : parseCardContext(record.context)
  return {
    text: record.text,
    ...(model === '' ? {} : { model }),
    ...(workspaceId === '' ? {} : { workspaceId }),
    ...(mode === '' ? {} : { mode }),
    ...(language === '' ? {} : { language }),
    ...(context === undefined ? {} : { context }),
  }
}

/** Whether a decoded reply carries the three draft strings the form accepts. */
export function isTaskParseDraft(value: unknown): value is TasksFlowParseDraft {
  if (typeof value !== 'object' || value === null) return false
  const record = value as { title?: unknown; description?: unknown; prompt?: unknown; type?: unknown; expectedResult?: unknown; english?: unknown; language?: unknown }
  if (typeof record.title !== 'string' || typeof record.description !== 'string' || typeof record.prompt !== 'string') return false
  // The kind and the expected result are optional, but a kind this board does
  // not know is no kind at all: it is dropped rather than carried to the form.
  if (record.type !== undefined && (typeof record.type !== 'string' || !isTaskType(record.type))) return false
  if (record.expectedResult !== undefined && typeof record.expectedResult !== 'string') return false
  if (record.language !== undefined && typeof record.language !== 'string') return false
  return true
}

/**
 * The English wording of a parse draft, when the reply carried a usable one.
 *
 * A malformed English object is dropped rather than rejected: the report
 * then falls back to the wording of the user's language, which is a shorter
 * report, not a broken parse.
 *
 * @param value - the raw `english` member of the reply.
 * @returns the English draft, or undefined when there is none to use.
 */
export function readParseEnglishDraft(value: unknown): TasksFlowParseEnglishDraft | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as { title?: unknown; description?: unknown; prompt?: unknown; expectedResult?: unknown; analysis?: unknown }
  if (typeof record.title !== 'string' || typeof record.description !== 'string' || typeof record.prompt !== 'string') return undefined
  if (record.expectedResult !== undefined && typeof record.expectedResult !== 'string') return undefined
  const analysis = normalizeParseAnalysis(record.analysis)
  return {
    title: record.title,
    description: record.description,
    prompt: record.prompt,
    ...(record.expectedResult === undefined ? {} : { expectedResult: record.expectedResult }),
    ...(analysis === undefined ? {} : { analysis }),
  }
}

export type TasksFlowAction =
  | { kind: 'import'; sourceId: string; tasks: TaskRecord[] }
  | { kind: 'create'; id: string; input: NewTaskInput }
  | { kind: 'update'; taskId: string; patch: TaskUpdatePatch }
  | { kind: 'delete'; taskId: string }
  | { kind: 'move'; taskId: string; status: TaskStatus }
  /**
   * Change the place of a card INSIDE its own column.
   *
   * The board's order inside a column is the ledger's order, so this action
   * moves the card in the ledger instead of rewriting it. The anchor is the
   * card it lands next to; without one the card lands at the end of its own
   * column (a drop on the empty space of a column). The card and the anchor
   * must share a column — moving between columns is the `move` action.
   */
  | { kind: 'reorder'; taskId: string; anchorTaskId?: string; position?: 'before' | 'after' }
  | { kind: 'archive'; taskId: string }
  | { kind: 'restore'; taskId: string }
  | { kind: 'settle'; taskId: string }
  /**
   * Record an outcome an agent OUTSIDE the Host produced (issue #1826).
   *
   * It writes a real execution record, so the terminal column and the run
   * history both derive from that one record instead of a bare column edit.
   * `cancelled` is deliberately absent: nothing outside a DSH session may
   * claim the Host closed a run, and `running` must stay Host-only.
   */
  | {
    kind: 'record-external-outcome'
    taskId: string
    result: 'succeeded' | 'failed'
    initiatedBy: string
    /** Success: stored as the execution summary. Failure: stored as the error text. */
    summary?: string
    /** Id the execution record takes, so a handle returned at launch stays valid. */
    executionId?: string
    /** Instant the outside run started (ms epoch); the record starts there instead of at settlement. */
    startedAt?: number
    /** Failure only: stable machine-readable code. */
    errorCode?: string
    /** Failure only: one line on whether and how to retry. */
    retryHint?: string
  }
  | { kind: 'set-schedule'; taskId: string; patch: SetSchedulePatch }
  | { kind: 'run'; taskId: string }
  | { kind: 'rerun'; taskId: string }
  /**
   * Re-run an executed card in its own session, carrying rework instructions as
   * this run's additional input. Every run gate applies exactly as it does to
   * `rerun`, and the card's frozen content is never rewritten.
   */
  | { kind: 'rework'; taskId: string; instructions: string; origin?: ReworkOrigin }
  | { kind: 'confirm-permission'; taskId: string }
  /**
   * Confirm the phase a card waits in.
   *
   * The person confirms the phase the card is in RIGHT NOW; where the card
   * goes afterwards is the card's own business — its gates decide that. The
   * action carries no column, so nobody has to know in advance which column
   * the card belongs in.
   */
  | { kind: 'approve-phase'; taskId: string }
  /**
   * Send a card back to work, with the comment that says what has to change.
   *
   * The comment is the point of the action: it is kept on the card, so the
   * next person — and the next run — reads what the operator wrote.
   */
  | { kind: 'return-to-work'; taskId: string; comment: string }
  /**
   * Answer one open question of a card with a run of its own.
   *
   * The operator reads a question the work raised and says something about it.
   * An `explain` answer asks the model to explain the question from what it
   * already knows: it changes nothing, it closes nothing, and the card returns
   * to the column it stood in. An `instruction` answer is work: the model acts
   * on the operator's words, may close the question, and may raise new ones.
   *
   * The `route` says which conversation the answer runs in — the one the card
   * worked in (`reuse`), or a fresh one (`new`) — and the gates, when stated,
   * are the stages THIS answer goes through instead of the card's own. Only an
   * instruction may carry gates, and they are refused where the card cannot
   * have those stages at all.
   */
  | {
    kind: 'question-continuation'
    taskId: string
    questionId: string
    intent: QuestionContinuationIntent
    words?: string
    route: QuestionContinuationRoute
    needReview?: boolean
    reviewLevel?: ReviewLevel
    testMode?: TestMode
    testAutoFix?: number
    /**
     * Whether the run the card already has absorbs the answer.
     *
     * This is the HOST's own knowledge, never the caller's: the Host service
     * inspects the open run and sets this flag only after it saw that the run
     * stopped to ask a person something. The wire parser refuses the field, so
     * an outside caller cannot claim a waiting run that is not there.
     */
    absorbed?: true
  }
  /**
   * Send a card whose board test came out red back to work.
   *
   * The move is the person's answer to a red test: the card goes back to work
   * with the red checks and the tail of the script's output in the prompt of
   * the run that opens, and the counter of spent automatic fixes starts again
   * at zero.
   */
  | { kind: 'test-rework'; taskId: string }
  /**
   * Accept the board's own test as it is.
   *
   * The move is the person's answer to a red test: an isolated card is merged
   * into the base branch even though its test was red, and a card without
   * isolation is closed. The card keeps the mark that a person took the
   * result as it is, and the red checks that person looked at.
   */
  | { kind: 'test-accept'; taskId: string }
  /**
   * Stop the automatic review a card is under.
   *
   * The move is the operator's answer to a review that reads as stalled: the
   * reviewer session is cancelled, the round is concluded without a verdict,
   * and the card keeps waiting in the review column for a person. Only a card
   * whose review is LIVE (pending or recorded) can be stopped.
   */
  | { kind: 'stop-review'; taskId: string }
  /**
   * Repeat the automatic review of a card whose review FAILED.
   *
   * A round that ended without a verdict — a crashed session, a silence, a
   * review that could not be isolated, a review a person stopped — judged
   * nothing, and the card waits in the review column for a person. This
   * action puts the card back into the review queue: the board opens a new
   * reviewer for the same work. The action carries no column and no verdict:
   * the card's own gates and the board's own rules decide what happens next.
   */
  | { kind: 'retry-review'; taskId: string }
  /**
   * Approve the work of a card whose review FAILED, by hand.
   *
   * The move is the person's own verdict on work that nobody judged: the card
   * carries the approval, and it leaves the review column for the stages that
   * follow a review. The action carries no column and no verdict of its own:
   * the board writes its own approval, exactly like the one a confirmed phase
   * writes.
   */
  | { kind: 'approve-review'; taskId: string }
  | { kind: 'set-parent'; taskId: string; parentId: string | null }
  /**
   * Link one card to another as a logically related card, or unlink it again.
   *
   * The link is INFORMATION ONLY: it says the two cards belong to the same
   * piece of work, so a run of this card may take the other's functionality
   * and context into account. It grants no power: the linked card is never
   * started, never re-parented, never moved and never given a subtask by this
   * card. `linked: false` removes the link.
   */
  | { kind: 'set-related'; taskId: string; relatedTaskId: string; linked: boolean }
  /**
   * Write what a run produced into the card's own run-result history.
   *
   * A result is written while the run is still OPEN, so this action is not
   * frozen card content: the rules that bound a record, that keep the facts
   * of a run unrewritable and that refuse an archived card live in
   * `core/use-cases/task-result.ts`.
   */
  | { kind: 'report-result'; taskId: string; operation: 'record'; record: RunResultRecordInput }
  | { kind: 'report-result'; taskId: string; operation: 'update'; resultId: string; patch: RunResultTextPatch }
  | { kind: 'report-result'; taskId: string; operation: 'delete'; resultId: string }
  | { kind: 'report-result'; taskId: string; operation: 'clear' }
  /**
   * Close one open question of the card by its id.
   *
   * The questions live on the card, so this write touches the card's list of
   * open questions and nothing else: the history of the runs is not rewritten
   * by it.
   */
  | { kind: 'report-result'; taskId: string; operation: 'resolve-question'; questionId: string }
  /**
   * Add the person's own words to the history of one open question.
   *
   * This is an OPERATOR action: the board offers it to the person, and the
   * agent tool does not carry it, so a model cannot speak in the person's
   * voice. The `decision` flag is the person's own mark of an architectural
   * decision; the rules live in `core/use-cases/task-result.ts`. A comment may
   * link to an explanation the question carries by the id of its head entry, so
   * that the person's line opens the window of that explanation instead of
   * repeating its text.
   */
  | { kind: 'report-result'; taskId: string; operation: 'comment-question'; questionId: string; text: string; decision?: boolean; linksExplanation?: string }
  /**
   * Answer one open question with what a run already knows.
   *
   * The answer is the model's: it lands in the history of the question as an
   * explanation, the question keeps its state, and the decision flag of the
   * person is never set by it.
   */
  | { kind: 'report-result'; taskId: string; operation: 'answer-question'; questionId: string; text: string; executionId?: string }
  /**
   * Return one closed question to the open list, keeping its history.
   *
   * An OPERATOR action, like the comment: only a person decides that a
   * question closed too early is open again.
   */
  | { kind: 'report-result'; taskId: string; operation: 'reopen-question'; questionId: string }
  /**
   * Remove the latest explanation the model wrote on one open question.
   *
   * An OPERATOR action, like the comment: the person decides the explanation
   * says nothing worth keeping, the entry goes away and the question offers
   * the Explain run again. The rules live in `core/use-cases/task-result.ts`.
   */
  | { kind: 'report-result'; taskId: string; operation: 'delete-explanation'; questionId: string }
  /**
   * Let the latest explanation of a question replace the text of the question.
   *
   * An OPERATOR action: the explanation settles what the question is about, so
   * it becomes the question's own text and its entry is removed. The question
   * keeps the state it had.
   */
  | { kind: 'report-result'; taskId: string; operation: 'question-from-explanation'; questionId: string }
  /**
   * Turn one open question of a card into a card of its own.
   *
   * The action is the escalation itself: the card is created and the question
   * is marked as escalated in ONE write, so the board never shows a question
   * that points at a card which does not exist. The rules of the escalation
   * (the title of the new card, the description that names the source card
   * and the run, the place the new card may live) live in
   * `core/use-cases/task-escalation.ts`.
   */
  | {
    kind: 'escalate-question'
    taskId: string
    questionId: string
    type: 'task' | 'bug' | 'feature' | 'research'
    words?: string
    /**
     * The gates the new card is born with.
     *
     * The escalation hands a question to a card of its own, so the gates of
     * that card are the permanent settings of a new card rather than a
     * one-run override. A gate the caller does not state is the default of the
     * board, exactly as in the create dialog.
     */
    needReview?: boolean
    /** The level of the review the new card takes. */
    reviewLevel?: ReviewLevel
    /** The test gate of the new card. */
    testMode?: TestMode
    /** How many automatic fixes a red test of the new card may spend. */
    testAutoFix?: number
  }

  /** Ledger-wide label management; see core/use-cases/task-tag.ts. */
  | { kind: 'rename-tag'; from: string; to: string }
  | { kind: 'delete-tag'; name: string }
  | { kind: 'extension-action'; extensionId: string; action: string; taskId?: string; payload?: TasksFlowExtensionPayload }

export interface TasksFlowActionEnvelope {
  requestId: string
  action: TasksFlowAction
  /**
   * Session id of the DSH session issuing the action, for the execution audit
   * trail (issue #6). Client-asserted, not a trust boundary; parsed only as a
   * bounded non-empty string and recorded on opened executions / freeze stamps.
   */
  initiator?: string
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key))
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

const FORBIDDEN_IMPORT_FIELDS = new Set(['args', 'command', 'executable', 'powershell', 'shell'])

function hasForbiddenImportField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenImportField)
  const row = record(value)
  if (row === undefined) return false
  return Object.entries(row).some(([key, nested]) => FORBIDDEN_IMPORT_FIELDS.has(key.toLowerCase()) || hasForbiddenImportField(nested))
}

function optionalFiniteNumber(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value))
}

/** Whether a stop-reason field names a reason this build understands. */
function validStopReason(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && SCHEDULE_STOP_REASONS.includes(value as ScheduleStopReason))
}

/**
 * Whether an imported schedule rule is structurally usable. A one-shot must
 * carry its planned instant and a recurring rule its cron expression; the
 * counter and stop record are optional (a rule written before them simply has
 * none), but a value that IS present must be usable so the import cannot smuggle
 * a rule the scheduler would misread.
 */
function validImportedSchedule(value: unknown): boolean {
  const schedule = record(value)
  if (schedule === undefined || typeof schedule.enabled !== 'boolean') return false
  if (schedule.mode !== undefined && schedule.mode !== 'cron' && schedule.mode !== 'once') return false
  if (schedule.mode === 'once') {
    if (typeof schedule.at !== 'number' || !Number.isFinite(schedule.at)) return false
  } else if (typeof schedule.cron !== 'string') {
    return false
  }
  if (schedule.cron !== undefined && typeof schedule.cron !== 'string') return false
  if (schedule.at !== undefined && (typeof schedule.at !== 'number' || !Number.isFinite(schedule.at))) return false
  if (schedule.maxRuns !== undefined
    && (typeof schedule.maxRuns !== 'number' || !Number.isInteger(schedule.maxRuns) || schedule.maxRuns < 1)) return false
  if (schedule.runCount !== undefined
    && (typeof schedule.runCount !== 'number' || !Number.isInteger(schedule.runCount) || schedule.runCount < 0)) return false
  if (!optionalFiniteNumber(schedule.nextRunAt) || !optionalFiniteNumber(schedule.lastTriggeredAt)) return false
  if (!optionalFiniteNumber(schedule.endedAt) || !optionalFiniteNumber(schedule.skippedAt)) return false
  if (!validStopReason(schedule.endedReason) || !validStopReason(schedule.skippedReason)) return false
  if (schedule.timeZone !== undefined
    && (typeof schedule.timeZone !== 'string' || !isValidTimeZone(schedule.timeZone))) return false
  return true
}

function validImportedKnownFields(value: Record<string, unknown>): boolean {
  // Tags are validated (not repaired) on the import path: an imported task
  // must carry a well-formed list or none at all, so a hand-edited export
  // cannot smuggle a malformed tag past the gate.
  if (value.tags !== undefined && !isTaskTagList(value.tags)) return false
  // The skills the card names ride the import like the other card settings: a
  // present list must be a well-formed one, so a hand-edited export cannot
  // smuggle a name no skill could be loaded by.
  if (value.skills !== undefined && !isSkillSelectionList(value.skills)) return false
  // The model pin is carried by the import (with the level bound to it), so a
  // non-string value is refused here like the other carried known fields.
  if (value.model !== undefined && typeof value.model !== 'string') return false
  // The expected result rides the import like the other human-written text, so
  // a non-string value is refused here rather than repaired on the way in.
  if (value.expectedResult !== undefined && typeof value.expectedResult !== 'string') return false
  // The report request rides the import like the other card settings, so a
  // non-boolean value is refused here rather than repaired on the way in.
  if (value.reportResults !== undefined && typeof value.reportResults !== 'boolean') return false
  // The two workflow gates ride the import the same way: a plain boolean says
  // whether the stage applies, and the mode beside it is a closed pair.
  if (value.needTest !== undefined && typeof value.needTest !== 'boolean') return false
  if (value.needReview !== undefined && typeof value.needReview !== 'boolean') return false
  if (value.needTestMode !== undefined && !isGateMode(value.needTestMode)) return false
  // The review level rides the import like the other card settings: a closed
  // set of four names. The retired mode is still accepted beside it for one
  // release cycle (a backup written by an older build names only that), and
  // the import's normalization turns it into the level it means.
  if (value.reviewLevel !== undefined && !isReviewLevel(value.reviewLevel)) return false
  if (value.needReviewMode !== undefined && !isGateMode(value.needReviewMode)) return false
  // The test gate of the card rides the import like the other card settings:
  // the mode is a closed set of three names, and the number of automatic fixes
  // is a whole number inside the supported range.
  if (value.testMode !== undefined && !isTestMode(value.testMode)) return false
  if (value.testAutoFix !== undefined && normalizeTestAutoFix(value.testAutoFix) === undefined) return false
  // The kind of the card rides the import: a name this build does not know is
  // refused here rather than repaired on the way in, because the shape of the
  // tree is decided by the kind.
  if (value.type !== undefined && !isTaskType(value.type)) return false
  // The number of the card rides the import like the rest of its own facts; a
  // value that is not a usable number is refused here, because a card numbered
  // zero or "seven" would break the numbering of its project.
  if (value.number !== undefined && !isCardNumber(value.number)) return false
  // The inheritance mode is carried by the import like the other card
  // settings, so a value this build does not know is refused here rather than
  // repaired on the way in.
  if (value.tagInheritance !== undefined && !isTagInheritanceMode(value.tagInheritance)) return false
  // The triage priority rides the import like the other card settings: a name
  // this build does not know is refused here rather than repaired on the way in.
  if (value.priority !== undefined && !isTaskPriority(value.priority)) return false
  // The isolation request rides the import like the other card settings: a name
  // this build does not know is refused here rather than repaired on the way in.
  if (value.isolationMode !== undefined && !isCardIsolationMode(value.isolationMode)) return false
  // The record of the labels a card inherited is a list of names; a malformed
  // list is refused rather than half-read.
  if (value.inheritedTags !== undefined
    && (!Array.isArray(value.inheritedTags) || value.inheritedTags.some(name => typeof name !== 'string'))) return false
  // The counter of the card's next question number rides the import beside the
  // questions it numbers: a malformed counter is refused here rather than
  // repaired on the way in, because a repaired counter could hand out a number
  // the card already spent.
  if (value.questionNextNumber !== undefined
    && !(typeof value.questionNextNumber === 'number' && Number.isInteger(value.questionNextNumber) && value.questionNextNumber >= 1)) return false
  if (value.integrations !== undefined && normalizeTaskIntegrations(value.integrations) === undefined) return false
  // Security gate (adversarial scenario e): import does not accept
  // attachments - older browser exports never carry attachments, so an import
  // claiming attachments must be refused instead of letting an unvalidated
  // reference into the ledger.
  if (value.attachments !== undefined) return false
  if (value.schedule !== undefined && !validImportedSchedule(value.schedule)) return false
  if (value.executions !== undefined) {
    if (!Array.isArray(value.executions)) return false
    for (const item of value.executions) {
      const execution = record(item)
      if (execution === undefined || typeof execution.id !== 'string' || !optionalString(execution.sessionId)) return false
      if (typeof execution.startedAt !== 'number' || !Number.isFinite(execution.startedAt)) return false
      if (!optionalFiniteNumber(execution.endedAt) || !optionalString(execution.error)) return false
      if (execution.result !== undefined && !['succeeded', 'failed', 'cancelled'].includes(String(execution.result))) return false
      if (execution.initiatedBy !== undefined && typeof execution.initiatedBy !== 'string') return false
      // An imported external marker is accepted (it is a declaration an
      // operator made about their own board), but it is still just a boolean:
      // the acceptance block below is what must never arrive from an import.
      if (execution.external !== undefined && typeof execution.external !== 'boolean') return false
      if (execution.frozenBy !== undefined && typeof execution.frozenBy !== 'string') return false
      if (execution.frozenAt !== undefined && typeof execution.frozenAt !== 'number') return false
      if (execution.promptSnapshot !== undefined && typeof execution.promptSnapshot !== 'string') return false
      if (execution.titleSnapshot !== undefined && typeof execution.titleSnapshot !== 'string') return false
    }
  }
  return true
}

function importedTask(value: unknown): TaskRecord | undefined {
  const input = record(value)
  if (input === undefined || hasForbiddenImportField(input) || !validImportedKnownFields(input)) return undefined
  const task = parseLedger(JSON.stringify([value]))[0]
  if (task === undefined) return undefined
  return {
    id: task.id,
    title: task.title,
    // The number of the card rides the import so a backup keeps its labels:
    // the Host never lets an import REWRITE the number of a card it already
    // numbered, and numbers an incoming card that collides with a live one.
    ...(task.number === undefined ? {} : { number: task.number }),
    description: task.description,
    prompt: task.prompt,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    executions: task.executions.map(execution => ({
      id: execution.id,
      sessionId: execution.sessionId,
      startedAt: execution.startedAt,
      endedAt: execution.endedAt,
      result: execution.result,
      error: execution.error,
      ...(execution.initiatedBy === undefined ? {} : { initiatedBy: execution.initiatedBy }),
      ...(execution.external === true ? { external: true } : {}),
      ...(execution.frozenAt === undefined ? {} : { frozenAt: execution.frozenAt }),
      ...(execution.frozenBy === undefined ? {} : { frozenBy: execution.frozenBy }),
      ...(execution.promptSnapshot === undefined ? {} : { promptSnapshot: execution.promptSnapshot }),
      ...(execution.titleSnapshot === undefined ? {} : { titleSnapshot: execution.titleSnapshot }),
    })),
    // The rule was already reconstructed field by field by parseLedger (which
    // is what drops an unknown or malformed field), so the import keeps that
    // normalized shape: mode, planned instant, run counter and stop record all
    // travel with it.
    ...(task.schedule === undefined ? {} : { schedule: { ...task.schedule } }),
    // The lineage link rides the import; the Host repairs a link whose parent
    // is missing from the merged ledger instead of trusting the export.
    ...(task.parentId === undefined ? {} : { parentId: task.parentId }),
    ...(task.workspaceId === undefined ? {} : { workspaceId: task.workspaceId }),
    ...(task.mode === undefined ? {} : { mode: task.mode }),
    // The model pin rides the import together with the level bound to it: the
    // two are one pair, and an imported level without its model would run at
    // whatever route the session happens to be on. Blank text means "no pin",
    // like every other target, so it is not carried as a pin of its own.
    ...(typeof task.model !== 'string' || task.model.trim() === '' ? {} : { model: task.model }),
    ...(task.permission === undefined ? {} : { permission: task.permission }),
    // The reasoning effort rides the import like the other execution targets: it
    // is the user's own card preference, not a verdict.
    ...(task.reasoningEffort === undefined ? {} : { reasoningEffort: task.reasoningEffort }),
    ...(task.reuseSession === undefined ? {} : { reuseSession: task.reuseSession }),
    // The triage priority is card content of the setting kind: it rides the
    // import so a backup keeps how the operator ranked the card.
    ...(task.priority === undefined ? {} : { priority: task.priority }),
    // The isolation request is a card setting: it says where the next run of
    // this card is supposed to happen, so it rides the import like the other
    // card settings do.
    ...(task.isolationMode === undefined ? {} : { isolationMode: task.isolationMode }),
    ...(task.archivedAt === undefined ? {} : { archivedAt: task.archivedAt }),
    ...(task.freeze === undefined ? {} : { freeze: task.freeze }),
    ...(task.handover === undefined ? {} : { handover: task.handover }),
    ...(task.tags === undefined ? {} : { tags: task.tags }),
    // The skills the card names for its runs are card settings: they say what
    // the NEXT run is told to load, so they ride the import like the labels
    // do.
    ...(task.skills === undefined ? {} : { skills: task.skills }),
    // The inheritance mode is card content: it says what the children of this
    // card are given, so it rides the import like the labels do. The record of
    // the inherited copies rides with it, so the split between the child's own
    // labels and the inherited ones survives the import.
    ...(task.tagInheritance === undefined ? {} : { tagInheritance: task.tagInheritance }),
    ...(task.inheritedTags === undefined ? {} : { inheritedTags: task.inheritedTags }),
    // The expected result is human-written card content, so it rides the
    // import like the description and the prompt do.
    ...(task.expectedResult === undefined ? {} : { expectedResult: task.expectedResult }),
    // The report request is card content: it says what the run of this card
    // is asked to write down, so it rides the import like the description and
    // the prompt do.
    ...(task.reportResults === undefined ? {} : { reportResults: task.reportResults }),
    // The run results are the card's own history: they ride the import like
    // the description and the prompt do, so a browser backup that carries them
    // does not lose them on the way in. The records are normalized by
    // `parseLedger` above, exactly like every other stored record.
    ...(task.runResults === undefined ? {} : { runResults: task.runResults }),
    // The open questions ride the import with the run results: they are the
    // card's own history of what its runs left for a human, so a browser
    // backup that carries them does not lose them on the way in. The counter
    // of the next number rides with them, because a number is handed out once:
    // an incoming card that lost its counter would read its own highest number
    // and could hand out a number it already spent.
    ...(task.openQuestions === undefined ? {} : { openQuestions: task.openQuestions }),
    ...(task.questionNextNumber === undefined ? {} : { questionNextNumber: task.questionNextNumber }),
    // The isolation record is NOT carried by the import: it names the paths of
    // the Host's own filesystem, and a browser document may not point the Host
    // at a checkout or a repository of its own choosing. The card keeps the
    // record the Host wrote for it instead (see `mergeTaskRecords`).
    // The two workflow gates are card settings: they say which stage the card
    // waits for after its run, so they ride the import like the description
    // and the prompt do.
    ...(task.needTest === undefined ? {} : { needTest: task.needTest }),
    ...(task.needTestMode === undefined ? {} : { needTestMode: task.needTestMode }),
    // The test gate of the card rides the import like the other card
    // settings: it says which stage the card waits for after its run.
    ...(task.testMode === undefined ? {} : { testMode: task.testMode }),
    ...(task.testAutoFix === undefined ? {} : { testAutoFix: task.testAutoFix }),
    ...(task.needReview === undefined ? {} : { needReview: task.needReview }),
    ...(task.reviewLevel === undefined ? {} : { reviewLevel: task.reviewLevel }),
    // The kind of the card rides the import: it says what shape the card
    // takes in the tree, so it travels like the description and the prompt.
    ...(task.type === undefined ? {} : { type: task.type }),
    ...(task.integrations === undefined ? {} : { integrations: task.integrations }),
    // Security gate (adversarial scenario b): import is not a human
    // confirmation action, so every confirmation stamp is stripped - a binding
    // above the session default permission that entered through import must
    // re-arm the confirm-permission gate.
  }
}

/**
 * Gate a freeze payload from the wire: same T2 security gates as the parser
 * (slash-command taint rejects, sensitive patterns redact in place, 8 KiB
 * per-field cap). Returns the sanitized payload, or undefined when rejected.
 */
function freezePayload(value: unknown): FreezePayload | undefined {
  const result = sanitizeFreezeSnapshot(value, ['redacted', 'frozenBy'])
  if (!result.ok) return undefined
  const frozenBy = result.extras.frozenBy
  if (frozenBy !== undefined && (typeof frozenBy !== 'string' || frozenBy === '')) return undefined
  return {
    ...result.snapshot,
    ...(result.redacted || result.extras.redacted === true ? { redacted: true } : {}),
    ...(frozenBy === undefined ? {} : { frozenBy }),
  }
}

/**
 * Gate a handover bundle from the wire: exact keys, bounded string targets,
 * a known permission, and a bounded references list. Returns the sanitized
 * bundle, or undefined when rejected.
 */
function handoverPayload(value: unknown): TaskHandoverInput | undefined {
  return sanitizeHandover(value)
}

function createInput(value: unknown): value is NewTaskInput {
  const input = record(value)
  if (input === undefined || !exactKeys(input, ['title', 'description', 'prompt', 'expectedResult', 'reportResults', 'type', 'parentId', 'workspaceId', 'mode', 'permission', 'schedule', 'freeze', 'handover', 'model', 'reasoningEffort', 'applyCardDefaults', 'reuseSession', 'tags', 'tagInheritance', 'integrations', 'attachments', 'isolationMode', 'priority', 'testMode', 'testAutoFix', 'needReview', 'reviewLevel', 'skills'])) return false
  if (input.parentId !== undefined && (typeof input.parentId !== 'string' || input.parentId.trim() === '')) return false
  if (typeof input.title !== 'string' || typeof input.description !== 'string' || typeof input.prompt !== 'string') return false
  // The expected result is free text like the prompt: the gate keeps a
  // malformed value off the ledger, the use case trims it.
  if (!optionalString(input.expectedResult)) return false
  // The report request is a plain boolean: only a real boolean rides the wire.
  if (input.reportResults !== undefined && typeof input.reportResults !== 'boolean') return false
  // The kind of the new card is a closed set of three names; the create use
  // case decides which of them fits the position the card is created in.
  if (input.type !== undefined && !isTaskType(input.type)) return false
  // The reasoning effort is an adapter-owned id the Host resolves against the
  // live model catalog, so this gate only keeps a malformed value (a number, an
  // object, null) off the ledger; blank text means "inherit" like every other
  // pinned target.
  if (!optionalString(input.workspaceId) || !optionalString(input.mode) || !optionalString(input.model) || !optionalString(input.reasoningEffort)) return false
  if (input.applyCardDefaults !== undefined && typeof input.applyCardDefaults !== 'boolean') return false
  if (input.reuseSession !== undefined && typeof input.reuseSession !== 'boolean') return false
  // The isolation request is a closed pair of names this build knows: a name
  // from a future version is refused here rather than stored and guessed at.
  if (input.isolationMode !== undefined && !isCardIsolationMode(input.isolationMode)) return false
  if (input.permission !== undefined && !isTaskPermission(input.permission)) return false
  // The triage rank the card is born with: a closed name this build knows, so
  // a rank of a future version is refused here rather than stored and guessed
  // at. Absent means "not ranked" - the card is created exactly as it was
  // before the creation surface offered the choice.
  if (input.priority !== undefined && !isTaskPriority(input.priority)) return false
  // The test gate of the new card: the mode is a closed set of three names,
  // and the number of automatic fixes is a whole number inside the supported
  // range.
  if (input.testMode !== undefined && !isTestMode(input.testMode)) return false
  if (input.testAutoFix !== undefined && normalizeTestAutoFix(input.testAutoFix) === undefined) return false
  // The review gate of the new card: the flag is a plain boolean, and the
  // level is a closed set of four names.
  if (input.needReview !== undefined && typeof input.needReview !== 'boolean') return false
  if (input.reviewLevel !== undefined && !isReviewLevel(input.reviewLevel)) return false
  if (input.tags !== undefined && !isTaskTagList(input.tags)) return false
  // The skills the card names for its runs: a present list must be a
  // well-formed one (kebab-case names within the card-wide cap), so a stale
  // caller cannot store a name no skill tool could be asked for.
  if (input.skills !== undefined && !isSkillSelectionList(input.skills)) return false
  // The inheritance mode is a closed set of three; an unknown name is refused
  // here rather than repaired into "inherit nothing".
  if (input.tagInheritance !== undefined && !isTagInheritanceMode(input.tagInheritance)) return false
  if (input.integrations !== undefined && normalizeTaskIntegrations(input.integrations) === undefined) return false
  // Attachments are host-verified against the board's own storage before the
  // ledger sees them; the wire gate only keeps a malformed, duplicated,
  // oversized or FOREIGN list off the action.
  if (input.attachments !== undefined && !isTaskAttachmentList(input.attachments)) return false
  if (input.freeze !== undefined && freezePayload(input.freeze) === undefined) return false
  if (input.handover !== undefined && handoverPayload(input.handover) === undefined) return false
  if (input.schedule !== undefined) {
    const schedule = record(input.schedule)
    if (schedule === undefined || !exactKeys(schedule, ['enabled', 'mode', 'cron', 'at', 'timeZone', 'maxRuns'])) return false
    if (typeof schedule.enabled !== 'boolean') return false
    if (schedule.mode !== undefined && schedule.mode !== 'cron' && schedule.mode !== 'once') return false
    if (schedule.cron !== undefined && typeof schedule.cron !== 'string') return false
    if (schedule.at !== undefined && (typeof schedule.at !== 'number' || !Number.isInteger(schedule.at))) return false
    if (schedule.maxRuns !== undefined
      && (typeof schedule.maxRuns !== 'number' || !Number.isInteger(schedule.maxRuns) || schedule.maxRuns < 1)) return false
    if (schedule.timeZone !== undefined
      && (typeof schedule.timeZone !== 'string' || !isValidTimeZone(schedule.timeZone))) return false
  }
  return true
}

function updatePatch(value: unknown): boolean {
  const patch = record(value)
  if (patch === undefined || !exactKeys(patch, ['title', 'description', 'prompt', 'expectedResult', 'reportResults', 'needTest', 'needTestMode', 'testMode', 'testAutoFix', 'needReview', 'needReviewMode', 'reviewLevel', 'workspaceId', 'mode', 'permission', 'freeze', 'handover', 'model', 'reasoningEffort', 'reuseSession', 'tags', 'tagInheritance', 'attachments', 'priority', 'isolationMode', 'skills'])) return false
  // The report request is a plain boolean: only a real boolean is accepted.
  if (patch.reportResults !== undefined && typeof patch.reportResults !== 'boolean') return false
  // The priority is a closed name this build knows; null clears it back to
  // "not set", like the other optional card settings.
  if (patch.priority !== undefined && patch.priority !== null && !isTaskPriority(patch.priority)) return false
  // The two workflow gates ride the wire like the other card settings: a
  // plain boolean says whether the stage applies, and the mode beside it is a
  // closed pair of names this build knows.
  if (patch.needTest !== undefined && typeof patch.needTest !== 'boolean') return false
  if (patch.needReview !== undefined && typeof patch.needReview !== 'boolean') return false
  if (patch.needTestMode !== undefined && !isGateMode(patch.needTestMode)) return false
  // The review level is a closed set of four names; the retired mode stays
  // accepted beside it for one release cycle and is translated by the update
  // use case, so a caller that has not reloaded keeps working.
  if (patch.reviewLevel !== undefined && !isReviewLevel(patch.reviewLevel)) return false
  if (patch.needReviewMode !== undefined && !isGateMode(patch.needReviewMode)) return false
  // The test gate of the card: the mode is a closed set of three names, and
  // the number of automatic fixes is a whole number inside the supported
  // range. A value this build does not know is refused here rather than
  // stored and guessed at.
  if (patch.testMode !== undefined && !isTestMode(patch.testMode)) return false
  if (patch.testAutoFix !== undefined && normalizeTestAutoFix(patch.testAutoFix) === undefined) return false
  // The isolation request rides the wire like the other card settings: a
  // present value must be one of the two modes this build knows, and null
  // clears the request back to the default.
  if (patch.isolationMode !== undefined && patch.isolationMode !== null && !isCardIsolationMode(patch.isolationMode)) return false
  // null (or false) clears the reuse opt-in; only a real boolean is accepted.
  if (patch.reuseSession !== undefined && patch.reuseSession !== null && typeof patch.reuseSession !== 'boolean') return false
  for (const key of ['title', 'description', 'prompt', 'expectedResult', 'workspaceId', 'mode', 'model', 'reasoningEffort'] as const) {
    if (!optionalString(patch[key])) return false
  }
  if (patch.permission !== undefined && !isTaskPermission(patch.permission)) return false
  // null clears the label set; a present array must be a well-formed list.
  if (patch.tags !== undefined && patch.tags !== null && !isTaskTagList(patch.tags)) return false
  // null clears the skill set; a present array replaces it wholesale and must
  // be a well-formed list within the card-wide limits.
  if (patch.skills !== undefined && patch.skills !== null && !isSkillSelectionList(patch.skills)) return false
  // null clears the mode; a present value must be one of the three modes.
  if (patch.tagInheritance !== undefined && patch.tagInheritance !== null && !isTagInheritanceMode(patch.tagInheritance)) return false
  // null clears the attachment set; a present array replaces it wholesale and
  // must be a well-formed list within the card-wide limits.
  if (patch.attachments !== undefined && patch.attachments !== null && !isTaskAttachmentList(patch.attachments)) return false
  // null clears the snapshot; an object must pass the freeze gate.
  if (patch.freeze !== undefined && patch.freeze !== null && freezePayload(patch.freeze) === undefined) return false
  // Same convention for the handover bundle.
  return patch.handover === undefined || patch.handover === null || handoverPayload(patch.handover) !== undefined
}

/**
 * A label name on the wire: a non-empty trimmed string within the tag cap. The
 * trim/merge/duplicate rules belong to the use case; this gate only keeps a
 * malformed name off the ledger.
 */
function isTagName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.trim().length <= TAG_NAME_MAX_LENGTH
}

function schedulePatch(value: unknown): boolean {
  const patch = record(value)
  return patch !== undefined
    && exactKeys(patch, ['enabled', 'mode', 'cron', 'at', 'timeZone', 'maxRuns'])
    && (patch.enabled === undefined || typeof patch.enabled === 'boolean')
    && (patch.mode === undefined || patch.mode === 'cron' || patch.mode === 'once')
    && (patch.cron === undefined || typeof patch.cron === 'string')
    // A one-shot's planned instant is a whole millisecond: a fractional or
    // non-numeric value would make the armed target ambiguous.
    && (patch.at === undefined || (typeof patch.at === 'number' && Number.isInteger(patch.at)))
    // `null` clears the stored zone back to the Host zone; an unknown name is
    // rejected here so the Host never has to guess at an unusable zone.
    && (patch.timeZone === undefined || patch.timeZone === null
      || (typeof patch.timeZone === 'string' && isValidTimeZone(patch.timeZone)))
    // `null` clears the run cap back to unlimited; any other value must be a
    // positive whole number of runs.
    && (patch.maxRuns === undefined || patch.maxRuns === null
      || (typeof patch.maxRuns === 'number' && Number.isInteger(patch.maxRuns) && patch.maxRuns >= 1))
}

/**
 * A list of short strings on the wire: the steps, the files and the commits of
 * one run result. The bounds of a list (its length, its entries) belong to
 * the repair pass in `core/tasks.ts`; this gate only keeps a value that is
 * not a list of strings off the action.
 */
function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

/**
 * A list of raised questions on the wire.
 *
 * A question is stated either as its own text or as an object that names the
 * text and the kind. A kind this build does not know is refused here, so a
 * question is never stored with a kind no rule of this build can read; a
 * question that states no kind waits for a decision, which is the shape every
 * older run already sends.
 * @param value - the value the action carries.
 * @returns true when the value is a list of raised questions.
 */
function isRaisedQuestionList(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  return value.every(entry => {
    if (typeof entry === 'string') return true
    const row = record(entry)
    if (row === undefined || !exactKeys(row, ['text', 'kind'])) return false
    if (typeof row.text !== 'string') return false
    return row.kind === undefined || isQuestionKind(row.kind)
  })
}

/**
 * A list of result files on the wire.
 *
 * One file of a run result is a closed set of keys: the path it names, what
 * the run did to it, the model's own note about it and the facts the Host
 * read off the disk (its size, its format, whether it is still there). A
 * caller that carries another key is refused rather than silently trimmed,
 * so an action never means something this build cannot read.
 *
 * The path is the one thing every file must carry: a file without a usable
 * path loses itself in the repair pass, and the record that carries it
 * survives.
 * @param value - the value the action carries.
 * @returns true when the value is a list of result files.
 */
function isResultFileList(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  return value.every(entry => {
    const row = record(entry)
    if (row === undefined) return false
    if (!exactKeys(row, ['path', 'action', 'comment', 'sizeBytes', 'format', 'missing'])) return false
    if (typeof row.path !== 'string' || row.path.trim() === '') return false
    if (row.action !== undefined && !isRunResultFileAction(row.action)) return false
    if (row.comment !== undefined && typeof row.comment !== 'string') return false
    if (row.format !== undefined && typeof row.format !== 'string') return false
    if (row.sizeBytes !== undefined && (typeof row.sizeBytes !== 'number' || !Number.isFinite(row.sizeBytes) || row.sizeBytes < 0)) return false
    if (row.missing !== undefined && typeof row.missing !== 'boolean') return false
    return true
  })
}

/**
 * Whether a text carries nothing: it is absent, or it is a string of blanks.
 * @param value - the value to read.
 * @returns true when the text says nothing.
 */
function isBlankText(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === ''
}

/**
 * Gate a run-result action from the wire.
 *
 * The action is a closed set of five operations, and each operation carries
 * exactly its own keys: an unknown key is refused rather than dropped, so a
 * caller that meant something else is told instead of believing it landed.
 * The facts of a run (the writing time, the prompt snapshot, the execution
 * and the session binding) belong to the record itself and are never part of
 * an edit.
 */
function reportResultAction(action: Record<string, unknown>, taskId: string | undefined): TasksFlowAction | undefined {
  if (taskId === undefined) return undefined
  if (action.operation === 'record') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'record'])) return undefined
    const entry = record(action.record)
    if (entry === undefined) return undefined
    if (!exactKeys(entry, ['resultId', 'result', 'summary', 'steps', 'files', 'resultFiles', 'commits', 'openQuestions', 'resolvedQuestions', 'prompt', 'executionId', 'sessionId'])) return undefined
    if (typeof entry.resultId !== 'string' || entry.resultId.trim() === '' || entry.resultId.length > 128) return undefined
    // A record lives on its short outcome OR on its full report: one of the
    // two must be there, and neither may be a non-string.
    if (!optionalString(entry.result)) return undefined
    if (!optionalString(entry.summary)) return undefined
    if (isBlankText(entry.result) && isBlankText(entry.summary)) return undefined
    for (const key of ['steps', 'files', 'commits'] as const) {
      if (entry[key] !== undefined && !isStringList(entry[key])) return undefined
    }
    if (entry.resultFiles !== undefined && !isResultFileList(entry.resultFiles)) return undefined
    if (entry.openQuestions !== undefined && !isRaisedQuestionList(entry.openQuestions)) return undefined
    if (entry.resolvedQuestions !== undefined && !isStringList(entry.resolvedQuestions)) return undefined
    for (const key of ['prompt', 'executionId', 'sessionId'] as const) {
      if (!optionalString(entry[key])) return undefined
    }
    return {
      kind: 'report-result',
      taskId,
      operation: 'record',
      record: entry as unknown as RunResultRecordInput,
    }
  }
  if (action.operation === 'update') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'resultId', 'patch'])) return undefined
    if (typeof action.resultId !== 'string' || action.resultId.trim() === '' || action.resultId.length > 128) return undefined
    const patch = record(action.patch)
    if (patch === undefined) return undefined
    // The facts of the run are not part of an edit: an edit rewrites the text.
    if (!exactKeys(patch, ['result', 'summary', 'steps', 'files', 'resultFiles', 'commits'])) return undefined
    if (!optionalString(patch.result)) return undefined
    if (!optionalString(patch.summary)) return undefined
    for (const key of ['steps', 'files', 'commits'] as const) {
      if (patch[key] !== undefined && !isStringList(patch[key])) return undefined
    }
    if (patch.resultFiles !== undefined && !isResultFileList(patch.resultFiles)) return undefined
    return {
      kind: 'report-result',
      taskId,
      operation: 'update',
      resultId: action.resultId,
      patch: patch as unknown as RunResultTextPatch,
    }
  }
  if (action.operation === 'delete') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'resultId'])) return undefined
    if (typeof action.resultId !== 'string' || action.resultId.trim() === '' || action.resultId.length > 128) return undefined
    return { kind: 'report-result', taskId, operation: 'delete', resultId: action.resultId }
  }
  if (action.operation === 'clear') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation'])) return undefined
    return { kind: 'report-result', taskId, operation: 'clear' }
  }
  if (action.operation === 'resolve-question') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    return { kind: 'report-result', taskId, operation: 'resolve-question', questionId: action.questionId }
  }
  if (action.operation === 'comment-question') {
    // The comment is the person's, and the flag of a decision is theirs alone.
    // The action is a closed set of keys: a caller that tries to state the
    // author of the entry, or a decision that is not a boolean, is refused
    // rather than repaired into someone else's voice. The link of an explanation
    // is an id bounded like every other id this gate reads.
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId', 'text', 'decision', 'linksExplanation'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    if (isBlankText(action.text)) return undefined
    if (action.decision !== undefined && typeof action.decision !== 'boolean') return undefined
    if (!optionalString(action.linksExplanation)) return undefined
    if (typeof action.linksExplanation === 'string' && action.linksExplanation.length > 128) return undefined
    const linksExplanation = typeof action.linksExplanation === 'string' ? action.linksExplanation.trim() : ''
    return {
      kind: 'report-result',
      taskId,
      operation: 'comment-question',
      questionId: action.questionId,
      text: (action.text as string).trim(),
      ...(action.decision === true ? { decision: true } : {}),
      ...(linksExplanation === '' ? {} : { linksExplanation }),
    }
  }
  if (action.operation === 'answer-question') {
    // The model's own answer: the words and the run they came from. The
    // decision flag and the author of the entry belong to the person, so they
    // are not part of this action at all.
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId', 'text', 'executionId'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    if (isBlankText(action.text)) return undefined
    if (!optionalString(action.executionId)) return undefined
    const executionId = typeof action.executionId === 'string' ? action.executionId.trim() : ''
    return {
      kind: 'report-result',
      taskId,
      operation: 'answer-question',
      questionId: action.questionId,
      text: (action.text as string).trim(),
      ...(executionId === '' ? {} : { executionId }),
    }
  }
  if (action.operation === 'reopen-question') {
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    return { kind: 'report-result', taskId, operation: 'reopen-question', questionId: action.questionId }
  }
  if (action.operation === 'delete-explanation') {
    // Taking the model's explanation away is the person's call: a closed set of
    // keys, the question named, nothing else travels.
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    return { kind: 'report-result', taskId, operation: 'delete-explanation', questionId: action.questionId }
  }
  if (action.operation === 'question-from-explanation') {
    // The explanation becomes the question: the board owns the move, so only
    // the question is named here and no text travels over the wire.
    if (!exactKeys(action, ['kind', 'taskId', 'operation', 'questionId'])) return undefined
    if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
    return { kind: 'report-result', taskId, operation: 'question-from-explanation', questionId: action.questionId }
  }
  return undefined
}

export function parseActionEnvelope(value: unknown): TasksFlowActionEnvelope | undefined {
  const parsed = parseEnvelopeAction(value)
  if (parsed === undefined) return undefined
  // Attach the audit-only initiator stamp (already validated above) to every accepted action.
  const initiator = initiatorOf(value)
  return initiator === undefined ? parsed : { ...parsed, initiator }
}

function initiatorOf(value: unknown): string | undefined {
  const envelope = record(value)
  const id = envelope?.initiator
  return typeof id === 'string' && id.trim() !== '' && id.length <= 256 ? id : undefined
}

function parseEnvelopeAction(value: unknown): TasksFlowActionEnvelope | undefined {
  const envelope = record(value)
  if (envelope === undefined || !exactKeys(envelope, ['requestId', 'action', 'initiator'])) return undefined
  if (typeof envelope.requestId !== 'string' || envelope.requestId.trim() === '' || envelope.requestId.length > 256) return undefined
  if (envelope.initiator !== undefined && initiatorOf(value) === undefined) return undefined
  const action = record(envelope.action)
  if (action === undefined || typeof action.kind !== 'string') return undefined
  const taskId = typeof action.taskId === 'string' && action.taskId !== '' ? action.taskId : undefined
  switch (action.kind) {
    case 'import':
      if (!exactKeys(action, ['kind', 'sourceId', 'tasks'])) return undefined
      if (typeof action.sourceId !== 'string' || action.sourceId === '' || !Array.isArray(action.tasks)) return undefined
      {
        const tasks = action.tasks.map(importedTask)
        return tasks.every((task): task is TaskRecord => task !== undefined)
          ? { requestId: envelope.requestId, action: { kind: 'import', sourceId: action.sourceId, tasks } }
          : undefined
      }
    case 'create': {
      if (!exactKeys(action, ['kind', 'id', 'input'])) return undefined
      if (typeof action.id !== 'string' || action.id === '' || !createInput(action.input)) return undefined
      const input = action.input as NewTaskInput
      const freeze = input.freeze === undefined ? undefined : freezePayload(input.freeze)
      const handover = input.handover === undefined ? undefined : handoverPayload(input.handover)
      const sanitized = freeze === undefined && handover === undefined ? input : { ...input, ...(freeze === undefined ? {} : { freeze }), ...(handover === undefined ? {} : { handover }) }
      return { requestId: envelope.requestId, action: { kind: 'create', id: action.id as string, input: sanitized } }
    }
    case 'update': {
      if (!exactKeys(action, ['kind', 'taskId', 'patch'])) return undefined
      if (taskId === undefined || !updatePatch(action.patch)) return undefined
      const patch = action.patch as TaskUpdatePatch
      const freeze = patch.freeze === undefined || patch.freeze === null ? patch.freeze : freezePayload(patch.freeze)
      const handover = patch.handover === undefined || patch.handover === null ? patch.handover : handoverPayload(patch.handover)
      const sanitized = ('freeze' in patch && freeze !== patch.freeze) || ('handover' in patch && handover !== patch.handover)
        ? { ...patch, ...(freeze === patch.freeze ? {} : { freeze }), ...(handover === patch.handover ? {} : { handover }) }
        : patch
      return { requestId: envelope.requestId, action: { kind: 'update', taskId, patch: sanitized } }
    }
    case 'set-parent': {
      if (!exactKeys(action, ['kind', 'taskId', 'parentId'])) return undefined
      if (taskId === undefined) return undefined
      const parentId = action.parentId
      if (parentId !== null && (typeof parentId !== 'string' || parentId.trim() === '')) return undefined
      return { requestId: envelope.requestId, action: { kind: 'set-parent', taskId, parentId } }
    }
    case 'set-related': {
      if (!exactKeys(action, ['kind', 'taskId', 'relatedTaskId', 'linked'])) return undefined
      if (taskId === undefined) return undefined
      const relatedTaskId = action.relatedTaskId
      if (typeof relatedTaskId !== 'string' || relatedTaskId.trim() === '') return undefined
      if (typeof action.linked !== 'boolean') return undefined
      return { requestId: envelope.requestId, action: { kind: 'set-related', taskId, relatedTaskId, linked: action.linked } }
    }
    case 'rename-tag': {
      if (!exactKeys(action, ['kind', 'from', 'to'])) return undefined
      if (!isTagName(action.from) || !isTagName(action.to)) return undefined
      return { requestId: envelope.requestId, action: { kind: 'rename-tag', from: action.from, to: action.to } }
    }
    case 'delete-tag': {
      if (!exactKeys(action, ['kind', 'name'])) return undefined
      if (!isTagName(action.name)) return undefined
      return { requestId: envelope.requestId, action: { kind: 'delete-tag', name: action.name } }
    }
    case 'set-schedule':
      if (!exactKeys(action, ['kind', 'taskId', 'patch'])) return undefined
      return taskId !== undefined && schedulePatch(action.patch)
        ? { requestId: envelope.requestId, action: action as unknown as Extract<TasksFlowAction, { kind: 'set-schedule' }> }
        : undefined
    case 'move':
      if (!exactKeys(action, ['kind', 'taskId', 'status'])) return undefined
      return taskId !== undefined && isTaskStatus(action.status)
        ? { requestId: envelope.requestId, action: action as unknown as Extract<TasksFlowAction, { kind: 'move' }> }
        : undefined
    case 'approve-phase':
      // The confirmation carries no column: the card's own gates decide where
      // it goes next.
      if (!exactKeys(action, ['kind', 'taskId'])) return undefined
      return taskId !== undefined
        ? { requestId: envelope.requestId, action: { kind: 'approve-phase', taskId } }
        : undefined
    case 'return-to-work': {
      // A comment without a word says nothing, so it is refused here rather
      // than stored as an empty note.
      if (!exactKeys(action, ['kind', 'taskId', 'comment'])) return undefined
      if (taskId === undefined) return undefined
      const comment = typeof action.comment === 'string' ? action.comment.trim() : ''
      if (comment === '' || comment.length > MAX_COMMENT_LENGTH) return undefined
      return { requestId: envelope.requestId, action: { kind: 'return-to-work', taskId, comment } }
    }
    case 'reorder': {
      if (!exactKeys(action, ['kind', 'taskId', 'anchorTaskId', 'position'])) return undefined
      if (taskId === undefined) return undefined
      // The anchor names the card the moved one lands next to; an absent
      // anchor means the end of the moved card's own column.
      if (action.anchorTaskId !== undefined && (typeof action.anchorTaskId !== 'string' || action.anchorTaskId === '')) return undefined
      if (action.position !== undefined && action.position !== 'before' && action.position !== 'after') return undefined
      return {
        requestId: envelope.requestId,
        action: {
          kind: 'reorder',
          taskId,
          ...(action.anchorTaskId === undefined ? {} : { anchorTaskId: action.anchorTaskId }),
          ...(action.position === undefined ? {} : { position: action.position }),
        },
      }
    }
    case 'extension-action': {
      // Structural gate only: whether the id names a registered, enabled
      // extension is decided by the host registry, which owns that state.
      if (!exactKeys(action, ['kind', 'extensionId', 'action', 'taskId', 'payload'])) return undefined
      if (typeof action.extensionId !== 'string' || action.extensionId.trim() === '' || action.extensionId.length > 128) return undefined
      if (typeof action.action !== 'string' || action.action.trim() === '' || action.action.length > 128) return undefined
      if (action.taskId !== undefined && (typeof action.taskId !== 'string' || action.taskId === '')) return undefined
      if (action.payload !== undefined && !isTasksFlowExtensionPayload(action.payload)) return undefined
      return {
        requestId: envelope.requestId,
        action: {
          kind: 'extension-action',
          extensionId: action.extensionId,
          action: action.action,
          ...(action.taskId === undefined ? {} : { taskId: action.taskId }),
          ...(action.payload === undefined ? {} : { payload: action.payload }),
        },
      }
    }
    case 'record-external-outcome': {
      if (!exactKeys(action, ['kind', 'taskId', 'result', 'initiatedBy', 'summary', 'executionId', 'startedAt', 'errorCode', 'retryHint'])) return undefined
      if (taskId === undefined) return undefined
      // Only a real outside verdict is accepted: `running` is Host-only and
      // `cancelled` is the Host's own bookkeeping for a run it closed.
      if (action.result !== 'succeeded' && action.result !== 'failed') return undefined
      if (typeof action.initiatedBy !== 'string') return undefined
      const initiatedBy = action.initiatedBy.trim()
      // The caller must be identifiable: an unattributed external outcome is
      // the same 'state without history' the record exists to avoid.
      if (initiatedBy === '' || initiatedBy.length > EXTERNAL_INITIATOR_MAX_LENGTH) return undefined
      if (action.summary !== undefined && typeof action.summary !== 'string') return undefined
      const summary = typeof action.summary === 'string' ? action.summary.trim().slice(0, EXTERNAL_SUMMARY_MAX_LENGTH) : ''
      if (action.executionId !== undefined && (typeof action.executionId !== 'string' || action.executionId === '' || action.executionId.length > 128)) return undefined
      if (action.startedAt !== undefined && (typeof action.startedAt !== 'number' || !Number.isFinite(action.startedAt) || action.startedAt < 0)) return undefined
      for (const key of ['errorCode', 'retryHint'] as const) {
        if (action[key] !== undefined && typeof action[key] !== 'string') return undefined
      }
      const errorCode = typeof action.errorCode === 'string' ? action.errorCode.trim().slice(0, 64) : ''
      const retryHint = typeof action.retryHint === 'string' ? action.retryHint.trim().slice(0, EXTERNAL_SUMMARY_MAX_LENGTH) : ''
      return {
        requestId: envelope.requestId,
        action: {
          kind: 'record-external-outcome',
          taskId,
          result: action.result,
          initiatedBy,
          ...(summary === '' ? {} : { summary }),
          ...(action.executionId === undefined ? {} : { executionId: action.executionId as string }),
          ...(action.startedAt === undefined ? {} : { startedAt: action.startedAt as number }),
          ...(errorCode === '' ? {} : { errorCode }),
          ...(retryHint === '' ? {} : { retryHint }),
        },
      }
    }
    case 'report-result': {
      const report = reportResultAction(action, taskId)
      return report === undefined ? undefined : { requestId: envelope.requestId, action: report }
    }
    case 'escalate-question': {
      if (!exactKeys(action, ['kind', 'taskId', 'questionId', 'type', 'words', 'needReview', 'reviewLevel', 'testMode', 'testAutoFix'])) return undefined
      if (taskId === undefined) return undefined
      if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
      // The kind of the new card is a closed set: the escalation offers a
      // task, a defect, a feature and a research card, and a kind this build
      // does not know is refused rather than stored.
      if (action.type !== 'task' && action.type !== 'bug' && action.type !== 'feature' && action.type !== 'research') return undefined
      // The operator's own words are optional, and when they are there they
      // shape the title and the prompt of the new card (the question itself
      // stays in its description).
      if (!optionalString(action.words)) return undefined
      const words = typeof action.words === 'string' ? action.words.trim() : ''
      if (words.length > TASKS_FLOW_MESSAGE_MAX_LENGTH) return undefined
      // The gates of the new card are the permanent settings of a card, so
      // each of them is gated exactly like the create dialog gates one: a
      // value this build does not know is refused rather than stored and
      // guessed at.
      if (action.needReview !== undefined && typeof action.needReview !== 'boolean') return undefined
      if (action.reviewLevel !== undefined && !isReviewLevel(action.reviewLevel)) return undefined
      if (action.testMode !== undefined && !isTestMode(action.testMode)) return undefined
      if (action.testAutoFix !== undefined && normalizeTestAutoFix(action.testAutoFix) === undefined) return undefined
      return {
        requestId: envelope.requestId,
        action: {
          kind: 'escalate-question',
          taskId,
          questionId: action.questionId,
          type: action.type,
          ...(words === '' ? {} : { words }),
          ...(action.needReview === undefined ? {} : { needReview: action.needReview as boolean }),
          ...(action.reviewLevel === undefined ? {} : { reviewLevel: action.reviewLevel as ReviewLevel }),
          ...(action.testMode === undefined ? {} : { testMode: action.testMode as TestMode }),
          ...(action.testAutoFix === undefined ? {} : { testAutoFix: action.testAutoFix as number }),
        },
      }
    }
    case 'question-continuation': {
      if (!exactKeys(action, ['kind', 'taskId', 'questionId', 'intent', 'words', 'route', 'needReview', 'reviewLevel', 'testMode', 'testAutoFix'])) return undefined
      if (taskId === undefined) return undefined
      if (typeof action.questionId !== 'string' || action.questionId.trim() === '' || action.questionId.length > 128) return undefined
      // The intent and the route are closed sets: an answer this build cannot
      // read is refused rather than guessed at.
      if (action.intent !== 'explain' && action.intent !== 'instruction') return undefined
      if (action.route !== 'reuse' && action.route !== 'new') return undefined
      if (!optionalString(action.words)) return undefined
      const words = typeof action.words === 'string' ? action.words.trim() : ''
      if (words.length > TASKS_FLOW_MESSAGE_MAX_LENGTH) return undefined
      // The gates are a one-shot override of THIS run, but they are validated
      // exactly like the permanent gates of a card: a value this build does not
      // know is refused rather than stored and guessed at.
      if (action.needReview !== undefined && typeof action.needReview !== 'boolean') return undefined
      if (action.reviewLevel !== undefined && !isReviewLevel(action.reviewLevel)) return undefined
      if (action.testMode !== undefined && !isTestMode(action.testMode)) return undefined
      if (action.testAutoFix !== undefined && normalizeTestAutoFix(action.testAutoFix) === undefined) return undefined
      const intent = action.intent as QuestionContinuationIntent
      const route = action.route as QuestionContinuationRoute
      return {
        requestId: envelope.requestId,
        action: {
          kind: 'question-continuation',
          taskId,
          questionId: action.questionId,
          intent,
          route,
          ...(words === '' ? {} : { words }),
          ...(action.needReview === undefined ? {} : { needReview: action.needReview as boolean }),
          ...(action.reviewLevel === undefined ? {} : { reviewLevel: action.reviewLevel as ReviewLevel }),
          ...(action.testMode === undefined ? {} : { testMode: action.testMode as TestMode }),
          ...(action.testAutoFix === undefined ? {} : { testAutoFix: action.testAutoFix as number }),
        },
      }
    }
    case 'rework': {
      if (!exactKeys(action, ['kind', 'taskId', 'instructions'])) return undefined
      if (taskId === undefined || typeof action.instructions !== 'string') return undefined
      const instructions = action.instructions.trim()
      if (instructions === '' || instructions.length > TASKS_FLOW_MESSAGE_MAX_LENGTH) return undefined
      return { requestId: envelope.requestId, action: { kind: 'rework', taskId, instructions } }
    }
    case 'confirm-permission':
    case 'delete':
    case 'archive':
    case 'restore':
    case 'settle':
    case 'run':
    case 'rerun':
    case 'test-rework':
    case 'test-accept':
    case 'stop-review':
    case 'retry-review':
    case 'approve-review':
      if (!exactKeys(action, ['kind', 'taskId'])) return undefined
      return taskId === undefined ? undefined : { requestId: envelope.requestId, action: action as TasksFlowAction }
    default:
      return undefined
  }
}
