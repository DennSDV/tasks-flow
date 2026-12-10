// @vitest-environment jsdom
/**
 * The session hint of a board card: the pointer resting on the card's session
 * mark opens a bubble that follows that session live, and the mark itself
 * keeps opening the session.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowFrame, SessionFollowRequest } from '@deepseek-ai/dsh-api-session-controller/types'
import { TaskCard } from '../src/client/board/TaskCard.tsx'
import {
  createSessionLiveSource,
  SessionLiveProvider,
  type SessionLiveFollow,
  type SessionLiveState,
} from '../src/client/board/session-live.tsx'
import { HINT_CLOSE_DELAY_MS, HINT_OPEN_DELAY_MS } from '../src/client/board/task-hint.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { ExecutionRecord, TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

function mount(element: Parameters<Root['render']>[0]): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(element))
  return container
}

/** The channel a fake session follows: the test pushes frames into it. */
interface FakeChannel {
  /** Every follow request the source made. */
  readonly requests: SessionFollowRequest[]
  /** Deliver one frame to the follower. */
  push: (frame: SessionFollowFrame) => void
  /** The follow method the source opens its channel with. */
  readonly follow: SessionLiveFollow
}

/** A follow channel the test drives by hand. */
function fakeChannel(): FakeChannel {
  const requests: SessionFollowRequest[] = []
  const frames: SessionFollowFrame[] = []
  let waiter: (() => void) | undefined
  return {
    requests,
    push: (frame: SessionFollowFrame): void => {
      frames.push(frame)
      const resolve = waiter
      waiter = undefined
      resolve?.()
    },
    follow: (request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> => {
      requests.push(request)
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<SessionFollowFrame> {
          while (!signal.aborted) {
            if (frames.length === 0) {
              await new Promise<void>(resolve => { waiter = resolve })
              continue
            }
            yield frames.shift() as SessionFollowFrame
          }
        },
      }
    },
  }
}

/** One assistant text chunk, as the Host streams it. */
function textChunk(text: string, time = 1_000): SessionFollowFrame {
  return {
    type: 'assistant-stream',
    frame: {
      type: 'chunk',
      attemptId: 'attempt-1',
      revision: 1,
      index: 0,
      time,
      chunk: { type: 'text-delta', index: 0, text },
    },
  } as unknown as SessionFollowFrame
}

/** One reasoning chunk, as the Host streams it. */
function reasoningChunk(text: string, time = 900): SessionFollowFrame {
  return {
    type: 'assistant-stream',
    frame: {
      type: 'chunk',
      attemptId: 'attempt-1',
      revision: 1,
      index: 0,
      time,
      chunk: { type: 'reasoning-delta', index: 0, text },
    },
  } as unknown as SessionFollowFrame
}

/** One tool call, as the session log carries it. */
function toolCall(name: string, time = 2_000): SessionFollowFrame {
  return {
    type: 'event',
    event: {
      type: 'tool/call',
      seq: 7,
      time,
      data: { turn: 1, step: 1, callId: 'call-1', name, arguments: '{}' },
    },
  } as unknown as SessionFollowFrame
}

/** The committed answer of the assistant, as the session log carries it. */
function assistantMessage(text: string, time = 3_000): SessionFollowFrame {
  return {
    type: 'event',
    event: {
      type: 'assistant/message',
      seq: 8,
      time,
      data: {
        turn: 1,
        step: 1,
        message: {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'Размышление модели' },
            { type: 'text', text },
            { type: 'tool-call', id: 'call-9', name: 'read', arguments: '{}' },
          ],
        },
      },
    },
  } as unknown as SessionFollowFrame
}

/** A controller the card's own controls can act through. */
function fakeController(tasks: TaskRecord[]): BoardController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
  }
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    isHostBacked: () => false,
    createTaskConfirmed: async () => undefined,
    setRelated: async () => true,
  } as unknown as BoardController
}

const openRun: ExecutionRecord = {
  id: 'e-open',
  sessionId: 'session-1',
  startedAt: 3_000,
  endedAt: undefined,
  result: undefined,
  error: undefined,
}

const runningTask: TaskRecord = {
  id: 'running',
  title: 'Running card',
  description: '',
  prompt: '',
  status: 'running',
  createdAt: 0,
  updatedAt: 0,
  executions: [openRun],
}

/** Let the source deliver its pending frame and publish it. */
async function deliver(): Promise<void> {
  await act(async () => { await Promise.resolve() })
  act(() => { vi.advanceTimersByTime(500) })
}

