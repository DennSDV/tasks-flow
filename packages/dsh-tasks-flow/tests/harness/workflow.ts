/**
 * The stand for the workflow scenarios of the board.
 *
 * A workflow scenario is a whole card's life: the card is created, it runs in
 * its own checkout, the run reports what it produced, the board reviews the
 * work, the branch is merged back, the project is tested, and the card ends
 * in `done`. Writing that story again in every case file would drown the
 * case itself in setup, so it lives here — ONCE — and every case file states
 * only what is specific to its case.
 *
 * What is real and what is scripted:
 *
 * - the board is REAL: the real ledger (a real file, a real write, a real
 *   lock), the real host service, the real git;
 * - the repository is REAL: a throwaway git repository on `main`, with the
 *   identity inside the repository, so the machine's global git configuration
 *   is never touched;
 * - time is FIXED: the clock is moved by hand and the board's own timer is
 *   fired by hand, so no scenario ever waits and no scenario ever depends on
 *   how fast the machine is;
 * - the DSH host is SCRIPTED: the board asks the host for a session, prompts
 *   it and reads its history back, and the scripted host answers exactly those
 *   calls, in the shape the real host answers them.
 *
 * The stand holds NO assertion of its own: it is equipment, not a test. The
 * cases live in their own files.
 */
import { HostTaskLedger } from '../../src/host-ledger.ts'
import { TasksFlowHostService } from '../../src/host-service.ts'
import { buildTasksFlowTools } from '../../src/host/agent-tools.ts'
import type { TasksFlowWorkspaceRegistry } from '../../src/host-runner.ts'
import { PowerInhibitor } from '../../src/power-inhibitor.ts'
import type { CardIsolationMode } from '../../src/core/branch-isolation.ts'
import { reviewVerdictOf, verificationVerdictOf } from '../../src/core/card-phase.ts'
import { expectedResultRequired } from '../../src/core/card-kind.ts'
import type { GateMode, TaskRecord, TaskType } from '../../src/core/tasks.ts'
import type { TasksFlowAction } from '../../src/protocol.ts'
import { FakeCommandDispatcher, FakeHost, type FakeTurnOutcome } from './fake-host.ts'
import { ControllableTimers, TestClock } from './clock.ts'
import { createScenarioRepository, type ScenarioRepository } from './repository.ts'
import { createTestSandbox, type TestSandbox } from './sandbox.ts'

/**
 * The counter that names the requests of a scenario.
 *
 * The board refuses a request id that was already used for another action, so
 * the id of every action of a scenario has to differ from the id of every
 * other one — the number of opened sessions is not enough, because an action
 * may open no session at all.
 */
let requestCounter = 0

/** How a card of a scenario is built. */
export interface WorkflowScenarioOptions {
  /** The card's id; every helper of the stand addresses the card by it. */
  cardId?: string
  /** The card's title. */
  title?: string
  /** The card's prompt — the text the model reads, so it is English. */
  prompt?: string
  /**
   * How the card's run is isolated: `worktree` gives the run its own branch
   * in its own checkout inside the project, `off` keeps it in the project's
   * own checkout. Absent means `worktree`.
   */
  isolationMode?: CardIsolationMode
  /** Whether the card owes a review of its own work. */
  needReview?: boolean
  /** Who takes the review stage: `auto` (the board) or `manual` (a human). */
  needReviewMode?: GateMode
  /** Whether the card owes a test of the project it was merged into. */
  needTest?: boolean
  /** Who takes the test stage: `auto` (the board) or `manual` (a human). */
  needTestMode?: GateMode
  /** Whether the card asks its run to write down what it produced. */
  reportResults?: boolean
  /** The workspace the card runs in; the project's own checkout. */
  workspaceId?: string
  /**
   * The kind of the card: `feature` (the default), `bug`, `research` or
   * `experiment`. The kind decides what happens to the card's work: a
   * `research` card and an `experiment` card never reach the base branch.
   */
  cardType?: TaskType
  /**
   * What a correct outcome of the card looks like. A research card must
   * state one: that text is the question the card answers, and the board
   * refuses a research card without it.
   */
  expectedResult?: string
}

