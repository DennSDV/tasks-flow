/**
 * Live session state behind the board's session mark.
 *
 * The card of a running task carries a session mark: the icon that opens the
 * execution session of the card's latest run. The mark itself says nothing
 * about what that session is doing right now, so a pointer resting on it opens
 * a hint that follows the session live: the answer it writes at this moment,
 * the tool it runs, the instant of its last activity.
 *
 * The channel is the Session Remote's own follow stream, read passively: the
 * hint observes a session, it never activates it and never writes into it. One
 * stream serves one session and it lives exactly as long as somebody watches
 * that session — the pointer leaving the mark closes it.
 */
import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { SessionFollowFrame, SessionFollowRequest } from '@deepseek-ai/dsh-api-session-controller/types'

/**
 * How long the live state waits before it tells its watchers. A model answer
 * arrives as a stream of small chunks; painting each of them would repaint the
 * board on every word, so the state is published in small batches instead.
 */
export const LIVE_NOTIFY_MS = 120

/** What the session looks like right now. */
export type SessionLiveStatus =
  /** The live channel is opening; nothing is known about the session yet. */
  | 'connecting'
  /** The session writes an answer right now. */
  | 'writing'
  /** The session runs a tool right now. */
  | 'tool'
  /** The session is quiet: its last activity is known, its present is not. */
  | 'idle'
  /** The live channel could not be opened, or it was lost. */
  | 'offline'

/** The live state of one session. */
export interface SessionLiveState {
  /** What the session does right now. */
  readonly status: SessionLiveStatus
  /** The text the session writes now, or the last text it wrote. */
  readonly text: string
  /** The tool the session runs now (empty when it runs none). */
  readonly tool: string
  /** The instant of the newest observed activity (0 when nothing arrived). */
  readonly updatedAt: number
}

/** The state a session shows before its channel opened. */
const CONNECTING_STATE: SessionLiveState = { status: 'connecting', text: '', tool: '', updatedAt: 0 }

/** Opens the live channel of one session. */
export type SessionLiveFollow = (
  request: SessionFollowRequest,
  signal: AbortSignal,
) => AsyncIterable<SessionFollowFrame>

/** The identity the Session Remote knows a session by. */
type SessionId = Extract<SessionFollowRequest['address'], { kind: 'session' }>['sessionId']

/** The live state of the sessions the board watches. */
export interface SessionLiveSource {
  /** The newest state of one session (without opening its channel). */
  read: (sessionId: string) => SessionLiveState
  /** Watch one session; the returned function stops watching it. */
  subscribe: (sessionId: string, listener: () => void) => () => void
}

/** One watched session: its watchers, its live state and its open channel. */
interface LiveEntry {
  readonly listeners: Set<() => void>
  /** The published state the watchers see. */
  state: SessionLiveState
  /** The text written in the current answer. */
  text: string
  /** The tool running right now. */
  tool: string
  /** The instant of the newest observed activity. */
  updatedAt: number
  /** The pending publication timer. */
  timer: ReturnType<typeof setTimeout> | undefined
  /** The abort controller of the open channel. */
  controller: AbortController | undefined
}

/**
 * The event data as the loose record the live state reads.
 * @param event - the durable session event.
 * @returns its data as a record (empty when the data is not one).
 */
function dataOf(event: { readonly data: unknown }): Record<string, unknown> {
  const data = event.data
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return {}
  return data as Record<string, unknown>
}

/**
 * The text of an assistant message's content blocks.
 * @param content - the message content.
 * @returns the text the message carries.
 */
function messageText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const candidate = block as { type?: unknown; text?: unknown }
    if (candidate.type === 'text' && typeof candidate.text === 'string') parts.push(candidate.text)
  }
  return parts.join('')
}

/**
 * The text one assistant stream chunk carries.
 * @param chunk - the streamed chunk.
 * @returns the text it adds, or an empty string.
 */
