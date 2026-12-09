/**
 * Read what a session spent from the session's own durable history.
 *
 * Why the board reads history at all: the live event stream only carries the
 * events this Host process saw. A session that ran before the board's spend
 * ledger existed — or before this Host was started — produced no event here,
 * so a ledger that counts only live events reports every older feature as
 * free. The session's own log is the record that does not depend on which
 * process was watching, so the board reads it once and keeps the reading.
 *
 * What is read: the tokens of the session's own model calls, the models those
 * calls came from, and the newest event sequence the reading covers. The
 * sequence is what makes the reading absolute — a live event at or below it
 * is already counted and must not be added again.
 *
 * What is not read: anything else in the log. The board counts tokens, not
 * conversation, so it walks the log for the usage records and ignores the
 * rest of the session's content.
 *
 * The reader is tolerant by design: a log it cannot find, cannot decompress
 * or cannot parse yields no reading at all rather than a partial one, because
 * a half-read session would publish a wrong total that looks like a fact.
 * @module @local/dsh-tasks-flow/host-spend-history
 */

import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createZstdDecompress, zstdDecompressSync } from 'node:zlib'
import { dshHome } from './dsh-home.ts'
import {
  isInheritedCutEvent,
  mergeSpendRoute,
  spendCallOf,
  spendRouteOfEvent,
  type SpendRoute,
} from './host-spend.ts'
import { addSpendKinds, emptySpendKinds, type SpendKinds } from './core/feature-spend.ts'
import { modelCallMs } from './core/model-time.ts'
import type { SpendModelTotals } from './host-spend.ts'

/**
 * What one session's own history says it spent.
 */
export interface SessionSpendReading {
  /** Tokens the session's model calls spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds: SpendKinds
  /** What each model the session's calls came from spent. */
  models: Record<string, SpendModelTotals>
  /** Milliseconds the session's models spent answering. */
  timeMs: number
  /** The newest event sequence the reading covers. */
  seq: number
  /** The session that delegated this one, for a subagent child. */
  parentSession?: string
}

/**
 * What the host's session store holds.
 *
 * The store groups sessions by workspace and keeps each session's log in its
 * own directory, so the index is what turns a session id into a log and a
 * session id into the session that delegated it.
 */
export interface SessionStoreIndex {
  /** The log file of each session, keyed by session id. */
  logs: Map<string, string>
  /** The session that delegated each session, keyed by session id. */
  parents: Map<string, string>
}

/**
 * The root of the host's session store.
 * @returns the sessions directory.
 */
export function sessionsRoot(): string {
  return join(dshHome(), 'sessions')
}

/** The indexes already built, keyed by the store root they describe. */
const indexes = new Map<string, Promise<SessionStoreIndex>>()

/**
 * Index the host's session store.
 *
 * The index is built once per store root: it reads the header of every
 * session's log, which is where the delegation link lives, so a delegated
 * child can be found without guessing its id.
 * @param root - the session store root.
 * @returns the index of that store.
 */
export function sessionStoreIndex(root: string): Promise<SessionStoreIndex> {
  const cached = indexes.get(root)
  if (cached !== undefined) return cached
  const building = buildSessionStoreIndex(root)
  indexes.set(root, building)
  return building
}

/**
 * Read every session's log header of one store.
 * @param root - the session store root.
 * @returns the index of that store.
 */
async function buildSessionStoreIndex(root: string): Promise<SessionStoreIndex> {
  const index: SessionStoreIndex = { logs: new Map(), parents: new Map() }
  let groups: string[]
  try {
    groups = readdirSync(root)
  } catch {
    return index
  }
  for (const group of groups) {
    const groupDir = join(root, group)
    let sessions: string[]
    try {
      sessions = readdirSync(groupDir)
    } catch {
      continue
    }
    for (const sessionId of sessions) {
      const log = sessionLogOf(join(groupDir, sessionId))
      if (log === undefined) continue
      index.logs.set(sessionId, log)
      const header = await readLogHeader(log)
      const parent = header?.parentSession
      if (typeof parent === 'string' && parent !== '') index.parents.set(sessionId, parent)
    }
  }
  return index
}

