/**
 * Host loader entry for the tasks-flow plugin.
 *
 * The Host owns the v2 ledger, action API, cron scheduler, session runner,
 * execution reconciliation, and optional idle-sleep inhibitor. The browser is
 * a same-origin asynchronous view over that service.
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { TasksFlowHostService, type HostTimerFace } from './host-service.ts'
import { HostSpendLedger } from './host-spend.ts'
import { recoverBoardSpend } from './host-spend-recovery.ts'
import { createOwnerPeer, type ReviewToolMaskFace } from './host-runner.ts'
import { resumeInterruptedRun, sessionEventIsWork } from './host-resume.ts'
import { sessionEventIsOperatorMessage } from './host-continuation.ts'
import { parseTaskDraft, TaskParseError } from './host-ai.ts'
import { TASK_PERMISSIONS, isTaskPermission, type TaskPermission } from './core/tasks.ts'
import { LEGACY_AGENT_TEAMS_TOOL, DEFAULT_SUBTASK_DEPTH, SUBTASK_DEPTH_MAX, SUBTASK_DEPTH_MIN } from './core/subtask.ts'
import { DEFAULT_SESSION_POLL_SECONDS, SESSION_POLL_MAX_SECONDS, SESSION_POLL_MIN_SECONDS } from './core/poll-cadence.ts'
import { DEFAULT_RUN_LAUNCH_WIDTH, RUN_LAUNCH_WIDTH_MAX, RUN_LAUNCH_WIDTH_MIN } from './core/launch-width.ts'
import { DEFAULT_SPEND_BUDGET_TOKENS } from './core/spend-budget.ts'
import { DEFAULT_WORK_REPORT_INSTRUCTION } from './core/work-report.ts'
import { DEFAULT_CARD_LAUNCH_INSTRUCTION } from './core/launch-context.ts'
import {
  BoardSessionRegistry,
  GRAPHIFY_GUIDANCE_SECTION_NAME,
  GRAPHIFY_GUIDANCE_SECTION_ORDER,
  graphifyGuidanceProvider,
} from './core/graphify-guidance.ts'
import {
  DEFAULT_REVIEW_DETAIL_LEVEL,
  DEFAULT_REVIEW_EXPRESSION_LEVEL,
  DEFAULT_REVIEW_OUTPUT_LANGUAGE,
  REVIEW_DETAIL_LEVELS,
  REVIEW_EXPRESSION_LEVELS,
  REVIEW_OUTPUT_LANGUAGES,
  type ReviewDetailLevel,
  type ReviewExpressionLevel,
  type ReviewOutputLanguage,
  type ReviewOutputSettings,
} from './core/review-settings.ts'
import { DEFAULT_SESSION_PERMISSION } from './core/handover.ts'
import { DEFAULT_TEST_TIMEOUT_MINUTES, TEST_TIMEOUT_MAX_MINUTES, TEST_TIMEOUT_MIN_MINUTES, normalizeTestTimeoutMinutes } from './core/test-gate.ts'
import { TEST_INFRA_MODES, type TestInfraMode } from './core/test-infra.ts'
import type { BoardTestSettings } from './host/test-runner.ts'
import type { CardDefaults } from './core/card-defaults.ts'
import { buildTasksFlowTools, TASKS_FLOW_TOOL_NAMES } from './host/agent-tools.ts'
import { declareDispatcherPreset } from './dispatcher-preset.ts'
import { declareLightReviewerPreset } from './light-reviewer-preset.ts'
import { PLUGIN_TOOL_SECTION_ORDERS, visibleToolText } from './tool-surface.ts'
import { makeTasksFlowRoutes, type TasksFlowConnectionTrust } from './host-routes.ts'
import type { ModelInfoResolver, TasksFlowAttachmentStore } from './host/attachments.ts'
import { deploymentImageLimits, OwnedAttachmentStore } from './host/attachment-store.ts'
import { TASKS_FLOW_SERVICE_NAME, type TasksFlowExtension } from './core/extension.ts'
import { TASKS_FLOW_PACKAGE } from './core/package-name.ts'
import { ReviewMaskError } from './core/review-mask.ts'
import type { TasksFlowAction } from './protocol.ts'
import { mountOnce } from './mount-once.ts'
import { normalizeCatalog, type ModelCatalogView } from './core/model-catalog.ts'
import { readSkillCatalog, type PresetScopeFace, type SkillRegistryFace } from './host/skill-catalog.ts'
import type { SkillCatalogEntry } from './core/skill-selection.ts'
import {
  DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH,
  DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_FILE_MAX_LENGTH,
  DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH,
  DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_STEP_MAX_LENGTH,
  DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH,
  TEXT_LENGTH_MIN,
  resolveTextLimits,
  type TasksFlowTextLimits,
} from './core/text-limits.ts'

/** Order of the announcement section within the shared tool-guidance band. */
const SECTION_ORDER = PLUGIN_TOOL_SECTION_ORDERS['tasks-flow']

/**
 * How long the board waits before it publishes a moved spend.
 *
 * The spend moves on every model call, and every publish makes every open tab
 * read the state again. A few seconds of delay keeps a running card's numbers
 * fresh without a read per call.
 */
const SPEND_PUBLISH_DEBOUNCE_MS = 5_000

/** Default environment variable holding the authenticated proxy token. */
export const DEFAULT_PROXY_TOKEN_ENV = 'DSH_TASKS_FLOW_PROXY_TOKEN'

export const inject = ['systemPrompt', 'typertGateway', 'workspaceRegistry', 'webServer', 'agents', 'commands']

/** Model-facing announcement: plugin presence, capabilities, and limits. */
export const TASKS_FLOW_GUIDANCE = 'The dsh-tasks-flow plugin (the task board of the DSH Web GUI) is installed on this machine: the sidebar entry is "Tasks Flow". Capabilities: a multi-column board manages tasks; the Host owns the authoritative ledger (its own ledger under $DSH_HOME/tasks-flow); the board keeps executing and settling tasks after the browser is closed; a task may pin a workspace, an agent preset and a permission; a task may own subtasks (the depth limit is configurable from 1 to 3, one level by default, and a subtask cannot own subtasks of its own) — running a parent task runs its subtask tree concurrently, and a subtask may override the permission and the model on its own; the tasks_flow_* agent tools (list/get/create/update/set_parent/run/manage/schedule/report/review) are registered as well, so every session can read and write this board, its subtasks and its schedules directly — but running a task really executes it and consumes quota, and a binding above the session default permission still has to be confirmed by the user in the GUI (the tools deliberately offer no confirmation of their own); 5-field cron in the Host local time zone is supported, and a missed trigger is not made up for; an optional idle-sleep protection, off by default, lets the screen go dark but does not promise to intercept a closed lid, a manual sleep, hibernation, shutdown or waking a sleeping machine. Running a task consumes API quota. This plugin is independent of every other board: each keeps its own tools and its own ledger, and none reads or writes the other; when the user says "task flow / task board / scheduled task" and the context mentions dsh-tasks-flow or tasks_flow, they mean this plugin — work with it on that basis. If you also keep the visible plan list at the top of the session with todo_write, call todo_write once more before your final reply: leave no step in_progress when no work is left, and mark the last finished step as completed.'

/**
 * Plugin config, validated by the same-named schemastery schema.
 *
 * This schema IS the board's settings page: the 0.1.7 Host serves one
 * configuration form per profile entry from the entry's own Config, so the
 * fields the browser card edits are marked volatile — the Loader commits
 * an edit into the running fiber's references without remounting the row (no
 * settings document of the plugin's own exists any more). A field without the
 * marker is refused by the settings write path, which fences writes on
 * volatility.
 */
