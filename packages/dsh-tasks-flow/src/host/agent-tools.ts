/**
 * Agent tools for the task board: the DSH-native counterpart of the board UI.
 *
 * Every tool drives the same Host ledger the browser drives, so a task created
 * in the GUI is immediately operable from any session and vice versa. Domain
 * refusals come back as ok:false values the model can react to; the Host
 * ledger stays the only authority, so every gate the UI honors still holds
 * here (fail-closed pins, the permission confirmation gate, the subtask depth
 * limit, the running-task locks).
 *
 * Deliberately absent: confirm-permission. That gate exists so a HUMAN lifts an
 * above-default permission binding; a tool that could stamp it would make the
 * gate decorative. An agent that hits it must ask the user to confirm in the
 * board UI.
 *
 * @module dsh-tasks-flow/host/agent-tools
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { DEFAULT_SESSION_PERMISSION, requiresPermissionConfirmation } from '../core/handover.ts'
import { DEFAULT_SUBTASK_DEPTH, directSubtasks, taskDepth } from '../core/subtask.ts'
import {
  TASKS_FLOW_BOARD_SCOPE,
  TASKS_FLOW_FOREIGN_CARD_RULE,
  boardIdentityView,
  unknownCardMessage,
  unknownParentMessage,
} from '../core/board-identity.ts'
import {
  TAG_INHERITANCE_MODES,
  TASK_PERMISSIONS,
  type CardOpenQuestion,
  type ExecutionRecord,
  type NewTaskInput,
  type QuestionEntry,
  type RunResultFileInput,
  type RunResultRecord,
  type ScheduleMode,
  type ScheduleRule,
  type TaskPermission,
  type TaskRecord,
  type TaskTag,
  type TaskType,
  type TagInheritanceMode,
} from '../core/tasks.ts'
import { carriesRunPrompt, taskTypeOf, unknownTypeOf } from '../core/task-type.ts'
import { featureWorkspaceSource } from '../core/feature-workspace.ts'
import { cardScopeOf } from '../core/card-number.ts'
import type { SetSchedulePatch } from '../core/use-cases/task-schedule.ts'
import type { TaskUpdatePatch } from '../core/use-cases/task-update.ts'
import type { TasksFlowAction, TasksFlowSnapshot } from '../protocol.ts'
import type { TasksFlowLaunchTrigger } from '../core/extension.ts'
import { normalizeVerdictInput, type ReviewVerdictAnswer, type ReviewVerdictInput, type ReviewVerdictKind } from '../core/review-verdict.ts'


/**
 * The narrow Host face the tools need. TasksFlowHostService satisfies it
 * structurally, so tests and a future host can drive the same surface.
 */
export interface TasksFlowToolHost {
  /** Current board snapshot (tasks + scheduler + power + deployment constants). */
  snapshot(): TasksFlowSnapshot
  /**
   * Submit one confirmed Host action; returns the resulting snapshot. `trigger`
   * names the entry that asked for a run when the tool knows it is the tool, so
   * a provider's launch handler can tell an agent's run from a person's.
   */
  apply(requestId: string, action: TasksFlowAction, initiator?: string, trigger?: TasksFlowLaunchTrigger): TasksFlowSnapshot | Promise<TasksFlowSnapshot>
  /** What running providers say about one card, keyed by extension id (optional). */
  describeTask?(task: TaskRecord): Record<string, Record<string, unknown>> | undefined
  /** The run handle a provider holds for one card, keyed by extension id (optional). */
  describeRun?(taskId: string): Record<string, Record<string, unknown>> | undefined
  /**
   * Record the verdict of an automatic review (optional).
   *
   * The review tool exists only because the Host owns the review: the verdict
   * decides whether the work is merged, sent back or parked, so it is decided
   * by the Host service and not by the tool. The Host RECORDS the verdict here
   * and applies it when the reviewer session ends: the reviewer is still reading
   * the card's checkout, and an approval merges the branch and removes it.
   *
   * Both forms of the verdict are accepted: the old `{ approved, reason }` and
   * the new `{ outcome, reason, findings }`.
   */
  recordReviewVerdict?(taskId: string, verdict: ReviewVerdictInput): Promise<ReviewVerdictAnswer> | ReviewVerdictAnswer
}

/**
 * The one provider view a card carries, with its extension id as `provider`.
 * A provider that says `localPermission: false` marks a card the board's
 * session permission gate does not govern (it runs outside this Host).
 */
function remoteView(views: Record<string, Record<string, unknown>> | undefined): { view: Record<string, unknown>; localPermission: boolean } | undefined {
  if (views === undefined) return undefined
  const [id, view] = Object.entries(views)[0] ?? []
  if (id === undefined || view === undefined) return undefined
  const { localPermission, ...rest } = view
  return { view: { provider: id, ...rest }, localPermission: localPermission !== false }
}

/** Registered tool names, in registration order. */
export const TASKS_FLOW_TOOL_NAMES = [
  'tasks_flow_list',
  'tasks_flow_get',
  'tasks_flow_create',
  'tasks_flow_update',
  'tasks_flow_set_parent',
  'tasks_flow_run',
  'tasks_flow_manage',
  'tasks_flow_schedule',
  'tasks_flow_report',
  'tasks_flow_review',
] as const

/** Unconstrained JSON value the tools return (their output schema is the JSON node). */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Model-facing JSON rendering shared by every tool. */
function renderJson(_args: unknown, value: unknown): ContentBlock[] {
  return [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }]
}

/** Mark an already JSON-safe projection as the tool's canonical value. */
function json(value: unknown): Json {
  return value as Json
}

/** A domain refusal the model is expected to read and act on. */
function refused(code: string, message: string): Json {
  return json({ ok: false, code, message })
}

/**
 * The refusal for a card id this board does not own.
 *
 * The message names the board: a bare "no task with id X" reads as "this
 * card does not exist", and a model that believes that creates one - the
 * cross-board leak this board must not have.
 * @param taskId - the id the caller asked for.
 * @returns the refusal value.
 */
function unknownCard(taskId: string): Json {
  return refused('task-not-found', unknownCardMessage(taskId))
}

/**
 * The refusal for a parent id this board does not own.
 * @param parentId - the id the caller offered as the parent.
 * @returns the refusal value.
 */
