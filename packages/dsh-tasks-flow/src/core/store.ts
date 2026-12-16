/**
 * Legacy v1 browser persistence and the store seam used by pure client tests.
 *
 * Production v2 state is Host-authoritative. This backend is retained only to
 * read this fork's own `dsh.tasksFlow.v1` document for one-time import; the
 * value is never removed, so it remains a read-only rollback copy after
 * migration.
 *
 * Another board's browser key is NOT read and NOT written here: localStorage
 * is one namespace per browser origin, so a shared key would make two boards
 * read and overwrite each other's task document in the same page, and the
 * one-time import would carry the other board's cards into this ledger (and
 * the other way round).
 *
 * The seam keeps the backend swappable (e.g. an IndexedDB or a host-file
 * channel later); tests run against the in-memory backend and a jsdom
 * localStorage backend.
 */
import { isValidCron, isValidTimeZone } from './schedule.ts'
import { MAX_COMMENT_LENGTH, SCHEDULE_STOP_REASONS, appendTestHistory, isTaskPermission, isTaskStatus, nextQuestionNumber, normalizeExecutionContinuation, normalizeExecutionRework, normalizeExecutionRunGates, normalizeGateMode, normalizeOpenQuestions, normalizePersistedStatus, normalizeRunResults, normalizeTagInheritanceMode, normalizeTags, normalizeTargetId, normalizeTaskPriority, normalizeTaskType, type CardTestResult, type ExecutionRecord, type ScheduleRule, type ScheduleStopReason, type TaskComment, type TaskFreeze, type TaskRecord, type TaskPermission, type TaskStatus } from './tasks.ts'
import { isExecutionOutcome } from './subtask.ts'
import { normalizeExecutionSummary } from './execution-summary.ts'
import type { TaskHandover } from './handover.ts'
import { sanitizeFreezeSnapshot } from './freeze-snapshot.ts'
import { sanitizeHandover } from './handover.ts'
import { normalizeTaskIntegrations } from './extension.ts'
import { normalizeAttachments } from './attachment.ts'
import { normalizeSkillSelection } from './skill-selection.ts'
import { normalizeCardIsolation, isCardIsolationMode } from './branch-isolation.ts'
import { normalizeReviewHistory, normalizeReviewVerdict } from './review-verdict.ts'
import { normalizeRelatedTaskIds } from './related.ts'
import { migrateReviewLevel } from './review-level.ts'
import { isCardNumber } from './card-number.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from './text-limits.ts'
import { migrateTestGate, normalizeAutoFixSpent } from './test-gate.ts'
import { isTestCheckStatus, isTestOutcome, type TestCheck } from './test-report.ts'
import { normalizeTestInfraWait } from './test-infra-queue.ts'

/** Persistence seam for the task ledger. */
export interface TaskStore {
  /** Read the persisted ledger (empty when nothing is stored yet). */
  load(): TaskRecord[]
  /** Persist the whole ledger (replaces the stored document). */
  save(tasks: readonly TaskRecord[]): void
  /** Drop the persisted ledger (leaves the in-memory state alone). */
  clear(): void
  /**
   * Subscribe to ledger changes written by ANOTHER tab of the same origin
   * (browser storage events). The board controller reloads the ledger on
   * such a change, so a task deleted in one tab cannot keep firing (or be
   * written back) from the stale in-memory copy of another tab. No-op when
   * the backend has no cross-instance channel (in-memory store).
   */
  subscribeExternal?(listener: () => void): () => void
}

/**
 * Storage key for the task ledger document.
 *
 * This package owns this key outright. Another board's key belongs to that
 * board and stays untouched: one browser origin, one localStorage namespace,
 * two boards — a shared key would make them overwrite each other's task list
 * and import each other's cards.
 */
export const DEFAULT_STORAGE_KEY = 'dsh.tasksFlow.v1'

/** Structural shape of the storage event fired in sibling tabs (DOM-free). */
export interface StorageChangeEvent {
  key: string | null
}

/** The event-target face the store needs for cross-tab notifications. */
export interface StorageEvents {
  addEventListener(type: 'storage', listener: (event: StorageChangeEvent) => void): void
  removeEventListener(type: 'storage', listener: (event: StorageChangeEvent) => void): void
}

/**
 * Structural row check with the status left unvalidated (see {@link parseLedger}).
 * The `schedule` field is deliberately NOT checked here: a malformed schedule
 * never drops the task row — {@link normalizeSchedule} repairs or drops the
 * schedule alone.
 */