/**
 * The board of one scenario, with everything a case needs to drive it.
 */
export interface WorkflowScenario {
  /** The card the scenario works on. */
  readonly cardId: string
  /** The throwaway git repository the card works in. */
  readonly repository: ScenarioRepository
  /** The isolated board environment the ledger lives in. */
  readonly sandbox: TestSandbox
  /** The board's own ledger, with its real lock. */
  ledger: HostTaskLedger
  /** The board under test. */
  service: TasksFlowHostService
  /** The scripted DSH host the board talks to. */
  readonly host: FakeHost
  /** The commands the board dispatched into its sessions. */
  readonly commands: FakeCommandDispatcher
  /** The board's timers, under the scenario's control. */
  readonly timers: ControllableTimers
  /** The clock the board stamps its records with. */
  readonly clock: TestClock
  /** The workspace the card runs in. */
  readonly workspaceId: string
}

/**
 * A workspace service that knows ONE workspace — the project's own checkout.
 *
 * The board resolves the card's workspace through the deployment's registry,
 * and the isolated checkout is prepared inside that workspace's path, so the
 * registry must name the path and not only the id.
 *
 * @param path - the directory the workspace points at.
 * @param workspaceId - the id the registry serves.
 * @returns the registry the board resolves the card's workspace through.
 */
function workspaceOn(path: string, workspaceId: string): TasksFlowWorkspaceRegistry {
  return {
    list: () => [{
      id: workspaceId,
      path,
      title: 'Project',
      updatedAt: new Date(1_700_000_000_000).toISOString(),
      sessionIds: [],
    }],
  } as unknown as TasksFlowWorkspaceRegistry
}

/**
 * Build the stand of one scenario: a card, a repository, a board and a host.
 *
 * The card is created in the board's own ledger, with the gates the case
 * needs; everything else the case states itself.
 *
 * @param options - how the card is built.
 * @returns the scenario, ready to be driven.
 */
export function scenario(options: WorkflowScenarioOptions = {}): WorkflowScenario {
  const cardId = options.cardId ?? 'card-1'
  const repository = createScenarioRepository()
  const sandbox = createTestSandbox({ label: 'workflow' })
  const clock = new TestClock()
  const timers = new ControllableTimers()
  const host = new FakeHost({ now: () => clock.now() })
  const commands = new FakeCommandDispatcher()
  const ledger = new HostTaskLedger(sandbox.ledgerDir, () => clock.now(), {
    sessionDefaultPermission: 'read-only',
  })
  const workspaceId = options.workspaceId ?? 'workspace-1'
  const service = new TasksFlowHostService(host.gateway, {
    ledger,
    timers,
    now: () => clock.now(),
    commandDispatcher: commands,
    workspaceRegistry: workspaceOn(repository.repo, workspaceId),
    // The hold of the machine against sleep is never wanted in a test, and the
    // inhibitor is told a platform it cannot serve, so no process is ever
    // spawned for it.
    power: new PowerInhibitor({ platform: 'linux' }),
    sessionDefaultPermission: 'read-only',
  })
  service.setConfiguration(true, false, 1)
  service.start()
  const live: WorkflowScenario = {
    cardId,
    repository,
    sandbox,
    ledger,
    service,
    host,
    commands,
    timers,
    clock,
    workspaceId,
  }
  live.ledger.applyRequest('seed-card', {
    kind: 'create',
    id: cardId,
    input: {
      title: options.title ?? 'Add the widget',
      description: '',
      prompt: options.prompt ?? 'do the work',
      workspaceId,
      isolationMode: options.isolationMode ?? 'worktree',
      ...(options.cardType === undefined ? {} : { type: options.cardType }),
      ...(options.expectedResult === undefined && !expectedResultRequired(options.cardType)
        ? {}
        : { expectedResult: options.expectedResult ?? 'the answer names the file and the line' }),
      ...(options.reportResults === undefined ? {} : { reportResults: options.reportResults }),
    },
  })
  const gates: Record<string, unknown> = {}
  if (options.needReview !== undefined) gates.needReview = options.needReview
  if (options.needReviewMode !== undefined) gates.needReviewMode = options.needReviewMode
  if (options.needTest !== undefined) gates.needTest = options.needTest
  if (options.needTestMode !== undefined) gates.needTestMode = options.needTestMode
  if (Object.keys(gates).length > 0) {
    live.ledger.applyRequest('seed-gates', { kind: 'update', taskId: cardId, patch: gates })
  }
  return live
}

