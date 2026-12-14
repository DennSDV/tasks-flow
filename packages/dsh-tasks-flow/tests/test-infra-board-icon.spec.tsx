// @vitest-environment jsdom
/**
 * The Test column's verify glyph: two colours, one check.
 *
 * The glyph must reuse the configuration surface's single read and the single
 * check call (`useTasksFlowTestInfra`, `checkWorkspaceTestInfra`), so these
 * specs pin exactly that, from the seat of the operator who reads the column:
 * the click hits the doctor's check route the panel's verify button hits, the
 * colour follows the probe outcome of the shared snapshot, and a finished
 * re-check repaints the glyph without a reload.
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

/**
 * Let the read's promise chain and React's queued updates settle without a
 * timer: each hop yields one microtask turn, so the fetch/`json()`/`setState`
 * chain runs to its end inside `act`, bounded rather than slept on.
 */
async function flush(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop++) await Promise.resolve()
  })
}

function card(workspaceId: string | undefined): TaskRecord {
  return { ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'), ...({ workspaceId } as Partial<TaskRecord>) }
}

describe('the Test column workspaces', () => {
  it('operator sees the Test column stand for each project its own cards live in', () => {
    // Given three cards of the Test column, two of them in the same project
    const cards = [card('ws1'), card('ws2'), card('ws1')]
    // When the column names the projects the glyph stands for
    const workspaces = testColumnWorkspaces(cards, ['fallback'])
    // Then the glyph speaks for each distinct project once, in card order
    expect(workspaces).toEqual(['ws1', 'ws2'])
  })

  it('operator sees an empty Test column speak for the projects the board shows', () => {
    // Given a Test column whose cards name no project at all
    const cards = [card(undefined)]
    // When the column names the projects the glyph stands for
    const workspaces = testColumnWorkspaces(cards, ['wsA', 'wsB'])
    // Then the glyph falls back to the projects the board is showing
    expect(workspaces).toEqual(['wsA', 'wsB'])
  })
})

describe('the configured verdict', () => {
  it('operator sees the glyph green only when every covered workspace probes ready', () => {
    // Given the shared snapshot of probe outcomes
    // When the glyph decides its colour for the workspaces it covers
    // Then only an all-ready snapshot reads as configured
    expect(testInfraConfigured(['ws1'], [entry('ready')])).toBe(true)
    expect(testInfraConfigured(['ws1'], [entry('missing')])).toBe(false)
    expect(testInfraConfigured(['ws1', 'ws2'], [entry('ready')])).toBe(false)
  })

  it('operator sees the glyph red before the shared read has answered', () => {
    // Given a board whose test-infrastructure read has not answered yet
    // When the glyph decides its colour for a covered workspace
    // Then an unknown state is not a configured one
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

  it('operator sees the glyph red while the project is not configured', async () => {
    // Given a snapshot whose only workspace probes missing
    stubRoutes([{ workspaces: [entry('missing')] }], [])
    // When the glyph mounts for that workspace
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    // Then the glyph is red and says why in its own words
    expect(glyph(container).getAttribute('data-state')).toBe('bad')
    expect(glyph(container).title).toBe(en['board.testInfraCheck.bad'])
  })

  it('operator sees the glyph green once the probe says ready', async () => {
    // Given a snapshot whose only workspace probes ready
    stubRoutes([{ workspaces: [entry('ready')] }], [])
    // When the glyph mounts for that workspace
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    // Then the glyph is green and names the configured state
    expect(glyph(container).getAttribute('data-state')).toBe('ok')
    expect(glyph(container).title).toBe(en['board.testInfraCheck.ok'])
  })

  it('operator clicking the glyph gets the panel check and a repaint from the re-read', async () => {
    // Given an unconfigured project whose re-read after the check says ready
    const calls: string[] = []
    stubRoutes([{ workspaces: [entry('missing')] }, { workspaces: [entry('ready')] }], calls)
    const container = mount(<TestInfraCheckIcon workspaces={['ws1']} />)
    await flush()
    expect(glyph(container).getAttribute('data-state')).toBe('bad')

    // When the operator clicks the glyph instead of opening the configuration
    await act(async () => { glyph(container).click() })
    await flush()

    // Then the same call the settings verify button makes runs: one POST to the
    // check route, and the glyph follows the refreshed snapshot without a reload.
    expect(calls.some(call => call.startsWith('POST ') && call.includes('/test-infra/check?workspaceId=ws1'))).toBe(true)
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

  it('operator sees the red glyph on the Test column header alone while the project is unconfigured', async () => {
    // Given a board with one card in the Test column of an unconfigured project
    stubRoutes([{ workspaces: [entry('missing')] }], [])
    // When the board mounts and the shared read answers
    const container = await mountBoard(fakeController([boardTask({ status: 'test', workspaceId: 'ws1' })]))
    await flush()
    // Then only the Test column header carries the glyph, in its bad state
    expect(glyphColumns(container)).toEqual(['test'])
    const button = [...container.querySelector('section[data-status="test"]')!.querySelectorAll('header button')]
      .find(candidate => (candidate.getAttribute('title') ?? '') === en['board.testInfraCheck.bad'])!
    expect(button.getAttribute('data-state')).toBe('bad')
  })

  it('operator sees the green glyph on the Test column header once the passport probes ready', async () => {
    // Given a board with one card in the Test column of a configured project
    stubRoutes([{ workspaces: [entry('ready')] }], [])
    // When the board mounts and the shared read answers
    const container = await mountBoard(fakeController([boardTask({ status: 'test', workspaceId: 'ws1' })]))
    await flush()
    // Then the Test column header carries the glyph in its ok state
    expect(glyphColumns(container)).toEqual(['test'])
    const button = [...container.querySelector('section[data-status="test"]')!.querySelectorAll('header button')]
      .find(candidate => (candidate.getAttribute('title') ?? '') === en['board.testInfraCheck.ok'])!
    expect(button.getAttribute('data-state')).toBe('ok')
  })
})
