/**
 * The test doctor: the host-side cron that keeps the BASE branch honest
 * (design `docs/design/2026-12-13-test-infrastructure-bootstrap.md`, §4.5).
 *
 * Once per cron point and workspace the board:
 *
 * - probes the passport from the base branch (the T1 probe — never the working
 *   copy, so a tampered checkout cannot redirect the verdict);
 * - on `ready`, runs the FULL test command in a temporary detached checkout of
 *   the base branch, under the passport's timeout, and reads the JSON report
 *   per the auto-verification contract (red = at least one failed check);
 * - a broken base (red report, `no-report` — the command could not start —
 *   `timeout`, `missing` or `broken` passport) produces ONE bug card, and none
 *   while a doctor card for the workspace is still open (dedup by the
 *   `test-doctor` marker);
 * - every tick records `lastDoctorResult` for the project settings surface; a
 *   healthy tick creates no card.
 *
 * The doctor is host-side and costs zero tokens: the model is never called, a
 * human starts the bug card. It never blocks card launches and never touches
 * the operator's working copy. Timers start and stop with the Host and are
 * re-armed from Config after a restart; an unfinished run is NOT guessed at
 * (the same rule as `reconcileTestPhase`) — nothing is resumed, the next tick
 * starts fresh.
 *
 * The pure rules (cron resolution, activation, failure classes, dedup, the
 * brief) live in `core/test-doctor.ts`; this module owns the timer mechanics
 * and the git/spawn side, both behind injectable faces.
 */
import {
  isDoctorFailureOutcome,
  type DoctorOutcome,
  type DoctorRunRecord,
} from '../core/test-doctor.ts'
import { nextRunAtMs, resolveHostTimeZone } from '../core/schedule.ts'
import type { TestPassport } from '../core/test-passport.ts'
import type { TestInfraProbeResult } from './test-infra.ts'
import { runTestScript, resolveTestSettings, type BoardTestSettings, type TestScriptRun } from './test-runner.ts'
import { createBaseTestCheckout, removeTestCheckout } from './branch-isolation.ts'
import type { GitRunner } from './git-branch.ts'
import type { HostTimerFace } from '../host-service.ts'

/**
 * The largest delay `setTimeout` still fires; a cron point further away is
 * re-armed in segments, exactly as the card scheduler does.
 */
const MAX_TIMER_DELAY_MS = 2_147_483_647

/** A workspace the doctor can check. */
export interface DoctorWorkspace {
  /** The board's workspace id — the key of every doctor setting. */
  id: string
  /** The workspace directory, when the deployment can name one. */
  path: string
}

/** What one full doctor run of the base produced. */
export interface DoctorTestRun extends TestScriptRun {
  /** The command that ran, when one was resolved. */
  command?: string
}

/** Everything the doctor takes from the outside, as faces. */
export interface TestDoctorFaces {
  /** The live workspace registry, read at every arm so edits apply directly. */
  workspaces: () => readonly DoctorWorkspace[]
  /** Whether the doctor runs for the workspace at all (mode off is the master switch). */
  isEnabled: (workspaceId: string) => boolean
  /** The cron of the workspace, already validated by the core resolver. */
  cronOf: (workspaceId: string) => string
  /** The passport probe of the base branch; undefined means no answer. */
  probe: (workspacePath: string) => TestInfraProbeResult | undefined | Promise<TestInfraProbeResult | undefined>
  /** The full test run on the base checkout. */
  run: (options: { workspacePath: string; passport: TestPassport; workspaceId: string }) => Promise<DoctorTestRun>
  /** The dedup: whether the workspace already holds an open doctor card. */
  hasOpenDoctorCard: (workspaceId: string) => boolean
  /** Create the bug card for a broken base (the create-bug mechanics on the host side). */
  reportFailure: (workspaceId: string, record: DoctorRunRecord) => void
  /** Store the tick's result for the project settings surface. */
  onResult: (workspaceId: string, record: DoctorRunRecord) => void
  /** The Host timer face; the doctor never touches the real timers directly. */
  timers: HostTimerFace
  /** The board clock. */
  now: () => number
  /** The zone cron wall clocks are read in — the board's zone like card schedules. */
  timeZone?: () => string
  /** Where the doctor narrates its own faults. */
  log?: (message: string) => void
}

