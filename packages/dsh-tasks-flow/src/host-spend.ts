/**
 * The board's own daily spend ledger: the tokens the board's own work spent
 * today, counted from the session event stream and persisted beside the
 * board's own task ledger.
 *
 * What is counted is board work and nothing else: the sessions the board
 * opened for a card, the sessions it continued for a rerun, and the subagent
 * sessions those sessions delegated into. The operator's own conversation is
 * not board work, so it never spends the board's budget.
 *
 * Why the board keeps its own file rather than reading a shared one: only the
 * board knows which sessions are its own, and a counter that lives in another
 * plugin's file is measurable only where that plugin is mounted — the cap of a
 * board that must work on its own would read zero and refuse nothing. The
 * price is a second writer of spend state in one process; the board's ledger
 * is already the single writer of task state, and this file is written by the
 * same plugin, in the same directory, with the same atomic write.
 *
 * Durability: the day's totals are written to disk atomically, so a Host
 * restart does not hand the day back for free. A flush is debounced by a few
 * seconds, so a crash inside that window loses at most the tokens of the
 * events that had not been written yet — the cap then under-counts by that
 * amount and never over-counts.
 *
 * A file that cannot be read is quarantined rather than trusted, and the day
 * it covered is marked unmeasurable: the gates answer "cannot see" and refuse
 * nothing, because a cap that cannot read its own source must never decide
 * that no work may run.
 * @module @local/dsh-tasks-flow/host-spend
 */

import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dshHome } from './dsh-home.ts'

/** Current shape version of the persisted spend ledger. */
const SPEND_LEDGER_VERSION = 2

/** How long a fold waits before the day's totals reach the disk. */
const SPEND_FLUSH_DEBOUNCE_MS = 3_000

/** How many days of history the file keeps; older buckets are dropped. */
const SPEND_RETAIN_DAYS = 30

/** How many board sessions the file remembers; older ids are dropped. */
const SPEND_MAX_SESSIONS = 256

/**
 * One day's accumulated board spend.
 */
export interface SpendDay {
  /** Tokens the board's own sessions spent that day. */
  tokens: number
  /** Model calls those tokens came from. */
  calls: number
}

/**
 * The persisted shape of the board's own spend ledger.
 */
export interface SpendLedgerDocument {
  /** Shape version of this document. */
  version: number
  /** Local-date buckets, newest last. */
  days: Record<string, SpendDay>
  /** Board-owned session ids, so a Host restart keeps owning them. */
  sessions: string[]
  /**
   * What each board session spent, keyed by session id.
   *
   * The day buckets answer "how much did the board spend today"; these
   * answer "how much did this card's own run spend, and which model spent
   * it". A document written before this field carries no session totals: the
   * counter starts counting again from the upgrade, and the day buckets it
   * already holds stay untouched.
   */
  sessionTotals?: Record<string, SpendSessionTotals>
  /** The day whose totals were lost, when the file could not be read. */
  degraded?: { day: string; reason: string }
}

/**
 * What one board session spent.
 */
export interface SpendSessionTotals {
  /** Tokens the session spent. */
  tokens: number
  /** Model names the session's calls came from. */
  models: string[]
}

/**
 * The session shape the fold reads. The session event stream is declared by
 * the dsh-session package; the board reads the two header fields it needs
 * structurally, so it depends on the shape rather than on that package.
 */
export interface SpendSessionLike {
  /** The session's id. */
  readonly id: string
  /** The session's durable creation metadata. */
  readonly header?: {
    /** The session that created this one, for a subagent child. */
    readonly parentSession?: string
    /** Coarse product classification; `subagent` for a delegated child. */
    readonly origin?: string
  }
}

/**
 * The event shape the fold reads.
 */
export interface SpendEventLike {
  /** The appended event's type. */
  readonly type: string
  /** The appended event's payload. */
  readonly data?: unknown
}

/**
 * Local-date key (`YYYY-MM-DD`) of an instant: the bucketing the board's
 * spend ledger uses, so the cap and the ledger roll over at the same local
 * midnight.
 * @param ms - clock instant (ms epoch).
 * @returns the day key.
 */
