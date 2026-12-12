/**
 * Live session state behind the board's session mark.
 *
 * The card of a running task carries a session mark: the icon that opens the
 * execution session of the card's latest run. The mark itself says nothing
 * about what that session is doing right now, so a pointer resting on it opens
 * a window that follows the session live: the answer it writes at this moment,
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
import { toolCallDetail } from './tool-detail.ts'

/**
 * How long the live state waits before it tells its watchers. A model answer
 * arrives as a stream of small chunks; painting each of them would repaint the
 * board on every word, so the state is published in small batches instead.
 */
export const LIVE_NOTIFY_MS = 120

/**
 * How many lines of history the live state keeps. The window that shows the
 * session's text has room for a real transcript, so the history keeps more
 * lines than a glance would need; it is still bounded, and the oldest lines
 * are the ones dropped first: the newest lines are the ones the operator is
 * missing.
 */
export const LIVE_HISTORY_LINES = 24

/**
 * The longest one history line may be. A model answer can run to thousands of
 * characters; the window shows the line as it is, so the limit is the same
 * one the live segment itself carries.
 */
export const LIVE_HISTORY_LINE_CHARS = 4_000

/** The raw text one segment may hold before its head is dropped. */
const LIVE_SEGMENT_CHARS = 4_000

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

/** What one line of the session's history stands for. */
export type SessionLiveLineKind =
  /** The model's own reasoning, before it writes the answer. */
  | 'reasoning'
  /** The answer the model writes. */
  | 'answer'
  /** A tool the session calls. */
  | 'tool'

/** One line of the session's recent activity. */
export interface SessionLiveLine {
  /** What the line stands for. */
  readonly kind: SessionLiveLineKind
  /** The line's text (a tool line carries the tool's name). */
  readonly text: string
  /**
   * The one line that says what the line is about: what the tool read,
   * searched or ran. Absent when the session said nothing more than the
   * tool's name.
   */
  readonly detail?: string
}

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
  /**
   * The recent activity of the session, oldest line first: its reasoning, the
   * answer it writes and the tools it calls. A window that showed only the
   * current status line forgot everything the session did a moment ago, so
   * the window keeps a history instead.
   */
  readonly history: readonly SessionLiveLine[]
}

/** The state a session shows before its channel opened. */
const CONNECTING_STATE: SessionLiveState = { status: 'connecting', text: '', tool: '', updatedAt: 0, history: [] }

/**
 * One line of the session's history while it is being written. The public
 * {@link SessionLiveLine} is the same object once the line is done; `open` only
 * marks the line the stream still extends.
 */
interface LiveLine {
  /** What the line stands for. */
  readonly kind: SessionLiveLineKind
  /** The line's text, extended while the line is open. */
  text: string
  /** The tool call's id, for a tool line that must not be counted twice. */
  readonly callId?: string
  /** The stream still writes into this line. */
  open: boolean
  /** The tool call's arguments, as the session carries them. */
  args: string
  /** The one line that says what the tool call is about. */
  detail: string
  /**
   * The session's own record of the call already reached this line: its
   * arguments are whole, so a streamed fragment must not be added to them.
   */
  committed: boolean
}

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
  /** The recent activity, oldest line first (see {@link SessionLiveState.history}). */
  history: LiveLine[]
  /**
   * Where the current attempt began in `history`, so its streamed lines can be
   * replaced by the message the attempt commits. Absent when no stream began.
   */
  attemptMark: number | undefined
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

/** What one content block of an assistant message stands for. */
interface MessageBlock {
  /** The block's kind: reasoning, the answer, or a tool call. */
  readonly kind: SessionLiveLineKind
  /** The block's text (a tool line carries the tool's name). */
  readonly text: string
  /** The one line that says what a tool call is about. */
  readonly detail?: string
  /** The tool call's arguments, raw as the session carries them. */
  readonly args?: string
}

/**
 * The blocks of an assistant message's content.
 * @param content - the message content.
 * @returns one entry per block the hint can show, in message order.
 */
function messageBlocks(content: unknown): MessageBlock[] {
  if (!Array.isArray(content)) return []
  const blocks: MessageBlock[] = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const candidate = block as { type?: unknown; text?: unknown; name?: unknown; arguments?: unknown }
    if (candidate.type === 'reasoning' && typeof candidate.text === 'string') {
      blocks.push({ kind: 'reasoning', text: candidate.text })
      continue
    }
    if (candidate.type === 'text' && typeof candidate.text === 'string') {
      blocks.push({ kind: 'answer', text: candidate.text })
      continue
    }
    if (candidate.type === 'tool-call' && typeof candidate.name === 'string') {
      const args = typeof candidate.arguments === 'string' ? candidate.arguments : ''
      blocks.push({ kind: 'tool', text: candidate.name, detail: toolCallDetail(candidate.name, args), args })
    }
  }
  return blocks
}