/**
 * The sessions one session delegated into.
 * @param sessionId - the delegating session.
 * @param index - the store index.
 * @returns the ids of the delegated children.
 */
export function childSessionsOf(sessionId: string, index: SessionStoreIndex): string[] {
  const children: string[] = []
  for (const [child, parent] of index.parents) {
    if (parent === sessionId) children.push(child)
  }
  return children
}

/**
 * Read what one session spent from its own log.
 * @param sessionId - the session to read.
 * @param root - the session store root (test seam).
 * @returns the reading, or undefined when the session has no readable log.
 */
export async function readSessionSpend(sessionId: string, root: string = sessionsRoot()): Promise<SessionSpendReading | undefined> {
  const index = await sessionStoreIndex(root)
  const log = index.logs.get(sessionId)
  if (log === undefined) return undefined
  const text = readLogText(log)
  if (text === undefined) return undefined
  return readSpendFromLog(text)
}

/**
 * Find the log file of one session.
 * @param dir - the session's own directory.
 * @returns the log path, or undefined when the session has none.
 */
function sessionLogOf(dir: string): string | undefined {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return undefined
  }
  const log = names
    .filter(name => name.startsWith('session') && name.includes('.jsonl'))
    .sort()
    .at(-1)
  return log === undefined ? undefined : join(dir, log)
}

/**
 * Read the header of one log, which is its first line.
 *
 * Only the beginning of the log is decompressed: the header is the first
 * line, and a whole log is megabytes.
 * @param path - the log path.
 * @returns the header record, or undefined when it cannot be read.
 */
async function readLogHeader(path: string): Promise<Record<string, unknown> | undefined> {
  const prefix = await readLogPrefix(path)
  if (prefix === undefined) return undefined
  const line = prefix.split('\n', 1)[0] ?? ''
  const parsed = parseLine(line)
  return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
}

/**
 * Read the beginning of one log.
 * @param path - the log path.
 * @returns the first lines of the log, or undefined when it cannot be read.
 */
async function readLogPrefix(path: string): Promise<string | undefined> {
  if (!path.endsWith('.zstd')) {
    try {
      return readFileSync(path, 'utf8').slice(0, 8_192)
    } catch {
      return undefined
    }
  }
  if (typeof createZstdDecompress !== 'function') return undefined
  return await new Promise<string | undefined>((resolve) => {
    let text = ''
    let settled = false
    const finish = (value: string | undefined): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const source = createReadStream(path)
      const decompressor = createZstdDecompress()
      decompressor.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8')
        if (text.includes('\n')) {
          decompressor.destroy()
          source.destroy()
          finish(text)
        }
      })
      decompressor.on('error', () => { source.destroy(); finish(undefined) })
      decompressor.on('end', () => { finish(text) })
      source.on('error', () => { decompressor.destroy(); finish(undefined) })
      source.pipe(decompressor)
    } catch {
      finish(undefined)
    }
  })
}

/**
 * Read one log file as text.
 *
 * A compressed log is decompressed whole: the usage records sit anywhere in
 * it, so a prefix would answer only part of the question.
 * @param path - the log path.
 * @returns the log text, or undefined when it cannot be read.
 */
function readLogText(path: string): string | undefined {
  try {
    const bytes = readFileSync(path)
    if (!path.endsWith('.zstd')) return bytes.toString('utf8')
    if (typeof zstdDecompressSync !== 'function') return undefined
    return zstdDecompressSync(bytes).toString('utf8')
  } catch {
    return undefined
  }
}

