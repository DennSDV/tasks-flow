// @vitest-environment jsdom
/**
 * The session window of a board card: the pointer resting on the card's
 * session mark opens a wide window that follows that session live, and the
 * mark itself keeps opening the session.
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
import { SESSION_WINDOW_FALLBACK_WIDTH } from '../src/client/board/session-window.tsx'
import { HINT_CLOSE_DELAY_MS, HINT_OPEN_DELAY_MS } from '../src/client/board/task-hint.tsx'
import { t } from '../src/client/locales.ts'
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
  return toolCallWith(name, '{}', time)
}

/**
 * One tool call with its arguments, as the session log carries it.
 * @param name - the tool's name.
 * @param args - the tool's arguments, raw as the session carries them.
 * @param time - the instant of the call.
 * @returns the frame the Host delivers.
 */
function toolCallWith(name: string, args: string, time = 2_000, callId = 'call-1'): SessionFollowFrame {
  return {
    type: 'event',
    event: {
      type: 'tool/call',
      seq: 7,
      time,
      data: { turn: 1, step: 1, callId, name, arguments: args },
    },
  } as unknown as SessionFollowFrame
}

/**
 * One streamed tool call, as the Host streams it: the name comes with the
 * first fragment, the arguments arrive in pieces.
 * @param name - the tool's name.
 * @param argsDelta - the fragment of the call's arguments.
 * @param time - the instant of the fragment.
 * @returns the frame the Host delivers.
 */
