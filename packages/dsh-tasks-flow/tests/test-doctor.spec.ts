/**
 * The test doctor's timer mechanics and its real base-branch run.
 *
 * The unit half drives TestDoctor through injectable faces and controllable
 * timers; the repository half checks out the base branch in a real git repo,
 * runs the passport's command there, and asserts the operator's working copy
 * never feels it.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TestDoctor, runDoctorBaseTest, type DoctorTestRun, type TestDoctorFaces } from '../src/host/test-doctor.ts'
import { createBaseTestCheckout, removeTestCheckout } from '../src/host/branch-isolation.ts'
import type { TestInfraProbeResult } from '../src/host/test-infra.ts'
import { DEFAULT_DOCTOR_CRON, type DoctorRunRecord } from '../src/core/test-doctor.ts'
import { TestClock, ControllableTimers } from './harness/clock.ts'
import { createScenarioRepository, REPOSITORY_TEST_TIMEOUT_MS, type ScenarioRepository } from './harness/repository.ts'

const START = Date.UTC(2023, 10, 14, 22, 13, 20)
const PASSED: DoctorTestRun = { outcome: 'passed', durationMs: 100, checks: [{ name: 'unit', status: 'passed' }] }
const RED: DoctorTestRun = {
  outcome: 'failed', durationMs: 120, command: 'pnpm test',
  checks: [{ name: 'unit', status: 'failed', message: '2 failed' }], outputTail: 'FAIL unit',
}
const TIMEOUT: DoctorTestRun = { outcome: 'timeout', durationMs: 60_000, error: 'ran past its timeout', outputTail: 'hang' }
const NO_REPORT: DoctorTestRun = { outcome: 'no-report', durationMs: 5, error: 'spawn failed', outputTail: 'boom' }
const READY: TestInfraProbeResult = { status: 'ready', passport: { command: 'pnpm test', reportPath: 'report.json', timeoutMinutes: 10 } }

interface DoctorHarnessOptions {
  workspaces?: { id: string; path: string }[]
  disabled?: string[]
  cron?: () => string
  probe?: (path: string) => TestInfraProbeResult | undefined
  run?: () => Promise<DoctorTestRun>
  openCard?: boolean
}

function doctorHarness(options: DoctorHarnessOptions = {}) {
  const clock = new TestClock(START)
  const timers = new ControllableTimers()
  const results: { id: string; record: DoctorRunRecord }[] = []
  const reports: { id: string; record: DoctorRunRecord }[] = []
  const probes: string[] = []
  const runs: string[] = []
  const logs: string[] = []
  const faces: TestDoctorFaces = {
    workspaces: () => options.workspaces ?? [{ id: 'ws-1', path: 'C:/repo' }, { id: 'ws-2', path: 'C:/other' }],
    isEnabled: id => !(options.disabled ?? []).includes(id),
    cronOf: options.cron ?? (() => DEFAULT_DOCTOR_CRON),
    probe: path => {
      probes.push(path)
      return options.probe === undefined ? READY : options.probe(path)
    },
    run: async ({ workspacePath }) => {
      runs.push(workspacePath)
      return options.run === undefined ? RED : await options.run()
    },
    hasOpenDoctorCard: () => options.openCard ?? false,
    reportFailure: (id, record) => reports.push({ id, record }),
    onResult: (id, record) => results.push({ id, record }),
    timers,
    now: clock.now,
    timeZone: () => 'UTC',
    log: message => logs.push(message),
  }
  const doctor = new TestDoctor(faces)
  /** Fire the oldest armed timer the way a due cron point arrives. */
  function fire(): void {
    const armed = timers.timeouts.shift()
    if (armed === undefined) throw new Error('no doctor timer is armed')
    armed.callback()
  }
  async function settle(): Promise<void> {
    await doctor.whenIdle()
  }
  /** Let the queued microtasks of a fired tick reach the async faces. */
  async function flush(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
  }
  return { doctor, clock, timers, results, reports, probes, runs, logs, fire, settle, flush }
}

