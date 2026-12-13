// @vitest-environment jsdom
/**
 * The test-infrastructure surface an operator meets (task T4): the marks a
 * waiting / bootstrap / doctor card wears on the board, and the project topic
 * that shows each workspace's mode, doctor, manual verify and last result.
 *
 * The label rules are pure derivations over the card record; the settings
 * topic is a thin renderer over the board's read route. Together they prove the
 * client only displays and pokes the existing host methods — no logic moved
 * into the browser.
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { en, t } from '../src/client/locales.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import {
  TEST_INFRA_BOOTSTRAP_TAG,
  type TestInfraWait,
} from '../src/core/test-infra-queue.ts'
import { TEST_DOCTOR_TAG } from '../src/core/test-doctor.ts'
import type { TasksFlowTestInfraSnapshot } from '../src/protocol.ts'
import {
  cardProps,
  header,
  render,
  setupCardEnvironment,
  teardownCardEnvironment,
} from './settings-card-harness.tsx'

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'), ...overrides }
}

const wait: TestInfraWait = { workspaceId: 'ws1', since: 1_000, status: 'missing' }

describe('the test-infrastructure card marks', () => {
  it('a card held for the infrastructure wears the waiting mark', () => {
    const marks = cardLabels(card({ testInfraWait: wait })).map(label => label.key)
    expect(marks).toContain('card.label.waitingTestInfra')
  })

  it('a bootstrap card wears the bootstrap mark', () => {
    const marks = cardLabels(card({ tags: [{ name: TEST_INFRA_BOOTSTRAP_TAG }] })).map(label => label.key)
    expect(marks).toContain('card.label.testInfraBootstrap')
  })

  it('a doctor card wears the base-health mark', () => {
    const marks = cardLabels(card({ tags: [{ name: TEST_DOCTOR_TAG }] })).map(label => label.key)
    expect(marks).toContain('card.label.testDoctor')
  })

  it('a plain card wears none of them', () => {
    const marks = cardLabels(card()).map(label => label.key)
    expect(marks).not.toContain('card.label.waitingTestInfra')
    expect(marks).not.toContain('card.label.testInfraBootstrap')
    expect(marks).not.toContain('card.label.testDoctor')
  })
})

const snapshot: TasksFlowTestInfraSnapshot = {
  workspaces: [
    {
      workspaceId: 'ws1',
      title: 'Project One',
      mode: 'auto',
      status: 'no-code',
      doctorEnabled: true,
      doctorCron: '0 3 * * *',
      last: { ranAt: 1_700_000_000_000, outcome: 'passed', outputTail: 'all green' },
    },
    { workspaceId: 'ws2', title: 'Project Two', mode: 'off', doctorEnabled: false, doctorCron: '0 3 * * *' },
  ],
}

describe('the test-infrastructure settings topic', () => {
  beforeEach(setupCardEnvironment)
  afterEach(() => {
    teardownCardEnvironment()
    vi.unstubAllGlobals()
  })

  /** Serve the test-infra read route; reject every other fetch. */
  function stubTestInfra(): void {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/test-infra')) {
        return { ok: true, json: async () => snapshot } as Response
      }
      throw new Error('offline')
    }))
  }

  it('operator opening the topic reaches each workspace mode, doctor and result', async () => {
    stubTestInfra()
    const setTestInfraConfig = vi.fn(async () => true)
    const container = render({ ...cardProps(), setTestInfraConfig } as never)
    act(() => { header(container, en['settings.title']).click() })
    // The read resolves on a microtask; flush it.
    await act(async () => { await Promise.resolve() })
    act(() => { header(container, en['settings.testInfraTopic']).click() })

    expect(container.textContent).toContain('Project One')
    expect(container.textContent).toContain('Project Two')
    // The mode segments carry their labels.
    expect(container.textContent).toContain(en['settings.testInfraMode.auto'])
    expect(container.textContent).toContain(en['settings.testInfraMode.off'])
    // The doctor switch and the manual verify are present.
    expect(container.textContent).toContain(en['settings.testDoctorEnabled'])
    expect(container.textContent).toContain(en['settings.testInfraCheck'])
    // The no-code hint shows for the workspace whose probe found no code.
    expect(container.textContent).toContain(en['settings.testInfraNoCode'])
    // The last doctor result names its outcome and carries the tail.
    expect(container.textContent).toContain(en['settings.testDoctorOutcome.passed'])
    expect(container.textContent).toContain('all green')
    // The cron field carries the stored schedule.
    const cron = container.querySelector<HTMLInputElement>('#settings-tasks-flow-doctor-cron-ws1')
    expect(cron?.value).toBe('0 3 * * *')
  })

  it('picking a mode writes through the configuration-document writer', async () => {
    stubTestInfra()
    const setTestInfraConfig = vi.fn(async () => true)
    const container = render({ ...cardProps(), setTestInfraConfig } as never)
    act(() => { header(container, en['settings.title']).click() })
    await act(async () => { await Promise.resolve() })
    act(() => { header(container, en['settings.testInfraTopic']).click() })

    // Click the "Off" segment of Project One (its accessible name is the mode label).
    const segments = [...container.querySelectorAll('button')].filter(
      button => button.textContent === en['settings.testInfraMode.off'],
    )
    expect(segments.length).toBeGreaterThan(0)
    await act(async () => { segments[0]?.click() })
    expect(setTestInfraConfig).toHaveBeenCalledWith('ws1', { mode: 'off' })
  })
})