function unknownParent(parentId: string): Json {
  return refused('parent-not-found', unknownParentMessage(parentId))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function has(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/**
 * The calling session id, for the execution audit trail (the same stamp the
 * browser asserts). Absent when a call has no agent behind it.
 */
export function callingSessionId(exec: { agent?: unknown }): string | undefined {
  const agent = exec.agent as { session?: { id?: unknown; header?: { id?: unknown } } } | undefined
  const id = agent?.session?.id ?? agent?.session?.header?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function scheduleView(schedule: ScheduleRule): Record<string, unknown> {
  return {
    enabled: schedule.enabled,
    mode: schedule.mode,
    // A one-shot has no cron, and carries its planned instant instead.
    ...(schedule.cron === undefined ? {} : { cron: schedule.cron }),
    ...(schedule.at === undefined ? {} : { at: schedule.at }),
    // Absent means the rule follows the Host zone, which the board view reports.
    ...(schedule.timeZone === undefined ? {} : { timeZone: schedule.timeZone }),
    ...(schedule.nextRunAt === undefined ? {} : { nextRunAt: schedule.nextRunAt }),
    ...(schedule.lastTriggeredAt === undefined ? {} : { lastTriggeredAt: schedule.lastTriggeredAt }),
    // The run budget: what the scheduler has already opened, its cap (absent =
    // unlimited), and how the rule stopped or what it last skipped.
    runCount: schedule.runCount,
    ...(schedule.maxRuns === undefined ? {} : { maxRuns: schedule.maxRuns }),
    ...(schedule.endedAt === undefined ? {} : { endedAt: schedule.endedAt }),
    ...(schedule.endedReason === undefined ? {} : { endedReason: schedule.endedReason }),
    ...(schedule.skippedAt === undefined ? {} : { skippedAt: schedule.skippedAt }),
    ...(schedule.skippedReason === undefined ? {} : { skippedReason: schedule.skippedReason }),
  }
}

function tagView(tag: TaskTag): Record<string, unknown> {
  return { name: tag.name, ...(tag.promptPrefix === undefined ? {} : { promptPrefix: tag.promptPrefix }) }
}

function executionView(execution: ExecutionRecord): Record<string, unknown> {
  return {
    id: execution.id,
    ...(execution.sessionId === undefined ? {} : { sessionId: execution.sessionId }),
    startedAt: execution.startedAt,
    ...(execution.endedAt === undefined ? {} : { endedAt: execution.endedAt }),
    ...(execution.result === undefined ? {} : { result: execution.result }),
    // The conclusion of a succeeded run and the reason of a failed one never
    // share a field: summary says what was done, error says why it failed.
    ...(execution.summary === undefined ? {} : { summary: execution.summary.text }),
    ...(execution.error === undefined ? {} : { error: execution.error }),
    ...(execution.errorCode === undefined ? {} : { errorCode: execution.errorCode }),
    ...(execution.retryHint === undefined ? {} : { retryHint: execution.retryHint }),
    // The session that asked for the run (audit only; client-asserted by the
    // browser, the calling session here). On an external record it names the
    // outside agent instead, which is what distinguishes it in the history.
    ...(execution.initiatedBy === undefined ? {} : { initiatedBy: execution.initiatedBy }),
    // Set only by record-external-outcome: the Host observed no session for it.
    ...(execution.external === true ? { external: true } : {}),
    // Every Host run joins a run group (single-member for a new run, and
    // multi-member for a group the ledger stored before it stopped spreading one
    // run across a subtree); the field keeps its historical name.
    ...(execution.runGroupId === undefined ? {} : { cascade: true }),
    // A parent of a stored group has settled its own turn but still waits for
    // its members; that is not a stuck card and the model must not retry it.
    ...(execution.ownResult === undefined
      ? {}
      : { ownResult: execution.ownResult, awaitingSubtasks: execution.endedAt === undefined }),
  }
}

/**
 * One compact task row for the model: identity, column, lineage, execution
 * targets, schedule, and the latest run. The prompt body rides only
 * tasks_flow_get, so a fifty-task list stays readable.
 */
function taskSummary(
  task: TaskRecord,
  tasks: readonly TaskRecord[],
  sessionDefault: TaskPermission | undefined,
  host?: TasksFlowToolHost,
): Record<string, unknown> {
  const latest = task.executions.at(-1)
  const remote = remoteView(host?.describeTask?.(task))
  const subtaskCount = directSubtasks(tasks, task.id).length
  return {
    id: task.id,
    title: task.title,
    // The number the board paints in front of the title. It is the card's
    // identity inside its project, so a model names a card by it and never
    // confuses two cards that happen to share a title.
    ...(task.number === undefined ? {} : { number: task.number }),
    status: task.status,
    // The kind of the card: a feature owns a list of tasks, a task is a leaf
    // under one, a bug stands on its own and shares the board's workflow.
    type: taskTypeOf(task),
    // A card whose kind THIS BUILD DOES NOT KNOW is reported under the name
    // it claims, never under a kind of this build: the card does not run and
    // waits for a human, and the model has to see that it is the case.
    ...(unknownTypeOf(task) === undefined ? {} : { unknownType: unknownTypeOf(task) }),
    description: task.description,
    ...(task.parentId === undefined ? {} : { parentId: task.parentId }),
    ...(subtaskCount === 0 ? {} : { subtaskCount }),
    ...(task.archivedAt === undefined ? {} : { archivedAt: task.archivedAt }),
    ...(task.tags === undefined ? {} : { tags: task.tags.map(tagView) }),
    // Which of this card's labels its subtasks inherit. The model creates the
    // subtasks, so it has to be able to see the rule the parent's labels
    // follow.
    ...(task.tagInheritance === undefined ? {} : { tagInheritance: task.tagInheritance }),
    ...(task.workspaceId === undefined ? {} : { workspaceId: task.workspaceId }),
    ...(task.mode === undefined ? {} : { mode: task.mode }),
    ...(task.permission === undefined ? {} : { permission: task.permission }),
    ...(task.model === undefined ? {} : { model: task.model }),
    ...(task.reasoningEffort === undefined ? {} : { reasoningEffort: task.reasoningEffort }),
    ...(task.reuseSession === true ? { reuseSession: true } : {}),
    ...(task.teamRun === true ? { teamRun: true } : {}),
    ...(task.schedule === undefined ? {} : { schedule: scheduleView(task.schedule) }),
    ...(task.freeze === undefined ? {} : { continuationCard: true }),
    ...(task.permissionConfirmedAt === undefined ? {} : { permissionConfirmedAt: task.permissionConfirmedAt }),
    // Whether this card may run at all: an elevated binding still needs a
    // human confirmation, and only a human can give it.
    // A card that runs outside this Host is not governed by the session
    // permission gate, so it never reports a pending confirmation it cannot use.
    ...(remote?.localPermission !== false && requiresPermissionConfirmation(task, sessionDefault ?? DEFAULT_SESSION_PERMISSION)
      ? { permissionPending: true }
      : {}),
    ...(remote === undefined ? {} : { remote: remote.view }),
    executionCount: task.executions.length,
    ...(latest === undefined ? {} : { latestExecution: executionView(latest) }),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  }
}

/** One task's full detail: content, lineage, schedule, and recent runs. */
function taskDetail(
  task: TaskRecord,
  tasks: readonly TaskRecord[],
  sessionDefault: TaskPermission | undefined,
  host?: TasksFlowToolHost,
): Record<string, unknown> {
  const parent = task.parentId === undefined ? undefined : tasks.find(item => item.id === task.parentId)
  // The run prompt belongs to the kinds that are run on their own. A feature
  // is a container: it is not run on its own, it only runs the tasks inside
  // it, so its detail carries no run prompt at all.
  const hasRunPrompt = carriesRunPrompt(taskTypeOf(task))
  return {
    ...taskSummary(task, tasks, sessionDefault, host),
    ...(hasRunPrompt ? { prompt: task.prompt } : {}),
    // What a correct outcome of this card looks like. The run reads it as its
    // own yardstick, so an agent that works the card reads it here too.
    ...(task.expectedResult === undefined ? {} : { expectedResult: task.expectedResult }),
    // Whether the run of this card is asked to write down what it produced.
    ...(task.reportResults === undefined ? {} : { reportResults: task.reportResults }),
    depth: taskDepth(tasks, task.id),
    ...(parent === undefined ? {} : { parent: { id: parent.id, title: parent.title, status: parent.status } }),
    ...(task.freeze === undefined
      ? {}
      : {
        freeze: {
          goal: task.freeze.goal,
          progress: task.freeze.progress,
          next: task.freeze.next,
          frozenAt: task.freeze.frozenAt,
          ...(task.freeze.frozenBy === undefined ? {} : { frozenBy: task.freeze.frozenBy }),
          ...(task.freeze.redacted === true ? { redacted: true } : {}),
        },
      }),
    ...(task.handover === undefined
      ? {}
      : {
        handover: {
          ...(task.handover.workspaceId === undefined ? {} : { workspaceId: task.handover.workspaceId }),
          ...(task.handover.mode === undefined ? {} : { mode: task.handover.mode }),
          ...(task.handover.permission === undefined ? {} : { permission: task.handover.permission }),
          references: task.handover.references,
          bundledAt: task.handover.bundledAt,
        },
      }),
    subtasks: directSubtasks(tasks, task.id).map(child => taskSummary(child, tasks, sessionDefault, host)),
    executions: task.executions.slice(-10).map(executionView),
    // What the card's runs produced: the history the report tool writes.
    ...(task.runResults === undefined ? {} : { runResults: task.runResults.map(runResultView) }),
    // The questions the card's runs left for a human: the model closes them by
    // their id, so it has to see them.
    ...(task.openQuestions === undefined ? {} : { openQuestions: task.openQuestions.map(openQuestionView) }),
  }
}

/** The executions a run opened: everything that was not in the ledger before. */
function openedExecutions(before: readonly ExecutionRecord[], after: readonly ExecutionRecord[]): ExecutionRecord[] {
  const known = new Set(before.map(execution => execution.id))
  return after.filter(execution => !known.has(execution.id))
}

/** The identifiers of a run handle, lifted to the top level of the run output. */
function liftHandle(handle: Record<string, unknown>): Record<string, unknown> {
  const lifted: Record<string, unknown> = {}
  for (const key of ['executionId', 'runId', 'logPath', 'target', 'estimatedDurationMs']) {
    if (handle[key] !== undefined) lifted[key] = handle[key]
  }
  return lifted
}

/** Board summary attached to tasks_flow_list. */
function boardView(snapshot: TasksFlowSnapshot, maxSubtaskDepth: number): Record<string, unknown> {
  const counts = { backlog: 0, todo: 0, running: 0, test: 0, review: 0, done: 0, archived: 0 }
  for (const task of snapshot.tasks) {
    if (task.archivedAt !== undefined) counts.archived += 1
    else counts[task.status] += 1
  }
  return {
    // The board names itself in its own result, so a model that only reads
 // the answer (not the description) still learns which board answered.
    ...boardIdentityView(),
    revision: snapshot.revision,
    timeZone: snapshot.scheduler.timeZone,
    ...(snapshot.scheduler.error === undefined ? {} : { schedulerError: snapshot.scheduler.error }),
    maxSubtaskDepth,
    sessionDefaultPermission: snapshot.sessionDefaultPermission ?? DEFAULT_SESSION_PERMISSION,
    runningTasks: snapshot.power.runningTasks,
    pendingLaunches: snapshot.power.pendingLaunches,
    armedSchedules: snapshot.power.armedSchedules,
    counts,
  }
}

/**
 * Build every tasks-flow tool bound to one Host service.
 * @param host - the Host ledger/service face (TasksFlowHostService).
 * @returns the tool definitions, in TASKS_FLOW_TOOL_NAMES order.
 */
export function buildTasksFlowTools(host: TasksFlowToolHost): ToolDefinition[] {
  return [
    buildListTool(host),
    buildGetTool(host),
    buildCreateTool(host),
    buildUpdateTool(host),
    buildSetParentTool(host),
    buildRunTool(host),
    buildManageTool(host),
    buildScheduleTool(host),
    buildReportTool(host),
    buildReviewTool(host),
  ]
}

/**
 * The tool that carries the verdict of an automatic review.
 *
 * The verdict is STRUCTURAL: it is this call and nothing else. A reviewer
 * that only writes what it thinks in the conversation has not delivered a
 * verdict, and the board reads such a review as a rejection — silence is never
 * an approval.
 *
 * The tool itself decides nothing: the Host owns the review, so it records the
 * verdict here and applies it — merging the work, sending it back once, or
 * parking the card for a human — when the reviewer session ENDS. Applying it at
 * the call would take the card's checkout away from a session still reading it
 * and let the card claim a review that is still running.
 */
function buildReviewTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_review',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Deliver the verdict of an automatic review of a card\'s work: outcome (approved — the work may be merged into the base branch; rejected — it must not be merged as it is, a blocking defect or the work does not do what the card asked; reformat — the report is not fit to read; evidence — the report claims what the facts do not show), reason (what you found, in one or two sentences), and findings (optional non-critical remarks, one sentence each; the board keeps them as open questions of the card).',
      'The older form still works: approved (true when the work may be merged, false when it must not) and reason, without an outcome, means approved or rejected.',
      'Call this tool ONCE, when your review is done. The tool call IS the verdict: a review that ends without it is not an approval, and the card is sent back for rework instead.',
      'The board applies your verdict when YOUR SESSION ENDS, not when you call: until the session is over the card keeps waiting in the review phase and its checkout stays yours. Call the tool, say what you found, and finish.',
      'Only the session the board opened as the reviewer can deliver a verdict: a card that is not under review, and a review that already spoke, are both refused.',
      'The card\'s branch is NOT merged before you approve it, and your review does not change any file: you are reading the work, not writing it.',
      'A rejected card is sent back for rework exactly once and is reviewed again; a second rejection parks the card in the review column for a human to decide.',
      'A reformat or an evidence return sends the work back to the work session without spending a review round; three of them park the card for a human.',
      'A card id this board does not know is refused by name. Review a foreign card through the board that owns it.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The card under review.' },
      outcome: { type: 'string', description: 'What you decided: approved, rejected, reformat or evidence.' },
      approved: { type: 'boolean', description: 'The older form: true when the work may be merged into the base branch, false when it must not.' },
      reason: { type: 'string', required: true, description: 'What the review found (one or two sentences).' },
      findings: { type: 'array', items: { type: 'string' }, description: 'Non-critical remarks about the work, one sentence each; the board keeps them as open questions of the card.' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args) {
      if (!host.snapshot().tasks.some(task => task.id === args.taskId)) return unknownCard(args.taskId)
      if (host.recordReviewVerdict === undefined) {
        return refused('review-unavailable', 'this board does not run automatic reviews')
      }
      const verdict = normalizeVerdictInput({
        ...(typeof args.approved === 'boolean' ? { approved: args.approved } : {}),
        ...(typeof args.outcome === 'string' ? { outcome: args.outcome as ReviewVerdictKind } : {}),
        reason: typeof args.reason === 'string' ? args.reason : '',
        ...(Array.isArray(args.findings) ? { findings: args.findings as string[] } : {}),
      })
      if ('error' in verdict) return refused(verdict.code, verdict.error)
      const answer = await host.recordReviewVerdict(args.taskId, verdict)
      if (!answer.ok) return refused('review-refused', answer.message ?? 'the verdict was refused')
      return json({
        ok: true,
        verdict: answer.verdict,
        outcome: answer.outcome,
        ...(answer.message === undefined ? {} : { message: answer.message }),
      })
    },
  })
}

function buildSetParentTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_set_parent',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Attach an existing task under a parent (making it a subtask) or detach it back to the root board by setting its parentId.',
      'Pass an empty parentId to detach.',
      'A parent id this board does not know is refused by name: the card may live on another board, and a card there is not attached here.',
      'The Host refuses the link when the parent is unknown or archived, when the moved task is one of its own descendants, when the resulting depth exceeds the deployment subtask limit (default one level, maximum three), or while the task has an unsettled execution (its link may still be a stored run group parent pointer).',
      'Running a task opens one run group over its subtree concurrently and leaves a subtask that already sits in the done column alone; a parent card settles only after its own turn and every direct subtask it opened have settled.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The task whose parent link changes.' },
      parentId: { type: 'string', required: true, description: 'Parent task id, or an empty string to detach the task back to the root board.' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      try {
        // A card id this board does not own is named before the link is
        // attempted, so the caller learns which board answered instead of
        // guessing from a generic "task not found".
        const known = host.snapshot().tasks
        if (!known.some(task => task.id === args.taskId)) return unknownCard(args.taskId)
        if (typeof args.parentId === 'string' && args.parentId !== ''
          && !known.some(task => task.id === args.parentId)) {
          return unknownParent(args.parentId)
        }
        const snapshot = await host.apply(
          crypto.randomUUID(),
          { kind: 'set-parent', taskId: args.taskId, parentId: args.parentId === '' ? null : args.parentId },
          callingSessionId(exec),
        )
        const task = snapshot.tasks.find(item => item.id === args.taskId)
        if (task === undefined) return unknownCard(args.taskId)
        return json({ ok: true, task: taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) })
      } catch (error) {
        return refused('refused', messageOf(error))
      }
    },
  })
}

function buildRunTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_run',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Run a task on the board now, or re-run a settled one.',
      'Running a card opens ONE session for that card: no session is opened for its subtasks, and the card agent dispatches them itself with subagent. A card whose subtasks are still unfinished runs under this board\'s own tasks-flow-dispatcher agent preset and is told which cards to pick up.',
      'Clicking a subtask runs that subtask as its own root, again without opening anything for its descendants.',
      'A card whose effective permission is above the deployment session default is refused with confirmation-required until a HUMAN confirms the binding in the board UI; this tool cannot confirm it.',
      'A card whose run a provider takes over (for example a card pinned to a remote host) answers with that run handle at the top level - executionId, runId, logPath, target, estimatedDurationMs - and a note naming the call that blocks until it settles; a second run request against a card that already has a run in flight is refused with a stable code instead of overwriting it.',
      'Executions consume real API quota. Sessions are created asynchronously, so read their ids and outcomes back with tasks_flow_get.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The task to run; only this card gets a session, its unfinished subtasks are dispatched by that session own agent.' },
      rerun: { type: 'boolean', description: 'Re-run a settled task: reset its column to todo before starting (default false).' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      const before = host.snapshot()
      // The card must exist on THIS board. The refusal names the board, so a
      // card that lives on the other board of the same profile is answered as
      // foreign instead of as missing.
      if (!before.tasks.some(task => task.id === args.taskId)) return unknownCard(args.taskId)
      try {
        const snapshot = await host.apply(
          crypto.randomUUID(),
          { kind: args.rerun === true ? 'rerun' : 'run', taskId: args.taskId },
          callingSessionId(exec),
          'tool',
        )
        const beforeById = new Map(before.tasks.map(task => [task.id, task]))
        const started = snapshot.tasks.flatMap(task => {
          const previous = beforeById.get(task.id)?.executions ?? []
          return openedExecutions(previous, task.executions).map(execution => ({
            taskId: task.id,
            title: task.title,
            executionId: execution.id,
            ...(execution.sessionId === undefined ? {} : { sessionId: execution.sessionId }),
          }))
        })
        const root = snapshot.tasks.find(task => task.id === args.taskId)
        // A provider that took the run over opens no board execution, so its
        // own handle (run id, log location, target, estimate) is what the
        // caller needs to follow it.
        const handle = remoteView(host.describeRun?.(String(args.taskId)))?.view
        const waitHint = typeof handle?.next === 'string' ? handle.next : undefined
        return json({
          ok: true,
          started,
          ...(handle === undefined ? {} : { run: handle, ...liftHandle(handle) }),
          ...(root === undefined ? {} : { task: taskSummary(root, snapshot.tasks, snapshot.sessionDefaultPermission, host) }),
          note: waitHint ?? 'Executions run asynchronously; call tasks_flow_get to read session ids and the settled outcome.',
        })
      } catch (error) {
        const message = messageOf(error)
        if (message.startsWith('confirmation-required')) return refused('confirmation-required', message)
        // A provider refusal reads `code: reason`; the code is the stable part.
        const coded = /^([a-z][a-z0-9-]*): ([\s\S]+)$/.exec(message)
        return coded === null ? refused('refused', message) : refused(coded[1] as string, coded[2] as string)
      }
    },
  })
}

function buildManageTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_manage',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Move, archive, restore, delete, or settle one task board card.',
      'move-backlog, move-todo, move-running, move-test, move-review and move-done are the manual column moves and cover every column; a card the runner is executing (one with an open execution) cannot be moved.',
      'A manual move writes the card column only and never fabricates an execution record, so the card reports a declaration rather than evidence of a run: done declares work finished outside a Host-run execution — human work, an external system, a decision made elsewhere — and running says the work is under way without a tracked session. Use tasks_flow_run when the work should actually run in a session here.',
      'A failed run never moves the card: there is no failed column. A card whose run failed stays in the running column, because the work is not finished — it is being fixed — and only a human decides what happens next.',
      'The column of a card that just ran successfully is derived from its phase, in this order: review, then the test of the branch, then the merge. A card whose review is required waits in the review column; a card past its review whose work is not yet in the base branch waits in the test column, where the board synchronizes the branch with the base, runs the project test on it, and merges only a branch the test found green; a card whose merge is through lands in the done column. A stage a human owns is not skipped: the card waits in the column of that stage until the human confirms it.',
      'record-external-outcome is the record-backed version of move-done: use it when YOU, or another agent outside this Host, actually finished the card with your own model, so the terminal column and the run history both derive from one execution record. It takes result (succeeded or failed) and initiatedBy (who completed it, for example your own agent name) plus an optional summary, and it is refused while the card still has an open execution: the Host stays the only authority over a run it is executing. It cannot record running or cancelled — those remain Host-only. A failed verdict leaves the card where it is, exactly like a failed run does. A parent card that dispatched its subtasks uses it once, at the end, to backfill every subtask card with the conclusion it reached; the Host records an inherited verdict on a subtask the parent never wrote back, so the write-back is what keeps each subtask conclusion its own.',
      'settle force-closes the open execution of a card the board can no longer observe (a stuck running card) and records it cancelled with the caller as the reason, so the card returns to the todo column and can be run again.',
      'archive takes the whole subtask tree off the board and is refused while any member has an unsettled execution; restore brings the task, its ancestors and its subtree back; delete removes one card and is refused while it still has subtasks (detach or delete them first) or while it runs.',
      'It cannot confirm a permission binding: the confirmation gate is a human act performed in the board UI.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The task to act on.' },
      action: {
        type: 'string',
        required: true,
        enum: ['move-todo', 'move-backlog', 'move-running', 'move-test', 'move-review', 'move-done', 'archive', 'restore', 'delete', 'settle', 'record-external-outcome'],
        description: 'The lifecycle operation to perform.',
      },
      // Only record-external-outcome reads these two; every other action
      // ignores them, so the model can pass them without a second tool call.
      result: {
        type: 'string',
        enum: ['succeeded', 'failed'],
        description: 'record-external-outcome only: the verdict the outside agent actually reached.',
      },
      initiatedBy: {
        type: 'string',
        description: 'record-external-outcome only: who finished the work outside this Host (for example your own agent name).',
      },
      summary: {
        type: 'string',
        description: 'record-external-outcome only: optional free-text note stored with the recorded outcome.',
      },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      const initiator = callingSessionId(exec)
      if (args.action === 'record-external-outcome') {
        const result = args.result
        const by = typeof args.initiatedBy === 'string' ? args.initiatedBy.trim() : ''
        if (result !== 'succeeded' && result !== 'failed') {
          return refused('missing-result', 'record-external-outcome needs result=succeeded or result=failed')
        }
        if (by === '') {
          return refused('missing-initiator', 'record-external-outcome needs initiatedBy naming who completed the work outside this Host')
        }
        if (!host.snapshot().tasks.some(task => task.id === args.taskId)) {
          return unknownCard(args.taskId)
        }
        try {
          const snapshot = await host.apply(crypto.randomUUID(), {
            kind: 'record-external-outcome',
            taskId: args.taskId,
            result,
            initiatedBy: by,
            ...(typeof args.summary === 'string' && args.summary.trim() !== '' ? { summary: args.summary } : {}),
          }, initiator)
          const task = snapshot.tasks.find(item => item.id === args.taskId)
          return json({
            ok: true,
            action: args.action,
            ...(task === undefined ? {} : { task: taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) }),
            note: 'The outcome is recorded as its own execution, so the terminal column and the run history agree. Read it back with tasks_flow_get.',
          })
        } catch (error) {
          return refused('refused', messageOf(error))
        }
      }
      const actions: Record<string, TasksFlowAction> = {
        'move-todo': { kind: 'move', taskId: args.taskId, status: 'todo' },
        'move-backlog': { kind: 'move', taskId: args.taskId, status: 'backlog' },
        'move-running': { kind: 'move', taskId: args.taskId, status: 'running' },
        'move-test': { kind: 'move', taskId: args.taskId, status: 'test' },
        'move-review': { kind: 'move', taskId: args.taskId, status: 'review' },
        'move-done': { kind: 'move', taskId: args.taskId, status: 'done' },
        archive: { kind: 'archive', taskId: args.taskId },
        settle: { kind: 'settle', taskId: args.taskId },
        restore: { kind: 'restore', taskId: args.taskId },
        delete: { kind: 'delete', taskId: args.taskId },
      }
      const action = actions[args.action]
      if (action === undefined) return refused('unknown-action', 'unsupported action ' + args.action)
      if (!host.snapshot().tasks.some(task => task.id === args.taskId)) {
        return unknownCard(args.taskId)
      }
      try {
        const snapshot = await host.apply(crypto.randomUUID(), action, initiator)
        if (args.action === 'delete') return json({ ok: true, action: args.action, taskId: args.taskId })
        const task = snapshot.tasks.find(item => item.id === args.taskId)
        if (task === undefined) return unknownCard(args.taskId)
        return json({ ok: true, action: args.action, task: taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) })
      } catch (error) {
        return refused('refused', messageOf(error))
      }
    },
  })
}

function buildScheduleTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_schedule',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Arm, change, or disarm a task scheduled runs. Two kinds of plan exist: a recurring 5-field cron rule (day-of-month and day-of-week follow Vixie semantics: both restricted means OR, otherwise AND), and a one-shot that runs once at a future instant.',
      'For a one-shot pass mode "once" with at (the planned instant, ms since epoch UTC). For a recurring rule pass mode "cron" (or omit mode) with a cron expression, optionally capped by maxRuns (a positive whole number of scheduled executions; omit for unlimited, pass 0 to clear a cap).',
      'The wall clock is read in the rule stored IANA time zone; omit timeZone to use the Host zone reported by tasks_flow_list/tasks_flow_get. DST gaps are skipped and an ambiguous fall-back time fires once, at the earlier instant.',
      'A due scheduled task runs exactly what a manual run of that card does: one session for the card, never one per subtask.',
      'The scheduler counts executions it actually starts; once a rule reaches its run budget it stops itself in the ledger, and a manual run never consumes the budget. A schedule whose tree contains an unconfirmed above-default permission is refused and does not consume the budget; the reason is reported in the list board summary as schedulerError.',
      'Missed occurrences during Host downtime are skipped, never queued (a one-shot whose instant passed while the Host was down is stopped as missed); a task that is already running skips its occurrence without consuming the budget.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The task whose schedule changes.' },
      enabled: { type: 'boolean', description: 'Arm (true) or disarm (false) the schedule.' },
      mode: { type: 'string', enum: ['cron', 'once'], description: 'The kind of plan: "cron" for a recurring rule, "once" for a single future instant. Omit to keep the stored kind.' },
      cron: { type: 'string', description: '5-field cron expression of a recurring rule: minute hour day-of-month month day-of-week.' },
      at: { type: 'integer', description: 'Planned instant of a one-shot, in milliseconds since the Unix epoch (UTC). Must be in the future.' },
      timeZone: {
        type: 'string',
        description: 'IANA zone the wall clock is read in (for example Asia/Shanghai). Omit to keep the stored zone, or pass an empty string to clear it back to the Host zone.',
      },
      maxRuns: { type: 'integer', description: 'Maximum scheduled executions of a recurring rule (positive whole number). Omit to keep the stored cap; pass 0 to clear it back to unlimited.' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      if (args.enabled === undefined && args.mode === undefined && args.cron === undefined && args.at === undefined
        && args.timeZone === undefined && args.maxRuns === undefined) {
        return refused('nothing-to-change', 'pass enabled, mode, cron, at, timeZone and/or maxRuns')
      }
      // A missing card must read as a missing card: the ledger reports an
      // unknown id through the same refusal as a malformed cron.
      if (!host.snapshot().tasks.some(task => task.id === args.taskId)) {
        return unknownCard(args.taskId)
      }
      const patch: SetSchedulePatch = {
        ...(args.enabled === undefined ? {} : { enabled: args.enabled }),
        ...(args.mode === undefined ? {} : { mode: args.mode as ScheduleMode }),
        ...(args.cron === undefined ? {} : { cron: args.cron }),
        ...(args.at === undefined ? {} : { at: args.at }),
        // An empty string is the documented way to clear the stored zone, so
        // the model never has to emit an explicit null through JSON args.
        ...(args.timeZone === undefined ? {} : { timeZone: args.timeZone === '' ? null : args.timeZone }),
        // 0 is the documented way to clear a run cap back to unlimited.
        ...(args.maxRuns === undefined ? {} : { maxRuns: args.maxRuns <= 0 ? null : args.maxRuns }),
      }
      try {
        const snapshot = await host.apply(crypto.randomUUID(), { kind: 'set-schedule', taskId: args.taskId, patch }, callingSessionId(exec))
        const task = snapshot.tasks.find(item => item.id === args.taskId)
        if (task === undefined) return unknownCard(args.taskId)
        return json({
          ok: true,
          schedule: task.schedule === undefined ? null : scheduleView(task.schedule),
          task: taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host),
        })
      } catch (error) {
        return refused('refused', messageOf(error))
      }
    },
  })
}


/**
 * One recorded run result, as the model reads it back: what the run produced
 * and the facts of the run it belongs to.
 */
function runResultView(result: RunResultRecord): Record<string, unknown> {
  return {
    id: result.id,
    createdAt: result.createdAt,
    ...(result.result === undefined ? {} : { result: result.result }),
    ...(result.raisedQuestions === undefined ? {} : { raisedQuestions: result.raisedQuestions }),
    ...(result.summary === undefined ? {} : { summary: result.summary }),
    steps: result.steps,
    files: result.files,
    // The enriched view of the same files: what the run did to each of them
    // and what the Host knows about the file itself.
    ...(result.resultFiles === undefined ? {} : { resultFiles: result.resultFiles }),
    commits: result.commits,
    ...(result.prompt === undefined ? {} : { prompt: result.prompt }),
    ...(result.executionId === undefined ? {} : { executionId: result.executionId }),
    ...(result.sessionId === undefined ? {} : { sessionId: result.sessionId }),
    ...(result.editedAt === undefined ? {} : { editedAt: result.editedAt }),
  }
}