describe('doctor timers', () => {
  it('operator sees every enabled workspace armed at its next cron instant on start', () => {
    // Given a doctor that starts with two workspaces and one of them disabled
    const h = doctorHarness({ disabled: ['ws-2'] })
    // When the doctor starts
    h.doctor.start()
    // Then only the enabled workspace holds a timer, aimed at 03:00 UTC next day
    expect(h.timers.timeouts).toHaveLength(1)
    const expected = Date.UTC(2023, 10, 15, 3, 0, 0)
    expect(h.doctor.nextRunAt('ws-1')).toBe(expected)
    expect(h.timers.timeouts[0]?.delay).toBe(expected - START)
    expect(h.doctor.nextRunAt('ws-2')).toBeUndefined()
    h.doctor.stop()
  })

  it('operator sees the off infrastructure workspace get no timer at all', () => {
    // Given every workspace silenced through the master switch
    const h = doctorHarness({ disabled: ['ws-1', 'ws-2'] })
    h.doctor.start()
    // When time is asked for a tick
    // Then there is no timer to fire and nothing has run
    expect(h.timers.timeouts).toHaveLength(0)
    expect(h.runs).toHaveLength(0)
    h.doctor.stop()
  })

  it('operator sees a tick re-arm the next cron point before the run finishes', async () => {
    // Given a run that only ends when the test lets it
    let finish: (run: DoctorTestRun) => void = () => {}
    const h = doctorHarness({
      workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
      run: () => new Promise<DoctorTestRun>(resolve => {
        finish = resolve
      }),
    })
    h.doctor.start()
    // When the cron point fires while the run is still going
    h.fire()
    // Then the cadence moved on to the next point without waiting for the run
    expect(h.doctor.nextRunAt('ws-1')).toBe(Date.UTC(2023, 10, 16, 3, 0, 0))
    expect(h.timers.timeouts).toHaveLength(1)
    // And when the run finally ends its result lands exactly once
    await h.flush()
    finish(PASSED)
    await h.settle()
    expect(h.results).toHaveLength(1)
    h.doctor.stop()
  })

  it('operator sees a second tick during a long run skip instead of stacking', async () => {
    // Given a run that does not finish until the test says so
    let finish: (run: DoctorTestRun) => void = () => {}
    const h = doctorHarness({
      workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
      run: () => new Promise<DoctorTestRun>(resolve => {
        finish = resolve
      }),
    })
    h.doctor.start()
    // When two cron ticks arrive while the first run is still going
    h.fire()
    await h.flush()
    h.fire()
    await h.flush()
    // Then the command started once, and the second tick only re-armed
    expect(h.runs).toEqual(['C:/repo'])
    expect(h.timers.timeouts).toHaveLength(1)
    expect(h.logs.some(line => line.includes('skipped'))).toBe(true)
    finish(PASSED)
    await h.settle()
    h.doctor.stop()
  })

  it('operator sees a config edit re-arm the workspace through refresh', () => {
    // Given a doctor armed on the old cron
    let cron = DEFAULT_DOCTOR_CRON
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], cron: () => cron })
    h.doctor.start()
    const first = h.doctor.nextRunAt('ws-1')
    // When the operator changes the cron and the config refreshes
    cron = '30 6 * * *'
    h.doctor.refresh()
    // Then the single timer now waits on the new wall-clock point
    expect(h.timers.timeouts).toHaveLength(1)
    expect(h.doctor.nextRunAt('ws-1')).toBe(Date.UTC(2023, 10, 15, 6, 30, 0))
    expect(h.doctor.nextRunAt('ws-1')).not.toBe(first)
    h.doctor.stop()
  })
})