export interface Config {
  /**
   * When true (default), a system-prompt section announces the board to every
   * agent. Set false to keep the board silent in prompts; agents then learn
   * about it only when the user mentions it.
   */
  announceToAgent?: Volatile<boolean>
  /** Master switch for the plugin (browser half + host announcement). */
  enabled?: Volatile<boolean>
  /** Prevent idle system sleep while sessions run or schedules are armed. */
  preventIdleSleep?: Volatile<boolean>
  /**
   * Canonical reverse-proxy Host authorities admitted with a server-side
   * token. Deployment-level, so it stays an ordinary field: editing it reloads
   * the row, which re-registers the routes with the new proxy access.
   */
  trustedProxyHosts?: string[]
  /** Environment variable whose value the authenticated proxy injects upstream. */
  proxyTokenEnv?: string
  /**
   * Whether the operator's OWN reverse proxy or tunnel may speak for the
   * browser (default OFF). Off keeps the pre-existing fence exactly: a request
   * that carries a forwarding header is never local, so only a direct loopback
   * client or an allowlisted token-injecting proxy reaches the board (issue
   * #1906). On admits one narrower case — a forwarded request whose socket and
   * Host are both this machine's loopback upstream, i.e. the proxy dials the
   * board itself (issue #1918) — and still requires the browser same-origin
   * marker, so a third party's tunnel is only trusted while the operator says
   * it is. Volatile: the fence reads it at each request, so an edit binds the
   * next request without re-registering the routes.
   */
  trustForwardedProxy?: Volatile<boolean>
  /**
   * An explicit baseline for the permission confirmation gate. Left unset, the
   * board follows the Host's own default permission preset — the value new DSH
   * sessions start at — and falls back to `read-only` when the deployment
   * serves no permission catalog. A card whose effective permission (handover
   * bundle or pin) is above the baseline requires a human confirmation before
   * it may run; cron refuses unconfirmed cards.
   */
  sessionDefaultPermission?: TaskPermission
  /**
   * Subtask depth limit, 1..3 (default 1). At 1 a task may carry one level of
   * subtasks and a subtask cannot be given subtasks of its own; raising it
   * allows deeper trees. Every extra level is another tree the card's own
   * session may have to dispatch, so the ceiling is deliberately small.
   */
  maxSubtaskDepth?: Volatile<number>
  /**
   * How often, in seconds, the Host re-reads the DSH session roster while the
   * board has something to reconcile: a running card, an open execution, or an
   * active provider extension. An idle board with none of those does not poll
   * at all, so this cadence only bounds how quickly a running card settles.
   */
  sessionPollSeconds?: Volatile<number>
  /**
   * How many run launches this board may have in flight at once (1..16,
   * default 3). A run opens one session, so a burst is several cards run at
   * once (several tabs, or a due schedule firing while a manual run starts);
   * without a bound the Host would ask DSH for all of them in the same tick.
   * This is the mechanism that enforces the repository's measured guidance for
   * heavy implementation subagents. Runs wait their turn instead of being
   * dropped, and every one of them still starts. Read at each admission, so an
   * edit bounds the next launch of a run that is still queueing.
   */
  runLaunchWidth?: Volatile<number>
  /**
   * Daily token ceiling for the work this board dispatches (default 0 = no
   * gate). Tokens, not money: the ledger the board measures against prices
   * DeepSeek's own routes only, so a cost cap would read 0 elsewhere. Read at
   * each gate, so an edit binds the next run without a remount; a manual
   * run/rerun whose day already spent the cap is refused, and a due occurrence
   * is skipped onto the scheduler with its run budget untouched.
   */
  spendBudgetTokens?: Volatile<number>
  /**
   * Agent preset a NEW card starts from (volatile, default blank = not set).
   * A prefill, never a pin: the create dialog opens with it selected, the
   * caller may override it, and the card stores what it was created with. It
   * reaches the create path only when that caller opts in with
   * `applyCardDefaults`, so the extension provider's own create and the legacy
   * import are untouched.
   */
  cardDefaultMode?: Volatile<string>
  /**
   * Permission a NEW card starts from (volatile, default blank = not set), one
   * of the three presets. A prefill like the rest: a value above
   * `sessionDefaultPermission` still has to be confirmed by a human before the
   * card may run, because the pre-execution gate is what decides that.
   */
  cardDefaultPermission?: Volatile<TaskPermission | ''>
  /**
   * Model a NEW card starts from (volatile, default blank = not set).
   */
  cardDefaultModel?: Volatile<string>
  /**
   * Reasoning level a NEW card starts from (volatile, default blank = not set).
   * Bound to `cardDefaultModel` exactly as a card's own level is bound to its
   * own model: it applies only while the card's final model IS that default
   * model, and a blank `cardDefaultModel` makes it inert.
   */
  cardDefaultReasoningEffort?: Volatile<string>
  /**
   * Language the automatic reviewer writes its verdict reason and findings
   * in (volatile, default `en` = today's English output). One of the
   * supported languages in `core/review-settings.ts`; the choice reaches
   * every future review session, not a single card. Volatile, so an edit
   * binds the reviews that start after it without remounting the row.
   */
  reviewOutputLanguage?: Volatile<ReviewOutputLanguage>
  /**
   * How many remarks the automatic reviewer keeps (volatile, default `all` =
   * every found remark, today's behaviour): `no-minor` drops the minor
   * remarks, `critical-only` reports serious remarks only. The level filters
   * the reviewer's FINDINGS text; a blocking defect stays in the verdict at
   * every level. Volatile like the language.
   */
  reviewDetailLevel?: Volatile<ReviewDetailLevel>
  /**
   * How the automatic reviewer words its remarks (volatile, default `as-is` =
   * the reviewer's own wording, today's behaviour): `technical` demands
   * precise technical phrasing, `plain` demands everyday language a
   * non-specialist can act on. Volatile like the other two.
   */
  reviewExpressionLevel?: Volatile<ReviewExpressionLevel>
  /**
   * The work-report instruction every card run ends with: the text that asks
   * the run to write down what it produced, on the card it is running.
   *
   * A template, not a fixed sentence: the token {@link WORK_REPORT_CARD_ID_TOKEN}
   * carries the id of the card being run, so one wording serves every card.
   * The default is the board's own wording (`DEFAULT_WORK_REPORT_INSTRUCTION`),
   * which is what a board nobody configured says today. Volatile, so an edit
   * binds the runs that start after it without remounting the row.
   */
  workReportInstruction?: Volatile<string>
  /**
   * The launch-context instruction every card-pressed run ends with: the text
   * that tells the run which card it was started from and orders it to read
   * that card before it acts.
   *
   * A template, not a fixed sentence: the tokens of
   * `core/launch-context.ts` carry the card's own facts, so one wording
   * serves every card. The default is the board's own wording
   * (`DEFAULT_CARD_LAUNCH_INSTRUCTION`), which is what a board nobody
   * configured says today. Volatile, so an edit binds the runs that start
   * after it without remounting the row.
   */
  cardLaunchInstruction?: Volatile<string>
  /**
   * Longest summary one run result may carry (volatile, default 4000).
   *
   * The meaning of every one of these lengths is the same and lives in
   * `core/text-limits.ts`: a negative value means NO length limit, a value of
   * 0 means the text is not stored at all, and a positive value is the number
   * of characters the text is cut to. Volatile, so an edit binds the next write
   * without remounting the row.
   */
  runResultSummaryMaxLength?: Volatile<number>
  /**
   * Longest step one run result may carry (volatile, default 1000).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultStepMaxLength?: Volatile<number>
  /**
   * Longest file path one run result may carry (volatile, default 500).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultFileMaxLength?: Volatile<number>
  /**
   * Longest comment one result file may carry (volatile, default 500).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultFileCommentMaxLength?: Volatile<number>
  /**
   * Longest commit reference one run result may carry (volatile, default 200).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultCommitMaxLength?: Volatile<number>
  /**
   * Longest short outcome one run result may carry (volatile, default 400).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultResultMaxLength?: Volatile<number>
  /**
   * Longest question one run result may carry (volatile, default 500).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultQuestionMaxLength?: Volatile<number>
  /**
   * Longest prompt snapshot one run result may carry (volatile, default 64 KiB).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultPromptMaxLength?: Volatile<number>
  /**
   * Longest prompt snapshot the Host writes into a run result (volatile, default
   * 8 KiB).
   *
   * The Host composes the prompt of a run and writes the snapshot of it into
   * the run's record; the full text stays on the execution itself.
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  runResultPromptSnapshotMaxLength?: Volatile<number>
  /**
   * Longest closing summary one execution may carry (volatile, default 4000).
   *
   * @see {@link Config.runResultSummaryMaxLength} for the meaning of the value.
   */
  executionSummaryMaxLength?: Volatile<number>
  /**
   * The branch an isolated card's branch is merged back into (volatile, default
   * blank = the repository's current branch when the run starts).
   *
   * The isolation MODE is a card setting (`TaskRecord.isolationMode`), not a
   * deployment setting: every card asks for its own isolation.
   */
  branchIsolationBaseBranch?: Volatile<string>
  /**
   * The command the board runs to test a card (volatile, default blank = the
   * board has no test).
   *
   * The command belongs to the BOARD: the script lives in the repository, and
   * the board knows only the command that runs it and where the script writes
   * its report. It runs in the root of the temporary checkout the test runs in,
   * so the script sees the project as the project is.
   *
   * A blank command means the board has no test at all — that is a state of
   * the card, not a broken configuration.
   */
  testCommand?: Volatile<string>
  /**
   * Where the test script writes its report, relative to the root of the
   * checkout the test runs in (volatile, default blank = the board reads no
   * report).
   *
   * The absolute path of the file is handed to the script in the environment
   * variable `TASKS_FLOW_TEST_REPORT`.
   */
  testReportPath?: Volatile<string>
  /**
   * How long the board waits for the test script before it stops it, in
   * minutes (volatile, default 60).
   */
  testTimeoutMinutes?: Volatile<number>
  /**
   * How the board takes the test infrastructure check per workspace (volatile,
   * default empty = every workspace `auto`).
   *
   * The map is keyed by the board's workspace id, and its value is `auto` (the
   * board may probe the project's test passport and act on the outcome) or
   * `off` (the probe and everything that follows from it are switched off for
   * that workspace). The mode belongs to the BOARD, not to the repository: the
   * passport itself lives in the project, the decision whether the board
   * polices it is the board's. An entry the board cannot read as a mode falls
   * back to `auto`, so a broken entry never silences the check by accident.
   */
  testInfraMode?: Volatile<Record<string, TestInfraMode>>
  /**
   * The test doctor's per-workspace cron (design 2026-12-13 §4.5), keyed by the
   * board's workspace id: the base branch's full test runs at every instant of
   * this 5-field expression, in the board's scheduling zone. An absent or
   * unreadable entry falls back to the daily default — validation reuses
   * `core/schedule.ts`, so a typo widens the check, it never silences it.
   */
  doctorCron?: Volatile<Record<string, string>>
  /**
   * The test doctor's per-workspace switch, keyed by the board's workspace id.
   * Absent means enabled; an explicit `false` stops the check for that
   * workspace, and the `off` test-infrastructure mode outranks any entry here.
   */
  doctorEnabled?: Volatile<Record<string, boolean>>
}

/**
 * Profile-patch shape of {@link Config}: what the Host validates the row's
 * config against, before the schema turns volatile fields into live references
 * and applies defaults. Declared separately because the two sides no longer
 * share one shape, so the schema is annotated `z<ConfigInput, Config>` — the
 * same split the git-family packages use. The annotation is also what keeps the
 * emitted declaration portable: an unannotated schema holding a nested object
 * array infers a type that cannot be named without reaching into a transitive
 * dependency's own types.
 */