function outcomeOfRun(run: DoctorTestRun): DoctorOutcome {
  if (run.outcome === 'passed' || run.outcome === 'failed' || run.outcome === 'no-report' || run.outcome === 'timeout') {
    return run.outcome
  }
  // A ready passport always names a command; `not-configured` here means the
  // doctor itself was fed a shape it cannot run — its fault, not the project's.
  return 'error'
}

/**
 * The test doctor. The class owns only timers and one run at a time per
 * workspace; every decision it delegates to the pure core module or a face.
 */
export class TestDoctor {
  private readonly faces: TestDoctorFaces
  private started = false
  private readonly armed = new Map<string, () => void>()
  private readonly targets = new Map<string, number>()
  private readonly running = new Set<string>()
  private readonly idleWaiters: (() => void)[] = []

  constructor(faces: TestDoctorFaces) {
    this.faces = faces
  }

  /** Start with the Host: arm every enabled workspace from the current config. */
  start(): void {
    this.started = true
    this.armAll()
  }

  /** Stop with the Host: no timer survives, nothing is guessed at later. */
  stop(): void {
    this.started = false
    this.clearAll()
  }

  /** Re-read the config: workspaces added or removed, crons or flags changed. */
  refresh(): void {
    this.clearAll()
    if (this.started) this.armAll()
  }

  /** Whether the doctor currently holds a timer for the workspace. */
  isArmed(workspaceId: string): boolean {
    return this.armed.has(workspaceId)
  }

  /** The cron point the armed timer waits for, when there is one. */
  nextRunAt(workspaceId: string): number | undefined {
    return this.targets.get(workspaceId)
  }

  /** Resolve once no workspace is mid-run; the deterministic wait for tests. */
  whenIdle(): Promise<void> {
    if (this.running.size === 0) return Promise.resolve()
    return new Promise<void>(resolve => { this.idleWaiters.push(resolve) })
  }

  /** Run one check NOW, outside the cron, and pass it through the same rules. */
  async checkNow(workspaceId: string): Promise<DoctorRunRecord | undefined> {
    return await this.inspectOnce(workspaceId)
  }

  private armAll(): void {
    for (const workspace of this.faces.workspaces()) this.arm(workspace.id)
  }

  private clearAll(): void {
    for (const cancel of this.armed.values()) cancel()
    this.armed.clear()
    this.targets.clear()
  }

  private clear(workspaceId: string): void {
    this.armed.get(workspaceId)?.()
    this.armed.delete(workspaceId)
    this.targets.delete(workspaceId)
  }

  /**
   * Arm one workspace at its next cron point. A tick that came and went while
   * the Host was down is skipped, never replayed (the same recovery rule as
   * card schedules); an expression that yields no instant leaves no timer.
   * `notBefore` keeps a re-arm right on a fired instant from aiming at that
   * same instant again, which would spin the timer with zero delay.
   */
  private arm(workspaceId: string, notBefore?: number): void {
    this.clear(workspaceId)
    if (!this.started) return
    if (!this.faces.isEnabled(workspaceId)) return
    const zone = this.faces.timeZone?.() ?? resolveHostTimeZone()
    const base = Math.max(this.faces.now(), notBefore ?? this.faces.now())
    const target = nextRunAtMs(this.faces.cronOf(workspaceId), base, zone)
    if (target === undefined) {
      this.faces.log?.(`test doctor: cron does not resolve for workspace ${workspaceId}, no check armed`)
      return
    }
    const delay = Math.max(0, Math.min(target - this.faces.now(), MAX_TIMER_DELAY_MS))
    this.targets.set(workspaceId, target)
    this.armed.set(workspaceId, this.faces.timers.timeout(() => {
      const firedTarget = this.targets.get(workspaceId)
      this.armed.delete(workspaceId)
      this.targets.delete(workspaceId)
      void this.tick(workspaceId, firedTarget)
    }, delay))
  }

  /**
   * One cron tick: re-arm first so the cadence never stalls behind a long run,
   * then run — or skip, because runs never overlap and never stack up.
   */
  private async tick(workspaceId: string, firedTarget?: number): Promise<void> {
    if (!this.started) return
    this.arm(workspaceId, firedTarget === undefined ? undefined : firedTarget + 1)
    if (this.running.has(workspaceId)) {
      this.faces.log?.(`test doctor: the check of ${workspaceId} is still running, the tick is skipped`)
      return
    }
    await this.inspectOnce(workspaceId, true)
  }