describe('doctor verdicts', () => {
  async function tickResult(run: DoctorTestRun): Promise<DoctorRunRecord> {
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], run: () => Promise.resolve(run) })
    h.doctor.start()
    h.fire()
    await h.settle()
    const record = h.results[0]?.record
    if (record === undefined) throw new Error('the tick recorded no result')
    h.doctor.stop()
    return record
  }

  it('operator sees a red base report produce exactly one bug card', async () => {
    // Given a doctor whose tick ends on a red report
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }] })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then the tick is reported once, verbatim, and stored as the last result
    const expected = { id: 'ws-1', record: { ranAt: START, outcome: 'failed' as const, command: 'pnpm test', checks: RED.checks, outputTail: 'FAIL unit' } }
    expect(h.reports).toEqual([expected])
    expect(h.results).toEqual([expected])
    h.doctor.stop()
  })

  it('operator sees the second red tick reuse the open doctor card instead of creating another', async () => {
    // Given a workspace whose doctor card from an earlier tick is still open
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], openCard: true })
    h.doctor.start()
    // When two more red ticks fire
    h.fire()
    await h.settle()
    h.fire()
    await h.settle()
    // Then no second card is requested, and both results are still recorded
    expect(h.reports).toHaveLength(0)
    expect(h.results).toHaveLength(2)
    h.doctor.stop()
  })

  it('operator sees a healthy tick store the result and create no card', async () => {
    // Given a base whose full test passes
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], run: () => Promise.resolve(PASSED) })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then the board keeps the passed record and asks for no card
    expect(h.reports).toHaveLength(0)
    expect(h.results[0]?.record).toStrictEqual({ ranAt: START, outcome: 'passed', checks: [{ name: 'unit', status: 'passed' }] })
    h.doctor.stop()
  })

  it('operator sees timeout and a command that could not start fail the base', async () => {
    // Given runs that never produced a verdict of their own
    // When each such tick records its outcome
    // Then the base reads as a failure with the run's own reason and tail
    expect(await tickResult(TIMEOUT)).toStrictEqual({ ranAt: START, outcome: 'timeout', reason: 'ran past its timeout', outputTail: 'hang' })
    expect(await tickResult(NO_REPORT)).toStrictEqual({ ranAt: START, outcome: 'no-report', reason: 'spawn failed', outputTail: 'boom' })
  })

  it('operator sees a missing or broken passport fail the base without ever running a command', async () => {
    // Given probes that refuse the base for two different reasons
    for (const status of ['missing', 'broken'] as const) {
      const h = doctorHarness({
        workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
        probe: () => ({ status, reason: `the passport is ${status}` }),
      })
      h.doctor.start()
      // When the cron point fires
      h.fire()
      await h.settle()
      // Then the verdict names the passport state, cards it, and ran nothing
      expect(h.results[0]?.record).toStrictEqual({ ranAt: START, outcome: status, reason: `the passport is ${status}` })
      expect(h.reports).toHaveLength(1)
      expect(h.runs).toHaveLength(0)
      h.doctor.stop()
    }
  })

  it('operator sees a workspace without code stay silent: no card, but a recorded verdict', async () => {
    // Given a probe that found nothing to test
    const h = doctorHarness({
      workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
      probe: () => ({ status: 'no-code', reason: 'no code here' }),
    })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then the result is stored and no bug card is requested
    expect(h.results[0]?.record.outcome).toBe('no-code')
    expect(h.reports).toHaveLength(0)
    h.doctor.stop()
  })

  it('operator sees a doctor fault recorded as its own outcome and never carded', async () => {
    // Given a run face that dies inside the doctor
    const h = doctorHarness({
      workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
      run: () => Promise.reject(new Error('checkout exploded')),
    })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then the board records the fault, asks for no card, and logs the cause
    expect(h.results[0]?.record).toStrictEqual({ ranAt: START, outcome: 'error', reason: 'checkout exploded' })
    expect(h.reports).toHaveLength(0)
    expect(h.logs.some(line => line.includes('checkout exploded'))).toBe(true)
    h.doctor.stop()
  })

  it('operator sees a probe that did not answer leave no result at all', async () => {
    // Given a probe face that cannot say anything about the workspace
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], probe: () => undefined })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then nothing was recorded, carded, or run
    expect(h.results).toHaveLength(0)
    expect(h.reports).toHaveLength(0)
    expect(h.runs).toHaveLength(0)
    h.doctor.stop()
  })

  it('operator sees a probe contradicting its own answer kept as the doctor fault', async () => {
    // Given a probe that says ready but names no passport
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }], probe: () => ({ status: 'ready' }) })
    h.doctor.start()
    // When the cron point fires
    h.fire()
    await h.settle()
    // Then the fault is recorded and no run and no card came of it
    expect(h.results[0]?.record.outcome).toBe('error')
    expect(h.reports).toHaveLength(0)
    expect(h.runs).toHaveLength(0)
    h.doctor.stop()
  })

  it('operator sees checkNow run the same pipeline outside the cron', async () => {
    // Given an idle doctor with no timer armed
    const h = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }] })
    // When a check is requested on the spot
    const record = await h.doctor.checkNow('ws-1')
    // Then the result went through storing and reporting exactly once
    expect(record?.outcome).toBe('failed')
    expect(h.results).toHaveLength(1)
    expect(h.reports).toHaveLength(1)
    h.doctor.stop()
  })
})