function isTaskRecordShape(value: unknown): value is Omit<TaskRecord, 'status'> & { status: unknown } {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return false
  if (typeof record.title !== 'string') return false
  if (typeof record.description !== 'string') return false
  if (typeof record.prompt !== 'string') return false
  if (typeof record.createdAt !== 'number') return false
  if (typeof record.updatedAt !== 'number') return false
  if (record.parentId !== undefined && typeof record.parentId !== 'string') return false
  if (record.workspaceId !== undefined && typeof record.workspaceId !== 'string') return false
  if (record.mode !== undefined && typeof record.mode !== 'string') return false
  if (record.reasoningEffort !== undefined && typeof record.reasoningEffort !== 'string') return false
  if (record.permission !== undefined && typeof record.permission !== 'string') return false
  if (record.integrations !== undefined && (typeof record.integrations !== 'object' || record.integrations === null || Array.isArray(record.integrations))) return false
  if (record.hidden !== undefined && typeof record.hidden !== 'boolean') return false
  if (record.attachments !== undefined && !Array.isArray(record.attachments)) return false
  if (record.relatedTaskIds !== undefined && !Array.isArray(record.relatedTaskIds)) return false
  if (record.reuseSession !== undefined && typeof record.reuseSession !== 'boolean') return false
  if (record.reportResults !== undefined && typeof record.reportResults !== 'boolean') return false
  if (record.type !== undefined && typeof record.type !== 'string') return false
  if (!Array.isArray(record.executions)) return false
  for (const execution of record.executions) {
    if (typeof execution !== 'object' || execution === null) return false
    const entry = execution as Record<string, unknown>
    if (typeof entry.id !== 'string') return false
    if (entry.sessionId !== undefined && typeof entry.sessionId !== 'string') return false
    if (typeof entry.startedAt !== 'number') return false
    if (entry.endedAt !== undefined && typeof entry.endedAt !== 'number') return false
    if (entry.result !== undefined && entry.result !== 'succeeded' && entry.result !== 'failed' && entry.result !== 'cancelled') return false
    if (entry.error !== undefined && typeof entry.error !== 'string') return false
    if (entry.initiatedBy !== undefined && typeof entry.initiatedBy !== 'string') return false
    if (entry.frozenBy !== undefined && typeof entry.frozenBy !== 'string') return false
    if (entry.frozenAt !== undefined && typeof entry.frozenAt !== 'number') return false
    if (entry.promptSnapshot !== undefined && typeof entry.promptSnapshot !== 'string') return false
    if (entry.titleSnapshot !== undefined && typeof entry.titleSnapshot !== 'string') return false
    if (entry.assembledPrompt !== undefined && typeof entry.assembledPrompt !== 'string') return false
    // An external-outcome marker is optional in BOTH directions: a ledger
    // written before the field existed carries none, and a non-boolean value
    // is dropped by the repair below rather than trusted as provenance.
    if (entry.external !== undefined && typeof entry.external !== 'boolean') return false
  }
  return true
}

/**
 * Drop the fields of retired features from one loaded row.
 *
 * A ledger written by an older build may still carry them: `goalRun` and
 * `skipVerification` on a card, the verdict of the tester session that used to
 * run after the merge (`verification` on a card, and its twin
 * `phaseVerification`), and the acceptance block on an execution. They are
 * removed field by field rather than rejected — an old row always loads, every
 * other field is untouched, and the next commit persists the row without them,
 * so a removed option never survives a load and no new value is ever written
 * for it. (The `verification` of an ISOLATED card needs no entry here: it sat
 * on the isolation record, which normalizes to its known fields and drops the
 * rest.)
 * @param value - the parsed row (a card or one execution record).
 * @returns a copy without the retired fields.
 */
function withoutRetiredFields<T extends object>(value: T): T {
  const kept = { ...value } as Record<string, unknown>
  delete kept.goalRun
  delete kept.skipVerification
  delete kept.verification
  delete kept.phaseVerification
  return kept as T
}

/** A task record is structurally valid if it round-trips through the UI. */
export function isTaskRecord(value: unknown): value is TaskRecord {
  return isTaskRecordShape(value) && isTaskStatus(value.status)
}

/**
 * Normalize a persisted status back into the closed status union.
 *
 * A card written before the `failed` column was retired is the one value that
 * needs a decision: the column meant "the last run failed", which the board
 * now reads as "the card is still being worked on". Such a card lands in
 * `running` when it still holds an open execution and in `todo` otherwise.
 */