/**
 * Restart the board over the same ledger, the way a Host restart does.
 *
 * The ledger is the board's PERSISTENT store: it holds the cards, their runs
 * and the phase they are in. The phase SESSIONS — the reviewer and the tester
 * — live in the board's own memory, and a restart loses them. A scenario that
 * restarts the board therefore keeps every card and loses exactly the thing a
 * restart loses: the memory of the session that has to deliver the verdict.
 *
 * The DSH host is NOT restarted: the scripted host keeps its sessions, so a
 * scenario decides for itself whether the session of a phase survived.
 *
 * @param live - the scenario to restart.
 * @returns the same scenario, now driven by the new board.
 */
export function restart(live: WorkflowScenario): WorkflowScenario {
  // The board is stopped first: it gives the ledger's lock back, so the new
  // board can take it over the very same file.
  live.service.dispose()
  const ledger = new HostTaskLedger(live.sandbox.ledgerDir, () => live.clock.now(), {
    sessionDefaultPermission: 'read-only',
  })
  const service = new TasksFlowHostService(live.host.gateway, {
    ledger,
    timers: live.timers,
    now: () => live.clock.now(),
    commandDispatcher: live.commands,
    workspaceRegistry: workspaceOn(live.repository.repo, live.workspaceId),
    power: new PowerInhibitor({ platform: 'linux' }),
    sessionDefaultPermission: 'read-only',
  })
  service.setConfiguration(true, false, 1)
  service.start()
  live.ledger = ledger
  live.service = service
  return live
}

/**
 * The card as the board holds it right now.
 *
 * @param live - the scenario.
 * @returns the card.
 */
export function card(live: WorkflowScenario): TaskRecord {
  const record = live.ledger.getTask(live.cardId)
  if (record === undefined) throw new Error('the board holds no card ' + live.cardId)
  return record
}

/**
 * Apply one board action, the way the operator does.
 *
 * @param live - the scenario.
 * @param action - the action to apply.
 */
export function apply(live: WorkflowScenario, action: TasksFlowAction): void {
  requestCounter += 1
  live.service.apply('scenario-' + live.cardId + '-' + requestCounter, action)
}

/**
 * Confirm the permission binding of the card, the way the operator does.
 *
 * A card whose permission is above the session default may not run until a
 * person has confirmed the binding; the confirmation is a board action of its
 * own, and a case that wants such a card to run says so out loud.
 *
 * @param live - the scenario.
 */
export function confirmPermission(live: WorkflowScenario): void {
  apply(live, { kind: 'confirm-permission', taskId: live.cardId })
}

/**
 * Let the launch chain finish.
 *
 * A run opens its session through a chain of promises; flushing the
 * microtask queue is enough for that chain and needs no timer.
 *
 * @param live - the scenario.
 */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()
}

/**
 * Poll the board the way its own timer does.
 *
 * The board's roster poll is the only way it learns that a session ended, so
 * a scenario fires the very timer the board armed and then lets the promise
 * chain of that poll finish. No scenario ever waits for a clock.
 *
 * @param live - the scenario.
 */