  private async inspectOnce(workspaceId: string, fromTick = false): Promise<DoctorRunRecord | undefined> {
    if (this.running.has(workspaceId)) return undefined
    // A run the Host sat through while it was being stopped writes nothing:
    // an unfinished run is never guessed at, the next tick starts fresh.
    const startedForRun = this.started
    this.running.add(workspaceId)
    try {
      const record = await this.inspect(workspaceId, fromTick)
      if (record === undefined || (startedForRun && !this.started)) return record
      this.faces.onResult(workspaceId, record)
      if (isDoctorFailureOutcome(record.outcome) && !this.faces.hasOpenDoctorCard(workspaceId)) {
        this.faces.reportFailure(workspaceId, record)
      }
      return record
    } catch (error) {
      // The doctor's own fault is recorded, never carded: a crash inside the
      // check says nothing about the project's base branch.
      const record: DoctorRunRecord = {
        ranAt: this.faces.now(),
        outcome: 'error',
        reason: error instanceof Error ? error.message : String(error),
      }
      if (this.started || !startedForRun) this.faces.onResult(workspaceId, record)
      this.faces.log?.(`test doctor: the check of ${workspaceId} failed: ${record.reason}`)
      return record
    } finally {
      this.running.delete(workspaceId)
      while (this.running.size === 0 && this.idleWaiters.length > 0) this.idleWaiters.shift()?.()
    }
  }

  private async inspect(workspaceId: string, fromTick: boolean): Promise<DoctorRunRecord | undefined> {
    const workspace = this.faces.workspaces().find(entry => entry.id === workspaceId)
    if (workspace === undefined || workspace.path.trim() === '') {
      if (fromTick) this.faces.log?.(`test doctor: workspace ${workspaceId} is gone, the tick is dropped`)
      return undefined
    }
    const ranAt = this.faces.now()
    const probe = await this.faces.probe(workspace.path)
    if (probe === undefined) {
      this.faces.log?.(`test doctor: the probe did not answer for ${workspaceId}`)
      return undefined
    }
    if (probe.status === 'ready') {
      if (probe.passport === undefined) {
        // A ready verdict without a passport is a face that contradicts its
        // own contract: the doctor's fault, not the project's.
        return { ranAt, outcome: 'error', reason: 'the probe answered ready without a passport' }
      }
      const run = await this.faces.run({ workspacePath: workspace.path, passport: probe.passport, workspaceId })
      const outcome = outcomeOfRun(run)
      return {
        ranAt,
        outcome,
        ...(run.command === undefined || run.command.trim() === '' ? {} : { command: run.command }),
        ...(run.error === undefined ? {} : { reason: run.error }),
        ...(run.checks === undefined ? {} : { checks: run.checks }),
        ...(run.outputTail === undefined || run.outputTail === '' ? {} : { outputTail: run.outputTail }),
      }
    }
    return {
      ranAt,
      outcome: probe.status,
      ...(probe.reason === undefined ? {} : { reason: probe.reason }),
    }
  }
}

/**
 * Run the project's full test of the base branch, in a checkout of its own.
 *
 * The production implementation of the doctor's run face: the checkout is
 * detached at the base branch tip, the passport's settings decide command,
 * report path and timeout, and the checkout is removed whatever the run ended
 * with. The operator's working copy is never a directory the run sees.
 *
 * @param options - the git runner, the workspace, the passport the probe read,
 *   the board fallback settings, the configured base branch, the checkout name.
 * @returns what the run produced; a checkout that could not open reads as a
 *   command that could not start.
 */
export async function runDoctorBaseTest(options: {
  git: GitRunner
  workspacePath: string
  passport: TestPassport
  name: string
  baseBranch?: string
  board?: Partial<BoardTestSettings>
  now?: () => number
}): Promise<DoctorTestRun> {
  const settings = resolveTestSettings(options.board, options.passport)
  const checkout = createBaseTestCheckout(options.git, options.workspacePath, {
    name: options.name,
    baseBranch: options.baseBranch,
  })
  if ('error' in checkout) {
    return { outcome: 'no-report', durationMs: 0, error: checkout.error, command: settings.command }
  }
  try {
    const run = await runTestScript({
      command: settings.command,
      cwd: checkout.path,
      reportPath: settings.reportPath,
      timeoutMs: settings.timeoutMinutes * 60_000,
      now: options.now,
    })
    return { ...run, command: settings.command }
  } finally {
    removeTestCheckout(options.git, checkout.repositoryRoot, checkout.path)
  }
}