function chunkText(chunk: unknown): string {
  if (chunk === null || typeof chunk !== 'object') return ''
  const candidate = chunk as { type?: unknown; text?: unknown }
  if (candidate.type === 'text-delta' && typeof candidate.text === 'string') return candidate.text
  return ''
}

/**
 * The tool one assistant stream chunk calls.
 * @param chunk - the streamed chunk.
 * @returns the tool name, or an empty string.
 */
function chunkTool(chunk: unknown): string {
  if (chunk === null || typeof chunk !== 'object') return ''
  const candidate = chunk as { type?: unknown; name?: unknown }
  if (candidate.type === 'tool-call-delta' && typeof candidate.name === 'string') return candidate.name
  return ''
}

/**
 * Publish the entry's state and tell its watchers.
 * @param entry - the watched session.
 * @param status - what the session does right now.
 * @param updatedAt - the instant of the activity (kept when omitted).
 */
function publish(entry: LiveEntry, status: SessionLiveStatus, updatedAt?: number): void {
  if (updatedAt !== undefined) entry.updatedAt = updatedAt
  entry.state = { status, text: entry.text, tool: entry.tool, updatedAt: entry.updatedAt }
  schedule(entry)
}

/**
 * Tell the watchers of one session about its newest state.
 * @param entry - the watched session.
 */
function flush(entry: LiveEntry): void {
  entry.timer = undefined
  for (const listener of [...entry.listeners]) listener()
}

/**
 * Publish the newest state in one small batch: a model answer arrives as a
 * stream of small chunks, and painting each of them would repaint the board
 * on every word.
 * @param entry - the watched session.
 */
function schedule(entry: LiveEntry): void {
  if (entry.timer !== undefined) return
  entry.timer = setTimeout(() => { flush(entry) }, LIVE_NOTIFY_MS)
}

/**
 * Read one durable session event into the live state.
 * @param entry - the watched session.
 * @param event - the durable event.
 */
function applyEvent(entry: LiveEntry, event: { readonly type: string; readonly time: number; readonly data: unknown }): void {
  const data = dataOf(event)
  if (event.type === 'assistant/message') {
    const message = data.message
    const content = message !== null && typeof message === 'object'
      ? (message as { content?: unknown }).content
      : undefined
    entry.text = messageText(content)
    entry.tool = ''
    publish(entry, 'idle', event.time)
    return
  }
  if (event.type === 'tool/call') {
    entry.tool = typeof data.name === 'string' ? data.name : ''
    publish(entry, 'tool', event.time)
    return
  }
  if (event.type === 'tool/result') {
    entry.tool = ''
    publish(entry, 'idle', event.time)
  }
}

/**
 * Read one assistant stream frame into the live state.
 * @param entry - the watched session.
 * @param frame - the assistant stream frame.
 */
function applyAssistantFrame(entry: LiveEntry, frame: Extract<SessionFollowFrame, { type: 'assistant-stream' }>['frame']): void {
  if (frame.type === 'start') {
    entry.text = ''
    entry.tool = ''
    publish(entry, 'writing')
    return
  }
  if (frame.type === 'chunk') {
    const text = chunkText(frame.chunk)
    if (text !== '') entry.text += text
    const tool = chunkTool(frame.chunk)
    if (tool !== '') entry.tool = tool
    publish(entry, 'writing', frame.time)
    return
  }
  publish(entry, entry.tool !== '' ? 'tool' : 'idle')
}

/**
 * Read one follow frame into the live state.
 * @param entry - the watched session.
 * @param frame - the follow frame.
 */
function applyFrame(entry: LiveEntry, frame: SessionFollowFrame): void {
  if (frame.type === 'snapshot') {
    entry.text = ''
    entry.tool = ''
    for (const record of frame.records) applyEvent(entry, record.event)
    publish(entry, entry.tool !== '' ? 'tool' : 'idle')
    return
  }
  if (frame.type === 'event') {
    applyEvent(entry, frame.event)
    return
  }
  applyAssistantFrame(entry, frame.frame)
}