export async function poll(live: WorkflowScenario): Promise<void> {
  live.timers.fireInterval()
  await settle()
}

/**
 * Answer one session and let the board read the answer.
 *
 * @param live - the scenario.
 * @param sessionId - the session that answers.
 * @param outcome - how the turn ended: `completed`, `error` or `aborted`.
 * @param options.text - the assistant's closing words; absent writes none.
 */
export async function respond(
  live: WorkflowScenario,
  sessionId: string,
  outcome: FakeTurnOutcome,
  options: { text?: string } = {},
): Promise<void> {
  live.host.respond(sessionId, outcome, options)
  await poll(live)
}

/**
 * The work one card's run produces, and the report it writes down.
 */
export interface CardWork {
  /** The session the card's work ran in. */
  readonly sessionId: string
  /** The checkout the work was made in — the card's own, or the project's. */
  readonly checkout: string
}

/**
 * Run the card and let its session do the work — while the run stays open.
 *
 * The run opens the card's own checkout (an isolated card) or the project's
 * own checkout (a card without isolation), the work is committed there and the
 * run writes down what it produced. The run is NOT ended here: the session
 * keeps running, so a case can look at the tree while the work is still in
 * flight.
 *
 * @param live - the scenario.
 * @param options.file - the file the work produces, relative to the checkout.
 * @param options.content - what the file says.
 * @param options.message - the commit message of the work.
 * @param options.summary - the summary the run reports.
 * @returns the session the work runs in and the checkout it runs in.
 */
export async function startTheCardRun(live: WorkflowScenario, options: {
  file?: string
  content?: string
  message?: string
  summary?: string
} = {}): Promise<CardWork> {
  const file = options.file ?? 'widget.txt'
  const content = options.content ?? 'the work of the card\n'
  const message = options.message ?? 'the work of the card'
  const summary = options.summary ?? 'the widget is added'
  apply(live, { kind: 'run', taskId: live.cardId })
  await settle()
  const execution = card(live).executions.at(-1)
  const sessionId = execution?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  const opened = live.host.creates.find(create => create.sessionId === sessionId)
  const checkout = opened?.cwd ?? live.repository.repo
  live.repository.writeFile(checkout, file, content)
  live.repository.commitAll(checkout, message)
  apply(live, {
    kind: 'report-result',
    taskId: live.cardId,
    operation: 'record',
    record: {
      resultId: 'result-' + live.cardId,
      summary,
      steps: ['wrote ' + file],
      files: [file],
      commits: [message],
    },
  })
  return { sessionId, checkout }
}

/**
 * Run the card and let its session do the work.
 *
 * The run opens the card's own checkout (an isolated card) or the project's
 * own checkout (a card without isolation), the work is committed there, the
 * run writes down what it produced, and the run then ends. The board reads
 * the verdict on the next poll, which this helper performs.
 *
 * @param live - the scenario.
 * @param options.file - the file the work produces, relative to the checkout.
 * @param options.content - what the file says.
 * @param options.message - the commit message of the work.
 * @param options.summary - the summary the run reports.
 * @param options.outcome - how the run ends; `completed` by default.
 * @returns the session the card's work ran in and the checkout it ran in.
 */
export async function workOnTheCard(live: WorkflowScenario, options: {
  file?: string
  content?: string
  message?: string
  summary?: string
  outcome?: FakeTurnOutcome
} = {}): Promise<CardWork> {
  const work = await startTheCardRun(live, options)
  await respond(live, work.sessionId, options.outcome ?? 'completed', { text: options.summary ?? 'the widget is added' })
  return work
}

/**
 * Deliver the verdict of the reviewer, the way a reviewer session does.
 *
 * The verdict is structural: it arrives through the board's own review tool,
 * never as prose in the conversation.
 *
 * @param live - the scenario.
 * @param approved - whether the work may be merged into the base branch.
 * @param reason - what the reviewer found.
 * @returns what the board answered.
 */