function normalizeStatus(status: unknown, executions: readonly ExecutionRecord[]): TaskStatus {
  const open = executions.some(execution => execution.endedAt === undefined)
  return normalizePersistedStatus(status, open)
}

/** A persisted ms timestamp, kept only when it is a usable finite number. */
function optionalInstant(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A persisted positive-integer run cap, or undefined for unlimited/repair. */
function optionalRunCap(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined
}

/** A persisted stop reason, kept only when it names a reason this build knows. */
function optionalStopReason(value: unknown): ScheduleStopReason | undefined {
  return typeof value === 'string' && SCHEDULE_STOP_REASONS.includes(value as ScheduleStopReason)
    ? value as ScheduleStopReason
    : undefined
}

/**
 * Repair a persisted schedule rule. Both modes are repaired field by field and
 * a rule that carries no usable plan is dropped (the task row survives):
 * a recurring rule without a well-formed 5-field cron, or a one-shot without a
 * finite planned instant. A rule written before `mode` existed is a cron rule.
 */
function normalizeSchedule(schedule: unknown): ScheduleRule | undefined {
  if (typeof schedule !== 'object' || schedule === null) return undefined
  const rule = schedule as Record<string, unknown>
  // A stored zone survives only when this runtime can resolve it; an unusable
  // name is dropped (the rule then follows the Host zone) instead of being
  // kept to fail every later resolve.
  const timeZone = typeof rule.timeZone === 'string' && isValidTimeZone(rule.timeZone) ? rule.timeZone : undefined
  const runCountValue = rule.runCount
  const runCount = typeof runCountValue === 'number' && Number.isInteger(runCountValue) && runCountValue >= 0
    ? runCountValue
    : 0
  const endedAt = optionalInstant(rule.endedAt)
  const endedReason = optionalStopReason(rule.endedReason)
  const skippedAt = optionalInstant(rule.skippedAt)
  const skippedReason = optionalStopReason(rule.skippedReason)
  const common = {
    enabled: rule.enabled === true,
    ...(timeZone === undefined ? {} : { timeZone }),
    nextRunAt: optionalInstant(rule.nextRunAt),
    lastTriggeredAt: optionalInstant(rule.lastTriggeredAt),
    runCount,
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(endedReason === undefined ? {} : { endedReason }),
    ...(skippedAt === undefined ? {} : { skippedAt }),
    ...(skippedReason === undefined ? {} : { skippedReason }),
  }
  if (rule.mode === 'once') {
    const at = optionalInstant(rule.at)
    // A one-shot with no instant can never fire; drop it rather than keep a
    // rule the scheduler would have to interpret.
    if (at === undefined) return undefined
    return { ...common, mode: 'once', at }
  }
  // Reject (drop) a schedule whose cron is not a well-formed 5-field
  // expression: a malformed rule would otherwise linger as a never-firing
  // schedule instead of being dropped for later repair.
  if (typeof rule.cron !== 'string') return undefined
  if (rule.cron.trim() === '' || !isValidCron(rule.cron)) return undefined
  const maxRuns = optionalRunCap(rule.maxRuns)
  return {
    ...common,
    mode: 'cron',
    cron: rule.cron,
    ...(maxRuns === undefined ? {} : { maxRuns }),
  }
}

/**
 * Repair a persisted freeze snapshot: shape + gate re-check (slash taint,
 * redaction idempotence, byte cap); a malformed or tainted snapshot is
 * dropped (undefined) rather than dropping the whole task row, mirroring
 * the schedule repair policy.
 */
function normalizeFreeze(value: unknown): TaskFreeze | undefined {
  const result = sanitizeFreezeSnapshot(value, ['frozenAt', 'redacted', 'frozenBy'])
  if (!result.ok) return undefined
  const frozenAt = result.extras.frozenAt
  if (typeof frozenAt !== 'number' || !Number.isFinite(frozenAt)) return undefined
  if (result.extras.redacted !== undefined && result.extras.redacted !== true) return undefined
  const frozenBy = result.extras.frozenBy
  if (frozenBy !== undefined && (typeof frozenBy !== 'string' || frozenBy === '')) return undefined
  return {
    goal: result.snapshot.goal,
    progress: result.snapshot.progress,
    next: result.snapshot.next,
    frozenAt,
    ...(result.redacted || result.extras.redacted === true ? { redacted: true } : {}),
    ...(frozenBy === undefined ? {} : { frozenBy }),
  }
}

/**
 * Repair a persisted handover bundle: shape re-check through the same gate
 * as the wire path; a malformed bundle is dropped rather than dropping the
 * task row (mirroring the schedule/freeze repair policy).
 */
function normalizeHandover(value: unknown): TaskHandover | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { bundledAt, ...rest } = value as Record<string, unknown> & { bundledAt: unknown }
  const bundle = sanitizeHandover(rest)
  if (bundle === undefined) return undefined
  if (typeof bundledAt !== 'number' || !Number.isFinite(bundledAt)) return undefined
  return { ...bundle, bundledAt }
}

