import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome } from './dsh-home.ts'
import { isValidCron, isValidTimeZone, nextRunAtMs, resolveHostTimeZone } from './core/schedule.ts'
import { isTaskRecord, parseLedger } from './core/store.ts'
import { isStandaloneAnswer } from './core/card-results.ts'
import { continuationSince, effectiveOutcome } from './core/card-phase.ts'
import { DEFAULT_SPEND_BUDGET_TOKENS, spendCapMessage, spendCapReached } from './core/spend-budget.ts'
import { absorbQuestionContinuation, appendTestHistory, canMoveManually, hasOpenExecution, lastRunFailed, normalizeOpenQuestions, normalizePersistedStatus, normalizeRunResults, openExecutionOf, retainRecentExecutions, scheduleExhausted, scheduleRunBudget, settleExecution, settleSatisfiedReport, settledStatus, startExecution, withSchedule, withStatus, type ExecutionOutcome, type ExecutionQuestionContinuation, type ExecutionRecord, type ExecutionRework, type ExecutionSummary, type ReworkOrigin, type ScheduleMode, type ScheduleStopReason, type TaskRecord, type CardTestResult } from './core/tasks.ts'
import {
  DEFAULT_SUBTASK_DEPTH,
  ancestorChain,
  cascadeTargets,
  combineCascadeOutcome,
  hasOutstandingDescendants,
  normalizeSubtaskDepth,
  openGroupExecution,
  outstandingDescendants as lineageOutstandingDescendants,
  pendingCascadeChildren,
  resolveExecutionTargets,
  subtreeTasks,
} from './core/subtask.ts'
import { applyArchiveTask, applyRestoreTask } from './core/use-cases/task-archive.ts'
import { applyCreateTask } from './core/use-cases/task-create.ts'
import type { CardDefaults } from './core/card-defaults.ts'
import { applyDeleteTask } from './core/use-cases/task-delete.ts'
import { applyEscalateQuestion } from './core/use-cases/task-escalation.ts'
import { applyReportResult } from './core/use-cases/task-result.ts'
import { mergeTaskRecords } from './core/task-merge.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from './core/text-limits.ts'
import { normalizeExecutionSummary } from './core/execution-summary.ts'
import { applySetSchedule, applyScheduleProgress, applyScheduleRefund, type ScheduleProgress } from './core/use-cases/task-schedule.ts'
import { applySetParent } from './core/use-cases/task-parent.ts'
import { applySetRelated } from './core/use-cases/task-related.ts'
import { assignMissingNumbers, cardNumberConflicts, hasUniqueCardNumbers } from './core/card-number.ts'
import { assignMissingProjects } from './core/card-project.ts'
import { applyDeleteTag, applyRenameTag } from './core/use-cases/task-tag.ts'
import { applyReorderTask } from './core/use-cases/task-order.ts'
import { applyApprovePhase, applyReturnToWork, applyReviewApproval, applyReviewRetry, applyStopReview, applyTestAccept, applyTestRework } from './core/use-cases/task-phase.ts'
import { prepareQuestionContinuation, REFUSED_RUNNING } from './core/use-cases/task-question-continuation.ts'
import { applyUpdateTask, canEditTaskAttachments, canEditTaskContent, hasContentPatch } from './core/use-cases/task-update.ts'
import { applyTagInheritance } from './core/tag-inheritance.ts'
import { taskTypeOf, unknownTypeOf, withoutFeatureRunPrompts } from './core/task-type.ts'
import { TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS, TASKS_FLOW_SCHEMA_VERSION, TASKS_FLOW_ZONE_STAMP_SCHEMA_VERSION, type TasksFlowAction, type TasksFlowSchedulerSnapshot } from './protocol.ts'
import { DEFAULT_SESSION_PERMISSION, requiresPermissionConfirmation, type TaskPermission } from './core/handover.ts'
import { collectCardLaunchContext, isCardLaunchTrigger, type CardLaunchContext } from './core/launch-context.ts'
import type { TasksFlowLaunchDecision, TasksFlowLaunchHandler, TasksFlowLaunchTrigger } from './core/extension.ts'
import type { CardIsolation } from './core/branch-isolation.ts'
import { appendReviewHistory, reviewIsConcluded, type ReviewVerdict } from './core/review-verdict.ts'

interface PersistedScheduler extends TasksFlowSchedulerSnapshot {
  importedSources?: string[]
}

interface PersistedRequest {
  requestId: string
  fingerprint: string
}

/** On-disk document of any schema generation (schemaVersion untyped until the load branches decide). */
type ParsedLedgerDocument = Omit<Partial<LedgerDocument>, 'schemaVersion'> & { schemaVersion?: unknown }

interface LedgerDocument {
  schemaVersion: typeof TASKS_FLOW_SCHEMA_VERSION
  revision: number
  tasks: TaskRecord[]
  scheduler: PersistedScheduler
  recentRequests: PersistedRequest[]
}

export interface LedgerState {
  revision: number
  tasks: TaskRecord[]
  scheduler: TasksFlowSchedulerSnapshot
}

/** Human-facing text for a refused binding, per surface. */
function bindingRefusalMessage(
  refusal: { kind: 'root' | 'inherited'; title: string },
  sessionDefault: TaskPermission,
  surface: 'run' | 'schedule',
): string {
  if (surface === 'schedule') return `task "${refusal.title}" has an unconfirmed above-default permission`
  if (refusal.kind === 'root') {
    return `confirmation-required: the effective permission is above the session default (${sessionDefault}); confirm the card's permission binding first`
  }
  return `confirmation-required: subtask "${refusal.title}" inherits an above-default permission; confirm that card's permission binding first`
}

export interface OpenedRun {
  task: TaskRecord
  execution: ExecutionRecord
  /**
   * The prompt preamble the launch gate asked for, injected ahead of the card's
   * own prompt text. Present only when a provider answered `local` with one.
   */
  promptPreamble?: string
  /**
   * The launch context of a card-originated run: which card the person
   * launched, which parent card it belongs to, and which cards are linked to
   * it. Present only when the run was pressed on a card in the board.
   */
  cardContext?: CardLaunchContext
}

/**
 * What one run-opening call produced.
 *
 * A call that opened a run writes its own commit, and so does an intercepted
 * launch that only parked the card in the running column; a call that found
 * nothing to do leaves the document for its caller, which is why the caller has
 * to know the difference instead of guessing from an empty run list.
 */
interface StartRunOutcome {
  /** Executions the call opened; empty when no session will be created. */
  runs: OpenedRun[]
  /** Whether this call already committed its own write. */
  committed: boolean
}

/**
 * Prefix of the `initiatedBy` an inherited descendant verdict carries. The Host
 * recorded it on the run card's behalf (see `inheritVerdictForDescendants`), not
 * an outside agent that reported its own work.
 */
export const PARENT_RUN_INITIATOR_PREFIX = 'parent-run:'

/** Minimal value copy used by the Host session monitor. */
export interface OpenExecutionReference {
  readonly taskId: string
  readonly executionId: string
  readonly sessionId: string | undefined
  readonly startedAt: number
  /**
   * True for a member of a team-mode run other than its Lead. A teammate is a
   * durable member of the Team: it stays alive after its turn ends, so the
   * roster may keep reporting its session as running, and the turn it completed
   * is the only verdict it exposes.
   */
  readonly teamMember: boolean
}

/** Minimal value copy used by the Host scheduler. */
export interface DueScheduleReference {
  readonly taskId: string
  /** Whether this due rule is a recurring cron rule or a single planned instant. */
  readonly mode: ScheduleMode
  /** Cron expression of a recurring rule; absent on a one-shot. */
  readonly cron?: string
  /** Zone this rule's wall clock is read in. */
  readonly timeZone: string
  readonly nextRunAt: number
}

/**
 * Minimal value copy of a card that waits for its conversation to continue.
 *
 * The operator writes a comment on a card and goes on with the session the
 * work happened in. The board watches that session: when it moves on, the card
 * takes a new step and the badge counts it.
 */
export interface WatchedSessionReference {
  /** The card that waits. */
  readonly taskId: string
  /** The session the card's last run happened in. */
  readonly sessionId: string
  /**
   * The instant the operator asked for more work: nothing in the session that
   * happened before it belongs to the conversation that follows.
   */
  readonly since: number
}

/** Derived runtime data for one session-poll pass. */
export interface LedgerRuntimeView {
  readonly armedSchedules: number
  readonly openExecutions: readonly OpenExecutionReference[]
  /**
   * Cards that wait for their conversation to continue: the operator wrote a
   * comment on them and went on with the session their last run happened in.
   *
   * Such a card has no open execution, so the roster alone would never reach
   * it: the board keeps watching these sessions so a conversation that moves
   * on becomes a new step of the card.
   */
  readonly watchedSessions: readonly WatchedSessionReference[]
  /**
   * Session ids of every open execution, including the ones
   * {@link openExecutions} skips because their own outcome is already
   * recorded. A caller that asks whether the board still observes any session
   * must use this list: a stored run-group parent is settled by its members,
   * but it is still an open execution.
   */
  readonly openSessionIds: readonly string[]
  /**
   * Whether this document holds anything the session roster can still decide:
   * an open execution that needs inspecting.
   *
   * The running column alone does not ask for the roster. A card may stand in
   * the running column with nothing in flight — a run that failed and is being
   * fixed, a card parked there by hand — and the column says nothing about a
   * session the roster could decide. Counting it would keep the board reading
   * every persisted session every few seconds, forever, over a card that no
   * session can move.
   *
   * A board with no open execution has no use for the roster at all, which is
   * what lets the Host poll stand down instead of re-reading every persisted
   * session forever.
   */
  readonly needsSessionState: boolean
}

const MAX_REQUEST_CACHE = 256

interface CachedRequest {
  fingerprint: string
}

function timeZone(): string {
  return resolveHostTimeZone()
}

/** The zone a schedule is evaluated in: its own, or the Host zone when it stores none. */
function scheduleZone(schedule: { timeZone?: string }): string {
  return schedule.timeZone ?? timeZone()
}

/**
 * The task collection one board read hands out.
 *
 * A read must not hand a consumer the ledger's own array: the state route, every
 * action response and the agent tools all receive this value in-process, so an
 * in-place rewrite of that array (splice, sort, push, `length = 0`) would edit
 * the authoritative document from outside the write path. One level of copying
 * is what that contract needs, and it is all it needs: every write in this class
 * replaces the document's array (`this.document.tasks = ...`) and replaces the
 * records it changes rather than mutating them, so the records a caller receives
 * are stable values. Copying them as well only rebuilt the entire document on
 * every board read - measured at 0.43 ms per read for 400 cards with 2
 * executions each and 2.72 ms for 400 cards with 20 - and bought nothing a
 * consumer relies on. Callers still must not mutate a record in place; that is
 * what the shared record objects now make possible, and no consumer in this
 * package does it.
 */
function tasksForRead(tasks: readonly TaskRecord[]): TaskRecord[] {
  return [...tasks]
}

/**
 * Process states that are dead but still occupy the PID table: `Z` (zombie)
 * and `X` (dead, being reaped). `process.kill(pid, 0)` reports such PIDs as
 * alive, so a crash leftover whose child was never reaped would otherwise be
 * mistaken for a live owner and block ledger startup forever.
 */
const DEAD_STATES = new Set(['Z', 'X'])

/**
 * Best-effort single-letter process state ('R','S','D','Z',...) or undefined
 * when no probe is available on this platform. Linux reads /proc/<pid>/stat
 * directly (no subprocess); other POSIX shells out to `ps -o stat=`; Windows
 * has no zombie state, so it returns undefined and the kill(0) probe alone
 * is authoritative there.
 */
export function processState(pid: number): string | undefined {
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const end = stat.lastIndexOf(')')
      if (end === -1) return undefined
      return stat.slice(end + 2).split(' ')[0] || undefined
    } catch {
      return undefined // no such process (or unreadable)
    }
  }
  if (process.platform === 'win32') return undefined
  try {
    const probe = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { timeout: PROCESS_PROBE_TIMEOUT_MS })
    if (probe.status !== 0 || probe.stdout.length === 0) return undefined
    const state = probe.stdout.toString('utf8').trim()
    return state.length > 0 ? state[0] : undefined
  } catch {
    return undefined
  }
}

export function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  const state = processState(pid)
  if (state !== undefined && DEAD_STATES.has(state)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

const PROCESS_PROBE_TIMEOUT_MS = 3000
/**
 * The CIM fallback pays a WMI cold start, so it gets a wider budget than the
 * direct `Get-Process` read it backs up.
 */
const CIM_PROBE_TIMEOUT_MS = 8000

let ownStartTime: number | undefined
let ownStartTimeResolved = false

/**
 * Exact process start time (Unix epoch ms) on Linux, read straight from
 * /proc (field 22 = start ticks since boot, btime = boot epoch seconds).
 * No subprocess and no rounding, so the recorded `startedAt` from a previous
 * boot compares exactly against the live process identity.
 */
function linuxStartTimeMs(pid: number): number | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const end = stat.lastIndexOf(')')
    if (end === -1) return undefined
    const ticks = Number(stat.slice(end + 2).split(' ')[19])
    if (!Number.isFinite(ticks)) return undefined
    const bootMatch = /^btime\s+(\d+)/m.exec(readFileSync('/proc/stat', 'utf8'))
    if (bootMatch === null) return undefined
    const btime = Number(bootMatch[1])
    if (!Number.isFinite(btime)) return undefined
    return btime * 1000 + (ticks * 1000) / 100 // USER_HZ is 100 on Linux
  } catch {
    return undefined
  }
}

/** Runs one PowerShell script and returns its trimmed stdout. */
export type PowerShellProbe = (script: string, timeoutMs: number) => string | undefined

/** Default probe: one hidden, profile-free PowerShell process per script. */
const runPowerShellProbe: PowerShellProbe = (script, timeoutMs) => {
  const probe = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: timeoutMs,
    windowsHide: true,
  })
  if (probe.status !== 0 || probe.stdout.length === 0) return undefined
  return probe.stdout.toString('utf8').trim()
}

/** The epoch-millisecond reading a probe printed, or undefined when unusable. */
function parseProbeEpochMs(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const started = Number(raw.trim())
  return Number.isFinite(started) ? started : undefined
}

/** Start time through Get-Process: precise, but empty for protected processes. */
function getProcessStartScript(pid: number): string {
  return '[DateTimeOffset]::FromFileTime((Get-Process -Id ' + String(pid)
    + ' -ErrorAction SilentlyContinue).StartTime.ToUniversalTime().ToFileTime()).ToUnixTimeMilliseconds()'
}

/** Start time through Win32_Process: readable for System/svchost too. */
function cimStartScript(pid: number): string {
  return '$p=Get-CimInstance Win32_Process -Filter "ProcessId=' + String(pid)
    + '" -ErrorAction SilentlyContinue;if($p -ne $null){[DateTimeOffset]::FromFileTime($p.CreationDate.ToUniversalTime().ToFileTime()).ToUnixTimeMilliseconds()}'
}

/**
 * Windows start time (Unix epoch ms) of a live process.
 *
 * `Get-Process` is the precise first choice, but an unprivileged caller cannot
 * read `.StartTime` for a protected process (System, svchost): the property is
 * empty, so the probe returns nothing. Without a fallback, a crash leftover
 * lock whose PID was reused by such a process could never be proven stale and
 * blocked every startup until the lock was deleted by hand (issue #1629).
 * Win32_Process through CIM reports the same CreationDate for those processes
 * at the same millisecond precision, so it is the second identity source. The
 * probe is injectable so the fallback chain is testable off Windows.
 */
export function win32StartTimeMs(pid: number, probe: PowerShellProbe = runPowerShellProbe): number | undefined {
  // The pid is interpolated into a PowerShell script, so it must be a plain
  // positive integer before any probe runs.
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined
  const direct = parseProbeEpochMs(probe(getProcessStartScript(pid), PROCESS_PROBE_TIMEOUT_MS))
  if (direct !== undefined) return direct
  return parseProbeEpochMs(probe(cimStartScript(pid), CIM_PROBE_TIMEOUT_MS))
}

/**
 * Best-effort start time (Unix epoch ms) of a live process. Used to prove
 * whether the ledger lock really belongs to the PID recorded in it, so a
 * crash leftover whose PID was reused by an unrelated process (issue #786)
 * is detected as stale instead of blocking startup forever. Returns
 * undefined when the platform probe is unavailable; callers fail closed.
 */
