/**
 * Доктор тест-инфраструктуры на настоящей доске (design 2026-12-13 §4.5):
 * тик красной базовой ветки создаёт ровно одну bug-карту с тегом
 * `test-doctor`, здоровый тик не создаёт карты и оставляет запись,
 * выключенный ватспейс не получает таймера, а жизненный цикл Host
 * (start/dispose/setConfiguration) забирает и возвращает таймеры доктора.
 *
 * Доска настоящая (настоящий ledger, настоящий сервис), таймеры — подставные,
 * проб и прогон теста — подставные лица: здесь проверяется связка
 * «таймер -> вердикт -> карта -> дедупликация», а не git.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import type { TestInfraMode } from '../src/core/test-infra.ts'
import type { TestInfraProbeResult } from '../src/host/test-infra.ts'
import { nextRunAtMs, resolveHostTimeZone } from '../src/core/schedule.ts'
import { openTestDoctorBugCard, TEST_DOCTOR_TAG, type DoctorRunRecord } from '../src/core/test-doctor.ts'
import type { DoctorTestRun } from '../src/host/test-doctor.ts'
import type { TaskRecord } from '../src/core/tasks.ts'

const roots: string[] = []
/** 2023-11-15 03:00 UTC minus a little: the cron day the fixtures start on. */
const NOW = Date.UTC(2023, 10, 14, 22, 13, 20)

const READY: TestInfraProbeResult = {
  status: 'ready',
  passport: { command: 'node tests/run.js', reportPath: '.dsh-tasks-flow/report.json', timeoutMinutes: 5 },
}
const PASSED: DoctorTestRun = { outcome: 'passed', durationMs: 1000, outputTail: 'all green' }
const RED: DoctorTestRun = { outcome: 'failed', durationMs: 2000, outputTail: 'FAIL suite: two checks red' }

type GatewayRequest = { namespace: string; method: string; args: Record<string, unknown> }

function makeGateway(): TypertGateway {
  return {
    async invoke(request: GatewayRequest): Promise<unknown> {
      if (request.namespace === 'session' && request.method === 'list') return { items: [] }
      throw new Error('unexpected gateway call: ' + request.method)
    },
    async * stream(): AsyncIterable<unknown> {},
  } as unknown as TypertGateway
}

/** All armed timeouts stay visible; cancelling removes the entry. */
function timerCapture() {
  const armed: Array<{ callback: () => void; delay: number }> = []
  const timers = {
    timeout(callback: () => void, delay: number): () => void {
      const entry = { callback, delay }
      armed.push(entry)
      return () => {
        const index = armed.indexOf(entry)
        if (index >= 0) armed.splice(index, 1)
      }
    },
    interval(): () => void {
      return () => {}
    },
  }
  return { timers, armed }
}

function doctorHarness(options: {
  run?: () => DoctorTestRun | Promise<DoctorTestRun>
  probe?: () => TestInfraProbeResult
  modes?: () => Record<string, TestInfraMode>
  crons?: () => Record<string, string>
  enabled?: () => Record<string, boolean>
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-doctor-service-'))
  roots.push(directory)
  const ledger = new HostTaskLedger(directory, () => NOW)
  const capture = timerCapture()
  const runs: Array<{ workspaceId: string }> = []
  const registry = {
    list: () => [{ id: 'ws-1', path: 'C:/projects/widget', title: 'Widget', updatedAt: new Date(NOW).toISOString(), sessionIds: [] }],
  } as unknown as TasksFlowWorkspaceRegistry
  const service = new TasksFlowHostService(makeGateway(), {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    timers: capture.timers,
    now: () => NOW,
    workspaceRegistry: registry,
    testInfraModes: options.modes ?? (() => ({})),
    doctorCron: options.crons ?? (() => ({})),
    doctorEnabled: options.enabled ?? (() => ({})),
    testInfraProbe: options.probe ?? (() => READY),
    testDoctorRun: runOptions => {
      runs.push({ workspaceId: runOptions.workspaceId })
      return Promise.resolve(options.run === undefined ? PASSED : options.run())
    },
  })
  service.setConfiguration(true, false)
  service.start()
  async function fire(): Promise<void> {
    const entry = capture.armed.shift()
    entry?.callback()
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
  }
  function doctorCards(): TaskRecord[] {
    return ledger.allTasks().filter(task => (task.tags ?? []).some(tag => tag.name === TEST_DOCTOR_TAG))
  }
  return { service, ledger, capture, runs, fire, doctorCards }
}

afterEach(() => {
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true })
})