export interface ConfigInput {
  /** Announce the board in the system prompt. */
  announceToAgent?: boolean
  /** Master switch for the plugin. */
  enabled?: boolean
  /** Prevent idle system sleep while sessions run or schedules are armed. */
  preventIdleSleep?: boolean
  /** Canonical reverse-proxy Host authorities. */
  trustedProxyHosts?: string[]
  /** Environment variable whose value the authenticated proxy injects. */
  proxyTokenEnv?: string
  /** Trust a forwarded request that landed on this machine's loopback upstream; default off. */
  trustForwardedProxy?: boolean
  /** Explicit baseline for the permission confirmation gate; unset follows the Host default. */
  sessionDefaultPermission?: TaskPermission
  /** Subtask depth limit, 1..3. */
  maxSubtaskDepth?: number
  /** Roster-poll cadence in seconds while the board has work to reconcile. */
  sessionPollSeconds?: number
  /** Concurrent run launches allowed at once, 1..16. */
  runLaunchWidth?: number
  /** Daily token ceiling for board runs; 0 disables the gate. */
  spendBudgetTokens?: number
  /** Agent preset a new card starts from; blank = not set. */
  cardDefaultMode?: string
  /** Permission a new card starts from; blank = not set. */
  cardDefaultPermission?: TaskPermission | ''
  /** Model a new card starts from; blank = not set. */
  cardDefaultModel?: string
  /** Reasoning level a new card starts from; blank = not set. */
  cardDefaultReasoningEffort?: string
  /** Language the automatic reviewer writes its output in. */
  reviewOutputLanguage?: ReviewOutputLanguage
  /** Which remarks the automatic reviewer keeps. */
  reviewDetailLevel?: ReviewDetailLevel
  /** How the automatic reviewer words the remarks it keeps. */
  reviewExpressionLevel?: ReviewExpressionLevel
  /** Work-report instruction every card run ends with; blank = the built-in wording. */
  workReportInstruction?: string
  /** Launch-context instruction every card-pressed run ends with; blank = the built-in wording. */
  cardLaunchInstruction?: string
  /** Longest summary one run result may carry; -1 = no limit, 0 = not stored. */
  runResultSummaryMaxLength?: number
  /** Longest step one run result may carry; -1 = no limit, 0 = not stored. */
  runResultStepMaxLength?: number
  /** Longest file path one run result may carry; -1 = no limit, 0 = not stored. */
  runResultFileMaxLength?: number
  /** Longest comment one result file may carry; -1 = no limit, 0 = not stored. */
  runResultFileCommentMaxLength?: number
  /** Longest commit reference one run result may carry; -1 = no limit, 0 = not stored. */
  runResultCommitMaxLength?: number
  /** Longest short outcome one run result may carry; -1 = no limit, 0 = not stored. */
  runResultResultMaxLength?: number
  /** Longest question one run result may carry; -1 = no limit, 0 = not stored. */
  runResultQuestionMaxLength?: number
  /** Longest prompt snapshot one run result may carry; -1 = no limit, 0 = not stored. */
  runResultPromptMaxLength?: number
  /** Longest prompt snapshot the Host writes into a run result; -1 = no limit, 0 = not stored. */
  runResultPromptSnapshotMaxLength?: number
  /** Longest closing summary one execution may carry; -1 = no limit, 0 = not stored. */
  executionSummaryMaxLength?: number
  /** Branch an isolated card's branch is merged back into; blank = the repository's current branch. */
  branchIsolationBaseBranch?: string
  /** Command the board runs to test a card; blank = the board has no test. */
  testCommand?: string
  /** Where the test script writes its report, relative to the checkout root; blank = no report is read. */
  testReportPath?: string
  /** How long the board waits for the test script, in minutes; default 60. */
  testTimeoutMinutes?: number
  /** Per-workspace test infrastructure mode (`auto` | `off`); unlisted workspaces are `auto`. */
  testInfraMode?: Record<string, TestInfraMode>
  /** Per-workspace doctor cron (5-field); unlisted or invalid workspaces get the daily default. */
  doctorCron?: Record<string, string>
  /** Per-workspace doctor switch; unlisted workspaces are enabled. */
  doctorEnabled?: Record<string, boolean>
}

export const Config: z<ConfigInput, Config> = z.object({
  announceToAgent: z.boolean().default(false).volatile(),
  enabled: z.boolean().default(true).volatile(),
  preventIdleSleep: z.boolean().default(false).volatile(),
  trustedProxyHosts: z.array(z.string()).default([]),
  proxyTokenEnv: z.string().min(1).default(DEFAULT_PROXY_TOKEN_ENV),
  trustForwardedProxy: z.boolean().default(false).volatile(),
  sessionDefaultPermission: z.union(TASK_PERMISSIONS),
  maxSubtaskDepth: z.number().min(SUBTASK_DEPTH_MIN).max(SUBTASK_DEPTH_MAX).default(DEFAULT_SUBTASK_DEPTH).volatile(),
  sessionPollSeconds: z.number().min(SESSION_POLL_MIN_SECONDS).max(SESSION_POLL_MAX_SECONDS).default(DEFAULT_SESSION_POLL_SECONDS).volatile(),
  runLaunchWidth: z.number().min(RUN_LAUNCH_WIDTH_MIN).max(RUN_LAUNCH_WIDTH_MAX).default(DEFAULT_RUN_LAUNCH_WIDTH).volatile(),
  spendBudgetTokens: z.number().min(DEFAULT_SPEND_BUDGET_TOKENS).default(DEFAULT_SPEND_BUDGET_TOKENS).volatile(),
  cardDefaultMode: z.string().default('').volatile(),
  cardDefaultPermission: z.union([...TASK_PERMISSIONS, '']).default('').volatile(),
  cardDefaultModel: z.string().default('').volatile(),
  cardDefaultReasoningEffort: z.string().default('').volatile(),
  reviewOutputLanguage: z.union(REVIEW_OUTPUT_LANGUAGES).default(DEFAULT_REVIEW_OUTPUT_LANGUAGE).volatile(),
  reviewDetailLevel: z.union(REVIEW_DETAIL_LEVELS).default(DEFAULT_REVIEW_DETAIL_LEVEL).volatile(),
  reviewExpressionLevel: z.union(REVIEW_EXPRESSION_LEVELS).default(DEFAULT_REVIEW_EXPRESSION_LEVEL).volatile(),
  workReportInstruction: z.string().default(DEFAULT_WORK_REPORT_INSTRUCTION).volatile(),
  cardLaunchInstruction: z.string().default(DEFAULT_CARD_LAUNCH_INSTRUCTION).volatile(),
  runResultSummaryMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH).volatile(),
  runResultStepMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_STEP_MAX_LENGTH).volatile(),
  runResultFileMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_FILE_MAX_LENGTH).volatile(),
  runResultFileCommentMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH).volatile(),
  runResultCommitMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH).volatile(),
  runResultResultMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH).volatile(),
  runResultQuestionMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH).volatile(),
  runResultPromptMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH).volatile(),
  runResultPromptSnapshotMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH).volatile(),
  executionSummaryMaxLength: z.number().min(TEXT_LENGTH_MIN).step(1).default(DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH).volatile(),
  branchIsolationBaseBranch: z.string().default('').volatile(),
  testCommand: z.string().default('').volatile(),
  testReportPath: z.string().default('').volatile(),
  testTimeoutMinutes: z.number().min(TEST_TIMEOUT_MIN_MINUTES).max(TEST_TIMEOUT_MAX_MINUTES).step(1).default(DEFAULT_TEST_TIMEOUT_MINUTES).volatile(),
  testInfraMode: z.dict(z.union(TEST_INFRA_MODES)).default({}).volatile(),
  doctorCron: z.dict(z.string()).default({}).volatile(),
  doctorEnabled: z.dict(z.boolean()).default({}).volatile(),
})

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Volatile config values were committed into the running fiber without a
     * remount; dispatched to the owning fiber only. Spelled here because the
     * Loader package is not a dependency of this plugin, with the Loader's own
     * shape so the two declarations merge when a Host program carries both.
     * @param paths - changed config paths as key arrays; every value is committed before dispatch.
     * @mode emit
     */
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

/**
 * Read one config field's current value.
 *
 * The Loader hands schema-volatile fields as stable references it commits in
 * place, so a live value must be read at use time rather than captured when
 * the plugin activates; a plain value (a programmatic mount, or a field the
 * schema does not mark volatile) is returned as it stands.
 * @param field - the config field as the Loader handed it.
 * @param fallback - value to use when the field is absent.
 * @returns the effective field value.
 */
export function readConfigField<T>(field: Volatile<T> | T | undefined, fallback: T): T {
  if (field === undefined) return fallback
  if (typeof field === 'object' && field !== null && typeof (field as { get?: unknown }).get === 'function') {
    return (field as Volatile<T>).get() as T
  }
  return field as T
}

/**
 * Resolve proxy access without ever placing the token value in plugin config.
 *
 * The forwarded-proxy switch travels as a reader rather than a value: it is
 * schema-volatile, so the fence must read it when a request arrives instead of
 * when the routes are registered.
 * @param config - the resolved plugin config.
 * @param env - environment holding the proxy token value.
 * @returns the route access handed to {@link makeTasksFlowRoutes}.
 */
export function resolveProxyAccess(config: Config | undefined, env: NodeJS.ProcessEnv = process.env): {
  trustedProxyHosts: string[]
  proxyToken?: string
  trustForwardedProxy: () => boolean
} {
  const trustForwardedProxy = (): boolean => readConfigField(config?.trustForwardedProxy, DEFAULT_TRUST_FORWARDED_PROXY)
  const trustedProxyHosts = config?.trustedProxyHosts ?? []
  if (trustedProxyHosts.length === 0) return { trustedProxyHosts, trustForwardedProxy }
  const proxyTokenEnv = config?.proxyTokenEnv ?? DEFAULT_PROXY_TOKEN_ENV
  if (proxyTokenEnv.trim() === '') throw new Error('tasks-flow: proxyTokenEnv must not be empty')
  const proxyToken = env[proxyTokenEnv]
  if (proxyToken === undefined || proxyToken === '') {
    throw new Error(`tasks-flow: trustedProxyHosts requires a non-empty ${proxyTokenEnv} environment variable`)
  }
  return { trustedProxyHosts, proxyToken, trustForwardedProxy }
}

/**
/**
 * Schema default for the forwarded-proxy switch, re-read for hand-built
 * contexts. Deliberately false: a deployment that never configured it keeps
 * refusing every forwarded request, which is the #1906 fence.
 */
export const DEFAULT_TRUST_FORWARDED_PROXY = false