function processStartTimeMs(pid: number): number | undefined {
  if (process.platform === 'linux') return linuxStartTimeMs(pid)
  if (process.platform === 'win32') return win32StartTimeMs(pid)
  // Other POSIX (macOS...): ps lstart with a forced English locale, falling
  // back to the elapsed-seconds column when lstart cannot be parsed.
  const env = { ...process.env, LC_ALL: 'C' }
  const probe = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { timeout: PROCESS_PROBE_TIMEOUT_MS, env })
  if (probe.status === 0 && probe.stdout.length > 0) {
    const started = Date.parse(probe.stdout.toString('utf8').trim())
    if (Number.isFinite(started)) return started
  }
  const elapsed = spawnSync('ps', ['-o', 'etimes=', '-p', String(pid)], { timeout: PROCESS_PROBE_TIMEOUT_MS, env })
  if (elapsed.status !== 0 || elapsed.stdout.length === 0) return undefined
  const seconds = Number(elapsed.stdout.toString('utf8').trim())
  if (!Number.isFinite(seconds)) return undefined
  return Date.now() - seconds * 1000
}

function ownProcessStartTimeMs(): number | undefined {
  if (!ownStartTimeResolved) {
    ownStartTimeResolved = true
    ownStartTime = processStartTimeMs(process.pid)
  }
  return ownStartTime
}

/**
 * Bounded tolerance for legacy lock records. Locks written before the
 * ms-precise probe recorded `startedAt` from `ps -o lstart=` at whole-second
 * resolution; probing the SAME live process exactly (via /proc) then differs
 * in the sub-second remainder. Treating that as PID reuse would steal a live
 * owner's lock during a rolling upgrade and start a second ledger writer.
 * Records written by the ms-precise probe carry `probe: 'exact'` and are
 * compared strictly; anything else (older locks, second-granularity probes)
 * falls back to this bounded tolerance.
 */
const LEGACY_START_TOLERANCE_MS = 2000

/**
 * How long an unreadable lock must sit untouched before it may be reclaimed.
 * The owner writes and fsyncs its record immediately after creating the file
 * with O_EXCL, so a lock that cannot be parsed may still be mid-write by a
 * live owner; only one that has been unreadable for longer than any write can
 * take is treated as an unclean-shutdown leftover (issue #1528: a 0-byte lock
 * kept the Host half from mounting until it was deleted by hand).
 *
 * The same window bounds the identity-unprobeable takeover below: it is two
 * heartbeat intervals, so an owner that keeps beating is never mistaken for a
 * leftover (issue #2061).
 */
const UNREADABLE_LOCK_GRACE_MS = 60_000

/**
 * How often the lock owner refreshes its lock file's mtime (issue #2061). The
 * record itself never changes, only the timestamp moves, so a later start can
 * tell a live owner from a hard-kill leftover even when the platform identity
 * probe reads nothing (a protected process, a WMI/CIM timeout). Two missed
 * beats age the lock past UNREADABLE_LOCK_GRACE_MS and make it reclaimable; a
 * beating owner stays protected.
 */
const LOCK_HEARTBEAT_MS = 30_000

/**
 * The process identity reads the lock decision depends on. Injectable so the
 * unprobeable-identity branch is testable on every platform without a real
 * PowerShell/CIM round trip.
 */
export interface LockProcessProbe {
  isAlive(pid: number): boolean
  startTimeMs(pid: number): number | undefined
}

const defaultLockProcessProbe: LockProcessProbe = { isAlive: processIsAlive, startTimeMs: processStartTimeMs }

/** Whether the recorded start time proves the recorded PID is another process. */
function startTimeMismatch(recorded: number, actual: number, exact: boolean): boolean {
  return exact ? recorded !== actual : Math.abs(recorded - actual) > LEGACY_START_TOLERANCE_MS
}

/**
 * Merge two snapshots of one card into the card the board keeps.
 *
 * The import path merges a browser document into the Host's own card. The
 * newer side wins for the card's own fields (an equally old browser backup
 * cannot roll authoritative fields back during multi-browser v1 migration),
 * while the card's history — the run results and the isolation record — is
 * merged instead of replaced, so an import never wipes what the card already
 * produced.
 */
function mergeTask(a: TaskRecord, b: TaskRecord): TaskRecord {
  // Existing Host state wins ties so an equally old browser backup cannot
  // roll authoritative fields back during multi-browser v1 migration.
  const newer = b.updatedAt > a.updatedAt ? b : a
  const older = newer === b ? a : b
  // The number is immutable, so it is never taken from the newer side: a card
  // the ledger already numbered keeps that number even when a browser backup
  // arrives with different content and another number.
  const number = a.number ?? b.number
  const merged = mergeTaskRecords(older, newer)
  return {
    ...merged,
    ...(number === undefined ? {} : { number }),
    executions: retainRecentExecutions(merged.executions),
  }
}

/**
 * Repair parent links after a load or an import: a link whose parent row is
 * missing, cyclic, or names an archived parent while the child is on board is
 * dropped (the task becomes a root) instead of dropping the task. A chain
 * deeper than the current `maxSubtaskDepth` is deliberately KEPT: the limit
 * gates new links, it never deletes a stored one, and every lineage walk is
 * bounded by the limit anyway. The Host is the only writer of these links, so
 * this is a last-resort guard against a hand-edited or imported document.
 */
export function repairParentLinks(tasks: readonly TaskRecord[]): TaskRecord[] {
  const byId = new Map(tasks.map(task => [task.id, task]))
  return tasks.map(task => {
    if (task.parentId === undefined) return task
    const seen = new Set<string>([task.id])
    let current: TaskRecord | undefined = byId.get(task.parentId)
    let depth = 0
    while (current !== undefined) {
      // The first hop is the parent itself: an archived parent holding an
      // on-board child is outside the archive subtree invariant, and only an
      // import can produce it.
      if (seen.has(current.id) || (depth === 0 && current.archivedAt !== undefined && task.archivedAt === undefined)) {
        return { ...task, parentId: undefined }
      }
      seen.add(current.id)
      depth += 1
      current = current.parentId === undefined ? undefined : byId.get(current.parentId)
    }
    // A walk that never started (depth 0) means the parent row did not survive
    // the parse: the link is dangling and the task goes back to the root.
    return depth === 0 ? { ...task, parentId: undefined } : task
  })
}

/**
 * Repair the informational links between cards after a load or an import: a
 * link whose target row is missing on this board, and a link a card points at
 * itself, are dropped. The link is INFORMATION ONLY, so a dangling one is
 * noise rather than damage: the card keeps every link it can still resolve.
 */
export function repairRelatedLinks(tasks: readonly TaskRecord[]): TaskRecord[] {
  const known = new Set(tasks.map(task => task.id))
  return tasks.map(task => {
    if (task.relatedTaskIds === undefined) return task
    const kept = task.relatedTaskIds.filter(id => known.has(id) && id !== task.id)
    if (kept.length === task.relatedTaskIds.length) return task
    return { ...task, relatedTaskIds: kept.length === 0 ? undefined : kept }
  })
}

function parseHostTasks(values: readonly unknown[], limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS): TaskRecord[] {
  const rawById = new Map<string, Record<string, unknown>>()
  for (const value of values) {
    if (typeof value !== 'object' || value === null) continue
    const raw = value as Record<string, unknown>
    if (typeof raw.id === 'string') rawById.set(raw.id, raw)
  }
  return repairRelatedLinks(repairParentLinks(parseLedger(JSON.stringify(values), limits))).map(task => {
    const rawSchedule = rawById.get(task.id)?.schedule
    if (typeof rawSchedule !== 'object' || rawSchedule === null) return task
    const schedule = rawSchedule as Record<string, unknown>
    // A one-shot carries no cron; its instant is validated by the wire gate and
    // the store repair, so there is nothing to salvage here.
    if (schedule.mode === 'once') return task
    if (typeof schedule.cron !== 'string' || isValidCron(schedule.cron)) return task
    return {
      ...task,
      schedule: {
        enabled: false,
        mode: 'cron',
        cron: schedule.cron,
        ...(typeof schedule.timeZone === 'string' && isValidTimeZone(schedule.timeZone) ? { timeZone: schedule.timeZone } : {}),
        nextRunAt: undefined,
        lastTriggeredAt: typeof schedule.lastTriggeredAt === 'number' && Number.isFinite(schedule.lastTriggeredAt)
          ? schedule.lastTriggeredAt
          : undefined,
        runCount: typeof schedule.runCount === 'number' && Number.isInteger(schedule.runCount) && schedule.runCount >= 0
          ? schedule.runCount
          : 0,
      },
    }
  })
}

/**
 * Stamp the kind of every row: a card that states one keeps it, a card that
 * does not gets the kind its position implies. The old "Task" entity was the
 * root card, so a root card of a pre-v13 document became a feature, and the
 * cards that hung under it became tasks.
 * @param tasks - the loaded rows, with their parent links already repaired.
 * @returns the rows with an explicit kind on every card.
 */
export function stampTaskTypes(tasks: readonly TaskRecord[]): TaskRecord[] {
  return tasks.map(task => task.type !== undefined
    ? task
    : { ...task, type: task.parentId === undefined ? 'feature' : 'task' })
}

export class HostTaskLedger {
  private document: LedgerDocument
  private readonly listeners = new Set<() => void>()
  private readonly requestCache = new Map<string, CachedRequest>()
  private readonly lockToken = crypto.randomUUID()
  private lockFd: number | undefined
  private lockHeartbeat: ReturnType<typeof setInterval> | undefined
  /**
   * Whether this instance lost the ledger to another process.
   *
   * The ledger is single-writer: the lock file names the one process that may
   * write it. An instance that lost the lock — another Host took the ledger
   * over — must stop writing for good. Its commit replaces the WHOLE file, so
   * a write from a process that no longer owns the ledger silently discards
   * everything the new owner wrote since: a run result, a settled run, a card.
   */
  private writerLost = false
  /**
   * Whether this instance released the ledger on purpose.
   *
   * A ledger that was disposed of gave its lock back on purpose: the board
   * keeps settling what it has already started, and a deliberate release is
   * not a lost ledger. A ledger that lost its lock to ANOTHER owner is a
   * different thing, and that one stops writing.
   */
  private disposed = false
  /**
   * The revision this instance last wrote to the ledger file.
   *
   * The file is the truth about who wrote it last: while the file holds this
   * revision, the file holds what this instance put there, and nothing else
   * touched it. A different revision means another writer wrote the file, and
   * this instance's document is stale.
   */
  private writtenRevision: number | undefined
  private readonly processProbe: LockProcessProbe
  /** Warning sink; defaults to console.warn, tests inject a collector. */
  private readonly warn: (message: string) => void
  readonly file: string
  readonly lockFile: string
  /** Small sidecar for the 30 s scheduler heartbeat (lastTickAt only). */
  readonly schedulerFile: string

  /** Resolves the baseline the confirmation gate compares a binding against. */
  private readonly sessionDefault: () => TaskPermission

  /**
   * Session-default permission the confirmation gate compares against. Read
   * through the resolver on every use, so a baseline that follows the Host's
   * own default preset tracks a Settings change made while the board runs.
   */
  get sessionDefaultPermission(): TaskPermission {
    return this.sessionDefault()
  }

  /**
   * Deployment subtask depth limit (1..3): the lineage gate every write obeys.
   * The settings card edits it live, so {@link setMaxSubtaskDepth} mutates it
   * instead of remounting the row.
   */
  private depthLimit: number

  /** Live reader of the deployment's new-card defaults (a volatile config read). */
  private readonly cardDefaults: () => CardDefaults

  /**
   * The project the cards that name none join at load (`core/card-project.ts`).
   * A deployment that cannot name a current project leaves such a card alone
   * rather than inventing one, so an embedded board and a test stay as they are.
   */
  private readonly currentProject: () => string | undefined

  /**
   * Live reader of the daily token cap (0 = no gate). The scheduled path asks it
   * per due occurrence, so a cap raised after a skipped occurrence admits the
   * next one without a restart.
   */
  private readonly spendBudget: () => number

  /**
   * Today's measured spend in tokens, or undefined when nothing can be
   * measured. The measurement is the board's own ledger, which counts the
   * board's own sessions only.
   */
  private readonly spendUsed: (now: number) => number | undefined

  /**
   * Live reader of the board's configured text-length limits (a volatile
   * config read). Every text the ledger stores — a run result's summary,
   * steps, files, commits and prompt snapshot, and an execution's closing
   * summary — is bounded by them, so a settings edit reaches the next write
   * without a remount.
   */
  private readonly textLimits: () => TasksFlowTextLimits

  /**
   * The board's launch gate, or undefined when no consumer is attached.
   *
   * The ledger is where every run is opened — the run actions, a due schedule,
   * the run tool, a rework all arrive here — so this is the one point a run can
   * be handed to someone else before an execution record exists. Installed by
   * the Host service after construction, because the gate belongs to the
   * extension registry that is built around this ledger.
   */
  private launchGate: TasksFlowLaunchHandler | undefined