/**
 * Parse + validate a persisted ledger document; invalid rows are dropped.
 *
 * The text the document carries is bounded by the board's configured limits
 * (`core/text-limits.ts`), the same limits the write path applies: a browser
 * that knows no configuration keeps the defaults, and the Host passes the
 * limits its configuration document states.
 * @param raw - the persisted document.
 * @param limits - the board's configured text-length limits.
 * @returns the repaired cards.
 */
export function parseLedger(raw: string | null, limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS): TaskRecord[] {
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    console.error('[dsh-tasks-flow] persisted task ledger is not valid JSON; starting empty', error)
    return []
  }
  if (!Array.isArray(parsed)) {
    console.error('[dsh-tasks-flow] persisted task ledger is not an array; starting empty')
    return []
  }
  const tasks: TaskRecord[] = []
  for (const row of parsed) {
    // Status is normalized (an unknown status from a future version lands in
    // todo instead of dropping the row); the schedule is repaired field by
    // field; every other field must be valid.
    if (!isTaskRecordShape(row)) {
      console.warn('[dsh-tasks-flow] dropping invalid task row from persisted ledger', row)
      continue
    }
    // Always (re)assign the schedule: a repair that returns undefined must
    // clear a malformed persisted rule rather than leave it in the row.
    const task: TaskRecord = withoutRetiredFields({ ...row, status: normalizeStatus(row.status, row.executions) })
    task.schedule = normalizeSchedule(row.schedule)
    // The lineage link is repaired like every other optional field: a blank or
    // non-string parent id clears the link instead of dropping the row. Whether
    // the link is structurally sound (parent exists, no cycle) is decided where
    // the whole list is known (HostTaskLedger.parseHostTasks).
    task.parentId = normalizeTargetId(row.parentId)
    // Cascade bookkeeping on execution records is repaired field by field too,
    // so a hand-edited ledger degrades a run group instead of the whole task.
    task.executions = task.executions.map(execution => ({
      ...withoutRetiredFields(execution),
      runGroupId: normalizeTargetId(execution.runGroupId),
      ownResult: isExecutionOutcome(execution.ownResult) ? execution.ownResult : undefined,
      ownError: typeof execution.ownError === 'string' ? execution.ownError : undefined,
      // A summary a reader does not recognize (an older document has none) is
      // simply absent; a malformed one is dropped without costing the run.
      summary: normalizeExecutionSummary(execution.summary, limits.executionSummaryMaxLength),
      // A malformed rework block is dropped on the same terms: the run itself
      // is what the history is for, and only its instructions are unrecoverable.
      rework: normalizeExecutionRework(execution.rework),
      // A malformed continuation block is dropped on the same terms: the run
      // itself survives, and only the fact that it answered a question is lost,
      // which turns it back into an ordinary run of the card.
      continuation: normalizeExecutionContinuation(execution.continuation),
      external: execution.external === true ? true : undefined,
      errorCode: typeof execution.errorCode === 'string' && execution.errorCode !== '' ? execution.errorCode : undefined,
      retryHint: typeof execution.retryHint === 'string' && execution.retryHint !== '' ? execution.retryHint : undefined,
    }))
    // Execution targets are normalized like the schedule: blank strings
    // clear the pin and unknown permission strings from a future version
    // fall back to the session default instead of dropping the row.
    task.workspaceId = normalizeTargetId(row.workspaceId)
    task.mode = normalizeTargetId(row.mode)
    // The effort is repaired like the other execution-target strings: blank text
    // from a hand-edited document clears the pin instead of dropping the row,
    // and the card then runs at its model's own default level.
    task.reasoningEffort = normalizeTargetId(row.reasoningEffort)
    task.archivedAt = typeof row.archivedAt === 'number' && Number.isFinite(row.archivedAt) ? row.archivedAt : undefined
    task.permission = isTaskPermission(row.permission) ? row.permission as TaskPermission : undefined
    // The kind of the card is repaired like the other optional fields: a blank
    // or non-text value clears the field, and the card then keeps the kind its
    // position implies instead of losing the row. A NAME this build does not
    // know is kept as it was written: such a card is marked as a card of an
    // unknown kind and waits for a human, so it never runs by accident.
    task.type = normalizeTaskType(row.type)
    // The triage priority is repaired like the other optional card settings: a
    // name this build does not know (and any value of the wrong type, since the
    // field is deliberately absent from the shape gate) clears the ranking
    // instead of dropping the task row.
    task.priority = normalizeTaskPriority(row.priority)
    // The number is repaired like the other optional fields: a value this build
    // cannot use (text, a fraction, zero, a negative) clears the field instead
    // of dropping the task row, and the ledger back-fill then numbers the card
    // again from its project. The field is deliberately absent from the shape
    // gate for that reason: a bad number must never cost the card itself.
    task.number = isCardNumber(row.number) ? row.number : undefined
    task.reuseSession = row.reuseSession === true ? true : undefined
    // The expected result is repaired like the other optional text fields: a
    // non-string or blank value from a hand-edited document clears the
    // expectation instead of dropping the task row.
    task.expectedResult = typeof row.expectedResult === 'string' && row.expectedResult.trim() !== ''
      ? row.expectedResult.trim()
      : undefined
    // The report opt-in is repaired like the other boolean flags: a
    // non-boolean value from a hand-edited document clears the request
    // instead of dropping the task row.
    task.reportResults = typeof row.reportResults === 'boolean' ? row.reportResults : undefined
    // The two workflow gates are repaired like the other boolean flags: a
    // non-boolean value from a hand-edited document clears the gate instead
    // of dropping the task row, and a mode this build does not know falls
    // back to the operator moving the card by hand.
    task.needTest = typeof row.needTest === 'boolean' ? row.needTest : undefined
    task.needTestMode = normalizeGateMode(row.needTestMode)
    // The test gate of the card is MIGRATED, not repaired: a card written
    // before the gate was one field says what it says through the old pair of
    // fields, and the rules of the migration turn that into the mode the card
    // asks for now. A card that already names a mode keeps it.
    //
    // A card that says NOTHING about the test stage keeps saying nothing: the
    // mode is written only when the card states one, so a document that never
    // mentioned the test stage does not grow a field it never had.
    if (row.testMode !== undefined || row.needTest !== undefined || row.needTestMode !== undefined) {
      const gate = migrateTestGate(row)
      task.testMode = gate.testMode
      task.testAutoFix = gate.testAutoFix
    }
    // The counter of spent automatic fixes and the attempt of the test are
    // repaired like the other optional card fields: a value that is not one
    // clears the field instead of costing the card its row. The flag that says
    // the board's test is running right now is repaired the same way.
    task.testAutoFixSpent = normalizeAutoFixSpent(row.testAutoFixSpent)
    task.testAttempt = typeof row.testAttempt === 'number' && Number.isInteger(row.testAttempt) && row.testAttempt >= 0
      ? row.testAttempt
      : undefined
    task.testRunning = typeof row.testRunning === 'boolean' ? row.testRunning : undefined
    task.testConfirmed = typeof row.testConfirmed === 'boolean' ? row.testConfirmed : undefined
    task.reviewConfirmed = typeof row.reviewConfirmed === 'boolean' ? row.reviewConfirmed : undefined
    // The record of what the board's own test run found is repaired like the
    // other optional fields: a malformed record from a hand-edited document
    // clears the field instead of dropping the task row.
    task.testResult = normalizeCardTestResult(row.testResult)
    // The archive of the board's test results is repaired entry by entry, like
    // the executions: a broken record loses itself, and a list that repairs to
    // nothing clears the field instead of dropping the task row.
    task.testHistory = normalizeTestHistory(row.testHistory)
    // The wait for the project's test infrastructure is repaired like the other
    // optional fields: a malformed value clears the field, so a hand-edited
    // ledger can never hold a card in a queue this build cannot explain.
    task.testInfraWait = normalizeTestInfraWait(row.testInfraWait)
    task.needReview = typeof row.needReview === 'boolean' ? row.needReview : undefined
    // The review level is MIGRATED, not repaired: a card written before the
    // level existed says what it says through the old gate mode, and the
    // rules of the migration turn that into the level (`auto` -> `full`,
    // `manual` -> `manual`). A card that already names a level keeps it. The
    // old field is dropped from the record: it survives only at the wire
    // edge, derived from the level (see `core/wire-projection.ts`), and the
    // translation back is lossless for the two values the old field held.
    //
    // A card that says NOTHING about the review keeps saying nothing: no
    // level is invented for it, and an unset level reads as the default
    // (`light`) wherever the review start reads it.
    task.reviewLevel = migrateReviewLevel(row)
    delete task.needReviewMode
    task.freeze = normalizeFreeze(row.freeze)
    task.handover = normalizeHandover(row.handover)
    // Tags are repaired field by field like the schedule: a malformed entry is
    // dropped, and a list that repairs to nothing clears the field instead of
    // dropping the task row.
    task.tags = normalizeTags(row.tags)
    // The skills the card names are repaired the same way: a malformed name is
    // dropped, and a list that repairs to nothing clears the field instead of
    // dropping the task row.
    task.skills = normalizeSkillSelection(row.skills)
    // The inheritance mode is repaired like the other optional card settings:
    // a mode this build does not know clears the field (the card hands nothing
    // down) instead of dropping the task row.
    task.tagInheritance = normalizeTagInheritanceMode(row.tagInheritance)
    // The record of the inherited label names is repaired the same way: only
    // usable names survive, and a list that repairs to nothing clears the
    // field.
    task.inheritedTags = normalizeInheritedTags(row.inheritedTags)
    task.permissionConfirmedAt = typeof row.permissionConfirmedAt === 'number' && Number.isFinite(row.permissionConfirmedAt) ? row.permissionConfirmedAt : undefined
    task.integrations = normalizeTaskIntegrations(row.integrations)
    // Attachments are repaired field by field like the tags: a malformed entry
    // is dropped, and a list that repairs to nothing clears the field instead
    // of dropping the task row.
    task.attachments = normalizeAttachments(row.attachments)
    // The informational links to other cards are repaired the same way: a
    // malformed id is dropped, and a list that repairs to nothing clears the
    // field instead of dropping the task row.
    task.relatedTaskIds = normalizeRelatedTaskIds(row.relatedTaskIds)
    // The run results are repaired entry by entry, like the executions: a
    // broken entry loses itself, and a list that repairs to nothing clears the
    // field instead of dropping the task row.
    task.runResults = normalizeRunResults(row.runResults, limits)
    // The open questions of the card are repaired the same way: a broken
    // question loses itself, and a list that repairs to nothing clears the
    // field instead of dropping the task row. Their numbers are minted once
    // and never reused, so the counter of the next number survives the load:
    // it is the greater of what the card stored and one past the highest
    // number its questions carry, and a card that never asked anything keeps
    // no counter at all.
    task.openQuestions = normalizeOpenQuestions(row.openQuestions, limits.runResultQuestionMaxLength)
    task.questionNextNumber = nextQuestionNumber(task.openQuestions, [
      typeof row.questionNextNumber === 'number' && Number.isInteger(row.questionNextNumber) && row.questionNextNumber >= 1
        ? row.questionNextNumber
        : undefined,
    ])
    // The gate override of the card's current run is repaired like the gates a
    // card states: a value this build does not know is dropped, and a block
    // that repairs to nothing clears the field instead of costing the card its
    // row — the card then obeys its own gates again.
    task.runGates = normalizeExecutionRunGates(row.runGates)
    // The comments of the operator are repaired entry by entry, like the run
    // results: a broken entry loses itself, and a list that repairs to nothing
    // clears the field instead of dropping the task row.
    task.comments = normalizeComments(row.comments)
    // The isolation record is repaired like every other optional field: a
    // malformed one from a hand-edited document clears the record instead of
    // dropping the task row, and the card then runs without isolation.
    task.isolation = normalizeCardIsolation(row.isolation)
    // The isolation REQUEST is repaired like the other optional card settings:
    // a mode this build does not know clears the request instead of dropping
    // the task row, and the card then runs the plain way.
    task.isolationMode = isCardIsolationMode(row.isolationMode) ? row.isolationMode : undefined
    // The review verdict of a card without isolation is repaired like the
    // verdict on an isolation record: only a known state with a real reason,
    // round and instant survives, and a malformed one clears the field
    // instead of dropping the task row. The project test left the verdict
    // model behind: what the board's own test run found is the only test
    // state a card carries, on `testResult`.
    task.phaseReview = normalizeReviewVerdict(row.phaseReview)
    // The counter of the returns the current review cycle of the card has
    // spent is repaired like the other optional card fields: a value that is
    // not a whole number of returns clears the field instead of costing the
    // card its row. The counter lives on the card, so it survives a restart of
    // the Host.
    task.reviewReturns = typeof row.reviewReturns === 'number' && Number.isInteger(row.reviewReturns) && row.reviewReturns >= 0
      ? row.reviewReturns
      : undefined
    // The history of concluded reviews is repaired entry by entry: a broken
    // entry is dropped rather than costing the card its row, a still-open
    // verdict never belongs to a history, and the list keeps its cap.
    task.reviewHistory = normalizeReviewHistory(row.reviewHistory)
    task.hidden = row.hidden === true ? true : undefined
    tasks.push(task)
  }
  return tasks
}