/**
 * The live state of the sessions the board watches.
 *
 * The source owns one channel per watched session and opens it with the first
 * watcher: the board watches a session while a pointer rests on its mark, and
 * stops watching when the pointer leaves. A closed channel leaves no stream
 * behind on the Host.
 * @param follow - the Session Remote's follow method.
 * @returns the live state source.
 */
export function createSessionLiveSource(follow: SessionLiveFollow): SessionLiveSource {
  const entries = new Map<string, LiveEntry>()

  /** The entry of one session, created on the first watch. */
  const entryOf = (sessionId: string): LiveEntry => {
    const existing = entries.get(sessionId)
    if (existing !== undefined) return existing
    const entry: LiveEntry = {
      listeners: new Set(),
      state: { ...CONNECTING_STATE },
      text: '',
      tool: '',
      updatedAt: 0,
      timer: undefined,
      controller: undefined,
    }
    entries.set(sessionId, entry)
    return entry
  }

  /** Follow one session until the watcher leaves or the channel ends. */
  const run = async (sessionId: string, entry: LiveEntry): Promise<void> => {
    const controller = new AbortController()
    entry.controller = controller
    try {
      const stream = follow({
        address: { kind: 'session', sessionId: sessionId as SessionId },
        assistantStream: true,
      }, controller.signal)
      for await (const frame of stream) {
        if (controller.signal.aborted) break
        applyFrame(entry, frame)
      }
      if (!controller.signal.aborted) publish(entry, entry.state.status === 'writing' ? 'idle' : entry.state.status)
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error('[dsh-tasks-flow] the live session channel failed', error)
        publish(entry, 'offline')
      }
    } finally {
      if (entry.controller === controller) entry.controller = undefined
    }
  }

  return {
    read: (sessionId: string): SessionLiveState => entries.get(sessionId)?.state ?? CONNECTING_STATE,
    subscribe: (sessionId: string, listener: () => void): (() => void) => {
      const entry = entryOf(sessionId)
      entry.listeners.add(listener)
      if (entry.listeners.size === 1 && entry.controller === undefined) void run(sessionId, entry)
      listener()
      return () => {
        entry.listeners.delete(listener)
        if (entry.listeners.size > 0) return
        entry.controller?.abort()
        entry.controller = undefined
        if (entry.timer !== undefined) {
          clearTimeout(entry.timer)
          entry.timer = undefined
        }
        entries.delete(sessionId)
      }
    },
  }
}

/** The live state source the board's cards read. */
const SessionLiveContext = createContext<SessionLiveSource | undefined>(undefined)

/**
 * The provider of the live session state.
 * @param props - the source and the board under it.
 * @returns the board with its live session state.
 */
export function SessionLiveProvider({ source, children }: {
  source: SessionLiveSource | undefined
  children: ReactNode
}): ReactNode {
  return <SessionLiveContext.Provider value={source}>{children}</SessionLiveContext.Provider>
}

/**
 * The live state source of the board (absent when the deployment serves no
 * session channel).
 * @returns the source, or undefined.
 */
export function useSessionLiveSource(): SessionLiveSource | undefined {
  return useContext(SessionLiveContext)
}

/**
 * The live state of one session.
 *
 * The session is watched only while `active` holds: the board starts watching
 * when the pointer reaches the session mark and stops when it leaves, so an
 * unwatched card holds no channel.
 * @param source - the live state source.
 * @param sessionId - the watched session (absent when the card has none).
 * @param active - whether the session is watched right now.
 * @returns the session's live state.
 */
export function useSessionLiveState(
  source: SessionLiveSource | undefined,
  sessionId: string | undefined,
  active: boolean,
): SessionLiveState {
  const [state, setState] = useState<SessionLiveState>(CONNECTING_STATE)
  useEffect(() => {
    if (!active || source === undefined || sessionId === undefined) return
    setState(source.read(sessionId))
    return source.subscribe(sessionId, () => { setState(source.read(sessionId)) })
  }, [active, source, sessionId])
  return state
}