  /**
   * The ledger directory. The ledger is single-writer: it carries a lock file
   * that only one Host process may hold, so this package keeps a directory of
   * its own. Two boards in one profile therefore hold two independent ledgers.
   */
  constructor(dir: string = join(dshHome(), 'tasks-flow'), private readonly now: () => number = Date.now, options: { sessionDefaultPermission?: TaskPermission | (() => TaskPermission); maxSubtaskDepth?: number; cardDefaults?: () => CardDefaults; spendBudgetTokens?: () => number; spendUsedToday?: (now: number) => number | undefined; textLimits?: () => TasksFlowTextLimits; processProbe?: LockProcessProbe; warn?: (message: string) => void; launchGate?: TasksFlowLaunchHandler; currentProjectId?: () => string | undefined } = {}) {
    // Resolved before the load/repair passes below: they can evaluate the gate.
    const baseline = options.sessionDefaultPermission
    this.sessionDefault = typeof baseline === 'function' ? baseline : () => baseline ?? DEFAULT_SESSION_PERMISSION
    this.depthLimit = normalizeSubtaskDepth(options.maxSubtaskDepth ?? DEFAULT_SUBTASK_DEPTH)
    this.cardDefaults = options.cardDefaults ?? (() => ({}))
    // The project the cards without one join at load. Read through a face, so a
    // deployment that has no workspace registry (an embedded board, a test)
    // simply leaves such a card alone rather than inventing a project for it.
    this.currentProject = options.currentProjectId ?? (() => undefined)
    this.spendBudget = options.spendBudgetTokens ?? (() => DEFAULT_SPEND_BUDGET_TOKENS)
    this.spendUsed = options.spendUsedToday ?? (() => undefined)
    this.textLimits = options.textLimits ?? (() => DEFAULT_TEXT_LIMITS)
    this.launchGate = options.launchGate
    this.processProbe = options.processProbe ?? defaultLockProcessProbe
    this.warn = options.warn ?? ((message) => { console.warn(message) })
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'ledger-v2.json')
    this.lockFile = join(dir, 'ledger-v2.lock')
    this.schedulerFile = join(dir, 'scheduler-v2.json')
    this.cleanStaleTemporaryFiles(dir)
    this.lockFd = this.acquireLock()
    this.startLockHeartbeat()
    try {
      this.document = this.load(dir)
      // The file is the truth about what this instance is standing on: the
      // revision the file holds is the revision this instance may write next.
      this.writtenRevision = this.storedRevision() ?? this.document.revision
      for (const request of this.document.recentRequests) {
        this.requestCache.set(request.requestId, { fingerprint: request.fingerprint })
      }
      this.repairSchedules(true)
      // A card whose report arrived after its run was closed carries a failure
      // nothing is left of: the report is on the card, so the run earned the
      // success it was denied.
      this.document.tasks = this.repairSatisfiedReports()
      this.reconcileInterruptedStarts()
      // Boot recovery also folds every already-decided run: a team run whose
      // Lead recorded its verdict in an earlier process, and a lineage whose
      // last settle never reached its parent, both leave the running column here.
      this.finalizeReadyRuns(false)
      // Persist a freshly generated ledger identity and any recovery error
      // immediately, even when there are no tasks to trigger a later action.
      this.commit(false)
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  /** Current subtask depth limit (1..3). */
  get maxSubtaskDepth(): number {
    return this.depthLimit
  }

  /**
   * Apply a live settings edit of the subtask depth limit. A no-op when the
   * normalized limit is unchanged, so a coarse volatile invalidation that
   * changed nothing emits nothing.
   */
  setMaxSubtaskDepth(depth: number): void {
    const next = normalizeSubtaskDepth(depth)
    if (next === this.depthLimit) return
    this.depthLimit = next
    this.notify()
  }

  /**
   * Install the launch gate, or remove it with undefined.
   *
   * The Host service owns it: the board's extension registry is built around
   * this ledger, so the gate is attached once that registry exists. A ledger
   * with no gate — every ledger a test drives on its own — opens every run
   * itself, exactly as it did before the seam existed.
   * @param gate - the gate to consult before a run opens, or undefined.
   */
  setLaunchGate(gate: TasksFlowLaunchHandler | undefined): void {
    this.launchGate = gate
  }

  /** Remove leftover *.tmp-* files from previous crashes or interrupted writes. */
  private cleanStaleTemporaryFiles(dir: string): void {
    try {
      const entries = readdirSync(dir)
      for (const entry of entries) {
        if (entry.includes('.tmp-')) {
          try {
            unlinkSync(join(dir, entry))
          } catch {
            // Best-effort cleanup
          }
        }
      }
    } catch {
      // Directory may not exist yet or cannot be read
    }
  }

  /** Revision + scheduler without any task cloning; feeds the SSE event frame. */
  summary(): { revision: number; scheduler: TasksFlowSchedulerSnapshot } {
    const { importedSources: _imports, ...scheduler } = this.document.scheduler
    return { revision: this.document.revision, scheduler: { ...scheduler } }
  }

  state(): LedgerState {
    const { revision, scheduler } = this.summary()
    return { revision, tasks: tasksForRead(this.document.tasks), scheduler }
  }

  /**
   * Runtime-only projection for the Host poll. It copies just primitive
   * identifiers and timestamps, never the complete task/execution history or
   * an authoritative mutable object from the ledger.
   */
  runtimeView(): LedgerRuntimeView {
    let armedSchedules = 0
    // Stored run groups a team-mode card opened before team runs were retired:
    // every other member of those groups ran as a teammate inside that card's
    // Lead session, which is why its turn is read even while its session runs.
    const teamGroups = new Set<string>()
    for (const task of this.document.tasks) {
      if (task.teamRun !== true) continue
      for (const execution of task.executions) {
        if (execution.runGroupId !== undefined) teamGroups.add(execution.runGroupId)
      }
    }
    const openExecutions: OpenExecutionReference[] = []
    const openSessionIds: string[] = []
    const watchedSessions: WatchedSessionReference[] = []
    for (const task of this.document.tasks) {
      if (task.archivedAt === undefined && task.schedule?.enabled === true) armedSchedules += 1
      // A card that waits for its conversation to continue: the board watches
      // that session, because a conversation that moves on is a new step of the
      // card even though nothing on the board opened it.
      const asked = continuationSince(task)
      if (asked !== undefined) {
        const latest = task.executions.at(-1)
        if (latest?.sessionId !== undefined) {
          watchedSessions.push({ taskId: task.id, sessionId: latest.sessionId, since: asked })
        }
      }
      for (const execution of task.executions) {
        if (execution.endedAt !== undefined) continue
        if (execution.sessionId !== undefined) openSessionIds.push(execution.sessionId)
        // A stored run-group parent already knows its own outcome; the monitor
        // has nothing left to inspect, and its members' settles finalize it.
        if (execution.ownResult !== undefined) continue
        openExecutions.push({
          taskId: task.id,
          executionId: execution.id,
          sessionId: execution.sessionId,
          startedAt: execution.startedAt,
          teamMember: task.teamRun !== true
            && execution.runGroupId !== undefined
            && teamGroups.has(execution.runGroupId),
        })
      }
    }
    return {
      armedSchedules,
      openExecutions,
      openSessionIds,
      watchedSessions,
      needsSessionState: openExecutions.length > 0,
    }
  }

  /** Count armed, non-archived schedules without cloning task histories. */
  armedScheduleCount(): number {
    let count = 0
    for (const task of this.document.tasks) {
      if (task.archivedAt === undefined && task.schedule?.enabled === true) count += 1
    }
    return count
  }

  /**
   * The earliest armed `nextRunAt` strictly after the supplied Host time, or
   * undefined when no schedule is armed in the future. This is the instant the
   * Host arms its native timer at, so the board wakes exactly when work is due
   * instead of polling a fixed heartbeat.
   * @param now - current Host time in ms epoch.
   * @returns the nearest future trigger, or undefined when none is armed.
   */
  nextArmedRunAt(now: number): number | undefined {
    let nearest: number | undefined
    for (const task of this.document.tasks) {
      if (task.archivedAt !== undefined) continue
      const schedule = task.schedule
      if (schedule === undefined || !schedule.enabled || schedule.nextRunAt === undefined) continue
      if (schedule.nextRunAt <= now) continue
      if (nearest === undefined || schedule.nextRunAt < nearest) nearest = schedule.nextRunAt
    }
    return nearest
  }

  /** Return value-only references for schedules due at the supplied Host time. */
  dueSchedules(now: number): DueScheduleReference[] {
    const due: DueScheduleReference[] = []
    for (const task of this.document.tasks) {
      if (task.archivedAt !== undefined) continue
      const schedule = task.schedule
      if (schedule === undefined || !schedule.enabled || schedule.nextRunAt === undefined || schedule.nextRunAt > now) continue
      due.push({
        taskId: task.id,
        mode: schedule.mode,
        ...(schedule.cron === undefined ? {} : { cron: schedule.cron }),
        timeZone: scheduleZone(schedule),
        nextRunAt: schedule.nextRunAt,
      })
    }
    return due
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Refresh the lock's mtime so a later start can distinguish a live owner from
   * a hard-kill leftover without reading the process identity (issue #2061).
   * Best-effort: a failed beat only ages the lock, and a record that no longer
   * carries this owner's token stops the heartbeat instead of beating for
   * whoever holds the lock now.
   */
  renewLock(): void {
    if (this.lockFd === undefined) return
    try {
      const owner = JSON.parse(readFileSync(this.lockFile, 'utf8')) as { token?: unknown }
      if (owner.token !== this.lockToken) {
        // Another start took the ledger over. Stop beating for a lock that is
        // not ours and say so once: an operator needs to know two hosts met.
        this.warn(`[tasks-flow] lost the ledger lock to another owner; this instance stops renewing ${this.lockFile}`)
        this.stopLockHeartbeat()
        return
      }
      const seconds = this.now() / 1000
      utimesSync(this.lockFile, seconds, seconds)
    } catch {
      // A missing or unreadable lock is not ours to refresh.
    }
  }

  private startLockHeartbeat(): void {
    const timer = setInterval(() => { this.renewLock() }, LOCK_HEARTBEAT_MS)
    // The beat must never keep a stopping Host alive.
    timer.unref?.()
    this.lockHeartbeat = timer
  }

  private stopLockHeartbeat(): void {
    if (this.lockHeartbeat === undefined) return
    clearInterval(this.lockHeartbeat)
    this.lockHeartbeat = undefined
  }

  dispose(): void {
    this.stopLockHeartbeat()
    this.disposed = true
    const fd = this.lockFd
    if (fd === undefined) return
    this.lockFd = undefined
    closeSync(fd)
    try {
      const owner = JSON.parse(readFileSync(this.lockFile, 'utf8')) as { token?: unknown }
      if (owner.token === this.lockToken) unlinkSync(this.lockFile)
    } catch {
      // A missing or externally replaced lock must not be removed blindly.
    }
  }

  applyRequest(
    requestId: string,
    action: TasksFlowAction,
    initiator?: string,
    trigger?: TasksFlowLaunchTrigger,
  ): { state: LedgerState; runs?: OpenedRun[] } {
    const fingerprint = createHash('sha256').update(JSON.stringify(action)).digest('hex')
    const cached = this.requestCache.get(requestId)
    if (cached !== undefined) {
      if (cached.fingerprint !== fingerprint) throw new Error('request id was reused with a different action')
      return { state: this.state() }
    }

    // Add the fingerprint before apply(): successful actions persist it in the
    // same atomic ledger write as their state transition.
    this.requestCache.set(requestId, { fingerprint })
    while (this.requestCache.size > MAX_REQUEST_CACHE) this.requestCache.delete(this.requestCache.keys().next().value as string)
    this.syncRecentRequests()
    try {
      return this.apply(action, initiator, trigger)
    } catch (error) {
      this.requestCache.delete(requestId)
      this.syncRecentRequests()
      throw error
    }
  }

  /**
   * Open the run one due occurrence produced, with the occurrence's own progress
   * written in the same commit.
   *
   * The occurrence is spent either way: a launch gate that hands the run to a
   * provider still consumed this trigger, so the rule's budget advances here
   * exactly as it does for a run the Host opens itself. A call that opened
   * nothing commits the progress it recorded on its own, because the fire path
   * has no other commit behind it.
   * @param task - the card whose rule fired.
   * @param triggeredAt - the instant the occurrence came due.
   * @param progress - the rule's advance, recorded atomically with the launch.
   * @returns the executions the occurrence opened.
   */
  private scheduledRun(task: TaskRecord, triggeredAt: number, progress: ScheduleProgress): OpenedRun[] {
    const started = this.startRun(task, triggeredAt, undefined, false, progress, undefined, 'schedule')
    if (!started.committed) this.commit()
    return started.runs
  }

  /**
   * Open the one run a due schedule triggers: an empty array means nothing ran
   * (already running, a card whose elevated permission is still unconfirmed, a
   * one-shot whose instant was missed, or an exhausted budget), and the rule's
   * own state says which.
   *
   * The run budget is enforced HERE, inside the single ledger writer: a rule
   * whose counter already reached its cap is stopped instead of opened, so no
   * restart, repeated timer fire or re-arm can overrun it.
   * @param taskId - the task whose rule came due.
   * @param triggeredAt - the instant the occurrence came due.
   * @returns the executions this occurrence opened.
   */
  openScheduled(taskId: string, triggeredAt: number): OpenedRun[] {
    const task = this.document.tasks.find(item => item.id === taskId)
    if (task === undefined || task.archivedAt !== undefined) return []
    const schedule = task.schedule
    if (schedule === undefined || !schedule.enabled) return []

    // A rule that has spent its budget never opens another run. The stop is
    // recorded here rather than trusted to the firing timer, so a rule that
    // was hand-edited into an exhausted state still terminates visibly.
    if (scheduleExhausted(schedule)) {
      this.progressSchedule(taskId, {
        consumed: 0,
        endedReason: schedule.mode === 'once' ? 'fired' : 'limit',
      }, triggeredAt)
      return []
    }

    const refusal = this.bindingRefusal(task)
    if (refusal !== undefined) {
      // An unconfirmed above-default permission must never run unattended: the
      // whole tree is refused and the occurrence is skipped without consuming
      // the run budget, exactly like the already-running refusal.
      this.document.scheduler.error = `scheduled run refused for task ${taskId}: ${bindingRefusalMessage(refusal, this.sessionDefaultPermission, 'schedule')}`
      this.skipOccurrence(taskId, 'permission', triggeredAt)
      return []
    }
    // The `running` column marks a card whose work is in flight, so the
    // scheduler serves nobody while such a card waits. A card whose own last
    // run FAILED keeps the column while the error is fixed, yet nothing is in
    // flight any more: it is not busy, and the occurrence is served as usual.
    if (hasOpenExecution(task) || (task.status === 'running' && !lastRunFailed(task))) {
      this.skipOccurrence(taskId, 'busy', triggeredAt)
      return []
    }

    const spendRefusal = this.spendRefusal(triggeredAt)
    if (spendRefusal !== undefined) {
      // A scheduled occurrence has no client to throw at, so the refusal lands
      // on the board's own scheduler error and the occurrence is skipped without
      // consuming the rule's run budget: raising the cap, or the day rolling
      // over, admits the next trigger instead of leaving a spent rule behind.
      this.document.scheduler.error = `scheduled run refused for task ${taskId}: ${spendRefusal}`
      this.skipOccurrence(taskId, 'limit', triggeredAt)
      return []
    }

    if (schedule.mode === 'once') {
      // The single planned instant is due: open its one run and stop the rule
      // in the same commit, so the budget can never produce a second one.
      return this.scheduledRun(task, triggeredAt, {
        consumed: 1,
        lastTriggeredAt: triggeredAt,
        endedReason: 'fired',
      })
    }

    const next = nextRunAtMs(schedule.cron ?? '', schedule.nextRunAt ?? triggeredAt, scheduleZone(schedule))
    if (next === undefined) {
      this.progressSchedule(taskId, { consumed: 0, endedReason: 'no-target' }, triggeredAt)
      return []
    }
    const consumed = schedule.runCount + 1
    const budget = scheduleRunBudget(schedule)
    const spent = budget !== undefined && consumed >= budget
    return this.scheduledRun(task, triggeredAt, {
      consumed: 1,
      nextRunAt: spent ? undefined : next,
      lastTriggeredAt: triggeredAt,
      ...(spent ? { endedReason: 'limit' as const } : {}),
    })
  }

  /**
   * Why a due occurrence may not open a run because the day already spent the
   * cap, or undefined when it may. A cap of 0 — the default — answers before the
   * measurement is read, so a board with no gate reads no ledger file.
   * @param now - clock instant (ms epoch).
   * @returns the refusal message, when the cap is reached.
   */
  private spendRefusal(now: number): string | undefined {
    const cap = this.spendBudget()
    if (!(cap > 0)) return undefined
    const used = this.spendUsed(now)
    if (used === undefined || !spendCapReached(used, cap)) return undefined
    return spendCapMessage(used, cap)
  }

  /**
   * Record a due occurrence that opened no execution: roll a recurring rule to
   * its next occurrence (budget untouched), or stop it when there is none. A
   * one-shot has no second occurrence, so it always stops here with the reason.
   */
  private skipOccurrence(taskId: string, reason: ScheduleStopReason, now: number): void {
    const task = this.document.tasks.find(item => item.id === taskId)
    const schedule = task?.schedule
    if (schedule === undefined) return
    if (schedule.mode === 'once') {
      this.progressSchedule(taskId, { consumed: 0, endedReason: reason }, now)
      return
    }
    const next = nextRunAtMs(schedule.cron ?? '', schedule.nextRunAt ?? now, scheduleZone(schedule))
    if (next === undefined) this.progressSchedule(taskId, { consumed: 0, endedReason: 'no-target' }, now)
    else this.progressSchedule(taskId, { consumed: 0, nextRunAt: next, skippedReason: reason }, now)
  }

  /** Apply a schedule-occurrence transition and persist it atomically. */
  private progressSchedule(taskId: string, progress: ScheduleProgress, now: number): void {
    this.document.tasks = [...applyScheduleProgress(this.document.tasks, taskId, progress, now)]
    this.commit()
  }

  /**
   * Refund the one scheduled run an occurrence consumed before its launch
   * failed without creating a session (see
   * {@link applyScheduleRefund}). Called by the service on the failed-launch
   * path only; a manual run and a launch that did reach a session are never
   * refunded. A no-op for a task with no rule, so a failed run does not touch
   * anything.
   * @param taskId - the task whose occurrence is being refunded.
   * @param now - clock instant (ms epoch).
   */
  refundScheduledOccurrence(taskId: string, now: number): void {
    const before = this.document.tasks.find(item => item.id === taskId)?.schedule
    if (before === undefined) return
    const next = applyScheduleRefund(this.document.tasks, taskId, now, timeZone())
    const after = next.find(item => item.id === taskId)?.schedule
    if (JSON.stringify(before) === JSON.stringify(after)) return
    this.document.tasks = [...next]
    this.commit()
  }

  /**
   * Boot / resume recovery: skip every occurrence that came due while the board
   * was not running through it. A recurring rule rolls to its next future
   * target; a one-shot whose instant has passed is stopped as missed, because
   * there is no later occurrence left to run. Rendering the missed occurrence
   * is deliberately not attempted: the ACL of a card that fired hours ago is
   * stale, and the board's own recovery contract is "missed triggers are
   * skipped, never replayed".
   */
  skipMissed(now: number): void {
    let changed = false
    this.document.tasks = this.document.tasks.map(task => {
      const schedule = task.schedule
      if (schedule === undefined || !schedule.enabled || schedule.nextRunAt === undefined || schedule.nextRunAt > now) return task
      changed = true
      if (schedule.mode === 'once') {
        return withSchedule(task, { enabled: false, nextRunAt: undefined, endedAt: now, endedReason: 'missed' }, now)
      }
      const next = nextRunAtMs(schedule.cron ?? '', now, scheduleZone(schedule))
      if (next === undefined) {
        return withSchedule(task, { enabled: false, nextRunAt: undefined, endedAt: now, endedReason: 'no-target' }, now)
      }
      return withSchedule(task, { nextRunAt: next, skippedAt: now, skippedReason: 'missed' }, now)
    })
    if (changed) this.commit()
  }

  setScheduler(patch: Partial<TasksFlowSchedulerSnapshot>): void {
    this.document.scheduler = { ...this.document.scheduler, ...patch }
    // The 30 s heartbeat only moves lastTickAt; rewriting the whole ledger
    // for it made idle idle cost O(ledger bytes) every tick. Persist it to a
    // tiny sidecar instead; any other patch still goes through the full
    // atomic commit.
    if (patch.lastTickAt !== undefined && Object.keys(patch).every(key => key === 'lastTickAt')) {
      try {
        this.writeSchedulerSidecar()
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOSPC') {
          // Disk is full; sidecar persistence fails, but in-memory heartbeat
          // remains updated. Swallow to prevent unhandled log cascade crashes.
          return
        }
        throw error
      }
      return
    }
    this.commit(false)
  }

  /**
   * Settle one execution. A NEW run is a single-member group, so it settles on
   * its own turn. A run group the Host opened before it stopped spreading one
   * run across a subtree is folded here instead: a stored participant records
   * its OWN outcome and only finalizes once every child execution in its group
   * has settled, so a parent card leaves 'running' with the whole group's
   * verdict rather than its own turn alone.
   *
   * `summary` is what the run left behind (see `ExecutionSummary`), passed in
   * by whichever reader observed the session. It is informational: a caller
   * without one settles exactly as before, and a settlement never waits on it.
   */
  settle(taskId: string, executionId: string, outcome: ExecutionOutcome, error?: string, summary?: ExecutionSummary): void {
    const now = this.now()
    // The ledger is the arbiter of the closing summary's length: the reader
    // that observed the session hands its text over, and the board's configured
    // limit decides how much of it is kept (a limit of 0 keeps none, a
    // negative limit keeps all of it).
    const bounded = summary === undefined ? undefined : normalizeExecutionSummary(summary, this.textLimits().executionSummaryMaxLength)
    const task = this.document.tasks.find(item => item.id === taskId)
    const execution = task?.executions.find(entry => entry.id === executionId)
    if (task === undefined || execution === undefined || execution.endedAt !== undefined) return
    // The Host writes the snapshot of the run's prompt into the record the
    // model wrote, so the card shows what this run was asked to do.
    if (this.attachRunFacts(taskId, executionId, now)) this.commit()
    const groupId = execution.runGroupId
    if (groupId === undefined) {
      this.document.tasks = this.document.tasks.map(item => item.id === taskId
        ? settleExecution(item, executionId, outcome, now, error, bounded)
        : item)
      this.commit()
      return
    }
    let changed = false
    if (execution.ownResult === undefined) {
      // A stored run-group parent records its own turn's closing text with its
      // own outcome; the fold that finalizes the card carries no session of its
      // own and leaves what is already here in place.
      this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
        ...item,
        updatedAt: now,
        executions: item.executions.map(entry => entry.id === executionId
          ? { ...entry, ownResult: outcome, ownError: error, ...(bounded === undefined ? {} : { summary: bounded }) }
          : entry),
      })
      changed = true
    }
    // A team run is governed by its Lead: the Lead's own outcome closes whatever
    // the Team still holds open, so the tree can never wait on a teammate that
    // will never report one.
    if (task.teamRun === true
      && this.closeTeamMembers(taskId, groupId, execution.ownResult ?? outcome, execution.ownError ?? error, now)) changed = true
    if (this.settleCascade(taskId, groupId, now)) changed = true
    // The run's own card may now be terminal: hand its verdict down to the
    // subtasks it was expected to dispatch.
    if (this.inheritVerdictForDescendants(taskId, executionId, groupId, now)) changed = true
    if (changed) this.commit()
  }