/**
 * Read the spend of one session from its log text.
 *
 * A session that forked from another one carries the history it inherited
 * ahead of its own work, and the tagged marker says where that history ends:
 * everything up to the marker was already counted on the session it forked
 * from, so this session is charged for its own work only. A plain marker of
 * the same type is not a cut and changes nothing.
 *
 * The route a request declares is remembered as the log is walked, so an
 * assistant message that names no model of its own is still filed under the
 * route the session runs on.
 *
 * The time the models worked is read from the same walk: every event carries
 * the clock, so the gap between the event before a call and the call itself is
 * the model's own turn. The inherited history is left to the session it came
 * from, time included.
 * @param text - the log text.
 * @returns the reading, or undefined when the log carries no usable record.
 */
export function readSpendFromLog(text: string): SessionSpendReading | undefined {
  const lines = text.split('\n')
  // The first line is the session's own header: it names the session that
  // delegated this one, which is what makes a child's tokens the parent's.
  const header = parseLine(lines[0] ?? '')
  const parentSession = typeof (header as { parentSession?: unknown } | undefined)?.parentSession === 'string'
    ? (header as { parentSession: string }).parentSession
    : undefined
  let tokens = 0
  let timeMs = 0
  let seq = 0
  let cut = 0
  let kinds = emptySpendKinds()
  let route: SpendRoute | undefined
  const models: Record<string, SpendModelTotals> = {}
  const events: { type: string; seq: number | undefined; time: number | undefined; data: unknown }[] = []
  for (const line of lines) {
    if (line.trim() === '') continue
    const event = parseLine(line)
    if (event === undefined) continue
    const record = event as { type?: unknown; seq?: unknown; time?: unknown; data?: unknown }
    if (typeof record.type !== 'string') continue
    const eventSeq = typeof record.seq === 'number' && Number.isFinite(record.seq) ? record.seq : undefined
    const eventTime = typeof record.time === 'number' && Number.isFinite(record.time) ? record.time : undefined
    events.push({ type: record.type, seq: eventSeq, time: eventTime, data: record.data })
  }
  // The cut is the last tagged inherited marker in the log.
  for (const event of events) {
    if (event.seq === undefined) continue
    if (!isInheritedCutEvent({ type: event.type, data: event.data })) continue
    if (event.seq > cut) cut = event.seq
  }
  // The clock of the event before the call: the moment the model was asked.
  let asked: number | undefined
  for (const event of events) {
    if (event.seq !== undefined && event.seq > seq) seq = event.seq
    if (event.type === 'request/header' || event.type === 'request/context') {
      const declared = spendRouteOfEvent(event.type, event.data)
      if (declared !== undefined) route = mergeSpendRoute(declared, route)
      asked = event.time ?? asked
      continue
    }
    if (event.type !== 'assistant/message') {
      asked = event.time ?? asked
      continue
    }
    // The inherited history was already counted on the session it came from.
    if (event.seq !== undefined && event.seq <= cut) {
      asked = event.time ?? asked
      continue
    }
    const call = spendCallOf(event.data, route)
    if (call === undefined) {
      asked = event.time ?? asked
      continue
    }
    // How long the model worked on this call: from the moment it was asked to
    // the moment its answer arrived.
    const callMs = modelCallMs(asked, event.time)
    tokens += call.tokens
    timeMs += callMs
    kinds = addSpendKinds(kinds, call.kinds)
    if (call.model !== undefined) {
      const entry = models[call.model] ?? { tokens: 0, kinds: emptySpendKinds(), timeMs: 0 }
      entry.tokens += call.tokens
      entry.kinds = addSpendKinds(entry.kinds, call.kinds)
      entry.timeMs = (entry.timeMs ?? 0) + callMs
      models[call.model] = entry
    }
    asked = event.time ?? asked
  }
  if (tokens <= 0 && timeMs <= 0 && parentSession === undefined) return undefined
  return {
    tokens,
    timeMs,
    kinds,
    models,
    seq,
    ...(parentSession === undefined ? {} : { parentSession }),
  }
}

/**
 * Parse one log line.
 * @param line - the line to parse.
 * @returns the parsed record, or undefined when the line is not JSON.
 */
function parseLine(line: string): unknown {
  if (line.trim() === '') return undefined
  try {
    return JSON.parse(line) as unknown
  } catch {
    return undefined
  }
}