/**
 * The text an assistant message carries (its answer, without reasoning).
 * @param content - the message content.
 * @returns the answer text.
 */
function messageText(content: unknown): string {
  return messageBlocks(content)
    .filter((block) => block.kind === 'answer')
    .map((block) => block.text)
    .join('')
}

/**
 * Read one assistant stream chunk.
 * @param chunk - the streamed chunk.
 * @returns the activity it adds, or undefined.
 */
function chunkActivity(chunk: unknown): (MessageBlock & { readonly callId?: string; readonly argsDelta?: string }) | undefined {
  if (chunk === null || typeof chunk !== 'object') return undefined
  const candidate = chunk as { type?: unknown; text?: unknown; name?: unknown; id?: unknown; argumentsDelta?: unknown }
  const callId = typeof candidate.id === 'string' ? candidate.id : undefined
  if (candidate.type === 'reasoning-delta' && typeof candidate.text === 'string') {
    return { kind: 'reasoning', text: candidate.text, callId }
  }
  if (candidate.type === 'text-delta' && typeof candidate.text === 'string') {
    return { kind: 'answer', text: candidate.text, callId }
  }
  if (candidate.type === 'tool-call-delta') {
    // The name comes with the first fragment of a call, the arguments arrive
    // in pieces: a fragment without a name still belongs to the call.
    const name = typeof candidate.name === 'string' ? candidate.name : ''
    const argsDelta = typeof candidate.argumentsDelta === 'string' ? candidate.argumentsDelta : ''
    return { kind: 'tool', text: name, callId, argsDelta }
  }
  return undefined
}

/**
 * Cut a line down to the tail the bubble shows.
 * @param text - the line's text.
 * @param max - the longest text the line may hold.
 * @returns the trimmed text.
 */
function clampLine(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length > max ? trimmed.slice(trimmed.length - max) : trimmed
}

/**
 * Add one line of activity to the session's history.
 *
 * A streamed answer arrives as many small chunks, so consecutive chunks of the
 * same kind extend the line the previous chunk opened instead of adding a new
 * one; any other activity closes that line first.
 * @param entry - the watched session.
 * @param kind - what the line stands for.
 * @param text - the line's text.
 * @param options - the tool call's own data: its id, its arguments and the
 * one line that says what the call is about.
 */
function addLine(entry: LiveEntry, kind: SessionLiveLineKind, text: string, options: {
  /** The tool call's id, for a tool line. */
  readonly callId?: string
  /** The tool call's arguments, raw as the session carries them. */
  readonly args?: string
  /** The one line that says what the tool call is about. */
  readonly detail?: string
} = {}): void {
  const trimmed = text.trim()
  if (kind === 'tool') {
    const existing = options.callId === undefined
      ? undefined
      : entry.history.find((line) => line.kind === 'tool' && line.callId === options.callId)
    if (existing !== undefined) {
      // The same call, seen twice: the session's own record of the call
      // carries the whole arguments, so it wins over a streamed fragment.
      if ((options.args ?? '') !== '') {
        existing.args = options.args ?? ''
        existing.committed = true
      }
      if ((options.detail ?? '') !== '') existing.detail = options.detail ?? ''
      return
    }
    if (trimmed === '') return
    for (const line of entry.history) line.open = false
    entry.history.push({
      kind,
      text: clampLine(trimmed, LIVE_SEGMENT_CHARS),
      open: false,
      args: options.args ?? '',
      detail: options.detail ?? '',
      committed: (options.args ?? '') !== '',
      ...(options.callId === undefined ? {} : { callId: options.callId }),
    })
  } else {
    if (trimmed === '') return
    const last = entry.history[entry.history.length - 1]
    if (last !== undefined && last.open && last.kind === kind) {
      last.text = clampLine(`${last.text}${trimmed}`, LIVE_SEGMENT_CHARS)
    } else {
      for (const line of entry.history) line.open = false
      entry.history.push({ kind, text: clampLine(trimmed, LIVE_SEGMENT_CHARS), open: true, args: '', detail: '', committed: false })
    }
  }
  if (entry.history.length > LIVE_HISTORY_LINES) {
    entry.history.splice(0, entry.history.length - LIVE_HISTORY_LINES)
  }
}