  /**
   * Record the run's verdict on the outstanding descendants its root was asked
   * to dispatch.
   *
   * A card with unfinished subtasks runs as an autonomous dispatcher: its
   * session reads the subtasks, dispatches them with subagents, and is asked to
   * write their conclusions back with
   * `tasks_flow_manage({action:'record-external-outcome'})` before it finishes.
   * A run that never wrote one back would leave those cards parked with no
   * record of what the parent decided about them, so once the RUN CARD's
   * execution reached a decisive terminal record, every outstanding descendant
   * this run opened no execution for inherits that verdict as an external
   * record.
   *
   * Idempotent by construction: a card that already carries an execution in
   * this run group (the fold owns it), an open execution (it is running on its
   * own), or a terminal record stamped after this run started (the dispatching
   * agent's own backfill, or an earlier pass of this one) is left alone. Only a
   * decisive verdict is inherited: a cancelled run judged nothing about the
   * subtasks, and a subtask already in the done column has nothing left to
   * inherit.
   * @param taskId - the card whose execution just settled.
   * @param executionId - that execution.
   * @param groupId - its run group.
   * @param now - clock instant (ms epoch).
   * @returns whether the document changed.
   */
  private inheritVerdictForDescendants(taskId: string, executionId: string, groupId: string, now: number): boolean {
    const root = this.document.tasks.find(item => item.id === taskId)
    if (root === undefined) return false
    const execution = root.executions.find(entry => entry.id === executionId)
    if (execution?.endedAt === undefined || execution.result === undefined) return false
    if (execution.result !== 'succeeded' && execution.result !== 'failed') return false
    const verdict: ExecutionOutcome = execution.result
    // Only the card this run opened settles a tree it did not run itself: a
    // member of a historical multi-member group must not hand its own verdict
    // down to its siblings.
    if (ancestorChain(this.document.tasks, root).some(ancestor =>
      ancestor.executions.some(entry => entry.runGroupId === groupId))) return false
    const descendants = new Set(lineageOutstandingDescendants(this.document.tasks, root.id, this.maxSubtaskDepth).map(task => task.id))
    if (descendants.size === 0) return false
    const note = `This run was settled by the parent card "${root.title}": this card ran no session of its own, and its conclusion is inherited from the parent card's run`
    let changed = false
    this.document.tasks = this.document.tasks.map(task => {
      if (!descendants.has(task.id)) return task
      if (task.executions.some(entry => entry.runGroupId === groupId)) return task
      if (task.executions.some(entry => entry.endedAt === undefined)) return task
      if (task.executions.some(entry => entry.endedAt !== undefined && entry.startedAt >= execution.startedAt)) return task
      changed = true
      const inherited: ExecutionRecord = {
        id: crypto.randomUUID(),
        sessionId: undefined,
        startedAt: now,
        endedAt: now,
        result: verdict,
        error: note,
        initiatedBy: PARENT_RUN_INITIATOR_PREFIX + root.id,
        external: true,
        runGroupId: groupId,
      }
      return {
        ...task,
        status: settledStatus(task, verdict),
        updatedAt: now,
        executions: retainRecentExecutions([...task.executions, inherited]),
      }
    })
    return changed
  }

