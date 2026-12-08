/**
 * The board under test, assembled inside an isolated environment.
 *
 * A scenario needs four things at once: a board whose data lives in a sandbox
 * instead of in a live installation, a host that answers the session calls the
 * board makes, a clock the scenario controls, and timers the scenario fires.
 * This module assembles exactly those four, so every scenario file states only
 * what is specific to its scenario.
 *
 * The board is the REAL board: the real ledger, the real host service, the
 * real runner. Nothing here replaces a rule — the fakes replace the OUTSIDE
 * (the DSH host, the wall clock, the timers), so a rule that breaks breaks in
 * the scenario too.
 */
import { HostTaskLedger } from '../../src/host-ledger.ts'
import { TasksFlowHostService, type HostTimerFace } from '../../src/host-service.ts'
import type { TasksFlowAction, TasksFlowSnapshot } from '../../src/protocol.ts'
import type { NewTaskInput, TaskRecord, TaskStatus } from '../../src/core/tasks.ts'
import type { TaskPermission } from '../../src/core/handover.ts'
import type { CardDefaults } from '../../src/core/card-defaults.ts'
import type { BranchIsolationSetting } from '../../src/core/branch-isolation.ts'
import { FakeCommandDispatcher, FakeHost } from './fake-host.ts'
import { createTestSandbox, type TestSandbox } from './sandbox.ts'
import { fixtureWorkspaces } from '../workspace-fixture.ts'

/**
 * The clock of a scenario.
 *
 * The board reads the wall clock in several places (the run's start, the
 * schedule's targets, the settle instants), so a scenario that wants a
 * schedule to fire must be able to MOVE the clock rather than wait for it.
 */
export class TestClock {
  private current: number

  constructor(start = 1_700_000_000_000) {
    this.current = start
  }

  /** The instant the board sees. */
  now = (): number => this.current

  /**
   * Move the clock forward.
   * @param ms - how many milliseconds pass.
   */
  advance(ms: number): void {
    this.current += ms
  }

  /**
   * Put the clock at an exact instant.
   * @param at - the instant the board sees from now on.
   */
  set(at: number): void {
    this.current = at
  }
}

/** One armed timer of the controllable timer face. */
export interface ArmedTimer {
  /** What the timer does when it fires. */
  callback: () => void
  /** How long the timer waited, in ms. */
  delay: number
}

/**
 * The board's timers, under the scenario's control.
 *
 * The board arms one repeating roster poll and one timer per due schedule.
 * A scenario fires them explicitly, so no test waits on wall-clock time.
 */
export class ControllableTimers implements HostTimerFace {
  /** Every repeating timer the board armed, oldest first. */
  readonly intervals: ArmedTimer[] = []
  /** Every one-shot timer the board armed, oldest first. */
  readonly timeouts: ArmedTimer[] = []

  timeout(callback: () => void, delay: number): () => void {
    const armed: ArmedTimer = { callback, delay }
    this.timeouts.push(armed)
    return () => {
      const index = this.timeouts.indexOf(armed)
      if (index >= 0) this.timeouts.splice(index, 1)
    }
  }

  interval(callback: () => void, delay: number): () => void {
    const armed: ArmedTimer = { callback, delay }
    this.intervals.push(armed)
    return () => {
      const index = this.intervals.indexOf(armed)
      if (index >= 0) this.intervals.splice(index, 1)
    }
  }

  /** The repeating timer the board armed last. */
  get lastInterval(): ArmedTimer | undefined {
    return this.intervals.at(-1)
  }

  /** The one-shot timer the board armed last. */
  get lastTimeout(): ArmedTimer | undefined {
    return this.timeouts.at(-1)
  }

  /** Fire the repeating timer once, the way a poll tick arrives. */
  fireInterval(): void {
    this.lastInterval?.callback()
  }

  /**
   * Fire the one-shot timer the board armed last, the way a due schedule fires.
   * @returns whether a timer was armed to fire.
   */
  fireTimeout(): boolean {
    const armed = this.timeouts.at(-1)
    if (armed === undefined) return false
    this.timeouts.splice(this.timeouts.length - 1, 1)
    armed.callback()
    return true
  }
}

/** How the board under test is set up. */
export interface BoardHarnessOptions {
  /** A readable label for the sandbox directory. */
  label?: string
  /** The clock the board and the fake host stamp their records with. */
  clock?: TestClock
  /** Agent presets the fake host serves. */
  presets?: string[]
  /** The workspace ids the deployment serves, newest first. */
  workspaces?: readonly string[]
  /** The permission baseline the confirmation gate compares against. */
  sessionDefaultPermission?: TaskPermission
  /** The deployment's subtask depth limit. */
  maxSubtaskDepth?: number
  /** The deployment's new-card defaults. */
  cardDefaults?: () => CardDefaults
  /** Whether the board's model-facing tools are registered. */
  reportTool?: boolean
  /** The branch-isolation setting in force. */
  branchIsolation?: () => BranchIsolationSetting
}

/**
 * The board under test.
 *
 * Every method is a thin, explicit step of a scenario: create a card, run it,
 * let the host answer, read the verdict. The scenario asserts on the card's
 * own state (`card(...)`), never on the board's internals.
 */