/**
 * The tool line of one call, when the history holds it.
 * @param entry - the watched session.
 * @param callId - the tool call's id.
 * @returns the line, or undefined when the call is not in the history.
 */
function toolLineOf(entry: LiveEntry, callId: string | undefined): LiveLine | undefined {
  if (callId === undefined) return undefined
  return entry.history.find((line) => line.kind === 'tool' && line.callId === callId)
}

/**
 * Record a streamed tool call.
 *
 * The name of a call arrives with its first fragment, the arguments arrive in
 * pieces, and the detail line grows with them: the operator sees what the
 * session reads while it reads it, not only after the call is over.
 * @param entry - the watched session.
 * @param name - the tool's name.
 * @param callId - the tool call's id.
 * @param argsDelta - the fragment of the call's arguments.
 */
function addToolChunk(entry: LiveEntry, name: string, callId: string | undefined, argsDelta: string): void {
  let line = toolLineOf(entry, callId)
  if (line === undefined) {
    if (name.trim() === '') return
    addLine(entry, 'tool', name, { callId })
    line = toolLineOf(entry, callId)
    if (line === undefined) return
  }
  if (argsDelta === '') return
  // The session's own record of the call is whole: a fragment that arrives
  // after it would only spoil the arguments.
  if (line.committed) return
  line.args += argsDelta
  line.detail = toolCallDetail(line.text, line.args)
}

/**
 * Finish the lines the current attempt streamed and add the lines the attempt
 * committed in their place. A cancelled attempt is followed by another stream
 * that repeats part of the same answer, so the streamed lines are dropped
 * rather than doubled.
 * @param entry - the watched session.
 * @param content - the committed message content.
 */
function commitLines(entry: LiveEntry, content: unknown): void {
  const blocks = messageBlocks(content)
  if (entry.attemptMark !== undefined) {
    entry.history.splice(entry.attemptMark, entry.history.length - entry.attemptMark)
    entry.attemptMark = undefined
  }
  for (const line of entry.history) line.open = false
  for (const block of blocks) {
    addLine(entry, block.kind, block.text, block.kind === 'tool' ? { detail: block.detail, args: block.args } : {})
    const added = entry.history[entry.history.length - 1]
    if (added !== undefined) added.open = false
  }
}

/**
 * Publish the entry's state and tell its watchers.
 * @param entry - the watched session.
 * @param status - what the session does right now.
 * @param updatedAt - the instant of the activity (kept when omitted).
 */
function publish(entry: LiveEntry, status: SessionLiveStatus, updatedAt?: number): void {
  if (updatedAt !== undefined) entry.updatedAt = updatedAt
  entry.state = {
    status,
    text: entry.text,
    tool: entry.tool,
    updatedAt: entry.updatedAt,
    history: entry.history.map((line) => ({
      kind: line.kind,
      text: clampLine(line.text, LIVE_HISTORY_LINE_CHARS),
      ...(line.detail === '' ? {} : { detail: line.detail }),
    })),
  }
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
    commitLines(entry, content)
    publish(entry, 'idle', event.time)
    return
  }
  if (event.type === 'tool/call') {
    const name = typeof data.name === 'string' ? data.name : ''
    const callId = typeof data.callId === 'string' ? data.callId : undefined
    const args = typeof data.arguments === 'string' ? data.arguments : ''
    entry.tool = name
    addLine(entry, 'tool', name, { callId, args, detail: toolCallDetail(name, args) })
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
    for (const line of entry.history) line.open = false
    entry.attemptMark = entry.history.length
    publish(entry, 'writing')
    return
  }
  if (frame.type === 'chunk') {
    const activity = chunkActivity(frame.chunk)
    if (activity !== undefined) {
      if (activity.kind === 'tool') {
        addToolChunk(entry, activity.text, activity.callId, activity.argsDelta ?? '')
        if (activity.text.trim() !== '') entry.tool = activity.text
      } else {
        addLine(entry, activity.kind, activity.text)
      }
      if (activity.kind === 'answer') entry.text += activity.text
    }
    publish(entry, 'writing', frame.time)
    return
  }
  if (entry.attemptMark !== undefined) {
    for (const line of entry.history) line.open = false
    entry.attemptMark = undefined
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
    entry.history = []
    entry.attemptMark = undefined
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
      history: [],
      attemptMark: undefined,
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