function toolCallChunk(name: string, argsDelta: string, time = 2_000): SessionFollowFrame {
  return {
    type: 'assistant-stream',
    frame: {
      type: 'chunk',
      attemptId: 'attempt-1',
      revision: 1,
      index: 0,
      time,
      chunk: { type: 'tool-call-delta', index: 0, id: 'call-1', name, argumentsDelta: argsDelta },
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

/**
 * One committed answer, as the session log carries it.
 * @param text - the answer the session committed.
 * @param time - the instant of the commit.
 * @returns the frame the Host delivers.
 */
function committedAnswer(text: string, time = 3_000): SessionFollowFrame {
  return {
    type: 'event',
    event: {
      type: 'assistant/message',
      seq: 8,
      time,
      data: {
        turn: 1,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      },
    },
  } as unknown as SessionFollowFrame
}

/**
 * The opening frame of an assistant attempt, as the Host streams it.
 * @param attemptId - the attempt's own id.
 * @param revision - the attempt's revision.
 * @returns the frame the Host delivers.
 */
function attemptStart(attemptId = 'attempt-2', revision = 2): SessionFollowFrame {
  return {
    type: 'assistant-stream',
    frame: { type: 'start', attemptId, revision, turn: 2, step: 1 },
  } as unknown as SessionFollowFrame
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

const settledRun: ExecutionRecord = {
  id: 'e-done',
  sessionId: 'session-1',
  startedAt: 3_000,
  endedAt: 9_000,
  result: 'succeeded',
  error: undefined,
}

const settledTask: TaskRecord = {
  id: 'settled',
  title: 'Settled card',
  description: '',
  prompt: '',
  status: 'done',
  createdAt: 0,
  updatedAt: 0,
  executions: [settledRun],
}

/** The window the card's session mark opened. */
function openWindow(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="tooltip"]')
}

/**
 * Give an element a box on the screen: the board's own layout is not there in
 * a test, and the window measures the column it stands over.
 */
function boxOf(node: Element, left: number, top: number, width: number, height: number): void {
  node.getBoundingClientRect = (): DOMRect => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  })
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
  it('operator sees the session mark open a window with the live state', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark and the session writes.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('Живой ответ'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window names the session and shows what it writes.
    const window = openWindow()
    expect(window?.textContent).toContain('session-1')
    expect(window?.textContent).toContain('Живой ответ')
    expect(window?.textContent).toContain(t('card.sessionHint.writing'))
  })

  it('operator sees the open window keep up with the session while it writes', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('Первый'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // When the session writes more while the window is open.
    channel.push(textChunk('Первый и второй'))
    await deliver()
    // Then the open window shows the newer text.
    expect(openWindow()?.textContent).toContain('Первый и второй')
  })

  it('operator sees the window close when the pointer leaves the mark', async () => {
    // Given a card whose session mark was hovered.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    expect(openWindow()?.textContent).toContain('session-1')
    // When the pointer leaves the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    // Then the window closes once the pointer had its chance to reach it.
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    expect(openWindow()).toBeNull()
  })

  it('operator sees the window stay open while the pointer reads it', async () => {
    // Given a card whose session mark was hovered.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const window = openWindow()!
    // When the pointer leaves the mark and reaches the window itself.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { window.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    // Then the window is still there: its text can be scrolled.
    expect(openWindow()).toBe(window)
  })

  it('operator sees the window carry the reasoning, the tool calls and the answer', async () => {
    // Given a card whose session reasons, calls a tool and answers.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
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
    // Then the window names the reasoning, the tool and the answer.
    const text = openWindow()?.textContent ?? ''
    expect(text).toContain(t('card.sessionHint.reasoning'))
    expect(text).toContain('Сначала подумаю')
    expect(text).toContain(t('card.sessionHint.toolLine', { name: 'bash' }))
    // The tool line names the tool once: the label already carries the name.
    expect(text).not.toContain(`${t('card.sessionHint.toolLine', { name: 'bash' })}: bash`)
    expect(text).toContain(t('card.sessionHint.answer'))
    expect(text).toContain('Готово')
  })

  it('operator sees the window show the whole answer, not a cut of it', async () => {
    // Given a card whose session writes a long answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    const answer = `Начало ответа ${'середина ответа '.repeat(40)}конец ответа`
    // When the pointer rests on the mark and the session writes a long answer.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk(answer))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window carries every word of the answer.
    expect(openWindow()?.textContent).toContain(answer)
  })

  it('operator sees what the tool call was about, not only the name of the tool', async () => {
    // Given a card whose session reads a file.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    // When the session calls the tool with its arguments.
    channel.push(toolCallWith('read', JSON.stringify({ file_path: 'src/client/board/TaskCard.tsx' })))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window says which file the call touched.
    const text = openWindow()?.textContent ?? ''
    expect(text).toContain(t('card.sessionHint.toolLine', { name: 'read' }))
    expect(text).toContain('file_path: src/client/board/TaskCard.tsx')
  })

  it('operator sees the streamed tool call grow its own line while the session calls it', async () => {
    // Given a card whose session calls a tool.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    // When the session streams the call and its arguments.
    channel.push(toolCallChunk('grep', '{"pattern":"sessionWindow"'))
    await deliver()
    // Then the window already names what the session searches for.
    const text = openWindow()?.textContent ?? ''
    expect(text).toContain('pattern: sessionWindow')
  })

  it('operator sees the history keep its lines while the session keeps writing', async () => {
    // Given a card whose session writes one answer and then another.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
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
    // Then the window still carries the first answer and shows the second.
    const text = openWindow()?.textContent ?? ''
    expect(text).toContain('Первый ответ')
    expect(text).toContain('Второй ответ')
  })

  it('operator sees the window body scroll, so a long transcript can be read', async () => {
    // Given a card whose session writes a long answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    // When the session writes a long answer.
    channel.push(textChunk('Длинный ответ '.repeat(200)))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window's body is a scrolling region.
    const body = openWindow()!.querySelector<HTMLElement>('div:last-child')
    expect(body?.className ?? '').toMatch(/sessionWindowBody/)
  })

  it('operator sees the window take the place of the columns to the right of the card', async () => {
    // Given a board whose first column holds the card and two columns stand
    // to its right.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <div data-dsh-part="columns">
          <div data-dsh-part="column">
            <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
          </div>
          <div data-dsh-part="column" />
          <div data-dsh-part="column" />
        </div>
      </SessionLiveProvider>,
    )
    const columns = container.querySelectorAll<HTMLElement>('[data-dsh-part="column"]')
    boxOf(columns[0], 60, 40, 200, 600)
    boxOf(columns[1], 272, 40, 200, 600)
    boxOf(columns[2], 484, 40, 200, 600)
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    boxOf(mark, 240, 120, 20, 20)
    // When the pointer rests on the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window takes the place of the columns to the right of the
    // card's own column: it starts where the first of them starts and ends
    // where the last of them ends.
    const window = openWindow()!
    expect(window.style.left).toBe('272px')
    expect(window.style.width).toBe('412px')
    expect(window.style.top).toBe('40px')
    expect(window.style.height).toBe('600px')
  })

  it('operator sees the window leave the board columns alone when the card stands in the last one', async () => {
    // Given a board whose only column holds the card.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <div data-dsh-part="columns">
          <div data-dsh-part="column">
            <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
          </div>
        </div>
      </SessionLiveProvider>,
    )
    const columns = container.querySelectorAll<HTMLElement>('[data-dsh-part="column"]')
    boxOf(columns[0], 60, 40, 200, 600)
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    boxOf(mark, 240, 120, 20, 20)
    // When the pointer rests on the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then there is no column to take the place of, so the window opens as a
    // wide surface of its own.
    expect(openWindow()?.style.width).toBe(`${SESSION_WINDOW_FALLBACK_WIDTH}px`)
  })

  it('operator sees a wide window even when the board cannot be measured', async () => {
    // Given a card that stands outside the board's columns.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the window opens as a wide surface anyway.
    expect(openWindow()?.style.width).toBe(`${SESSION_WINDOW_FALLBACK_WIDTH}px`)
  })

  it('operator sees the session mark still open the session, with the card unchanged', async () => {
    // Given a card with a running session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const sessions: string[] = []
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={id => { sessions.push(id) }} />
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

describe('Given a card under a live review', () => {
  const reviewTask: TaskRecord = {
    ...settledTask,
    id: 'review',
    title: 'Card under review',
    status: 'review',
    needReview: true,
    reviewLevel: 'full',
    isolation: {
      branch: 'tasks-flow/review',
      worktreePath: '/tmp/dsh-tasks-flow/review',
      repositoryRoot: '/tmp/repo',
      baseBranch: 'main',
      baseCommit: 'abc',
      merge: { status: 'pending' },
      review: { status: 'pending', reason: '', round: 1, reviewedAt: 4_000, sessionId: 'reviewer-1' },
    },
  }

  it('operator sees the session mark follow the reviewer and open the big window', async () => {
    // Given a card whose reviewer is reading the work right now.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={reviewTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // Then the mark names the live review, not the settled run of the card.
    expect(mark.getAttribute('data-live')).toBe('review')
    // When the pointer rests on the mark and the reviewer writes.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(textChunk('reading the diff'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the big window of a card AT WORK stands open over the reviewer's
    // session: the operator sees the review is alive and what it reads.
    const window = openWindow()
    expect(window?.textContent).toContain('reviewer-1')
    expect(window?.textContent).toContain('reading the diff')
    // And the window the reviewer's session opened is the big, pinnable one.
    expect(window?.querySelectorAll('[data-dsh-part="session-window-pin"]')).toHaveLength(1)
  })

  it('operator sees a concluded review fall back to the plain hint of the old run', async () => {
    // Given a card whose review ended without a verdict.
    const settledReview: TaskRecord = {
      ...reviewTask,
      isolation: {
        ...reviewTask.isolation!,
        review: { status: 'crashed', reason: 'the session died', round: 1, reviewedAt: 4_000, sessionId: 'reviewer-1' },
      },
    }
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={settledReview} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // Then the mark no longer claims a live review and follows the card's own run.
    expect(mark.getAttribute('data-live')).toBeNull()
    // When the pointer rests on the settled mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // And the big window is not there: the plain hint stands in its place.
    expect(document.querySelector('[data-dsh-part="session-window-pin"]')).toBeNull()
    expect(openWindow()?.textContent).toContain(t('card.sessionHint.connecting'))
  })
})

describe('Given a card that waits outside the working column', () => {
  it('operator sees the plain hint of the session instead of the big window', async () => {
    // Given a card that already settled and waits in the settled column.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={settledTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    // Then the plain hint stands where the window would have stood, and the
    // big window is not there at all.
    expect(document.querySelector('[data-dsh-part="session-window-pin"]')).toBeNull()
    expect(openWindow()?.textContent).toContain(t('card.sessionHint.connecting'))
  })

  it('operator sees the session mark open the session on a click', async () => {
    // Given a card that already settled.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const sessions: string[] = []
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={settledTask} pending={false} onClick={() => {}} onOpenSession={id => { sessions.push(id) }} />
      </SessionLiveProvider>,
    )
    const card = container.querySelector<HTMLElement>('article[data-dsh-part="card"]')!
    // When the user clicks the session mark.
    act(() => { card.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!.click() })
    // Then the session opens.
    expect(sessions).toEqual(['session-1'])
  })
})

describe('Given an open window of a running card', () => {
  it('operator sees the pinned window stay where it is when the pointer leaves it', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const window = openWindow()!
    // When the operator pins the window.
    act(() => { window.querySelector<HTMLButtonElement>('[data-dsh-part="session-window-pin"]')!.click() })
    // And the pointer leaves the mark and the window itself.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { window.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    // Then the window is still there: the pin holds it.
    expect(openWindow()).toBe(window)
    expect(window.querySelector('[data-dsh-part="session-window-pin"]')?.getAttribute('data-pinned')).toBe('true')
  })

  it('operator sees the unpinned window close when the pointer leaves it again', async () => {
    // Given a card whose session writes an answer.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const window = openWindow()!
    // When the operator pins the window and unpins it again.
    act(() => { window.querySelector<HTMLButtonElement>('[data-dsh-part="session-window-pin"]')!.click() })
    act(() => { window.querySelector<HTMLButtonElement>('[data-dsh-part="session-window-pin"]')!.click() })
    // And the pointer leaves the mark and the window itself.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { window.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(HINT_CLOSE_DELAY_MS + 50) })
    // Then the window closes as it did before the pin.
    expect(openWindow()).toBeNull()
  })

  it('operator sees the tool calls in their own strip above the reasoning', async () => {
    // Given a card whose session reasons and calls a tool.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark and the session reasons and calls a
    // tool.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(reasoningChunk('Сначала подумаю'))
    await deliver()
    channel.push(toolCallWith('read', JSON.stringify({ file_path: 'src/client/board/TaskCard.tsx' })))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const window = openWindow()!
    const strip = window.querySelector<HTMLElement>('[data-dsh-part="session-window-tools"]')!
    const body = window.querySelector<HTMLElement>('[data-dsh-part="session-window-body"]')!
    // Then the call stands in the strip on one line, and the reasoning stands
    // in the text below it.
    expect(strip.textContent).toContain(t('card.sessionHint.toolLine', { name: 'read' }))
    expect(strip.textContent).toContain('file_path: src/client/board/TaskCard.tsx')
    const lines = strip.querySelectorAll('[class*="sessionWindowToolLine"]')
    expect(lines).toHaveLength(1)
    expect(lines[0].children).toHaveLength(2)
    expect(body.textContent).toContain(t('card.sessionHint.reasoning'))
    expect(body.textContent).toContain('Сначала подумаю')
    expect(body.textContent).not.toContain('file_path: src/client/board/TaskCard.tsx')
  })

  it('operator sees the words of the reasoning and the names of the tools painted', async () => {
    // Given a card whose session reasons about a tool and calls it.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark and the session reasons about a tool
    // and calls it.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(reasoningChunk('Сделаю grep, потому что так.'))
    await deliver()
    channel.push(toolCall('grep'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const body = openWindow()!.querySelector<HTMLElement>('[data-dsh-part="session-window-body"]')!
    // Then the word the reasoning turns on and the name of the tool stand out
    // of the prose in colour.
    const keyword = body.querySelector<HTMLElement>('[class*="sessionWindowKeyword"]')!
    const tool = body.querySelector<HTMLElement>('[class*="sessionWindowToolName"]')!
    expect(keyword.textContent).toBe('потому что')
    expect(tool.textContent).toBe('grep')
  })

  it('operator sees the newest tool call in the strip without scrolling it', async () => {
    // Given a card whose session calls a tool.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const container = mount(
      <SessionLiveProvider source={source}>
        <TaskCard task={runningTask} pending={false} onClick={() => {}} onOpenSession={() => {}} />
      </SessionLiveProvider>,
    )
    const mark = container.querySelector<HTMLButtonElement>('[data-dsh-part="card-session"]')!
    // When the pointer rests on the mark and the session calls a tool.
    act(() => { mark.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    channel.push(toolCallWith('read', '{}', 2_000, 'call-1'))
    await deliver()
    act(() => { vi.advanceTimersByTime(HINT_OPEN_DELAY_MS + 50) })
    const strip = openWindow()!.querySelector<HTMLElement>('[data-dsh-part="session-window-tools"]')!
    // The strip of the calls is a scrolling box; the test gives it a size.
    Object.defineProperty(strip, 'scrollHeight', { configurable: true, value: 500 })
    Object.defineProperty(strip, 'clientHeight', { configurable: true, value: 100 })
    // And the session calls another tool.
    channel.push(toolCallWith('grep', '{}', 3_000, 'call-2'))
    await deliver()
    // Then the strip stands at its end, where the newest call came in.
    expect(strip.scrollTop).toBe(500)
  })
})

describe('Given a window that follows a session writing', () => {
  it('operator sees the answer once when the history outgrew its bound during the attempt', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // And a session whose history already holds many committed answers.
    for (let index = 0; index < 20; index += 1) {
      channel.push(committedAnswer(`Старый ответ ${index}`))
      await deliver()
    }
    // When a new attempt writes an answer, the history outgrows its bound
    // while the attempt runs, and the session commits that answer.
    channel.push(attemptStart())
    await deliver()
    channel.push(textChunk('Новый ответ'))
    await deliver()
    for (let index = 0; index < 10; index += 1) {
      channel.push(toolCallWith(`tool-${index}`, '{}', 2_000, `call-${index}`))
      await deliver()
    }
    channel.push(committedAnswer('Новый ответ', 4_000))
    await deliver()
    // Then the answer stands once: the committed message replaced the lines
    // the attempt streamed.
    const answers = source.read('session-1').history
      .filter(line => line.kind === 'answer' && line.text === 'Новый ответ')
    expect(answers.map(line => line.text)).toEqual(['Новый ответ'])
    stop()
  })

  it('operator sees the answer once when the window opened while the session was already writing', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // When the window opened while the session was already writing, and the
    // session commits that answer.
    channel.push(textChunk('Ответ без начала'))
    await deliver()
    channel.push(committedAnswer('Ответ без начала', 4_000))
    await deliver()
    // Then the answer stands once.
    const answers = source.read('session-1').history.filter(line => line.kind === 'answer')
    expect(answers.map(line => line.text)).toEqual(['Ответ без начала'])
    stop()
  })

  it('operator sees the tool call once when the session records it after the committed message', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // And a session that committed a message with a tool call in it.
    channel.push(assistantMessage('Готово'))
    await deliver()
    // When the session's own record of that call arrives.
    channel.push(toolCallWith('read', '{}', 4_000, 'call-9'))
    await deliver()
    // Then the call stands once in the strip of the calls.
    const calls = source.read('session-1').history.filter(line => line.kind === 'tool')
    expect(calls.map(line => line.text)).toEqual(['read'])
    stop()
  })

  it('operator sees the streamed answer keep the space at the seam of two pieces', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // When the session writes an answer in two pieces.
    channel.push(textChunk('Now the task record'))
    await deliver()
    channel.push(textChunk(' field:'))
    await deliver()
    // Then the answer keeps the space between the pieces.
    const answers = source.read('session-1').history.filter(line => line.kind === 'answer')
    expect(answers.map(line => line.text)).toEqual(['Now the task record field:'])
    stop()
  })

  it('operator sees the reasoning once when the committed message repeats it', async () => {
    // Given a source that follows one session.
    const channel = fakeChannel()
    const source = createSessionLiveSource(channel.follow)
    const stop = source.subscribe('session-1', () => {})
    // When the session reasons and then commits a message that repeats the
    // same reasoning and the same answer.
    channel.push(reasoningChunk('Размышление модели'))
    await deliver()
    channel.push(textChunk('Готово'))
    await deliver()
    channel.push(assistantMessage('Готово', 4_000))
    await deliver()
    // Then the reasoning stands once and the answer stands once.
    const reasoning = source.read('session-1').history
      .filter(line => line.kind === 'reasoning' && line.text === 'Размышление модели')
    expect(reasoning.map(line => line.text)).toEqual(['Размышление модели'])
    const answers = source.read('session-1').history
      .filter(line => line.kind === 'answer' && line.text === 'Готово')
    expect(answers.map(line => line.text)).toEqual(['Готово'])
    stop()
  })
})