  /**
   * Write the facts of the run into the record that run wrote.
   *
   * The Host composes the prompt of every run and keeps it on the execution;
   * the run result the model wrote carries a bounded copy of it, so a reader
   * of the card sees what the run was asked to do without the model having
   * spent a token on an echo.
   *
   * The record also LEARNS WHICH RUN IT CAME FROM here. A record normally
   * arrives with no execution id at all — the model rarely knows one, and the
   * board does — and a record that names no run cannot be traced back to the
   * conversation that wrote it. That trace is what makes a question raised by
   * a run answerable in the conversation that raised it, so the binding is
   * written by the board whenever it knows the run, and never rewritten once
   * the record carries one.
   *
   * The record of the run is the one that names the execution, or — the usual
   * case, because the model does not always know the execution id — the
   * newest one written no earlier than the run started. A record that already
   * carries a prompt keeps it, and so does a record that already names a run.
   *
   * @param taskId - the card the run belongs to.
   * @param executionId - the run the record belongs to.
   * @param now - the clock instant (ms epoch).
   * @returns whether the document changed.
   */
  private attachRunFacts(taskId: string, executionId: string, now: number): boolean {
    const task = this.document.tasks.find(item => item.id === taskId)
    const execution = task?.executions.find(entry => entry.id === executionId)
    if (task === undefined || execution === undefined) return false
    const prompt = execution.assembledPrompt === '' ? undefined : execution.assembledPrompt
    const history = task.runResults ?? []
    const named = history.filter(entry => entry.executionId === executionId)
    // An answer to an open question is a run of its own kind: it writes no
    // result of the card and it must not take over one that was already on the
    // card when it opened. Its own records are the ones written AFTER it
    // started, so a record that was there at its first instant belongs to the
    // work before it.
    const mine = isStandaloneAnswer(execution)
      ? (entry: { createdAt: number }): boolean => entry.createdAt > execution.startedAt
      : (entry: { createdAt: number }): boolean => entry.createdAt >= execution.startedAt
    const candidates = named.length > 0
      ? named
      : history.filter(entry => entry.executionId === undefined && mine(entry))
    const record = candidates[candidates.length - 1]
    if (record === undefined) return false
    let changed = false
    // The binding is a fact of the run and is written before the snapshot, so a
    // snapshot the model brought itself cannot stop the board from recording
    // which run wrote the record.
    const binding = record.executionId === undefined
      ? {
        executionId,
        ...(execution.sessionId === undefined ? {} : { sessionId: execution.sessionId }),
      }
      : {}
    if (Object.keys(binding).length > 0) {
      this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
        ...item,
        updatedAt: now,
        runResults: (item.runResults ?? []).map(entry => entry.id === record.id ? { ...entry, ...binding } : entry),
      })
      changed = true
    }
    // A snapshot the model brought itself is never overwritten.
    if (prompt !== undefined && (record.prompt === undefined || record.prompt === '')) {
      const outcome = applyReportResult(this.document.tasks, {
        kind: 'report-result',
        taskId,
        operation: 'attach-prompt',
        resultId: record.id,
        prompt,
      }, now, this.textLimits())
      if (outcome.applied) {
        this.document.tasks = [...outcome.tasks]
        changed = true
      }
    }
    return changed
  }

  /**
   * Answer whether a conversation belongs to the board's own work.
   *
   * Every session id on an execution is a conversation the board opened for a
   * card, so the ledger knows the board's sessions even after the Host
   * restarted: the board's own memory of them is gone, the ledger's is not.
   * A conversation the operator opened on their own is never on an execution,
   * so it is never the board's.
   *
   * @param sessionId - the id of the session in question.
   * @returns whether one of the board's runs used this session.
   */
  ownsSession(sessionId: string): boolean {
    if (sessionId === '') return false
    return this.document.tasks.some(task => task.executions.some(entry => entry.sessionId === sessionId))
  }

  attachSession(taskId: string, executionId: string, sessionId: string): void {
    const now = this.now()
    const task = this.document.tasks.find(item => item.id === taskId)
    // A run the Lead's verdict already closed keeps its record: attaching a
    // session to a settled execution would rewrite history the Host no longer
    // observes (a teammate spawn that resolved after its Team was closed).
    if (task?.executions.find(entry => entry.id === executionId)?.endedAt !== undefined) return
    this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
      ...item,
      updatedAt: now,
      executions: item.executions.map(entry => entry.id === executionId ? { ...entry, sessionId } : entry),
    })
    this.commit()
  }

  /**
   * Keep the assembled prompt of a run on its execution record.
   *
   * The Host composes the prompt of every run, and the model spends no tokens
   * on an echo of it: the snapshot of what the run was asked to do is the
   * Host's own. This is where that snapshot is kept, so the run result the
   * model writes can carry a bounded copy of it when the run closes.
   *
   * @param taskId - the card the run belongs to.
   * @param executionId - the run the prompt belongs to.
   * @param prompt - the assembled prompt of that run.
   */
  attachPrompt(taskId: string, executionId: string, prompt: string): void {
    const now = this.now()
    const task = this.document.tasks.find(item => item.id === taskId)
    if (task?.executions.find(entry => entry.id === executionId) === undefined) return
    this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
      ...item,
      updatedAt: now,
      executions: item.executions.map(entry => entry.id === executionId ? { ...entry, assembledPrompt: prompt } : entry),
    })
    this.commit()
  }

  /**
   * Record a continued conversation as a new step of the card.
   *
   * The operator wrote a comment on the card and went on with the session the
   * work happened in. That conversation is a step of the card like any other:
   * the card goes back to the running column, the badge counts the step, and
   * the run settles on the turn that follows.
   *
   * The card is left alone when it cannot take the step: an archived card is
   * read-only, and a card that already runs may not open a second step.
   *
   * @param taskId - the card that continues.
   * @param sessionId - the session the conversation goes on in.
   * @param startedAt - the instant the step began: the moment the operator
   *   asked for more work, which is before the board noticed the answer.
   * @returns the id of the opened execution, or undefined when the card may
   * not take the step.
   */
  continueSession(taskId: string, sessionId: string, startedAt?: number): string | undefined {
    const task = this.document.tasks.find(item => item.id === taskId)
    if (task === undefined || task.archivedAt !== undefined) return undefined
    if (hasOpenExecution(task)) return undefined
    const executionId = crypto.randomUUID()
    const opened = startExecution(task, this.now(), executionId, undefined, undefined, undefined, sessionId, startedAt)
    this.document.tasks = this.document.tasks.map(item => item.id === taskId ? opened.task : item)
    this.commit()
    return executionId
  }

  /**
   * Write the isolated checkout a card's run works in onto the card.
   *
   * The record is the board's own bookkeeping: it names the branch, the
   * checkout and the base branch, and it carries the outcome of the merge
   * that closed the run. Only this field is written, so a settlement that
   * happens at the same moment cannot be overwritten by it.
   * @param taskId - the card that ran in the isolated checkout.
   * @param isolation - the record to store.
   */
  setIsolation(taskId: string, isolation: CardIsolation): void {
    const now = this.now()
    if (!this.document.tasks.some(item => item.id === taskId)) return
    this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
      ...item,
      updatedAt: now,
      isolation,
    })
    this.commit()
  }

  /**
   * Write a review verdict onto the card, and onto its review history.
   *
   * A card that ran without isolation carries the verdict on the card; a card
   * with one carries it on the isolation record, because the review judges its
   * branch. A verdict that CONCLUDES a round is additionally appended to the
   * card's own history — the record of when each review of this card happened
   * and what it said — in the same commit, so the card can never end up with
   * a verdict applied and its history forgotten. Only these fields are
   * written, so a settlement happening at the same moment cannot be
   * overwritten by the write.
   * @param taskId - the card under review.
   * @param verdict - the verdict to store.
   */
  setReviewVerdict(taskId: string, verdict: ReviewVerdict): void {
    const now = this.now()
    if (!this.document.tasks.some(item => item.id === taskId)) return
    this.document.tasks = this.document.tasks.map(item => {
      if (item.id !== taskId) return item
      const placed = item.isolation === undefined
        ? { ...item, phaseReview: verdict }
        : { ...item, isolation: { ...item.isolation, review: verdict } }
      if (!reviewIsConcluded(verdict.status)) return { ...placed, updatedAt: now }
      return { ...placed, reviewHistory: appendReviewHistory(item.reviewHistory, verdict), updatedAt: now }
    })
    this.commit()
  }

  /**
   * Write what the board's own test run found onto the card.
   *
   * The record belongs to the card: it says what the test found, and the next
   * person to read the card reads it there. Only this field is written, so a
   * settlement happening at the same moment cannot be overwritten by it.
   *
   * Every result is ALSO archived on the card: the current verdict is cleared
   * when the next run opens, and a repeated test replaces it, but the history
   * of what the board's script found never leaves the card.
   *
   * @param taskId - the card under test.
   * @param result - what the test run found.
   */
  setTestResult(taskId: string, result: CardTestResult): void {
    const now = this.now()
    if (!this.document.tasks.some(item => item.id === taskId)) return
    this.document.tasks = this.document.tasks.map(item => item.id !== taskId ? item : {
      ...item,
      updatedAt: now,
      testResult: result,
      testHistory: appendTestHistory(item.testHistory, result),
      // The number of the attempt lives on the card: a run wipes the test
      // result, and the counter of attempts must survive that.
      testAttempt: result.attempt,
    })
    this.commit()
  }

  allTasks(): readonly TaskRecord[] {
    return this.document.tasks
  }
  getTask(id: string): TaskRecord | undefined {
    return this.document.tasks.find(item => item.id === id)
  }

  /**
   * Write a whole card onto the ledger.
   *
   * This is the ONE place a whole-card snapshot reaches the ledger, and it
   * MERGES the snapshot into the card the board holds instead of replacing it:
   * the snapshot's own fields are the write's intent, while the card's history
   * (the run results and the isolation record) is kept. A snapshot that was
   * taken before a run wrote its result therefore cannot throw that result
   * away.
   *
   * @param task - the card to write.
   */
  saveTaskRecord(task: TaskRecord): void {
    const current = this.document.tasks.find(item => item.id === task.id)
    const merged = mergeTaskRecords(current, task)
    const exists = current !== undefined
    if (exists) {
      this.document.tasks = this.document.tasks.map(item => item.id === task.id ? merged : item)
    } else {
      this.document.tasks = [...this.document.tasks, merged]
    }
    this.commit()
  }

  private apply(action: TasksFlowAction, initiator?: string, trigger?: TasksFlowLaunchTrigger): { state: LedgerState; runs?: OpenedRun[] } {
    const now = this.now()
    let runs: OpenedRun[] | undefined
    /** Whether the run path already committed this action's write. */
    let startCommitted = false
    switch (action.kind) {
      case 'import': {
        const sources = new Set(this.document.scheduler.importedSources ?? [])
        if (sources.has(action.sourceId)) return { state: this.state() }
        const invalidScheduleIds = action.tasks
          .filter(task => task.schedule !== undefined
            && task.schedule.mode !== 'once'
            && !isValidCron(task.schedule.cron ?? ''))
          .map(task => task.id)
        const incoming = parseHostTasks(action.tasks, this.textLimits())
        const merged = new Map(this.document.tasks.map(task => [task.id, task]))
        for (const task of incoming) merged.set(task.id, merged.has(task.id) ? mergeTask(merged.get(task.id)!, task) : task)
        // An imported child can name a parent this ledger has never seen (a
        // partial export): the dangling link is dropped, the task survives.
        // The imported cards carry their own inheritance mode, so the imported
        // tree is re-derived the same way a live one is: a child reads the
        // labels of the parent it was imported under.
        const mergedTasks = [...withoutFeatureRunPrompts(
          applyTagInheritance(repairParentLinks([...merged.values()]), now),
        )]
        // An imported card that names no project joins the project of its lineage
        // or the deployment's current one - the same backfill a load applies, so
        // an import cannot put a projectless card back on the board.
        const projected = assignMissingProjects(mergedTasks, this.currentProject())
        if (projected.moved.length > 0) {
          const listed = projected.moved.slice(0, 15).join(', ')
          this.warn(`[tasks-flow] assigned a project to ${String(projected.moved.length)} imported card(s) that named none: ${listed}${projected.moved.length > 15 ? `, ... ${String(projected.moved.length - 15)} more` : ''}`)
        }
        // An imported card may claim a number another card of the same project
        // already shows. The card the ledger numbered keeps its number; the
        // imported one is numbered again inside its project.
        const conflicts = cardNumberConflicts(projected.tasks)
        if (conflicts.length > 0) {
          const described = conflicts
            .map(conflict => `${conflict.scope === '' ? 'the cards without a project' : `project ${conflict.scope}`} number ${conflict.number}`)
            .join(', ')
          this.warn(`[tasks-flow] repaired ${String(conflicts.length)} duplicated card number(s) while importing a document: ${described}`)
        }
        this.document.tasks = assignMissingNumbers(projected.tasks)
        this.document.scheduler.importedSources = [...sources, action.sourceId]
        this.document.scheduler.error = invalidScheduleIds.length === 0
          ? undefined
          : `invalid cron disabled for task(s): ${invalidScheduleIds.join(', ')}`
        this.repairSchedules(true, false)
        this.reconcileInterruptedStarts(false)
        // An imported document may carry a decided-but-open run; fold it in the
        // same action (apply() commits once at the end).
        this.finalizeReadyRuns(false)
        break
      }
      case 'create': {
        if (this.document.tasks.some(task => task.id === action.id)) throw new Error('task id already exists')
        const requested = action.input.schedule
        if (requested?.enabled === true && !this.validScheduleRequest(requested, now)) {
          throw new Error('invalid schedule')
        }
        const input = action.input.freeze === undefined || initiator === undefined || initiator === ''
          ? action.input
          : { ...action.input, freeze: { ...action.input.freeze, frozenBy: initiator } }
        const result = applyCreateTask(this.document.tasks, input, now, action.id, this.maxSubtaskDepth, timeZone(), this.cardDefaults())
        if (result.task === undefined) throw new Error(result.error ?? 'invalid task')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'update': {
        const task = this.document.tasks.find(task => task.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (task.archivedAt !== undefined) throw new Error('archived task is read-only')
        // Attachments keep the historical boundary: they are not captured on
        // the execution record, so they freeze at the first run and stay
        // frozen for every executed or archived card afterwards.
        if ('attachments' in action.patch && !canEditTaskAttachments(task)) {
          throw new Error('task has already been executed')
        }
        // The content fields (title/description/prompt) may change between
        // runs — each execution record carries the snapshot it was opened
        // with — but never under an open execution. Execution targets stay
        // editable throughout (they only affect future runs).
        if (hasContentPatch(action.patch, task) && !canEditTaskContent(task)) {
          throw new Error('task has already been executed')
        }
        if ('title' in action.patch && action.patch.title?.trim() === '') throw new Error('title is required')
        // A replaced snapshot is re-stamped with the updating session (the
        // initiator), so a swapped freeze cannot keep the old author stamp.
        const patch = action.patch.freeze === null || action.patch.freeze === undefined || initiator === undefined || initiator === ''
          ? action.patch
          : { ...action.patch, freeze: { ...action.patch.freeze, frozenBy: initiator } }
        this.document.tasks = [...applyUpdateTask(this.document.tasks, action.taskId, patch, now)]
        break
      }
      case 'report-result': {
        // What a run produced is the card's own history, not its content: the
        // write is legal while the execution is still open, and the rules
        // (the bounds of a record, the facts of a run, the archived card)
        // live in one use-case module, so no surface decides them twice.
        const result = applyReportResult(this.document.tasks, action, now, this.textLimits())
        if (!result.applied) throw new Error(result.error ?? 'run result refused')
        this.document.tasks = [...result.tasks]
        // A report that arrives while the run is still open gets the Host's
        // snapshot of that run's prompt right away; a report that arrives after
        // the run closed is settled by the settlement path.
        if (action.operation === 'record') {
          const task = this.document.tasks.find(item => item.id === action.taskId)
          const execution = task?.executions.find(entry => entry.endedAt === undefined)
          if (execution !== undefined && this.attachRunFacts(action.taskId, execution.id, now)) this.commit()
        }
        // A report that arrived after the run was closed cures the failure it
        // caused: the run that was recorded as failed for want of its report
        // earned the success, and the card follows the rules of a successful
        // run from there.
        this.document.tasks = this.repairSatisfiedReports()
        break
      }
      case 'escalate-question': {
        // The escalation IS the card creation: one write creates the card and
        // marks the question it came from, so the board never shows a question
        // that points at a card which does not exist. The rules of the
        // escalation (the title, the description, the place of the new card,
        // the archived card) live in the use-case module.
        const result = applyEscalateQuestion(this.document.tasks, action, now, {
          id: crypto.randomUUID(),
          maxSubtaskDepth: this.maxSubtaskDepth,
          hostTimeZone: timeZone(),
          cardDefaults: this.cardDefaults(),
          // The escalation rewrites the question it takes away, so it bounds
          // that history with the limits of THIS board, never with its own.
          limits: this.textLimits(),
        })
        if (!result.applied) throw new Error(result.error ?? 'escalation refused')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'delete': {
        const task = this.document.tasks.find(task => task.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (hasOpenExecution(task)) throw new Error('running task cannot be deleted')
        // Subtasks keep their link: deleting the parent would leave dangling
        // children, so the user detaches or deletes them explicitly first.
        if (this.document.tasks.some(item => item.parentId === action.taskId)) {
          throw new Error('task has subtasks; detach or delete them first')
        }
        this.document.tasks = [...applyDeleteTask(this.document.tasks, undefined, action.taskId).tasks]
        break
      }
      case 'set-parent': {
        const result = applySetParent(this.document.tasks, action.taskId, action.parentId, now, this.maxSubtaskDepth)
        if (!result.applied) throw new Error(result.error ?? 'parent link refused')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'set-related': {
        // The informational link between two cards. It changes nothing but
        // the card's own list of related cards: no linked card is started,
        // moved, re-parented or given a subtask by this write.
        const result = applySetRelated(this.document.tasks, action.taskId, action.relatedTaskId, action.linked, now)
        if (!result.applied) throw new Error(result.error ?? 'related link refused')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'move': {
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (task.archivedAt !== undefined) throw new Error('archived task is read-only')
        // The lock belongs to an open execution, not to the column: a card
        // parked in 'running' by hand has no session and stays movable, while
        // a card the runner is executing cannot be moved out from under it.
        if (hasOpenExecution(task)) throw new Error('running task cannot be moved')
        if (!canMoveManually(task.status, action.status)) throw new Error('invalid manual status')
        this.document.tasks = this.document.tasks.map(item => item.id === action.taskId ? withStatus(item, action.status, now) : item)
        break
      }
      case 'reorder': {
        // The card's place inside its own column: the ledger's order IS the
        // board's order, so the card moves in the ledger array and nothing
        // else about it changes. The card and its anchor must share a column —
        // a card cannot be reordered into another column (that is `move`).
        const result = applyReorderTask(this.document.tasks, action.taskId, action.anchorTaskId, action.position ?? 'before')
        if (!result.applied) throw new Error(result.error ?? 'invalid card order')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'approve-phase': {
        // The person confirms the phase the card is in; where it goes next is
        // the card's own business. The merge that follows an approved review
        // is the Host's work and happens BEFORE this write (see the Host
        // service), so the card never claims an approval the repository has
        // not carried out.
        const result = applyApprovePhase(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'phase not confirmed')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'return-to-work': {
        // The card goes back to work with the comment the operator wrote. The
        // comment is kept on the card, so the next run reads it.
        const task = this.document.tasks.find(item => item.id === action.taskId)
        const result = applyReturnToWork(this.document.tasks, action.taskId, action.comment, now, crypto.randomUUID(), initiator)
        if (!result.applied) throw new Error(result.error ?? 'card not returned')
        this.document.tasks = [...result.tasks]
        // The comment is the work order of the run that opens: the model reads
        // the operator's own words and answers them in the conversation the
        // card worked in before (the Host service picks that session). A card
        // that never ran has no such conversation and no work to continue, so
        // the comment stays on the card and the card waits in the queue for a
        // run of its own.
        if (task !== undefined && task.executions.length > 0) {
          const rework = this.reworkInput(task, result.instructions ?? '', 'return')
          const started = this.startRun(
            task,
            now,
            initiator,
            false,
            undefined,
            rework,
            'manual',
          )
          runs = started.runs
          startCommitted = started.committed
        }
        break
      }
      case 'question-continuation': {
        // Answering an open question is work of its own: the rules of what such
        // an answer is (which question, in whose words, for what, under which
        // gates) live in the use-case module, and the run that carries it is
        // opened below like every other run of the card.
        const prepared = prepareQuestionContinuation(this.document.tasks, action, now)
        if (!prepared.applied || prepared.continuation === undefined) {
          throw new Error(prepared.error ?? 'question continuation refused')
        }
        if (prepared.gatesRefusal !== undefined) throw new Error(prepared.gatesRefusal)
        // The operator's own words about an INSTRUCTION land on the question
        // itself: the history of the question is where a later person reads
        // what was asked and when, and the words are the work order of the run.
        if (prepared.continuation.intent === 'instruction' && prepared.continuation.words !== '') {
          const commented = applyReportResult(this.document.tasks, {
            kind: 'report-result',
            taskId: action.taskId,
            operation: 'comment-question',
            questionId: action.questionId,
            text: prepared.continuation.words,
          }, now, this.textLimits())
          if (commented.applied) this.document.tasks = [...commented.tasks]
        }
        const card = this.document.tasks.find(item => item.id === action.taskId)
        if (card === undefined) throw new Error('task not found')
        if (action.absorbed === true) {
          // The card's own run stopped to ask its question: it waits for exactly
          // this answer, so the answer is written onto that run instead of a
          // second execution being opened. The Host service delivers the words
          // into the conversation of that run after this write lands.
          const open = openExecutionOf(card)
          if (open === undefined) throw new Error(REFUSED_RUNNING)
          this.document.tasks = this.document.tasks.map(item => item.id === card.id
            ? absorbQuestionContinuation(item, open.id, prepared.continuation!, now)
            : item)
          break
        }
        const started = this.startRun(
          card,
          now,
          initiator,
          false,
          undefined,
          undefined,
          'manual',
          undefined,
          prepared.continuation,
        )
        runs = started.runs
        startCommitted = started.committed
        break
      }
      case 'test-rework': {
        // The person sends a card with a red test back to work. The run that
        // opens carries the red checks and the tail of the script's output, and
        // the counter of spent automatic fixes starts again at zero.
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task?.archivedAt !== undefined) throw new Error('archived task is read-only')
        if (task === undefined || hasOpenExecution(task)) throw new Error('task is already running or missing')
        const result = applyTestRework(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'card not returned')
        this.document.tasks = [...result.tasks]
        // The run is opened AFTER the write that sent the card back to work:
        // the card is at work before the run starts, so the run opens on a card
        // that already carries the reset counter.
        const instructions = result.instructions ?? ''
        const rework = this.reworkInput(task, instructions, 'operator')
        const started = this.startRun(
          task,
          now,
          initiator,
          false,
          undefined,
          rework,
          'manual',
        )
        runs = started.runs
        startCommitted = started.committed
        break
      }
      case 'test-accept': {
        // The person takes the board's test as it is. The merge of an isolated
        // card is the Host's work and happens BEFORE this write (see the Host
        // service), so the card never claims an acceptance the repository has
        // not carried out.
        const result = applyTestAccept(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'test not accepted')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'stop-review': {
        // The person interrupts a live review: the round is concluded without a
        // verdict, and the card keeps waiting in the review column. Cancelling
        // the reviewer session is the Host's work and happens AFTER this write
        // (see the Host service), so the card already says "stopped" when the
        // cancelled session ends and the board's poll cannot re-conclude the
        // round as a crash.
        const result = applyStopReview(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'review not stopped')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'retry-review': {
        // The person repeats a review that FAILED: the card goes back into the
        // review queue, and the round that failed stays in its history.
        const result = applyReviewRetry(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'review not repeated')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'approve-review': {
        // The person approves the work of a card whose review FAILED: the card
        // carries the approval and leaves the review column for the stages
        // that follow it. The pipeline that follows the approval is the Host's
        // work and happens AFTER this write (see the Host service).
        const result = applyReviewApproval(this.document.tasks, action.taskId, now)
        if (!result.applied) throw new Error(result.error ?? 'review not approved')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'archive': {
        if (this.subtreeHasOpenExecution(action.taskId)) throw new Error('running task cannot be archived')
        const result = applyArchiveTask(this.document.tasks, action.taskId, now, this.maxSubtaskDepth)
        if (!result.archived) throw new Error('task cannot be archived')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'record-external-outcome': {
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (task.archivedAt !== undefined) throw new Error('archived task is read-only')
        // The one guardrail that matters: while the Host still owns a run it is
        // the only authority on the card, so an outside agent may not write the
        // terminal verdict over it. This is also what keeps a stale report from
        // racing the session it claims to have replaced.
        if (hasOpenExecution(task)) throw new Error('running task cannot receive an external outcome')
        // A caller-chosen id must stay unique in the history: a duplicate would
        // make one handle name two attempts.
        if (action.executionId !== undefined && task.executions.some(entry => entry.id === action.executionId)) {
          throw new Error('execution id already recorded')
        }
        const succeeded = action.result === 'succeeded'
        // The closing summary of an outside verdict is the same kind of text as
        // the one a session leaves behind, so the board's configured limit
        // bounds it too (a limit of 0 keeps none, a negative limit keeps all).
        const closing = succeeded && action.summary !== undefined
          ? normalizeExecutionSummary({ text: action.summary }, this.textLimits().executionSummaryMaxLength)
          : undefined
        const execution: ExecutionRecord = {
          // A fresh id unless the provider handed one out at launch: the external
          // work is a new attempt in the history, never an overwrite.
          id: action.executionId ?? crypto.randomUUID(),
          sessionId: undefined,
          startedAt: action.startedAt === undefined ? now : Math.min(action.startedAt, now),
          endedAt: now,
          result: action.result,
          // The two texts never share a field: a conclusion is a summary and only
          // a failure is an error.
          error: succeeded ? undefined : action.summary,
          ...(succeeded || action.errorCode === undefined ? {} : { errorCode: action.errorCode }),
          ...(succeeded || action.retryHint === undefined ? {} : { retryHint: action.retryHint }),
          ...(closing === undefined ? {} : { summary: closing }),
          initiatedBy: action.initiatedBy,
          external: true,
        }
        // The outcome an outside run earned: a card that asked for its result
        // and got none did not finish its work, whoever ran it.
        const earned = effectiveOutcome(task, execution, action.result)
        const settled: ExecutionRecord = earned.result === action.result
          ? execution
          : {
            ...execution,
            result: earned.result,
            error: earned.error ?? execution.error,
            ...(earned.errorCode === undefined ? {} : { errorCode: earned.errorCode }),
          }
        this.document.tasks = this.document.tasks.map(item => item.id !== action.taskId
          ? item
          : {
            ...item,
            status: settledStatus(item, earned.result),
            updatedAt: now,
            executions: retainRecentExecutions([...item.executions, settled]),
          })
        break
      }
      case 'settle': {
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (task.archivedAt !== undefined) throw new Error('archived task is read-only')
        if (!task.executions.some(entry => entry.endedAt === undefined)) throw new Error('task has no open execution')
        // Force-close the executions this card governs. The verdict is
        // 'cancelled', never 'succeeded': a card whose execution produced no
        // evidence of a completed turn must not be recorded as finished work,
        // and a cancelled settlement returns the card to the todo column so the
        // operator can run it again. Nothing else clears a running card: move,
        // archive and delete all refuse one, which is what made a stuck card
        // unrecoverable from the board.
        const reason = 'execution closed manually by '
          + (initiator === undefined || initiator === '' ? 'the operator' : initiator)
          + ': no verdict was recorded'
        for (const member of subtreeTasks(this.document.tasks, action.taskId, this.maxSubtaskDepth)) {
          for (const execution of member.executions) {
            if (execution.endedAt !== undefined) continue
            this.document.tasks = this.document.tasks.map(item => item.id !== member.id
              ? item
              : settleExecution(item, execution.id, 'cancelled', now, reason))
          }
        }
        // Fold whatever became ready in the same action: an ancestor whose last
        // member this closed leaves the running column with it.
        this.finalizeReadyRuns(false)
        break
      }
      case 'restore': {
        if (this.subtreeHasOpenExecution(action.taskId)) throw new Error('running task cannot be restored')
        const result = applyRestoreTask(this.document.tasks, action.taskId, now, this.maxSubtaskDepth)
        if (!result.archived) throw new Error('task is not archived')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'confirm-permission': {
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task === undefined) throw new Error('task not found')
        if (task.permissionConfirmedAt !== undefined) break
        this.document.tasks = this.document.tasks.map(item => item.id === action.taskId
          ? { ...item, permissionConfirmedAt: now, updatedAt: now }
          : item)
        break
      }
      case 'rename-tag': {
        const result = applyRenameTag(this.document.tasks, action.from, action.to, now)
        if (result.error !== undefined) throw new Error(result.error)
        if (result.changed) this.document.tasks = [...result.tasks]
        break
      }
      case 'delete-tag': {
        const result = applyDeleteTag(this.document.tasks, action.name, now)
        if (result.error !== undefined) throw new Error(result.error)
        if (result.changed) this.document.tasks = [...result.tasks]
        break
      }
      case 'set-schedule': {
        const task = this.document.tasks.find(task => task.id === action.taskId)
        if (task?.archivedAt !== undefined) throw new Error('archived task is read-only')
        const result = applySetSchedule(this.document.tasks, action.taskId, action.patch, now, timeZone())
        if (!result.applied) throw new Error('invalid schedule')
        this.document.tasks = [...result.tasks]
        break
      }
      case 'rework':
      case 'rerun':
      case 'run': {
        const task = this.document.tasks.find(item => item.id === action.taskId)
        if (task?.archivedAt !== undefined) throw new Error('archived task is read-only')
        if (task === undefined || hasOpenExecution(task)) throw new Error('task is already running or missing')
        // A rework asks for a second attempt at work this card's own conversation
        // already holds; the ledger alone decides whether that conversation
        // exists, so the run can never be opened with instructions no session
        // ever saw.
        const rework = action.kind === 'rework' ? this.reworkInput(task, action.instructions, action.origin) : undefined
        // The confirmation gate judges the RESOLVED binding: a subtask that
        // inherits an elevated permission from its parent is exactly as
        // unconfirmed as the parent would be without its own stamp.
        const refusal = this.bindingRefusal(task)
        if (refusal !== undefined) throw new Error(bindingRefusalMessage(refusal, this.sessionDefaultPermission, 'run'))
        // A run a person started on a card tells the model which card it runs,
        // which parent card that card belongs to and which cards are linked to
        // it, so the session reads the card before it starts. A launch nobody
        // pressed on the board (the model-visible run tool, a due schedule, a
        // rework in the card's own conversation) carries no such context: its
        // prompt stays exactly what it was.
        const cardContext = action.kind !== 'rework' && isCardLaunchTrigger(trigger)
          ? collectCardLaunchContext(this.document.tasks, task.id)
          : undefined
        const started = this.startRun(
          task,
          now,
          initiator,
          action.kind !== 'run',
          undefined,
          rework,
          // A rework is the human entry point again, so only an explicit caller
          // hint (the run tool) and the rerun action name their own trigger.
          action.kind === 'run' ? trigger ?? 'manual' : action.kind === 'rerun' ? 'rerun' : 'manual',
          cardContext,
        )
        runs = started.runs
        startCommitted = started.committed
        break
      }
      default: {
        // Defence in depth. Every kind above is reachable only through
        // TasksFlowHostService.apply(), which validates the kind first; this
        // default exists so a future call path that reaches the ledger directly
        // fails loudly instead of falling through to the commit below — which is
        // exactly what an unknown kind did while the switch had no default:
        // unchanged document, new revision.
        throw new Error(`unknown task board action kind: ${String((action as { kind?: unknown }).kind)}`)
      }
    }
    // The run path commits a write of its own — the opened execution, or the
    // running column an intercepted launch parked the card in; committing again
    // here would bump the revision twice for one action.
    if (runs === undefined || !startCommitted) this.commit()
    return { state: this.state(), ...(runs === undefined ? {} : { runs }) }
  }

  /**
   * Whether a creation-time schedule request is usable. A one-shot must carry
   * a whole-millisecond instant in the future; a recurring rule must carry a
   * valid expression with a reachable occurrence and, when capped, a positive
   * whole run budget. An unusable zone is refused rather than reinterpreted as
   * the Host zone.
   */
  private validScheduleRequest(request: {
    readonly enabled: boolean
    readonly mode?: ScheduleMode
    readonly cron?: string
    readonly at?: number
    readonly timeZone?: string
    readonly maxRuns?: number
  }, now: number): boolean {
    if (request.timeZone !== undefined && !isValidTimeZone(request.timeZone)) return false
    if (request.mode === 'once') {
      return typeof request.at === 'number' && Number.isInteger(request.at) && request.at > now
    }
    const cron = (request.cron ?? '').trim()
    if (cron === '' || !isValidCron(cron)) return false
    if (request.maxRuns !== undefined && (!Number.isInteger(request.maxRuns) || request.maxRuns < 1)) return false
    return nextRunAtMs(cron, now, request.timeZone ?? timeZone()) !== undefined
  }

  /**
   * The binding that makes a run illegal, if any.
   *
   * Only the card being run gets a session, so only ITS resolved binding gates
   * the run: a subtask's own elevated permission is that subtask's gate when the
   * subtask is run, and no longer blocks its parent from running.
   * @param root - the task being run.
   * @returns the first refusal, or undefined when the run may start.
   */
  private bindingRefusal(root: TaskRecord): { kind: 'root' | 'inherited'; title: string } | undefined {
    const resolved = resolveExecutionTargets(root, this.document.tasks, this.maxSubtaskDepth)
    if (!requiresPermissionConfirmation(resolved, this.sessionDefaultPermission)) return undefined
    return { kind: root.parentId === undefined ? 'root' : 'inherited', title: root.title }
  }

  /**
   * The rework block a rework request opens its execution with, or the refusal
   * that names why there is nothing to rework.
   *
   * Read from the ledger alone: a card that never ran, and a card whose runs
   * recorded no session, have no conversation to send the reviewer's
   * instructions into. Minting one would hand those instructions to an agent
   * that never saw the work being sent back, which is the opposite of what a
   * rework asks for.
   * @param task - the card being reworked.
   * @param instructions - the reviewer's instructions, already validated.
   * @param origin - who sent the work back.
   * @returns the block recorded on the opened execution.
   */
  private reworkInput(task: TaskRecord, instructions: string, origin: ReworkOrigin = 'review'): ExecutionRework {
    if (task.executions.length === 0) throw new Error('task ' + task.id + ' has never executed; there is no run to rework')
    const settled = [...task.executions].reverse().find(entry => entry.endedAt !== undefined && entry.sessionId !== undefined)
    // A rework a REVIEWER ordered continues one conversation: the reviewer read
    // that conversation, and a run in a fresh one would answer nothing. A rework
    // the board's own CHECK of the report ordered continues that conversation
    // too: the agent still holds everything it wrote, and only its report has
    // to change. A RETURN the reviewer ordered continues that conversation for
    // the same reason: the report is what has to be rewritten. A rework the
    // board's own test or a person ordered is an ordinary new run of the card:
    // it may continue the conversation when it is still there, and start a
    // fresh one when it is not.
    if (settled?.sessionId === undefined && (origin === 'review' || origin === 'report' || origin === 'reformat' || origin === 'evidence')) {
      throw new Error('task ' + task.id + ' records no execution session to continue')
    }
    return { instructions, ...(origin === 'review' ? {} : { origin }) }
  }

  /** Whether a task or any of its subtasks still has an open execution. */
  private subtreeHasOpenExecution(id: string): boolean {
    return subtreeTasks(this.document.tasks, id, this.maxSubtaskDepth)
      .some(task => hasOpenExecution(task))
  }

  /** The descendants of a card that still hold work, as the launch prompt names them. */
  outstandingDescendants(taskId: string): TaskRecord[] {
    return lineageOutstandingDescendants(this.document.tasks, taskId, this.maxSubtaskDepth)
  }

  /** Whether a card still has a subtask outside the done column. */
  hasOutstandingDescendants(taskId: string): boolean {
    return hasOutstandingDescendants(this.document.tasks, taskId, this.maxSubtaskDepth)
  }

  /**
   * Open ONE execution for the requested card, under a fresh run group, and
   * commit the ledger once. The group stays single-member on purpose: a run
   * never opens a session for a subtask (that card's own agent dispatches
   * subagents inside this session), and the group id is what later lets the
   * settlement fold a HISTORICAL multi-member group it opened before this
   * behavior changed.
   *
   * This is also the launch gate: every entry that opens a run — the run and
   * rerun actions, a due schedule, the run tool, a rework — arrives here, which
   * makes it the only point where a provider can take a run over before an
   * execution record exists and before any session can be created. A gate that
   * answers `external` writes the running column instead of an execution and
   * nothing else: no session, no run record, no settlement. A gate that answers
   * `local` runs the card exactly as it would have, carrying the preamble the
   * provider asked for to the prompt.
   * @param root - the task the user ran.
   * @param now - clock instant (ms epoch).
   * @param initiator - the DSH session that asked for the run (audit only).
   * @param rerun - true to reset the root to 'todo' before starting it.
   * @param progress - when set, this run was a due occurrence and the root's
   *   rule is advanced (counter, next target, stop/skip record) in the same
   *   atomic commit that opened the execution.
   * @param rework - the reviewer's instructions, when this run redoes previous
   *   work; recorded on the execution it opens.
   * @param trigger - which entry asked for this run, handed to the gate.
   * @param cardContext - the launch context of a card-originated run; absent
   *   for every launch nobody pressed on a card.
   * @param continuation - the open question this run answers, when it answers
   *   one instead of working the card.
   */
  private startRun(
    root: TaskRecord,
    now: number,
    initiator?: string,
    rerun = false,
    progress?: ScheduleProgress,
    rework?: ExecutionRework,
    trigger: TasksFlowLaunchTrigger = 'manual',
    cardContext?: CardLaunchContext,
    continuation?: ExecutionQuestionContinuation,
  ): StartRunOutcome {
    const before = this.document.tasks
    const [participant] = cascadeTargets(before, root.id)
    if (participant === undefined || participant.archivedAt !== undefined) return { runs: [], committed: false }
    if (hasOpenExecution(participant)) return { runs: [], committed: false }
    // Fail closed on a kind this build does not know. The card states a kind
    // no rule of this build can read, so no rule of this build may run it:
    // the card keeps its unknown kind (that is the mark the board shows), it
    // does not run, and it waits for a human to say what it is. A scheduled
    // occurrence has nobody to answer, so it is skipped like an already
    // running card, without spending the rule's run budget.
    const kind = taskTypeOf(participant)
    if (kind === undefined) {
      const unknown = unknownTypeOf(participant) ?? 'unknown'
      if (progress !== undefined) {
        this.document.scheduler.error = `scheduled run refused for task ${participant.id}: unknown card kind ${unknown}`
        this.skipOccurrence(root.id, 'launch-failed', now)
        return { runs: [], committed: true }
      }
      throw new Error(`unknown card kind: ${unknown}`)
    }
    // The gate is consulted on the card that would actually run, before the
    // document is touched: a decision to hand the run over is not a mutation
    // the ledger has to roll back.
    const decision: TasksFlowLaunchDecision | undefined = this.launchGate?.(participant, { trigger })
    if (decision?.kind === 'refuse') {
      // A scheduled occurrence has no caller to answer, so it is skipped like an
      // open execution; every other entry hears the provider's own code.
      if (progress !== undefined) return { runs: [], committed: false }
      throw new Error(`${decision.code}: ${decision.reason}`)
    }
    if (decision?.kind === 'external') {
      // The provider runs this card outside the board. The Host writes no
      // execution record, so nothing here can be inspected, settled or
      // recovered as a run — only the column moves, which is already how the
      // board says work is under way without a tracked session. The provider
      // closes the card through `record-external-outcome` when its own run ends.
      let handed: readonly TaskRecord[] = before.map(task => task.id === participant.id
        ? withStatus(participant, 'running', now)
        : task)
      if (progress !== undefined) handed = applyScheduleProgress(handed, root.id, progress, now)
      this.document.tasks = [...handed]
      this.commit()
      return { runs: [], committed: true }
    }
    const groupId = crypto.randomUUID()
    const base = rerun ? withStatus(participant, 'todo', now) : participant
    const opened = startExecution(base, now, crypto.randomUUID(), initiator, groupId, rework, undefined, undefined, continuation)
    let tasks: readonly TaskRecord[] = before.map(task => task.id === participant.id ? opened.task : task)
    if (progress !== undefined) tasks = applyScheduleProgress(tasks, root.id, progress, now)
    this.document.tasks = [...tasks]
    this.commit()
    const preamble = decision?.kind === 'local' ? decision.promptPreamble : undefined
    return {
      runs: [{
        task: resolveExecutionTargets(opened.task, before, this.maxSubtaskDepth),
        execution: opened.execution,
        ...(preamble === undefined ? {} : { promptPreamble: preamble }),
        ...(cardContext === undefined ? {} : { cardContext }),
      }],
      committed: true,
    }
  }

  /**
   * Finalize every stored run-group parent that is ready, walking from `taskId`
   * up the lineage: a member settles once its own outcome is recorded and none
   * of its group children is still open, and its verdict folds those children in
   * (failure dominates, then cancellation). A single-member group — every run
   * this Host opens now — settles on its own turn exactly as any plain run does.
   */
  private settleCascade(taskId: string, groupId: string, now: number): boolean {
    let changed = false
    const visited = new Set<string>()
    let current: string | undefined = taskId
    while (current !== undefined && !visited.has(current)) {
      visited.add(current)
      const task: TaskRecord | undefined = this.document.tasks.find(item => item.id === current)
      if (task === undefined) break
      const execution = openGroupExecution(task, groupId)
      if (execution === undefined || execution.ownResult === undefined) break
      if (pendingCascadeChildren(this.document.tasks, current, groupId).length > 0) break
      const entries: Array<{ result: ExecutionOutcome; error?: string }> = [
        { result: execution.ownResult, ...(execution.ownError === undefined ? {} : { error: execution.ownError }) },
      ]
      for (const child of this.document.tasks) {
        if (child.parentId !== current) continue
        const childExecution = child.executions.find(entry => entry.runGroupId === groupId && entry.result !== undefined)
        if (childExecution?.result === undefined) continue
        entries.push({ result: childExecution.result, ...(childExecution.error === undefined ? {} : { error: childExecution.error }) })
      }
      const combined = combineCascadeOutcome(entries)
      this.document.tasks = this.document.tasks.map(item => item.id === current
        ? settleExecution(item, execution.id, combined.result, now, combined.error)
        : item)
      changed = true
      current = task.parentId
    }
    return changed
  }

  /**
   * Close every run that is already decided, and fold every lineage whose
   * members are all settled. The Host poll calls this on every tick, so a run
   * can no longer be left in the running column by a settle nobody observed:
   *
   * - A stored team run is governed by its Lead. Once the Lead's own outcome is
   *   recorded, its still-open members are settled with that verdict. A
   *   teammate is a durable member of the Team and may never report a turn of
   *   its own, and without this the whole lineage waits on it forever. New runs
   *   never start a team, so this only closes a group the ledger already holds.
   * - A stored group parent whose members are all settled is finalized here even
   *   when the settle that completed the tree happened in another process, or
   *   was interrupted between its child write and its parent write.
   *
   * Idempotent: a run that is already folded is left untouched, so a caller may
   * invoke it on every tick.
   * @param persist - false to leave the document for the caller to commit.
   * @returns whether the document changed.
   */
  finalizeReadyRuns(persist = true): boolean {
    const now = this.now()
    let changed = false
    const groups = new Set<string>()
    for (const task of this.document.tasks) {
      for (const execution of task.executions) {
        if (execution.endedAt === undefined && execution.runGroupId !== undefined) groups.add(execution.runGroupId)
      }
    }
    for (const groupId of groups) {
      const lead = this.document.tasks.find(task => task.teamRun === true
        && task.executions.some(entry => entry.runGroupId === groupId))
      const verdict = lead === undefined ? undefined : this.leadVerdict(lead, groupId)
      if (lead !== undefined && verdict !== undefined
        && this.closeTeamMembers(lead.id, groupId, verdict.result, verdict.error, now)) changed = true
      // Fold the lineage: a member may itself be a parent of a deeper member.
      for (const task of this.document.tasks) {
        if (this.settleCascade(task.id, groupId, now)) changed = true
      }
    }
    if (changed && persist) this.commit()
    return changed
  }

  /**
   * The verdict a team run's Lead has already recorded: its own turn outcome
   * once that turn ended, or the folded outcome once its card settled.
   */
  private leadVerdict(lead: TaskRecord, groupId: string): { result: ExecutionOutcome; error: string | undefined } | undefined {
    const execution = lead.executions.find(entry => entry.runGroupId === groupId)
    const result = execution?.ownResult ?? execution?.result
    if (result === undefined) return undefined
    return { result, error: execution?.ownError ?? execution?.error }
  }

  /**
   * Settle every still-open member of a team run with the Lead's verdict.
   * A teammate that already reported its own outcome keeps it: the ordinary
   * fold still lets a failure dominate.
   * @param leadId - the Lead card's task id (never settled here).
   * @param groupId - the team run's group.
   * @param verdict - the Lead's outcome, inherited by members that never reported.
   * @param error - the Lead's failure text, inherited with a failed verdict.
   * @param now - clock instant (ms epoch).
   * @returns whether the document changed.
   */
  private closeTeamMembers(leadId: string, groupId: string, verdict: ExecutionOutcome, error: string | undefined, now: number): boolean {
    const members: string[] = []
    let recorded = false
    this.document.tasks = this.document.tasks.map(task => {
      if (task.id === leadId) return task
      const execution = openGroupExecution(task, groupId)
      if (execution === undefined) return task
      members.push(task.id)
      if (execution.ownResult !== undefined) return task
      recorded = true
      return {
        ...task,
        updatedAt: now,
        executions: task.executions.map(entry => entry.id === execution.id
          ? { ...entry, ownResult: verdict, ownError: error }
          : entry),
      }
    })
    let changed = recorded
    for (const memberId of members) {
      if (this.settleCascade(memberId, groupId, now)) changed = true
    }
    return changed
  }

  /**
   * Re-align every armed rule at load/import. A recurring rule is recomputed
   * from the current instant; a one-shot is armed at its planned instant when
   * that is still in the future, and stopped as missed once it has passed
   * (there is no later occurrence to run). A recurring rule recomputed past an
   * occurrence records the skip, so the board can show that a fire was passed
   * over rather than silently rewinding.
   */
  private repairSchedules(skipPast: boolean, persist = true): void {
    const now = this.now()
    let changed = false
    this.document.tasks = this.document.tasks.map(task => {
      const schedule = task.schedule
      if (schedule === undefined || !schedule.enabled) return task
      if (!skipPast && schedule.nextRunAt !== undefined) return task
      if (schedule.mode === 'once') {
        const at = schedule.at
        if (at === undefined) {
          changed = true
          return withSchedule(task, { enabled: false, nextRunAt: undefined, endedAt: now, endedReason: 'no-target' }, now)
        }
        if (at <= now) {
          changed = true
          return withSchedule(task, { enabled: false, nextRunAt: undefined, endedAt: now, endedReason: 'missed' }, now)
        }
        if (schedule.nextRunAt === at) return task
        changed = true
        return withSchedule(task, { nextRunAt: at }, now)
      }
      const next = nextRunAtMs(schedule.cron ?? '', now, scheduleZone(schedule))
      if (next === undefined) {
        changed = true
        this.document.scheduler.error = `invalid cron disabled for task: ${task.id}`
        return withSchedule(task, { enabled: false, nextRunAt: undefined, endedAt: now, endedReason: 'no-target' }, now)
      }
      const passed = schedule.nextRunAt !== undefined && schedule.nextRunAt <= now
      if (schedule.nextRunAt === next && !passed) return task
      changed = true
      return withSchedule(task, passed
        ? { nextRunAt: next, skippedAt: now, skippedReason: 'missed' }
        : { nextRunAt: next }, now)
    })
    if (changed && persist) this.commit()
  }

  /**
   * Cure every card whose last run was recorded as failed for want of a report
   * that has since been written.
   *
   * The report of a run is written while the run is open, but the session the
   * work happened in goes on: the model may write its account after the Host
   * closed the run, and the card then holds a result it is still calling a
   * failure. The record is repaired here, so the card shows the run it really
   * had instead of a failure nothing is left of.
   *
   * @returns the cards after the repair (the same list when nothing changed).
   */
  private repairSatisfiedReports(): TaskRecord[] {
    const now = this.now()
    let changed = false
    const tasks = this.document.tasks.map(task => {
      const repaired = settleSatisfiedReport(task, now)
      if (repaired !== task) changed = true
      return repaired
    })
    return changed ? tasks : this.document.tasks
  }

  private reconcileInterruptedStarts(persist = true): void {
    const now = this.now()
    let changed = false
    const interrupted: Array<{ taskId: string; runGroupId: string | undefined }> = []
    this.document.tasks = this.document.tasks.map(task => {
      const execution = task.executions.at(-1)
      if (execution === undefined || execution.endedAt !== undefined || execution.sessionId !== undefined) return task
      changed = true
      interrupted.push({ taskId: task.id, runGroupId: execution.runGroupId })
      return settleExecution(task, execution.id, 'cancelled', now, 'host restarted before the execution session was recorded')
    })
    // A cancelled participant may have been the last pending child of a
    // deferred cascade parent; walking up from its parent is what lets that
    // parent finalize instead of staying in the running column forever.
    for (const entry of interrupted) {
      if (entry.runGroupId === undefined) continue
      const parentId = this.document.tasks.find(task => task.id === entry.taskId)?.parentId
      if (parentId !== undefined && this.settleCascade(parentId, entry.runGroupId, now)) changed = true
    }
    if (changed && persist) this.commit()
  }

  /**
   * Field-preserving migration of an older document. It first proves every task
   * row is structurally valid, so a document that would silently drop or coerce
   * rows fails loudly instead (no quarantined-empty restart), and then reuses
   * the current normalization.
   *
   * v4 adds `ScheduleRule.timeZone`. A rule written before v4 was evaluated in
   * whatever zone the Host process happened to report, so the migration stamps
   * that zone onto every enabled rule: the trigger instant is preserved exactly
   * (the stored `nextRunAt` already encodes the old zone), but the rule stops
   * following a later `TZ` change, which is what made an existing schedule
   * silently move when the Host's zone changed.
   *
   * v5 adds the per-execution acceptance block. The migration deliberately does
   * NOT stamp one: an execution opened before v5 keeps no contract, so it
   * settles on its own historical verdict and no in-flight run is retroactively
   * judged by a gate that was never armed for it.
   *
   * v13 adds the card kind. The old "Task" entity was the root card and its
   * subtasks were the leaves, so the migration stamps the kind the position
   * implies: a root card becomes a feature and a card under one becomes a
   * task. Every other field of the row travels unchanged.
   *
   * v21 adds the card's archive of board test results. Nothing is back-filled:
   * a card tested before the archive existed keeps its current result, and the
   * next merge or the next test writes the archive around it.
   *
   * v22 adds the files of a run result (the list the board reads them by: what
   * the run did to every file and what the Host knows about the file itself).
   * Nothing is back-filled either: a record written before the list existed
   * carries no such list, and the plain list of paths it does carry stays the
   * one the window of the changed files reads.
   */
  private migrateLegacyDocument(parsed: ParsedLedgerDocument): LedgerDocument {
    // A card written before the `failed` column was retired carries a status
    // this build does not know. The repair is the one the current load path
    // applies: a card that still holds an open execution goes back to
    // `running`, every other one goes to `todo`. It runs BEFORE the shape
    // gate, because the retired value would fail that gate and cost the whole
    // document.
    const repaired = Array.isArray(parsed.tasks)
      ? parsed.tasks.map(value => {
        if (typeof value !== 'object' || value === null) return value
        const row = value as { status?: unknown; executions?: unknown }
        if (row.status !== 'failed') return value
        const executions = Array.isArray(row.executions)
          ? row.executions.filter((entry): entry is { endedAt?: unknown } => typeof entry === 'object' && entry !== null)
          : []
        const open = executions.some(entry => entry.endedAt === undefined)
        return { ...(value as object), status: normalizePersistedStatus('failed', open) }
      })
      : parsed.tasks
    if (!Array.isArray(repaired) || !repaired.every(row => isTaskRecord(row))) {
      throw new Error(`v${String(parsed.schemaVersion)} document contains structurally invalid task rows`)
    }
    // Only generations before the stored zone was introduced (plus the one that
    // introduced it) get the Host zone stamped: a v5 rule either carries its own
    // zone or deliberately follows the Host, and re-stamping it would freeze it
    // to the zone in effect at this load.
    const stampZone = typeof parsed.schemaVersion === 'number'
      && parsed.schemaVersion <= TASKS_FLOW_ZONE_STAMP_SCHEMA_VERSION
    // Every row passed `isTaskRecord` above, so the stamped rows are still
    // task records; the cast only re-narrows the unknown-typed on-disk array.
    const rows = stampZone
      ? (repaired as readonly unknown[]).map((value) => {
          const row = value as { schedule?: unknown }
          const schedule = row.schedule
          if (typeof schedule !== 'object' || schedule === null) return value
          if (typeof (schedule as { timeZone?: unknown }).timeZone === 'string') return value
          return { ...(value as object), schedule: { ...(schedule as object), timeZone: timeZone() } }
        })
      : repaired
    return this.normalizeDocument({ ...parsed, tasks: rows as TaskRecord[] })
  }

  private load(dir: string): LedgerDocument {
    const existed = existsSync(this.file)
    // schemaVersion stays unknown-typed here: on-disk documents may be v2 or
    // v3 (legacy), v4, or any future/invalid value the branches below sort out.
    let parsed: ParsedLedgerDocument
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8')) as ParsedLedgerDocument
    } catch (error) {
      return this.recoverCorrupt(dir, existed, error)
    }
    if (typeof parsed.schemaVersion === 'number'
      && TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS.includes(parsed.schemaVersion)) {
      try {
        return this.migrateLegacyDocument(parsed)
      } catch (error) {
        // Migration failure is explicit: the original file stays in place
        // for manual recovery and the ledger refuses to start (fail closed).
        throw new Error(`ledger v${String(parsed.schemaVersion)} to v${TASKS_FLOW_SCHEMA_VERSION} migration failed; original file kept at ${this.file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    try {
      if (parsed.schemaVersion !== TASKS_FLOW_SCHEMA_VERSION || !Array.isArray(parsed.tasks)) throw new Error('unsupported ledger schema')
      return this.normalizeDocument(parsed)
    } catch (error) {
      return this.recoverCorrupt(dir, existed, error)
    }
  }

  private normalizeDocument(parsed: ParsedLedgerDocument): LedgerDocument {
    // The inherited labels are re-derived on load: the ledger is the single
    // truth, but a document written by an older build (or edited by hand) may
    // hold a parent whose labels no longer match what its children carry. The
    // derivation is idempotent, so a consistent ledger loads unchanged.
    // The number is back-filled last, when every other repair has settled: a
    // card written before the field existed is numbered in its project, and a
    // card that already shows a number keeps exactly that one.
    const numbered = [...withoutFeatureRunPrompts(applyTagInheritance(
      stampTaskTypes(parseHostTasks(parsed.tasks as readonly unknown[], this.textLimits()).map(task => {
        // The run results are repaired on their own, like the executions: a
        // hand-edited entry loses itself and the card that carries it survives.
        const runResults = normalizeRunResults(task.runResults, this.textLimits())
        // The open questions of the card are repaired the same way: a question
        // without a usable text loses itself, and the card that carries it
        // survives.
        const openQuestions = normalizeOpenQuestions(task.openQuestions, this.textLimits().runResultQuestionMaxLength)
        return {
          ...task,
          executions: retainRecentExecutions(task.executions),
          ...(runResults === undefined ? {} : { runResults }),
          ...(openQuestions === undefined ? {} : { openQuestions }),
        }
      })),
      this.now(),
    ))]
    // A card is counted, run and judged in a project, so a document written
    // before the create refused a card without one is repaired here (the same
    // idempotent back-fill the card number had at v16): a card that hangs under
    // a card of a project joins that project, and a root card that names none
    // anywhere joins the deployment's current project. A card that already names
    // a project is never moved, so loading the repaired document changes nothing
    // and the pass runs on every later load for free.
    const projected = assignMissingProjects(numbered, this.currentProject())
    if (projected.moved.length > 0) {
      const listed = projected.moved.slice(0, 15).join(', ')
      this.warn(`[tasks-flow] assigned a project to ${String(projected.moved.length)} card(s) that named none while loading the ledger: ${listed}${projected.moved.length > 15 ? `, ... ${String(projected.moved.length - 15)} more` : ''}`)
    }
    // A document that carries the same number twice inside one project is
    // repaired here, and the operator is told which numbers were touched: the
    // repair is silent in the data (only the `number` field moves) but not in
    // the log, because a card that changes its number is something to look at.
    const conflicts = cardNumberConflicts(projected.tasks)
    if (conflicts.length > 0) {
      const described = conflicts
        .map(conflict => `${conflict.scope === '' ? 'the cards without a project' : `project ${conflict.scope}`} number ${conflict.number} (${conflict.ids.join(', ')})`)
        .join(', ')
      this.warn(`[tasks-flow] repaired ${String(conflicts.length)} duplicated card number(s) while loading the ledger: ${described}`)
    }
    const tasks = assignMissingNumbers(projected.tasks)
    const invalidScheduleIds = (parsed.tasks as unknown[]).flatMap(value => {
      if (typeof value !== 'object' || value === null) return []
      const row = value as { id?: unknown; schedule?: unknown }
      if (typeof row.schedule !== 'object' || row.schedule === null) return []
      const rule = row.schedule as { cron?: unknown; mode?: unknown; at?: unknown }
      // A one-shot has no cron: its instant is what must be usable.
      if (rule.mode === 'once') {
        return typeof rule.at === 'number' && Number.isFinite(rule.at)
          ? []
          : [typeof row.id === 'string' ? row.id : 'unknown']
      }
      return typeof rule.cron !== 'string' || !isValidCron(rule.cron)
        ? [typeof row.id === 'string' ? row.id : 'unknown']
        : []
    })
    const documentLastTickAt = typeof parsed.scheduler?.lastTickAt === 'number' ? parsed.scheduler.lastTickAt : undefined
    const sidecarLastTickAt = this.readSchedulerSidecar()
    // A sidecar write can be newer than the last full commit (crash between
    // the two); lastTickAt only ever moves forward, so take the greater.
    const lastTickAt = sidecarLastTickAt === undefined || (documentLastTickAt !== undefined && documentLastTickAt >= sidecarLastTickAt)
      ? documentLastTickAt
      : sidecarLastTickAt
    return {
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: Number.isSafeInteger(parsed.revision) && (parsed.revision as number) >= 0 ? parsed.revision as number : 0,
      tasks,
      scheduler: {
        timeZone: timeZone(),
        ledgerId: typeof parsed.scheduler?.ledgerId === 'string' && parsed.scheduler.ledgerId !== '' ? parsed.scheduler.ledgerId : crypto.randomUUID(),
        ...(lastTickAt === undefined ? {} : { lastTickAt }),
        ...(typeof parsed.scheduler?.error === 'string' ? { error: parsed.scheduler.error } : {}),
        ...(invalidScheduleIds.length > 0 ? { error: `invalid cron disabled for task(s): ${invalidScheduleIds.join(', ')}` } : {}),
        ...(Array.isArray(parsed.scheduler?.importedSources) ? { importedSources: parsed.scheduler.importedSources.filter(x => typeof x === 'string') } : {}),
      },
      recentRequests: Array.isArray(parsed.recentRequests)
        ? parsed.recentRequests.flatMap((entry) => {
            if (typeof entry !== 'object' || entry === null) return []
            const request = entry as { requestId?: unknown; fingerprint?: unknown }
            return typeof request.requestId === 'string' && request.requestId !== '' && typeof request.fingerprint === 'string'
              ? [{ requestId: request.requestId, fingerprint: request.fingerprint }]
              : []
          }).slice(-MAX_REQUEST_CACHE)
        : [],
    }
  }

  /** Quarantine an unreadable document and start from an empty ledger. */
  private recoverCorrupt(dir: string, existed: boolean, error: unknown): LedgerDocument {
    if (existed) renameSync(this.file, `${this.file}.corrupt-${this.now()}-${process.pid}-${crypto.randomUUID()}`)
    mkdirSync(dir, { recursive: true })
    return {
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: 0,
      tasks: [],
      scheduler: { timeZone: timeZone(), ledgerId: crypto.randomUUID(), ...(existed ? { error: `corrupt ledger was quarantined: ${error instanceof Error ? error.message : String(error)}` } : {}) },
      recentRequests: [],
    }
  }

  private syncRecentRequests(): void {
    this.document.recentRequests = [...this.requestCache].map(([requestId, request]) => ({
      requestId,
      fingerprint: request.fingerprint,
    }))
  }

  private readSchedulerSidecar(): number | undefined {
    try {
      const parsed = JSON.parse(readFileSync(this.schedulerFile, 'utf8')) as { lastTickAt?: unknown }
      return typeof parsed.lastTickAt === 'number' && Number.isFinite(parsed.lastTickAt) ? parsed.lastTickAt : undefined
    } catch {
      return undefined
    }
  }

  /** Atomic write of the scheduler heartbeat sidecar (0600, tmp + rename + fsync). */
  private writeSchedulerSidecar(): void {
    const payload = JSON.stringify({ lastTickAt: this.document.scheduler.lastTickAt })
    mkdirSync(dirname(this.schedulerFile), { recursive: true })
    const tmp = `${this.schedulerFile}.tmp-${process.pid}`
    let fd: number | undefined
    try {
      fd = openSync(tmp, 'w', 0o600)
      writeFileSync(fd, payload, { encoding: 'utf8' })
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      try { chmodSync(tmp, 0o600) } catch { /* Windows ACLs own access */ }
      renameSync(tmp, this.schedulerFile)
      try {
        const dirFd = openSync(dirname(this.schedulerFile), 'r')
        try { fsyncSync(dirFd) } finally { closeSync(dirFd) }
      } catch {
        // Windows does not permit fsync on a directory handle; rename remains atomic.
      }
    } catch (error) {
      if (fd !== undefined) closeSync(fd)
      try { unlinkSync(tmp) } catch { /* best-effort temporary cleanup */ }
      throw error
    }
    this.notify()
  }

  /**
   * The ledger's uniqueness constraint on the card number: inside one project
   * no two cards may carry the same number, while two projects may both hold
   * number 13.
   *
   * The constraint lives at the storage boundary rather than at the mint, so
   * every write path obeys it: a create, an import of a browser backup, a card
   * that changes its project, an extension that saves a record, a hand-edited
   * document loaded at start-up. A document that breaks the rule is repaired
   * here - the card that comes first in ledger order keeps the number, the
   * other one is numbered again inside its project - and the repair touches
   * nothing but the `number` field, so links between cards (which name ids,
   * not numbers) keep pointing at the same cards.
   */
  private enforceNumberUniqueness(): void {
    const conflicts = cardNumberConflicts(this.document.tasks)
    if (conflicts.length === 0) return
    const described = conflicts
      .map(conflict => `${conflict.scope === '' ? 'the cards without a project' : `project ${conflict.scope}`} number ${conflict.number}`)
      .join(', ')
    this.warn(`[tasks-flow] repaired ${String(conflicts.length)} duplicated card number(s) in the ledger: ${described}`)
    this.document.tasks = assignMissingNumbers(this.document.tasks)
    if (!hasUniqueCardNumbers(this.document.tasks)) {
      throw new Error('the ledger could not repair a duplicated card number')
    }
  }

  private commit(bumpRevision = true): void {
    // The ledger is single-writer. A process that lost the ledger, or one
    // whose document was overtaken by a write it never saw, must not write:
    // the commit replaces the whole file, so it would silently discard the
    // other writer's work — a run result, a settled run, a card.
    this.assertSoleWriter()
    // The uniqueness constraint on the card number is enforced where the
    // document is written, so every write path stores a document that obeys it.
    this.enforceNumberUniqueness()
    if (bumpRevision) this.document.revision += 1
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp-${process.pid}`
    let fd: number | undefined
    try {
      fd = openSync(tmp, 'w', 0o600)
      writeFileSync(fd, JSON.stringify(this.document, null, 2), { encoding: 'utf8' })
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      try { chmodSync(tmp, 0o600) } catch { /* Windows ACLs own access */ }
      renameSync(tmp, this.file)
      // The file now holds what this instance wrote: the next write may go on
      // from this revision.
      this.writtenRevision = this.document.revision
      try {
        const dirFd = openSync(dirname(this.file), 'r')
        try { fsyncSync(dirFd) } finally { closeSync(dirFd) }
      } catch {
        // Windows does not permit fsync on a directory handle; rename remains atomic.
      }
    } catch (error) {
      if (fd !== undefined) closeSync(fd)
      try { unlinkSync(tmp) } catch { /* best-effort temporary cleanup */ }
      throw error
    }
    this.notify()
  }

  /**
   * Whether the lock file still names this instance as the ledger's owner.
   *
   * The lock is what makes the ledger single-writer: only the process whose
   * token it carries may write the file. A takeover (a second Host that found
   * the lock stale) replaces that token, and the old owner learns of it here.
   *
   * @returns whether this process may write the ledger.
   */
  private ownsLedgerLock(): boolean {
    if (this.lockFd === undefined) return false
    try {
      const owner = JSON.parse(readFileSync(this.lockFile, 'utf8')) as { token?: unknown }
      return owner.token === this.lockToken
    } catch {
      // A lock that cannot be read is a lock this process does not hold.
      return false
    }
  }

  /**
   * The revision the ledger file on disk holds.
   *
   * Only the head of the file is read: the revision is one of its first
   * fields, and the whole document is megabytes.
   *
   * @returns the revision, or undefined when the file holds none that can be read.
   */
  private storedRevision(): number | undefined {
    let fd: number | undefined
    try {
      fd = openSync(this.file, 'r')
      const head = Buffer.alloc(512)
      const read = readSync(fd, head, 0, head.length, 0)
      const found = /"revision"\s*:\s*(\d+)/.exec(head.subarray(0, read).toString('utf8'))
      return found === null ? undefined : Number(found[1])
    } catch {
      return undefined
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }

  /**
   * Refuse the write when this instance is not the ledger's writer.
   *
   * Two processes writing one ledger file destroy each other's work: the
   * commit replaces the whole file, so the last writer wins and everything the
   * other one wrote — a run result, a settled run, a card — is gone without a
   * trace. The lock says who may write, and the revision of the file says
   * whether it still holds the write this instance was built on. An instance
   * that lost the ledger stops for good instead of overwriting its new owner.
   */
  private assertSoleWriter(): void {
    if (this.writerLost) {
      throw new Error(`tasks-flow ledger is not this process's to write any more: ${this.file}; restart DSH so that one host owns the board`)
    }
    if (!this.disposed && !this.ownsLedgerLock()) {
      this.writerLost = true
      this.warn(`[tasks-flow] the ledger lock belongs to another process: ${this.lockFile}; this instance stops writing the ledger`)
      throw new Error(`tasks-flow ledger lock belongs to another process: ${this.lockFile}; this instance must not write the ledger`)
    }
    const stored = this.storedRevision()
    if (stored !== undefined && this.writtenRevision !== undefined && stored !== this.writtenRevision) {
      this.writerLost = true
      this.warn(`[tasks-flow] the ledger file was written by another process (the file holds revision ${String(stored)}, this instance wrote revision ${String(this.writtenRevision)}): ${this.file}; this instance stops writing the ledger`)
      throw new Error(`tasks-flow ledger was written by another process: ${this.file} holds revision ${String(stored)}, this instance wrote revision ${String(this.writtenRevision)}`)
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * Move an unidentifiable, heartbeat-aged lock aside instead of deleting it:
   * the record is the only evidence of which process held the ledger, and the
   * takeover is a judgment call an operator may need to audit (issue #2061).
   * A refused rename falls back to removal, because the takeover itself must
   * not depend on the filesystem allowing the rename.
   */
  private quarantineOrphanLock(pid: number, age: number): void {
    const orphan = `${this.lockFile}.orphan-${this.now()}`
    let kept = true
    try {
      renameSync(this.lockFile, orphan)
    } catch {
      kept = false
      try { unlinkSync(this.lockFile) } catch (unlinkError) {
        if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError
      }
    }
    const seconds = Number.isFinite(age) ? `${Math.round(age / 1000)}s` : 'an unreadable age'
    this.warn(`[tasks-flow] reclaimed the ledger lock of process ${pid}: its identity could not be probed and its heartbeat is ${seconds} old${kept ? `; the record was kept as ${orphan}` : ''}`)
  }

  private acquireLock(): number {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = openSync(this.lockFile, 'wx', 0o600)
        const startedAt = ownProcessStartTimeMs()
        // Linux /proc and Windows PowerShell probes are ms-precise; locks they
        // write are compared strictly. Other POSIX probes (ps) stay
        // second-granularity, so their records are compared with the bounded
        // legacy tolerance.
        const probe = process.platform === 'linux' || process.platform === 'win32' ? 'exact' : 'legacy'
        writeFileSync(fd, JSON.stringify({ pid: process.pid, token: this.lockToken, startedAt, probe }), { encoding: 'utf8' })
        fsyncSync(fd)
        try { chmodSync(this.lockFile, 0o600) } catch { /* Windows ACLs own access */ }
        return fd
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EEXIST') throw error
        let pid: number | undefined
        let ownerStartedAt: number | undefined
        let ownerExact = false
        try {
          const owner = JSON.parse(readFileSync(this.lockFile, 'utf8')) as { pid?: unknown; startedAt?: unknown; probe?: unknown }
          if (typeof owner.pid === 'number') pid = owner.pid
          if (typeof owner.startedAt === 'number') ownerStartedAt = owner.startedAt
          ownerExact = owner.probe === 'exact'
        } catch {
          // A power-loss mid-write can leave an empty or truncated lock. Such a
          // lock still fails closed while it is fresh (a live owner may be
          // mid-write); once it is older than the grace window nothing can be
          // writing it, so the leftover is reclaimed instead of blocking every
          // later start until someone deletes it by hand (issue #1528).
          const age = (() => {
            try { return this.now() - statSync(this.lockFile).mtimeMs } catch { return Number.POSITIVE_INFINITY }
          })()
          if (age < UNREADABLE_LOCK_GRACE_MS) {
            throw new Error(`tasks-flow ledger lock is unreadable: ${this.lockFile}; if this is a leftover from an unclean shutdown and no other DSH host is running, remove it manually and retry`)
          }
          try { unlinkSync(this.lockFile) } catch (unlinkError) {
            if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError
          }
          continue
        }
        if (pid !== undefined && this.processProbe.isAlive(pid)) {
          const actualStartedAt = pid === process.pid ? ownProcessStartTimeMs() : this.processProbe.startTimeMs(pid)
          // A reused PID is exposed when the live process identity no longer
          // matches the recorded one: either the recorded start time differs
          // beyond the probe's resolution (strict for ms-precise 'exact'
          // records, a bounded legacy tolerance for old second-granularity
          // records written by ps), or (legacy locks without a start time)
          // the lock file predates the live process and therefore cannot
          // have been written by it. Takeover is safe in both cases — the
          // original owner is gone.
          const staleReuse = actualStartedAt !== undefined && (
            ownerStartedAt !== undefined
              ? startTimeMismatch(ownerStartedAt, actualStartedAt, ownerExact)
              : (() => {
                try { return statSync(this.lockFile).mtimeMs < actualStartedAt } catch { return true }
              })()
          )
          // A live PID whose identity cannot be read at all (a protected
          // process, a WMI/CIM timeout) used to fail closed forever, so a
          // hard-kill leftover whose PID was reused kept the Host half, and
          // every cron card with it, unmounted until someone deleted the lock
          // by hand (issue #2061). The owner's heartbeat is the second identity
          // source: a lock untouched for longer than two beats cannot belong to
          // a running owner, so it is quarantined and taken over. A fresh lock
          // still fails closed, and a confirmed live owner is never stolen from
          // however old its lock looks.
          const lockAge = (() => {
            try { return this.now() - statSync(this.lockFile).mtimeMs } catch { return Number.POSITIVE_INFINITY }
          })()
          const staleHeartbeat = actualStartedAt === undefined && lockAge >= UNREADABLE_LOCK_GRACE_MS
          if (!staleReuse && !staleHeartbeat) {
            const confirmedOwner = ownerStartedAt !== undefined && actualStartedAt !== undefined && !startTimeMismatch(ownerStartedAt, actualStartedAt, ownerExact)
            const hint = confirmedOwner
              ? ''
              : `; if this PID was reused after a crash and no other DSH host is running, remove ${this.lockFile} manually and retry`
            throw new Error(`tasks-flow ledger is already owned by process ${pid}${hint}`, { cause: error })
          }
          if (staleHeartbeat && !staleReuse) this.quarantineOrphanLock(pid, lockAge)
        }
        try { unlinkSync(this.lockFile) } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError
        }
      }
    }
    throw new Error(`tasks-flow ledger lock could not be acquired: ${this.lockFile}`)
  }
}