/**
 * One entry of a question's history, as the model reads it back.
 *
 * The history is what people and runs said about the question, oldest first.
 * A model's own words are marked as the model's (`author: 'model'`), so a
 * reader never takes them for a decision of the person at the board.
 */
function questionEntryView(entry: QuestionEntry): Record<string, unknown> {
  return {
    id: entry.id,
    at: entry.at,
    kind: entry.kind,
    author: entry.author,
    text: entry.text,
    ...(entry.cardId === undefined ? {} : { cardId: entry.cardId }),
    ...(entry.executionId === undefined ? {} : { executionId: entry.executionId }),
  }
}

/**
 * One open question of a card, as the model reads it back: the number a reader
 * links at, the text, the kind the run asked for, the history of the question,
 * the state it is in and the record that raised it.
 */
function openQuestionView(question: CardOpenQuestion): Record<string, unknown> {
  return {
    id: question.id,
    number: question.number,
    text: question.text,
    kind: question.kind,
    raisedAt: question.raisedAt,
    status: question.status,
    entries: question.entries.map(questionEntryView),
    ...(question.source === undefined ? {} : { source: question.source }),
    ...(question.raisedByResultId === undefined ? {} : { raisedByResultId: question.raisedByResultId }),
    ...(question.escalatedCardId === undefined ? {} : { escalatedCardId: question.escalatedCardId }),
    ...(question.resolvedAt === undefined ? {} : { resolvedAt: question.resolvedAt }),
  }
}

/**
 * The keys of a result that record the facts of a run rather than its text.
 *
 * The tool declares them for `record`, because a run may report which prompt
 * and which execution produced it. Only `record` may write them: an `update`
 * that names one is refused, so the facts of a run are never rewritten by
 * hand.
 */
const RUN_FACT_KEYS = ['prompt', 'executionId', 'sessionId'] as const

/**
 * The causes the board refuses a report for, each named by its own code.
 *
 * The prefix is how the refusal of the use case is recognised: the message is
 * the one the rule raised, so a refusal can never be reworded here without the
 * code following it.
 */
const REPORT_REFUSALS: readonly { prefix: string; code: string }[] = [
  { prefix: 'archived task', code: 'archived' },
  { prefix: 'task not found', code: 'task-not-found' },
  { prefix: 'this card holds no run result', code: 'result-not-found' },
  { prefix: 'this card holds no open question', code: 'question-not-found' },
  // A decision is the person's own mark: a run explains, the operator decides,
  // so the board refuses the flag from this tool by name.
  { prefix: 'only the operator marks', code: 'decision-is-the-operators' },
  { prefix: 'the author of a question entry', code: 'not-your-voice' },
  { prefix: 'a question entry needs', code: 'text-required' },
  { prefix: 'this card already holds', code: 'duplicate-result' },
  { prefix: 'the facts of a run', code: 'fact-not-editable' },
  { prefix: 'a run result needs', code: 'summary-required' },
]

/**
 * The refusal a report action answers with, named by its cause.
 *
 * The board refuses a report for a handful of reasons, and a model that only
 * sees "refused" cannot correct itself: the code says whether the card is
 * gone, archived, or whether the record it named does not exist.
 * @param message - the refusal the board raised.
 * @returns the refusal value.
 */
function reportRefusal(message: string): Json {
  const cause = REPORT_REFUSALS.find(entry => message.startsWith(entry.prefix))
  return refused(cause?.code ?? 'refused', message)
}

/**
 * The tool that writes what a run produced into the card's own history.
 *
 * It is the only way a result reaches a card: the tool never writes a field
 * of its own, it submits one report action to the same Host service every
 * other tool talks to, so the board's rules (the bounds of a record, the
 * facts of a run, the archived card) are decided once, in one place.
 */
/**
 * One file as a model names it in the `files` list of a report: the plain path
 * it always was, or an object that also says what the run did to the file and
 * what the model had to say about it.
 */
type ReportedFile = string | {
  path?: string
  comment?: string
  action?: string
}

/**
 * The files a run reported, in the two shapes the record keeps.
 *
 * The plain list of paths is the one the board has always checked against the
 * change, and it stays exactly that: the paths as the run named them. The
 * enriched list is what the board reads about those files, and it carries what
 * the model said about them; the Host adds the facts of the files themselves
 * (their size, their format, whether they are still there) when it stores the
 * record.
 *
 * A path the model named but said nothing about is still a file of the run: it
 * joins the enriched list as a modified file, because a file the run touched
 * and did not create is the ordinary case.
 *
 * @param value - the files the model reported.
 * @returns the paths and the enriched entries.
 */
function reportedFiles(value: readonly ReportedFile[] | undefined): { files: string[]; resultFiles: RunResultFileInput[] } {
  const files: string[] = []
  const resultFiles: RunResultFileInput[] = []
  for (const entry of value ?? []) {
    if (typeof entry === 'string') {
      const path = entry.trim()
      if (path === '') continue
      files.push(path)
      resultFiles.push({ path })
      continue
    }
    const path = typeof entry?.path === 'string' ? entry.path.trim() : ''
    if (path === '') continue
    files.push(path)
    resultFiles.push({
      path,
      ...(typeof entry.comment === 'string' && entry.comment.trim() !== '' ? { comment: entry.comment.trim() } : {}),
      ...(entry.action === 'created' || entry.action === 'modified' ? { action: entry.action } : {}),
    })
  }
  return { files, resultFiles }
}

function buildReportTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_report',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Record what your run on a board card produced: what is now true (result), the steps, files and commits of the work, and the questions a human still has to decide (openQuestions). The result is stored on the card itself, so the next reader of that card sees what came out of the run.',
      'Write what happened, not what was planned: result is read by a person who did not see the work.',
      'Carry the PROOF, not only the claim: for every statement in result name its support - the output of the command or test that shows it, the path of the file it is about, the hash of the commit that made it.',
      'Name plainly what was NOT done and what was NOT checked, so a reader knows what the report does not cover. A report that hides a gap is worse than one that names it.',
      'Fill steps, files and commits with the real values of the work, never with empty lists: the board checks them against the change itself and sends the report back, without opening a reviewer, when they disagree.',
      'A file of the report is its path, or an object that names the path, what the run did to it (created or modified) and a short comment about it. The board then shows that file with your note and with the facts of the file itself (its size, its format, whether it is still there), so a short comment is worth more than a long one.',
      'Actions: record appends one result to the card history; update rewrites the TEXT of one result (result, summary, steps, files and commits only - the prompt snapshot, the writing time and the execution binding are facts of the run and never change); delete removes one result; clear empties the whole history; resolve-question closes one open question of the card by its id; answer-question adds what the run already knows to the history of one open question.',
      'An answer (answer-question) is an explanation, not a decision: it lands in the history of the question, the question stays exactly as open or as closed as it was, and only the person at the board closes a question or marks a decision. The board refuses a decision flag from this tool by name, and the comment and reopen actions of a question are not part of this surface at all.',
      'A raised question (openQuestions) is either its own text or an object with text and kind: kind "decision" says a person has to choose, kind "info" says the run only had to tell the reader something. A question without a kind waits for a decision.',
      'A question the card already carries is never asked a second time: the board matches the words of a raised question with the questions of the card, so a repeat - however it is reworded - adds nothing and spends no number. When a card runs again, read its questions first and raise only what is genuinely new; to settle one the run already asked, name its id in resolvedQuestions instead.',
      'A record needs a result or a summary; the other fields are optional. The tool reports the id of every result it records, and that id is what update and delete address.',
      'A card id this board does not know is refused by name. Report a foreign card through the board that owns it, never as a copy here.',
      'The result field is NOT frozen: a result may be written while the run is still open, which is exactly when you should write it. An archived card refuses every report action, because a card is immutable once it is archived.',
      'The open questions of a card live on the card, not inside a result: deleting or clearing results never touches them.',
      'When you compress several results into one summary, the summary must keep the execution binding of one of the results it replaces (executionId), or carry no binding at all and be written now. A summary bound to another run leaves that run without its report, and the run then fails with the code report-missing.',
      'Nothing is recorded automatically: a run that never calls this tool leaves no result on the card.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'The card the result belongs to.' },
      action: {
        type: 'string',
        required: true,
        enum: ['record', 'update', 'delete', 'clear', 'resolve-question', 'answer-question'],
        description: 'What to do with the run results of the card.',
      },
      resultId: {
        type: 'string',
        description: 'Which recorded result to rewrite or remove (required for update and delete; the tool reports the id of every result it records).',
      },
      summary: {
        type: 'string',
        description: 'The full report text of the run (record; the rewritten text for update).',
      },
      result: {
        type: 'string',
        description: 'What is now true after the run, in one or two sentences, with the support of every claim it makes (record; the rewritten text for update).',
      },
      steps: { type: 'array', items: { type: 'string' }, description: 'The main steps of the work, one line each; an empty list is sent back by the board.' },
      files: {
        type: 'array',
        items: {
          oneOf: [
            { type: 'string' },
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                comment: { type: 'string' },
                action: { type: 'string', enum: ['created', 'modified'] },
              },
            },
          ],
        },
        description: 'The files the work changed, as paths; the board checks them against the change. A file may also be an object that names the path, what the run did to it (created or modified) and a short comment about it: the board then shows that file with your note and the facts of the file itself (its size, its format, whether it is still there).',
      },
      commits: { type: 'array', items: { type: 'string' }, description: 'The commits the work produced, as hashes or subjects; the board checks them against the branch of the card.' },
      openQuestions: {
        type: 'array',
        items: {
          oneOf: [
            { type: 'string' },
            {
              type: 'object',
              additionalProperties: false,
              properties: {
                text: { type: 'string', required: true },
                kind: { type: 'string', enum: ['decision', 'info'] },
              },
            },
          ],
        },
        description: 'The questions this run leaves for a human (record): the text, or an object that names the text and its kind - decision when a person has to choose, info when the run only had to tell the reader something. They stay on the card until somebody closes them.',
      },
      resolvedQuestions: {
        type: 'array',
        items: { type: 'string' },
        description: 'The ids of the card open questions this run closes (record).',
      },
      questionId: {
        type: 'string',
        description: 'Which open question of the card the action addresses (required for resolve-question and answer-question).',
      },
      text: { type: 'string', description: 'The explanation this run gives to one open question (answer-question).' },
      prompt: { type: 'string', description: 'A snapshot of the prompt the run was given (record only).' },
      executionId: { type: 'string', description: 'The execution this result belongs to (record only).' },
      sessionId: { type: 'string', description: 'The session this result belongs to (record only).' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      // The card must live on THIS board: a foreign id is refused by name, so
      // the model learns which board answered instead of copying the card.
      if (!host.snapshot().tasks.some(task => task.id === args.taskId)) return unknownCard(args.taskId)
      const operation = args.action
      let action: TasksFlowAction
      let resultId: string | undefined
      if (operation === 'record') {
        const result = typeof args.result === 'string' ? args.result.trim() : ''
        const summary = typeof args.summary === 'string' ? args.summary.trim() : ''
        if (result === '' && summary === '') {
          return refused('summary-required', 'record needs a result saying what is now true after the run')
        }
        // The id is minted here, so the tool can hand it back to the model:
        // update and delete address a record by this id.
        resultId = crypto.randomUUID()
        // The files of the run are read once and kept in the two shapes the
        // record holds: the plain paths the board checks against the change,
        // and the entries the board reads about those files.
        const reported = reportedFiles(args.files)
        action = {
          kind: 'report-result',
          taskId: args.taskId,
          operation: 'record',
          record: {
            resultId,
            ...(result === '' ? {} : { result }),
            ...(summary === '' ? {} : { summary }),
            ...(args.steps === undefined ? {} : { steps: args.steps }),
            ...(args.files === undefined ? {} : { files: reported.files }),
            ...(args.files === undefined ? {} : { resultFiles: reported.resultFiles }),
            ...(args.commits === undefined ? {} : { commits: args.commits }),
            ...(args.openQuestions === undefined ? {} : { openQuestions: args.openQuestions }),
            ...(args.resolvedQuestions === undefined ? {} : { resolvedQuestions: args.resolvedQuestions }),
            ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
            ...(args.executionId === undefined ? {} : { executionId: args.executionId }),
            ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
          },
        }
      } else if (operation === 'update') {
        const id = typeof args.resultId === 'string' ? args.resultId.trim() : ''
        if (id === '') return refused('result-required', 'update needs the resultId of the result it rewrites')
        // Only the TEXT of a record is rewritten here: the prompt snapshot, the
        // writing time and the execution binding are facts of the run, and the
        // board refuses an edit that names them. The tool declares those keys
        // for `record`, so a model may well offer one here: the board refuses
        // such an edit, and the tool says so instead of dropping the request
        // silently and letting the model believe the fact was rewritten.
        const fact = RUN_FACT_KEYS.find(key => args[key] !== undefined)
        if (fact !== undefined) {
          return refused('fact-not-editable', 'the facts of a run are never rewritten by hand: '
            + fact + ' belongs to the run itself, and only record writes it')
        }
        const reported = reportedFiles(args.files)
        const patch = {
          ...(args.result === undefined ? {} : { result: args.result }),
          ...(args.summary === undefined ? {} : { summary: args.summary }),
          ...(args.steps === undefined ? {} : { steps: args.steps }),
          ...(args.files === undefined ? {} : { files: reported.files }),
          ...(args.files === undefined ? {} : { resultFiles: reported.resultFiles }),
          ...(args.commits === undefined ? {} : { commits: args.commits }),
        }
        if (Object.keys(patch).length === 0) {
          return refused('nothing-to-change', 'update needs a result, summary, steps, files or commits to rewrite')
        }
        resultId = id
        action = { kind: 'report-result', taskId: args.taskId, operation: 'update', resultId: id, patch }
      } else if (operation === 'delete') {
        const id = typeof args.resultId === 'string' ? args.resultId.trim() : ''
        if (id === '') return refused('result-required', 'delete needs the resultId of the result it removes')
        resultId = id
        action = { kind: 'report-result', taskId: args.taskId, operation: 'delete', resultId: id }
      } else if (operation === 'resolve-question') {
        const questionId = typeof args.questionId === 'string' ? args.questionId.trim() : ''
        if (questionId === '') return refused('question-required', 'resolve-question needs the questionId of the question it closes')
        action = { kind: 'report-result', taskId: args.taskId, operation: 'resolve-question', questionId }
      } else if (operation === 'answer-question') {
        const questionId = typeof args.questionId === 'string' ? args.questionId.trim() : ''
        if (questionId === '') return refused('question-required', 'answer-question needs the questionId of the question it answers')
        const answer = typeof args.text === 'string' ? args.text.trim() : ''
        if (answer === '') return refused('text-required', 'answer-question needs the text of the explanation')
        // The decision flag is the person's: the board refuses it from this
        // tool by name rather than dropping it silently, so a run cannot
        // believe it marked a question as decided by a human.
        if ((args as unknown as Record<string, unknown>).decision !== undefined) {
          return refused('decision-is-the-operators', 'a decision belongs to the person at the board: answer the question with what the run knows, '
            + 'and let the operator close it or mark it as decided')
        }
        action = { kind: 'report-result', taskId: args.taskId, operation: 'answer-question', questionId, text: answer }
      } else {
        action = { kind: 'report-result', taskId: args.taskId, operation: 'clear' }
      }
      try {
        const snapshot = await host.apply(crypto.randomUUID(), action, callingSessionId(exec))
        const task = snapshot.tasks.find(item => item.id === args.taskId)
        if (task === undefined) return unknownCard(args.taskId)
        return json({
          ok: true,
          action: operation,
          ...(resultId === undefined ? {} : { resultId }),
          // The whole history, so the model reads back what the card holds.
          results: (task.runResults ?? []).map(runResultView),
          // The open questions of the card, so the model reads back what it
          // raised, what people said about it and what is still waiting for a
          // human.
          openQuestions: (task.openQuestions ?? []).map(openQuestionView),
          task: taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host),
        })
      } catch (error) {
        return reportRefusal(messageOf(error))
      }
    },
  })
}

function buildListTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_list',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'List tasks on the DSH task board (the Host-authoritative ledger behind the Web GUI task board).',
      'Filters: status column, parentId (direct subtasks), rootsOnly, tag, free-text query, and archived inclusion.',
      'Returns each task id, title, column, parent/subtask link, execution targets, schedule and latest run outcome (a card a provider runs remotely also carries a `remote` summary: host, agent, mode, whether a follow-up is possible), plus the board summary (revision, time zone, subtask depth limit, session-default permission).',
      'The board summary names this board and its ledger. An empty result means THIS board holds no such card - it says nothing about any other board.',
      'Use tasks_flow_get for one task in full, tasks_flow_create to add work, and tasks_flow_run to execute it.',
    ].join(' '),
    parameters: {
      status: { type: 'string', enum: ['backlog', 'todo', 'running', 'test', 'review', 'done'], description: 'Only cards in this column.' },
      parentId: { type: 'string', description: 'Only the direct subtasks of this task id.' },
      rootsOnly: { type: 'boolean', description: 'Only tasks that have no parent (default false).' },
      includeArchived: { type: 'boolean', description: 'Include archived tasks (default false).' },
      tag: { type: 'string', description: 'Only tasks carrying this label name.' },
      query: { type: 'string', description: 'Case-insensitive match against title, description, prompt, and label names.' },
      limit: { type: 'integer', description: 'Maximum rows to return (default 50, maximum 200).' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args) {
      const snapshot = host.snapshot()
      const needle = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
      const limit = Math.min(Math.max(typeof args.limit === 'number' ? Math.trunc(args.limit) : 50, 1), 200)
      const matched = snapshot.tasks.filter(task => {
        if (args.includeArchived !== true && task.archivedAt !== undefined) return false
        if (args.status !== undefined && task.status !== args.status) return false
        if (args.parentId !== undefined && task.parentId !== args.parentId) return false
        if (args.rootsOnly === true && task.parentId !== undefined) return false
        if (args.tag !== undefined && !(task.tags ?? []).some(tag => tag.name === args.tag)) return false
        if (needle !== '') {
          const haystack = [task.title, task.description, task.prompt, ...(task.tags ?? []).map(tag => tag.name)].join('\n').toLowerCase()
          if (!haystack.includes(needle)) return false
        }
        return true
      })
      return json({
        ok: true,
        board: boardView(snapshot, snapshot.maxSubtaskDepth ?? DEFAULT_SUBTASK_DEPTH),
        total: matched.length,
        count: Math.min(matched.length, limit),
        tasks: matched.slice(0, limit).map(task => taskSummary(task, snapshot.tasks, snapshot.sessionDefaultPermission, host)),
      })
    },
  })
}

function buildGetTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_get',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Read one task board card in full: prompt, description, labels, column, parent link, direct subtasks, execution targets, schedule, permission gate state, and the last ten execution attempts with their session ids and outcomes.',
      'Use it before running or editing a card, after a run to read the settled outcome, and to read each subtask card before dispatching it with subagent.',
      'A card id this board does not know is refused by name. If the card lives on another board, read it with that board\'s own tools instead of creating a copy of it here.',
      'A card written before team runs were retired may still report teamRun: true; the field is history and never changes how the Host runs the card.',
      'Every card reports the kind it really has in "type": feature, task, bug, research or experiment. A card of a kind this build does not know reports no type but names the kind it claims in "unknownType": such a card does not run and waits for a human, and it is never degraded into a kind this build knows.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'Task id, as reported by tasks_flow_list or tasks_flow_create.' },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    isConcurrencySafe: () => true,
    async execute(args) {
      const snapshot = host.snapshot()
      const task = snapshot.tasks.find(item => item.id === args.taskId)
      if (task === undefined) return unknownCard(args.taskId)
      return json({ ok: true, ...boardIdentityView(), task: taskDetail(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) })
    },
  })
}

function buildCreateTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_create',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Create a task on the DSH task board, or a subtask by passing parentId.',
      TASKS_FLOW_FOREIGN_CARD_RULE,
      'A subtask inherits every execution target it does not override (workspace, agent preset, permission, model, reasoning effort) from its parent, and inherits the parent human permission confirmation together with an inherited binding.',
      'A card always names the workspace it works in: a root card must state `workspaceId`, and a card under a feature takes the workspace of that feature. The board never substitutes the workspace of the calling session or the most recently used one, so a create that would leave a card without a workspace is refused.',
      'The workspace of a task is the workspace of its feature, always: a workspace named for a card created with a parentId is ignored, and the card works where its feature works.',
      'A subtask also inherits the labels its parent hands down: the parent tagInheritance mode decides whether all of them, only the ones carrying a promptPrefix, or none are copied onto the new card.',
      'A parentId this board does not know is refused by name: the parent card may live on another board, and a subtask is created on the board that owns that card.',
      'The deployment caps subtask depth (default one level, maximum three): a subtask of a subtask is refused unless the board is configured deeper.',
      'The kind of a card is chosen at creation: a root card is a feature (it owns a list of cards), a bug (a card that follows the same workflow and lives on the same board as every other card), a research card (a card whose result is an answer about the project, not a change to it) or an experiment card (a card that tries a change out in a checkout of its own and throws the change away, leaving the answer behind). A card created with a parentId is a card of that feature: a task by default, a research card or a bug card when the type says so, and it keeps that kind. A task never owns subtasks, and an experiment card never hangs under anything.',
      'Choose the kind by what the work leaves behind: a change that stays in the project is a feature or a bug, an answer about the project is a research card, and a try-out whose change is thrown away is an experiment card.',
      'A feature carries no run prompt: it is not run on its own, it only runs the tasks inside it, so a prompt sent for a feature is dropped and the card is created without one.',
      'The task lands in the todo column and does NOT run; call tasks_flow_run to execute it.',
      'A card that asks for a report says so with reportResults: the run of that card then writes the result onto the card with the board report tool.',
    ].join(' '),
    parameters: {
      title: { type: 'string', required: true, description: 'Short display title (one line).' },
      description: { type: 'string', description: 'Longer human description shown in the detail view.' },
      prompt: { type: 'string', description: 'The instruction sent to the execution agent; the title is used when blank. A feature carries no run prompt: it is not run on its own, it only runs the tasks inside it, so a prompt sent for a feature is dropped.' },
      expectedResult: { type: 'string', description: 'What a correct outcome of the card looks like. The run reads this text and checks its own work against it, so state it as a verifiable outcome, not as a restatement of the prompt. A research card and an experiment card must state one: without it the card has no question to answer and no claim to check, and the create is refused.' },
      reportResults: { type: 'boolean', description: 'Ask the run of this card to write down what it produced: the prompt then requires one report with the board report tool (summary, steps, changed files, commits). Omit it for a card that asks for no report.' },
      parentId: { type: 'string', description: 'Parent task id, making this a subtask. Omit for a root task.' },
      type: { type: 'string', enum: ['feature', 'task', 'bug', 'research', 'experiment'], description: 'The kind of the card, and the kind decides what the card is FOR. Pick it by the shape of the work, not by habit: "feature" for work whose result is a change that stays in the project ("build it", "add it", "make it"), "bug" for work that fixes what is broken, "research" for work whose result is an ANSWER about the project and no change to it ("figure out how it works", "find out why it fails") - it works read-only, its work is never merged into the project, and it must state an expectedResult, "experiment" for work that tries a change out to see what happens ("test the hypothesis", "try it this way and see") - it works in a checkout of its own, its work is never merged into the project, and it must state an expectedResult. Use "research" when the note asks a question and "experiment" when it asks to try something out; use "feature" when the project is to CHANGE. Omit for a feature. A card created with a parentId is a card of that feature: it is a task by default, and "task", "research" or "bug" name the kind it keeps there.' },
      workspaceId: { type: 'string', description: 'Workspace id the card works in. REQUIRED for a root card: a create that names no workspace is refused, because the board never substitutes the workspace of this session or the most recently used one. Omit it for a card created with a parentId: such a card always runs in the workspace of its feature, and a workspace named here for it is ignored.' },
      mode: { type: 'string', description: 'Agent preset id the execution session is composed from; omit to adopt the board new-card default, and the deployment default when none is configured.' },
      permission: { type: 'string', enum: [...TASK_PERMISSIONS], description: 'Permission preset for the execution session; omit to adopt the board new-card default. An omitted permission is never taken from a parent: the launch resolves the parent binding instead. A value above the session default needs a human confirmation in the board UI before the card can run.' },
      model: { type: 'string', description: 'Pinned model as provider/model (or a model id); omit to adopt the board new-card default, and the host default when none is configured.' },
      reasoningEffort: { type: 'string', description: 'Reasoning effort id for that model (an adapter-owned level such as "high"); omit to adopt the board new-card default for that model, and the model own default when none applies. Only an effort the target model declares is sent; an empty string clears it back to the default.' },
      reuseSession: { type: 'boolean', description: 'Continue later runs in the previous execution session instead of a fresh conversation.' },
      tags: {
        type: 'array',
        description: 'Labels: the name renders as a badge and drives the board filter; promptPrefix is injected as a `Tag hints` section of the task board instruction block in the execution prompt on every run.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Label name (unique within the task, at most 32 characters).' },
            promptPrefix: { type: 'string', description: 'Optional prompt line injected before the task prompt (at most 200 characters).' },
          },
        },
      },
      tagInheritance: {
        type: 'string',
        enum: [...TAG_INHERITANCE_MODES],
        description: 'Which of this card\'s labels its subtasks inherit: "all" copies every label, "prompt" copies only the labels that carry a promptPrefix, "none" copies nothing. Omit for a card that hands nothing down.',
      },
      schedule: {
        type: 'object',
        additionalProperties: false,
        description: 'Arm a schedule at creation time. Use mode "once" with at for a single future run, or mode "cron" (or omit mode) with a 5-field cron expression, optionally capped by maxRuns.',
        properties: {
          enabled: { type: 'boolean', required: true, description: 'Whether the schedule is armed.' },
          mode: { type: 'string', enum: ['cron', 'once'], description: 'The kind of plan: "cron" for a recurring rule, "once" for a single future instant.' },
          cron: { type: 'string', description: '5-field cron of a recurring rule: minute hour day-of-month month day-of-week.' },
          at: { type: 'integer', description: 'Planned instant of a one-shot, in milliseconds since the Unix epoch (UTC). Must be in the future.' },
          maxRuns: { type: 'integer', description: 'Maximum scheduled executions of a recurring rule (positive whole number); omit for unlimited.' },
        },
      },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      if (args.title.trim() === '') return refused('title-required', 'title must not be blank')
      // A parent this board does not know is refused by name before the card
      // is minted: a subtask whose parent lives on another board must be
      // created on that board, not as an unlinked copy here.
      if (args.parentId !== undefined && args.parentId !== ''
        && !host.snapshot().tasks.some(task => task.id === args.parentId)) {
        return unknownParent(args.parentId)
      }
      // The project of a card is never left to chance (core/card-project.ts), and
      // the board refuses such a create; naming it here gives a model the reason
      // and the fix instead of a rejected action from the ledger.
      if (args.parentId === undefined || args.parentId === '') {
        if ((args.workspaceId ?? '').trim() === '') {
          return refused('workspace-required', 'a root card must name its workspace: pass the workspaceId the card works in')
        }
      } else {
        const parent = host.snapshot().tasks.find(task => task.id === args.parentId)
        if (parent !== undefined && cardScopeOf(host.snapshot().tasks, parent) === '') {
          return refused('workspace-required', 'the parent card names no workspace: give it a workspace before creating a card under it')
        }
      }
      const id = crypto.randomUUID()
      const tags = (args.tags ?? []).map(tag => ({
        name: tag.name,
        ...(tag.promptPrefix === undefined ? {} : { promptPrefix: tag.promptPrefix }),
      }))
      const input: NewTaskInput = {
        title: args.title,
        description: args.description ?? '',
        prompt: args.prompt ?? '',
        // The expected result is the card's own yardstick: the run reads it and
        // checks its work against it. Blank text means the card states none.
        ...(args.expectedResult === undefined || args.expectedResult.trim() === ''
          ? {}
          : { expectedResult: args.expectedResult }),
        // The report request is a plain boolean: only a card that asks for a
        // report carries it.
        ...(args.reportResults === true ? { reportResults: true } : {}),
        ...(args.parentId === undefined || args.parentId === '' ? {} : { parentId: args.parentId }),
        // The kind of a root card is the caller's choice. A card created under
        // a feature is a task by default and keeps the kind the caller names
        // when that kind is one a feature owns (a task, a research card or a
        // bug card); the Host refuses any other kind there.
        ...(args.parentId === undefined || args.parentId === ''
          ? { type: (args.type ?? 'feature') as TaskType }
          : args.type === undefined
            ? {}
            : { type: args.type as TaskType }),
        // A card under a feature works in the project of its feature: the
        // workspace is not sent at all, whatever the caller named. A root card
        // keeps the workspace it was given.
        ...(args.parentId === undefined || args.parentId === ''
          ? (args.workspaceId === undefined || args.workspaceId === ''
            ? {}
            : { workspaceId: args.workspaceId })
          : {}),
        ...(args.mode === undefined || args.mode === '' ? {} : { mode: args.mode }),
        ...(args.permission === undefined ? {} : { permission: args.permission }),
        ...(args.model === undefined || args.model === '' ? {} : { model: args.model }),
        ...(args.reasoningEffort === undefined || args.reasoningEffort === '' ? {} : { reasoningEffort: args.reasoningEffort }),
        // This tool creates cards on behalf of a deployment that configured its
        // new-card defaults once: an omitted target adopts them instead of
        // leaving the card to resolve the host default at run time. Only the
        // targets the caller omitted are filled.
        applyCardDefaults: true,
        ...(args.reuseSession === true ? { reuseSession: true } : {}),
        ...(tags.length === 0 ? {} : { tags }),
        ...(args.tagInheritance === undefined ? {} : { tagInheritance: args.tagInheritance }),
        ...(args.schedule === undefined ? {} : {
          schedule: {
            enabled: args.schedule.enabled,
            ...(args.schedule.mode === undefined ? {} : { mode: args.schedule.mode as ScheduleMode }),
            ...(args.schedule.cron === undefined ? {} : { cron: args.schedule.cron }),
            ...(args.schedule.at === undefined ? {} : { at: args.schedule.at }),
            ...(args.schedule.maxRuns === undefined ? {} : { maxRuns: args.schedule.maxRuns }),
          },
        }),
      }
      try {
        const snapshot = await host.apply(crypto.randomUUID(), { kind: 'create', id, input }, callingSessionId(exec))
        const task = snapshot.tasks.find(item => item.id === id)
        if (task === undefined) return refused('create-failed', 'the Host did not confirm the new task')
        return json({ ok: true, task: taskDetail(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) })
      } catch (error) {
        return refused('refused', messageOf(error))
      }
    },
  })
}