/**
 * Repair the comments one card carries.
 *
 * Only a real comment survives: a non-blank text, a real instant and a real
 * id. The author is optional, because a comment written on a board without a
 * session has no author to name.
 *
 * @param value - the stored value.
 * @returns the repaired comments, or undefined when the card carries none.
 */
function normalizeComments(value: unknown): TaskComment[] | undefined {
  if (!Array.isArray(value)) return undefined
  const comments: TaskComment[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const source = entry as Record<string, unknown>
    if (typeof source.id !== 'string' || source.id === '') continue
    if (typeof source.text !== 'string') continue
    const text = source.text.trim()
    if (text === '') continue
    if (typeof source.createdAt !== 'number' || !Number.isFinite(source.createdAt)) continue
    const author = source.author
    comments.push({
      id: source.id,
      text: text.slice(0, MAX_COMMENT_LENGTH),
      createdAt: source.createdAt,
      ...(typeof author === 'string' && author !== '' ? { author } : {}),
    })
  }
  return comments.length === 0 ? undefined : comments
}

/**
 * Repair the record of the labels one card inherited from its parent: only
 * non-blank names survive, repeats are dropped, and a list that repairs to
 * nothing clears the field.
 */
function normalizeInheritedTags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const name = entry.trim()
    if (name === '' || names.includes(name)) continue
    names.push(name)
  }
  return names.length === 0 ? undefined : names
}

