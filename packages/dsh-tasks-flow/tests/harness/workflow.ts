/**
 * The stand for the workflow scenarios of the board.
 *
 * A workflow scenario is a whole card's life: the card is created, it runs in
 * its own checkout, the run reports what it produced, the board reviews the
 * work, the branch is synchronized with the base branch, the test judges that
 * branch, the tested branch is merged back, and the card ends in `done`.
 * Writing that story again in every case file would drown the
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
import { existsSync } from 'node:fs'
import { HostTaskLedger } from '../../src/host-ledger.ts'
import { TasksFlowHostService } from '../../src/host-service.ts'
import { buildTasksFlowTools } from '../../src/host/agent-tools.ts'
import type { TasksFlowWorkspaceRegistry } from '../../src/host-runner.ts'
import type { ReviewToolMaskFace } from '../../src/host-runner.ts'
import { PowerInhibitor } from '../../src/power-inhibitor.ts'
import type { BoardTestSettings } from '../../src/host/test-runner.ts'
import { testCheckoutPathFor } from '../../src/host/branch-isolation.ts'
import type { CardIsolationMode } from '../../src/core/branch-isolation.ts'
import { reviewVerdictOf } from '../../src/core/card-phase.ts'
import { expectedResultRequired } from '../../src/core/card-kind.ts'
import type { TestMode } from '../../src/core/test-gate.ts'
import type { TestInfraMode } from '../../src/core/test-infra.ts'
import type { GateMode, TaskRecord, TaskType } from '../../src/core/tasks.ts'
import type { ReviewLevel } from '../../src/core/review-level.ts'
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

/**
 * The board's test script as a scenario states it.
 *
 * The command runs in the temporary checkout of the test, and the script
 * writes its report to the path named by the environment variable
 * `TASKS_FLOW_TEST_REPORT`; the report decides whether the test is green.
 */
export interface ScenarioBoardTest {
  /** The command the board runs; empty means the board has no test. */
  command: string
  /** Where the script writes its report, relative to the checkout root. */
  reportPath?: string
  /** How long the board waits for the script, in minutes. */
  timeoutMinutes?: number
}

/** How a card of a scenario is built. */
export interface WorkflowScenarioOptions {  /** The card's id; every helper of the stand addresses the card by it. */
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
  /** The level of the review stage: `manual` (a human), or an automatic level. */
  reviewLevel?: ReviewLevel
  /** Whether the card owes a test of the project it was merged into. */
  needTest?: boolean
  /** Who takes the test stage: `auto` (the board) or `manual` (a human). */
  needTestMode?: GateMode
  /**
   * The test mode of the card: `off` (no test at all), `manual` (the board
   * runs the script and a person judges it) or `auto` (the board takes the
   * stage itself).
   */
  testMode?: TestMode
  /** How many automatic fixes the board may spend on a red test. */
  testAutoFix?: number
  /**
   * The mode of the project test-infrastructure check for this scenario's
   * workspace (design 2026-12-13 §4.3): `auto` lets the board probe the base
   * branch at launch and hold cards that owe a test, `off` switches the check
   * out of the way. Absent means `off`: a case that never names the mode runs
   * exactly as it ran before the check existed.
   */
  testInfraMode?: TestInfraMode
 /** Whether the card asks its run to write down what it produced. */
 reportResults?: boolean
  /**
   * The face that isolates a reviewer.
   *
   * A card reviewed at the light level is judged by a session that may call
   * nothing but the review tool, and the deployment isolates it through this
   * face. Absent at the light level means the deployment cannot isolate a
   * reviewer at all, and the board then opens NO reviewer: the card waits in
   * the review column for a person.
   */
  reviewToolMask?: ReviewToolMaskFace
  /**
   * The board's own test script: the command the board runs in a temporary
   * checkout, the path of the report it writes there, and the bound in
   * minutes. Absent means a board with no test at all: every test outcome is
   * then `not-configured`, and nothing is spawned.
   */
  boardTest?: ScenarioBoardTest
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
  /** The board's test script the scenario was built with, when it has one. */
  readonly boardTest?: ScenarioBoardTest
  /** The test-infrastructure mode of the scenario's workspace, when it names one. */
  readonly testInfraMode?: TestInfraMode
  /** Every mask the board applied to a review session. */
  readonly masks: Array<{ sessionId: string; allow: readonly string[]; promptsAtMask: number }>
  /** The face that isolates a reviewer, when the scenario has one. */
  readonly reviewToolMask?: ReviewToolMaskFace
}

/**
 * The board-test settings a scenario runs with.
 *
 * A scenario that states no command gets a board with no test: the outcome of
 * any test stage is then `not-configured` and no process is ever spawned.
 *
 * @param boardTest - the script as the scenario states it.
 * @returns the settings the board reads for its test.
 */
