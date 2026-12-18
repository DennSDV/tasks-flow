import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { DEFAULT_RUN_LAUNCH_WIDTH, normalizeRunLaunchWidth } from './core/launch-width.ts'
import { DEFAULT_SPEND_BUDGET_TOKENS, spendCapMessage, spendCapReached } from './core/spend-budget.ts'
import { DEFAULT_SESSION_POLL_SECONDS, normalizeSessionPollSeconds, sessionPollMs } from './core/poll-cadence.ts'
import { continuationSessionId, newestSettledSessionId, reusableSessionId, type ContinuationSessionChoice } from './core/session-reuse.ts'
import { LaunchAdmissionQueue, type QueuedLaunch } from './host/launch-admission.ts'
import { HostTaskLedger, type LedgerRuntimeView, type OpenedRun, type OpenExecutionReference } from './host-ledger.ts'
import { continueCardOnOperatorMessage } from './host-continuation.ts'
import { HostExecutionRunner, questionContinuationPromptSection, SessionLaunchError, type GatewayPeer, type ReviewToolMaskFace, type SessionCommandDispatcher, type SessionSummary, type TasksFlowWorkspaceRegistry } from './host-runner.ts'
import {
  abortCardMerge,
  deleteCardBranch,
  commitConflictResolution,
  mergeCardBranch,
  prepareCardIsolation,
  prepareConflictResolution,
  settleCardIsolation,
} from './host/branch-isolation.ts'
import { createGitRunner, headCommitOf, type GitRunner } from './host/git-branch.ts'
import { repositoryRootOf } from './host/git-branch.ts'
import { prepareRunArtifacts as prepareArtifactsDirectory } from './host/run-artifacts.ts'
import { enrichResultFiles } from './host/result-files.ts'
import { boardTestSettingsOf, resolveTestSettings, runCardTest, type BoardTestSettings } from './host/test-runner.ts'
import { probeTestInfra, type TestInfraProbeResult, type TestInfraStatus } from './host/test-infra.ts'
import { resolveTestInfraMode, type TestInfraMode } from './core/test-infra.ts'
import { testInfraBootstrapBrief, testInfraBootstrapTags } from './core/test-infra-brief.ts'
import {
  clearTestInfraWaiting,
  isTestInfraBootstrapCard,
  isWaitingForTestInfra,
  markTestInfraWaiting,
  openTestInfraBootstrap,
  testInfraWaitingTasks,
  type TestInfraWait,
} from './core/test-infra-queue.ts'
import { TestDoctor, runDoctorBaseTest, type DoctorTestRun } from './host/test-doctor.ts'
import {
  doctorBugBrief,
  hasOpenTestDoctorBugCard,
  isDoctorActive,
  resolveDoctorCron,
  testDoctorTags,
  type DoctorRunRecord,
} from './core/test-doctor.ts'
import { resolveHostTimeZone } from './core/schedule.ts'
import type { TestPassport } from './core/test-passport.ts'
import { TASKS_FLOW_PRESET_ID } from './core/subtask.ts'
import { TASKS_FLOW_LIGHT_REVIEW_PRESET_ID } from './light-reviewer-preset.ts'
import { mostRecentWorkspaceId, resolveExecutionWorkspaceId } from './core/workspace-target.ts'
import { DEFAULT_CARD_ISOLATION_MODE, conflictResolutionPromptSection, type CardIsolation } from './core/branch-isolation.ts'
import {
  CRASHED_REVIEW_REASON,
  MAX_REVIEW_RETURNS,
  MAX_REVIEW_ROUNDS,
  nextReviewRound,
  normalizeVerdictInput,
  reviewPromptSection,
  reviewIsConcluded,
  reviewIsLive,
  reworkInstructionsFor,
  returnInstructionsFor,
  type ReviewBrief,
  type ReviewOutcome,
  type ReviewReturnKind,
  type ReviewVerdict,
  type ReviewVerdictAnswer,
  type ReviewVerdictInput,
  verdictAtSessionEnd,
} from './core/review-verdict.ts'
import { REVIEW_TOOL_ALLOWLIST, isReviewMaskError } from './core/review-mask.ts'
import {
  DEFAULT_REVIEW_OUTPUT_SETTINGS,
  normalizeReviewOutputSettings,
  type ReviewOutputSettings,
} from './core/review-settings.ts'
import { PowerInhibitor } from './power-inhibitor.ts'
import {
  MAX_REPORT_CHECK_RETURNS,
  checkRunReport,
  reportCheckInstructions,
  type CommitFact,
  type ReportFacts,
} from './core/report-check.ts'
import { TASKS_FLOW_SCHEMA_VERSION, type TasksFlowAction, type TasksFlowEventPayload, type TasksFlowSnapshot, type TasksFlowTestInfraSnapshot } from './protocol.ts'
import { projectSnapshotForWire } from './core/wire-projection.ts'
import type { CardDefaults } from './core/card-defaults.ts'
import { TasksFlowExtensionRegistry, type TasksFlowExtensionLogger } from './host/extension-registry.ts'
import type { TasksFlowExtension, TasksFlowLaunchContext, TasksFlowLaunchDecision, TasksFlowLaunchTrigger } from './core/extension.ts'
import { appendOpenQuestions, carryQuestionText, hasOpenExecution, isSameQuestionText, isTaskPermission, normalizeTargetId, questionFullText, reviewIsAutomatic, reviewLevelOf, settledStatus, type CardTestResult, type ExecutionOutcome, type ExecutionSummary, type NewOpenQuestion, type QuestionEntry, type ScheduleMode, type TaskRecord, type TaskStatus } from './core/tasks.ts'
import { checkoutClosed, confirmPhaseOf, effectiveOutcome, mergeIsThrough, reviewFailedVerdict, reviewReturnsUsed, reviewVerdictOf, testModeOf, testWaitsForHuman, type HumanPhase } from './core/card-phase.ts'
import { latestRunResult } from './core/card-results.ts'
import { autoFixBudget, decideAutoFix, normalizeAutoFixSpent } from './core/test-gate.ts'
import { testReworkInstructions } from './core/use-cases/task-phase.ts'
import { isolationRequired, mergeForbidden } from './core/card-kind.ts'
import { taskTypeOf, featureCardOf } from './core/task-type.ts'
import type { ModelCatalogView } from './core/model-catalog.ts'
import type { SkillCatalogEntry } from './core/skill-selection.ts'
import type { TaskPermission } from './core/handover.ts'
import type { TaskAttachment } from './core/attachment.ts'
import { DEFAULT_TEXT_LIMITS, type TasksFlowTextLimits } from './core/text-limits.ts'
import { aggregateFeatureSpends, type FeatureSpendReport, type SessionSpend } from './core/feature-spend.ts'
import { aggregateCardSpends, type CardSpendReport } from './core/card-spend.ts'
import { cardSessionIds } from './host-spend-recovery.ts'
import {
  publishedAttachmentLimits,
  verifyAttachments,
  type ModelInfoResolver,
  type TasksFlowAttachmentStore,
} from './host/attachments.ts'

/** Ceiling for the roster-poll failure backoff: a broken session tree is retried at most once a minute. */
const POLL_FAILURE_MAX_BACKOFF_MS = 60_000
/**
 * Merge attempts the pipeline makes for one drive before it lets a person
 * decide. A collision the board cannot resolve itself — the base branch keeps
 * moving under a branch nobody merges — is rare, and a third attempt that
 * collides the same way means the branch needs a human, not another round.
 */
const MAX_MERGE_ROUNDS = 2
/**
 * How late an armed schedule fire may be before it counts as a resume rather
 * than a normal occurrence. The schedule timer is armed AT the next due
 * instant, so landing this far past its target means the Host was suspended,
 * the process throttled, or the wall clock jumped forward — the same condition
 * the old fixed 30 s heartbeat detected through its own gap threshold.
 */
const RECOVERY_TOLERANCE_MS = 60_000
/** Largest delay a Node timer represents without clamping; longer targets re-arm in segments. */
const MAX_TIMER_DELAY_MS = 2_147_483_647
/**
 * Consecutive polls that may report one execution's session history as
 * unreadable before it is reported failed. The roster poll runs every 5 s, so
 * this is two minutes of a session that is NOT running: no turn is executing
 * there and its history cannot be read, which means no verdict will ever
 * arrive. Reporting that as a failure keeps a card — and every ancestor of it —
 * out of the running column, which nothing else can rescue.
 */
const UNREADABLE_SETTLE_POLLS = 24
/**
 * How long an automatic phase session may run before the board concludes the
 * phase itself.
 *
 * A reviewer session is a single turn opened by the board: it is
 * not a conversation the operator continues. A session still reported running
 * after a full day has not finished its turn — it is hung on a tool call that
 * will never return — and no roster reading will ever change that: the board
 * would poll it forever and the card would stand in its phase column with no
 * session behind it and no way for a person to move it, because in the
 * automatic mode the confirm button is hidden. Concluding the phase the way a
 * session that never spoke is concluded (`crashed` for a review) names the
 * card for a person instead of parking it.
 *
 * The term is measured from the instant the phase session was opened, never
 * from the last poll: a live session is read on every poll, so a phase that is
 * still making progress inside the term is untouched.
 */
const PHASE_SESSION_TERM_MS = 24 * 60 * 60 * 1000

/**
 * Why a member of a run never started: the Host stopped while its launch was
 * still waiting for an admission slot. Recorded rather than left open, so the
 * card leaves the running column instead of waiting for the next Host start's
 * interrupted-start recovery.
 */
const ABANDONED_LAUNCH_REASON = 'host stopped before this execution started'

/**
 * The board's own running sessions.
 *
 * The roster knows every session the host runs — this board's card runs, the
 * operator's own conversation, another board's cards. Only the sessions this
 * board opened are its business: the idle-sleep hold is this board's own
 * promise about its own work, so counting foreign sessions would hold the
 * machine awake for a product this board does not own.
 *
 * @param view - the board's own runtime view.
 * @param items - the host roster's session summaries.
 * @returns how many of the board's own sessions are running right now.
 */
function ownRunningSessions(view: LedgerRuntimeView, items: readonly SessionSummary[]): number {
  const own = new Set<string>(view.openSessionIds)
  if (own.size === 0) return 0
  let count = 0
  for (const item of items) {
    if (!item.running) continue
    if (own.has(String(item.sessionId))) count += 1
  }
  return count
}

/**
 * The board's own launches that have not attached a session yet: a run that
 * is admitted, launched or prompted is work in flight even before its
 * session exists, and the machine must not sleep through it.
 *
 * @param view - the board's own runtime view.
 * @returns how many of the board's launches are still without a session.
 */
function ownPendingLaunches(view: LedgerRuntimeView): number {
  let count = 0
  for (const execution of view.openExecutions) {
    if (execution.sessionId === undefined) count += 1
  }
  return count
}

/**
 * Why a rework could not launch: it redoes work in the card's own
 * conversation, so a session the Host cannot confirm as reachable means there is
 * nothing to send the reviewer's instructions into. Starting a fresh
 * conversation instead would hand those instructions to an agent that never saw
 * the work. "Could not be confirmed" also covers an unreadable roster, which is
 * neither "idle" nor "gone".
 */
const REWORK_SESSION_REASON = 'rework: the card\'s previous execution session could not be confirmed as present and idle in the host session roster, so there is no conversation to send the rework instructions into'

/**
 * Why a rework could not launch into an archived conversation (issue #2068).
 * The session still exists, so the generic reason would misdirect: the operator
 * has to unarchive that conversation before the rework can be sent into it.
 * @param sessionId - the archived conversation the rework addressed.
 * @returns the refusal the operator reads on the card.
 */
const reworkArchivedReason = (sessionId: string): string =>
  'rework: the card\'s previous execution session ' + sessionId
  + ' is archived, so the Host will not run a turn in it; unarchive that session and start the rework again'

/** What a launch may do with the card's previous conversation. */
interface ReuseDecision {
  /** The session this launch continues in; absent when it starts fresh. */
  sessionId?: string
  /** The newest settled session is in the archive set, so reuse refused it. */
  archivedSessionId?: string
}

/**
 * One automatic review of one card.
 *
 * A review is a session of the board's own: it looks at the card's branch and
 * it delivers a verdict through the board's review tool. The state carries the
 * round it belongs to, the session the reviewer runs in, and the verdict the
 * reviewer delivered.
 *
 * A delivered verdict is only RECORDED here: it becomes the card's verdict when
 * the reviewer session ENDS, because until then the card's checkout is still in
 * use and a merge would take the work away from the session reading it. The
 * state therefore stays in the map after the tool call, holding its session, so
 * the poll can still see the session to its end — including a session that dies
 * on the way.
 */
interface ReviewState {
  /** Which round of the review this is (1 or 2). */
  round: number
  /** The session the reviewer runs in; absent while the session is opened. */
  sessionId?: string
  /** When the reviewer session was opened. */
  startedAt?: number
  /** What the reviewer delivered through the tool, waiting for its session to end. */
  recorded?: ReviewVerdict
}

/**
 * What a review verdict led to.
 *
 * - `approved` — the work may go on: synchronization with the base branch,
 *   the test of the branch, and only then the merge.
 * - `rework` — the work was sent back once, and is reviewed again.
 * - `needs-human` — the board does not send the work back again; a person
 *   decides what happens to the card.
 */

/**
 * The host model catalog one run group freezes, read once for the whole group.
 *
 * The catalog decides whether a card's pinned reasoning level may be sent, and
 * it is read BEFORE the session is prompted. Admission delays the launch, so
 * reading it per execution would let a catalog change made while later members
 * wait reach some members of one run and not others. Reading it once per run
 * group — at the group's first admission, which is its root's — keeps the whole
 * group on one catalog and still freezes it before any member is prompted.
 */
interface FrozenRunCatalog {
  /** The host model catalog the group's routes and reasoning levels resolve against. */
  catalog: ModelCatalogView | undefined
}

/** Reads (or returns the already-read) catalog of one run group. */
type RunCatalogFreezer = () => Promise<FrozenRunCatalog>

/**
 * Provenance of one cron-triggered run: when the rule fired and the zone
 * its wall clock was read in. Passed into every launched prompt of that run so
 * a scheduled job knows its own clock rather than inferring one.
 */
export interface ScheduledRunContext {
  triggeredAt: number
  timeZone: string
  /** Whether this fire came from a recurring rule or a single planned instant. */
  mode: ScheduleMode
  /** Cron expression of a recurring rule; absent on a one-shot. */
  cron?: string
}

/**
 * Actions that can change the instant the schedule timer is armed at. Only
 * these re-arm the native timer; an unrelated card edit leaves the pending fire
 * untouched.
 *
 * The set is the write surface of a rule itself rather than a guess at the UI
 * flows that reach it: `create` and `import` land a card that already carries
 * an enabled rule (the new-task dialog and the one-time browser import),
 * `set-schedule` edits one, and `delete`/`archive` drop one. `update` is
 * deliberately absent — the update patch cannot carry a schedule — and neither
 * can the run, move, lineage, permission or label actions.
 */
const SCHEDULE_WRITE_ACTIONS: ReadonlySet<TasksFlowAction['kind']> = new Set(['create', 'import', 'set-schedule', 'delete', 'archive'])

/**
 * The native timer face the Host arms through. The cordis `timer` service
 * (dsh-base's own `cordis-plugin-timer` row) provides it: its handles are
 * registered on the owning fiber, so unloading the board clears every armed
 * timer without this service tracking handles by hand. A composition that
 * serves no timer service falls back to the process globals.
 */
export interface HostTimerFace {
  timeout(callback: () => void, delay: number): () => void
  interval(callback: () => void, delay: number): () => void
}

/** Process-global fallback used when the deployment serves no cordis timer service. */
const PROCESS_TIMERS: HostTimerFace = {
  timeout(callback: () => void, delay: number): () => void {
    const handle = setTimeout(callback, delay)
    return () => { clearTimeout(handle) }
  },
  interval(callback: () => void, delay: number): () => void {
    const handle = setInterval(callback, delay)
    return () => { clearInterval(handle) }
  },
}

/**
 * The new-card defaults a snapshot publishes, or undefined when this
 * deployment configures none. A target the board configures nothing for is
 * omitted instead of published blank, so the browser can tell "no default
 * model" from "a blank one" (only a hand-edited settings document can express
 * the latter).
 */