export function spendDateKey(ms: number): string {
  const date = new Date(ms)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/**
 * The tokens one model call spent. Billed input is uncached input plus both
 * cache buckets; output already includes reasoning, so reasoning is
 * deliberately not added again.
 *
 * Anything that is not a finite token count contributes 0, so a usage record
 * written by another version degrades to a smaller reading instead of NaN.
 * @param usage - the usage record one model call reported.
 * @returns the tokens that call spent.
 */
export function spendTokensOf(usage: unknown): number {
  if (typeof usage !== 'object' || usage === null) return 0
  const fields = usage as { inputTokens?: unknown; outputTokens?: unknown; cacheReadTokens?: unknown; cacheWriteTokens?: unknown }
  let total = 0
  for (const field of [fields.inputTokens, fields.outputTokens, fields.cacheReadTokens, fields.cacheWriteTokens]) {
    if (typeof field === 'number' && Number.isFinite(field) && field > 0) total += field
  }
  return total
}

/**
 * Path of the board's own spend ledger for this DSH home.
 * @returns the absolute ledger path.
 */
export function spendLedgerPath(): string {
  return join(dshHome(), 'tasks-flow', 'spend-ledger.json')
}

/**
 * The board's own daily spend ledger: the fold that counts the board's own
 * sessions, and the file the totals survive a restart in.
 */
export class HostSpendLedger {
  private readonly file: string
  private readonly now: () => number
  private readonly warn: (message: string) => void
  private document: SpendLedgerDocument
  /** Board-owned session ids: the board's own, and the subagent children of those. */
  private readonly owned = new Set<string>()
  /** The session each adopted subagent child belongs to. */
  private readonly parents = new Map<string, string>()
  /** Pending debounce timer of the next write. */
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  /** Whether the document changed since the last write. */
  private dirty = false
  private disposed = false

  /**
   * @param options - where the ledger lives, which clock it reads, and where
   * it reports a problem.
   */
  constructor(options: { dir?: string; now?: () => number; warn?: (message: string) => void } = {}) {
    this.file = join(options.dir ?? join(dshHome(), 'tasks-flow'), 'spend-ledger.json')
    this.now = options.now ?? Date.now
    this.warn = options.warn ?? ((message: string) => { console.warn(message) })
    this.document = this.load()
    for (const id of this.document.sessions) this.owned.add(id)
  }

  /**
   * Claim one session as the board's own: the session the board opened for a
   * card, or the one it continued for a rerun.
   * @param sessionId - the session the board attached to an execution.
   */
  adoptSession(sessionId: string): void {
    if (this.owned.has(sessionId)) return
    this.owned.add(sessionId)
    this.rememberSession(sessionId)
    this.dirty = true
    this.scheduleFlush()
  }

  /**
   * Fold one appended session event into the day's totals, when the session
   * is the board's own work.
   *
   * A session the board did not open is not board work — unless it is a
   * subagent child of a session the board owns, which is the board's work
   * delegated one level down and is claimed here for the same reason.
   * @param session - the session the event was appended to.
   * @param event - the appended event.
   */
  observe(session: SpendSessionLike, event: SpendEventLike): void {
    try {
      if (!this.owns(session)) return
      if (event.type !== 'assistant/message') return
      const usage = (event.data as { usage?: unknown } | undefined)?.usage
      if (usage === undefined) return
      const tokens = spendTokensOf(usage)
      if (tokens <= 0) return
      const key = spendDateKey(this.now())
      const day = this.document.days[key] ?? { tokens: 0, calls: 0 }
      day.tokens += tokens
      day.calls += 1
      this.document.days[key] = day
      // The same call is also charged to the session it belongs to: the
      // delegated child's tokens are the board session's tokens, so the card
      // that opened the session is charged for the work it delegated.
      const owner = this.ownerSessionId(session)
      if (owner !== undefined) {
        const totals = this.document.sessionTotals?.[owner] ?? { tokens: 0, models: [] }
        totals.tokens += tokens
        const model = modelOf(event.data)
        if (model !== undefined && !totals.models.includes(model)) totals.models.push(model)
        this.document.sessionTotals = { ...(this.document.sessionTotals ?? {}), [owner]: totals }
      }
      this.dirty = true
      this.scheduleFlush()
    } catch {
      // A malformed event must never break the session loop.
    }
  }

  /**
   * What each board session spent, keyed by session id.
   *
   * The reader the board's feature cards count their own runs with: the
   * tokens of a session and the models they came from.
   * @returns the per-session totals the ledger knows.
   */
  sessionSpend(): ReadonlyMap<string, SpendSessionTotals> {
    return new Map(Object.entries(this.document.sessionTotals ?? {}))
  }

  /**
   * Whether one session is the board's own work.
   * @param session - the session to judge.
   * @returns true when the board owns the session.
   */
  owns(session: SpendSessionLike): boolean {
    if (this.owned.has(session.id)) return true
    const header = session.header
    // A delegated child is the board's work one level down: it names the
    // session that created it, and only a delegated child carries that
    // classification.
    if (header?.origin !== 'subagent') return false
    const parent = header.parentSession
    if (parent === undefined || !this.owned.has(parent)) return false
    this.owned.add(session.id)
    this.parents.set(session.id, parent)
    this.rememberSession(session.id)
    this.dirty = true
    this.scheduleFlush()
    return true
  }

  /**
   * The session a spent call belongs to: the board session itself, or the
   * board session a delegated child descends from.
   *
   * A child's tokens are the board's work one level down, so they are charged
   * to the session that delegated them — the card that opened that session is
   * the card that paid for them.
   * @param session - the session the call happened in.
   * @returns the owning session id, or undefined when the session is not the
   * board's work.
   */
  private ownerSessionId(session: SpendSessionLike): string | undefined {
    if (!this.owns(session)) return undefined
    let current = session.id
    const seen = new Set<string>()
    while (true) {
      if (seen.has(current)) return undefined
      seen.add(current)
      const parent = this.parents.get(current)
      if (parent === undefined) return current
      current = parent
    }
  }

  /**
   * Tokens the board's own work spent today, or undefined when the day cannot
   * be measured.
   *
   * Undefined is "cannot see", not "spent nothing": the caller fails open and
   * reports it, because a spend cap that cannot read its own source must
   * never decide that no work may run.
   * @param now - clock instant (ms epoch).
   * @returns today's token total, or undefined when the day is unmeasurable.
   */
  usedTokensToday(now: number = this.now()): number | undefined {
    const key = spendDateKey(now)
    if (this.document.degraded?.day === key) return undefined
    return this.document.days[key]?.tokens ?? 0
  }

  /**
   * Write the pending totals to the disk now.
   */
  flush(): void {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer)
      this.flushTimer = undefined
    }
    if (!this.dirty) return
    this.dirty = false
    try {
      this.write()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.warn(`[dsh-tasks-flow] spend ledger could not be written: ${detail}`)
    }
  }

  /**
   * Stop counting and write the pending totals once more.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.flush()
  }

  /** Arm the debounce that writes the document. */
  private scheduleFlush(): void {
    if (this.flushTimer !== undefined || this.disposed) return
    const timer = setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, SPEND_FLUSH_DEBOUNCE_MS)
    // The pending write must never keep a stopping Host alive.
    timer.unref?.()
    this.flushTimer = timer
  }

  /** Keep the remembered session list bounded and in insertion order. */
  private rememberSession(sessionId: string): void {
    const sessions = this.document.sessions.filter(id => id !== sessionId)
    sessions.push(sessionId)
    this.document.sessions = sessions.slice(-SPEND_MAX_SESSIONS)
  }

  /**
   * Read the persisted document, quarantining one that cannot be read.
   * @returns the loaded document, or an empty one with the day marked
   * unmeasurable.
   */
  private load(): SpendLedgerDocument {
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch {
      return emptyDocument()
    }
    try {
      const parsed = JSON.parse(raw) as Partial<SpendLedgerDocument>
      return {
        version: typeof parsed.version === 'number' ? parsed.version : SPEND_LEDGER_VERSION,
        days: normalizeDays(parsed.days),
        sessions: Array.isArray(parsed.sessions)
          ? parsed.sessions.filter((id): id is string => typeof id === 'string' && id !== '').slice(-SPEND_MAX_SESSIONS)
          : [],
        sessionTotals: normalizeSessionTotals(parsed.sessionTotals),
        ...(typeof parsed.degraded?.day === 'string' && parsed.degraded.day !== ''
          ? { degraded: { day: parsed.degraded.day, reason: typeof parsed.degraded.reason === 'string' ? parsed.degraded.reason : 'the ledger could not be read' } }
          : {}),
      }
    } catch (error) {
      // The file cannot be trusted: keep it as evidence and start over, with
      // the day it covered marked unmeasurable so no gate decides from a
      // total that was lost.
      const detail = error instanceof Error ? error.message : String(error)
      this.quarantine(detail)
      return { ...emptyDocument(), degraded: { day: spendDateKey(this.now()), reason: `the spend ledger could not be read: ${detail}` } }
    }
  }

  /**
   * Move an unreadable ledger aside instead of deleting it: the record is the
   * only evidence of what the board spent before the file broke.
   * @param reason - why the file was quarantined.
   */
  private quarantine(reason: string): void {
    try {
      renameSync(this.file, `${this.file}.corrupt-${this.now()}-${process.pid}-${crypto.randomUUID()}`)
    } catch {
      // A refused rename must not stop the board from counting again.
    }
    this.warn(`[dsh-tasks-flow] the spend ledger could not be read (${reason}); it was quarantined and today's spend cannot be measured`)
  }

  /** Atomic write of the document (0600, tmp + rename + fsync). */
  private write(): void {
    this.prune()
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp-${process.pid}`
    let fd: number | undefined
    try {
      fd = openSync(tmp, 'w', 0o600)
      writeFileSync(fd, JSON.stringify(this.document, null, 2), { encoding: 'utf8' })
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      try { chmodSync(tmp, 0o600) } catch { /* Windows ACLs own access */ }
      renameSync(tmp, this.file)
    } catch (error) {
      if (fd !== undefined) closeSync(fd)
      try { unlinkSync(tmp) } catch { /* best-effort temporary cleanup */ }
      throw error
    }
  }

  /** Drop the buckets and the remembered sessions that are no longer worth keeping. */
  private prune(): void {
    const cutoff = spendDateKey(this.now() - SPEND_RETAIN_DAYS * 86_400_000)
    for (const key of Object.keys(this.document.days)) {
      if (key < cutoff) delete this.document.days[key]
    }
    if (this.document.sessions.length > SPEND_MAX_SESSIONS) {
      this.document.sessions = this.document.sessions.slice(-SPEND_MAX_SESSIONS)
    }
    // A session the file no longer remembers is a session the board no longer
    // owns, so its totals go with it: the file keeps one bounded history.
    const remembered = new Set(this.document.sessions)
    for (const key of Object.keys(this.document.sessionTotals ?? {})) {
      if (!remembered.has(key)) delete this.document.sessionTotals?.[key]
    }
  }
}

/** An empty document, for a ledger that does not exist yet. */
function emptyDocument(): SpendLedgerDocument {
  return { version: SPEND_LEDGER_VERSION, days: {}, sessions: [], sessionTotals: {} }
}

/**
 * The model one model call came from.
 *
 * The assistant message carries the route that produced it, so the model name
 * is read from the message itself rather than guessed from the card's pinned
 * route: a card may run on a different model than the one it names.
 * @param data - the payload of one `assistant/message` event.
 * @returns the model name, or undefined when the payload carries none.
 */
function modelOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const message = (data as { message?: unknown }).message
  if (typeof message !== 'object' || message === null) return undefined
  const source = (message as { source?: unknown }).source
  if (typeof source !== 'object' || source === null) return undefined
  const model = (source as { model?: unknown }).model
  return typeof model === 'string' && model !== '' ? model : undefined
}

/**
 * Read the persisted per-session totals, keeping only the well-formed ones.
 * @param totals - the raw totals of a loaded document.
 * @returns the totals that carry a finite token count.
 */
function normalizeSessionTotals(totals: unknown): Record<string, SpendSessionTotals> {
  if (typeof totals !== 'object' || totals === null) return {}
  const result: Record<string, SpendSessionTotals> = {}
  for (const [key, value] of Object.entries(totals as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const tokens = (value as { tokens?: unknown }).tokens
    if (typeof tokens !== 'number' || !Number.isFinite(tokens)) continue
    const models = (value as { models?: unknown }).models
    result[key] = {
      tokens,
      models: Array.isArray(models)
        ? models.filter((model): model is string => typeof model === 'string' && model !== '')
        : [],
    }
  }
  return result
}

/**
 * Read the persisted day buckets, keeping only the well-formed ones.
 * @param days - the raw buckets of a loaded document.
 * @returns the buckets that carry a finite token count.
 */
function normalizeDays(days: unknown): Record<string, SpendDay> {
  if (typeof days !== 'object' || days === null) return {}
  const result: Record<string, SpendDay> = {}
  for (const [key, value] of Object.entries(days as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const tokens = (value as { tokens?: unknown }).tokens
    const calls = (value as { calls?: unknown }).calls
    if (typeof tokens !== 'number' || !Number.isFinite(tokens)) continue
    result[key] = {
      tokens,
      calls: typeof calls === 'number' && Number.isFinite(calls) ? calls : 0,
    }
  }
  return result
}