/**
 * Repair the record of what the board's own test run found on a card.
 *
 * Only a record with a known outcome survives: everything else in it is
 * optional, and a malformed part is dropped instead of costing the card its
 * whole record. A record that cannot be repaired at all clears the field, so
 * the card itself survives.
 *
 * @param value - the stored value.
 * @returns the repaired record, or undefined when the value is not one.
 */
function normalizeCardTestResult(value: unknown): CardTestResult | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (!isTestOutcome(record.outcome)) return undefined
  const checks = normalizeTestChecks(record.checks)
  if (record.checks !== undefined && checks === undefined) return undefined
  const acceptedChecks = normalizeTestChecks(record.acceptedChecks)
  if (record.acceptedChecks !== undefined && acceptedChecks === undefined) return undefined
  return {
    outcome: record.outcome,
    ...(typeof record.command === 'string' ? { command: record.command } : {}),
    ...(typeof record.exitCode === 'number' && Number.isFinite(record.exitCode) ? { exitCode: record.exitCode } : {}),
    ...(typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) ? { durationMs: record.durationMs } : {}),
    ...(checks === undefined ? {} : { checks }),
    ...(acceptedChecks === undefined ? {} : { acceptedChecks }),
    ...(typeof record.outputTail === 'string' ? { outputTail: record.outputTail } : {}),
    ...(typeof record.commit === 'string' ? { commit: record.commit } : {}),
    ...(typeof record.attempt === 'number' && Number.isInteger(record.attempt) ? { attempt: record.attempt } : {}),
    ...(record.acceptedByHuman === true ? { acceptedByHuman: true } : {}),
    ...(typeof record.error === 'string' ? { error: record.error } : {}),
    ...(typeof record.ranAt === 'number' && Number.isFinite(record.ranAt) ? { ranAt: record.ranAt } : {}),
  }
}