describe('test doctor on the board', () => {
  it('operator sees a red base tick create exactly one bug card and dedup the next tick', async () => {
    // Given a started board whose doctor follows the default cron
    const h = doctorHarness({ run: () => RED })
    expect(h.capture.armed).toHaveLength(1)
    // When the cron point fires and the base test is red
    await h.fire()
    // Then one open doctor bug card exists on the failing workspace
    expect(h.doctorCards()).toHaveLength(1)
    const card = h.doctorCards()[0] as TaskRecord
    expect(card.type).toBe('bug')
    expect(card.workspaceId).toBe('ws-1')
    expect(card.title.startsWith('Тест-доктор')).toBe(true)
    expect(card.description.includes('FAIL suite: two checks red')).toBe(true)
    expect(card.prompt.startsWith('Repair the project test infrastructure')).toBe(true)
    expect(openTestDoctorBugCard(h.ledger.allTasks(), 'ws-1')?.title).toBe(card.title)
    // And the next tick finds the card open and creates no second one
    await h.fire()
    expect(h.doctorCards()).toHaveLength(1)
    expect(h.runs).toHaveLength(2)
    h.service.dispose()
  })

  it('operator sees a healthy tick leave no card and record the result', async () => {
    // Given a doctor whose base test passes
    const h = doctorHarness({ run: () => PASSED })
    // When the cron point fires
    await h.fire()
    // Then no card exists and the status carries the healthy record
    expect(h.doctorCards()).toHaveLength(0)
    const status = h.service.testDoctorStatus('ws-1')
    expect(status.enabled).toBe(true)
    expect((status.last as DoctorRunRecord).outcome).toBe('passed')
    expect(status.last?.outputTail).toBe('all green')
    // The tick re-armed for the next day before anything else.
    expect(h.capture.armed).toHaveLength(1)
    h.service.dispose()
  })

  it('operator sees a workspace with the test infrastructure off get no timer at all', () => {
    // Given the `off` mode for the workspace
    const h = doctorHarness({ modes: () => ({ 'ws-1': 'off' }) })
    // When the board is up
    // Then the doctor armed nothing and reports itself inactive
    expect(h.capture.armed).toHaveLength(0)
    expect(h.service.testDoctorStatus('ws-1').enabled).toBe(false)
    h.service.dispose()
  })

  it('operator see an explicit disable flag silence one workspace only', () => {
    // Given the flag set false while the mode stays auto
    // When the board comes up
    // Then the doctor armed nothing and reports itself inactive
    const h = doctorHarness({ enabled: () => ({ 'ws-1': false }) })
    expect(h.capture.armed).toHaveLength(0)
    expect(h.service.testDoctorStatus('ws-1').enabled).toBe(false)
    h.service.dispose()
  })

  it('operator see a missing passport carded without ever running a command', async () => {
    // Given a probe that finds no passport on the base branch
    const h = doctorHarness({ probe: () => ({ status: 'missing', reason: 'no .dsh-tasks-flow/test.json' }) })
    // When the cron point fires
    await h.fire()
    // Then the bug card names the missing infrastructure, and no test ran
    expect(h.runs).toHaveLength(0)
    expect(h.doctorCards()).toHaveLength(1)
    const record = h.service.testDoctorStatus('ws-1').last as DoctorRunRecord
    expect(record.outcome).toBe('missing')
    h.service.dispose()
  })

  it('operator sees the board switch and the Host disposal take the doctor timer with them', async () => {
    // Given a running board with the doctor armed
    const h = doctorHarness({ run: async () => await Promise.resolve(RED) })
    expect(h.capture.armed).toHaveLength(1)
    // When the board master switch goes off
    h.service.setConfiguration(false, false)
    // Then no timer survives
    expect(h.capture.armed).toHaveLength(0)
    // And when the board comes back
    h.service.setConfiguration(true, false)
    expect(h.capture.armed).toHaveLength(1)
    // And disposal clears every remaining doctor timer
    h.service.dispose()
    expect(h.capture.armed).toHaveLength(0)
  })

  it('operator sees a config edit re-arm the doctor at the new cron point', () => {
    // Given the default daily cron
    let cron = '0 3 * * *'
    const h = doctorHarness({ crons: () => ({ 'ws-1': cron }) })
    const before = h.service.testDoctorStatus('ws-1').nextRunAt
    // When the operator edits the cron and the deployment refreshes the doctor
    cron = '30 6 * * *'
    h.service.refreshTestDoctor()
    // Then the armed point moved to the expression's next instant
    const after = h.service.testDoctorStatus('ws-1').nextRunAt
    expect(after).toBe(nextRunAtMs('30 6 * * *', NOW, resolveHostTimeZone()))
    expect(after).not.toBe(before)
    h.service.dispose()
  })
})