function cardDefaultsOf(defaults: CardDefaults): TasksFlowSnapshot['cardDefaults'] {
  const mode = normalizeTargetId(defaults.mode)
  const permission = normalizeTargetId(defaults.permission)
  const model = normalizeTargetId(defaults.model)
  const reasoningEffort = normalizeTargetId(defaults.reasoningEffort)
  const published: NonNullable<TasksFlowSnapshot['cardDefaults']> = {
    ...(mode === undefined ? {} : { mode }),
    // The snapshot publishes a permission the board's own vocabulary knows; an
    // out-of-domain value is ignored here exactly as the create path ignores it.
    ...(isTaskPermission(permission) ? { permission } : {}),
    ...(model === undefined ? {} : { model }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  }
  return Object.keys(published).length === 0 ? undefined : published
}

/**
 * Every action kind this board accepts, keyed by the kind itself.
 *
 * Written as a total record of `TasksFlowAction['kind']` on purpose: a new member
 * of that union does not compile until it is listed here, so the table cannot
 * drift behind the protocol. `apply()` validates against it because a caller
 * reaching the board through the in-process capability face forwards its action
 * object verbatim, with no envelope parser in front of it — the HTTP route was the
 * only entrance before that face existed, and its parser is what used to turn an
 * unknown kind into a refusal.
 */
const ACTION_KINDS: Readonly<Record<TasksFlowAction['kind'], true>> = {
  import: true,
  create: true,
  update: true,
  delete: true,
  move: true,
  /**
   * Change the place of a card inside its own column.
   *
   * The board's order inside a column is the ledger's order, so this action
   * moves the card in the ledger instead of rewriting it. It never changes a
   * card's column — that is the `move` action.
   */
  reorder: true,
  archive: true,
  restore: true,
  settle: true,
  'record-external-outcome': true,
  'set-schedule': true,
  run: true,
  rerun: true,
  rework: true,
  'confirm-permission': true,
  'set-parent': true,
  /**
   * Link one card to another as a logically related card, or unlink it.
   *
   * The link is INFORMATION ONLY: it says the two cards belong to the same
   * piece of work, so a run of one may take the other's functionality and
   * context into account. It grants no power: the linked card is never
   * started, moved, re-parented or given a task of its own by this write.
   */
  'set-related': true,
  /**
   * Write what a run produced into the card's own run-result history.
   *
   * The action travels the same road as every other one: the ledger applies
   * it through the use-case module that owns the rules, and the service
   * answers with the resulting snapshot. It is NOT frozen card content, so it
   * is legal while the execution is still open.
   */
  'report-result': true,
  /**
   * Turn one open question of a card into a card of its own.
   *
   * The action creates the card and marks the question in ONE write, so the
   * board never shows a question that points at a card which does not exist.
   */
  'escalate-question': true,
  /**
   * Confirm the phase a card waits in, and send a card back to work with a
   * comment. Both are the operator's own moves: the card's gates decide where
   * an approved card goes next.
   */
  'approve-phase': true,
  'return-to-work': true,
  /**
   * Answer one open question of a card with a run of its own.
   *
   * The answer is work — an explanation or an instruction — and it opens a run
   * of the card like any other; a card whose run is still at work refuses it
   * (the question is answered in that run, or after it).
   */
  'question-continuation': true,
  /**
   * Send a card with a red test back to work, or take the red test as it is.
   *
   * Both are the operator's own answers to a test the board cannot fix by
   * itself, and both go through the board's own rules: the card's column, its
   * gates and the merge of its branch decide what happens next.
   */
  'test-rework': true,
  'test-accept': true,
  /**
   * Stop the automatic review a card is under.
   *
   * The operator's answer to a review that reads as stalled: the reviewer
   * session is cancelled and the round is concluded without a verdict, so the
   * card waits in the review column for a person. It goes through the board's
   * own rules like every other phase move, and the pending verdict already on
   * the card names the session to cancel.
   */
  'stop-review': true,
  /**
   * Repeat a review that failed, and approve such a card by hand.
   *
   * A round that ended without a verdict judged nothing, and the card waits in
   * the review column for a person. These are the two answers that move it:
   * the first puts the card back into the review queue and opens a new
   * reviewer, the second writes the operator's own approval and hands the card
   * to the stages that follow a review.
   */
  'retry-review': true,
  'approve-review': true,
  'rename-tag': true,
  'delete-tag': true,
  'extension-action': true,
}

/**
 * The attachments an action carries, or undefined when it carries none.
 *
 * Only a create and an update can carry attachments: an import refuses them
 * outright, and every other action kind has no attachment surface at all.
 */
function attachmentsOfAction(action: Exclude<TasksFlowAction, { kind: 'extension-action' }>): TaskAttachment[] | undefined {
  if (action.kind === 'create') return action.input.attachments
  if (action.kind === 'update') return action.patch.attachments ?? undefined
  return undefined
}

export class TasksFlowHostService {
  readonly ledger: HostTaskLedger
  readonly runner: HostExecutionRunner
  readonly power: PowerInhibitor
  /** The board's own attachment storage, read live so a late mount is honoured. */
  private readonly attachmentStore: () => TasksFlowAttachmentStore | undefined
  private readonly listeners = new Set<() => void>()
  /** The one recurring timer: the session-roster poll. */
  private pollTimer: (() => void) | undefined
  /** Cadence of the roster poll, in seconds (a settings field; see the config schema). */
  private sessionPollSeconds = DEFAULT_SESSION_POLL_SECONDS
  /** Pending delay that follows a failed poll pass, if one is armed. */
  private pollBackoffTimer: (() => void) | undefined
  /** Consecutive failed poll passes; doubles the next retry delay. */
  private consecutivePollFailures = 0
  /** The armed schedule timer, if a trigger is pending. */
  private scheduleTimer: (() => void) | undefined
  /** The instant the armed schedule timer targets (ms epoch), for resume detection. */
  private scheduleTarget: number | undefined
  private disposed = false
  private pollInFlight = false
  private active = true
  /**
   * Admission control for the session-creating half of a run: one board action
   * opens a whole subtree, and this is what keeps the Host from asking DSH for
   * every member's session at once (see {@link LaunchAdmissionQueue}).
   */
  private readonly launches: LaunchAdmissionQueue
  /**
   * Consecutive unreadable-history polls per open execution (see
   * {@link noteUnreadableInspection}). Cleared as soon as an inspection
   * resolves, so a transient reader failure never fails a card.
   */
  private readonly unreadablePolls = new Map<string, number>()
  private preventIdleSleep = false
  /**
   * Whether the board still owes itself a roster reading.
   *
   * A board that was switched off cannot trust its own running state when it
   * comes back: it may have missed a settle while it was away, so the first
   * reading after a resume is what confirms it again. Until that reading
   * lands, the board keeps its hold and says that its own state is unknown,
   * instead of releasing on a gap.
   */
  private awaitingRoster = false
  /**
   * Whether the last roster reading succeeded.
   *
   * The roster is how the board confirms the state of its own sessions, so an
   * unreadable roster leaves the board unable to confirm its own work: it
   * keeps the hold rather than releasing on a missing reading.
   */
  private rosterKnown = false
  /** Live reader of the host model catalog; frozen per run group. */
  private readonly modelCatalog: () => Promise<ModelCatalogView | undefined>
  /**
   * Live reader of the deployment's skill roster: the skills a card may name
   * for its runs. Absent means the deployment serves no skill registry, and the
   * card's skill picker then offers nothing.
   */
  private readonly skillCatalog: ((options: { cwd?: string; mode?: string }) => Promise<SkillCatalogEntry[] | undefined>) | undefined
  private readonly timers: HostTimerFace
  /** Live reader of the deployment's new-card defaults (published and applied per create). */
  private readonly cardDefaults: () => CardDefaults
  /**
   * Live reader of the run-launch admission width: how many launches may be in
   * flight at once. Read at every admission, so a settings edit bounds the next
   * launch without remounting the row. Absent means the default.
   */
  private readonly runLaunchWidth: () => number
  /**
   * Live reader of the daily token cap; 0 means no gate. Read at each run
   * action, so closing or raising the cap binds the next action.
   */
  private readonly spendBudgetTokens: () => number
  /**
   * Today's measured spend: absent measurement reads as "cannot see", never as
   * zero. The measurement is the board's own ledger, which counts the board's
   * own sessions only.
   */
  private readonly spendUsedToday: (now: number) => number | undefined
  /**
   * The board's own sessions, announced as the board attaches them to an
   * execution. The spend ledger claims them there, so only the sessions the
   * board opened — and the subagent children they delegate into — spend the
   * board's budget.
   */
  private readonly onBoardSession: ((sessionId: string) => void) | undefined
  /**
   * What each board session spent, keyed by session id. The board's own spend
   * ledger counts it while the sessions run; the feature cards add it up.
   * Absent means the board measures nothing, and every feature reads zero.
   */
  private readonly sessionSpend: (() => ReadonlyMap<string, SessionSpend>) | undefined
  /**
   * The spend's revision: a counter that moves whenever the measured spend
   * moves. The browser compares it with the one it mirrors, so a card that
   * spends tokens without writing a card still reaches the panel.
   */
  private readonly spendRevision: (() => number) | undefined
  /**
   * Recovery of the spend of sessions that ran before this Host saw them,
   * read from the sessions' own durable history. Called once when the board
   * starts; absent means the board measures only what it sees live.
   */
  private readonly recoverSpend: ((sessionIds: readonly string[]) => void | Promise<void>) | undefined
  private lastPowerJson = ''
  private readonly now: () => number
  /** The deployment's workspaces, consulted to resolve a card that pins none. */
  private readonly workspaceRegistry: TasksFlowWorkspaceRegistry | undefined
  /**
   * External provider extensions. The board owns task lifecycle and execution;
   * a provider observes them through the registry's capability face and never
   * reaches into the ledger itself.
   */
  readonly extensions: TasksFlowExtensionRegistry

  /**
   * Live reader of the branch an isolated card's branch is merged back into.
   * Absent (or blank) means the repository's current branch at the moment the
   * run starts. The MODE is no longer a deployment setting: every card asks
   * for its own isolation through `TaskRecord.isolationMode`.
   */
  private readonly branchIsolationBaseBranch: (() => string | undefined) | undefined

  /**
   * Live reader of the board's own test settings: the command that runs the
   * project's test script, where the script writes its report and how long
   * the board waits for it.
   *
   * These settings belong to the BOARD, not to a card: the script lives in the
   * repository, and the board knows only the command that runs it. Absent
   * means the board has no test at all.
   */
  private readonly boardTestSettings: () => BoardTestSettings

  /**
   * Live reader of the per-workspace test-infrastructure modes (the volatile
   * `testInfraMode` board setting, design 2026-12-13 §4.3). Absent means every
   * workspace keeps the default `auto`: the board probes and acts.
   */
  private readonly testInfraModes: () => Record<string, TestInfraMode>

  /**
   * The probe face of the project test infrastructure. Injectable so a
   * deployment (or a test) can answer without git; absent runs the real
   * `probeTestInfra` through the board's own git runner.
   */
  private readonly testInfraProbe: (probeOptions: { workspacePath: string; baseBranch?: string }) => TestInfraProbeResult

  /**
   * Live readers of the per-workspace doctor cron and enable flag (volatile
   * `doctorCron` / `doctorEnabled` board settings, design 2026-12-13 §4.5).
   * Absent means every workspace keeps the daily default, enabled.
   */
  private readonly doctorCrons: () => Record<string, unknown>
  private readonly doctorEnabledFlags: () => Record<string, unknown>

  /**
   * Live reader of the board's global review-output settings (volatile
   * config, `core/review-settings.ts`): the language, detail level and
   * expression level every future reviewer brief composes from. Read when a
   * review starts, so a settings edit reaches the next review without a
   * remount. Absent means the defaults, i.e. today's brief unchanged.
   */
  private readonly reviewOutputSettings: () => ReviewOutputSettings

  /**
   * The test doctor itself: the host-side cron that runs the project's full
   * test of the BASE branch and opens one bug card when the base is broken
   * (design 2026-12-13 §4.5). Constructed with the Host, started and stopped
   * with it; a run in flight when the Host goes down is never guessed at.
   */
  private readonly testDoctor: TestDoctor

  /**
   * The last doctor result per workspace, for the settings surface (T4 reads
   * it through `testDoctorStatus`). It is board state, not a card.
   */
  private readonly doctorResults = new Map<string, DoctorRunRecord>()

  /**
   * Launches the gate held THIS write, keyed by card, waiting to be queued
   * once the ledger write lands.
   *
   * The launch gate runs inside a ledger write that may still throw on the
   * refusal; queueing side effects (marking the wait, creating the bootstrap
   * card) must not commit a half-applied write, so the gate only records here
   * and `drainTestInfraHolds` carries it out afterwards.
   */
  private readonly pendingTestInfraHolds = new Map<string, TestInfraWait>()

  /** Cards whose wait went stale (the probe passed while they stayed marked), to clear after the write. */
  private readonly pendingTestInfraClears = new Set<string>()

  /**
   * Live reader of the board's configured text-length limits.
   *
   * The ledger bounds every run result it stores by them, and the board's own
   * check of a report judges the length of the conclusion by them too: the
   * length the operator configured for the short outcome of a run result is
   * the length a report may have.
   */
  private readonly textLimits: () => TasksFlowTextLimits

  /**
   * The git runner the isolation lifecycle uses. It is created once and lives
   * as long as the board does.
   */
  private readonly git: GitRunner

  /**
   * Cards whose isolated branch is being settled right now. The guard keeps a
   * second settlement of the same card from merging the same branch twice.
   */
  private readonly settlingIsolations = new Set<string>()

  /**
   * Conflict resolutions in flight: the card, the session that resolves the
   * conflict, the isolation it resolves it in, and the stage that opened it.
   *
   * A resolution is a session of its own: it is not an execution of the card,
   * so the board tracks it here and reads its verdict in the roster poll.
   *
   * The stage says which merge the collision came from and what comes after
   * the resolution: a `sync` collision is the base branch merged INTO the
   * card's branch, and once resolved the card goes on with the test; a `merge`
   * collision is the final merge into the base branch, and once resolved the
   * test runs again on the newly synchronized branch before the merge is
   * retried.
   */
  private readonly conflictResolutions = new Map<string, { sessionId: string; startedAt: number; isolation: CardIsolation; stage: 'sync' | 'merge' | 'close' }>()

  /**
   * Cards whose stages after the review are being driven RIGHT NOW.
   *
   * The drive runs the board's own project test, which can occupy the thread
   * for a long time, and every trigger — a reviewer session ending, an
   * operator's confirmation, a conflict resolution closing — asks for the same
   * pipeline again. A card already being driven is left to its drive: the
   * pipeline reads the ledger at every step, so the later trigger has no new
   * business for it.
   */
  private readonly stageRuns = new Set<string>()

  /**
   * Automatic reviews in flight, keyed by card id.
   *
   * A review is a session of its OWN: it is not an execution of the card, so
   * the board tracks it here and reads its verdict from the tool the reviewer
   * calls — or, when the reviewer says nothing at all, from the roster poll.
   * The entry lives until that session is over, which is also the moment its
   * verdict (if any) is applied: forgetting a reviewer session while it still
   * runs is how a crash would go unheard.
   *
   * The round is kept even between the rounds: the first rejection sends the
   * work back once, and the review that follows it is the second and last
   * round.
   */
  private readonly reviews = new Map<string, ReviewState>()

  /**
   * How many times the board sent a card back because its report did not match
   * the change, keyed by card id.
   *
   * The check that sends a card back runs before a reviewer is opened, so the
   * counter of the review rounds does not move: the work session simply writes
   * the report again. A session that keeps writing a report the board cannot
   * accept must not loop for ever, so the counter stops the returns after
   * {@link MAX_REPORT_CHECK_RETURNS} of them and leaves the card to a person.
   */
  private readonly reportReturns = new Map<string, number>()

  /**
   * Settlements that waited for a merge conflict to be resolved.
   *
   * A card whose merge collided is not settled while the conflict is being
   * resolved: it stays in the running column with its execution open, so the
   * board keeps watching it and the card cannot reach a terminal column while
   * its branch is still on its way into the base branch.
   */
  private readonly deferredSettlements = new Map<string, { executionId: string; outcome: ExecutionOutcome; error?: string; summary?: ExecutionSummary }>()

  /**
   * Cards whose branch was already deleted when they reached `done`. The guard
   * keeps a second settlement from deleting the same branch twice.
   */
  private readonly deletedIsolationBranches = new Set<string>()

  constructor(gateway: TypertGateway, options: {
    ledger?: HostTaskLedger
    power?: PowerInhibitor
    now?: () => number
    commandDispatcher?: SessionCommandDispatcher
    workspaceRegistry?: TasksFlowWorkspaceRegistry
    /**
     * The owner peer every gateway request the runner makes speaks for.
     * Production passes the peer bound to the plugin fiber (see
     * {@link createOwnerPeer}); absent is fine for tests and bare mounts,
     * where the runner binds one to a fresh root context.
     */
    ownerPeer?: GatewayPeer
    /**
     * Permission baseline of the confirmation gate: a fixed value, or a live
     * resolver the board re-reads so a Host Settings change needs no remount.
     */
    sessionDefaultPermission?: TaskPermission | (() => TaskPermission)
    maxSubtaskDepth?: number
    /**
     * Live reader of the deployment's new-card defaults (volatile config reads).
     * The board publishes them for the create dialog and re-reads them for every
     * create that opts in, so a settings edit reaches the next created card
     * without remounting the row. Absent means the deployment configures none.
     */
    cardDefaults?: () => CardDefaults
    timers?: HostTimerFace
    /**
     * The host model catalog the card routes and reasoning levels resolve
     * against, read live so a deployment that mounts the model service after the
     * board still gains it. Absent means "no capability evidence": a pinned
     * effort is then not sent at all.
     */
    modelCatalog?: () => Promise<ModelCatalogView | undefined>
    /**
     * Live reader of the deployment's skill roster: the skills a card may name
     * for its runs, read with the scope of the preset the run would use.
     * Absent means "no capability evidence": the card's skill picker then
     * offers nothing, and a card that names a skill still tells its run to
     * load it.
     */
    skillCatalog?: (options: { cwd?: string; mode?: string }) => Promise<SkillCatalogEntry[] | undefined>
    /**
     * Live admission width for run launches: the number of launches (one
     * session creation and its prompt each) that may be in flight at once. Read
     * per admission, so editing the setting bounds the next launch of a run that
     * is still queueing. Absent means the default width.
     */
    runLaunchWidth?: () => number
    /**
     * Live daily token cap (a volatile config read). 0 — the default, and what
     * every deployment that never configured one keeps — ends the gate before
     * anything is measured. A positive cap refuses a run whose day already spent
     * it, on both the action path and the cron path.
     */
    spendBudgetTokens?: () => number
    /**
     * Today's measured spend in tokens, or undefined when this deployment
     * cannot measure it. Defaults to no measurement at all: the board's own
     * spend ledger is created by the activation that mounts the board, and a
     * board mounted without one answers "cannot see" and refuses nothing.
     */
    spendUsedToday?: (now: number) => number | undefined
    /**
     * The board's own sessions, announced as the board attaches them to an
     * execution. Absent means the board is not measured at all, which is the
     * same as no measurement.
     */
    onBoardSession?: (sessionId: string) => void
    /**
     * What each board session spent, keyed by session id. Read when the
     * snapshot is built, so a feature card can show what its own runs cost
     * and which model spent it. Absent means the board measures nothing, and
     * every feature reads zero.
     */
    sessionSpend?: () => ReadonlyMap<string, SessionSpend>
    /**
     * The spend's revision counter. Read when the snapshot and the event
     * frame are built, so the browser can tell that the tokens moved even
     * though the task ledger did not. Absent means the board publishes no
     * spend revision, and the browser keeps the last snapshot it read.
     */
    spendRevision?: () => number
    /**
     * Recovery of the spend of the sessions the board's cards ran in, read
     * from the sessions' own durable history. Called once at start with the
     * sessions the cards name; absent means the board counts only what it
     * sees live, and a session that ran before this Host reads as free.
     */
    recoverSpend?: (sessionIds: readonly string[]) => void | Promise<void>
    /**
     * The board's own attachment storage, read at request time. Absent means
     * the board stores no attachments: every attachment action is then refused
     * and the board publishes no attachment limits.
     */
    attachments?: () => TasksFlowAttachmentStore | undefined
    /**
     * The model-info reader the image preflight uses. Absent means the
     * deployment serves no model information, and a route whose modalities are
     * unknown is allowed.
     */
    modelInfo?: () => ModelInfoResolver | undefined
    /**
     * Whether this deployment runs the legacy Agent Teams runtime. Read at
     * launch, only for a run the board is about to force under the dispatcher
     * preset: such a deployment cannot orchestrate, so the run fails closed on
     * the card instead of deadlocking in a session nobody answers (issue #2031).
     * Absent means "not proven legacy", which keeps the force exactly as it is.
     */
    legacyAgentTeams?: () => boolean
    /**
     * Live reader of the board's own test settings: the command that runs the
     * project's test script, where the script writes its report and how long
     * the board waits for it.
     *
     * These settings belong to the BOARD: a card cannot name a command, and
     * the agent cannot change one. Absent means the board has no test at all,
     * which is a state of the card and not a broken configuration.
     */
    boardTestSettings?: () => BoardTestSettings
    /**
     * Live reader of the per-workspace test-infrastructure modes from the
     * board configuration (`testInfraMode`, volatile). Absent means every
     * workspace keeps the default `auto`: the board probes its test
     * infrastructure at launch and holds cards when it finds none.
     */
    testInfraModes?: () => Record<string, TestInfraMode>
    /**
     * The face that checks a workspace's test infrastructure. Injectable for
     * deployments that read the passport differently and for tests; absent
     * runs the board's own `probeTestInfra` through its git runner.
     */
    testInfraProbe?: (probeOptions: { workspacePath: string; baseBranch?: string }) => TestInfraProbeResult
    /**
     * Live readers of the test doctor's per-workspace settings (volatile
     * config): the cron each workspace is checked on (`doctorCron`) and the
     * enable flag (`doctorEnabled`). Absent means the daily default, enabled;
     * a workspace whose test-infrastructure mode is `off` is never checked.
     */
    doctorCron?: () => Record<string, unknown>
    doctorEnabled?: () => Record<string, unknown>
    /**
     * The face that runs one full test of the base branch. Injectable for
     * tests; absent runs the board's own base checkout test through its git
     * runner — the passport's command, the report contract, the temp checkout.
     */
    testDoctorRun?: (options: { workspacePath: string; passport: TestPassport; workspaceId: string }) => Promise<DoctorTestRun>
    /**
     * Whether the board's model-facing tools are registered right now. Read
     * at launch: a card run asks for a work report only when the board's
     * report tool can be called, so a deployment without a tool registry keeps
     * the prompts it had.
     */
    reportTool?: () => boolean
    /**
     * The work-report instruction in use, as the operator wrote it in the
     * board's configuration. Read at launch, so an edit reaches the runs that
     * start after it; blank means the built-in wording.
     */
    workReportInstruction?: () => string
    /**
     * The launch-context instruction in use, as the operator wrote it in the
     * board's configuration. Read at launch, so an edit reaches the runs that
     * start after it; blank means the built-in wording.
     */
    cardLaunchInstruction?: () => string
    /**
     * Live reader of the board's configured text-length limits (a volatile
     * config read). The ledger bounds every run result it stores by them, and
     * the runner bounds the closing summary of a run by them, so a settings
     * edit reaches the next write without a remount. Absent means the board's
     * own defaults.
     */
    textLimits?: () => TasksFlowTextLimits
    /**
     * Logging seat the extension registry writes to. Absent keeps the process
     * console, which is what a deployment without an opinion wants; a
     * deployment (or a test) that collects the board's own warnings and errors
     * injects its own.
     */
    extensionLogger?: TasksFlowExtensionLogger
    /**
     * Live reader of the branch an isolated card run merges back into (a
     * volatile config read). Absent or blank means the repository's current
     * branch at the moment the run starts.
     */
    branchIsolationBaseBranch?: () => string | undefined
    /**
     * The mask of a review session: it restricts the tools the live agent of
     * that session may call, in the scope of that agent. The optional probe
     * answers before the reviewer session exists.
     *
     * Absent means this deployment cannot isolate a reviewer, and a LIGHT
     * review gets no reviewer at all: the board never falls back to a reviewer
     * it could not isolate.
     */
    reviewToolMask?: ReviewToolMaskFace
    /**
     * Live reader of the board's global review-output settings (volatile
     * config: `reviewOutputLanguage`, `reviewDetailLevel`,
     * `reviewExpressionLevel`). Read when a review starts, so an edit reaches
     * every future review session without a remount; absent means the
     * defaults, which is today's behaviour.
     */
    reviewOutputSettings?: () => ReviewOutputSettings
  } = {}) {
    // Read before the ledger is built: its load pass migrates the cards that
    // were stored without a project, and the target of that move is the
    // deployment's current project, which only the registry can name.
    this.workspaceRegistry = options.workspaceRegistry
    this.ledger = options.ledger ?? new HostTaskLedger(undefined, undefined, {
      sessionDefaultPermission: options.sessionDefaultPermission,
      maxSubtaskDepth: options.maxSubtaskDepth,
      cardDefaults: options.cardDefaults,
      spendBudgetTokens: options.spendBudgetTokens,
      spendUsedToday: options.spendUsedToday,
      textLimits: options.textLimits,
      currentProjectId: () => this.currentProjectId(),
    })
    this.attachmentStore = options.attachments ?? (() => undefined)
    this.runner = new HostExecutionRunner(gateway, options.commandDispatcher, options.workspaceRegistry, undefined, options.ownerPeer, {
      attachments: this.attachmentStore,
      llm: options.modelInfo,
      ...(options.legacyAgentTeams === undefined ? {} : { legacyAgentTeams: options.legacyAgentTeams }),
      ...(options.reportTool === undefined ? {} : { reportTool: options.reportTool }),
      ...(options.workReportInstruction === undefined ? {} : { workReportInstruction: options.workReportInstruction }),
      ...(options.cardLaunchInstruction === undefined ? {} : { cardLaunchInstruction: options.cardLaunchInstruction }),
      ...(options.textLimits === undefined ? {} : { textLimits: options.textLimits }),
      ...(options.reviewToolMask === undefined ? {} : { reviewToolMask: options.reviewToolMask }),
      // The runner measures the grace of a held failure against the board's
      // own clock, so a deployment that names one decides when a recoverable
      // failure becomes the run's verdict.
      now: () => this.now(),
    })
    this.timers = options.timers ?? PROCESS_TIMERS
    this.power = options.power ?? new PowerInhibitor()
    this.now = options.now ?? Date.now
    this.cardDefaults = options.cardDefaults ?? (() => ({}))
    this.runLaunchWidth = options.runLaunchWidth ?? (() => DEFAULT_RUN_LAUNCH_WIDTH)
    this.spendBudgetTokens = options.spendBudgetTokens ?? (() => DEFAULT_SPEND_BUDGET_TOKENS)
    this.spendUsedToday = options.spendUsedToday ?? (() => undefined)
    this.onBoardSession = options.onBoardSession
    this.sessionSpend = options.sessionSpend
    this.spendRevision = options.spendRevision
    this.recoverSpend = options.recoverSpend
    this.branchIsolationBaseBranch = options.branchIsolationBaseBranch
    this.boardTestSettings = options.boardTestSettings ?? (() => boardTestSettingsOf())
    this.testInfraModes = options.testInfraModes ?? (() => ({}))
    this.testInfraProbe = options.testInfraProbe
      ?? (probeOptions => probeTestInfra({ ...probeOptions, git: this.git }))
    this.textLimits = options.textLimits ?? (() => DEFAULT_TEXT_LIMITS)
    this.git = createGitRunner()
    this.launches = new LaunchAdmissionQueue(() => normalizeRunLaunchWidth(this.runLaunchWidth()))
    // The test doctor (design 2026-12-13 §4.5): built with the Host, started
    // and stopped with it, re-armed from the live config on every edit. Its
    // faces read the board settings lazily, so a config change reaches the
    // next tick without rebuilding the doctor.
    this.doctorCrons = options.doctorCron ?? (() => ({}))
    this.doctorEnabledFlags = options.doctorEnabled ?? (() => ({}))
    // The review-output reader is normalized at the read, so a hand-edited
    // document with a stranger value in one group still answers the other
    // two with the operator's choice, and no review brief composes from a
    // value this build does not know.
    const reviewOutputReader = options.reviewOutputSettings ?? (() => DEFAULT_REVIEW_OUTPUT_SETTINGS)
    this.reviewOutputSettings = () => normalizeReviewOutputSettings(reviewOutputReader())
    this.testDoctor = new TestDoctor({
      // A workspace the deployment's registry cannot place on disk is nothing
      // the doctor could ever test, and a registry that offers no listing at
      // all leaves the doctor with no workspaces: no timer is armed then, the
      // same way the board's other registry-fed surfaces degrade.
      workspaces: () => (this.workspaceRegistry?.list?.() ?? [])
        .flatMap(entry => typeof entry.path === 'string' && entry.path !== ''
          ? [{ id: entry.id, path: entry.path }]
          : []),
      isEnabled: workspaceId => isDoctorActive(this.doctorEnabledFlags(), this.testInfraModes(), workspaceId),
      cronOf: workspaceId => resolveDoctorCron(this.doctorCrons(), workspaceId),
      probe: workspacePath => this.probeWorkspaceTestInfra(workspacePath),
      run: options.testDoctorRun ?? (runOptions => runDoctorBaseTest({
        git: this.git,
        workspacePath: runOptions.workspacePath,
        passport: runOptions.passport,
        name: `doctor-${runOptions.workspaceId}`,
        baseBranch: this.branchIsolationBaseBranch?.()?.trim(),
        board: this.boardTestSettings(),
        now: this.now,
      })),
      hasOpenDoctorCard: workspaceId => hasOpenTestDoctorBugCard(this.ledger.allTasks(), workspaceId),
      reportFailure: (workspaceId, record) => { this.createTestDoctorBugCard(workspaceId, record) },
      onResult: (workspaceId, record) => {
        this.doctorResults.set(workspaceId, record)
        this.emit()
      },
      timers: this.timers,
      now: this.now,
      timeZone: () => this.ledger.state().scheduler.timeZone ?? resolveHostTimeZone(),
      log: message => { safeConsoleError('[dsh-tasks-flow] ' + message) },
    })
    this.modelCatalog = options.modelCatalog ?? (async () => undefined)
    this.skillCatalog = options.skillCatalog
    this.extensions = new TasksFlowExtensionRegistry({
      ledger: this.ledger,
      // Capability writes go through the board's own action path, so every
      // board gate (content freeze, running lock, permission gate) still holds.
      apply: (action, initiator) => this.applyBoardAction(crypto.randomUUID(), action, initiator),
      // Delivery into a run the board already owns is the runner's session wire
      // call, never a second execution path.
      followUp: (sessionId, text) => this.runner.followUp(sessionId, text),
      // A rework is a run request like any other: it opens its execution through
      // the same action path, so the running lock, the permission confirmation,
      // the acceptance contract and the spend cap all apply to it.
      rework: (taskId, instructions, initiator) => {
        this.applyBoardAction(crypto.randomUUID(), { kind: 'rework', taskId, instructions }, initiator)
      },
      now: this.now,
      onPublished: () => { this.emit() },
      ...(options.extensionLogger === undefined ? {} : { logger: options.extensionLogger }),
    })
    // The board's single launch gate. Every run — manual, rerun, rework, a due
    // schedule, the run tool — is opened by the ledger, so attaching the gate
    // there is what makes one point cover all of them, before a session exists
    // and before an execution record is written.
    this.ledger.setLaunchGate((task, context) => this.interceptBoardLaunch(task, context))
    installStreamErrorGuards()
    this.ledger.subscribe(() => {
      this.syncPowerReasons()
      this.emit()
    })
    this.power.subscribe(() => {
      // updateReasons emits on every poll tick even when nothing changed;
      // gate on the actual snapshot so the 5 s heartbeat does not push an
      // empty SSE frame per tab forever.
      const json = JSON.stringify(this.power.snapshot())
      if (json === this.lastPowerJson) return
      this.lastPowerJson = json
      this.emit()
    })
  }

  start(): void {
    if (this.disposed || this.pollTimer !== undefined) return
    this.syncPowerReasons()
    // The phase sessions of the cards live in the board's own memory, so a Host
    // that restarts comes back not knowing which session has to deliver the
    // verdict a card is waiting for. The board rebuilds that memory from the
    // cards BEFORE it looks at the world, so an open phase is watched again
    // instead of waiting for ever.
    this.reconcilePhaseSessions()
    this.pollTimer = this.timers.interval(() => { this.schedulePoll() }, sessionPollMs(this.sessionPollSeconds))
    this.schedulePoll()
    // Boot is a recovery point: an occurrence armed while the Host was down is
    // not replayed, and each schedule rolls to its next future target. A
    // schedule the Board should have served while running is then armed
    // normally by the timer below.
    this.recoverSchedule()
    this.recoverSpendOfCards()
    // The test doctor arms its timers from the live config at every Host
    // start; an occurrence missed while the Host was down is skipped, never
    // replayed, and an interrupted run is not guessed at (design §4.5).
    this.testDoctor.start()
  }

  /**
   * Restore the phase sessions the board lost when it restarted.
   *
   * A reviewer session lives in the board's own memory (`this.reviews`), while
   * the phase it belongs to lives on the card. A Host that restarts therefore
   * comes back knowing that
   * a card waits for a verdict and not knowing WHICH session has to deliver
   * it — and a card whose phase waits for a session nobody watches waits for
   * ever.
   *
   * The board rebuilds its own memory from the cards at boot: an open phase
   * gets its session back, and the ordinary roster poll watches that session
   * again. The board concludes NOTHING here on its own: a session that is still
   * alive keeps its phase open, and only the roster — which knows which
   * sessions exist — can say that a session is gone. A review whose session is
   * gone then ends the way the contract says: the reviewer did not finish, so
   * the review is a crash.
   *
   * A phase that names no session at all never got one: nothing can deliver
   * that verdict, so the board records the crash itself
   * instead of leaving the card waiting for a session that was never opened.
   */
  private reconcilePhaseSessions(): void {
    for (const task of this.ledger.allTasks()) {
      if (task.archivedAt !== undefined) continue
      this.reconcileReviewPhase(task)
      this.reconcileTestPhase(task)
    }
  }

  /**
   * Give a card whose review phase is still open its reviewer session back.
   *
   * @param task - the card whose review phase is open.
   */
  private reconcileReviewPhase(task: TaskRecord): void {
    const review = reviewVerdictOf(task)
    if (review === undefined) return
    // A round that already concluded needs no session: its verdict is on the
    // card, and the board applies what it says.
    if (reviewIsConcluded(review.status)) return
    if (this.reviews.has(task.id)) return
    if (review.sessionId === undefined) {
      // The reviewer never got a session, so no verdict can ever arrive: the
      // board records the crash itself and hands the card to a person.
      this.writeReviewVerdict(task.id, {
        status: 'crashed',
        reason: CRASHED_REVIEW_REASON,
        round: review.round,
        reviewedAt: this.now(),
      })
      this.markCardForReview(task.id)
      return
    }
    // The reviewer is back under the board's eye: the roster poll reads its end
    // and applies the verdict it delivered, exactly as it did before the
    // restart.
    this.reviews.set(task.id, {
      round: review.round,
      sessionId: review.sessionId,
      startedAt: review.reviewedAt,
      ...(review.status === 'recorded' ? { recorded: review } : {}),
    })
  }

  /**
   * Conclude the board's own test that a Host restart interrupted.
   *
   * The board's test is a CHILD PROCESS, not a session of the host: the board
   * starts it, waits for its end and reads the report it wrote. The mark that
   * says "the board is testing this card" lives on the card, but the handle to
   * the process lives in the board's own memory — so a Host that restarts comes
   * back knowing that a test was running and not knowing which process it was.
   *
   * The board cannot reattach to a process it lost, and it never guesses a
   * verdict: the test it started is over as far as the board is concerned, and
   * it ends the way a test that wrote no report ends — the card waits in the
   * test column for a person, with the mark of a report that never arrived.
   * That is the same conclusion the board reaches for a lost reviewer session,
   * and it keeps the card from waiting for a test nobody is running.
   *
   * @param task - the card whose test the restart interrupted.
   */
  private reconcileTestPhase(task: TaskRecord): void {
    if (task.testRunning !== true) return
    // The command the card was tested with is the project's own when the
    // project declares one: the record of the lost run names the same command
    // the board would have run, not merely the global setting behind it.
    const isolation = task.isolation
    const settings = resolveTestSettings(
      this.boardTestSettings(),
      this.cardTestPassport(
        isolation?.repositoryRoot ?? this.workspacePathFor(this.executionWorkspaceId(task) ?? ''),
        isolation?.baseBranch,
      ),
    )
    this.ledger.saveTaskRecord({
      ...task,
      testRunning: false,
      testResult: {
        outcome: 'no-report',
        command: settings.command,
        durationMs: 0,
        error: 'the Host stopped while the board test of this card was running, so the test left no report',
        ranAt: this.now(),
      },
      updatedAt: this.now(),
    })
    safeConsoleError('[dsh-tasks-flow] the Host stopped while the board test of card ' + task.id
      + ' was running; the test left no report and the card waits for a person')
    this.savePhaseStatus(task.id)
  }

  /**
   * Recover what the board's cards spent from the sessions' own history.
   *
   * The spend ledger counts the events this Host saw, so a card that ran
   * before this Host started has no reading and its feature reads as free.
   * The recovery reads those sessions' own logs once and keeps the reading,
   * and it publishes afterwards so a browser that already holds a snapshot
   * reads the numbers again.
   */
  private recoverSpendOfCards(): void {
    if (this.recoverSpend === undefined) return
    const sessionIds = cardSessionIds(this.ledger.state().tasks)
    if (sessionIds.length === 0) return
    try {
      // The recovery reads the sessions' own logs, so it answers a promise:
      // the board publishes once it settled, so a browser that already holds a
      // snapshot reads the recovered numbers.
      void Promise.resolve(this.recoverSpend(sessionIds)).then(
        () => { this.emit() },
        (error: unknown) => {
          console.warn(`[dsh-tasks-flow] the spend of past card runs could not be recovered: ${String(error)}`)
        },
      )
    } catch (error) {
      console.warn(`[dsh-tasks-flow] the spend of past card runs could not be recovered: ${String(error)}`)
    }
  }

  /**
   * Apply the live configuration. The roster cadence is re-read on every
   * commit, so a settings edit takes effect without a restart; the poll is
   * scheduled at the new cadence immediately rather than waiting out the old
   * interval.
   * @param active - the board's master switch.
   * @param preventIdleSleep - whether the board holds an idle-sleep assertion.
   * @param sessionPollSeconds - roster-poll cadence in seconds (clamped).
   */
  setConfiguration(active: boolean, preventIdleSleep: boolean, sessionPollSeconds?: number): void {
    const resumed = !this.active && active
    this.active = active
    this.preventIdleSleep = preventIdleSleep
    const cadence = normalizeSessionPollSeconds(sessionPollSeconds)
    const retimed = this.pollTimer !== undefined && cadence !== this.sessionPollSeconds
    this.sessionPollSeconds = cadence
    if (retimed) {
      // The recurring timer was armed at the old cadence: replace it and take
      // the next pass now, so the new interval starts from this commit.
      this.pollTimer?.()
      this.pollTimer = this.timers.interval(() => { this.schedulePoll() }, sessionPollMs(this.sessionPollSeconds))
      this.clearPollBackoff()
      this.schedulePoll()
    }
    if (resumed) {
      const view = this.ledger.runtimeView()
      // The board has just come back: it owes itself a roster reading before
      // it trusts its own running state again.
      this.awaitingRoster = true
      this.rosterKnown = false
      this.power.updateReasons({
        // The board has just come back: it cannot yet confirm its own running
        // state, so it holds and says so rather than releasing on a gap.
        runningTasks: 0,
        pendingLaunches: ownPendingLaunches(view),
        armedSchedules: this.armedSchedules(),
        sessionStateKnown: false,
      })
    }
    this.power.setEnabled(active && preventIdleSleep)
    // Providers follow the board's master switch: the registry stops their
    // provider-side work and hides their seats without clearing any data.
    this.extensions.setEnabled(active)
    if (resumed) {
      this.schedulePoll()
      this.recoverSchedule()
      this.testDoctor.start()
    } else if (!active) {
      // A disabled board holds no timer: its schedules must not fire while the
      // master switch is off.
      this.clearScheduleTimer()
      this.testDoctor.stop()
    }
    this.emit()
  }

  /**
   * The board's published snapshot.
   *
   * Every read path serializes this object — the HTTP `state` answer, the
   * `action` answer through {@link apply}, and the remote bridge's
   * `board.snapshot` — so a provider's integration credentials are stripped
   * once, here, instead of at each exit. The ledger keeps them verbatim for the
   * provider's own in-process read.
   */
  snapshot(): TasksFlowSnapshot {
    const state = this.ledger.state()
    const published = this.extensions.published()
    const cardDefaults = cardDefaultsOf(this.cardDefaults())
    const featureSpend = this.featureSpendOf(state.tasks)
    const cardSpend = this.cardSpendOf(state.tasks)
    return projectSnapshotForWire({
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: state.revision,
      tasks: state.tasks,
      scheduler: state.scheduler,
      power: this.power.snapshot(),
      sessionDefaultPermission: this.ledger.sessionDefaultPermission,
      maxSubtaskDepth: this.ledger.maxSubtaskDepth,
      // The new-card defaults are published live: the create dialog prefills
      // from them, and each creating session re-reads them for the create it
      // submits.
      ...(cardDefaults === undefined ? {} : { cardDefaults }),
      // The attachment limits travel with the snapshot so the browser can
      // refuse an oversized selection before it uploads anything.
      ...(this.attachmentStore() === undefined ? {} : { attachmentLimits: publishedAttachmentLimits(this.attachmentStore()) }),
      // The text-length limits travel with the snapshot so that every surface
      // applies the same bound: a board that stores what a run produced under
      // one limit must not show the person a text cut to another.
      textLimits: this.textLimits(),
      ...(Object.keys(published).length === 0 ? {} : { extensions: published }),
      // What every feature cost: the tokens of the feature and of the cards
      // inside it, and the models those tokens came from.
      ...(Object.keys(featureSpend).length === 0 ? {} : { featureSpend }),
      // What the cards that stand alone cost: a research card and an
      // experiment card own nothing, so their own runs are counted in the
      // card itself — the feature summary above stays what it was.
      ...(Object.keys(cardSpend).length === 0 ? {} : { cardSpend }),
      // The spend's revision: a card that spends tokens without writing a
      // card still moves this counter, so the browser can tell that the
      // numbers it mirrors have gone stale.
      ...(this.spendRevision === undefined ? {} : { spendRevision: this.spendRevision() }),
      extensionsRevision: this.extensions.publishedRevision,
    })
  }

  /**
   * What every feature card cost.
   *
   * Only features are counted: a task is a leaf and a bug stands alone, so
   * neither has an inside to add up. A board that measures no spend at all
   * publishes no report, and a feature without runs reads zero.
   * @param tasks - the ledger's cards.
   * @returns one report per feature card, keyed by card id.
   */
  private featureSpendOf(tasks: readonly TaskRecord[]): Record<string, FeatureSpendReport> {
    if (this.sessionSpend === undefined) return {}
    return aggregateFeatureSpends(tasks, this.sessionSpend())
  }

  /**
   * What the cards that stand alone cost.
   *
   * A research card and an experiment card spend tokens in their own runs, and
   * those tokens are counted in the card: a card that owns nothing has no
   * inside to add up, but its own work still cost something. The feature
   * summary is a different question and stays what it was.
   * @param tasks - the ledger's cards.
   * @returns one report per card that counts its own spend, keyed by card id.
   */
  private cardSpendOf(tasks: readonly TaskRecord[]): Record<string, CardSpendReport> {
    if (this.sessionSpend === undefined) return {}
    return aggregateCardSpends(tasks, this.sessionSpend())
  }

  /**
   * Admit one external provider. Idempotent by extension id; the returned
   * disposer releases it (its stored data stays).
   */
  registerExtension(extension: TasksFlowExtension): () => void {
    return this.extensions.registerExtension(extension)
  }

  /** What running providers say about one card, for the model-facing tools. */
  describeTask(task: TaskRecord): Record<string, Record<string, unknown>> | undefined {
    return this.extensions.describeTask(task)
  }

  /** The run handle a running provider holds for one card, for `tasks_flow_run`. */
  describeRun(taskId: string): Record<string, Record<string, unknown>> | undefined {
    return this.extensions.describeRun(taskId)
  }

  /**
   * The host model catalog the settings card's model and reasoning-level
   * choices come from.
   * @returns the catalog, or an empty one when this deployment serves none.
   */
  async modelCatalogOptions(): Promise<{ catalog: ModelCatalogView }> {
    const catalog = await this.modelCatalog()
    return { catalog: catalog ?? { groups: [] } }
  }

  /**
   * The deployment's skill roster, as the card's skill picker shows it.
   *
   * The roster is read in the scope the card's run would use: the project the
   * card works in (a workspace id the board knows, so a path the browser names
   * is never trusted) and the preset the card pins. A deployment that serves
   * no skill registry answers an empty roster, and the picker then offers
   * nothing instead of guessing a skill the run could not load.
   * @param workspaceId - the workspace whose project roots count, if any.
   * @param mode - the agent preset the roster is read in, if any.
   * @returns the roster, or an empty one.
   */
  async skillCatalogOptions(workspaceId?: string, mode?: string): Promise<{ skills: SkillCatalogEntry[] }> {
    const reader = this.skillCatalog
    if (reader === undefined) return { skills: [] }
    const workspace = workspaceId === undefined || workspaceId === '' ? undefined : workspaceId.trim()
    const cwd = workspace === undefined ? undefined : this.workspacePathFor(workspace)
    const preset = mode === undefined || mode.trim() === '' ? undefined : mode.trim()
    const skills = await reader({
      ...(cwd === undefined ? {} : { cwd }),
      ...(preset === undefined ? {} : { mode: preset }),
    })
    return { skills: skills ?? [] }
  }

  /** SSE frame payload; deliberately skips the tasks deep-clone of {@link snapshot}. */
  eventPayload(): TasksFlowEventPayload {
    const { revision, scheduler } = this.ledger.summary()
    return {
      revision,
      extensionsRevision: this.extensions.publishedRevision,
      // The spend moves without the ledger moving, so the frame carries the
      // spend's own revision: a browser that mirrors an older one reads the
      // state again and gets the new numbers.
      ...(this.spendRevision === undefined ? {} : { spendRevision: this.spendRevision() }),
      scheduler,
      power: this.power.snapshot(),
    }
  }

  /**
   * Publish that the measured spend moved.
   *
   * A card that runs spends tokens without writing a card, so the ledger's
   * revision does not move and the stream would stay quiet. The board calls
   * this after it counted such tokens, and the browser reads the state again.
   */
  publishSpendChange(): void {
    this.emit()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Apply an action whose attachments the Host proved against the board's own
   * storage first.
   *
   * This is the board's trust boundary for attachment metadata: the browser
   * asserts the size, the type and the digest of every object it uploaded, and
   * the Host reads the stored objects back (an image is compared, a file is
   * streamed and its digest recomputed) before the ledger commits the claim.
   * An attachment the storage cannot prove is refused, so a spoofed client
   * claim never becomes a stored fact.
   */
  async applyVerified(requestId: string, action: TasksFlowAction, initiator?: string): Promise<TasksFlowSnapshot> {
    if (!this.active) throw new Error('task board is disabled')
    // A provider action never carries attachments: it is routed through the
    // registry exactly like every other extension call.
    if (action.kind === 'extension-action') return await this.apply(requestId, action, initiator)
    await this.verifyActionAttachments(action)
    // The confirmation of a phase carries the merge that an approved review
    // owes, so it goes through the same path as the action it is.
    if (action.kind === 'approve-phase') return await this.applyPhaseApproval(requestId, action, initiator)
    // Stopping a review carries the cancellation of the reviewer session, so it
    // goes through the same path as the action it is.
    if (action.kind === 'stop-review') return await this.applyReviewStop(requestId, action, initiator)
    // Repeating a review that failed opens a new reviewer, and approving such a
    // card by hand hands it to the stages that follow a review: both go
    // through the same path as the action they are.
    if (action.kind === 'retry-review') return await this.applyReviewRetry(requestId, action, initiator)
    if (action.kind === 'approve-review') return await this.applyReviewApproval(requestId, action, initiator)
    return projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator, true))
  }

  /**
   * Prove every attachment of an action against the board's own storage.
   *
   * An action without attachments is untouched: the board keeps working even
   * where no attachment storage is mounted at all.
   */
  private async verifyActionAttachments(action: Exclude<TasksFlowAction, { kind: 'extension-action' }>): Promise<void> {
    const attachments = attachmentsOfAction(action)
    if (attachments === undefined || attachments.length === 0) return
    const store = this.attachmentStore()
    if (store === undefined) throw new Error('the board serves no attachment storage')
    // The failure keeps its CLASS: a storage that is unavailable must reach
    // the caller as "the storage is unavailable" (503), not as a generic
    // rejected action (400).
    await verifyAttachments(store, attachments)
  }

  apply(requestId: string, action: Extract<TasksFlowAction, { kind: 'extension-action' }>, initiator?: string, trigger?: TasksFlowLaunchTrigger): Promise<TasksFlowSnapshot>
  apply(requestId: string, action: Extract<TasksFlowAction, { kind: 'approve-phase' }>, initiator?: string, trigger?: TasksFlowLaunchTrigger): Promise<TasksFlowSnapshot>
  apply(requestId: string, action: Extract<TasksFlowAction, { kind: 'retry-review' }>, initiator?: string, trigger?: TasksFlowLaunchTrigger): Promise<TasksFlowSnapshot>
  apply(requestId: string, action: Extract<TasksFlowAction, { kind: 'approve-review' }>, initiator?: string, trigger?: TasksFlowLaunchTrigger): Promise<TasksFlowSnapshot>
  apply(requestId: string, action: Exclude<TasksFlowAction, { kind: 'extension-action' }>, initiator?: string, trigger?: TasksFlowLaunchTrigger): TasksFlowSnapshot
  apply(requestId: string, action: TasksFlowAction, initiator?: string, trigger?: TasksFlowLaunchTrigger): TasksFlowSnapshot | Promise<TasksFlowSnapshot>
  apply(requestId: string, action: TasksFlowAction, initiator?: string, trigger?: TasksFlowLaunchTrigger): TasksFlowSnapshot | Promise<TasksFlowSnapshot> {
    if (!this.active) throw new Error('task board is disabled')
    // A caller that never met the HTTP envelope parser can name a kind this build
    // does not implement. It is refused here, in the board's own vocabulary: the
    // ledger has no case for it, and letting it through committed an unchanged
    // document under a fresh revision — which every connected client then reloads
    // a whole snapshot for.
    const kind = (action as { kind?: unknown } | null | undefined)?.kind
    if (typeof kind !== 'string' || !Object.hasOwn(ACTION_KINDS, kind)) {
      throw new Error(`unknown task board action kind: ${String(kind)}`)
    }
    // Provider actions never touch the ledger directly: the registry routes the
    // action to the owning extension, whose own capability calls come back
    // through applyBoardAction and every board gate below.
    if (action.kind === 'extension-action') {
      return this.handleExtensionAction(action)
    }
    // The confirmation of a phase is the one board action that has work to do
    // before it commits: a confirmed TEST owes the merge that carries the work
    // into the base branch, and the card may not claim the confirmation before
    // the repository has carried it out. A confirmed REVIEW does not merge:
    // the stages that follow it — the synchronization with the base branch,
    // the test of the branch, the merge — are the board's own pipeline.
    if (action.kind === 'approve-phase') {
      return this.applyPhaseApproval(requestId, action, initiator)
    }
    // Taking a red test as it is is the second board action that has work to do
    // before it commits: an isolated card is merged into the base branch even
    // though its test was red, and the card may not claim the acceptance before
    // the repository has carried the merge out.
    if (action.kind === 'test-accept') {
      return this.applyTestAcceptance(requestId, action, initiator)
    }
    // Stopping a review is the third board action that has work to do before it
    // commits: the reviewer session has to be cancelled, and the card must
    // already carry the stopped verdict when that session ends, so the board's
    // own poll cannot conclude the round as a crash over the operator's choice.
    if (action.kind === 'stop-review') {
      return this.applyReviewStop(requestId, action, initiator)
    }
    // Repeating a review that failed opens a new reviewer, so the board has
    // work to do around the write: the round that failed is forgotten and a
    // fresh one is opened for the same work.
    if (action.kind === 'retry-review') {
      return this.applyReviewRetry(requestId, action, initiator)
    }
    // Approving a card whose review failed by hand is a review that passed, so
    // the stages that follow a review — the synchronization with the base
    // branch, the test of the branch, the merge — are the board's own work.
    if (action.kind === 'approve-review') {
      return this.applyReviewApproval(requestId, action, initiator)
    }
    // Answering an open question has to know whether the card's own run is
    // waiting for that answer, and only the runner can read that off the
    // session. The read happens BEFORE the write, so the ledger is told what the
    // answer is: a step of the run that asked, or a run of its own.
    if (action.kind === 'question-continuation') {
      return this.applyQuestionContinuation(requestId, action, initiator, trigger)
    }
    // The answer to a write is a read like any other — it crosses the same wire
    // (the HTTP action route and the remote bridge's board.apply) — so it leaves
    // through the same projection as snapshot().
    return projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator, false, trigger))
  }

  /**
   * Answer one open question of a card.
   *
   * A run that stopped to ask a person something is still at work on the card:
   * its session is open and its next turn is the answer. The words therefore go
   * into that conversation — the run absorbs them and goes on — instead of a
   * second execution opening on a card that already has one.
   *
   * Any other card answers the question with a run of its own, which the ledger
   * opens like any other run; a card whose run is genuinely at work refuses,
   * because two agents must never write the same checkout.
   *
   * @param requestId - the id of the request.
   * @param action - the answer as the operator stated it.
   * @param initiator - who answered.
   * @param trigger - what opened the run, when the answer opens one.
   * @returns the snapshot after the answer.
   */
  private async applyQuestionContinuation(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'question-continuation' }>,
    initiator?: string,
    trigger?: TasksFlowLaunchTrigger,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    const waiting = await this.runWaitingForAnswer(card)
    const absorbed = waiting === undefined ? action : { ...action, absorbed: true as const }
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, absorbed, initiator, false, trigger))
    if (waiting !== undefined) this.deliverQuestionAnswer(card, waiting, action)
    return snapshot
  }

  /**
   * The run of a card that stopped to ask a person something, if it has one.
   *
   * The question is the LAST thing that run said: the inspection reads the same
   * verdict the board's own poll reads, so an answer that is accepted here is
   * exactly the answer that run is waiting for. Any other open run — one whose
   * turn is still in progress, one that never ended a turn — is not waiting for
   * anybody, and the caller refuses the answer instead of guessing.
   *
   * @param card - the card being answered.
   * @returns the waiting execution, or undefined when nothing waits.
   */
  private async runWaitingForAnswer(card: TaskRecord): Promise<OpenExecutionReference | undefined> {
    const open = this.ledger.runtimeView().openExecutions.find(execution => execution.taskId === card.id)
    if (open?.sessionId === undefined) return undefined
    try {
      const inspection = await this.runner.inspect(open.sessionId, open.startedAt, undefined, { awaitUserAnswer: true })
      return inspection.outcome === 'pending' && inspection.reason === 'awaiting-user' ? open : undefined
    } catch {
      // A run whose session cannot be read is not known to wait for anybody.
      return undefined
    }
  }

  /**
   * Deliver the answer into the conversation of the run that asked.
   *
   * The delivery is the runner's own session wire call, and it is queued behind
   * whatever the session is doing: a run that asked and then went on to another
   * turn reads the answer after that turn. A delivery that fails leaves the
   * run as it was — it is still the card's run, and the question is still open.
   *
   * @param card - the card being answered.
   * @param waiting - the run that stopped to ask.
   * @param action - the answer.
   */
  private deliverQuestionAnswer(
    card: TaskRecord,
    waiting: OpenExecutionReference,
    action: Extract<TasksFlowAction, { kind: 'question-continuation' }>,
  ): void {
    const sessionId = waiting.sessionId
    if (sessionId === undefined) return
    const question = (card.openQuestions ?? []).find(entry => entry.id === action.questionId)
    const text = questionContinuationPromptSection({
      questionId: action.questionId,
      questionNumber: question?.number ?? 1,
      ...(card.number === undefined ? {} : { cardNumber: card.number }),
      questionText: question === undefined ? 'the question this run answers' : questionFullText(question),
      intent: action.intent,
      words: action.words ?? '',
      // The run that asked is the conversation that holds the card: the block
      // alone is the whole message.
      continued: true,
    })
    void this.runner.followUp(sessionId, text).catch((error: unknown) => {
      safeConsoleError('[dsh-tasks-flow] the answer of card ' + card.id + ' could not be delivered into its waiting run', error)
    })
  }

  /**
   * Confirm the phase a card waits in, on the operator's word.
   *
   * The person confirms the phase the card is in RIGHT NOW. Where the card
   * goes afterwards is the card's own business: its gates decide whether it
   * waits in the next stage or is done, so nobody has to know in advance which
   * column the card belongs in.
   *
   * The git work is ordered by what the card claims afterwards. Confirming a
   * REVIEW only writes the approval: the pipeline that follows — the
   * synchronization with the base branch, the test of the branch, the merge —
   * reads the verdict off the card, so it starts once the action has landed.
   * Confirming a TEST is the operator's verdict on the branch, and the merge
   * that closes the card is the Host's own work: it happens BEFORE the card
   * claims the confirmation, so a merge that did not go through leaves the
   * card in the test column instead of lying about the base branch.
   *
   * @param requestId - the id of the request.
   * @param action - the confirmation.
   * @param initiator - who confirmed.
   * @returns the snapshot after the confirmation.
   */
  private async applyPhaseApproval(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'approve-phase' }>,
    initiator?: string,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    const phase = confirmPhaseOf(card)
    if (phase === undefined) throw new Error('this card is not waiting for a person')
    if (phase === 'test') await this.mergeTestConfirmedCard(action.taskId, card)
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator))
    this.afterOperatorApproval(action.taskId, phase)
    return snapshot
  }

  /**
   * Take the board's own test of a card as it is.
   *
   * The acceptance is the operator's verdict on a red test, and the merge of an
   * isolated card is the board's own work: it happens BEFORE the card claims
   * the acceptance, so a merge that did not go through leaves the card in the
   * test column instead of lying about the base branch. A card without
   * isolation has no branch to merge: it closes, and it keeps the mark that a
   * person took the result as it is, together with the red checks that person
   * looked at.
   *
   * @param requestId - the id of the request.
   * @param action - the acceptance.
   * @param initiator - who accepted.
   * @returns the snapshot after the acceptance.
   */
  private async applyTestAcceptance(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'test-accept' }>,
    initiator?: string,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    if (!testWaitsForHuman(card)) throw new Error('this card is not waiting for a person in the test column')
    await this.mergeTestConfirmedCard(action.taskId, card)
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator))
    this.closeIsolationOfDoneCard(action.taskId)
    return snapshot
  }

  /**
   * Stop the automatic review a card is under.
   *
   * The order of the two moves is the whole point: the card gets its `stopped`
   * verdict FIRST and the board forgets the review round, so when the cancelled
   * session ends a moment later the poll finds a concluded round it no longer
   * watches and cannot overwrite the operator's choice with a crash. The
   * cancellation itself is best-effort: a session that is already gone cancels
   * into silence, and the card has said "stopped" either way.
   *
   * A reviewer that is still mid-turn when the cancellation lands can still
   * call the review tool, and the board refuses it: there is no review round
   * running to deliver a verdict to.
   *
   * @param requestId - the id of the request.
   * @param action - the stop.
   * @param initiator - who stopped.
   * @returns the snapshot after the stop.
   */
  private async applyReviewStop(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'stop-review' }>,
    initiator?: string,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    const review = reviewVerdictOf(card)
    if (review === undefined || !reviewIsLive(review.status)) {
      throw new Error('this card has no automatic review running')
    }
    const sessionId = review.sessionId
    // The write comes first: a refusal from the ledger's own rules leaves the
    // board's review memory EXACTLY as it was, and a round the operator did
    // not really stop keeps running. Once the card says "stopped", the board
    // forgets the round — and a poll that still lands in between finds a
    // concluded round of this very number and skips it, so the operator's word
    // cannot be overwritten by a crash.
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator))
    this.reviews.delete(action.taskId)
    if (sessionId !== undefined) await this.runner.cancelSession(sessionId)
    return snapshot
  }

  /**
   * Repeat the automatic review of a card whose review FAILED.
   *
   * The write comes first: the card carries the live verdict of the round that
   * is about to open, so a card that is read between the write and the launch
   * says "under review" and not "failed". The round that failed is forgotten by
   * the board — the poll must not conclude the round that follows as a crash of
   * the old one — and a NEW reviewer is opened for the same work, in the round
   * the board's own rule gives it.
   *
   * A reviewer that cannot be opened says so on the card (see
   * {@link startReview}), and the card waits for a person again.
   *
   * @param requestId - the id of the request.
   * @param action - the repeat.
   * @param initiator - who repeated the review.
   * @returns the snapshot after the repeat.
   */
  private async applyReviewRetry(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'retry-review' }>,
    initiator?: string,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    const review = reviewVerdictOf(card)
    if (review === undefined || !reviewFailedVerdict(review.status)) {
      throw new Error('this card has no failed review to repeat')
    }
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator))
    this.reviews.delete(action.taskId)
    const fresh = this.ledger.getTask(action.taskId)
    if (fresh === undefined) return snapshot
    const pending = reviewVerdictOf(fresh)
    await this.startReview(action.taskId, fresh, fresh.isolation, pending?.round)
    return snapshot
  }

  /**
   * Approve the work of a card whose review FAILED, by hand.
   *
   * The approval is a review that passed, and the stages that follow a review
   * are the board's own work: the synchronization with the base branch, the
   * test of the branch and the merge. They run AFTER the write, because they
   * read the approval off the card — the card may not claim an approval the
   * board has not acted on.
   *
   * @param requestId - the id of the request.
   * @param action - the approval.
   * @param initiator - who approved.
   * @returns the snapshot after the approval.
   */
  private async applyReviewApproval(
    requestId: string,
    action: Extract<TasksFlowAction, { kind: 'approve-review' }>,
    initiator?: string,
  ): Promise<TasksFlowSnapshot> {
    const card = this.ledger.getTask(action.taskId)
    if (card === undefined) throw new Error('task not found')
    const review = reviewVerdictOf(card)
    if (review === undefined || !reviewFailedVerdict(review.status)) {
      throw new Error('this card has no failed review to approve')
    }
    const snapshot = projectSnapshotForWire(this.applyBoardAction(requestId, action, initiator))
    this.afterOperatorApproval(action.taskId, 'review')
    return snapshot
  }

  /**
   * Apply one board-owned action with every gate intact. Provider capability
   * calls and the same-origin wire both land here, so the two surfaces can
   * never disagree about a card.
   */
  private applyBoardAction(
    requestId: string,
    action: Exclude<TasksFlowAction, { kind: 'extension-action' }>,
    initiator?: string,
    attachmentVerified = false,
    trigger?: TasksFlowLaunchTrigger,
  ): TasksFlowSnapshot {
    // Attachments reach the ledger only through the VERIFIED action path: the
    // in-process capability face, the agent tools and the legacy import never
    // carry them, and an action that does is refused here rather than
    // committed without the storage proof.
    if (!attachmentVerified && attachmentsOfAction(action) !== undefined) {
      throw new Error('attachments must be applied through the verified attachment action route')
    }
    const before = this.statusMap()
    if (action.kind === 'run' || action.kind === 'rerun' || action.kind === 'rework' || action.kind === 'test-rework' || action.kind === 'return-to-work' || action.kind === 'question-continuation') this.assertSpendCap()
    // The files of a run result are read off the disk BEFORE the write: the
    // Host is the only half that knows the filesystem of the run, so the facts
    // of the files (their size, their format, whether they are still there)
    // are collected here and stored with the record.
    const prepared = this.withResultFiles(action)
    // The test-infrastructure hold records itself DURING this write (the launch
    // gate runs inside it) and is carried out the moment the write lands — a
    // refusal of the run is exactly the case that queues the card.
    const result = this.withTestInfraDrain(() =>
      this.ledger.applyRequest(requestId, prepared, initiator, trigger))
    if (result.runs !== undefined) this.dispatchRuns(result.runs)
    // A committed write that can move a rule moves the nearest trigger;
    // re-arm from the ledger so a created or edited schedule fires at its own
    // instant instead of waiting out whatever target was armed before it. The
    // re-arm is derived from the ledger, so a write that moved nothing leaves
    // the pending fire exactly as it was.
    if (SCHEDULE_WRITE_ACTIONS.has(action.kind)) this.refreshSchedule()
    this.emitStatusChanges(before, initiator)
    if (action.kind === 'delete') this.extensions.emitTaskDeleted({ taskId: action.taskId })
    return {
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: result.state.revision,
      tasks: result.state.tasks,
      scheduler: result.state.scheduler,
      power: this.power.snapshot(),
    }
  }

  /**
   * The checkout a card's run worked in.
   *
   * An isolated run works in the card's own checkout, and a run without
   * isolation works in the card's own workspace. A card that has neither
   * names no checkout, and the files it reported are then read as the run
   * named them.
   *
   * @param task - the card whose run is being reported.
   * @returns the path of the checkout, when the board knows one.
   */
  private resultFilesCheckout(task: TaskRecord): string | undefined {
    return task.isolation?.worktreePath
      ?? this.workspacePathFor(this.executionWorkspaceId(task) ?? '')
  }

  /**
   * Read the facts of the files a run reported.
   *
   * The report names the files of a run; the Host knows what those files ARE.
   * The path is stored the way the board reads paths — relative to the
   * checkout the work happened in when the file is inside it, absolute
   * otherwise — and the record carries the size of the file, its format and
   * whether it is still on the disk.
   *
   * The plain list of paths is left exactly as the run named it: that list is
   * the one the board checks against the change, and the check must not read
   * a path the run never wrote.
   *
   * An action that names no files is returned untouched, so every other write
   * of the board keeps its own path through here.
   *
   * @param action - the action as it reaches the board.
   * @returns the action with the facts of its files read.
   */
  private withResultFiles(action: Exclude<TasksFlowAction, { kind: 'extension-action' }>): Exclude<TasksFlowAction, { kind: 'extension-action' }> {
    if (action.kind !== 'report-result') return action
    const entries = action.operation === 'record'
      ? action.record.resultFiles
      : action.operation === 'update' ? action.patch.resultFiles : undefined
    if (entries === undefined || entries.length === 0) return action
    const task = this.ledger.getTask(action.taskId)
    const base = task === undefined ? undefined : this.resultFilesCheckout(task)
    const enriched = enrichResultFiles(entries, base)
    if (action.operation === 'record') {
      return { ...action, record: { ...action.record, resultFiles: enriched } }
    }
    if (action.operation === 'update') {
      return { ...action, patch: { ...action.patch, resultFiles: enriched } }
    }
    return action
  }

  /**
   * Refuse a run whose day already spent the cap.
   *
   * A cap of 0 — the shipped default — answers before the measurement is read:
   * no ledger file is opened and nothing is summed, which is what keeps a board
   * that never configured a cap identical to the one before it existed.
   *
   * The refusal is a thrown message rather than a code: the wire hands its text
   * to the caller as board-refused, exactly like every other refusal this board
   * makes.
   */
  private assertSpendCap(): void {
    const cap = this.spendBudgetTokens()
    if (!(cap > 0)) return
    const used = this.spendUsedToday(this.now())
    if (used === undefined || !spendCapReached(used, cap)) return
    throw new Error(spendCapMessage(used, cap))
  }

  /** Route one provider action and answer the resulting board snapshot. */
  private async handleExtensionAction(action: Extract<TasksFlowAction, { kind: 'extension-action' }>): Promise<TasksFlowSnapshot> {
    const answer = await this.extensions.handleAction({
      extensionId: action.extensionId,
      action: action.action,
      ...(action.taskId === undefined ? {} : { taskId: action.taskId }),
      ...(action.payload === undefined ? {} : { payload: action.payload }),
    })
    // Providers that return a structured `{ ok: false, error }` reply instead
    // of throwing still communicate a refusal: turn it into an action error so
    // the HTTP channel and browser `dispatch()` surface the rejection rather
    // than reporting false success.
    if (typeof answer === 'object' && answer !== null && (answer as { ok?: unknown }).ok === false) {
      const reason = (answer as { error?: unknown }).error
      throw new Error(typeof reason === 'string' && reason.trim() !== '' ? reason : `extension "${action.extensionId}" refused action "${action.action}"`)
    }
    return this.snapshot()
  }

  /** Current task id -> status map, for change detection around a mutation. */
  private statusMap(): Map<string, TaskStatus> {
    return new Map(this.ledger.allTasks().map(task => [task.id, task.status]))
  }

  /** Emit a status change for every task whose column moved, isolated per callback. */
  private emitStatusChanges(before: Map<string, TaskStatus>, initiator?: string): void {
    for (const task of this.ledger.allTasks()) {
      const previous = before.get(task.id)
      if (previous === undefined || previous === task.status) continue
      this.extensions.emitStatusChanged({
        taskId: task.id,
        status: task.status,
        previous,
        ...(initiator === undefined || initiator === '' ? {} : { initiator }),
      })
    }
  }

  dispose(): void {
    this.disposed = true
    // Launches still waiting for a slot can never start now: settle them so
    // their cards leave the running column here, instead of waiting for the
    // next Host start's interrupted-start recovery. Launches already in flight
    // are left to finish — their session may already exist.
    const abandoned = this.launches.drain()
    if (abandoned.length > 0) {
      safeConsoleError(`[dsh-tasks-flow] ${abandoned.length} run member(s) were still waiting for a launch slot when the Host stopped; each is settled as cancelled`)
    }
    this.extensions.dispose()
    this.clearScheduleTimer()
    this.testDoctor.stop()
    this.clearPollBackoff()
    this.pollTimer?.()
    this.pollTimer = undefined
    this.power.dispose()
    this.ledger.dispose()
    this.listeners.clear()
  }

  private async launch(opened: OpenedRun, schedule?: ScheduledRunContext, freezeCatalog?: RunCatalogFreezer): Promise<void> {
    /** The session this launch attached to the execution, once it exists. */
    let attached: string | undefined
    try {
      // One run opens ONE session: the card's own. Its unfinished subtasks are
      // dispatched from inside that session, so a card that carries them is
      // forced under the dispatcher preset and told which cards to pick up. The
      // force is applied here, per execution; the card's stored `mode` is
      // never rewritten by it.
      const forcedPreset = this.ledger.hasOutstandingDescendants(opened.task.id) ? TASKS_FLOW_PRESET_ID : undefined
      const descendants = forcedPreset === undefined ? [] : this.ledger.outstandingDescendants(opened.task.id)
      // The rework this execution carries, when it carries one: it decides both
      // the session this run continues in and the section the prompt states.
      const rework = opened.execution.rework
      // The open question this execution answers, when it answers one: it
      // decides the conversation as well, and it decides what the prompt says.
      const continuation = opened.execution.continuation
      // A forced preset is not the card's own composition, so continuing a
      // session composed from another preset would be refused anyway: mint a
      // fresh one and run the tree the way this execution requires. A rework
      // has no such freedom — its whole point is the conversation the reviewer
      // read — so it fails instead of quietly opening a new one.
      let reuseSessionId: string | undefined
      // Whether the conversation this answer runs in already holds the question.
      // A fresh conversation never does, and neither does a conversation that
      // was only the card's newest one instead of the one that raised it.
      let raisedHere = false
      if (continuation !== undefined) {
        const choice = continuation.route === 'new'
          ? { raisedHere: false }
          : await this.continuationSessionFor(opened.task, continuation.questionId)
        reuseSessionId = choice.sessionId
        raisedHere = choice.raisedHere
      } else if (rework === undefined) {
        reuseSessionId = forcedPreset === undefined ? await this.reuseSessionFor(opened.task) : undefined
      } else {
        if (forcedPreset !== undefined) throw new Error(REWORK_SESSION_REASON)
        // A rework a REVIEWER ordered continues one conversation — the one the
        // reviewer read — and fails when that conversation is gone. A rework the
        // board's own CHECK of the report ordered continues it too: the agent
        // still holds everything it wrote, and only its report has to change. A
        // RETURN the reviewer ordered continues it for the same reason: the
        // report is what has to be rewritten or proved.
        // A rework the board's own test or a person ordered is an ordinary new
        // run of the card: it continues the conversation while it is still
        // there, and opens a fresh one when it is not. A RETURN a person
        // ordered with a comment of their own is the same kind of run: the
        // comment is answered by the very conversation the card worked in, and
        // that conversation is continued whenever it can still work.
        reuseSessionId = rework.origin === undefined || rework.origin === 'review' || rework.origin === 'report' || rework.origin === 'reformat' || rework.origin === 'evidence'
          ? await this.reworkSessionFor(opened.task)
          : rework.origin === 'return'
            ? await this.returnSessionFor(opened.task)
            : await this.optionalReworkSessionFor(opened.task)
      }
      // A cron-triggered run additionally states its own firing instant and
      // rule zone, so a scheduled job can resolve "today" without guessing.
      // The isolated checkout this run works in, when the board isolates card
      // runs and this run opens a fresh session. A reused session keeps the
      // directory it already has, so it is never moved into a checkout — UNLESS
      // that directory is gone: a card whose work already reached the base
      // branch lost its checkout with the merge, and the conversation it worked
      // in can only carry work again if the directory is there once more. The
      // checkout is prepared at the very path the conversation works in, so the
      // session keeps its own directory and the card's branch starts over from
      // the base.
      const isolation = reuseSessionId === undefined || checkoutClosed(opened.task)
        ? this.prepareIsolation(opened.task)
        : undefined
      if (isolation !== undefined) this.ledger.setIsolation(opened.task.id, isolation)
      // The one directory this run may leave its traces in. It is prepared
      // before the prompt is assembled, because the prompt names it.
      const artifacts = this.prepareRunArtifacts(opened.task, isolation)
      const contextParts = {
        // The launch gate's preamble opens the prompt: a provider that keeps the
        // run local states its own context once, ahead of everything the board
        // would have said on this run.
        ...(opened.promptPreamble === undefined ? {} : { launchPreamble: opened.promptPreamble }),
        // The launch context of a card-originated run: which card the person
        // pressed, which parent card it belongs to and which cards are linked
        // to it. A launch nobody pressed on a card carries none.
        ...(opened.cardContext === undefined ? {} : { cardContext: opened.cardContext }),
        ...(descendants.length === 0 ? {} : {
          descendants: descendants.map(descendant => ({
            id: descendant.id,
            title: descendant.title,
            status: descendant.status,
            // A subtask that asks for a report is marked in the dispatch
            // section, so the session that dispatches it writes that result.
            ...(descendant.reportResults === undefined ? {} : { reportResults: descendant.reportResults }),
          })),
        }),
        ...(schedule === undefined ? {} : { schedule }),
        ...(artifacts === undefined ? {} : { artifacts }),
        ...(rework === undefined
          ? {}
          : { rework: { ...rework, continued: reuseSessionId !== undefined } }),
        ...(continuation === undefined
          ? {}
          : {
            continuation: {
              questionId: continuation.questionId,
              questionNumber: continuation.questionNumber,
              questionText: (() => {
                const asked = opened.task.openQuestions?.find(entry => entry.id === continuation.questionId)
                return asked === undefined ? 'the question this run answers' : questionFullText(asked)
              })(),
              intent: continuation.intent,
              words: continuation.words,
              continued: raisedHere,
            },
          }),
      }
      const promptContext = Object.keys(contextParts).length === 0 ? undefined : contextParts
      // Freeze this run group's model catalog BEFORE the session is prompted: a
      // catalog change made while the run is in flight must not change which
      // reasoning level this execution is allowed to send.
      //
      // The read is the run GROUP's when the queue handed one down: admission
      // delays a member's launch, so a per-execution read would let a change
      // made while later members wait reach some members of one run and not
      // others. One group, one catalog — and still frozen before the group's
      // first session is prompted.
      const { catalog } = await (freezeCatalog ?? (() => this.readRunCatalog()))()
      const sessionId = await this.runner.launch(opened.task, {
        ...(reuseSessionId === undefined ? {} : { reuseSessionId }),
        ...(forcedPreset === undefined ? {} : { agentPreset: forcedPreset }),
        ...(isolation === undefined ? {} : { isolation }),
        ...(promptContext === undefined ? {} : { promptContext }),
        // The same catalog snapshot the reasoning decision is resolved from.
        catalog,
        // Bind the session to the execution before the prompt is queued.
        onSession: (id) => {
          attached = id
          this.onBoardSession?.(id)
          this.ledger.attachSession(opened.task.id, opened.execution.id, id)
        },
        // The Host owns the snapshot of what this run was asked to do: the
        // assembled prompt is kept on the execution, and the run result the
        // model writes carries a bounded copy of it.
        onPrompt: (prompt) => {
          this.ledger.attachPrompt(opened.task.id, opened.execution.id, prompt)
        },
      })
      if (attached === undefined) this.ledger.attachSession(opened.task.id, opened.execution.id, sessionId)
    } catch (error) {
      const launchedSession = error instanceof SessionLaunchError ? error.sessionId : undefined
      if (launchedSession !== undefined) {
        // A session the board opened is the board's own work even when the
        // launch failed afterwards: what it spent counts against the day.
        this.onBoardSession?.(launchedSession)
        this.ledger.attachSession(opened.task.id, opened.execution.id, launchedSession)
      }
      // A scheduled occurrence that failed before any session existed created
      // no real execution: refund the run it consumed and record why, so a
      // failed launch can never silently spend the user's run budget. A manual
      // run, and a launch that DID reach a session, are never refunded.
      if (schedule !== undefined && attached === undefined && launchedSession === undefined) {
        this.refundUnstartedSchedule(opened.task.id)
      }
      // A run that failed before its session existed leaves an isolated
      // checkout behind: it is closed here, with nothing to merge.
      if (attached === undefined && launchedSession === undefined) {
        await this.settleIsolation(opened.task.id, 'failed', true)
      }
      await this.settleAndNotify(opened.task.id, opened.execution.id, 'failed', error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * The deployment's current project: the workspace its registry reports as the
   * most recently used one.
   *
   * The board needs a single answer for the cards that were stored before a card
   * had to name a project (`core/card-project.ts`), and this is the same reading
   * the run of a card that names nothing already uses, so the migration and a run
   * can never disagree about which project a deployment is in. A board with no
   * registry — an embedded Host, a test — names no project at all and leaves such
   * a card exactly as it was.
   * @returns the workspace id of the current project, when one is known.
   */
  private currentProjectId(): string | undefined {
    return this.workspaceRegistry === undefined ? undefined : mostRecentWorkspaceId(this.workspaceRegistry.list())
  }

  /**
   * The workspace a card's run lands in: the handover bundle's pin, the card's
   * own pin, or the deployment's most recently used workspace.
   * @param task - the card being launched.
   * @returns the workspace id, when one is known.
   */
  private executionWorkspaceId(task: TaskRecord): string | undefined {
    return resolveExecutionWorkspaceId(task, this.currentProjectId())
  }

  /**
   * The path of a workspace on disk, when the deployment's registry knows it.
   * @param workspaceId - the workspace to look up.
   * @returns the workspace path, or undefined when the registry does not know it.
   */
  private workspacePathFor(workspaceId: string): string | undefined {
    const workspaces = this.workspaceRegistry?.list() ?? []
    return workspaces.find(workspace => workspace.id === workspaceId)?.path
  }

  /**
   * The board's own launch interception, the single gate every run passes.
   *
   * An extension that TAKES the run over or refuses it speaks first — its
   * decision is the provider's contract, not the board's test plumbing.
   * Anything the board itself would run then faces the test-infrastructure
   * hold: a card whose project cannot be tested yet does not start (design
   * 2026-12-13 §4.4).
   *
   * @param task - the card about to run.
   * @param context - how the run was requested.
   * @returns the launch decision, when there is one.
   */
  private interceptBoardLaunch(task: TaskRecord, context: TasksFlowLaunchContext): TasksFlowLaunchDecision | undefined {
    const decided = this.extensions.interceptLaunch(task, context)
    if (decided !== undefined && decided.kind !== 'local') return decided
    return this.testInfraLaunchHold(task) ?? decided
  }

  /**
   * The test-infrastructure hold of one launch, or nothing when the run may
   * go.
   *
   * A card is held when its OWN test gate is on, the workspace is in `auto`
   * mode, and the probe says the project cannot be tested yet (`missing` or
   * `broken`). `ready` and `no-code` let the run through exactly as it ran
   * before; a workspace the board cannot resolve, and a probe that cannot
   * speak, never hold anything — the hold must not become a new way to break
   * a working board. The board's own bootstrap card is never held: it is the
   * way out of the hold, and asking it for a passport it is building would
   * deadlock the queue.
   */
  private testInfraLaunchHold(task: TaskRecord): TasksFlowLaunchDecision | undefined {
    if (isTestInfraBootstrapCard(task)) return undefined
    if (testModeOf(task) === 'off') return undefined
    const workspaceId = this.executionWorkspaceId(task)
    if (workspaceId === undefined) return undefined
    if (resolveTestInfraMode(this.testInfraModes(), workspaceId) !== 'auto') return undefined
    const workspacePath = this.workspacePathFor(workspaceId)
    if (workspacePath === undefined) return undefined
    const probe = this.probeWorkspaceTestInfra(workspacePath)
    if (probe === undefined) return undefined
    if (probe.status === 'ready' || probe.status === 'no-code') {
      // Infrastructure the operator brought up by hand frees the mark on the
      // next launch attempt, without waiting for a bootstrap merge.
      if (isWaitingForTestInfra(task)) this.pendingTestInfraClears.add(task.id)
      return undefined
    }
    const carried = isWaitingForTestInfra(task) ? task.testInfraWait : undefined
    this.pendingTestInfraHolds.set(task.id, {
      workspaceId,
      since: carried?.since ?? this.now(),
      status: probe.status,
      ...(probe.reason === undefined ? {} : { reason: probe.reason }),
    })
    return {
      kind: 'refuse',
      code: 'test-infra',
      reason: 'the project test infrastructure is ' + probe.status + ' — '
        + (probe.reason ?? 'the board found no usable test passport')
        + '; the card waits in the queue for the bootstrap card',
    }
  }

  /**
   * The probe of one workspace, or undefined when it cannot answer at all.
   *
   * The probe itself never throws (contract: every failure is an outcome), but
   * an injected face might; a face that cannot speak must not stop a run that
   * would otherwise go.
   */
  private probeWorkspaceTestInfra(workspacePath: string, baseBranchOverride?: string): TestInfraProbeResult | undefined {
    const baseBranch = baseBranchOverride?.trim() || this.branchIsolationBaseBranch?.()?.trim()
    try {
      return this.testInfraProbe({
        workspacePath,
        ...(baseBranch === undefined || baseBranch === '' ? {} : { baseBranch }),
      })
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the test-infrastructure probe of ' + workspacePath + ' failed: '
        + (error instanceof Error ? error.message : String(error)))
      return undefined
    }
  }

  /**
   * The passport a card's own board test runs under, when the project has one
   * the board can trust.
   *
   * The passport is read from the BASE branch — the probe's business, never the
   * checkout the test runs in — so a card cannot substitute its own test by
   * committing a passport of its own (design 2026-12-13 §4.1). A project whose
   * infrastructure is not ready — `missing`, `broken`, `no-code`, or a
   * repository the board cannot resolve — hands the card test nothing, and the
   * board's global settings stand exactly as they did before passports existed.
   *
   * @param workspacePath - a repository the card works in, when one is known.
   * @param baseBranch - the branch the card merges back into, when it is known.
   * @returns the passport to resolve the test settings with, or undefined.
   */
  private cardTestPassport(workspacePath: string | undefined, baseBranch?: string): TestPassport | undefined {
    if (workspacePath === undefined) return undefined
    const probe = this.probeWorkspaceTestInfra(workspacePath, baseBranch)
    return probe?.status === 'ready' ? probe.passport : undefined
  }

  /**
   * The test-infrastructure state of one workspace, as data for the settings
   * surface: the configured mode and a fresh probe answer, the `no-code`
   * reason included. The board writes nothing here; the interface (task T4)
   * shows what this says.
   *
   * @param workspaceId - the workspace to answer for.
   * @returns the mode, and the probe outcome when one could run.
   */
  testInfraStatus(workspaceId: string): { mode: TestInfraMode; status?: TestInfraStatus; reason?: string } {
    const mode = resolveTestInfraMode(this.testInfraModes(), workspaceId)
    const workspacePath = this.workspacePathFor(workspaceId)
    const probe = mode === 'auto' && workspacePath !== undefined ? this.probeWorkspaceTestInfra(workspacePath) : undefined
    return {
      mode,
      ...(probe === undefined ? {} : { status: probe.status, ...(probe.reason === undefined ? {} : { reason: probe.reason }) }),
    }
  }

  /**
   * Re-read the doctor's config: call it when `doctorCron` or `doctorEnabled`
   * changed, so an edit re-arms the timers at the new points without waiting
   * for the next Host start. A workspace turned off loses its timer; one
   * turned on gets the next instant of its cron.
   */
  refreshTestDoctor(): void {
    this.testDoctor.refresh()
  }

  /**
   * The doctor's state for one workspace, as data for the settings surface
   * (task T4 shows it; the board itself writes no UI here): whether it is
   * active, the cron it follows, when the armed timer waits, and the last
   * recorded result.
   *
   * @param workspaceId - the workspace to answer for.
   * @returns the doctor state; `last` is absent until the first recorded tick.
   */
  testDoctorStatus(workspaceId: string): {
    enabled: boolean
    cron: string
    nextRunAt?: number
    last?: DoctorRunRecord
  } {
    const enabled = isDoctorActive(this.doctorEnabledFlags(), this.testInfraModes(), workspaceId)
    const nextRunAt = this.testDoctor.nextRunAt(workspaceId)
    const last = this.doctorResults.get(workspaceId)
    return {
      enabled,
      cron: resolveDoctorCron(this.doctorCrons(), workspaceId),
      ...(nextRunAt === undefined ? {} : { nextRunAt }),
      ...(last === undefined ? {} : { last }),
    }
  }

  /**
   * Ask for one doctor check NOW, outside the cron (the settings surface's
   * manual verify, design §4.5). Same pipeline, same rules, same record.
   *
   * @param workspaceId - the workspace to check.
   * @returns the run's result, or undefined when nothing ran (a check already
   *   in flight, or a probe that could not answer).
   */
  async runTestDoctor(workspaceId: string): Promise<DoctorRunRecord | undefined> {
    return await this.testDoctor.checkNow(workspaceId)
  }

  /**
   * The settings surface's read of every workspace's test infrastructure
   * (task T4, design §4.2, §4.5): the roster with each workspace's configured
   * mode, the fresh probe outcome where one runs, and the doctor's state — all
   * assembled from the Host methods the board already runs, so the two settings
   * surfaces read one source and can never disagree. It gathers facts only: no
   * mode is decided, no probe is invented and no doctor is armed here.
   *
   * A registry the deployment does not offer leaves an empty roster: there are
   * no workspaces to report, the same way the board's other registry-fed
   * surfaces degrade rather than guess.
   *
   * @returns one entry per workspace the registry knows, in registry order.
   */
  testInfraSnapshot(): TasksFlowTestInfraSnapshot {
    const workspaces = this.workspaceRegistry?.list?.() ?? []
    return {
      workspaces: workspaces.map(entry => {
        const infra = this.testInfraStatus(entry.id)
        const doctor = this.testDoctorStatus(entry.id)
        const title = (entry.title ?? '').trim()
        return {
          workspaceId: entry.id,
          title: title !== '' ? title : entry.path,
          mode: infra.mode,
          ...(infra.status === undefined ? {} : { status: infra.status }),
          ...(infra.reason === undefined ? {} : { reason: infra.reason }),
          doctorEnabled: doctor.enabled,
          doctorCron: doctor.cron,
          ...(doctor.nextRunAt === undefined ? {} : { nextRunAt: doctor.nextRunAt }),
          ...(doctor.last === undefined ? {} : { last: doctor.last }),
        }
      }),
    }
  }

  /**
   * Create the doctor's bug card — the board's only move on a broken base
   * (design 2026-12-13 §4.5). The card is the ordinary bug kind created with
   * the create-bug mechanics: an operator-visible Russian title, an English
   * model-facing brief carrying the report and the output tail. The dedup
   * happened before this call: a workspace has at most one open doctor card.
   *
   * @param workspaceId - the workspace whose base failed the check.
   * @param record - the tick that failed, verbatim.
   */
  private createTestDoctorBugCard(workspaceId: string, record: DoctorRunRecord): void {
    const workspace = (this.workspaceRegistry?.list() ?? []).find(entry => entry.id === workspaceId)
    const workspacePath = this.workspacePathFor(workspaceId) ?? ''
    const pathName = workspacePath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
    const title = (workspace?.title ?? '').trim()
    const projectName = title !== '' ? title : pathName !== '' ? pathName : workspaceId
    const brief = doctorBugBrief({
      projectName,
      baseBranch: this.branchIsolationBaseBranch?.()?.trim(),
      record,
    })
    this.applyBoardAction(crypto.randomUUID(), {
      kind: 'create',
      id: crypto.randomUUID(),
      input: {
        title: brief.title,
        description: brief.description,
        prompt: brief.prompt,
        expectedResult: brief.expectedResult,
        type: 'bug',
        workspaceId,
        tags: testDoctorTags(),
      },
    }, 'board')
  }

  /**
   * Run one ledger write with the test-infrastructure queue drained after it.
   *
   * The hold is recorded INSIDE the write (the launch gate runs there) and
   * carried out only once the write has landed — committed or thrown, the
   * recording stands because a refusal is itself the answer. Draining inside
   * the write would commit a half-applied document through the reentrant
   * ledger calls the queueing needs.
   */
  private withTestInfraDrain<T>(write: () => T): T {
    try {
      return write()
    } finally {
      this.drainTestInfraHolds()
    }
  }

  /** Carry out every hold and stale-clear the launch gate recorded this write. */
  private drainTestInfraHolds(): void {
    if (this.pendingTestInfraHolds.size === 0 && this.pendingTestInfraClears.size === 0) return
    const clears = [...this.pendingTestInfraClears]
    const holds = [...this.pendingTestInfraHolds.entries()]
    this.pendingTestInfraClears.clear()
    this.pendingTestInfraHolds.clear()
    for (const taskId of clears) this.releaseTestInfraWait(taskId)
    for (const [taskId, wait] of holds) {
      try {
        this.queueCardForTestInfra(taskId, wait)
      } catch (error) {
        safeConsoleError('[dsh-tasks-flow] the test-infrastructure hold of card ' + taskId + ' could not be queued: '
          + (error instanceof Error ? error.message : String(error)))
      }
    }
  }

  /**
   * Put one held card into the queue: mark the wait, and make sure the
   * workspace has exactly one open bootstrap card carrying the brief.
   *
   * A card whose run went through after all (an open execution) or that a
   * person archived leaves the queue on its own. Re-running an already waiting
   * card re-marks it — the probe answer may have changed from `missing` to
   * `broken` — and finds the existing bootstrap instead of duplicating it.
   */
  private queueCardForTestInfra(taskId: string, wait: TestInfraWait): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined || task.archivedAt !== undefined) return
    if (task.status === 'done' || hasOpenExecution(task)) return
    const bootstrap = openTestInfraBootstrap(this.ledger.allTasks(), wait.workspaceId)
    if (bootstrap === undefined) this.createTestInfraBootstrapCard(task, wait)
    else if (!(bootstrap.relatedTaskIds ?? []).includes(task.id)) {
      this.ledger.saveTaskRecord({
        ...bootstrap,
        relatedTaskIds: [...(bootstrap.relatedTaskIds ?? []), task.id],
        updatedAt: this.now(),
      })
    }
    this.ledger.saveTaskRecord(markTestInfraWaiting(task, wait, this.now()))
  }

  /**
   * Create the workspace's bootstrap card — the ONLY thing the board does
   * about a missing test infrastructure. The board never writes a repository
   * file itself (design 2026-12-13 §4.4): the card states the whole job in a
   * generated English brief, and a human starts its run.
   *
   * The card is a ROOT task (the design's kind; `NewTaskInput.boardOwned` is
   * the board-internal exemption that places it), isolated so its merge into
   * the base branch is the event that releases the queue, and with its OWN
   * test gate off, so the run that builds the passport is not held by the
   * missing passport it is there to build.
   */
  private createTestInfraBootstrapCard(waiting: TaskRecord, wait: TestInfraWait): void {
    const workspace = (this.workspaceRegistry?.list() ?? []).find(entry => entry.id === wait.workspaceId)
    const pathName = workspace === undefined ? '' : (workspace.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '')
    const title = (workspace?.title ?? '').trim()
    const projectName = title !== '' ? title : pathName !== '' ? pathName : wait.workspaceId
    const brief = testInfraBootstrapBrief({
      projectName,
      baseBranch: this.branchIsolationBaseBranch?.()?.trim(),
      probe: { status: wait.status, ...(wait.reason === undefined ? {} : { reason: wait.reason }) },
      waitingCard: {
        id: waiting.id,
        ...(waiting.number === undefined ? {} : { number: waiting.number }),
        title: waiting.title,
      },
    })
    const id = crypto.randomUUID()
    this.applyBoardAction(crypto.randomUUID(), {
      kind: 'create',
      id,
      input: {
        title: brief.title,
        description: brief.description,
        prompt: brief.prompt,
        expectedResult: brief.expectedResult,
        type: 'task',
        boardOwned: true,
        workspaceId: wait.workspaceId,
        isolationMode: 'worktree',
        testMode: 'off',
        tags: testInfraBootstrapTags(),
      },
    }, 'board')
    const created = this.ledger.getTask(id)
    if (created === undefined) return
    this.ledger.saveTaskRecord({
      ...created,
      relatedTaskIds: [...new Set([...(created.relatedTaskIds ?? []), waiting.id])],
      updatedAt: this.now(),
    })
  }

  /**
   * A branch that landed in the base branch is the board's cue to re-read the
   * project's test passport.
   *
   * Only the bootstrap card carries that cue: when it got home and the probe
   * now says READY, every card the workspace was holding comes off the wait
   * and goes back into an ordinary run. A ready passport with a waiting card
   * means the operator fixed the project by hand — the queue opens all the
   * same.
   */
  private afterBranchLanded(taskId: string): void {
    const merged = this.ledger.getTask(taskId)
    if (merged === undefined || !isTestInfraBootstrapCard(merged)) return
    const workspaceId = merged.workspaceId ?? ''
    const workspacePath = this.workspacePathFor(workspaceId)
    if (workspacePath === undefined) return
    const probe = this.probeWorkspaceTestInfra(workspacePath)
    if (probe === undefined || probe.status !== 'ready') return
    for (const waiting of testInfraWaitingTasks(this.ledger.allTasks(), workspaceId)) {
      try {
        this.releaseTestInfraWait(waiting.id)
        this.applyBoardAction(crypto.randomUUID(), { kind: 'run', taskId: waiting.id }, 'board')
      } catch (error) {
        safeConsoleError('[dsh-tasks-flow] the held card ' + waiting.id + ' could not start after the test infrastructure landed: '
          + (error instanceof Error ? error.message : String(error)))
      }
    }
  }

  /** Take the wait off one card: the state field and the display marker. */
  private releaseTestInfraWait(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined || !isWaitingForTestInfra(task)) return
    this.ledger.saveTaskRecord(clearTestInfraWaiting(task, this.now()))
  }

  /**
   * Prepare the isolated checkout a card run works in.
   *
   * The isolation is the card's own request and best effort: a card that does
   * not ask for it, a card whose workspace is not a git repository, and a card
   * whose workspace the registry does not know all run exactly as they ran
   * before — in the card's own workspace.
   * @param task - the card being launched.
   * @returns the prepared isolation, or undefined when the run is not isolated.
   */
  private prepareIsolation(task: TaskRecord): CardIsolation | undefined {
    const mode = task.isolationMode ?? DEFAULT_CARD_ISOLATION_MODE
    // A card whose KIND requires isolation always works in a checkout of its
    // own: an experiment changes code, and that code must not touch the
    // project it is tried in. Such a card is never run in the operator's own
    // checkout, so a checkout that could not be prepared stops the run.
    const kind = taskTypeOf(task)
    const isolated = mode === 'worktree' || isolationRequired(kind)
    if (!isolated) return undefined
    const workspaceId = this.executionWorkspaceId(task)
    if (workspaceId === undefined) return undefined
    const workspacePath = this.workspacePathFor(workspaceId)
    if (workspacePath === undefined) return undefined
    const baseBranch = this.branchIsolationBaseBranch?.()?.trim()
    const prepared = prepareCardIsolation(this.git, {
      cardId: task.id,
      title: task.title,
      workspacePath,
      ...(baseBranch === undefined || baseBranch === '' ? {} : { baseBranch }),
    })
    if (prepared.isolation === undefined) {
      safeConsoleError('[dsh-tasks-flow] card ' + task.id + ' runs without branch isolation: '
        + (prepared.reason ?? 'the isolated checkout could not be prepared'))
      if (isolationRequired(kind)) {
        // The kind of the card forbids running in the operator's own checkout,
        // so the run is refused instead of being carried out there: the work
        // of such a card must never touch the project it is tried in.
        throw new Error('the card is of kind ' + kind + ', which always runs in a checkout of its own, '
          + 'and that checkout could not be prepared: ' + (prepared.reason ?? 'unknown reason'))
      }
      return undefined
    }
    return prepared.isolation
  }

  /**
   * Prepare the artifacts directory of one card run.
   *
   * The directory lives inside the repository the run works in, so a run with
   * `workspace-write` may write into it, and the repository's own local
   * exclude file hides it from git: the operator's `git status` stays what it
   * was, and the leftover commit of the card never takes an artifact with it.
   *
   * An isolated run works in the card's own checkout, and a sandbox may forbid
   * it from writing into the root of the repository; such a run gets a
   * fallback directory inside its own checkout, which the same exclude pattern
   * hides.
   *
   * A run without a repository to work in (a workspace that is not a git
   * repository) gets no artifacts directory at all: there is nowhere to put it
   * that would not pollute the tree of the operator.
   *
   * @param task - the card being launched.
   * @param isolation - the isolation the run works under, when it has one.
   * @returns the prepared artifacts, or undefined when the run has none.
   */
  private prepareRunArtifacts(task: TaskRecord, isolation: CardIsolation | undefined): { path: string; fallbackPath?: string } | undefined {
    const workspaceId = this.executionWorkspaceId(task)
    const workspacePath = workspaceId === undefined ? undefined : this.workspacePathFor(workspaceId)
    // An isolated run knows its repository through the checkout it works in; a
    // run without isolation knows it through its own workspace.
    const repositoryRoot = isolation?.repositoryRoot
      ?? (workspacePath === undefined ? undefined : repositoryRootOf(this.git, workspacePath))
    if (repositoryRoot === undefined) return undefined
    const cardDirectory = isolation?.worktreePath
    const prepared = prepareArtifactsDirectory({
      repositoryRoot,
      cardId: task.id,
      ...(cardDirectory === undefined ? {} : { cardDirectory }),
    })
    if (prepared === undefined) return undefined
    return { path: prepared.path, ...(prepared.fallbackPath === undefined ? {} : { fallbackPath: prepared.fallbackPath }) }
  }

  /**
   * Close an isolated card run: keep the work, and let the base branch have it
   * only when no stage still stands in the way.
   *
   * The merge happens after the run ended, so the card's own branch is what
   * carries the work, and it happens ONLY when the run succeeded: the code a
   * failed run produced never reaches the base branch. It happens RIGHT AWAY
   * only when the card owes neither a review nor a test: every stage in
   * between judges the branch, and a merge before them would put the work in
   * the base branch before anybody has said it may. The outcome is written
   * back onto the card, and a merge that collides is reported with the paths
   * that collided instead of being forced through — the checkout stays alive
   * in that case, because that is where the conflict is resolved.
   *
   * A merge that collided starts the resolution: the board merges the base
   * branch into the card's branch inside the card's own checkout and lets the
   * model resolve the conflict there. The settlement of the run is DEFERRED
   * until that resolution concluded, so the card does not reach a terminal
   * column while its branch is still on its way into the base.
   *
   * @param taskId - the card whose run ended.
   * @param outcome - how the run ended.
   * @param abandoned - whether the run never reached its checkout.
   * @returns whether the isolation settled, or is waiting for a conflict to be
   * resolved.
   */
  private async settleIsolation(taskId: string, outcome: ExecutionOutcome, abandoned = false): Promise<'settled' | 'deferred' | 'none'> {
    if (this.settlingIsolations.has(taskId)) return 'settled'
    const task = this.ledger.getTask(taskId)
    const isolation = task?.isolation
    if (isolation === undefined || isolation.merge.status !== 'pending') return 'none'
    this.settlingIsolations.add(taskId)
    try {
      // A card that owes a review does NOT get its branch merged back yet:
      // the review judges the branch before the work may reach the base
      // branch. The same holds for a card whose test gate is on: the test
      // judges the SYNCHRONIZED branch, and only a green test lets the merge
      // carry that very tree into the base branch. The work is committed on
      // the card's branch and the merge stays pending until the stages in
      // between have passed — by verdicts of the board, or by the operator's
      // word.
      const reviewHolds = outcome === 'succeeded' && !abandoned && this.reviewOwed(task)
      const testHolds = outcome === 'succeeded' && !abandoned && task !== undefined && testModeOf(task) !== 'off'
      // A card whose KIND forbids the merge never gets one: the work stays on
      // the card's branch and the branch goes away with it. The ban belongs to
      // the kind of the card, so it holds even when the run succeeded and even
      // when the card owes a review — there is nothing to review once the work
      // is thrown away.
      const discard = outcome === 'succeeded'
        && !abandoned
        && (task === undefined ? false : mergeForbidden(taskTypeOf(task)))
      const settled = settleCardIsolation(this.git, isolation, {
        cardId: taskId,
        title: task?.title ?? '',
        ...(abandoned ? { abandoned: true } : {}),
        // Only a successful run is merged back. A failed or cancelled run
        // leaves its work on the card's branch and the base branch untouched.
        merge: outcome === 'succeeded',
        ...(discard ? { discard: true } : {}),
        ...((reviewHolds || testHolds) && !discard ? { defer: true } : {}),
      })
      this.ledger.setIsolation(taskId, settled)
      // A branch that came home is the board's cue to re-read the project's
      // test passport: the merged BOOTSTRAP card releases the queue it held
      // (design 2026-12-13 §4.4).
      if (mergeIsThrough(settled.merge.status)) this.afterBranchLanded(taskId)
      if (settled.merge.status === 'conflict') {
        // The collision is reported, and the settlement of the run waits: the
        // board opens the resolution only AFTER the waiting settlement is on
        // the books, because a resolution that comes out clean can finish the
        // merge on the spot — and the settlement must be there to be applied.
        safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not be merged back: '
          + (settled.merge.message ?? 'the merge conflicted') + '; the branch is kept for resolution')
        return 'deferred'
      }
      return 'settled'
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the isolated branch of card ' + taskId + ' could not be settled: '
        + (error instanceof Error ? error.message : String(error)))
      return 'settled'
    } finally {
      this.settlingIsolations.delete(taskId)
    }
  }

  /**
   * Start the resolution of a merge that collided when the run settled.
   *
   * The direction of the merge is reversed: the base branch is merged INTO the
   * card's branch, inside the card's own checkout, because the model cannot
   * write into the operator's checkout and therefore cannot resolve a conflict
   * there. The model gets a session in that checkout with the instruction to
   * resolve the conflict and commit it.
   *
   * There is no second review: the review judged the work, not the arithmetic
   * of two branches meeting, and the base keeps moving while a person looks at
   * anything, so a review after the collision would only owe another review.
   * When the resolution lands, the board goes on with the stages that follow:
   * the test of the synchronized branch, and only then the merge that carries
   * the tested tree into the base branch.
   *
   * @param taskId - the card whose merge conflicted.
   * @param task - the card.
   * @param isolation - the isolation whose merge conflicted.
   * @returns whether a resolution of the collision is now in flight.
   */
  private async startConflictResolution(taskId: string, task: TaskRecord, isolation: CardIsolation): Promise<boolean> {
    const prepared = prepareConflictResolution(this.git, isolation, { cardId: taskId, title: task.title })
    if (prepared.state === 'failed') {
      safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' cannot resolve its merge conflict: '
        + (prepared.message ?? 'the merge of the base branch into the card branch failed'))
      return false
    }
    if (prepared.state === 'ready') {
      // The synchronization came out clean: there is nothing for the model to
      // resolve. The branch now carries the base, and the stages that follow —
      // the test of the new tip and the merge — are the board's own pipeline.
      this.ledger.setIsolation(taskId, { ...isolation, sync: { status: 'merged' } })
      this.driveStages(taskId, { retest: true })
      return true
    }
    const conflicted: CardIsolation = {
      ...isolation,
      sync: {
        status: 'conflict',
        ...(prepared.conflicts === undefined ? {} : { conflicts: prepared.conflicts }),
        message: 'the base branch merged into the card branch and collided: the model resolves the conflict in the checkout of the card',
      },
    }
    this.ledger.setIsolation(taskId, conflicted)
    return this.openResolutionSession(taskId, task, conflicted, 'merge')
  }

  /**
   * Open the session in which the model resolves the collision that stands in
   * the checkout of the card.
   *
   * The merge is already left in place with its conflict markers — that is
   * what the synchronization step of the corresponding stage produced — so
   * this only launches the session and records what it has to finish.
   *
   * @param taskId - the card whose branch carries the collision.
   * @param task - the card.
   * @param isolation - the isolation the conflict is resolved in.
   * @param stage - which merge collided: the synchronization before the test,
   * the final merge after it, or the merge a person confirmed.
   * @returns whether a resolution session is now in flight.
   */
  private async openResolutionSession(taskId: string, task: TaskRecord, isolation: CardIsolation, stage: 'sync' | 'merge' | 'close'): Promise<boolean> {
    try {
      // Like the reviewer, the resolution card carries the work card's pinned
      // model and effort, so the same frozen catalog read decides the level.
      const { catalog } = await this.readRunCatalog()
      const sessionId = await this.runner.launch(this.conflictResolutionTask(task, isolation), {
        isolation,
        promptContext: { isolationPhase: 'conflict' },
        catalog,
      })
      this.conflictResolutions.set(taskId, { sessionId, startedAt: this.now(), isolation, stage })
      return true
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not start the session that resolves its merge conflict: '
        + (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  /**
   * The card a conflict-resolution session runs as.
   *
   * It is the card itself with the resolution instruction as its body: the
   * expected result and the report request belong to the card's own work, not
   * to the conflict, so they are left out here.
   *
   * @param task - the card whose merge conflicted.
   * @param isolation - the isolation the conflict is resolved in.
   * @returns the card the resolution session runs as.
   */
  private conflictResolutionTask(task: TaskRecord, isolation: CardIsolation): TaskRecord {
    return {
      ...task,
      prompt: conflictResolutionPromptSection(isolation),
      expectedResult: undefined,
      reportResults: false,
    }
  }

  /**
   * Read the conflict resolutions that are in flight.
   *
   * A resolution that succeeded is committed, and the board goes on with the
   * stages that follow the synchronization — no second review: the test judges
   * the new tip of the branch, and only a green test lets the merge carry that
   * tree into the base branch. A resolution that failed is not forced through:
   * the merge in the card's checkout is aborted, the base branch stays exactly
   * as it was, the card waits in the test column with the conflict on it, and
   * the operator decides.
   *
   * @param sessions - the roster the board just read.
   */
  private async pollConflictResolutions(sessions: readonly SessionSummary[]): Promise<void> {
    for (const [taskId, resolution] of [...this.conflictResolutions.entries()]) {
      let outcome: ExecutionOutcome
      try {
        // The roster this poll carries was read BEFORE the resolution may have
        // been opened, so a session it does not know yet is not a session that
        // is gone: the runner reads the roster again for it. A session that
        // really disappeared is reported as cancelled, and that decides the
        // resolution.
        const known = sessions.some(item => item.sessionId === resolution.sessionId)
        const inspected = known
          ? await this.runner.inspect(resolution.sessionId, resolution.startedAt, sessions)
          : await this.runner.inspect(resolution.sessionId, resolution.startedAt)
        if (inspected.outcome === 'pending') continue
        outcome = inspected.outcome
      } catch {
        // A transient inspection failure never decides a resolution.
        continue
      }
      this.conflictResolutions.delete(taskId)
      const task = this.ledger.getTask(taskId)
      const title = task?.title ?? ''
      let resolved = false
      if (outcome === 'succeeded') {
        // The model's resolution is committed, and only that. Nothing is
        // merged into the base branch from here: the pipeline that owns the
        // stage goes on with the test of the new branch tip, and only a green
        // test lets the merge be attempted.
        const finished = commitConflictResolution(this.git, resolution.isolation, { cardId: taskId, title })
        resolved = finished.resolved
        if (resolved) {
          this.ledger.setIsolation(taskId, { ...resolution.isolation, sync: { status: 'merged' } })
          safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' resolved its conflict with the base branch; the board goes on with the stages that follow')
        } else {
          abortCardMerge(this.git, resolution.isolation)
          this.ledger.setIsolation(taskId, {
            ...resolution.isolation,
            sync: { status: 'failed', ...(finished.message === undefined ? {} : { message: finished.message }) },
          })
          safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not finish the resolution of its conflict: '
            + (finished.message ?? 'the resolution was not committed; the merge was cancelled and the base branch is untouched'))
        }
      } else {
        // The model did not finish the resolution: the merge in the card's
        // checkout is aborted, so the conflict markers leave the files, and the
        // base branch stays exactly as it was.
        abortCardMerge(this.git, resolution.isolation)
        safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not resolve its merge conflict: the model did not finish the resolution; '
          + 'the merge was cancelled and the base branch is untouched')
      }
      if (resolved && resolution.stage === 'close') {
        // A person has judged this branch already — the confirmation stands
        // without another test. The board only carries the resolved branch home.
        const merged = mergeCardBranch(this.git, { ...resolution.isolation, sync: { status: 'merged' } }, { cardId: taskId, title })
        this.ledger.setIsolation(taskId, merged)
        if (!mergeIsThrough(merged.merge.status)) {
          safeConsoleError('[dsh-tasks-flow] the merge of card ' + taskId + ' did not come clean after the resolution: '
            + (merged.merge.message ?? 'the merge conflicted again') + '; the card waits for a person')
        } else {
          this.afterBranchLanded(taskId)
        }
      }
      await this.applyDeferredSettlement(taskId)
      this.savePhaseStatus(taskId)
      if (resolved && (resolution.stage === 'sync' || resolution.stage === 'merge')) {
        // The branch moved under any verdict that judged it before: the test
        // has to speak about the branch as it now stands.
        this.driveStages(taskId, { retest: true })
      }
      if (!resolved) this.markConflictForTest(taskId)
    }
  }

  /**
   * Park a card whose collision the resolution did not settle in the test
   * column.
   *
   * The card's work is not in the base branch and nobody will resolve it
   * again on its own, so it waits for a human, with the conflict on it. It
   * waits in the TEST column, not the review one: the stages before it have
   * already had their judges, and a collision with the base branch is not new
   * work to review.
   *
   * @param taskId - the card that waits for a human.
   */
  private markConflictForTest(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    if (task.status === 'test') return
    this.ledger.saveTaskRecord({ ...task, status: 'test', updatedAt: this.now() })
  }

  /**
   * Whether this card owes a review of its own work.
   *
   * The gate says the card wants a review; the MODE says who takes it. The
   * gate decides WHETHER the stage happens, not where the work happened: a
   * card without isolation is reviewed in its own workspace just the same,
   * so the column it waits in always has somebody working it.
   *
   * Both modes owe the same review of the same work, and both of them hold
   * the merge of an isolated card: the review judges the branch before the
   * work may reach the base branch, and the branch is released by the
   * approval — the board's own reviewer or the operator's word.
   *
   * @param task - the card in question.
   * @returns whether the card owes a review.
   */
  private reviewOwed(task: TaskRecord | undefined): boolean {
    if (task === undefined) return false
    // A card whose work never reaches the base branch has no diff to judge:
    // the review of such a card would judge work that is thrown away.
    if (mergeForbidden(taskTypeOf(task))) return false
    return task.needReview === true
  }

  /**
   * Whether the BOARD takes the review of this card.
   *
   * Every automatic level (`light`, `standard`, `full`) is the board's own
   * business: a separate reviewer session judges the work and its verdict is
   * applied when that session ends. The `manual` level waits for the
   * operator, and the board opens no reviewer for it.
   *
   * The level is read here, at the moment the review starts — never cached
   * on the card — so a level the operator changes while the card waits in
   * Review applies from the next review on.
   *
   * @param task - the card in question.
   * @returns whether the card owes an automatic review.
   */
  private automaticReviewOwed(task: TaskRecord | undefined): boolean {
    if (task === undefined) return false
    if (!this.reviewOwed(task)) return false
    return reviewIsAutomatic(reviewLevelOf(task))
  }

  /**
   * Start the automatic review of a card whose work just landed, when the card
   * owes one.
   *
   * The review is opened once per settled run: a card whose review is already
   * running is left alone, and a card that owes no review is left alone.
   *
   * @param taskId - the card whose run just settled.
   */
  private async maybeStartReview(taskId: string): Promise<void> {
    const task = this.ledger.getTask(taskId)
    if (!this.automaticReviewOwed(task) || task === undefined) return
    const isolation = task.isolation
    // An isolated card's review waits on its unmerged branch. A card without
    // isolation has no branch to merge, so its review starts as soon as the
    // run settled; a verdict it already carries concluded the work.
    if (isolation !== undefined) {
      if (isolation.merge.status !== 'pending') return
    } else {
      // A card without isolation has no branch to merge, so its review starts
      // as soon as the run settled; a verdict it already carries concluded the
      // work — unless that verdict was a RETURN: the work session has to
      // answer it, and the review that follows the return overwrites the
      // verdict with its own.
      const verdict = reviewVerdictOf(task)
      if (verdict !== undefined && verdict.status !== 'reformat' && verdict.status !== 'evidence') return
    }
    // A review that is already open is not opened twice.
    const state = this.reviews.get(taskId)
    if (state?.sessionId !== undefined) return
    await this.startReview(taskId, task, isolation)
  }

  /**
   * Start the automatic review of a card's work.
   *
   * The review opens in two steps. Step 0 is the board's own check of the
   * report: the board compares what the run wrote against the facts it reads
   * itself, and a report that does not match is sent back to the work session
   * without a reviewer and without a round. Step 1 opens the reviewer.
   *
   * The reviewer is a SEPARATE session: it never saw the code being written,
   * and it may not change anything. It opens in the card's own checkout — that
   * is where the changed files are — and it is told what to judge: the base
   * branch, the card's branch, the diff between them and what the run said it
   * produced.
   *
   * A reviewer that cannot be opened is a reviewer that says nothing, and
   * silence is not an approval: the round is recorded as silent and the card
   * follows the same path a rejection follows.
   *
   * @param taskId - the card under review.
   * @param task - the card.
   * @param isolation - the isolation the work lives in, when the card has one.
   * @param roundOverride - the round this review belongs to, when the caller
   *   knows it: a repeated review keeps the round the card already carries.
   */
  private async startReview(taskId: string, task: TaskRecord, isolation: CardIsolation | undefined, roundOverride?: number): Promise<void> {
    // Step 0: the board checks the report of the run against the facts of the
    // change BEFORE it opens a reviewer. A report that does not match goes back
    // into the very session the work happened in, and no reviewer is opened and
    // no review round is spent.
    const failures = this.reportCheckFailures(task, isolation)
    if (failures.length > 0) {
      const returns = this.reportReturns.get(taskId) ?? 0
      if (returns >= MAX_REPORT_CHECK_RETURNS) {
        // The work session keeps writing a report the board cannot accept:
        // the card stops moving and waits in the review column for a person.
        this.reportReturns.delete(taskId)
        this.markCardForReview(taskId)
        safeConsoleError('[dsh-tasks-flow] the report of card ' + taskId + ' did not pass the board\'s own check '
          + returns + ' times; the card waits for a person')
        return
      }
      this.reportReturns.set(taskId, returns + 1)
      safeConsoleError('[dsh-tasks-flow] the report of card ' + taskId + ' did not pass the board\'s own check: '
        + failures.join('; '))
      if (!this.sendReportRework(taskId, failures)) this.markCardForReview(taskId)
      return
    }
    this.reportReturns.delete(taskId)
    // The round of the review counts the ROUNDS THE CARD HAS SPENT: a
    // rejection spends one, a return spends none. The verdict the card carries
    // says which kind of round the last review was, so the round of the review
    // that follows is read off the card — and survives a restart of the Host
    // with it.
    const previous = reviewVerdictOf(task)
    const round = roundOverride ?? nextReviewRound(previous)
    const level = reviewLevelOf(task)
    // What the PREVIOUS round returned, when it returned something: the review
    // that follows a return has to look at the return first, and the verdict
    // that ordered it stays on the card as history until this review writes its
    // own.
    const returned = previous !== undefined && (previous.status === 'reformat' || previous.status === 'evidence')
      ? { kind: previous.status, reason: previous.reason }
      : undefined
    const brief = this.reviewBrief(task, round, returned)
    // The reviewer reads the card's work; it does not continue it. The card's
    // own prompt, its expected result and its report request belong to the
    // work, not to the review, and the handover bundle belongs to the run that
    // came before.
    const reviewer: TaskRecord = {
      ...task,
      prompt: reviewPromptSection(brief),
      expectedResult: undefined,
      reportResults: false,
      permission: 'read-only',
      handover: undefined,
      freeze: undefined,
      reuseSession: false,
      // The attachments belong to the work, not to the review, and the tag
      // prompts are the run's standing context: the reviewer gets neither.
      attachments: undefined,
      tags: [],
      // The skills the card names are for its WORK runs: the masked light
      // reviewer is served no skill tool, and the run-prompt section that
      // names these skills would describe a mechanism this session cannot use.
      // The reading levels keep the card's skills: they are not masked.
      skills: level === 'light' ? undefined : task.skills,
    }
    const title = task.number === undefined ? task.title : '#' + task.number + ' ' + task.title
    // The reviewer opens where the work is: the card's isolated checkout, or
    // — for a card without isolation — the card's own workspace, the
    // directory its run already worked in.
    const cwd = isolation?.worktreePath ?? this.workspacePathFor(this.executionWorkspaceId(task) ?? '')
    try {
      // The reviewer card carries the work card's pinned model and effort, so its
      // launch must resolve the effort against the SAME host catalog a work run
      // freezes. Without this read the runner has no capability evidence at all:
      // it drops a level the route really declares, warns as if the model had
      // refused it, and the reviewer silently runs at the model default.
      const { catalog } = await this.readRunCatalog()
      const sessionId = await this.runner.launch(reviewer, {
        sessionTitle: 'Review of ' + title,
        ...(cwd === undefined ? {} : { cwd }),
        catalog,
        // A light reviewer judges the account of the work, not the code, and
        // the prompt says nothing about tools: what a model may call is the
        // tool list its session serves, not a sentence it may ignore. The board
        // therefore masks the session down to the board's read-side tools and
        // the review tool before the first prompt. The mask belongs to this one
        // review — the session of a review is never reused.
        // The soft preset is the same review's other half: the mask decides
        // what the session may call, the preset decides what it is told — one
        // persona line instead of the deployment's full agent composition.
        ...(level === 'light'
          ? { toolMask: { allow: [...REVIEW_TOOL_ALLOWLIST] }, softAgentPreset: TASKS_FLOW_LIGHT_REVIEW_PRESET_ID }
          : {}),
      })
      this.reviews.set(taskId, { round, sessionId, startedAt: this.now() })
      this.writeReviewVerdict(taskId, {
        status: 'pending',
        reason: '',
        round,
        reviewedAt: this.now(),
        sessionId,
      })
    } catch (error) {
      if (isReviewMaskError(error)) {
        // The mask could not be applied, so the reviewer is NOT opened: a
        // reviewer whose session serves the project tools is a full reviewer
        // that believes it is a light one. The card waits for a person, and it
        // says why.
        const reason = 'the light review could not be isolated: '
          + (error instanceof Error ? error.message : String(error))
        safeConsoleError('[dsh-tasks-flow] ' + reason)
        await this.applyReviewVerdict(taskId, {
          status: 'unisolated',
          reason,
          round,
          reviewedAt: this.now(),
        })
        return
      }
      const reason = 'the reviewer session could not be started: ' + (error instanceof Error ? error.message : String(error))
      safeConsoleError('[dsh-tasks-flow] ' + reason)
      await this.applyReviewVerdict(taskId, {
        status: 'silent',
        reason,
        round,
        reviewedAt: this.now(),
      })
    }
  }

  /**
   * What a reviewer is told about the work it has to judge.
   *
   * The brief is deliberately small: the card id, the feature id when the card
   * hangs under a feature, the round and the level's own instruction. It
   * carries NO card text, NO diff and NO computed facts, because the reviewer
   * is a session of the same board and reads all of that itself by the id it
   * is given (see `docs/features/review.md`). Pasting the materials into
   * the prompt was the old way, and on a card with a big report it grew the
   * auditor prompt by hundreds of thousands of characters to hand over what the
   * reviewer could fetch in one call.
   *
   * @param task - the card under review.
   * @param round - which round of the review this is.
   * @param returned - what the previous round returned, when it returned
   * something.
   * @returns the brief.
   */
  private reviewBrief(task: TaskRecord, round: number, returned?: { kind: ReviewReturnKind; reason: string }): ReviewBrief {
    const feature = featureCardOf(this.ledger.allTasks(), task)
    return {
      taskId: task.id,
      round,
      level: reviewLevelOf(task),
      ...(feature === undefined ? {} : { featureId: feature.id }),
      // The board's global output settings, read fresh at the start of this
      // review: they shape the wording of the verdict text, never the verdict
      // itself, so a card carries nothing of its own here.
      output: this.reviewOutputSettings(),
      ...(returned === undefined ? {} : { returned }),
    }
  }

  /**
   * The commit a card's latest run started from, for a brief without a branch.
   *
   * A card without isolation worked in its own workspace, on the branch that
   * checkout holds, so there is no card branch to compare with. The run's own
   * report names the files it wrote: the commits that touched them ARE the
   * work, and the parent of the oldest of them is the base the work stands
   * on. A card whose report names no file has no such base, and the brief
   * then says that the change could not be read.
   *
   * @param task - the card under review.
   * @param checkout - the checkout the work happened in.
   * @returns the base commit, or undefined when the run left none to name.
   */
  private runBaseCommit(task: TaskRecord, checkout: string): string | undefined {
    const files = new Set<string>()
    for (const result of task.runResults ?? []) {
      for (const file of result.files ?? []) files.add(file)
    }
    if (files.size === 0) return undefined
    const log = this.git(checkout, ['log', '--format=%H', '--reverse', '--', ...files])
    if (log.code !== 0) return undefined
    const oldest = log.stdout.split(/\r?\n/).map(line => line.trim()).find(line => line !== '')
    if (oldest === undefined) return undefined
    const parent = this.git(checkout, ['rev-parse', oldest + '^'])
    if (parent.code !== 0) return undefined
    const value = parent.stdout.trim()
    return value === '' ? undefined : value
  }

  /**
   * The facts the board reads itself about the change a card's run produced.
   *
   * An isolated card gives the board facts of its own: the branch it lives on,
   * the commit it started from, the files the change touched and the commits
   * it carries beyond its base. A card without isolation gives the board
   * nothing — the base would have to be derived from the report that is under
   * test, and a check against itself proves nothing — so its facts stay empty
   * and only the report's own consistency is judged.
   *
   * Facts the board cannot read are facts it does not judge: an unreadable
   * checkout leaves the check with nothing to compare, and the report is not
   * sent back for a disagreement the board cannot prove.
   *
   * @param task - the card under review.
   * @param isolation - the isolation the work lives in, when the card has one.
   * @returns the facts the check may compare the report against.
   */
  private reportFacts(task: TaskRecord, isolation: CardIsolation | undefined): ReportFacts {
    if (isolation === undefined) return { isolated: false }
    const checkout = isolation.worktreePath
      ?? this.workspacePathFor(this.executionWorkspaceId(task) ?? '')
    const head = headCommitOf(this.git, checkout)
    const base = isolation.baseCommit ?? this.runBaseCommit(task, checkout)
    if (head === undefined || base === undefined) return { isolated: true }
    const changed = this.git(checkout, ['diff', '--name-only', base, head])
    const changedFiles = changed.code === 0
      ? changed.stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
      : []
    const log = this.git(checkout, ['log', '--format=%H%x1f%s', base + '..' + head])
    const commits: CommitFact[] = log.code === 0
      ? log.stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '').map(line => {
        const separator = line.indexOf('\u001f')
        return separator < 0
          ? { hash: line }
          : { hash: line.slice(0, separator), subject: line.slice(separator + 1) }
      })
      : []
    return { isolated: true, changedFiles, commits }
  }

  /**
   * What did not pass the board's own check of the report.
   *
   * The check runs before a reviewer is opened and judges the report of the
   * card's latest run: a card that asks for no report is not checked at all,
   * and a card whose run wrote no report is owned by the `report-missing`
   * code, so there is nothing here to judge.
   *
   * The length of the text of a report is not judged: a report is judged by
   * its meaning and its shape. What the check does notice is a text the board
   * itself cut while storing it — the work is asked to say it again within the
   * limit the operator configured.
   *
   * @param task - the card under review.
   * @param isolation - the isolation the work lives in, when the card has one.
   * @returns the list of what did not pass; an empty list means the report passed.
   */
  private reportCheckFailures(task: TaskRecord, isolation: CardIsolation | undefined): string[] {
    // A card that asks for no report has nothing to check.
    if (task.reportResults === false) return []
    const report = latestRunResult(task)
    // A run that wrote no report failed with `report-missing`, and that code
    // owns the case: the board does not judge a report that is not there.
    if (report === undefined) return []
    return checkRunReport({
      ...(report.result === undefined ? {} : { result: report.result }),
      ...(report.summary === undefined ? {} : { summary: report.summary }),
      ...(report.resultTruncated === true ? { resultTruncated: true } : {}),
      ...(report.summaryTruncated === true ? { summaryTruncated: true } : {}),
      steps: report.steps ?? [],
      files: report.files ?? [],
      commits: report.commits ?? [],
    }, this.reportFacts(task, isolation), this.textLimits())
  }

  /**
   * Send a card back because its report does not match the change.
   *
   * The work goes back into the very session the work happened in, through the
   * board's own rework path: the agent still holds everything it wrote, and
   * only its report has to change. No reviewer is opened and no review round
   * is spent — the card never reached a reviewer.
   *
   * @param taskId - the card whose report was sent back.
   * @param failures - what did not pass.
   * @returns whether the rework was started.
   */
  private sendReportRework(taskId: string, failures: readonly string[]): boolean {
    const instructions = reportCheckInstructions(failures)
    try {
      this.applyBoardAction(crypto.randomUUID(), { kind: 'rework', taskId, instructions, origin: 'report' }, undefined)
      return true
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the report of card ' + taskId + ' could not be sent back: '
        + (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  /**
   * Write the verdict of a review onto the card.
   *
   * The verdict is the board's history of the review: what the reviewer
   * decided, in its own words, and when. The board's own card view reads it
   * to say why a card is still waiting. A verdict that concludes its round is
   * appended to the card's review history in the same commit (see the ledger),
   * so the operator can later read WHEN each review of the card happened and
   * WHAT came out of it, not just the last word of the current round.
   *
   * @param taskId - the card under review.
   * @param verdict - the verdict to write.
   */
  private writeReviewVerdict(taskId: string, verdict: ReviewVerdict): void {
    this.ledger.setReviewVerdict(taskId, verdict)
  }

  /**
   * Apply the verdict of an automatic review.
   *
   * An approval hands the card to the pipeline that follows the review: the
   * branch is synchronized with the base branch, the test judges the
   * synchronized branch, and only a green test lets the merge carry that
   * tested tree into the base branch. A rejection sends the work back ONCE, in
   * the very session the work happened in, and the card is reviewed again. A
   * second rejection is final: the card waits in the review column and a human
   * decides. There is never a third round.
   *
   * @param taskId - the card under review.
   * @param verdict - the verdict to apply.
   * @returns what the verdict led to.
   */
  private async applyReviewVerdict(taskId: string, verdict: ReviewVerdict): Promise<ReviewOutcome> {
    const state = this.reviews.get(taskId)
    const round = state?.round ?? verdict.round
    this.writeReviewVerdict(taskId, { ...verdict, round })
    // The remarks of the review become open questions of the card, whatever the
    // outcome was: a remark is a question about the work, and a person — not
    // the reviewer — decides what happens to it.
    this.addReviewFindings(taskId, verdict.findings ?? [])
    if (verdict.status === 'approved') {
      this.reviews.delete(taskId)
      // The approval releases the branch to the board's pipeline: the
      // synchronization with the base branch, the test of the branch, and
      // only a green test opens the way to the merge.
      // An approval starts the review cycle again: the returns of the cycle
      // that just ended do not count against the next one.
      this.resetReviewReturns(taskId)
      // The card LEAVES the review column before the pipeline starts: the
      // stage that follows the review is the test of the branch, and the test
      // runs in the column of that stage. The column is not written by hand —
      // it is derived from the card's own state by the ONE settlement
      // derivation, exactly as the operator's own approval derives it before
      // it drives the same stages.
      this.savePhaseStatus(taskId)
      this.driveStages(taskId)
      return 'approved'
    }
    if (verdict.status === 'crashed') {
      // A reviewer session that died judged NOTHING: the board does not send the
      // work back for a fault that was not the work's, and it does not merge what
      // nobody approved. The card waits in the review column with the failure
      // named on it, and a person decides.
      this.reviews.delete(taskId)
      this.markCardForReview(taskId)
      return 'needs-human'
    }
    if (verdict.status === 'unisolated') {
      // A review that could not be isolated judged nothing: the board does not
      // send the work back for a fault that was not the work's, and it does
      // not merge what nobody approved. The card waits for a person.
      this.reviews.delete(taskId)
      this.markCardForReview(taskId)
      return 'needs-human'
    }
    const kind = this.returnKindOf(verdict)
    if (kind !== undefined) {
      // A RETURN: the report is not fit to read, or it claims what the facts do
      // not show. The work goes back into the very session it happened in, no
      // review round is spent and no automatic fix is started.
      //
      // The returns of one review cycle are limited: after the third the board
      // and the work session did not agree on the report, and a person decides.
      const task = this.ledger.getTask(taskId)
      const spent = task === undefined ? 0 : reviewReturnsUsed(task)
      if (spent >= MAX_REVIEW_RETURNS) {
        this.reviews.delete(taskId)
        this.markCardForReview(taskId)
        safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' spent ' + String(spent)
          + ' review returns; the board and the work session did not agree on the report, and the card waits for a person')
        return 'needs-human'
      }
      this.reviews.set(taskId, { round })
      this.spendReviewReturn(taskId)
      const sent = this.sendReturn(taskId, kind, verdict.reason, verdict.sessionId)
      if (sent) return 'returned'
      // A return that could not be delivered does not spend the limit and does
      // not fail the run: the card waits for a person in the review column.
      this.refundReviewReturn(taskId)
      this.reviews.delete(taskId)
      this.markCardForReview(taskId)
      return 'needs-human'
    }
    if (round < MAX_REVIEW_ROUNDS) {
      // The round counter survives the rejection: the review that follows the
      // rework is the next round, and it is the last one.
      this.reviews.set(taskId, { round })
      const sent = this.sendRework(taskId, verdict.reason, verdict.sessionId)
      if (sent) return 'rework'
      this.reviews.delete(taskId)
      this.markCardForReview(taskId)
      return 'needs-human'
    }
    this.reviews.delete(taskId)
    this.markCardForReview(taskId)
    return 'needs-human'
  }

  /**
   * The kind of a RETURN, read out of the verdict.
   *
   * @param verdict - the verdict to read.
   * @returns the kind of the return, or undefined when the verdict is not one.
   */
  private returnKindOf(verdict: ReviewVerdict): ReviewReturnKind | undefined {
    if (verdict.status === 'reformat' || verdict.status === 'evidence') return verdict.status
    return undefined
  }

  /**
   * Keep the remarks of a review on the card as open questions.
   *
   * A remark is a question about the work, and it lives exactly like a question
   * of the work itself: a person can close it and can escalate it into a card
   * of its own. The reviewer may not close it — the reviewer only delivers a
   * verdict.
   *
   * @param taskId - the card the remarks belong to.
   * @param findings - the remarks of the review.
   */
  private addReviewFindings(taskId: string, findings: readonly string[]): void {
    if (findings.length === 0) return
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    const existing = task.openQuestions ?? []
    // A remark that restates a question the card already carries — in other words
    // or in the same ones — is the same matter, and the card holds it once. The
    // reviewer is told not to repeat the card's questions; this is the board not
    // believing the instruction blindly.
    const asked = existing.map(question => questionFullText(question))
    const added: NewOpenQuestion[] = []
    const now = this.now()
    const limit = this.textLimits().runResultQuestionMaxLength
    for (const raw of findings) {
      const text = raw.trim()
      if (text === '' || asked.some(item => isSameQuestionText(item, text))) continue
      asked.push(text)
      // A remark longer than the board's limit is not cut away: the question
      // keeps its head and the rest goes into its own history, so the next
      // reviewer and the escalated card read the whole of the remark.
      const carried = carryQuestionText(text, limit)
      const entries: QuestionEntry[] = carried.carried.map((piece, index) => ({
        id: `question-entry-${String(now)}-${String(index + 1)}`,
        at: now,
        kind: 'comment',
        author: 'board',
        text: piece,
        // The remark is the board's carry of the question's own text, not a
        // comment someone made about it.
        carries: 'question',
      }))
      added.push({
        id: 'review-question-' + taskId + '-' + String(existing.length + added.length + 1),
        text: carried.text,
        raisedAt: now,
        status: 'open',
        source: 'review',
        // A remark of the review is always something a person has to decide:
        // the reviewer does not close questions and does not rank them.
        kind: 'decision',
        entries,
      })
    }
    if (added.length === 0) return
    // The numbering is the card's: a review remark takes the next number the
    // card has not spent, exactly like a question of the work.
    const numbered = appendOpenQuestions(task, added)
    this.ledger.saveTaskRecord({
      ...task,
      openQuestions: numbered.openQuestions,
      questionNextNumber: numbered.questionNextNumber,
      updatedAt: now,
    })
  }

  /**
   * Spend one return of the current review cycle of a card.
   *
   * The counter lives on the card, so it survives a restart of the Host.
   *
   * @param taskId - the card whose cycle spends a return.
   */
  private spendReviewReturn(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    this.ledger.saveTaskRecord({
      ...task,
      reviewReturns: reviewReturnsUsed(task) + 1,
      updatedAt: this.now(),
    })
  }

  /**
   * Give a return back to the cycle of a card.
   *
   * A return that could not be delivered does not count against the limit: the
   * board never sent the work back, so nothing was spent.
   *
   * @param taskId - the card whose cycle gives a return back.
   */
  private refundReviewReturn(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    const used = reviewReturnsUsed(task)
    if (used === 0) return
    this.ledger.saveTaskRecord({
      ...task,
      reviewReturns: used - 1,
      updatedAt: this.now(),
    })
  }

  /**
   * Start the review cycle of a card again: the returns of the cycle that just
   * ended do not count against the next one.
   *
   * @param taskId - the card whose cycle starts again.
   */
  private resetReviewReturns(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    if (task.reviewReturns === undefined) return
    // The counter is written as an explicit `undefined`: a whole-card write
    // keeps the fields its snapshot does not carry, so a snapshot that simply
    // dropped the counter would not clear it.
    this.ledger.saveTaskRecord({ ...task, reviewReturns: undefined, updatedAt: this.now() })
  }

  /**
   * Drive the stages that follow the review of a card: the synchronization of
   * the card's branch with the base branch, the test of the synchronized
   * branch, and — for a branch the test found green, or a card whose gate is
   * off — the merge into the base branch.
   *
   * The pipeline is the board's own work and it never asks for a second
   * review: a collision on the way is set up in the checkout of the card for
   * the model to resolve and commit, and the stages go on from there. A card
   * that owes a test waits in the test column while the pipeline runs; a red
   * or unanswered test, and a collision the model did not resolve, end the
   * drive and leave the card there for a person, with the base branch
   * untouched. One drive at a time per card: a drive that is already running
   * is not started twice, and the trigger reads the card afresh, so a drive
   * started from a verdict, a confirmation or a resolution sees whatever the
   * stages have produced by then.
   *
   * @param taskId - the card whose stages are driven.
   * @param options - `retest` forces the test even when the card already
   * carries a green result: the branch moved, so the verdict judges an
   * older tree than the one the merge would carry.
   */
  private driveStages(taskId: string, options: { retest?: boolean } = {}): void {
    if (this.stageRuns.has(taskId)) return
    this.stageRuns.add(taskId)
    void this.runStages(taskId, options.retest === true)
      .catch((error: unknown) => {
        safeConsoleError('[dsh-tasks-flow] the stages after the review of card ' + taskId + ' stopped: '
          + (error instanceof Error ? error.message : String(error)))
      })
      .finally(() => { this.stageRuns.delete(taskId) })
  }

  /**
   * The body of {@link driveStages}, step by step.
   *
   * Each step writes what it produced onto the card and recomputes the card's
   * column from it; nothing here stores a column of its own.
   *
   * @param taskId - the card whose stages are driven.
   * @param retest - whether the test has to speak about the branch again.
   */
  private async runStages(taskId: string, retest: boolean): Promise<void> {
    try {
      const task = this.ledger.getTask(taskId)
      if (task === undefined) return
      if (mergeForbidden(taskTypeOf(task))) return
      // The pipeline belongs to the moment a card gets past its review: a card
      // whose review has not approved yet is not this pipeline's business.
      if (this.reviewOwed(task) && reviewVerdictOf(task)?.status !== 'approved') return
      const mode = testModeOf(task)
      const isolation = task.isolation
      if (isolation === undefined) {
        // A card without isolation has no branch to synchronize and nothing to
        // merge: its automatic test judges the workspace the work already
        // stands in, and a green test closes the card.
        if (mode === 'auto' && (retest || task.testResult?.outcome !== 'passed')) {
          const result = await this.runBoardTest(taskId)
          if (result !== undefined && result.outcome === 'passed') {
            safeConsoleError('[dsh-tasks-flow] the board test of card ' + taskId + ' came out green; the card is done')
          } else if (await this.maybeAutoFix(taskId, result)) {
            return
          }
        } else if (mode === 'manual' && (retest || task.testResult === undefined)) {
          // The MANUAL mode runs the script all the same: the person judges the
          // report the board shows, not a report nobody produced.
          await this.runBoardTest(taskId)
        }
        this.savePhaseStatus(taskId)
        return
      }
      if (mergeIsThrough(isolation.merge.status) || isolation.merge.status === 'discarded') return
      let iso = isolation
      let forced = retest
      if (mode !== 'off' && iso.sync?.status !== 'merged') {
        // The test judges the SYNCHRONIZED branch, so the base goes into the
        // card's branch first — in the card's own checkout, never in the
        // operator's working copy.
        const prepared = prepareConflictResolution(this.git, iso, { cardId: taskId, title: task.title })
        if (prepared.state === 'failed') {
          iso = { ...iso, sync: { status: 'failed', ...(prepared.message === undefined ? {} : { message: prepared.message }) } }
          this.ledger.setIsolation(taskId, iso)
          safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not be synchronized with ' + iso.baseBranch + ': '
            + (prepared.message ?? 'the merge failed') + '; the card waits for a person')
          this.savePhaseStatus(taskId)
          return
        }
        if (prepared.state === 'conflicted') {
          iso = {
            ...iso,
            sync: {
              status: 'conflict',
              ...(prepared.conflicts === undefined ? {} : { conflicts: prepared.conflicts }),
              message: 'the base branch merged into the card branch and collided: the model resolves the conflict in the checkout of the card',
            },
          }
          this.ledger.setIsolation(taskId, iso)
          this.savePhaseStatus(taskId)
          await this.openResolutionSession(taskId, task, iso, 'sync')
          return
        }
        iso = { ...iso, sync: { status: 'merged' } }
        this.ledger.setIsolation(taskId, iso)
        // The branch moved under whatever test judged it before: the verdict
        // has to speak about the branch as it now stands.
        forced = true
      }
      if (mode === 'manual') {
        // The person judges the synchronized branch; the pipeline waits. The
        // board runs the script all the same, so the person sees what it found
        // instead of a card with nothing on it.
        if (retest || this.ledger.getTask(taskId)?.testResult === undefined) await this.runBoardTest(taskId)
        this.savePhaseStatus(taskId)
        return
      }
      if (mode === 'auto') {
        const current = this.ledger.getTask(taskId)
        if (forced || current?.testResult?.outcome !== 'passed') {
          const result = await this.runBoardTest(taskId)
          if (result === undefined || result.outcome !== 'passed') {
            // Red, silent, not configured or timed out: the base branch stays
            // untouched and the card waits in the test column — unless the card
            // has an automatic fix left, which the board spends by itself.
            if (await this.maybeAutoFix(taskId, result)) return
            this.savePhaseStatus(taskId)
            return
          }
        }
      }
      await this.mergeSynchronizedBranch(taskId, task, iso, 0)
    } finally {
      await this.applyDeferredSettlement(taskId)
    }
  }

  /**
   * Carry a branch the test found green into the base branch.
   *
   * The merge runs in the board's temporary checkout and moves the base
   * branch with `git update-ref`, so the base ends up holding EXACTLY the
   * tree the test judged, and the operator's working copy is not changed by
   * it. A collision is set up in the checkout of the card for the model; a
   * collision that the set-up itself resolves away is retried at once.
   *
   * @param taskId - the card whose branch is merged.
   * @param task - the card.
   * @param startIso - the isolation whose branch is synchronized and tested.
   * @param round - how many merge attempts came before this one.
   */
  private async mergeSynchronizedBranch(taskId: string, task: TaskRecord, startIso: CardIsolation, round: number): Promise<void> {
    const merged = mergeCardBranch(this.git, startIso, { cardId: taskId, title: task.title })
    this.ledger.setIsolation(taskId, merged)
    if (mergeIsThrough(merged.merge.status)) {
      safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' was tested green and merged into ' + merged.baseBranch)
      this.afterBranchLanded(taskId)
      this.savePhaseStatus(taskId)
      return
    }
    if (merged.merge.status !== 'conflict' || round >= MAX_MERGE_ROUNDS) {
      safeConsoleError('[dsh-tasks-flow] the merge of card ' + taskId + ' into ' + merged.baseBranch + ' did not go through: '
        + (merged.merge.message ?? 'the merge failed') + '; the card waits for a person')
      this.savePhaseStatus(taskId)
      return
    }
    safeConsoleError('[dsh-tasks-flow] the merge of card ' + taskId + ' into ' + merged.baseBranch
      + ' conflicted: the model gets the collision, and the merge is retried after it')
    const prepared = prepareConflictResolution(this.git, merged, { cardId: taskId, title: task.title })
    if (prepared.state === 'ready') {
      // The collision has nothing in it: the branch already carries the base,
      // and the same tested tree goes in on the retry.
      return this.mergeSynchronizedBranch(taskId, task, { ...merged, sync: { status: 'merged' } }, round + 1)
    }
    if (prepared.state === 'failed') {
      safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' cannot resolve its merge conflict: '
        + (prepared.message ?? 'the synchronization with the base branch failed') + '; the card waits for a person')
      this.savePhaseStatus(taskId)
      return
    }
    const conflicted: CardIsolation = {
      ...merged,
      sync: {
        status: 'conflict',
        ...(prepared.conflicts === undefined ? {} : { conflicts: prepared.conflicts }),
        message: 'the final merge collided and the collision was set up in the checkout of the card',
      },
    }
    this.ledger.setIsolation(taskId, conflicted)
    this.savePhaseStatus(taskId)
    await this.openResolutionSession(taskId, task, conflicted, 'merge')
  }

  /**
   * Carry the branch of a TEST the person confirmed into the base branch.
   *
   * The confirmation is the person's verdict on the synchronized branch, and
   * the merge is the board's own work: it happens BEFORE the card claims the
   * confirmation, so a merge that did not go through leaves the card in the
   * test column instead of lying about the base branch. A synchronization the
   * card never finished — a restart, or a confirmation while the resolution
   * was still open — is carried out first, so the base gets the tree the
   * person judged; a collision it leaves is set up for the model, and the
   * confirmation stands: no second test, no second review, only the branch
   * going home.
   *
   * @param taskId - the card the person confirmed.
   * @param card - the card as it stands before the confirmation lands.
   */
  private async mergeTestConfirmedCard(taskId: string, card: TaskRecord): Promise<void> {
    const isolation = card.isolation
    if (isolation === undefined) return
    if (mergeIsThrough(isolation.merge.status) || isolation.merge.status === 'discarded') return
    let iso = isolation
    if (iso.sync?.status !== 'merged') {
      const prepared = prepareConflictResolution(this.git, iso, { cardId: taskId, title: card.title })
      if (prepared.state !== 'ready') {
        iso = {
          ...iso,
          sync: {
            status: prepared.state === 'conflicted' ? 'conflict' : 'failed',
            ...(prepared.conflicts === undefined ? {} : { conflicts: prepared.conflicts }),
            message: prepared.message ?? 'the synchronization with the base branch did not come out clean',
          },
        }
        this.ledger.setIsolation(taskId, iso)
        if (prepared.state === 'conflicted') {
          await this.openResolutionSession(taskId, card, iso, 'close')
        } else {
          safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' could not be synchronized with ' + iso.baseBranch + ': '
            + (prepared.message ?? 'the merge failed') + '; the card waits for a person')
        }
        return
      }
      iso = { ...iso, sync: { status: 'merged' } }
      this.ledger.setIsolation(taskId, iso)
    }
    const merged = mergeCardBranch(this.git, iso, { cardId: taskId, title: card.title })
    this.ledger.setIsolation(taskId, merged)
    if (mergeIsThrough(merged.merge.status)) {
      safeConsoleError('[dsh-tasks-flow] card ' + taskId + ' was confirmed by a person and merged into ' + merged.baseBranch)
      this.afterBranchLanded(taskId)
      return
    }
    if (merged.merge.status === 'conflict') {
      safeConsoleError('[dsh-tasks-flow] the merge of card ' + taskId + ' into ' + merged.baseBranch + ' conflicted: '
        + (merged.merge.message ?? 'the merge conflicted') + '; the model gets the collision and the person keeps the confirmation')
      await this.openResolutionSession(taskId, card, merged, 'close')
      return
    }
    safeConsoleError('[dsh-tasks-flow] the merge of card ' + taskId + ' into ' + merged.baseBranch + ' did not go through: '
      + (merged.merge.message ?? 'the merge failed') + '; the card waits for a person')
  }

  /**
   * Re-derive the column of a card from what its stages have produced.
   *
   * The pipeline writes isolation and test results straight onto the record;
   * the column is never written by hand — it is recomputed from the gates, the
   * verdicts and the merge outcome the card now carries, and a card that
   * reached done has the work of closing the checkout and the branch.
   *
   * @param taskId - the card whose column is recomputed.
   */
  private savePhaseStatus(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    const before = this.statusMap()
    // The column comes from the ONE settlement derivation (issue #1826): a
    // card that reaches done and still carries an armed schedule returns to
    // the queue instead of closing, and the pipeline never quietly overrules
    // that with the bare phase column.
    const status = settledStatus(task, 'succeeded')
    if (status !== task.status) {
      this.ledger.saveTaskRecord({ ...task, status, updatedAt: this.now() })
    }
    this.closeIsolationOfDoneCard(taskId)
    this.emitStatusChanges(before)
  }

  /**
   * Finish what a confirmed phase leaves behind.
   *
   * A card that is done has its work in the base branch, so its checkout and
   * branch go. A review the operator just confirmed hands the card to the
   * board's pipeline: the synchronization with the base branch, the test of
   * the branch, and only a green test opens the way to the merge. A test was
   * merged before the action landed — there is nothing left to drive.
   *
   * @param taskId - the card the operator confirmed.
   * @param phase - the phase the card waited in.
   */
  private afterOperatorApproval(taskId: string, phase: HumanPhase): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    this.closeIsolationOfDoneCard(taskId)
    if (phase === 'review') this.driveStages(taskId)
  }

  /**
   * Send the work of a rejected card back, exactly once.
   *
   * The rework goes through the board's own rework action, so it continues in
   * the session the work happened in: the agent still has everything it wrote,
   * and only the reviewer's finding has to be added to it.
   *
   * @param taskId - the card whose work was sent back.
   * @param reason - what the reviewer found.
   * @param initiator - the session that delivered the verdict.
   * @returns whether the rework was started.
   */
  private sendRework(taskId: string, reason: string, initiator: string | undefined): boolean {
    try {
      this.applyBoardAction(crypto.randomUUID(), { kind: 'rework', taskId, instructions: reworkInstructionsFor(reason) }, initiator)
      return true
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the rework of card ' + taskId + ' could not be started: '
        + (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  /**
   * Send the work of a RETURNED card back, without spending a review round.
   *
   * The return goes through the board's own rework action, so it continues in
   * the session the work happened in: the agent still holds everything it
   * wrote, and only its REPORT has to change. The instructions say which kind
   * of return this is, so the work knows what it may touch.
   *
   * @param taskId - the card whose work was returned.
   * @param kind - the kind of the return.
   * @param reason - what the reviewer found.
   * @param initiator - the session that delivered the verdict.
   * @returns whether the return was delivered.
   */
  private sendReturn(taskId: string, kind: ReviewReturnKind, reason: string, initiator: string | undefined): boolean {
    try {
      this.applyBoardAction(
        crypto.randomUUID(),
        { kind: 'rework', taskId, instructions: returnInstructionsFor(kind, reason), origin: kind },
        initiator,
      )
      return true
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the return of card ' + taskId + ' could not be delivered: '
        + (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  /**
   * Park a card whose work the review did not approve in the review column.
   *
   * The work is not in the base branch and nobody is going to send it back
   * again, so the card waits for a human.
   *
   * @param taskId - the card that waits for a human.
   */
  private markCardForReview(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    if (task.status === 'review') return
    this.ledger.saveTaskRecord({ ...task, status: 'review', updatedAt: this.now() })
  }

  /**
   * Whether a phase session has outlived its term.
   *
   * The term is measured from when the session was opened (see
   * {@link PHASE_SESSION_TERM_MS}): a session still running past it has hung on
   * a tool call and will never end on its own, so the board concludes the phase
   * instead of polling a session that no longer answers.
   *
   * @param startedAt - when the phase session was opened.
   * @returns whether the term has passed.
   */
  private phaseSessionExpired(startedAt: number): boolean {
    return this.now() - startedAt > PHASE_SESSION_TERM_MS
  }

  /**
   * Whether a reviewer session is looking at a card's work right now.
   *
   * Such a card has no open execution, so the board would stand down and never
   * learn that the reviewer ended. A board that reads the roster while a
   * reviewer is running hears its verdict, and hears its silence.
   *
   * @returns whether a reviewer session is open.
   */
  private reviewInFlight(): boolean {
    for (const review of this.reviews.values()) {
      if (review.sessionId !== undefined) return true
    }
    return false
  }

  /**
   * Whether a collision is being resolved in a card's checkout right now.
   *
   * Like a reviewer session, a resolution session belongs to a card that has
   * no open execution: the run settled, the card waits in the test column, and
   * only the roster can say the resolution is over. Without this the idle
   * board would stand down and never commit what the model resolved.
   *
   * @returns whether a conflict-resolution session is open.
   */
  private conflictInFlight(): boolean {
    return this.conflictResolutions.size > 0
  }

  /**
   * Read the automatic reviews that are in flight.
   *
   * This is where a review verdict becomes real. A verdict the reviewer
   * delivered through the tool is applied HERE, when the session that spoke is
   * over, and not at the tool call: until the reviewer is gone the card's
   * checkout is its reading room, and the merge an approval performs removes
   * that checkout from under a session still working in it. A card that claims
   * an approval while its reviewer is still alive is claiming something the
   * board has not done.
   *
   * A session that ends with no verdict recorded leaves one the board writes
   * itself, and the two kinds of nothing are told apart: a session that finished
   * and said nothing is silent, and a session that died before saying anything
   * crashed. Both are heard here — an entry stays in {@link reviews} until its
   * session really ends, so a crash is a state on the card and not silence in the
   * board's memory. Neither kind of nothing is an approval.
   *
   * @param sessions - the roster the board just read.
   */
  private async pollReviews(sessions: readonly SessionSummary[]): Promise<void> {
    for (const [taskId, review] of [...this.reviews.entries()]) {
      if (review.sessionId === undefined || review.startedAt === undefined) continue
      let outcome: ExecutionOutcome
      try {
        // The roster this poll carries was read BEFORE the reviewer may have
        // been opened, so a session it does not know yet is not a session that
        // is gone: the runner reads the roster again for it.
        const known = sessions.some(item => item.sessionId === review.sessionId)
        const inspected = known
          ? await this.runner.inspect(review.sessionId, review.startedAt, sessions)
          : await this.runner.inspect(review.sessionId, review.startedAt)
        if (inspected.outcome === 'pending') {
          // A reviewer still running past its term has hung on a tool call: it
          // will never end this turn, and polling it would park the card in the
          // review column for ever. The board concludes the round the way a
          // session that never finished is concluded — a recorded verdict is
          // still applied, and without one the round is a crash for a person.
          if (!this.phaseSessionExpired(review.startedAt)) continue
          outcome = 'failed'
        } else {
          outcome = inspected.outcome
        }
      } catch {
        // A transient inspection failure never decides a review.
        continue
      }
      const task = this.ledger.getTask(taskId)
      const stored = task === undefined ? undefined : reviewVerdictOf(task)
      // A round that is already concluded is not concluded twice: the operator
      // can settle a card while its reviewer is still running, and the board's
      // own action must not then undo what a human decided.
      if (stored !== undefined && stored.round === review.round && reviewIsConcluded(stored.status)) continue
      // The recorded verdict is read back off the card when the board's memory
      // lost it, so a card and its review cannot drift apart.
      const recorded = review.recorded
        ?? (stored !== undefined && stored.round === review.round && stored.status === 'recorded' ? stored : undefined)
      await this.applyReviewVerdict(taskId, verdictAtSessionEnd({
        ...(recorded === undefined ? {} : { recorded }),
        round: review.round,
        outcome,
        endedAt: this.now(),
        sessionId: review.sessionId,
      }))
    }
  }

  /**
   * Record the verdict of an automatic review.
   *
   * This is the board's own face for the review tool: the verdict is a phase
   * of the card's life, not a card edit, so it is decided here and not through
   * the generic action path.
   *
   * Nothing is APPLIED here. The decision is written onto the card as
   * `recorded` and kept in the review state, and {@link pollReviews} applies it
   * when the reviewer session ends — because that session is still sitting in
   * the card's checkout, and an approval merges the branch and removes it.
   *
   * A verdict needs a live reviewer session to be recorded at all: the entry
   * between two rounds has no session, and a card's own work session is not the
   * session that was asked to judge the work.
   *
   * @param taskId - the card under review.
   * @param verdict - what the reviewer decided.
   * @returns the answer the reviewer session reads.
   */
  async recordReviewVerdict(taskId: string, verdict: ReviewVerdictInput): Promise<ReviewVerdictAnswer> {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return { ok: false, message: 'task not found: ' + taskId }
    const state = this.reviews.get(taskId)
    if (state === undefined) return { ok: false, message: 'this card is not waiting for a review verdict' }
    if (state.sessionId === undefined) {
      return { ok: false, message: 'this card has no reviewer session running, so there is no review to deliver a verdict to' }
    }
    // Both forms of the verdict are read here: the old `{ approved, reason }`
    // and the new `{ outcome, reason, findings }`. A provider that has not
    // been updated keeps working.
    const read = normalizeVerdictInput(verdict)
    if ('error' in read) return { ok: false, message: read.error }
    const reason = read.reason
    if (state.recorded !== undefined) {
      const said = state.recorded.decision ?? 'unknown'
      return {
        ok: false,
        message: 'this review already delivered its verdict (' + said + ', round ' + state.recorded.round
          + '); the board applies it when this session ends, and a second verdict from the same review is not read',
      }
    }
    const recorded: ReviewVerdict = {
      status: 'recorded',
      decision: read.outcome,
      reason,
      round: state.round,
      reviewedAt: this.now(),
      sessionId: state.sessionId,
      ...(read.findings.length === 0 ? {} : { findings: read.findings }),
    }
    this.writeReviewVerdict(taskId, recorded)
    state.recorded = recorded
    return {
      ok: true,
      outcome: 'recorded',
      message: 'Your verdict is recorded on the card. The board applies it — the merge, the rework, the return, or the card going to a person — when this review session ends, so finish the session now: while it runs the card stays in the review phase and its checkout stays yours to read.',
      verdict: { status: recorded.status, reason: recorded.reason, round: recorded.round },
    }
  }


  /**
   * Run the BOARD's own test on a card and write what it found onto the card.
   *
   * This is the board running the project's test script, not a model running
   * anything: the script lives in the repository, the board knows only the
   * command that runs it, and the report the script writes is the only thing
   * that decides whether the test was red.
   *
   * The test runs in a temporary checkout — at the tip of the card's own
   * branch for an isolated card, at the HEAD of the working copy for a card
   * without isolation — and that checkout is gone when the run ends. The
   * operator's own checkout is never written to.
   *
   * The result is written on the card: the outcome, the command, the exit
   * code, the duration, the checks of the report, the tail of the output and
   * the commit the test ran on.
   *
   * @param taskId - the card under test.
   * @returns the record that was written on the card, or undefined when the card is unknown.
   */
  async runBoardTest(taskId: string): Promise<CardTestResult | undefined> {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return undefined
    const isolation = task.isolation
    const workspacePath = isolation === undefined
      ? this.workspacePathFor(this.executionWorkspaceId(task) ?? '')
      : undefined
    // The number of the attempt lives on the card: a run wipes the test result,
    // and the counter of attempts must survive that.
    const attempt = Math.max(task.testAttempt ?? 0, task.testResult?.attempt ?? 0) + 1
    // While the board's own script is at work, the card waits for nobody: the
    // moves of a person would only sign for a verdict that is not theirs.
    this.setTestRunning(taskId, true)
    let result: CardTestResult
    try {
      // The project's own test wins: the passport the probe read from the base
      // branch is what the card is judged with, and the board's global command
      // stands behind it for the projects that have no passport.
      const passport = this.cardTestPassport(isolation?.repositoryRoot ?? workspacePath, isolation?.baseBranch)
      result = await runCardTest({
        git: this.git,
        cardId: taskId,
        settings: this.boardTestSettings(),
        passport,
        ...(isolation === undefined ? {} : { isolation }),
        ...(workspacePath === undefined ? {} : { workspacePath }),
        attempt,
        now: () => this.now(),
      })
    } finally {
      this.setTestRunning(taskId, false)
    }
    this.ledger.setTestResult(taskId, result)
    return result
  }

  /**
   * Say on the card whether the board's own script is at work on it right now.
   *
   * The mark is what makes the buttons of the test stage inactive while the
   * script runs: the card waits for nobody then, and the board is on it.
   *
   * @param taskId - the card under test.
   * @param running - whether the script is running.
   */
  private setTestRunning(taskId: string, running: boolean): void {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return
    if ((task.testRunning === true) === running) return
    this.ledger.saveTaskRecord({ ...task, testRunning: running, updatedAt: this.now() })
  }

  /**
   * Spend one automatic fix on a red test, when the card has one left.
   *
   * The board's own budget of fixes belongs to the card: the counter of spent
   * fixes lives on the card itself and counts the fixes the board spent IN A
   * ROW. A person who sends the card back to work ends that streak, so the
   * counter starts again at zero for the fixes a person ordered.
   *
   * Only a RED test may be fixed by the board. A report that never arrived, a
   * board without a test command and a script that timed out are not failures
   * of the work: the card waits for a person, and no fix is spent on it.
   *
   * The fix is an ordinary new run of the card: the red checks and the tail of
   * the script's output go to the agent in a separate prompt section. The cycle
   * starts again at the review when the run settles, so the work is judged
   * again before it is tested again.
   *
   * The board does not spend a fix on a card that is busy or that already waits
   * for a person: a card with an open run is the board's own business, and a
   * card that waits for a person is answered by that person.
   *
   * @param taskId - the card whose test came out red.
   * @param result - what the test found.
   * @returns whether a fix was started.
   */
  private async maybeAutoFix(taskId: string, result: CardTestResult | undefined): Promise<boolean> {
    const task = this.ledger.getTask(taskId)
    if (task === undefined) return false
    const decision = decideAutoFix({
      mode: testModeOf(task),
      budget: autoFixBudget(task),
      spent: normalizeAutoFixSpent(task.testAutoFixSpent) ?? 0,
      outcome: result?.outcome ?? 'no-report',
    })
    if (!decision.rework) return false
    if (hasOpenExecution(task)) return false
    const instructions = testReworkInstructions({ ...task, testResult: result })
    // The fix is spent on the card: the counter of spent fixes grows by one,
    // the branch is no longer synchronized with the base branch, because the
    // work of the card moved again, and the verdict of the review that judged
    // the old work goes with it — the cycle starts at the review again.
    const spent = (normalizeAutoFixSpent(task.testAutoFixSpent) ?? 0) + 1
    const isolation = task.isolation === undefined ? undefined : { ...task.isolation, sync: undefined, review: undefined }
    this.ledger.saveTaskRecord({ ...task, isolation, testAutoFixSpent: spent, updatedAt: this.now() })
    try {
      this.applyBoardAction(crypto.randomUUID(), { kind: 'rework', taskId, instructions, origin: 'test' })
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the automatic fix of card ' + taskId + ' could not be started: '
        + (error instanceof Error ? error.message : String(error)))
      return false
    }
    safeConsoleError('[dsh-tasks-flow] the board test of card ' + taskId + ' came out red; the board starts fix '
      + spent + ' of ' + decision.budget)
    return true
  }

  /**
   * Apply the settlement that waited for a merge conflict to be resolved.
   *
   * @param taskId - the card whose settlement was deferred.
   */
  private async applyDeferredSettlement(taskId: string): Promise<void> {
    const deferred = this.deferredSettlements.get(taskId)
    if (deferred === undefined) return
    this.deferredSettlements.delete(taskId)
    const statuses = this.statusMap()
    this.ledger.settle(taskId, deferred.executionId, deferred.outcome, deferred.error, deferred.summary)
    this.closeIsolationOfDoneCard(taskId)
    this.emitStatusChanges(statuses)
    this.extensions.emitExecutionSettled({
      taskId,
      executionId: deferred.executionId,
      outcome: deferred.outcome,
      ...(deferred.error === undefined ? {} : { error: deferred.error }),
    })
  }

  /**
   * Delete the branch of a card that reached `done`.
   *
   * The branch is the card's own work and it lives until the card is done: a
   * card that failed, that waits for a review, or whose merge conflicted keeps
   * its branch, so nothing the run produced is thrown away by the board. A
   * card in `done` has its work in the base branch, and its branch goes then.
   *
   * A card whose work was DISCARDED is the other case: nothing of it is in
   * the base branch and never will be, so the branch goes with the card that
   * owns it — the work of such a card is thrown away on purpose.
   *
   * @param taskId - the card that may have closed.
   */
  private closeIsolationOfDoneCard(taskId: string): void {
    const task = this.ledger.getTask(taskId)
    const isolation = task?.isolation
    if (task === undefined || isolation === undefined) return
    if (task.status !== 'done') return
    // A card whose work was discarded has no branch left: the settlement
    // removed it on purpose, together with the checkout of the card.
    if (isolation.merge.status === 'discarded') return
    if (isolation.merge.status !== 'merged' && isolation.merge.status !== 'no-changes') return
    if (this.deletedIsolationBranches.has(taskId)) return
    this.deletedIsolationBranches.add(taskId)
    // The checkout of the card goes with a merge that came through — it was
    // removed by the merge itself; a card closed without one (a restart, a
    // settle-time merge that skipped the worktree) still has its checkout,
    // and a done card never comes back to it.
    if (!deleteCardBranch(this.git, isolation)) {
      safeConsoleError('[dsh-tasks-flow] the branch ' + isolation.branch + ' of the done card ' + taskId + ' could not be deleted')
    }
  }

  /**
   * Read the model catalog one run group freezes. The catalog is what decides
   * whether a card's pinned reasoning level may be sent to the session.
   */
  private async readRunCatalog(): Promise<FrozenRunCatalog> {
    return { catalog: await this.modelCatalog() }
  }

  /**
   * A {@link RunCatalogFreezer} that reads once and hands the SAME value to
   * every later caller of one run group. A read that fails is not cached: the
   * next member reads again, exactly as a per-execution read would have.
   */
  private catalogFreezerForRunGroup(): RunCatalogFreezer {
    let pending: Promise<FrozenRunCatalog> | undefined
    return () => {
      pending ??= this.readRunCatalog().catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return pending
    }
  }

  /**
   * Give back the occurrence a launch consumed, for a launch that never reached
   * a session: a failed launch, or one the Host abandoned while it was still
   * waiting for an admission slot. A manual run, and a launch that DID reach a
   * session, are never refunded.
   */
  private refundUnstartedSchedule(taskId: string): void {
    this.ledger.refundScheduledOccurrence(taskId, this.now())
    // The refund runs after the fire already armed the next target, and a
    // refunded occurrence can restore one the fire had just cleared (a rule
    // that spent its last run). Re-arm so the restored occurrence is served
    // at its own instant rather than lost until some unrelated write.
    this.refreshSchedule()
  }

  /**
   * Note that a session moved on.
   *
   * The operator wrote a comment on a card and went on with the session the
   * work happened in. That conversation is a step of the card like any other:
   * the card goes back to the running column, the badge counts the step, and
   * the run settles on the turn that follows.
   *
   * The board learns about it from the session stream, so no poll of the
   * session roster is needed: the moment the conversation moves on is the
   * moment the card takes its next step. A card that waits for nobody is left
   * alone — only a card the operator sent back to work waits for its
   * conversation.
   *
   * @param sessionId - the session that moved on.
   * @param time - the instant of that activity, in ms epoch.
   */
  observeSessionActivity(sessionId: string, time: number): void {
    const watched = this.ledger.runtimeView().watchedSessions.find(entry => entry.sessionId === sessionId)
    if (watched === undefined) return
    // Nothing that happened before the operator asked belongs to the
    // conversation that follows it.
    if (time <= watched.since) return
    const before = this.statusMap()
    const executionId = this.ledger.continueSession(watched.taskId, sessionId, watched.since)
    if (executionId === undefined) return
    this.emitStatusChanges(before)
  }

  /**
   * Note that the operator went on with the conversation of a card.
   *
   * The conversation in which the work of a card happened IS the work of the
   * card: the operator's own words in that session are a step of the card like
   * any other. The card leaves the column it waits in — a card that was
   * finished goes back to work — the badge counts the step, and the error
   * state of the run the conversation took back is gone.
   *
   * The board learns about it from the session stream, so no poll of the
   * session roster is needed: the moment the operator writes is the moment the
   * card takes its next step.
   *
   * @param sessionId - the session the operator wrote into.
   * @param time - the instant the operator wrote, in ms epoch.
   */
  observeOperatorMessage(sessionId: string, time: number): void {
    const before = this.statusMap()
    const opened = continueCardOnOperatorMessage(this.ledger, sessionId, time)
    if (opened.length === 0) return
    this.emitStatusChanges(before)
  }

  /**
   * One roster pass, and whether it could read the session tree.
   *
   * The board reads the DSH session roster only while it has something the
   * roster can decide: an execution to inspect, or a card parked in the running
   * column whose verdict may arrive from a settle this process never saw. That
   * gate is what removes the cost the reporter measured — `session/list`
   * rebuilds every persisted session row (string conversion, object allocation,
   * a stat per record), and an idle board with no tasks was paying it every few
   * seconds forever.
   *
   * A reviewer session is one more thing the roster can decide: a card that
   * waits for a verdict has no open execution, so an idle board that stood
   * down would never learn that the reviewer ended without a verdict — and
   * silence is never an approval. A conflict-resolution session decides the
   * same way: the board must hear that the model finished resolving, or died
   * trying, before it goes on with the synchronized branch.
   * @returns whether the roster was readable (an idle pass counts as readable).
   */
  private async pollSessions(): Promise<boolean> {
    if (this.disposed) return true
    const runtime = this.ledger.runtimeView()
    if (!this.active) {
      // A disabled board still settles the runs it opened before it was
      // switched off, and re-reads the roster while a card sits in the running
      // column. With neither, the poll is a no-op.
      if (runtime.openExecutions.length === 0 && runtime.armedSchedules === 0) return true
    } else if (!runtime.needsSessionState && !this.awaitingRoster && !this.reviewInFlight() && !this.conflictInFlight()) {
     // Idle board: nothing to reconcile, nothing to count, and its own state
     // is already confirmed. Keep the last power reading (a stale count only
     // delays the release of the idle-sleep assertion, never starts one) and
     // stand down.
     return true
   }
    const running = await this.runner.listRunning()
    const previous = this.power.snapshot()
    if (!running.known) {
      this.rosterKnown = false
      this.power.updateReasons({
        // The roster could not be read, so the board cannot prove that none of
        // its own work is running: it keeps the hold and says so, instead of
        // releasing on a missing reading.
        runningTasks: previous.runningTasks,
        pendingLaunches: ownPendingLaunches(runtime),
        armedSchedules: runtime.armedSchedules,
        sessionStateKnown: false,
      })
      return false
    }
    // Fold whatever the board can already decide before spending inspection
    // RPCs: a team run whose Lead recorded its verdict, and any lineage whose
    // members are all settled. Idempotent, so an already folded board is free.
    const foldedBefore = this.statusMap()
    this.ledger.finalizeReadyRuns()
    this.emitStatusChanges(foldedBefore)
    // Read after the RPC so executions attached while it was in flight are
    // included in this pass, matching the former full-state snapshot timing.
    const current = this.ledger.runtimeView()
    this.rosterKnown = true
    this.awaitingRoster = false
    this.power.updateReasons({
      // Only the board's own sessions count. The roster also holds the
      // operator's own conversations and other boards' card runs; those are
      // not this board's business and must not keep its hold up.
      runningTasks: ownRunningSessions(current, running.items),
      pendingLaunches: ownPendingLaunches(current),
      armedSchedules: current.armedSchedules,
      sessionStateKnown: true,
    })
    // No unconditional emit here: real changes already emit through the
    // ledger subscription (settles) and the gated power listener above.
    await this.reconcileExecutions(running.items, current.openExecutions)
    await this.pollConflictResolutions(running.items)
    await this.pollReviews(running.items)
    return true
  }

  /**
   * The session a run may continue in, for a card that opted into reuse
   * (issue #1419). Reuse requires positive evidence that the previous session
   * is present, idle, and not archived, and that evidence must be read for THIS
   * launch: an idle board no longer polls, so a roster cached from an earlier
   * pass could be hours old — either refusing a session that has been idle all
   * along, or prompting into one that started running since. A card that did not
   * opt in reads no roster at all, and a read that fails mints a fresh
   * conversation exactly as an unknown roster always did.
   * @param task - the task about to run.
   * @returns the session id to continue in, or undefined for a fresh session.
   */
  private async reuseSessionFor(task: TaskRecord): Promise<string | undefined> {
    if (task.reuseSession !== true) return undefined
    const decision = await this.reuseDecision(task, false)
    if (decision.sessionId !== undefined) return decision.sessionId
    if (decision.archivedSessionId !== undefined) {
      safeConsoleWarn(`[dsh-tasks-flow] session reuse skipped for task ${task.id}: session ${decision.archivedSessionId} is archived, starting a fresh conversation`)
    }
    return undefined
  }

  /**
   * One reuse decision for this launch: the session to continue in, or nothing
   * plus the reason nothing was chosen, so each caller can report it.
   *
   * Reuse never targets a session in the Workspace registry's archive set
   * (issue #2068). The Host's archived-session gate rejects the first step of a
   * turn in an archived session before any model request is issued, so the
   * run would settle as the opaque failure `agent turn ended without
   * completing: blocked` — the fate of every scheduled run of a card whose
   * conversation the user archived while cleaning the sidebar. Starting a fresh
   * conversation is the only safe answer: archiving is a live user decision,
   * and the board must not unarchive a conversation behind the user's back to
   * keep reusing it.
   * @param task - the task about to run.
   * @param force - reuse without the card's own opt-in (a rework).
   * @returns the reuse decision for this launch.
   */
  private async reuseDecision(task: TaskRecord, force: boolean): Promise<ReuseDecision> {
    let running: Awaited<ReturnType<HostExecutionRunner['listRunning']>>
    try {
      running = await this.runner.listRunning()
    } catch (error) {
      // The runner already reports a roster it could not read as an unknown
      // roster, so a throw here is a probe failure rather than an outcome. The
      // launch must never fail over its own reuse probe: log it neutrally (the
      // caller decides between a fresh session and a refusal) and reuse nothing.
      this.notePollFailure()
      safeConsoleError('[dsh-tasks-flow] the session reuse probe failed; reuse is skipped for this launch', error)
      return {}
    }
    if (!running.known) return {}
    const archived = this.archivedSessionIds()
    const sessionId = reusableSessionId(
      task,
      new Set(running.items.filter(item => !item.running).map(item => item.sessionId)),
      {
        ...(force ? { force: true } : {}),
        ...(archived === undefined ? {} : { archivedSessionIds: archived }),
      },
    )
    if (sessionId !== undefined) return { sessionId }
    const archivedSessionId = this.archivedReuseTarget(task, archived)
    return archivedSessionId === undefined ? {} : { archivedSessionId }
  }

  /**
   * The archived conversation the reuse rule refused, when it refused one.
   *
   * Reuse skipping an archived conversation is otherwise invisible: the board
   * simply opens a new one, and only the caller knows which outcome it produced.
   * @param task - the task about to run.
   * @param archived - the archive set read for this launch, when reported.
   * @returns the newest settled session id when it is archived, else undefined.
   */
  private archivedReuseTarget(task: TaskRecord, archived: ReadonlySet<string> | undefined): string | undefined {
    if (archived === undefined) return undefined
    const newest = newestSettledSessionId(task)
    return newest !== undefined && archived.has(newest) ? newest : undefined
  }

  /**
   * The Workspace registry's archive set, or undefined when this deployment's
   * registry face cannot report one. An unreportable set is unknown evidence,
   * never proof that nothing is archived: the rule then keeps its pre-archive
   * behavior instead of inventing a refusal, because a registry face without
   * the getter serves no archive action for the board to defend against.
   *
   * Read per launch rather than cached: archiving is a live user action, and an
   * idle board no longer polls, so a set kept from an earlier pass could already
   * claim a session that the user archived a moment ago.
   * @returns the archived session ids, or undefined when unreportable.
   */
  private archivedSessionIds(): ReadonlySet<string> | undefined {
    try {
      const archived = this.workspaceRegistry?.archivedSessionIds
      return archived === undefined ? undefined : new Set(archived)
    } catch {
      // A face that throws while reporting its archive set is unreportable, and
      // a reuse probe never fails the launch it was only advising.
      return undefined
    }
  }

  /**
   * The session a rework continues, or the refusal that says why it cannot.
   *
   * A rework exists for one conversation — the one the reviewer read before
   * sending the work back — so the evidence that this Host still reaches it is
   * required, exactly as it is for a card that opted into reuse. What a rework
   * does NOT get is the fresh-conversation fallback: launching there would hand
   * the reviewer's instructions to an agent that never saw the work, so the run
   * fails with a readable reason instead.
   * @param task - the card being reworked.
   * @returns the session id this rework continues in.
   */
  private async reworkSessionFor(task: TaskRecord): Promise<string> {
    const decision = await this.reuseDecision(task, true)
    if (decision.sessionId !== undefined) return decision.sessionId
    throw new Error(decision.archivedSessionId === undefined
      ? REWORK_SESSION_REASON
      : reworkArchivedReason(decision.archivedSessionId))
  }

  /**
   * The session a rework continues, when there is one to continue.
   *
   * A rework that the board's own test or a person ordered is an ordinary new
   * run of the card: it continues the card's conversation while that
   * conversation is still there, and opens a fresh one when it is not. The
   * refusal of {@link reworkSessionFor} is therefore not a failure here — it
   * only means the run starts from the card itself.
   *
   * @param task - the card being reworked.
   * @returns the session id this rework continues in, or undefined for a fresh one.
   */
  private async optionalReworkSessionFor(task: TaskRecord): Promise<string | undefined> {
    try {
      return await this.reworkSessionFor(task)
    } catch (error) {
      safeConsoleError('[dsh-tasks-flow] the conversation of card ' + task.id + ' is gone; the rework starts a fresh one: '
        + (error instanceof Error ? error.message : String(error)))
      return undefined
    }
  }

  /**
   * The conversation an answer to an open question runs in.
   *
   * The question was raised by a run, and that run happened in a conversation:
   * that conversation holds the question, so it is the best place to answer it.
   * When it is gone — archived, closed, or raised by a reviewer whose read-only
   * session may not be continued — the card's newest conversation answers
   * instead, and the prompt repeats the card and the question because that
   * conversation never saw them. When neither can be reached, the answer opens
   * a fresh conversation: an answer that is asked for must not fail over the
   * conversation it would have preferred.
   *
   * @param task - the card the question belongs to.
   * @param questionId - the question being answered.
   * @returns the session to continue in, and whether it raised the question.
   */
  private async continuationSessionFor(task: TaskRecord, questionId: string): Promise<ContinuationSessionChoice> {
    let running: Awaited<ReturnType<HostExecutionRunner['listRunning']>>
    try {
      running = await this.runner.listRunning()
    } catch (error) {
      this.notePollFailure()
      safeConsoleError('[dsh-tasks-flow] the session probe of the question continuation failed; the answer starts a fresh conversation', error)
      return { raisedHere: false }
    }
    if (!running.known) return { raisedHere: false }
    const archived = this.archivedSessionIds()
    return continuationSessionId(
      task,
      questionId,
      new Set(running.items.filter(item => !item.running).map(item => item.sessionId)),
      archived === undefined ? {} : { archivedSessionIds: archived },
    )
  }

  /**
   * The conversation a card sent back to work continues in.
   *
   * The comment a person wrote is the work order of the run that opens, and the
   * run reads it in the conversation the card worked in before: the model that
   * did the work still holds it, so the comment is answered by the very agent
   * that knows the card. The conversation is used while it can still work — it
   * has to be there, it has to be idle, and it must not be archived.
   *
   * A card whose checkout is gone is the one exception: the merge that closed
   * it took the directory the conversation worked in with it, so the run opens
   * a fresh conversation in a fresh checkout instead of continuing a session
   * that has nowhere to write.
   *
   * @param task - the card being sent back to work.
   * @returns the session id this run continues in, or undefined for a fresh one.
   */
  private async returnSessionFor(task: TaskRecord): Promise<string | undefined> {
    if (checkoutClosed(task)) {
      safeConsoleError('[dsh-tasks-flow] the checkout of card ' + task.id + ' is gone; the run that carries the comment starts a fresh conversation')
      return undefined
    }
    return this.optionalReworkSessionFor(task)
  }

  /** Reuse the session list this poll already fetched: one list RPC per tick, not 1 + E. */
  private async reconcileExecutions(
    sessions: readonly SessionSummary[],
    executions: readonly OpenExecutionReference[],
  ): Promise<void> {
    for (const execution of executions) {
      if (execution.sessionId === undefined) continue
      try {
        // A team member's turn is read even while the roster calls its session
        // running: a durable teammate never goes idle for good.
        const result = await this.runner.inspect(execution.sessionId, execution.startedAt, sessions, {
          whileRunning: execution.teamMember,
          // A card's own run may stop to ask the operator something: the run
          // then waits for the answer instead of being settled on the turn
          // that asked, so the card is never red while it waits.
          awaitUserAnswer: true,
        })
        if (result.outcome === 'pending') {
          if (result.unreadable === true) await this.noteUnreadableInspection(execution, result.reason)
          else this.unreadablePolls.delete(execution.executionId)
          continue
        }
        this.unreadablePolls.delete(execution.executionId)
        // The run's closing text rides whichever verdict it earned: a failed
        // execution still leaves what it managed to say.
        await this.settleAndNotify(execution.taskId, execution.executionId, result.outcome, 'error' in result ? result.error : undefined, result.summary)
      } catch {
        // A transient inspection failure never settles a running execution.
      }
    }
    const open = new Set(executions.map(execution => execution.executionId))
    for (const executionId of [...this.unreadablePolls.keys()]) {
      if (!open.has(executionId)) this.unreadablePolls.delete(executionId)
    }
  }

  /**
   * Count one poll whose session history could not be read. A reader failure is
   * not progress: the session is not running (the runner only reads history for
   * one that is idle), so nothing will ever change that verdict. After
   * {@link UNREADABLE_SETTLE_POLLS} consecutive polls the execution is reported
   * failed with the recorded reason, instead of holding its card — and every
   * ancestor of it — in the running column with no way out. The first poll of
   * each streak is logged, so the Host log names the session.
   */
  private async settleAndNotify(taskId: string, executionId: string, outcome: ExecutionOutcome, error?: string, summary?: ExecutionSummary): Promise<void> {
    const before = this.ledger.getTask(taskId)
    if (before?.executions.find(entry => entry.id === executionId)?.endedAt !== undefined) {
      // Already settled: the ledger would no-op, and re-emitting would report
      // the same settlement twice.
      this.ledger.settle(taskId, executionId, outcome, error, summary)
      return
    }
    if (this.deferredSettlements.has(taskId)) {
      // The card waits for a merge conflict to be resolved. Settling it now
      // would move it into a terminal column while its branch is still on its
      // way into the base branch, so the settlement waits with it.
      return
    }
    // One settlement can move more than the settled card: a run whose own card
    // is terminal also writes the inherited verdict onto the subtasks it never
    // dispatched. Compare the whole board so the provider events cover those too.
    const statuses = this.statusMap()
    // The outcome the card RECORDS, not just the one the session reported: a
    // card that asked its run for a report and got none earns a failure, and a
    // failure drives nothing. The merge back into the base branch, the review
    // and the stages after it belong to a run that really came through; a
    // report-missing run leaves the card in its column to be finished, so the
    // pipeline must not sweep it forward to `done`.
    const run = before?.executions.find(entry => entry.id === executionId)
    const earned = before !== undefined && run !== undefined
      ? effectiveOutcome(before, run, outcome).result
      : outcome
    // The run ended: the isolated branch is merged back into the base branch
    // now, and the outcome lands on the card. The merge happens BEFORE the
    // execution is settled, because a card whose branch did not reach the base
    // branch is not finished.
    const isolation = await this.settleIsolation(taskId, earned)
    if (isolation === 'deferred') {
      this.deferredSettlements.set(taskId, {
        executionId,
        outcome: earned,
        ...(error === undefined ? {} : { error }),
        ...(summary === undefined ? {} : { summary }),
      })
      const settled = this.ledger.getTask(taskId)
      const iso = settled?.isolation
      if (settled !== undefined && iso !== undefined && iso.merge.status === 'conflict') {
        // The settle-time merge collided: the collision is opened for
        // resolution only AFTER the settlement is on the books, because a
        // synchronization that comes out clean finishes the merge on the spot
        // — and the settlement that waits for the stages has to be there to
        // be applied by them.
        const resolving = await this.startConflictResolution(taskId, settled, iso)
        if (!resolving) await this.applyDeferredSettlement(taskId)
        return
      }
      // Nothing collided: the card simply owes a stage — a review or a test —
      // and the merge waits for the pipeline to bring the branch through. The
      // settlement lands now, and the stages start on their own: the review
      // opens for the card that owes one, and the pipeline stops at the gate
      // of a review not yet approved and waits there for its judge.
      await this.applyDeferredSettlement(taskId)
      if (earned === 'succeeded') await this.maybeStartReview(taskId)
      if (earned === 'succeeded') this.driveStages(taskId)
      return
    }
    this.ledger.settle(taskId, executionId, outcome, error, summary)
    this.closeIsolationOfDoneCard(taskId)
    // The review starts AFTER the run was settled: the review is a phase of
    // the card's life, and the rework it may lead to needs a card whose
    // execution is closed.
    if (earned === 'succeeded') await this.maybeStartReview(taskId)
    // The stages that follow the review start on their own: a card that owes
    // no review goes straight to the synchronization of its branch and the
    // test of it, and the pipeline stops at the gate of a review not yet
    // approved and waits there for its judge.
    if (earned === 'succeeded') this.driveStages(taskId)
    this.emitStatusChanges(statuses)
    this.extensions.emitExecutionSettled({
      taskId,
      executionId,
      outcome,
      ...(error === undefined ? {} : { error }),
    })
  }

  private async noteUnreadableInspection(execution: OpenExecutionReference, reason: string | undefined): Promise<void> {
    const polls = (this.unreadablePolls.get(execution.executionId) ?? 0) + 1
    this.unreadablePolls.set(execution.executionId, polls)
    const detail = reason ?? 'no reason reported'
    if (polls === 1) {
      safeConsoleError('[dsh-tasks-flow] execution session ' + (execution.sessionId ?? 'unknown')
        + ' history is unreadable; it stays pending for up to ' + UNREADABLE_SETTLE_POLLS + ' polls: ' + detail)
    }
    if (polls < UNREADABLE_SETTLE_POLLS) return
    this.unreadablePolls.delete(execution.executionId)
    await this.settleAndNotify(
      execution.taskId,
      execution.executionId,
      'failed',
      'execution session history is unreadable (' + UNREADABLE_SETTLE_POLLS + ' consecutive polls); the outcome cannot be determined: ' + detail,
    )
  }

  /** Drop the armed schedule timer and forget its target. */
  private clearScheduleTimer(): void {
    this.scheduleTimer?.()
    this.scheduleTimer = undefined
    this.scheduleTarget = undefined
  }

  /**
   * Boot / resume recovery: skip every occurrence that came due while the
   * board was not running and roll each schedule to its next future target,
   * then arm the timer for the nearest one. Rendering the occurrence is
   * deliberately not attempted: the ACL of a card that fired hours ago is
   * stale, and the board's own recovery contract is "missed triggers are
   * skipped, never replayed".
   */
  private recoverSchedule(): void {
    if (this.disposed) return
    this.clearScheduleTimer()
    const now = this.now()
    this.ledger.setScheduler({ lastTickAt: now })
    this.ledger.skipMissed(now)
    this.armSchedule()
  }

  /**
   * Arm the native timer at the nearest armed future trigger. One timer serves
   * every schedule: the ledger's next target is the only instant the Host has
   * to wake for. A target beyond the platform's timer ceiling re-arms in
   * segments, and a target already past (the wall clock jumped, or the process
   * was suspended) is handled immediately as a recovery.
   */
  private armSchedule(): void {
    if (this.disposed || !this.active) return
    this.clearScheduleTimer()
    const target = this.ledger.nextArmedRunAt(this.now())
    if (target === undefined) return
    this.scheduleTarget = target
    const delay = Math.max(0, Math.min(target - this.now(), MAX_TIMER_DELAY_MS))
    this.scheduleTimer = this.timers.timeout(() => {
      this.scheduleTimer = undefined
      this.onScheduleFire(target)
    }, delay)
  }

  /**
   * One armed target became due. A fire landing well past its target is a
   * resume (suspend, throttle, forward clock jump) rather than a normal
   * occurrence, so it takes the recovery path instead of launching a run for a
   * long-stale instant.
   */
  private onScheduleFire(target: number): void {
    if (this.disposed || !this.active) return
    const now = this.now()
    this.scheduleTarget = undefined
    this.ledger.setScheduler({ lastTickAt: now })
    if (now - target > RECOVERY_TOLERANCE_MS) {
      this.recoverSchedule()
      return
    }
    const before = this.statusMap()
    // A due rule whose card is held by the test infrastructure records the
    // hold during this write; the queue drains the moment it lands.
    this.withTestInfraDrain(() => {
      for (const schedule of this.ledger.dueSchedules(now)) {
        // The ledger owns both the budget gate and the next target: it refuses a
        // rule that already spent its runs and stops a one-shot as it fires.
        this.dispatchRuns(
          this.ledger.openScheduled(schedule.taskId, now),
          {
            triggeredAt: now,
            timeZone: schedule.timeZone,
            mode: schedule.mode,
            ...(schedule.cron === undefined ? {} : { cron: schedule.cron }),
          },
        )
      }
    })
    this.emitStatusChanges(before)
    // The launched run (or the rolled-forward target) moved every due schedule,
    // so the next nearest target has to be recomputed from the ledger.
    this.armSchedule()
  }

  private armedSchedules(): number {
    return this.ledger.armedScheduleCount()
  }

  /**
   * Launch the one run a run request opened. A run request names one card and
   * opens one execution for it; the card's own session dispatches its subtasks
   * as subagents, so nothing else is enqueued here.
   *
   * The launch still goes through the admission queue, which admits at most
   * `runLaunchWidth` launches at a time — that bound now applies across
   * concurrent runs rather than across the members of one run.
   */
  private dispatchRuns(runs: readonly OpenedRun[], schedule?: ScheduledRunContext): void {
    const root = runs[0]
    if (root === undefined) return
    this.scheduleLaunch(root, schedule, this.catalogFreezerForRunGroup())
  }

  private scheduleLaunch(opened: OpenedRun, schedule?: ScheduledRunContext, freezeCatalog?: RunCatalogFreezer): void {
    this.enqueueLaunch(opened, () => this.launch(opened, schedule, freezeCatalog).catch(error => {
      safeConsoleError('[dsh-tasks-flow] execution launch settlement failed', error)
    }), schedule)
  }

  /**
   * Hand one launch to the admission queue, or abandon it on the spot when the
   * Host is already stopping: a queue entry created after {@link dispose} would
   * otherwise never be drained, and its card would sit in the running column
   * until the next Host start recovered it.
   */
  private enqueueLaunch(opened: OpenedRun, start: () => Promise<void>, schedule?: ScheduledRunContext): void {
    const launch: QueuedLaunch = {
      groupId: opened.execution.runGroupId ?? opened.task.id,
      start: async () => {
        // Waiting for a slot is time the execution can be settled in: a manual
        // settle, or a team run folded onto its Lead's verdict, can close a
        // member's execution before it ever started. Starting it then would
        // create a session no execution is watching, so a launch whose
        // execution is already closed is dropped instead.
        if (!this.isExecutionOpen(opened)) return
        await start()
      },
      abandon: () => { void this.abandonQueuedRun(opened, schedule) },
    }
    if (this.disposed) {
      launch.abandon()
      return
    }
    this.launches.enqueue(launch)
  }

  /** Whether one opened execution is still open in the ledger. */
  private isExecutionOpen(opened: OpenedRun): boolean {
    const execution = this.ledger.getTask(opened.task.id)?.executions.find(entry => entry.id === opened.execution.id)
    return execution !== undefined && execution.endedAt === undefined
  }

  /**
   * Take one launch that never started out of the running column.
   *
   * Settled as CANCELLED, not failed: nothing about the run's work went wrong —
   * the Host stopped before the launch got a slot, which is exactly what the
   * next start's interrupted-start recovery records for an execution that never
   * reached a session. A scheduled occurrence that never reached a session is
   * refunded on the same terms as any other pre-session failure, so a run the
   * Host never started cannot silently spend the user's run budget.
   */
  private async abandonQueuedRun(opened: OpenedRun, schedule?: ScheduledRunContext): Promise<void> {
    if (schedule !== undefined) this.refundUnstartedSchedule(opened.task.id)
    await this.settleAndNotify(opened.task.id, opened.execution.id, 'cancelled', ABANDONED_LAUNCH_REASON)
  }

  private schedulePoll(): void {
    if (this.pollInFlight || this.disposed) return
    this.pollInFlight = true
    void this.pollSessions().then((rosterReadable) => {
      // A pass that could not read the roster is a failure even though it
      // resolved: the board knows no more about its sessions than before.
      if (rosterReadable) this.consecutivePollFailures = 0
      else this.notePollFailure()
    }).catch(error => {
      this.notePollFailure()
      safeConsoleError('[dsh-tasks-flow] session polling failed', error)
    }).finally(() => { this.pollInFlight = false })
  }

  /**
   * Count one failed pass and arm the retry that follows it.
   *
   * A session tree that is down is retried on a doubling delay instead of
   * hammering it on the fixed cadence: the heartbeat would otherwise repeat
   * every failure — and every retry inside {@link HostExecutionRunner.listRunning}
   * — at exactly the interval the reporter measured.
   */
  private notePollFailure(): void {
    this.consecutivePollFailures += 1
    this.armPollBackoff()
  }

  /** Arm the retry that follows a failed pass, doubling up to the ceiling. */
  private armPollBackoff(): void {
    if (this.disposed) return
    this.pollBackoffTimer?.()
    const delay = Math.min(sessionPollMs(this.sessionPollSeconds) * 2 ** Math.min(this.consecutivePollFailures, 8), POLL_FAILURE_MAX_BACKOFF_MS)
    this.pollBackoffTimer = this.timers.timeout(() => {
      this.pollBackoffTimer = undefined
      this.schedulePoll()
    }, delay)
  }

  /** Drop a pending retry; the next regular tick takes over. */
  private clearPollBackoff(): void {
    this.pollBackoffTimer?.()
    this.pollBackoffTimer = undefined
  }

  /**
   * Re-arm from the ledger's current targets. Callers that just changed a
   * schedule (the host routes, the agent tools) invoke this after the write
   * commits, so a new or edited trigger arms without waiting for the next fire.
   */
  refreshSchedule(): void {
    if (this.disposed) return
    if (!this.active) {
      this.clearScheduleTimer()
      return
    }
    this.armSchedule()
  }

  private syncPowerReasons(): void {
    const current = this.power.snapshot()
    const view = this.ledger.runtimeView()
    this.power.updateReasons({
      // The roster-derived count belongs to the board's own sessions only. An
      // idle board owns no session at all, so its own running count is zero
      // and its own state is known — the hold is released instead of being
      // kept alive by a stale reading.
      runningTasks: view.needsSessionState ? current.runningTasks : 0,
      pendingLaunches: ownPendingLaunches(view),
      armedSchedules: this.armedSchedules(),
      sessionStateKnown: this.ownStateKnown(view),
    })
    this.power.setEnabled(this.active && this.preventIdleSleep)
  }

  /**
   * Whether the board can confirm the state of its own work.
   *
   * The board's own ledger is authoritative for its own cards: a board with no
   * card in the running column and no open execution owns no work in flight,
   * so it knows that without asking the roster. A board that DOES have work in
   * flight needs the roster to confirm that its own sessions are still
   * running, and a board that just came back owes itself that reading before
   * it trusts anything it missed while it was away.
   *
   * @param view - the board's own runtime view.
   * @returns whether the board's own running state is confirmed.
   */
  private ownStateKnown(view: LedgerRuntimeView): boolean {
    if (this.awaitingRoster) return false
    if (!view.needsSessionState) return true
    return this.rosterKnown
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * Install stream error listeners on process.stderr and process.stdout so that
 * transient write failures (e.g. ENOSPC when the disk is full, or EPIPE on a
 * closed pipe) never emit unhandled 'error' events that kill the Node.js host process.
 */
export function installStreamErrorGuards(): void {
  for (const stream of [process.stderr, process.stdout]) {
    if (stream && typeof stream.on === 'function') {
      const hasErrorListener = typeof stream.listenerCount === 'function' && stream.listenerCount('error') > 0
      if (!hasErrorListener) {
        stream.on('error', () => {
          // Swallow write stream errors to keep the host process alive
        })
      }
    }
  }
}

/**
 * Defensively log to console.error without letting stderr write failures
 * (e.g. ENOSPC from SyncWriteStream on redirected logs) crash the host process.
 */
export function safeConsoleError(message: string, ...args: unknown[]): void {
  try {
    console.error(message, ...args)
  } catch {
    // Best-effort stderr write; ignore write errors when stderr stream fails
  }
}

/**
 * Defensively log to console.warn, for a diagnostic that must never turn a
 * launch decision into a failed run when the stderr write itself fails.
 */
function safeConsoleWarn(message: string, ...args: unknown[]): void {
  try {
    console.warn(message, ...args)
  } catch {
    // Best-effort stderr write; ignore write errors when stderr stream fails
  }
}