/**
 * Repair the checks of a test result: a list of named checks with a known
 * status each. A list that is not a list of such checks is dropped.
 *
 * @param value - the stored value.
 * @returns the repaired checks, or undefined when the value is not a list of checks.
 */
function normalizeTestChecks(value: unknown): TestCheck[] | undefined {
  if (!Array.isArray(value)) return undefined
  const checks: TestCheck[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined
    const check = entry as Record<string, unknown>
    if (typeof check.name !== 'string' || check.name.trim() === '') return undefined
    if (!isTestCheckStatus(check.status)) return undefined
    if (check.message !== undefined && typeof check.message !== 'string') return undefined
    checks.push({
      name: check.name.trim(),
      status: check.status,
      ...(typeof check.message === 'string' && check.message.trim() !== '' ? { message: check.message } : {}),
    })
  }
  return checks
}

/**
 * Repair the archive of the board's test results kept on a card.
 *
 * A broken entry loses itself and the rest of the list survives: an
 * hand-edited record cannot cost the card its history, and cannot cost the
 * card its row. Entries are keyed by the result identity, so a hand-edited
 * duplicate collapses to one entry, and the bounded archive keeps its newest
 * entries.
 *
 * @param value - the stored value.
 * @returns the repaired archive, oldest first, or undefined when nothing
 * usable was stored.
 */