export async function review(
  live: WorkflowScenario,
  approved: boolean,
  reason: string,
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_review')
  if (tool === undefined) throw new Error('the board declares no review tool')
  return await tool.execute({ taskId: live.cardId, approved, reason }, {} as never) as Record<string, unknown>
}

/**
 * The session of the automatic review the card is under.
 *
 * The board writes the id of the reviewer session onto the card's verdict, so a
 * case reads the session it has to end from the card itself instead of guessing
 * which launch of the scripted host was the reviewer.
 *
 * @param live - the scenario.
 * @returns the id of the reviewer session the card's verdict belongs to.
 */
export function reviewSession(live: WorkflowScenario): string {
  const sessionId = reviewVerdictOf(card(live))?.sessionId
  if (sessionId === undefined) throw new Error('the card carries no reviewer session')
  return sessionId
}

/**
 * The session of the automatic project test the card is under.
 *
 * @param live - the scenario.
 * @returns the id of the tester session the card's verdict belongs to.
 */
export function verificationSession(live: WorkflowScenario): string {
  const sessionId = verificationVerdictOf(card(live))?.sessionId
  if (sessionId === undefined) throw new Error('the card carries no tester session')
  return sessionId
}

/**
 * End the session of the automatic review, and let the board read that it ended.
 *
 * This is the moment a recorded verdict becomes the card's verdict: the board
 * applies it when the reviewer is gone, so a case that wants the approval to be
 * carried out has to call this helper after the reviewer has spoken.
 *
 * @param live - the scenario.
 * @param outcome - how the reviewer session ends: `completed`, `error` or `aborted`.
 */
export async function endTheReview(
  live: WorkflowScenario,
  outcome: FakeTurnOutcome = 'completed',
): Promise<void> {
  await respond(live, reviewSession(live), outcome, { text: 'the review is over' })
}

/**
 * Deliver the verdict of the project test, the way a tester session does.
 *
 * @param live - the scenario.
 * @param passed - whether every gate of the project passed.
 * @param reason - what the tester found.
 * @param failedChecks - the names of the gates that failed.
 * @returns what the board answered.
 */
export async function verify(
  live: WorkflowScenario,
  passed: boolean,
  reason: string,
  failedChecks: string[] = [],
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_verify')
  if (tool === undefined) throw new Error('the board declares no test tool')
  return await tool.execute({ taskId: live.cardId, passed, reason, failedChecks }, {} as never) as Record<string, unknown>
}

/**
 * End the session of the automatic project test, and let the board read that it ended.
 *
 * This is the moment a recorded verdict becomes the card's verdict: the board
 * applies it when the tester is gone, so a case that wants the verdict to be
 * carried out has to call this helper after the tester has spoken.
 *
 * @param live - the scenario.
 * @param outcome - how the tester session ends: `completed`, `error` or `aborted`.
 */
export async function endTheTest(
  live: WorkflowScenario,
  outcome: FakeTurnOutcome = 'completed',
): Promise<void> {
  await respond(live, verificationSession(live), outcome, { text: 'the test is over' })
}

/**
 * Release the board and remove everything the scenario created.
 *
 * The board is disposed first, so its ledger gives the lock back and no
 * session of the scenario is left running; then the temporary directories go.
 *
 * @param live - the scenario.
 */
export function cleanup(live: WorkflowScenario): void {
  live.service.dispose()
  live.repository.cleanup()
  live.sandbox.cleanup()
}

/**
 * The path of the card's own checkout, when the card runs isolated.
 *
 * @param live - the scenario.
 * @returns the path of the checkout, or undefined when the card has none.
 */
export function cardCheckout(live: WorkflowScenario): string | undefined {
  return card(live).isolation?.worktreePath
}

/**
 * The path the operator's own checkout lives in.
 *
 * @param live - the scenario.
 * @returns the path of the project's checkout.
 */
export function operatorCheckout(live: WorkflowScenario): string {
  return live.repository.repo
}