describe('Given a watched session', () => {
  it('operator sees the live state follow the answer the session writes', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const states: SessionLiveState[] = []
    const stop = source.subscribe('session-1', () => { states.push(source.read('session-1')) })
    // When the session writes an answer.
    channel.push(textChunk('Пишу ответ'))
    await deliver()
    // Then the state names the writing session and carries its text.
    expect(source.read('session-1').status).toBe('writing')
    expect(source.read('session-1').text).toBe('Пишу ответ')
    expect(states.length).toBeGreaterThan(0)
    stop()
  })

  it('operator sees the live state name the tool the session runs', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // When the session calls a tool.
    channel.push(toolCall('bash'))
    await deliver()
    // Then the state names the running tool.
    expect(source.read('session-1').status).toBe('tool')
    expect(source.read('session-1').tool).toBe('bash')
    stop()
  })

  it('operator sees no channel opened until a watcher arrives, and one channel closing with it', async () => {
    // Given a source nobody watches.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    // Then no session is followed.
    expect(channel.requests).toHaveLength(0)
    // When a watcher arrives.
    const stop = source.subscribe('session-1', () => {})
    // Then exactly one channel follows that session.
    expect(channel.requests).toHaveLength(1)
    expect(channel.requests[0].address).toEqual({ kind: 'session', sessionId: 'session-1' })
    expect(channel.requests[0].assistantStream).toBe(true)
    // And when the watcher leaves.
    stop()
    // Then the source forgets the session.
    expect(source.read('session-1').status).toBe('connecting')
  })
})

describe('Given a card with a running session', () => {
  it('operator sees the session mark open a bubble with the live state', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark and the session writes.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('Живой ответ'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the bubble names the session and shows what it writes.
    const bubble = document.querySelector('[role="tooltip"]')
    expect(bubble?.textContent).toContain('session-1')
    expect(bubble?.textContent).toContain('Живой ответ')
    expect(bubble?.textContent).toContain(t('card.sessionHint.writing'))
  })

  it('operator sees the open bubble keep up with the session while it writes', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('Первый'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // When the session writes more while the bubble is open.
    channel.push(textChunk('Первый и второй'))
    await deliver()
    // Then the open bubble shows the newer text.
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Первый и второй')
  })

  it('operator sees the bubble close when the pointer leaves the mark', async () => {
    // Given a card whose session mark was hovered.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('session-1')
    // When the pointer leaves the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    // Then the bubble closes once the pointer had its chance to reach it.
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('operator sees the bubble stay open while the pointer reads it', async () => {
    // Given a card whose session mark was hovered.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const bubble = document.querySelector<HTMLElement>('[role="tooltip"]')!
    // When the pointer leaves the mark and reaches the bubble itself.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { bubble.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    // Then the bubble is still there: its history can be scrolled.
    expect(document.querySelector('[role="tooltip"]')).toBe(bubble)
  })

  it('operator sees the bubble carry the reasoning, the tool calls and the answer', async () => {
    // Given a card whose session reasons, calls a tool and answers.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    // When the session reasons, calls a tool and answers.
    channel.push(reasoningChunk('Сначала подумаю'))
    await deliver()
    channel.push(toolCall('bash'))
    await deliver()
    channel.push(assistantMessage('Готово', 4_000))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the bubble names the reasoning, the tool and the answer.
    const text = document.querySelector('[role="tooltip"]')?.textContent ?? ''
    expect(text).toContain(t('card.sessionHint.reasoning'))
    expect(text).toContain('Сначала подумаю')
    expect(text).toContain(t('card.sessionHint.toolLine', { name: 'bash' }))
    // The tool line names the tool once: the label already carries the name.
    expect(text).not.toContain(`${t('card.sessionHint.toolLine', { name: 'bash' })}: bash`)
    expect(text).toContain(t('card.sessionHint.answer'))
    expect(text).toContain('Готово')
  })

  it('operator sees the history keep its lines while the session keeps writing', async () => {
    // Given a card whose session writes one answer and then another.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('Первый ответ'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // When the session starts another answer.
    channel.push({
      type: 'assistant-stream',
      frame: { type: 'start', attemptId: 'attempt-2', revision: 2, turn: 2, step: 1 },
    } as unknown as SessionFollowFrame)
    channel.push(textChunk('Второй ответ'))
    await deliver()
    // Then the bubble still carries the first answer and shows the second.
    const text = document.querySelector('[role="tooltip"]')?.textContent ?? ''
    expect(text).toContain('Первый ответ')
    expect(text).toContain('Второй ответ')
  })

  it('operator sees the bubble body scroll, so a long history can be read', async () => {
    // Given a card whose session writes a long answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    // When the session writes a long answer.
    channel.push(textChunk('Длинный ответ '.repeat(200)))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the bubble's body is a scrolling region.
    const body = document.querySelector<HTMLElement>('[role="tooltip"]')!.querySelector<HTMLElement>('div:last-child')
    expect(body?.className ?? '').toMatch(/taskHintScroll/)
  })

  it('operator sees the session mark still open the session, with the card unchanged', async () => {
    // Given a card with a running session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const sessions: string[] = []
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} controller={fakeController([runningTask])} pending={false} onClick={() => {}} onOpenSession={id => { sessions.push(id) }} />
      </SessionLiveProvider>,
    )
    const card = container.querySelector<HTMLElement>('article[data-dsh-part="card"]')!
    // When the user clicks the session mark.
    act(() => { card.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!.click() })
    // Then the session opens and the card looks exactly as it did.
    expect(sessions).toEqual(['session-1'])
    expect([...card.children].map(node => node.tagName)).toEqual(['BUTTON', 'SPAN', 'SPAN', 'SPAN'])
  })
})