function buildUpdateTool(host: TasksFlowToolHost): ToolDefinition {
  return defineTool({
    name: 'tasks_flow_update',
    description: [
      TASKS_FLOW_BOARD_SCOPE,
      'Edit a task board card: title, description, prompt, expected result, labels, the label inheritance mode, and the execution targets (workspace, agent preset, permission, model, reasoning effort, session reuse).',
      'Only the fields you pass change; pass an empty string to clear a target, or an empty labels array to clear the labels.',
      'A card id this board does not know is refused by name. Edit a card that lives on another board with that board\'s own tools, not here.',
      'Title, description, prompt, expected result and the report request freeze once the task has started executing; the execution targets stay editable because they only affect future runs.',
      'The workspace of a task is the workspace of its feature and cannot be changed: a workspace named for such a card is refused by name.',
      'Changing the pinned permission re-arms the permission confirmation gate.',
    ].join(' '),
    parameters: {
      taskId: { type: 'string', required: true, description: 'Task id to edit.' },
      title: { type: 'string', description: 'New title (a blank title is refused by the Host).' },
      description: { type: 'string', description: 'New description.' },
      prompt: { type: 'string', description: 'New execution prompt. A feature carries no run prompt: it is not run on its own, it only runs the tasks inside it, so a prompt sent for a feature changes nothing.' },
      expectedResult: { type: 'string', description: 'New expected result: what a correct outcome of the card looks like. The run reads it as its own yardstick; an empty string clears it.' },
      reportResults: { type: 'boolean', description: 'Whether the run of this card is asked to write down what it produced. False takes the request back.' },
      workspaceId: { type: 'string', description: 'New workspace id; an empty string clears it. A task of a feature runs in the workspace of its feature: such a card has no workspace of its own, and a workspace named here is refused by name.' },
      mode: { type: 'string', description: 'New agent preset id; an empty string clears it.' },
      // `enum` with a clearing value would advertise the empty string as a
      // legal member of the enum. Some OpenAI-compatible gateways forward the
      // tool schema to Gemini, which rejects an empty enum member outright
      // ("cannot be empty") and fails the whole request - not just this tool -
      // even for a plain greeting, because the schema ships with every call
      // (issue #1748). Splitting the clear value into its own `const` branch
      // keeps both the real enum intact and the wire representation valid for
      // those gateways.
      permission: {
        oneOf: [
          { type: 'string', enum: [...TASK_PERMISSIONS] },
          { type: 'string', const: '' },
        ],
        description: 'New permission preset; an empty string clears it back to the session default.',
      },
      model: { type: 'string', description: 'New pinned model; an empty string clears it.' },
      reasoningEffort: { type: 'string', description: 'New reasoning effort id for the pinned model; an empty string clears it back to the model own default. Only an effort the target model declares is sent at run time.' },
      reuseSession: { type: 'boolean', description: 'Continue later runs in the previous execution session.' },
      tags: {
        type: 'array',
        description: 'Replacement label set; an empty array clears all labels.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: 'Label name.' },
            promptPrefix: { type: 'string', description: 'Optional prompt line injected before the task prompt.' },
          },
        },
      },
      tagInheritance: {
        oneOf: [
          { type: 'string', enum: [...TAG_INHERITANCE_MODES] },
          { type: 'string', const: '' },
        ],
        description: 'Which of this card\'s labels its subtasks inherit: "all", "prompt" or "none". An empty string clears the mode (the card hands nothing down).',
      },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args, exec) {
      const patch: TaskUpdatePatch = {}
      if (has(args, 'title') && typeof args.title === 'string') patch.title = args.title
      if (has(args, 'description') && typeof args.description === 'string') patch.description = args.description
      if (has(args, 'prompt') && typeof args.prompt === 'string') patch.prompt = args.prompt
      // An empty expectation clears the field: the card then hands the run no
      // yardstick at all.
      if (has(args, 'expectedResult') && typeof args.expectedResult === 'string') patch.expectedResult = args.expectedResult
      if (has(args, 'reportResults') && typeof args.reportResults === 'boolean') patch.reportResults = args.reportResults
      if (has(args, 'workspaceId') && typeof args.workspaceId === 'string') patch.workspaceId = args.workspaceId
      if (has(args, 'mode') && typeof args.mode === 'string') patch.mode = args.mode
      if (has(args, 'model') && typeof args.model === 'string') patch.model = args.model
      // An empty effort is the wire's clearing value (back to the model's own default).
      if (has(args, 'reasoningEffort') && typeof args.reasoningEffort === 'string') {
        patch.reasoningEffort = args.reasoningEffort
      }
      // An empty permission is the wire's clearing value (back to the session default).
      if (has(args, 'permission') && typeof args.permission === 'string') {
        patch.permission = args.permission === '' ? undefined : args.permission
      }
      if (has(args, 'reuseSession')) patch.reuseSession = args.reuseSession === true
      if (has(args, 'tags')) {
        const tags = args.tags ?? []
        patch.tags = tags.length === 0
          ? null
          : tags.map(tag => ({
            name: tag.name,
            ...(tag.promptPrefix === undefined ? {} : { promptPrefix: tag.promptPrefix }),
          }))
      }
      if (has(args, 'tagInheritance') && typeof args.tagInheritance === 'string') {
        // An empty mode is the wire's clearing value (back to handing nothing
        // down); a named mode is stored as it was written.
        patch.tagInheritance = args.tagInheritance === '' ? null : args.tagInheritance as TagInheritanceMode
      }
      if (Object.keys(patch).length === 0) return refused('nothing-to-change', 'pass at least one field to update')
      // The card must exist on THIS board; the refusal names the board.
      if (!host.snapshot().tasks.some(task => task.id === args.taskId)) return unknownCard(args.taskId)
      // A task of a feature runs in the project of its feature: the workspace of
      // such a card is not its own, so a workspace named here is refused by name
      // instead of being silently dropped.
      const card = host.snapshot().tasks.find(task => task.id === args.taskId)
      const feature = card === undefined ? undefined : featureWorkspaceSource(host.snapshot().tasks, card)
      if (feature !== undefined && has(args, 'workspaceId') && typeof args.workspaceId === 'string'
        && args.workspaceId.trim() !== (feature.workspaceId ?? '').trim()) {
        return refused('workspace-inherited', 'a task of a feature runs in the workspace of its feature: the workspace of such a card cannot be changed')
      }
      try {
        const snapshot = await host.apply(crypto.randomUUID(), { kind: 'update', taskId: args.taskId, patch }, callingSessionId(exec))
        const task = snapshot.tasks.find(item => item.id === args.taskId)
        if (task === undefined) return unknownCard(args.taskId)
        return json({ ok: true, task: taskDetail(task, snapshot.tasks, snapshot.sessionDefaultPermission, host) })
      } catch (error) {
        return refused('refused', messageOf(error))
      }
    },
  })
}