describe('doctor restart', () => {
  it('operator sees timers come back from config after a restart, and an unfinished run guessed at nothing', async () => {
    // Given a doctor mid-run when the Host goes down
    let finish: (run: DoctorTestRun) => void = () => {}
    const h = doctorHarness({
      workspaces: [{ id: 'ws-1', path: 'C:/repo' }],
      run: () => new Promise<DoctorTestRun>(resolve => {
        finish = resolve
      }),
    })
    h.doctor.start()
    h.fire()
    await h.flush()
    // When the Host stops before the run ends
    h.doctor.stop()
    finish(RED)
    await h.settle()
    // Then the interrupted run wrote no result and asked for no card
    expect(h.results).toHaveLength(0)
    expect(h.reports).toHaveLength(0)
    expect(h.timers.timeouts).toHaveLength(0)
    // And a new doctor starts fresh from the config, at the next point
    const restarted = doctorHarness({ workspaces: [{ id: 'ws-1', path: 'C:/repo' }] })
    restarted.doctor.start()
    expect(restarted.timers.timeouts).toHaveLength(1)
    expect(restarted.results).toHaveLength(0)
    expect(restarted.reports).toHaveLength(0)
    expect(restarted.doctor.nextRunAt('ws-1')).toBe(Date.UTC(2023, 10, 15, 3, 0, 0))
    restarted.doctor.stop()
  })

  it('operator sees stop cancel every armed timer', () => {
    // Given a doctor holding two timers
    const h = doctorHarness()
    h.doctor.start()
    expect(h.timers.timeouts).toHaveLength(2)
    // When the Host stops
    h.doctor.stop()
    // Then no timer is left to fire
    expect(h.timers.timeouts).toHaveLength(0)
    expect(h.doctor.isArmed('ws-1')).toBe(false)
  })
})