/**
 * Resolve the composition's optional `connection` service.
 *
 * The service is the Host's own browser-session authority: it fronts every
 * `/api` request with the Host/Origin fence and the signed `dsh-auth-*` cookie,
 * which is what a deployment behind a reverse proxy or ingress validates on the
 * same authority the GUI is served from. The board bridges it instead of
 * repeating that check, so a proxy request the Host already authenticated is
 * admitted without a board-specific host allowlist (issue #1930). It is
 * deliberately resolved like the agent-tool registry rather than injected:
 * a composition that serves no connection keeps mounting the board on the
 * pre-existing loopback fence, and one that mounts the service later is picked
 * up on the next request because the fence asks this resolver each time.
 * @param ctx - the plugin context.
 * @returns the trust face, or undefined when this deployment serves none.
 */
export function resolveConnectionTrust(ctx: Context): TasksFlowConnectionTrust | undefined {
  try {
    const connection = ctx.get('connection') as Partial<TasksFlowConnectionTrust> | undefined
    if (connection === undefined || connection === null) return undefined
    return typeof connection.admit === 'function' || typeof connection.requestRejection === 'function'
      ? connection as TasksFlowConnectionTrust
      : undefined
  } catch {
    return undefined
  }
}

/** The registry face the agent tools register into. */
interface AgentToolRegistry {
  register(definition: ToolDefinition): () => void
  /** Scoped lookup; present on the real registry, absent on a stub that only registers. */
  get?(name: string, scope?: unknown): unknown
}

/** The lookup half of a resolved registry, when it exposes one. */
function lookupOf(registry: AgentToolRegistry | undefined): { get: (name: string, scope?: unknown) => unknown } | undefined {
  return registry !== undefined && typeof registry.get === 'function' ? { get: registry.get.bind(registry) } : undefined
}

/**
 * Resolve the optional skill registry of a context without requiring it to be
 * declared. The lookup is a `get`, for the same reason the tool service is
 * looked up that way: cordis throws on a property read of a service the
 * plugin did not declare.
 * @param ctx - the plugin context.
 * @returns the registry, or undefined when this deployment serves none.
 */
