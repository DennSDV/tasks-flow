// @vitest-environment jsdom
/**
 * The Test column's verify glyph: two colours, one check.
 *
 * The glyph must reuse the configuration surface's single read and the single
 * check call (`useTasksFlowTestInfra`, `checkWorkspaceTestInfra`), so these
 * specs pin exactly that: the click hits the doctor's check route the panel's
 * verify button hits, the colour follows the probe outcome of the shared
 * snapshot, and a finished re-check repaints the glyph without a reload.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import {
  TestInfraCheckIcon,
  testColumnWorkspaces,
  testInfraConfigured,
} from '../src/client/board/TestInfraCheckIcon.tsx'
import { en } from '../src/client/locales.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { TasksFlowTestInfraSnapshot } from '../src/protocol.ts'
import {
  mount,
  setupCardEnvironment,
  teardownCardEnvironment,
} from './settings-card-harness.tsx'

/** One snapshot entry with the probe outcome the spec asks for. */
function entry(status: 'ready' | 'missing' | 'broken'): TasksFlowTestInfraSnapshot['workspaces'][number] {
  return {
    workspaceId: 'ws1',
    title: 'Project One',
    mode: 'auto',
    status,
    doctorEnabled: true,
    doctorCron: '0 3 * * *',
  }
}

/** Serve the shared read route and the check route; record every call. */
function stubRoutes(gets: TasksFlowTestInfraSnapshot[], calls: string[]): void {
  let read = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: { method?: string }) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url.includes('/test-infra/check')) {
      return { ok: true, json: async () => ({ ok: true, ran: true }) } as Response
    }
    const snapshot = gets[Math.min(read, gets.length - 1)] ?? { workspaces: [] }
    read += 1
    return { ok: true, json: async () => snapshot } as Response
  }))
}

/** Let every queued promise and state update settle. */
async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => { setTimeout(resolve, 0) }) })
}

function card(workspaceId: string | undefined): TaskRecord {
  return { ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'), ...({ workspaceId } as Partial<TaskRecord>) }
}

describe('the Test column workspaces', () => {
  it('names the distinct projects of the column cards', () => {
    expect(testColumnWorkspaces([card('ws1'), card('ws2'), card('ws1')], ['fallback']))
      .toEqual(['ws1', 'ws2'])
  })

  it('falls back to the shown projects while the column is empty', () => {
    expect(testColumnWorkspaces([card(undefined)], ['wsA', 'wsB'])).toEqual(['wsA', 'wsB'])
  })
})

describe('the configured verdict', () => {
  it('is green only when every covered workspace probes ready', () => {
    expect(testInfraConfigured(['ws1'], [entry('ready')])).toBe(true)
    expect(testInfraConfigured(['ws1'], [entry('missing')])).toBe(false)
    expect(testInfraConfigured(['ws1', 'ws2'], [entry('ready')])).toBe(false)
  })

  it('is red before the shared read has answered', () => {
    expect(testInfraConfigured(['ws1'], undefined)).toBe(false)
  })
})

describe('the verify glyph', () => {
  beforeEach(setupCardEnvironment)
  afterEach(() => {
    teardownCardEnvironment()
    vi.unstubAllGlobals()
  })

  function glyph(container: HTMLElement): HTMLButtonElement {
    return container.querySelector<HTMLButtonElement>('button')!
  }

  it('paints red while the project is not configured', async () => {
    stubRoutes([{ workspaces: [entry('missing')] }], [])
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    expect(glyph(container).getAttribute('data-state')).toBe('bad')
    expect(glyph(container).title).toBe(en['board.testInfraCheck.bad'])
  })

  it('paints green once the probe says ready', async () => {
    stubRoutes([{ workspaces: [entry('ready')] }], [])
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    expect(glyph(container).getAttribute('data-state')).toBe('ok')
    expect(glyph(container).title).toBe(en['board.testInfraCheck.ok'])
  })

  it('clicks run the configuration panel check and repaint from the re-read', async () => {
    const calls: string[] = []
    stubRoutes([{ workspaces: [entry('missing')] }, { workspaces: [entry('ready')] }], calls)
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    expect(glyph(container).getAttribute('data-state')).toBe('bad')

    await act(async () => { glyph(container).click() })
    await flush()

    // The same call the settings verify button makes: one POST to the check route.
    expect(calls.some(call => call.startsWith('POST ') && call.includes('/test-infra/check?workspaceId=ws1'))).toBe(true)
    // The glyph follows the refreshed snapshot without a reload.
    expect(glyph(container).getAttribute('data-state')).toBe('ok')
  })
})

/** The board-level mount: the glyph must sit in the Test column header only. */
function boardTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'), ...overrides }
}

function fakeController(tasks: TaskRecord[]): BoardController {
  const state = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
  } as unknown as ControllerSnapshot
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: () => {},
    reorderTask: () => {},
  } as unknown as BoardController
}

describe('the glyph on the board', () => {
  const boardRoots: Root[] = []

  /** Mount the whole board and return its container. */
  async function mountBoard(controller: BoardController): Promise<HTMLElement> {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    boardRoots.push(root)
    await act(async () => { root.render(<TasksFlow controller={controller} />) })
    return container
  }

  afterEach(() => {
    for (const root of boardRoots.splice(0)) {
      act(() => { root.unmount() })
    }
    document.body.replaceChildren()
  })

  /** The columns whose header carries a button with the glyph copy. */
  function glyphColumns(container: HTMLElement): string[] {
    return [...container.querySelectorAll('section[data-status]')]
      .filter(column => [...column.querySelectorAll('header button')]
        .some(button => (button.getAttribute('title') ?? '') === en['board.testInfraCheck.bad']
          || (button.getAttribute('title') ?? '') === en['board.testInfraCheck.ok']))
      .map(column => column.getAttribute('data-status') ?? '')
  }

  it('the Test column header carries the red glyph while the project is unconfigured', async () => {
    stubRoutes([{ workspaces: [entry('missing')] }], [])
    const container = await mountBoard(fakeController([boardTask({ status: 'test', workspaceId: 'ws1' })]))
    await flush()
    expect(glyphColumns(container)).toEqual(['test'])
    const button = [...container.querySelector('section[data-status="test"]')!.querySelectorAll('header button')]
      .find(candidate => (candidate.getAttribute('title') ?? '') === en['board.testInfraCheck.bad'])!
    expect(button.getAttribute('data-state')).toBe('bad')
  })

  it('the Test column header carries the green glyph once the passport probes ready', async () => {
    stubRoutes([{ workspaces: [entry('ready')] }], [])
    const container = await mountBoard(fakeController([boardTask({ status: 'test', workspaceId: 'ws1' })]))
    await flush()
    expect(glyphColumns(container)).toEqual(['test'])
    const button = [...container.querySelector('section[data-status="test"]')!.querySelectorAll('header button')]
      .find(candidate => (candidate.getAttribute('title') ?? '') === en['board.testInfraCheck.ok'])!
    expect(button.getAttribute('data-state')).toBe('ok')
  })
})