export class BoardHarness {
  /** The isolated environment the board's data lives in. */
  readonly sandbox: TestSandbox
  /** The scripted host the board talks to. */
  readonly host: FakeHost
  /** The commands the board dispatched into its sessions. */
  readonly commands: FakeCommandDispatcher
  /** The board's own ledger, inside the sandbox. */
  readonly ledger: HostTaskLedger
  /** The board under test. */
  readonly service: TasksFlowHostService
  /** The board's timers, under the scenario's control. */
  readonly timers: ControllableTimers
  /** The clock the board stamps its records with. */
  readonly clock: TestClock

  private requests = 0

  constructor(options: BoardHarnessOptions = {}) {
    this.sandbox = createTestSandbox({ label: options.label ?? 'board' })
    this.clock = options.clock ?? new TestClock()
    this.timers = new ControllableTimers()
    this.host = new FakeHost({ presets: options.presets ?? [], now: () => this.clock.now() })
    this.commands = new FakeCommandDispatcher()
    this.ledger = new HostTaskLedger(this.sandbox.ledgerDir, () => this.clock.now(), {
      sessionDefaultPermission: options.sessionDefaultPermission ?? 'read-only',
      ...(options.maxSubtaskDepth === undefined ? {} : { maxSubtaskDepth: options.maxSubtaskDepth }),
      ...(options.cardDefaults === undefined ? {} : { cardDefaults: options.cardDefaults }),
    })
    const workspaces = options.workspaces ?? ['workspace-under-test']
    this.service = new TasksFlowHostService(this.host.gateway, {
      ledger: this.ledger,
      timers: this.timers,
      now: () => this.clock.now(),
      commandDispatcher: this.commands,
      workspaceRegistry: fixtureWorkspaces(workspaces),
      sessionDefaultPermission: options.sessionDefaultPermission ?? 'read-only',
      ...(options.maxSubtaskDepth === undefined ? {} : { maxSubtaskDepth: options.maxSubtaskDepth }),
      ...(options.cardDefaults === undefined ? {} : { cardDefaults: options.cardDefaults }),
      ...(options.reportTool === undefined ? {} : { reportTool: () => options.reportTool === true }),
      ...(options.branchIsolation === undefined ? {} : { branchIsolation: options.branchIsolation }),
    })
    this.service.setConfiguration(true, false, 1)
    this.service.start()
  }

  /**
   * Apply one board action.
   * @param action - the action the operator performs.
   * @returns the snapshot the board answers with.
   */
  apply(action: TasksFlowAction): TasksFlowSnapshot {
    this.requests += 1
    const answer = this.service.apply('scenario-request-' + this.requests, action)
    if (answer instanceof Promise) throw new Error('the action unexpectedly answered asynchronously')
    return answer
  }

  /**
   * Create a card and return it as the board stored it.
   * @param input - what the card says; the id is minted here.
   * @returns the created card.
   */
  createCard(input: Partial<NewTaskInput> & { title: string }): TaskRecord {
    const id = 'card-' + crypto.randomUUID()
    this.apply({
      kind: 'create',
      id,
      input: {
        description: '',
        prompt: '',
        ...input,
      } as NewTaskInput,
    })
    const card = this.card(id)
    if (card === undefined) throw new Error('the created card ' + id + ' is missing from the board')
    return card
  }

  /**
   * The card as the board currently holds it.
   * @param taskId - the card id.
   * @returns the card, or undefined when the board holds no such card.
   */
  card(taskId: string): TaskRecord | undefined {
    return this.ledger.getTask(taskId)
  }

  /**
   * The column a card currently shows.
   * @param taskId - the card id.
   * @returns the card's status, or undefined when the board holds no such card.
   */
  status(taskId: string): TaskStatus | undefined {
    return this.card(taskId)?.status
  }

  /**
   * Let the launch chain finish.
   *
   * A run opens its session through a chain of promises; flushing the
   * microtask queue is enough for that chain and needs no timer.
   */
  async settle(): Promise<void> {
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
  }

  /**
   * Run one poll tick of the board: read the host roster and settle what it can.
   *
   * The scenario calls this after the host answered, which is how a real
   * board learns the verdict of a run.
   */
  async poll(): Promise<void> {
    this.timers.fireInterval()
    await this.settle()
  }

  /**
   * Answer the run of one card in the host and let the board read the verdict.
   * @param taskId - the card that is running.
   * @param outcome - how the turn ended.
   * @param options.text - the assistant's closing words.
   */
  async answer(taskId: string, outcome: 'completed' | 'error' | 'aborted', options: { text?: string } = {}): Promise<void> {
    const card = this.card(taskId)
    const execution = card?.executions.at(-1)
    if (execution?.sessionId === undefined) throw new Error('the card ' + taskId + ' has no session to answer')
    this.host.respond(execution.sessionId, outcome, options)
    await this.poll()
  }

  /** Release the board and remove the sandbox. */
  dispose(): void {
    this.service.dispose()
    this.sandbox.cleanup()
  }
}