function boardTestSettingsFor(boardTest: ScenarioBoardTest | undefined): BoardTestSettings {
  if (boardTest === undefined) return { command: '', reportPath: '', timeoutMinutes: 1 }
  return {
    command: boardTest.command,
    reportPath: boardTest.reportPath ?? 'board-test-report.json',
    timeoutMinutes: boardTest.timeoutMinutes ?? 1,
  }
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
 * The mask a stand applies to a review session.
 *
 * The mask records what the board asked for and when: the tools the session
 * keeps, and how many prompts the board had queued at that moment. A case
 * that says the mask came before the first prompt reads the second number.
 *
 * @param host - the scripted host the board talks to.
 * @param masks - the list the mask records itself into.
 * @returns the face that isolates a reviewer.
 */
function recordingMask(
  host: FakeHost,
  masks: Array<{ sessionId: string; allow: readonly string[]; promptsAtMask: number }>,
): ReviewToolMaskFace {
  return {
    probe: () => {},
    apply: (sessionId: string, allow: readonly string[]) => {
      masks.push({ sessionId, allow: [...allow], promptsAtMask: host.prompts.length })
    },
  }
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
  const boardTest = options.boardTest
  const masks: Array<{ sessionId: string; allow: readonly string[]; promptsAtMask: number }> = []
  // A card reviewed at the light level is judged by a session that may call
  // nothing but the review tool. The stand answers that mask the way a real
  // deployment does — it records the mask and the tools the session keeps —
  // and a case that wants the deployment to REFUSE the mask says so itself.
  const reviewToolMask: ReviewToolMaskFace | undefined = options.reviewToolMask
    ?? (options.reviewLevel === 'light' ? recordingMask(host, masks) : undefined)
  const service = new TasksFlowHostService(host.gateway, {
    ledger,
    timers,
    now: () => clock.now(),
    commandDispatcher: commands,
    workspaceRegistry: workspaceOn(repository.repo, workspaceId),
    boardTestSettings: () => boardTestSettingsFor(boardTest),
    // A scenario that never names the mode keeps the check out of the way: the
    // probe is real git in the real repository, and a case that wants it says
    // so through `testInfraMode`.
    testInfraModes: () => ({ [workspaceId]: (options.testInfraMode ?? 'off') }),
    // The hold of the machine against sleep is never wanted in a test, and the
    // inhibitor is told a platform it cannot serve, so no process is ever
    // spawned for it.
    power: new PowerInhibitor({ platform: 'linux' }),
    sessionDefaultPermission: 'read-only',
    ...(reviewToolMask === undefined ? {} : { reviewToolMask }),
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
    boardTest,
    ...(options.testInfraMode === undefined ? {} : { testInfraMode: options.testInfraMode }),
    masks,
    ...(reviewToolMask === undefined ? {} : { reviewToolMask }),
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
      ...(options.reportResults === true ? { reportResults: true } : {}),
    },
  })
  const gates: Record<string, unknown> = {}
  if (options.needReview !== undefined) gates.needReview = options.needReview
  if (options.reviewLevel !== undefined) gates.reviewLevel = options.reviewLevel
  if (options.needTest !== undefined) gates.needTest = options.needTest
  if (options.needTestMode !== undefined) gates.needTestMode = options.needTestMode
  if (options.testMode !== undefined) gates.testMode = options.testMode
  if (options.testAutoFix !== undefined) gates.testAutoFix = options.testAutoFix
  // A card that refuses a report says so with an update: only an explicit
  // true is stored at creation, and the refusal is a change of the card.
  if (options.reportResults === false) gates.reportResults = false
  if (Object.keys(gates).length > 0) {
    live.ledger.applyRequest('seed-gates', { kind: 'update', taskId: cardId, patch: gates })
  }
  return live
}

/**
 * Restart the board over the same ledger, the way a Host restart does.
 *
 * The ledger is the board's PERSISTENT store: it holds the cards, their runs
 * and the phase they are in. The phase SESSIONS — the reviewer and the
 * conflict resolution — live in the board's own memory, and a restart loses
 * them. A scenario that restarts the board therefore keeps every card and
 * loses exactly the thing a restart loses: the memory of the session that has
 * to finish its work.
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
    boardTestSettings: () => boardTestSettingsFor(live.boardTest),
    testInfraModes: () => ({ [live.workspaceId]: (live.testInfraMode ?? 'off') }),
    power: new PowerInhibitor({ platform: 'linux' }),
    sessionDefaultPermission: 'read-only',
    ...(live.reviewToolMask === undefined ? {} : { reviewToolMask: live.reviewToolMask }),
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
 * Wait for the board to bring the card to a state it can reach on its own.
 *
 * Most of the board's work needs no waiting: sessions are ended by the case
 * and the board reads them on a poll it controls. The board's OWN TEST is the
 * exception — it is a real child process, and its verdict lands when the
 * operating system says the script ended, which no controlled clock can
 * advance. This helper waits for that: it polls the board the way its timer
 * does, lets the event loop run, and fails loudly when the card never reaches
 * the state the case asked for.
 *
 * @param live - the scenario.
 * @param predicate - the state the card has to reach.
 * @param options.timeoutMs - how long to wait before the case gives up.
 * @returns the card in the state the case asked for.
 */