describe('doctor base checkout and full run (real git)', () => {
  let repository: ScenarioRepository | undefined
  afterEach(() => {
    repository?.cleanup()
    repository = undefined
  })

  function repoWithPassport(verdict: 'pass' | 'fail' | 'silent'): ScenarioRepository {
    const scenario = createScenarioRepository()
    repository = scenario
    scenario.writeFile(scenario.repo, 'scripts/board-test.mjs', [
      'import { writeFileSync } from "node:fs"',
      'const mode = process.argv[2]',
      'if (mode === "silent") process.exit(0)',
      'const checks = mode === "fail"',
      '  ? [{ name: "unit", status: "failed", message: "1 failed" }]',
      '  : [{ name: "unit", status: "passed" }]',
      'writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks }))',
      'process.exit(mode === "fail" ? 1 : 0)',
      '',
    ].join('\n'))
    scenario.writeFile(scenario.repo, '.dsh-tasks-flow/test.json', JSON.stringify({
      command: 'node scripts/board-test.mjs __VERDICT__',
      reportPath: '.dsh-tasks-flow/board-report.json',
      timeoutMinutes: 2,
    }).replace('__VERDICT__', verdict))
    scenario.commitAll(scenario.repo, 'test infrastructure')
    return scenario
  }

  it('operator sees the base checkout open detached at the base branch and close again', { timeout: REPOSITORY_TEST_TIMEOUT_MS }, () => {
    // Given a repository whose base carries a passport
    const scenario = repoWithPassport('pass')
    // When the doctor opens its base checkout
    const checkout = createBaseTestCheckout(scenario.git, scenario.repo, { name: 'doctor-ws', baseBranch: 'main' })
    // Then the checkout holds the base commit, not the working copy
    if ('error' in checkout) throw new Error(`checkout failed: ${checkout.error}`)
    expect(existsSync(join(checkout.path, '.dsh-tasks-flow', 'test.json'))).toBe(true)
    expect(checkout.commit).toBe(scenario.git(scenario.repo, ['rev-parse', 'main']).stdout.trim())
    // And closing removes it again
    removeTestCheckout(scenario.git, checkout.repositoryRoot, checkout.path)
    expect(existsSync(checkout.path)).toBe(false)
  })

  it('operator sees a tampered working-copy passport ignored: the base command runs', { timeout: REPOSITORY_TEST_TIMEOUT_MS }, async () => {
    // Given a base whose test passes and a working copy whose passport was
    // silently rewritten to a command that could not start
    const scenario = repoWithPassport('pass')
    scenario.writeFile(scenario.repo, '.dsh-tasks-flow/test.json', JSON.stringify({
      command: 'node scripts/no-such-file.mjs', reportPath: 'x.json',
    }))
    // When the doctor runs the full test of the base
    const run = await runDoctorBaseTest({
      git: scenario.git, workspacePath: scenario.repo, name: 'doctor-ws', baseBranch: 'main',
      passport: JSON.parse(scenario.readOn('main', '.dsh-tasks-flow/test.json') as string),
    })
    // Then the verdict comes from the BASE tree's command, and the checkout is gone
    expect(run.outcome).toBe('passed')
    expect(run.command).toContain('board-test.mjs pass')
    expect(existsSync(join(scenario.repo, '.dsh-tasks-flow', 'worktrees', 'doctor-ws'))).toBe(false)
  })

  it('operator sees a failing base test come back red with its report', { timeout: REPOSITORY_TEST_TIMEOUT_MS }, async () => {
    // Given a base whose passport command fails and writes a red report
    const scenario = repoWithPassport('fail')
    const passport = JSON.parse(scenario.readOn('main', '.dsh-tasks-flow/test.json') as string)
    // When the doctor runs it in the base checkout
    const run = await runDoctorBaseTest({
      git: scenario.git, workspacePath: scenario.repo, name: 'doctor-ws', baseBranch: 'main', passport,
    })
    // Then the report is read back red and no leftovers stay in the repository
    expect(run.outcome).toBe('failed')
    expect(run.checks).toStrictEqual([{ name: 'unit', status: 'failed', message: '1 failed' }])
    expect(existsSync(join(scenario.repo, '.dsh-tasks-flow', 'worktrees', 'doctor-ws'))).toBe(false)
    // And the operator's status shows nothing of the run
    expect(scenario.git(scenario.repo, ['status', '--porcelain']).stdout.trim()).toBe('')
  })

  it('operator sees a silent command read as no report and a missing base as a refusal', { timeout: REPOSITORY_TEST_TIMEOUT_MS }, async () => {
    // Given a base whose command exits without writing the report
    const scenario = repoWithPassport('silent')
    const passport = JSON.parse(scenario.readOn('main', '.dsh-tasks-flow/test.json') as string)
    // When the doctor runs it
    const run = await runDoctorBaseTest({
      git: scenario.git, workspacePath: scenario.repo, name: 'doctor-ws', baseBranch: 'main', passport,
    })
    // Then it is the class «command produced nothing»
    expect(run.outcome).toBe('no-report')
    // And a workspace without the named base branch gets an explanation, not a crash
    const missing = createBaseTestCheckout(scenario.git, scenario.repo, { name: 'doctor-x', baseBranch: 'nope' })
    expect('error' in missing).toBe(true)
  })
})