function resolveSkillRegistry(ctx: Context): SkillRegistryFace | undefined {
  try {
    const skills = ctx.get('skills') as SkillRegistryFace | undefined
    return skills !== undefined && typeof skills.list === 'function' ? skills : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve the optional agent-preset registry of a context without requiring it
 * to be declared, for the same reason the skill registry is looked up that way.
 * @param ctx - the plugin context.
 * @returns the registry, or undefined when this deployment serves none.
 */
function resolvePresetRegistry(ctx: Context): PresetScopeFace | undefined {
  try {
    const presets = ctx.get('agentPresets') as PresetScopeFace | undefined
    return presets !== undefined && typeof presets.acquireScope === 'function' ? presets : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve the optional agent-tool registry. The board deliberately does not
 * inject it: a deployment whose runtime serves no registry must still mount the
 * whole board and lose only the agent-tool surface, the same tolerance the
 * optional llm service gets.
 * @param ctx - the plugin context.
 * @returns the registry, or undefined when this deployment serves none.
 */
export function resolveToolRegistry(ctx: Context): AgentToolRegistry | undefined {
  try {
    const tools = ctx.get('tools') as AgentToolRegistry | undefined
    return tools !== undefined && typeof tools.register === 'function' ? tools : undefined
  } catch {
    return undefined
  }
}

/** Most tool names the parse roster carries (the registry can be large). */
const PARSE_TOOL_ROSTER_LIMIT = 100

/**
 * The tool names the deployment serves, for the parse analysis.
 *
 * The read is defensive like every optional-service lookup here: a registry
 * without a listing face, or one that throws, leaves the analysis without a
 * tool roster instead of failing the parse. Names only — the analysis advises
 * which tools the work needs, it never grants an execution.
 * @param ctx - the plugin context.
 * @returns the bounded tool names, or undefined when none can be read.
 */
function resolveToolRoster(ctx: Context): string[] | undefined {
  try {
    const tools = ctx.get('tools') as { getAll?: () => readonly { name?: unknown }[] } | undefined
    if (tools === undefined || typeof tools.getAll !== 'function') return undefined
    const names: string[] = []
    for (const definition of tools.getAll()) {
      if (typeof definition?.name === 'string' && definition.name !== '') names.push(definition.name)
      if (names.length >= PARSE_TOOL_ROSTER_LIMIT) break
    }
    return names
  } catch {
    return undefined
  }
}

/**
 * The part of the tool service the review mask uses.
 *
 * The restriction is what makes a light reviewer light: it leaves the agent of
 * the review session with the board's read-side tools and the review tool, and
 * with nothing else at all. The prompt does not say this and must not: the tool
 * list of the session is the only thing a model cannot talk its way past.
 *
 * Two mechanisms are tried, in the order the deployment can prove them: a
 * per-agent ROOT (the entries a model step declares come from the root the agent
 * scope selects, so installing a root that holds the mask is the mask itself)
 * and the scope RESTRICTION. Both are called through the agent's own scoped
 * view, and both are followed by the same read-back.
 *
 * The mask READS ITSELF BACK, through the read the model step performs:
 * `getAll(agent)`, the entries of the root that agent selects. A restriction the
 * deployment accepted without applying is worse than one it refused — the board
 * would report a reviewer as isolated while its session serves the whole project
 * to the model — so a mask that the read-back does not confirm is a failed mask,
 * with what leaked in the reason. An unscoped read is NOT a substitute: it lists
 * every registered tool of the deployment regardless of what any agent sees.
 */
interface ReviewToolFace {
  restrict(filter: { allow: readonly string[] }): unknown
  /**
   * Install a root registry for the calling (agent) scope; the entries of that
   * root are what the scope's model steps declare.
   *
   * Optional in the type because the board declares no tool service and reads
   * this one structurally.
   */
  setRoot?: (registry: ReviewRootRegistry) => (() => void) | void
  /**
   * The tool entries the given viewing scope serves.
   *
   * Optional in the type because the board declares no tool service and reads
   * this one structurally: a deployment whose view answers nothing at all is
   * refused by the mask, which is the point of the read-back.
   */
  getAll?: (scope?: unknown) => readonly unknown[]
}

/**
 * A root registry of the tool service: the entries one scope declares.
 *
 * The mask's root answers from what it was handed at construction and never
 * reads the tool service back — the service rejects a root that does, and a
 * root that included the scope's registrations would serve them all again.
 */
interface ReviewRootRegistry {
  getAll: (scope?: unknown) => readonly unknown[]
  get: (name: string, scope?: unknown) => unknown
  register: (tool: unknown) => () => void
  include: (registry: unknown) => () => void
}

/**
 * The entries a viewing scope serves, as the mask reads them.
 *
 * @param tools - the scoped tool view of the review agent.
 * @param scope - the viewing scope: the live agent of the review session.
 * @returns the served entries by name, or undefined when this view cannot be read.
 */
function servedToolEntries(tools: ReviewToolFace, scope: unknown): Map<string, unknown> | undefined {
  if (typeof tools.getAll !== 'function') return undefined
  try {
    const entries = tools.getAll(scope)
    if (!Array.isArray(entries)) return undefined
    const served = new Map<string, unknown>()
    for (const entry of entries) {
      const name = (entry as { name?: unknown }).name
      if (typeof name === 'string') served.set(name, entry)
    }
    return served
  } catch {
    return undefined
  }
}

/**
 * The names a viewing scope serves.
 *
 * @param tools - the scoped tool view of the review agent.
 * @param scope - the viewing scope: the live agent of the review session.
 * @returns the served tool names, or undefined when this view cannot be read.
 */
function servedToolNames(tools: ReviewToolFace, scope: unknown): string[] | undefined {
  const served = servedToolEntries(tools, scope)
  return served === undefined ? undefined : [...served.keys()]
}

/**
 * Whether a served list is exactly the mask.
 *
 * @param served - the names the session serves, or undefined when unreadable.
 * @param allow - the names the mask keeps.
 * @returns whether the session serves the mask and nothing else.
 */
function isMasked(served: string[] | undefined, allow: readonly string[]): boolean {
  if (served === undefined) return false
  const kept = new Set(allow)
  return served.length === kept.size && served.every(name => kept.has(name))
}

/**
 * The tools a session serves that the mask does not name.
 *
 * @param served - the names the session serves.
 * @param allow - the names the mask keeps.
 * @returns the leaked names, capped so the reason a card carries stays readable.
 */
function leakedNames(served: readonly string[], allow: readonly string[]): string {
  const kept = new Set(allow)
  const extra = served.filter(name => !kept.has(name))
  return String(extra.length) + ' tool(s) outside the mask: '
    + extra.slice(0, 8).join(', ') + (extra.length > 8 ? ', ...' : '')
}

/**
 * The message of a failure, for a reason a person reads on the card.
 *
 * @param error - the failure the deployment answered with.
 * @returns its message.
 */
function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Resolve the tool service of a context without requiring it to be declared.
 *
 * The board does not inject the tool service: it needs it only to mask a light
 * reviewer, and a deployment that serves none must still mount the whole board
 * and lose only the mask. The lookup is a `get`, NOT a property read: cordis
 * throws on a property read of a service the plugin did not declare, so such a
 * read reports a perfectly good deployment as one that serves no tool service,
 * and every light review of it ends as `unisolated`.
 * @param ctx - the plugin context.
 * @returns the tool service, or undefined when this deployment serves none.
 */
function resolveToolService(ctx: Context): ReviewToolFace | undefined {
  try {
    const tools = ctx.get('tools') as unknown as Partial<ReviewToolFace> | undefined
    return tools !== undefined && typeof tools.restrict === 'function' ? tools as ReviewToolFace : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve the agent registry of a context without requiring it to be declared.
 *
 * The registry is where the live agent of a review session is found, so a
 * deployment that serves none cannot isolate a reviewer. The lookup is a
 * `get`, for the same reason the tool service is looked up that way.
 * @param ctx - the plugin context.
 * @returns the agent registry, or undefined when this deployment serves none.
 */
function resolveAgentRegistry(ctx: Context): Context['agents'] | undefined {
  try {
    const agents = ctx.get('agents')
    return agents ?? undefined
  } catch {
    return undefined
  }
}

/**
 * The tool view of an agent, in the scope of that agent.
 *
 * The mask belongs to the agent of the review session and to nothing else, so
 * it is applied through that agent's own scoped view of the tool service: the
 * service refuses a restriction that is not made inside a scope, because a
 * context-global restriction would mask every agent of the deployment. The
 * view is read as a property of the agent's context, because that is what
 * binds the service to the scope of the agent; a deployment whose agent scope
 * declares no tool service has no way to mask a reviewer.
 * @param agent - the live agent of a review session.
 * @returns the scoped tool view, or undefined when the scope has none.
 */
function scopedToolsOf(agent: { readonly ctx?: Context }): ReviewToolFace | undefined {
  const agentCtx = agent.ctx
  if (agentCtx === undefined) return undefined
  try {
    const tools = agentCtx.tools as unknown as Partial<ReviewToolFace> | undefined
    return tools !== undefined && typeof tools.restrict === 'function' ? tools as ReviewToolFace : undefined
  } catch {
    return undefined
  }
}

/**
 * The face that isolates a light reviewer.
 *
 * The face asks the deployment two questions: whether it can mask a reviewer
 * at all (the probe, asked before the reviewer session exists), and it masks
 * the live agent of that session (the mask, applied between the creation of
 * the session and its first prompt).
 *
 * Both answers are read through the services the deployment serves, never
 * through a declared injection: the board declares no tool service, because a
 * deployment that serves none must still mount the whole board and lose only
 * the mask. A cordis property read of an undeclared service THROWS instead of
 * answering "absent", so such a read would turn every deployment into one
 * that cannot isolate a reviewer, and every light review would end as
 * `unisolated` — a card waiting for a person, with no reviewer at all.
 * @param ctx - the plugin context of the board.
 * @returns the mask face of the board.
 */
export function createReviewToolMask(ctx: Context): ReviewToolMaskFace {
  // The disposers of the roots the board installed, by review session: a review
  // session is never reused, and its agent scope unwinds the root with itself,
  // so this map only lets the board lift a mask it decided to abandon.
  const installed = new Map<string, () => void>()
  return {
    probe: () => {
      if (resolveToolService(ctx) === undefined) {
        throw new ReviewMaskError('this deployment serves no tool service, so a reviewer cannot be isolated')
      }
      if (resolveAgentRegistry(ctx) === undefined) {
        throw new ReviewMaskError('this deployment serves no agent registry, so a reviewer cannot be isolated')
      }
    },
    apply: (sessionId: string, allow: readonly string[]) => {
      const agents = resolveAgentRegistry(ctx)
      if (agents === undefined) {
        throw new ReviewMaskError('this deployment serves no agent registry, so a reviewer cannot be isolated')
      }
      const agent = agents.get(sessionId as Parameters<Context['agents']['get']>[0])
      if (agent === undefined) {
        throw new ReviewMaskError('the review session has no live agent to restrict')
      }
      const tools = scopedToolsOf(agent)
      if (tools === undefined) {
        throw new ReviewMaskError('this deployment serves no tool service, so a reviewer cannot be isolated')
      }
      const served = servedToolEntries(tools, agent)
      if (served === undefined) {
        throw new ReviewMaskError('this deployment gives the board no way to read back the tools a review session serves')
      }
      const missing = allow.filter(name => !served.has(name))
      if (missing.length > 0) {
        throw new ReviewMaskError('the review session does not serve the tool(s) the mask keeps: ' + missing.join(', '))
      }
      const problems: string[] = []
      // Mechanism one: the entries the agent's model step declares are the
      // entries of the root that agent selects, so a root holding the mask IS
      // the mask. The root answers from what it was handed and reads nothing.
      if (typeof tools.setRoot === 'function') {
        const masked = new Map(allow.map(name => [name, served.get(name)]))
        try {
          const disposer = tools.setRoot({
            getAll: () => [...masked.values()],
            get: (name: string) => masked.get(name),
            register: () => () => {},
            include: () => () => {},
          })
          if (typeof disposer === 'function') installed.set(sessionId, disposer)
          if (isMasked(servedToolNames(tools, agent), allow)) return
          problems.push('a masked root was installed and the session still serves '
            + leakedNames(servedToolNames(tools, agent) ?? [], allow))
        } catch (error) {
          problems.push('the masked root was refused: ' + failureMessage(error))
        }
      } else {
        problems.push('this deployment serves no per-agent tool root')
      }
      // Mechanism two: the scope restriction, which the deployment may accept
      // for inherited tools and still not apply to what the agent scope itself
      // offers — which is exactly what a live review showed.
      try {
        tools.restrict({ allow: [...allow] })
        if (isMasked(servedToolNames(tools, agent), allow)) return
        problems.push('a scoped restriction was accepted and the session still serves '
          + leakedNames(servedToolNames(tools, agent) ?? [], allow))
      } catch (error) {
        problems.push('the scoped restriction was refused: ' + failureMessage(error))
      }
      throw new ReviewMaskError('the tools of the review session could not be restricted ('
        + problems.join('; ') + ')')
    },
    release: (sessionId: string) => {
      const disposer = installed.get(sessionId)
      if (disposer === undefined) return
      installed.delete(sessionId)
      try {
        disposer()
      } catch {
        // A root the deployment already lifted needs no second lifting.
      }
    },
  }
}

/**
 * Resolve the native cordis timer service (dsh-base's own `cordis-plugin-timer`
 * row). The board arms its schedule through it so unloading the row clears
 * every pending timer with the owning fiber, instead of the row tracking raw
 * process handles by hand. A composition that serves no timer service keeps
 * working on the process globals.
 * @param ctx - the plugin context.
 * @returns the timer face, or undefined when this deployment serves none.
 */
export function resolveHostTimers(ctx: Context): HostTimerFace | undefined {
  try {
    const timer = ctx.get('timer') as Partial<HostTimerFace> | undefined
    if (timer === undefined) return undefined
    return typeof timer.timeout === 'function' && typeof timer.interval === 'function'
      ? { timeout: timer.timeout.bind(timer), interval: timer.interval.bind(timer) }
      : undefined
  } catch {
    return undefined
  }
}

/** Schema default, re-read for hand-built test contexts (the loader applies them normally). */
const DEFAULT_ANNOUNCE = false

/** The subset of the official permission-preset service the board reads. */
interface PermissionPresetsFace {
  catalog(): { defaultPreset?: unknown }
}

/**
 * The Host's own default permission preset, mapped into the board's vocabulary.
 *
 * This is the value new DSH sessions start at (the deployment's `permission`
 * settings row), so a board that follows it treats an ordinary card exactly as
 * the Host would. Absent when the deployment serves no permission catalog, or
 * its default is a current-session identity (`auto`) that names no fixed
 * sandbox mode; the caller then keeps the fail-safe baseline.
 * @param ctx - the plugin context.
 * @returns the Host default as a board permission, or undefined when unreadable.
 */
export function resolveHostDefaultPermission(ctx: Context): TaskPermission | undefined {
  try {
    const presets = ctx.get('permissionPresets') as PermissionPresetsFace | undefined
    if (presets === undefined || typeof presets.catalog !== 'function') return undefined
    const preset = presets.catalog()?.defaultPreset
    return isTaskPermission(preset) ? preset : undefined
  } catch {
    return undefined
  }
}

/**
 * Read the optional `llm` service. The board deliberately does not inject it:
 * a deployment without a model must still mount the board, and the parse route
 * answers a typed failure instead of the plugin failing to load (issue #1540).
 * @param ctx - the plugin context.
 * @returns the llm service, or undefined when this deployment serves none.
 */
export function resolveLlmRuntime(ctx: Context): LlmRuntime | undefined {
  try {
    const llm = ctx.get('llm') as LlmRuntime | undefined
    return llm !== undefined && typeof (llm as { stream?: unknown }).stream === 'function' ? llm : undefined
  } catch {
    return undefined
  }
}

/**
 * Read the deployment's OFFICIAL attachment storage.
 *
 * The board never writes into it: the bytes of a card's attachments live in
 * the board's own storage (see {@link createOwnedAttachmentStore}). This
 * service is read for its POLICY only — the image caps it publishes can lower
 * the board's own caps, never raise them.
 * @param ctx - the plugin context.
 * @returns the deployment's storage, or undefined when it serves none.
 */
export function resolveDeploymentAttachmentStore(ctx: Context): TasksFlowAttachmentStore | undefined {
  try {
    const store = ctx.get('attachments') as TasksFlowAttachmentStore | undefined
    return store !== undefined && typeof store.saveImage === 'function' ? store : undefined
  } catch {
    return undefined
  }
}

/**
 * Build the board's OWN attachment storage.
 *
 * The store lives under `$DSH_HOME/tasks-flow/attachments`, so the files of
 * this board never share a bucket with another board's files or with the
 * deployment's official attachment storage. It is the board's own service:
 * it is always available, and its deployment policy (when the deployment
 * publishes one) can only lower the caps the board enforces.
 * @param ctx - the plugin context, read for the deployment's image policy.
 * @returns the board's own attachment storage.
 */
export function createOwnedAttachmentStore(ctx: Context): OwnedAttachmentStore {
  return new OwnedAttachmentStore({
    deploymentLimits: () => deploymentImageLimits(resolveDeploymentAttachmentStore(ctx)),
  })
}

/**
 * The model-info reader the image preflight uses.
 *
 * It asks the OFFICIAL model service about one exact route. The model catalog
 * the board already publishes carries no modality information and must not be
 * used to answer that question: only the model's own declared input
 * modalities can refuse an image route, and a route whose modalities cannot be
 * read is UNKNOWN and therefore allowed.
 * @param ctx - the plugin context.
 * @returns the reader, or undefined when the deployment serves no model service.
 */
export function resolveModelInfoReader(ctx: Context): ModelInfoResolver | undefined {
  return async (provider: string, model: string): Promise<{ inputModalities?: readonly string[] } | undefined> => {
    const llm = resolveLlmRuntime(ctx)
    if (llm === undefined) return undefined
    try {
      const info = await llm.resolveModelInfo(provider, model)
      return { ...(info.inputModalities === undefined ? {} : { inputModalities: info.inputModalities }) }
    } catch (error) {
      console.warn('[dsh-tasks-flow] could not resolve the model info of ' + provider + '/' + model + '; the image preflight allows the route', error)
      return undefined
    }
  }
}

/**
 * The subset of `sessionController` the board uses to wake a cold persisted
 * session before running a slash command on it (issue #1861).
 */
interface SessionControllerFace {
  resolveAgent(
    sessionId: Parameters<Context['agents']['get']>[0],
  ): Promise<
    | { readonly agent: Parameters<Context['commands']['execute']>[0] }
    | { readonly error: { readonly message?: string } }
  >
}

/**
 * Resolve the optional `sessionController` service. Like the tool registry and
 * the llm runtime, it is read dynamically so capture-only test contexts that do
 * not mount the full session controller still activate the board.
 * @param ctx - the plugin context.
 * @returns the session controller face, or undefined when unavailable.
 */
export function resolveSessionController(ctx: Context): SessionControllerFace | undefined {
  try {
    const controller = (ctx as { get?: (name: string) => unknown }).get?.('sessionController') as SessionControllerFace | undefined
    return controller !== undefined && typeof controller.resolveAgent === 'function' ? controller : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve the live Agent for an execution session, resuming a cold persisted
 * session through `sessionController.resolveAgent` when it is not yet in
 * `ctx.agents` (issue #1861).
 *
 * A fresh run (`session/create`) or a session the browser is currently
 * following is already in `ctx.agents`, so the fast path returns immediately.
 * A scheduled or manual reuse of a cold session — one that `session/list`
 * reports as idle from disk without activating its Agent — is not in
 * `ctx.agents` when `pinAndPrompt` runs `/permission` ahead of
 * `session/selectModel` and `session/prompt`; delegating to
 * `sessionController.resolveAgent` resumes it with its recorded preset and
 * model-selection state, matching what those gateway endpoints do next.
 * @param ctx - the plugin context.
 * @param sessionId - the target execution session id.
 * @returns the live Agent for `sessionId`.
 */
export async function resolveExecutionAgent(
  ctx: Context,
  sessionId: Parameters<Context['agents']['get']>[0],
): Promise<Parameters<Context['commands']['execute']>[0]> {
  const live = ctx.agents.get(sessionId)
  if (live !== undefined) return live
  const controller = resolveSessionController(ctx)
  if (controller !== undefined) {
    const resolved = await controller.resolveAgent(sessionId)
    if ('agent' in resolved && resolved.agent !== undefined) return resolved.agent
    const detail = 'error' in resolved && typeof resolved.error?.message === 'string' && resolved.error.message !== ''
      ? `: ${resolved.error.message}`
      : ''
    throw new Error(`execution session ${sessionId} is not available${detail}`)
  }
  throw new Error(`execution session ${sessionId} is not available`)
}

/**
 * Activate the board's host half: ledger, routes, cron scheduler, power
 * inhibitor, and the model-facing announcement.
 *
 * The effective settings are the config the Host hands this row. The fields
 * the browser card edits are schema-volatile, so the Loader commits an
 * edit into the running fiber's references instead of remounting the row —
 * `sync` therefore reads them at use time and follows
 * `loader/volatile-update`, the event the Loader emits once it has committed
 * them. Every other field reloads the row, which re-runs this activation.
 * @param ctx - the plugin context (systemPrompt injected).
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export const apply = mountOnce(TASKS_FLOW_PACKAGE, applyImpl)

function applyImpl(ctx: Context, config?: Config): void {
  /** Current master switch (the browser half reads the same field from its own form). */
  const enabled = (): boolean => readConfigField(config?.enabled, true)
  /** Current announcement flag. */
  const announceToAgent = (): boolean => readConfigField(config?.announceToAgent, DEFAULT_ANNOUNCE)
  /** Current idle-sleep protection flag. */
  const preventIdleSleep = (): boolean => readConfigField(config?.preventIdleSleep, false)
  /** Current subtask depth limit (read live: the settings card edits it in place). */
  const maxSubtaskDepth = (): number => readConfigField(config?.maxSubtaskDepth, DEFAULT_SUBTASK_DEPTH)
  /** Current roster-poll cadence in seconds (read live: the settings card edits it in place). */
  const sessionPollSeconds = (): number => readConfigField(config?.sessionPollSeconds, DEFAULT_SESSION_POLL_SECONDS)
  /**
   * Current run-launch admission width. Read live on every admission, so the
   * settings card bounds the next launch of a run that is still queueing without
   * remounting the row; the Host clamps a hand-edited value into the schema range.
   */
  const runLaunchWidth = (): number => readConfigField(config?.runLaunchWidth, DEFAULT_RUN_LAUNCH_WIDTH)
  /**
   * Current daily token cap, read at each gate like the width above. The value
   * decides first: 0 — the default — ends the gate before a file is opened, so
   * a board that never set a cap pays nothing for it.
   */
  const spendBudgetTokens = (): number => readConfigField(config?.spendBudgetTokens, DEFAULT_SPEND_BUDGET_TOKENS)
  /**
   * The baseline the permission confirmation gate judges against: the row's own
   * `sessionDefaultPermission` when the deployment pins one, otherwise the Host's
   * default preset. Read per call through the ledger, so a Host Settings change
   * reaches the running board without remounting the row; the fail-safe default
   * still applies when no catalog is available.
   */
  const sessionDefaultPermission = (): TaskPermission =>
    config?.sessionDefaultPermission ?? resolveHostDefaultPermission(ctx) ?? DEFAULT_SESSION_PERMISSION
  /**
   * The work-report instruction in use, read live: the settings card and the
   * board's configuration window edit it in place, and an edit must reach the
   * runs that start after it without a remount. A blank value means the
   * built-in wording.
   */
  const workReportInstruction = (): string => readConfigField(config?.workReportInstruction, DEFAULT_WORK_REPORT_INSTRUCTION)
  /**
   * The launch-context instruction in use, read live: the settings card and the
   * board's configuration window edit it in place, and an edit must reach the
   * runs that start after it without a remount. A blank value means the
   * board's own wording.
   */
  const cardLaunchInstruction = (): string => readConfigField(config?.cardLaunchInstruction, DEFAULT_CARD_LAUNCH_INSTRUCTION)
  /**
   * The text-length limits in use, read live: the settings card and the board's
   * configuration window edit them in place, and an edit must reach the next
   * write without a remount. Every text the board stores is bounded by them.
   */
  const textLimits = (): TasksFlowTextLimits => resolveTextLimits({
    runResultSummaryMaxLength: readConfigField(config?.runResultSummaryMaxLength, DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH),
    runResultStepMaxLength: readConfigField(config?.runResultStepMaxLength, DEFAULT_RUN_RESULT_STEP_MAX_LENGTH),
    runResultFileMaxLength: readConfigField(config?.runResultFileMaxLength, DEFAULT_RUN_RESULT_FILE_MAX_LENGTH),
    runResultFileCommentMaxLength: readConfigField(config?.runResultFileCommentMaxLength, DEFAULT_RUN_RESULT_FILE_COMMENT_MAX_LENGTH),
    runResultCommitMaxLength: readConfigField(config?.runResultCommitMaxLength, DEFAULT_RUN_RESULT_COMMIT_MAX_LENGTH),
    runResultResultMaxLength: readConfigField(config?.runResultResultMaxLength, DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH),
    runResultQuestionMaxLength: readConfigField(config?.runResultQuestionMaxLength, DEFAULT_RUN_RESULT_QUESTION_MAX_LENGTH),
    runResultPromptMaxLength: readConfigField(config?.runResultPromptMaxLength, DEFAULT_RUN_RESULT_PROMPT_MAX_LENGTH),
    runResultPromptSnapshotMaxLength: readConfigField(config?.runResultPromptSnapshotMaxLength, DEFAULT_RUN_RESULT_PROMPT_SNAPSHOT_MAX_LENGTH),
    executionSummaryMaxLength: readConfigField(config?.executionSummaryMaxLength, DEFAULT_EXECUTION_SUMMARY_MAX_LENGTH),
  })
  /**
   * The branch an isolated card's branch is merged back into, read live: the
   * settings card edits it in place, and an edit must reach the runs that
   * start after it without a remount. Blank means the repository's current
   * branch at the moment the run starts.
   *
   * The isolation MODE is not a deployment setting: every card asks for its
   * own isolation through `TaskRecord.isolationMode`.
   */
  const branchIsolationBaseBranch = (): string | undefined => {
    const branch = readConfigField(config?.branchIsolationBaseBranch, '').trim()
    return branch === '' ? undefined : branch
  }

  /**
   * The board's own test settings, read live: the settings card edits them in
   * place, and an edit must reach the tests that start after it without a
   * remount.
   *
   * A blank command means the board has no test at all: that is a state of
   * the card, not a broken configuration.
   */
  const boardTestSettings = (): BoardTestSettings => ({
    command: readConfigField(config?.testCommand, ''),
    reportPath: readConfigField(config?.testReportPath, ''),
    timeoutMinutes: normalizeTestTimeoutMinutes(readConfigField(config?.testTimeoutMinutes, DEFAULT_TEST_TIMEOUT_MINUTES))
      ?? DEFAULT_TEST_TIMEOUT_MINUTES,
  })

  /**
   * Live reader of the per-workspace test-infrastructure modes (volatile
   * config, design 2026-12-13 §4.3). The board resolves the mode of a card's
   * workspace from this map; an absent entry is the default `auto`.
   */
  const testInfraModes = (): Record<string, TestInfraMode> => readConfigField(config?.testInfraMode, {})

  /**
   * Live readers of the test doctor's per-workspace settings (volatile config,
   * design 2026-12-13 §4.5). The board validates the cron itself through
   * `core/schedule.ts` — an unreadable entry falls back to the daily default,
   * so this reader only hands over what the operator stored.
   */
  const doctorCron = (): Record<string, string> => readConfigField(config?.doctorCron, {})
  const doctorEnabled = (): Record<string, boolean> => readConfigField(config?.doctorEnabled, {})

  // The catalog reader needs the service, and the service needs the reader;
  // the reader only runs after start(), so a late holder is enough.
  let hostForCatalog: TasksFlowHostService | undefined
  /**
   * Live reader of the host model catalog, normalized for the board. The
   * service reads it once per run group and carries the value, so a settings
   * edit only reaches executions that start afterwards.
   */
  const modelCatalog = async (): Promise<ModelCatalogView | undefined> => {
    const runner = hostForCatalog?.runner
    return runner === undefined ? undefined : normalizeCatalog(await runner.modelCatalog())
  }
  /**
   * Live reader of the deployment's skill roster: the skills a card may name
   * for its runs. The registry and the preset registry are resolved per read,
   * so a deployment that mounts them after the board still gains the roster.
   */
  const skillCatalog = async (query: { cwd?: string; mode?: string }): Promise<SkillCatalogEntry[] | undefined> =>
    await readSkillCatalog(resolveSkillRegistry(ctx), resolvePresetRegistry(ctx), query)
  /**
   * Live reader of the new-card defaults, read at every use like the switch
   * above: the create dialog prefills from the published snapshot, and each
   * creating session re-reads them when it submits the create. A blank value
   * means "not set" and reaches the resolver as an absent target.
   */
  const cardDefaults = (): CardDefaults => {
    const permission = readConfigField<TaskPermission | ''>(config?.cardDefaultPermission, '')
    return {
      mode: readConfigField(config?.cardDefaultMode, '').trim() || undefined,
      permission: isTaskPermission(permission) ? permission : undefined,
      model: readConfigField(config?.cardDefaultModel, '').trim() || undefined,
      reasoningEffort: readConfigField(config?.cardDefaultReasoningEffort, '').trim() || undefined,
    }
  }
  /**
   * The board's global review-output settings, read live when a review
   * starts: the three volatile keys reach every future reviewer session
   * without remounting the row, and a board nobody configured reads exactly
   * the defaults it had before these keys existed.
   */
  const reviewOutputSettings = (): ReviewOutputSettings => ({
    language: readConfigField(config?.reviewOutputLanguage, DEFAULT_REVIEW_OUTPUT_LANGUAGE),
    detail: readConfigField(config?.reviewDetailLevel, DEFAULT_REVIEW_DETAIL_LEVEL),
    expression: readConfigField(config?.reviewExpressionLevel, DEFAULT_REVIEW_EXPRESSION_LEVEL),
  })
  // The 0.2.1 gateway requires every request to name the peer it speaks for:
  // the board calls as the host-local owner, so its peer is minted on this
  // fiber and aborts with it (see createOwnerPeer).
  const ownerPeer = createOwnerPeer(ctx)
  // A deployment that registers the legacy Agent Teams fingerprint cannot
  // orchestrate under the dispatcher preset: the preset's own compatibility
  // gate stops and waits for a human reply, which a scheduled or unattended run
  // never brings (issue #2031). Read at launch, so a runtime mounted after this
  // row is still judged, and read tolerantly: no registry, no lookup half, or a
  // throw all answer false, which keeps today's behaviour rather than refusing
  // cards on a guess.
  const legacyAgentTeams = (): boolean => {
    const lookup = lookupOf(resolveToolRegistry(ctx))
    if (lookup === undefined) return false
    try {
      return lookup.get(LEGACY_AGENT_TEAMS_TOOL) !== undefined
    } catch {
      return false
    }
  }
  /**
   * Whether the board's model-facing tools are registered in the host right
   * now. Read live: the master switch and the tool registry itself decide it,
   * and a card run asks for a work report only when the board's report tool
   * can actually be called.
   */
  let toolsRegistered = false
  // The board's spend moves without the task ledger moving, so the board
  // publishes it on its own schedule: a throttled push keeps a running card's
  // numbers fresh without turning every model call into a state read per tab.
  let spendPublishTimer: ReturnType<typeof setTimeout> | undefined
  const publishSpendChange = (): void => {
    if (spendPublishTimer !== undefined) return
    spendPublishTimer = setTimeout(() => {
      spendPublishTimer = undefined
      host.publishSpendChange()
    }, SPEND_PUBLISH_DEBOUNCE_MS)
    spendPublishTimer.unref?.()
  }
  // The board's own spend ledger: the tokens the board's own sessions spent
  // today. The fold reads the session event stream, and only the sessions the
  // board owns count — the operator's own conversation is not board work and
  // never spends the board's budget.
  const spendLedger = new HostSpendLedger()
  // The conversations the board opened. The knowledge-graph guidance the board
  // carries reaches these sessions and no others: a conversation outside the
  // board reads the graphify plugin's own policy and nothing more.
  const boardSessions = new BoardSessionRegistry()
  // The board itself, once it exists: the session stream tells the board when
  // a conversation the operator went on with moved on, and that is a new step
  // of the card the conversation belongs to.
  let boardHost: TasksFlowHostService | undefined
  ctx.on('session/event', (session, event) => {
    const counted = spendLedger.observe(
      { id: session.id, header: session.header },
      { type: event.type, seq: event.seq, time: event.time, data: event.data },
    )
    // A card that runs spends tokens without writing a card, so the ledger's
    // revision does not move and the stream would stay quiet. The publish is
    // throttled: a model call every few seconds must not turn into a state
    // read per tab.
    if (counted) publishSpendChange()
    // The conversation the operator went on with is a step of the card it
    // belongs to: the board records it as one, so the card goes back to work
    // and its badge counts the step.
    boardHost?.observeSessionActivity(session.id, event.time)
    // The operator's own words in the conversation of a card are that step:
    // the card leaves the column it waits in — a card that was finished goes
    // back to work — and the error state of a run the conversation took back
    // is gone.
    if (boardHost !== undefined && sessionEventIsOperatorMessage(event.type, event.data)) {
      boardHost.observeOperatorMessage(session.id, event.time)
    }
    // A run the operator interrupted and then went on with is not a failed
    // run: the conversation took the work back, so the card goes back to work
    // and the error state of the interrupted run is gone.
    if (boardHost !== undefined && sessionEventIsWork(event.type)) {
      resumeInterruptedRun(boardHost.ledger, session.id, event.time)
    }
  })
  // The board's own attachment storage. It is the board's service, not the
  // deployment's: the bytes of a card's attachments live under the board's
  // own root (`$DSH_HOME/tasks-flow/attachments`), and the deployment's
  // official storage is read for its image policy only.
  const attachmentStore = createOwnedAttachmentStore(ctx)
  const host = new TasksFlowHostService(ctx.typertGateway, {
    workspaceRegistry: ctx.workspaceRegistry,
    ownerPeer,
    sessionDefaultPermission,
    maxSubtaskDepth: maxSubtaskDepth(),
    runLaunchWidth,
    spendBudgetTokens,
    spendUsedToday: (now) => spendLedger.usedTokensToday(now),
    onBoardSession: (sessionId) => {
      spendLedger.adoptSession(sessionId)
      boardSessions.mark(sessionId)
    },
    sessionSpend: () => spendLedger.sessionSpend(),
    spendRevision: () => spendLedger.revision(),
    // The sessions the board's cards ran in are read once from their own
    // history, so a card that ran before this Host started is no longer read
    // as free.
    recoverSpend: async (sessionIds) => {
      const outcome = await recoverBoardSpend(spendLedger, sessionIds)
      if (outcome.recovered > 0 || outcome.unreadable > 0) {
        console.info(`[dsh-tasks-flow] the spend of ${outcome.recovered} past card session(s) was recovered from their own history; ${outcome.unreadable} could not be read`)
      }
    },
    cardDefaults,
    modelCatalog,
    skillCatalog,
    attachments: () => attachmentStore,
    modelInfo: () => resolveModelInfoReader(ctx),
    legacyAgentTeams,
    reportTool: () => toolsRegistered,
    workReportInstruction,
    cardLaunchInstruction,
    textLimits,
    branchIsolationBaseBranch,
    boardTestSettings,
    testInfraModes,
    doctorCron,
    doctorEnabled,
    reviewOutputSettings,
    timers: resolveHostTimers(ctx),
    // The mask of a light review: the live agent of the reviewer session is
    // restricted to the review tool, in the scope of that agent, before the
    // first prompt is queued. A deployment that serves no agent registry or no
    // tool service cannot isolate a reviewer, and a light review then gets no
    // reviewer at all.
    reviewToolMask: createReviewToolMask(ctx),
    commandDispatcher: {
      async execute(sessionId, line, signal) {
        const agent = await resolveExecutionAgent(ctx, sessionId)
        return (await ctx.commands.execute(agent, line, [], signal))?.result
      },
    },
  })
  boardHost = host
  hostForCatalog = host
  // Configuration before start(): a disabled row must not take the first
  // scheduler tick, which would roll schedules the board is not running.
  host.setConfiguration(enabled(), preventIdleSleep(), sessionPollSeconds())
  host.start()

  // External providers. The board publishes its registration service so any
  // provider package can resolve it and admit itself; the board itself knows
  // no provider vocabulary. A capture-only test context implements no service
  // registry and the board still serves its own surfaces.
  //
  // The same service carries the read/write face an in-process consumer drives
  // the board through — the remote bridge's board plugin reads and applies over
  // it instead of opening an HTTP surface of its own, which the board's routes
  // would refuse anyway (their guard admits a browser-shaped request, not a
  // process). Every member is a forward of the Host service method of the same
  // name: no gate, no normalization and no state lives here, so a consumer
  // reaching the board this way is refused by exactly what refuses a browser.
  if (typeof (ctx as { provide?: unknown }).provide === 'function') {
    ctx.provide(TASKS_FLOW_SERVICE_NAME, {
      registerExtension: (extension: TasksFlowExtension) => host.registerExtension(extension),
      isExtensionEnabled: (extensionId: string) => host.extensions.isActive(extensionId),
      snapshot: () => host.snapshot(),
      apply: (requestId: string, action: TasksFlowAction, initiator?: string) => host.apply(requestId, action, initiator),
      subscribe: (listener: () => void) => host.subscribe(listener),
      modelCatalogOptions: () => host.modelCatalogOptions(),
    })
  }

  // Agent tools: the same Host ledger the browser drives, so any session can
  // list, create, link, run and settle board work. Registration follows the
  // master switch (a disabled board answers no tool call), and the mount
  // effect below owns the disposers. Provider tools register through the
  // extension registry, which follows the same gate and rebinds when the tool
  // registry appears late.
  let disposeTools: (() => void) | undefined
  const setToolsEnabled = (active: boolean): void => {
    if (!active) {
      // Releasing is the whole job on the way down. Rebinding the extension
      // registry here would re-register every provider tool, and the teardown
      // path runs this while the fiber is already unloading, so each of those
      // re-registrations is a request the host can only refuse.
      disposeTools?.()
      disposeTools = undefined
      toolsRegistered = false
      return
    }
    host.extensions.setToolRegistry(() => resolveToolRegistry(ctx))
    if (disposeTools !== undefined) return
    const registry = resolveToolRegistry(ctx)
    if (registry === undefined) {
      toolsRegistered = false
      return
    }
    const disposers = buildTasksFlowTools(host).map(tool => registry.register(tool))
    toolsRegistered = true
    disposeTools = () => {
      for (const dispose of disposers.splice(0)) dispose()
    }
  }
  setToolsEnabled(enabled())
  // A registry that activates after this row (or a row activated before it) is
  // followed through scoped injection where the runtime serves one; capture-only
  // contexts without it register through the direct resolution above.
  const scopedInject = (ctx as { inject?: (names: readonly string[], callback: (scoped: Context) => unknown) => unknown }).inject
  if (typeof scopedInject === 'function') {
    scopedInject.call(ctx, ['tools'], () => {
      setToolsEnabled(enabled())
      // The extension registry follows the same rebinding: a registry that
      // appears (or is replaced) after a provider started adopts its tools.
      host.extensions.setToolRegistry(() => resolveToolRegistry(ctx))
      // Cordis unloads and re-runs this callback when the injected service's
      // provider fiber changes, and the old registry dies with its provider.
      // Releasing the guard here is what lets the callback register into the
      // NEW registry instead of short-circuiting on the stale disposer.
      return () => {
        disposeTools?.()
        disposeTools = undefined
        toolsRegistered = false
      }
    })
  }

  /**
   * The connection service captured in a scope that injects BOTH `connection`
   * and `connection.authentication`. Post-#8266 hosts answer the peer-auth
   * fence through `connection.admit(request)`, and that method reads
   * `connection.authentication` through the CALLING context: a bare
   * `ctx.get('connection')` from this row throws "cannot get property
   * \"connection.authentication\" without inject", which escaped every route
   * handler as a bare 400. The scope keeps the row's own inject list unchanged
   * (the service stays optional: a deployment without it keeps the loopback
   * fence), and a cohort whose connection has no authentication sub-service
   * simply never activates this scope, leaving the `requestRejection` bridge.
   */
  let admittedConnection: TasksFlowConnectionTrust | undefined
  const scopedInjectConnection = (ctx as { inject?: (names: readonly string[], callback: (scoped: Context) => unknown) => unknown }).inject
  if (typeof scopedInjectConnection === 'function') {
    scopedInjectConnection.call(ctx, ['connection', 'connection.authentication'], (scoped: Context) => {
      scoped.effect(() => {
        admittedConnection = resolveConnectionTrust(scoped)
        return () => {
          admittedConnection = undefined
        }
      }, 'tasks-flow: connection trust')
    })
  }

  ctx.effect(() => {
    const disposers: Array<() => void> = []
    try {
      const routes = makeTasksFlowRoutes(host, {
        ...resolveProxyAccess(config),
        connection: () => admittedConnection ?? resolveConnectionTrust(ctx),
      }, {
        attachments: () => attachmentStore,
        parseTask: async (request, signal) => {
          const llm = resolveLlmRuntime(ctx)
          if (llm === undefined) throw new TaskParseError('no-model', 'this deployment serves no llm service')
          // The rosters the analysis picks from: the same skill roster the
          // form's picker shows (the Host resolves the workspace id itself),
          // and the tool names when the registry exposes a listing face. A
          // roster read failure degrades the analysis, never the parse.
          let skills: SkillCatalogEntry[] = []
          try {
            skills = (await host.skillCatalogOptions(request.workspaceId, request.mode)).skills
          } catch {
            skills = []
          }
          const tools = resolveToolRoster(ctx)
          return await parseTaskDraft(llm, request, signal, {
            skills,
            ...(tools === undefined ? {} : { tools }),
          })
        },
      })
      for (const route of routes) disposers.push(ctx.webServer.register(route))
    } catch (error) {
      // A failed mount must not leave the agent tools bound to a disposed
      // host: the effect cleanup never runs when this body throws.
      setToolsEnabled(false)
      for (const dispose of disposers) dispose()
      host.dispose()
      spendLedger.dispose()
      throw error
    }
    return () => {
      setToolsEnabled(false)
      for (const dispose of disposers) dispose()
      host.dispose()
      // The pending publish must not fire into a board that is going away.
      if (spendPublishTimer !== undefined) {
        clearTimeout(spendPublishTimer)
        spendPublishTimer = undefined
      }
      // The day's totals are written once more on the way out, so a Host that
      // stops between two runs does not lose what the board spent today.
      spendLedger.dispose()
    }
  }, 'tasks-flow: host ledger, scheduler, and routes')

  let disposeSection: (() => void) | undefined
  let applied: { enabled: boolean; announceToAgent: boolean; preventIdleSleep: boolean; maxSubtaskDepth: number; sessionPollSeconds: number; doctorKey: string } | undefined

  // Apply the current values to the host service and the announcement. A
  // commit that changes nothing visible is a no-op, so following a coarse
  // invalidation cannot churn the system-prompt registry. The section is kept
  // under one disposer: re-registering first tears the old one down so a
  // duplicate-name registration never throws.
  const sync = (): void => {
    const next = {
      enabled: enabled(),
      announceToAgent: announceToAgent(),
      preventIdleSleep: preventIdleSleep(),
      maxSubtaskDepth: maxSubtaskDepth(),
      sessionPollSeconds: sessionPollSeconds(),
      // The doctor re-arms from the live config maps; a change of any one of
      // them must reach the armed timers now, not on the next Host start. The
      // mode belongs in the key: turning a workspace `off` silences its doctor,
      // and turning it back to `auto` re-arms it (core/test-doctor.ts
      // `isDoctorActive` reads the mode as the master switch).
      doctorKey: JSON.stringify([testInfraModes(), doctorCron(), doctorEnabled()]),
    }
    if (applied !== undefined && applied.enabled === next.enabled && applied.announceToAgent === next.announceToAgent && applied.preventIdleSleep === next.preventIdleSleep && applied.maxSubtaskDepth === next.maxSubtaskDepth && applied.sessionPollSeconds === next.sessionPollSeconds && applied.doctorKey === next.doctorKey) {
      return
    }
    const doctorChanged = applied !== undefined && applied.doctorKey !== next.doctorKey
    applied = next
    host.ledger.setMaxSubtaskDepth(next.maxSubtaskDepth)
    host.setConfiguration(next.enabled, next.preventIdleSleep, next.sessionPollSeconds)
    if (doctorChanged) host.refreshTestDoctor()
    setToolsEnabled(next.enabled)
    if (disposeSection !== undefined) {
      disposeSection()
      disposeSection = undefined
    }
    if (!next.enabled || !next.announceToAgent) return
    disposeSection = ctx.systemPrompt.section({
      name: 'plugin:tasks-flow',
      order: SECTION_ORDER,
      // The announcement names the tasks_flow_* tools, so it renders only while
      // at least one of them is reachable: a runtime that serves no tool
      // registry, or a restriction that withholds them, must not leave guidance
      // telling the model to call tools this session cannot see.
      text: visibleToolText(lookupOf(resolveToolRegistry(ctx)), TASKS_FLOW_TOOL_NAMES, TASKS_FLOW_GUIDANCE),
    })
  }

  // A settings edit of a volatile field is committed into the references this
  // fiber already holds, with no remount and no second call to apply: the
  // commit event is what makes the edit take effect without a restart.
  ctx.on('loader/volatile-update', () => { sync() })
  sync()

  // The knowledge-graph guidance of a card run.
  //
  // The graphify plugin adds its own decision policy to every session of every
  // workspace — that policy belongs to the plugin and stays where the plugin
  // put it. The extended guidance (the graph comes first, and what the graph
  // costs to keep fresh) is the board's own, and it reaches the conversations
  // the board opened and no others: a conversation outside the board reads the
  // plugin's policy and nothing more.
  //
  // The section is registered once and never re-registered: its text depends on
  // the session the prompt is assembled for, not on a configuration value, so a
  // settings edit has nothing to change here.
  ctx.systemPrompt.section({
    name: GRAPHIFY_GUIDANCE_SECTION_NAME,
    order: GRAPHIFY_GUIDANCE_SECTION_ORDER,
    text: graphifyGuidanceProvider(
      (sessionId) => boardSessions.has(sessionId) || (sessionId !== undefined && host.ledger.ownsSession(sessionId)),
      () => lookupOf(resolveToolRegistry(ctx)),
    ),
  })

  // The board's own dispatcher preset. It is declared with the Host's
  // agent-preset registry when the registry is available, so a deployment that
  // serves one lists this board's preset under its own id — never another
  // board's preset with the same name.
  declareDispatcherPreset(ctx)
  // The board's own light-reviewer preset, declared by the same rule: the
  // shape of a light review belongs to this package, not to some foreign
  // preset that happens to share the name.
  declareLightReviewerPreset(ctx)
}