export async function waitForCard(
  live: WorkflowScenario,
  predicate: (task: TaskRecord) => boolean,
  options: { timeoutMs?: number } = {},
): Promise<TaskRecord> {
  const limit = options.timeoutMs ?? 60_000
  const startedAt = Date.now()
  for (;;) {
    await poll(live)
    const task = card(live)
    if (predicate(task)) return task
    if (Date.now() - startedAt >= limit) {
      throw new Error('the board did not bring the card to the expected state within ' + limit + ' ms')
    }
    await new Promise<void>(resolveTick => { setTimeout(resolveTick, 10) })
  }
}

/**
 * Wait for the board's scripted host to reach a state a phase session must be
 * in before the case touches it.
 *
 * A phase session (the conflict resolution) is launched asynchronously: the
 * card's state can already show the collision while the session has not been
 * created, and it is created before its prompt has been queued. Ending it
 * before the prompt lands leaves a session that runs forever, so a case that
 * means to answer a resolution must first see it truly up.
 *
 * @param live - the scenario.
 * @param predicate - the host state the case waits for.
 * @param options.timeoutMs - how long to wait before the case gives up.
 */
export async function waitForHost(
  live: WorkflowScenario,
  predicate: () => boolean,
  options: { timeoutMs?: number } = {},
): Promise<void> {
  const limit = options.timeoutMs ?? 60_000
  const startedAt = Date.now()
  for (;;) {
    await poll(live)
    if (predicate()) return
    if (Date.now() - startedAt >= limit) {
      throw new Error('the board did not bring its host to the expected state within ' + limit + ' ms')
    }
    await new Promise<void>(resolveTick => { setTimeout(resolveTick, 10) })
  }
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
 * @param options.openQuestions - the questions the run leaves for a person.
 * @param options.resultId - the id of the run result; unique per card.
 * @returns the session the work runs in and the checkout it runs in.
 */
export async function startTheCardRun(live: WorkflowScenario, options: {
  file?: string
  content?: string
  message?: string
  summary?: string
  report?: { result?: string; steps?: string[]; files?: string[]; commits?: string[] }
  /** The open questions the run leaves on the card, in the order it raised them. */
  openQuestions?: string[]
  /**
   * The id of the run result this run writes.
   *
   * A card holds one result per run, so a case that runs the card twice names
   * the second result itself.
   */
  resultId?: string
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
      resultId: options.resultId ?? 'result-' + live.cardId,
      summary,
      steps: ['wrote ' + file],
      files: [file],
      commits: [message],
      ...(options.report?.result === undefined ? {} : { result: options.report.result }),
      ...(options.report?.steps === undefined ? {} : { steps: options.report.steps }),
      ...(options.report?.files === undefined ? {} : { files: options.report.files }),
      ...(options.report?.commits === undefined ? {} : { commits: options.report.commits }),
      ...(options.openQuestions === undefined ? {} : { openQuestions: options.openQuestions }),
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
 * @param options.openQuestions - the questions the run leaves for a person.
 * @param options.resultId - the id of the run result; unique per card.
 * @param options.outcome - how the run ends; `completed` by default.
 * @returns the session the card's work ran in and the checkout it ran in.
 */
export async function workOnTheCard(live: WorkflowScenario, options: {
  file?: string
  content?: string
  message?: string
  summary?: string
  report?: { result?: string; steps?: string[]; files?: string[]; commits?: string[] }
  /** The open questions the run leaves on the card, in the order it raised them. */
  openQuestions?: string[]
  /** The id of the run result this run writes. */
  resultId?: string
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
 * Deliver a verdict of the NEW form, the way a reviewer session does.
 *
 * The new form names the outcome of the review instead of the `approved` flag,
 * and it may carry the remarks of the review: the board keeps them as open
 * questions of the card.
 *
 * @param live - the scenario.
 * @param outcome - what the reviewer decided: `approved`, `rejected`, `reformat`
 * or `evidence`.
 * @param reason - what the reviewer found.
 * @param findings - the non-critical remarks of the review.
 * @returns what the board answered.
 */
export async function reviewWith(
  live: WorkflowScenario,
  outcome: 'approved' | 'rejected' | 'reformat' | 'evidence',
  reason: string,
  findings: string[] = [],
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_review')
  if (tool === undefined) throw new Error('the board declares no review tool')
  return await tool.execute({ taskId: live.cardId, outcome, reason, findings }, {} as never) as Record<string, unknown>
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
 * The session the board opened last, whatever phase opened it.
 *
 * The board launches its phase sessions one after another, so a case that has
 * just watched a phase start reads the newest session of the scripted host and
 * answers it the way the phase's model would.
 *
 * @param live - the scenario.
 * @returns the id of the most recently created session.
 */
export function lastOpenedSession(live: WorkflowScenario): string {
  const create = live.host.creates.at(-1)
  if (create === undefined) throw new Error('the board opened no session')
  return create.sessionId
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
 * A file of a branch, read from the repository of the scenario.
 *
 * The tree of the BRANCH is what the board is judged on, not the tree of
 * whichever checkout happens to sit on it — the operator's working copy may
 * hold anything while the pipeline works in its own temporary checkouts.
 *
 * @param live - the scenario.
 * @param branch - the branch to read from.
 * @param relativePath - the path of the file, relative to the repository root.
 * @returns the content of the file, or undefined when the branch has none.
 */
export function readOn(live: WorkflowScenario, branch: string, relativePath: string): string | undefined {
  return live.repository.readOn(branch, relativePath)
}

/**
 * The tree a branch or a commit holds.
 *
 * Two references carrying the same tree hash carry the same files, which is
 * the exact claim a case makes when it says the base branch got THE tree the
 * test judged.
 *
 * @param live - the scenario.
 * @param rev - the branch or commit whose tree is read.
 * @returns the tree hash of the reference.
 */
export function treeOf(live: WorkflowScenario, rev: string): string {
  const shown = live.repository.git(live.repository.repo, ['rev-parse', rev + '^{tree}'])
  if (shown.code !== 0) throw new Error('the repository holds no ' + rev)
  return shown.stdout.trim()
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
 * The path of the temporary checkout the board's test runs in.
 *
 * The checkout of a test lives inside the repository and only as long as the
 * test does, so a case that has to act WHILE the test runs reads this path and
 * waits for the file the script leaves behind.
 *
 * @param live - the scenario.
 * @returns the path of the checkout the board's test runs in.
 */
export function testCheckout(live: WorkflowScenario): string {
  return testCheckoutPathFor(live.repository.repo, live.cardId)
}

/**
 * Wait for a file to appear.
 *
 * The board's test is a real child process, and a case that has to act while
 * that process is at work needs to know that it has started. The wait is
 * bounded and it fails loudly when the file never shows up, so a case never
 * waits for ever and never depends on how fast the machine is.
 *
 * @param path - the file to wait for.
 * @param options.timeoutMs - how long to wait before the case gives up.
 */
export async function waitForFile(path: string, options: { timeoutMs?: number } = {}): Promise<void> {
  const limit = options.timeoutMs ?? 60_000
  const startedAt = Date.now()
  for (;;) {
    if (existsSync(path)) return
    if (Date.now() - startedAt >= limit) {
      throw new Error('the file ' + path + ' did not appear within ' + String(limit) + ' ms')
    }
    await new Promise<void>(resolveTick => { setTimeout(resolveTick, 10) })
  }
}

/**
 * Wait for a path to be gone.
 *
 * A checkout the board opened is closed when the work in it ended, and a case
 * that has to see that happen waits for the path to disappear: the wait is
 * bounded and fails loudly when the path stays.
 *
 * @param path - the path to wait for.
 * @param options.timeoutMs - how long to wait before the case gives up.
 */
export async function waitForPathToGo(path: string, options: { timeoutMs?: number } = {}): Promise<void> {
  const limit = options.timeoutMs ?? 60_000
  const startedAt = Date.now()
  for (;;) {
    if (!existsSync(path)) return
    if (Date.now() - startedAt >= limit) {
      throw new Error('the path ' + path + ' did not go away within ' + String(limit) + ' ms')
    }
    await new Promise<void>(resolveTick => { setTimeout(resolveTick, 10) })
  }
}

/**
 * Let a held board test finish.
 *
 * A test script that waits for a file of its own checkout is held by that
 * file: writing it lets the script end, so the process the board started does
 * not outlive the case that started it.
 *
 * @param live - the scenario.
 */
export function releaseTheTest(live: WorkflowScenario): void {
  live.repository.writeFile(testCheckout(live), 'release.txt', 'go\n')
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