function normalizeTestHistory(value: unknown): CardTestResult[] | undefined {
  if (!Array.isArray(value)) return undefined
  let history: CardTestResult[] = []
  for (const entry of value) {
    const result = normalizeCardTestResult(entry)
    if (result === undefined) continue
    history = appendTestHistory(history, result)
  }
  return history.length === 0 ? undefined : history
}

/** localStorage-backed store (the browser backend). */
export class LocalStorageTaskStore implements TaskStore {
  /**
   * @param key - storage key for the ledger document.
   * @param storage - storage backend (defaults to the global localStorage; tests inject fakes).
   * @param events - storage-event target for cross-tab notifications (defaults
   *   to the browser global; undefined in non-browser runtimes, where the
   *   subscription becomes a no-op).
   */
  constructor(
    private readonly key: string = DEFAULT_STORAGE_KEY,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = globalThis.localStorage,
    private readonly events: StorageEvents | undefined = typeof (globalThis as { addEventListener?: unknown }).addEventListener === 'function'
      ? (globalThis as unknown as StorageEvents)
      : undefined,
  ) {}

  load(): TaskRecord[] {
    if (this.storage === undefined) return []
    try {
      return parseLedger(this.storage.getItem(this.key))
    } catch (error) {
      // Storage read failures (private mode, quota) degrade to an empty ledger,
      // never break the board.
      console.error('[dsh-tasks-flow] task ledger read failed; starting empty', error)
      return []
    }
  }

  save(tasks: readonly TaskRecord[]): void {
    if (this.storage === undefined) return
    try {
      this.storage.setItem(this.key, JSON.stringify(tasks))
    } catch (error) {
      // Write failures only skip persistence; in-memory state stays live.
      console.error('[dsh-tasks-flow] task ledger write failed (persistence skipped)', error)
    }
  }

  clear(): void {
    if (this.storage === undefined) return
    try {
      this.storage.removeItem(this.key)
    } catch (error) {
      console.error('[dsh-tasks-flow] task ledger clear failed', error)
    }
  }

  /**
   * Cross-tab change subscription (see {@link TaskStore.subscribeExternal}).
   * The browser fires the storage event in every OTHER tab of the same origin
   * when one tab writes; a null key means the whole storage was cleared. Both
   * cases reload the ledger here; unrelated keys are ignored.
   */
  subscribeExternal(listener: () => void): () => void {
    if (this.events === undefined) return () => {}
    const onStorage = (event: StorageChangeEvent): void => {
      if (event.key !== null && event.key !== this.key) return
      listener()
    }
    this.events.addEventListener('storage', onStorage)
    return () => { this.events?.removeEventListener('storage', onStorage) }
  }
}

/** In-memory backend (tests, and a fallback when storage is unavailable). */
export class InMemoryTaskStore implements TaskStore {
  private ledger: TaskRecord[] = []

  load(): TaskRecord[] {
    return this.ledger.map(task => ({ ...task, executions: [...task.executions] }))
  }

  save(tasks: readonly TaskRecord[]): void {
    this.ledger = tasks.map(task => ({ ...task, executions: [...task.executions] }))
  }

  clear(): void {
    this.ledger = []
  }
}
