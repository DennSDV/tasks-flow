/**
 * The board's own spend ledger: the tokens the board's own work spent, counted
 * from the session event stream and persisted beside the board's own task
 * ledger.
 *
 * What is counted is board work and nothing else: the sessions the board
 * opened for a card, the session it continued for a rerun, and the subagent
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
 * Two readings live in the file. The day buckets answer "how much did the
 * board spend today" for the cap, and they count only the calls this Host
 * observed while it ran. The per-session totals answer "what did this card's
 * own run cost, and which model spent it" for the feature cards, and they can
 * also be recovered from a session's own durable history — a session that ran
 * before this Host existed never produced an event here, so without a
 * recovery the board would report every old feature as free.
 *
 * Durability: the totals are written to disk atomically, so a Host restart
 * does not hand the day back for free. A flush is debounced by a few seconds,
 * so a crash inside that window loses at most the tokens of the events that
 * had not been written yet — the cap then under-counts by that amount and
 * never over-counts.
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
import { addSpendKinds, emptySpendKinds, type SpendKinds } from './core/feature-spend.ts'
import { modelCallMs } from './core/model-time.ts'

/**
 * Current shape version of the persisted spend ledger.
 *
 * v5 files a call under `provider/model` instead of the bare model name, the
 * way the sibling cost plugin names a route, so a file written before that
 * is read again from the sessions' own history instead of being trusted.
 *
 * v6 adds the time the models spent answering: a file written before it
 * carries no time at all, so it is read again from the sessions' own history
 * before the board reports how long the feature took.
 */
const SPEND_LEDGER_VERSION = 6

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
  /**
   * Which session delegated which: a delegated child's id and the board
   * session that delegated it.
   *
   * The link is kept so a delegated child's tokens stay the work of the card
   * that opened the delegating session, and so a restart keeps that fact.
   */
  sessionParents?: Record<string, string>
  /**
   * The sessions whose reading was written before the current shape.
   *
   * Such a reading names its models the old way, so it is read again from the
   * session's own history. The reading itself stays until that read settles,
   * so a session whose log is gone keeps the tokens it really spent.
   */
  staleSessions?: string[]
  /** The day whose totals were lost, when the file could not be read. */
  degraded?: { day: string; reason: string }
}

/**
 * What one board session spent, as it is persisted.
 *
 * The split is optional because a file written before the split existed
 * carries none: such a reading is pending a fresh one, not a reading whose
 * split is zero.
 */
export interface SpendSessionTotals {
  /** Tokens the session spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds?: SpendKinds
  /** What each model the session's calls came from spent. */
  models: Record<string, SpendModelTotals>
  /**
   * Milliseconds the session's models spent answering.
   *
   * The time is optional because a file written before it existed carries
   * none: such a reading is pending a fresh one, not a reading whose time is
   * zero.
   */
  timeMs?: number
  /**
   * The newest event sequence the reading covers.
   *
   * A recovered reading is absolute — it covers the whole log up to this
   * sequence — so a live event at or below it is already counted and must not
   * be added a second time.
   */
  seq?: number
}

/**
 * What one model spent inside one session.
 */
export interface SpendModelTotals {
  /** Tokens that model spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds: SpendKinds
  /** Milliseconds that model spent answering. */
  timeMs?: number
}

/**
 * What one model spent inside one session, as the board reads it.
 *
 * The time is always present here: a persisted reading without one is read
 * again from the session's own history before it reaches this shape.
 */
export interface SpendModelReading {
  /** Tokens that model spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds: SpendKinds
  /** Milliseconds that model spent answering. */
  timeMs: number
}

/**
 * What one board session spent, as the board reads it.
 *
 * The split is always present here: a persisted reading without one is read
 * again from the session's own history before it reaches this shape.
 */
export interface SpendSessionReading {
  /** Tokens the session spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds: SpendKinds
  /** What each model the session's calls came from spent. */
  models: Record<string, SpendModelReading>
  /** Milliseconds the session's models spent answering. */
  timeMs: number
  /** The newest event sequence the reading covers. */
  seq?: number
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
  /** The appended event's sequence number within its session. */
  readonly seq?: number
  /** The appended event's clock, in ms epoch. */
  readonly time?: number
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
 * How one model call's tokens split by what they were spent on.
 *
 * The three buckets are the ones the provider's usage report names: the
 * input the model read, the cache it read and wrote, and the output it wrote
 * (reasoning included). The cache's two halves are added together: they are
 * the same kind of spend, and the operator asks whether the cache was used,
 * not which half of it.
 * @param usage - the usage record one model call reported.
 * @returns the call's tokens split by input, cache and output.
 */
export function spendKindsOf(usage: unknown): SpendKinds {
  if (typeof usage !== 'object' || usage === null) return emptySpendKinds()
  const fields = usage as { inputTokens?: unknown; outputTokens?: unknown; cacheReadTokens?: unknown; cacheWriteTokens?: unknown }
  const read = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  return {
    input: read(fields.inputTokens),
    cache: read(fields.cacheReadTokens) + read(fields.cacheWriteTokens),
    output: read(fields.outputTokens),
  }
}

/**
 * One model call as the session log reports it: what it spent and which model
 * spent it.
 */
export interface SpendCall {
  /** Tokens the call spent. */
  tokens: number
  /** How those tokens split by input, cache and output. */
  kinds: SpendKinds
  /**
   * The route the call came from, as `provider/model`.
   *
   * The key names the provider first, so two providers that serve the same
   * model name stay apart.
   */
  model?: string
}

/**
 * The route a call came from: who served it and which model it was.
 */
export interface SpendRoute {
  /** The provider that served the call. */
  provider?: string
  /** The model that served the call. */
  model?: string
}

/**
 * Read one text field of a record.
 * @param value - the raw value.
 * @returns the text, or undefined when the value carries none.
 */
function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * The route an assistant message names for itself.
 *
 * The message carries the route that produced it, so the model is read from
 * the message itself rather than guessed from the card's pinned route: a card
 * may run on a different model than the one it names.
 * @param data - the payload of one `assistant/message` event.
 * @returns the route the message names, or undefined when it names none.
 */
export function spendRouteOf(data: unknown): SpendRoute | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const message = (data as { message?: unknown }).message
  if (typeof message !== 'object' || message === null) return undefined
  const source = (message as { source?: unknown }).source
  if (typeof source !== 'object' || source === null) return undefined
  const provider = readText((source as { provider?: unknown }).provider)
  const model = readText((source as { model?: unknown }).model)
  if (provider === undefined && model === undefined) return undefined
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
  }
}

/**
 * The route a request names: the header of a request, or its context.
 *
 * A request names the route it is about to run on, so it is the fallback for
 * an assistant message that carries no route of its own.
 * @param type - the event type.
 * @param data - the payload of that event.
 * @returns the route the event names, or undefined when it names none.
 */
export function spendRouteOfEvent(type: string, data: unknown): SpendRoute | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  if (type === 'request/header') {
    const config = (data as { header?: { config?: unknown } }).header?.config
    if (typeof config !== 'object' || config === null) return undefined
    const provider = readText((config as { provider?: unknown }).provider)
    const model = readText((config as { model?: unknown }).model)
    if (provider === undefined && model === undefined) return undefined
    return {
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
    }
  }
  if (type === 'request/context') {
    const provider = readText((data as { provider?: unknown }).provider)
    const model = readText((data as { model?: unknown }).model)
    if (provider === undefined && model === undefined) return undefined
    return {
      ...(provider === undefined ? {} : { provider }),
      ...(model === undefined ? {} : { model }),
    }
  }
  return undefined
}

/**
 * The route of one call: what the message names, over what the request named.
 *
 * A message that names one field of the route does not name the other, so the
 * missing half is taken from the route the request declared.
 * @param primary - the route the message names.
 * @param fallback - the route the last request named.
 * @returns the route of the call.
 */
export function mergeSpendRoute(
  primary: SpendRoute | undefined,
  fallback: SpendRoute | undefined,
): SpendRoute | undefined {
  if (primary === undefined) return fallback
  if (fallback === undefined) return primary
  return {
    provider: primary.provider ?? fallback.provider,
    model: primary.model ?? fallback.model,
  }
}

/**
 * The key one call's model is filed under.
 *
 * The key names the provider first and the model after it, the way the
 * sibling cost plugin files its routes: two providers may serve the same
 * model name, so the provider is part of the model's identity. A call that
 * names a model but no provider is filed under `unknown`, so every key splits
 * the same way.
 * @param route - the route of the call.
 * @returns the key, or undefined when the call names no model.
 */
export function spendModelKey(route: SpendRoute | undefined): string | undefined {
  if (route === undefined) return undefined
  const model = route.model
  if (model === undefined) return undefined
  const provider = route.provider ?? 'unknown'
  return `${provider}/${model}`
}

/**
 * Whether one event is the tagged inherited marker of a forked session.
 *
 * A session that forked from another one carries the history it inherited
 * ahead of its own work, and the marker says where that history ends. A
 * plain marker of the same type only says that a seed ended, so it is not a
 * cut and must not be treated as one.
 * @param event - the event to judge.
 * @returns true when the event marks an inherited cut.
 */
export function isInheritedCutEvent(event: unknown): boolean {
  if (typeof event !== 'object' || event === null) return false
  const record = event as { type?: unknown; data?: unknown }
  if (record.type !== 'session/end-seed') return false
  if (typeof record.data !== 'object' || record.data === null) return false
  return (record.data as { inherited?: unknown }).inherited === true
}

/**
 * One model call as the session log reports it.
 *
 * The assistant message carries both the usage and the route that produced
 * it, so the model name is read from the message itself rather than guessed
 * from the card's pinned route: a card may run on a different model than the
 * one it names.
 *
 * A message that names no route falls back to the route the last request
 * declared, so a call is never filed under nothing while the session knows
 * which route it runs on.
 * @param data - the payload of one `assistant/message` event.
 * @param fallback - the route the last request of that session declared.
 * @returns the call's tokens and model, or undefined when the payload carries
 * no usage.
 */
export function spendCallOf(data: unknown, fallback?: SpendRoute): SpendCall | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const usage = (data as { usage?: unknown }).usage
  if (usage === undefined) return undefined
  const tokens = spendTokensOf(usage)
  if (tokens <= 0) return undefined
  const kinds = spendKindsOf(usage)
  const model = spendModelKey(mergeSpendRoute(spendRouteOf(data), fallback))
  return model === undefined ? { tokens, kinds } : { tokens, kinds, model }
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
  /** The route each session last declared, so a call that names none is still filed. */
  private readonly routes = new Map<string, SpendRoute>()
  /**
   * The clock of the last event each session wrote.
   *
   * The time a model worked is the gap between the moment it was asked and
   * the moment its answer arrived, so the clock of the event before the call
   * is the moment the model was asked. A session whose first event this Host
   * saw is not counted: the moment it was asked is not known, and a guess
   * would count the Host's own downtime as the model's work.
   */
  private readonly lastEventTime = new Map<string, number>()
  /** The inherited cut of each session: everything up to it belongs to the parent. */
  private readonly cuts = new Map<string, number>()
  /** Pending debounce timer of the next write. */
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  /** Whether the document changed since the last write. */
  private dirty = false
  private disposed = false
  /**
   * A counter that changes whenever the spend changes.
   *
   * The board publishes it so a browser that already holds a snapshot can tell
   * that the tokens moved even though the task ledger did not: a card that is
   * running spends tokens without writing a card.
   */
  private revisionCounter = 0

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
    for (const [child, parent] of Object.entries(this.document.sessionParents ?? {})) {
      this.parents.set(child, parent)
    }
  }

  /**
   * The spend's revision: it changes whenever the totals change.
   * @returns the current revision.
   */
  revision(): number {
    return this.revisionCounter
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
   * @returns true when the event moved the totals.
  */
  observe(session: SpendSessionLike, event: SpendEventLike): boolean {
    try {
      if (!this.owns(session)) return false
      const eventTime = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : undefined
      // The clock of the event before the call: the moment the model was asked.
      const asked = this.lastEventTime.get(session.id)
      if (event.type === 'session/end-seed') {
        // A tagged marker is the inherited cut of a forked session: every
        // event up to it belongs to the session it forked from and is already
        // counted there, so this session is charged for its own work only.
        const data = event.data as { inherited?: unknown } | undefined
        if (data?.inherited === true && typeof event.seq === 'number') {
          const cut = this.cuts.get(session.id) ?? 0
          if (event.seq > cut) this.cuts.set(session.id, event.seq)
        }
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      if (event.type === 'request/header' || event.type === 'request/context') {
        // The route the session runs on: the fallback for a message that
        // carries no route of its own.
        const route = spendRouteOfEvent(event.type, event.data)
        if (route !== undefined) {
          this.routes.set(session.id, mergeSpendRoute(route, this.routes.get(session.id)) as SpendRoute)
        }
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      if (event.type !== 'assistant/message') {
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      const cut = this.cuts.get(session.id)
      if (cut !== undefined && event.seq !== undefined && event.seq <= cut) {
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      const call = spendCallOf(event.data, this.routes.get(session.id))
      if (call === undefined) {
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      const current = this.document.sessionTotals?.[session.id]
      // A reading recovered from the session's own history already covers
      // every event up to its cut, so an event at or below that cut is counted
      // once already and must not be added again.
      if (event.seq !== undefined && current?.seq !== undefined && event.seq <= current.seq) {
        if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
        return false
      }
      // How long the model worked on this call: from the moment it was asked
      // to the moment its answer arrived.
      const timeMs = modelCallMs(asked, eventTime)
      const key = spendDateKey(this.now())
      const day = this.document.days[key] ?? { tokens: 0, calls: 0 }
      day.tokens += call.tokens
      day.calls += 1
      this.document.days[key] = day
      // The call is charged to the session it happened in. A delegated child's
      // own reading is folded into the session that delegated it when the
      // board reads the totals, so the card that opened that session is
      // charged for the work it delegated.
      const totals = current ?? { tokens: 0, kinds: emptySpendKinds(), models: {} }
      totals.tokens += call.tokens
      totals.timeMs = (totals.timeMs ?? 0) + timeMs
      // A reading written before the split existed carries none; the first
      // live call starts the split, and the history read fills the rest.
      totals.kinds = addSpendKinds(totals.kinds ?? emptySpendKinds(), call.kinds)
      if (call.model !== undefined) {
        const model = totals.models[call.model] ?? { tokens: 0, kinds: emptySpendKinds(), timeMs: 0 }
        model.tokens += call.tokens
        model.kinds = addSpendKinds(model.kinds, call.kinds)
        model.timeMs = (model.timeMs ?? 0) + timeMs
        totals.models[call.model] = model
      }
      if (event.seq !== undefined) totals.seq = Math.max(totals.seq ?? 0, event.seq)
      if (eventTime !== undefined) this.lastEventTime.set(session.id, eventTime)
      this.document.sessionTotals = { ...(this.document.sessionTotals ?? {}), [session.id]: totals }
      this.dirty = true
      this.revisionCounter += 1
      this.scheduleFlush()
      return true
    } catch {
      // A malformed event must never break the session loop.
      return false
    }
  }

  /**
   * What each board session spent, keyed by the session that owns the work.
   *
   * The reader the board's feature cards count their own runs with: the
   * tokens of a session and the models they came from. A delegated child's
   * tokens belong to the session that delegated it, so the map is keyed by
   * that session and the child keeps no key of its own.
   * @returns the per-session totals the ledger knows.
   */
  sessionSpend(): ReadonlyMap<string, SpendSessionReading> {
    const folded = new Map<string, SpendSessionReading>()
    for (const [sessionId, own] of Object.entries(this.document.sessionTotals ?? {})) {
      const owner = this.ownerSessionId(sessionId)
      if (owner === undefined) continue
      const current = folded.get(owner) ?? { tokens: 0, kinds: emptySpendKinds(), models: {}, timeMs: 0 }
      current.tokens += own.tokens
      current.timeMs += own.timeMs ?? 0
      current.kinds = addSpendKinds(current.kinds, own.kinds ?? emptySpendKinds())
      for (const [model, modelSpend] of Object.entries(own.models)) {
        const entry: SpendModelReading = current.models[model] ?? { tokens: 0, kinds: emptySpendKinds(), timeMs: 0 }
        entry.tokens += modelSpend.tokens
        entry.kinds = addSpendKinds(entry.kinds, modelSpend.kinds ?? emptySpendKinds())
        entry.timeMs = (entry.timeMs ?? 0) + (modelSpend.timeMs ?? 0)
        current.models[model] = entry
      }
      if (own.seq !== undefined) current.seq = Math.max(current.seq ?? 0, own.seq)
      folded.set(owner, current)
    }
    return folded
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
   * Record the spend of one session, read from its own durable history.
   *
   * The reading is absolute: it covers the whole log up to `seq`, so the
   * live fold ignores every event at or below that cut and only adds what
   * comes after it.
   * @param sessionId - the session the reading belongs to.
   * @param spend - the tokens, the models, the input/cache/output split, and
   * the cut the reading covers.
   * @param parentSessionId - the session that delegated this one, for a
   * subagent child: its tokens are the parent's work one level down.
   */
  recoverSession(
    sessionId: string,
    spend: { tokens: number; kinds: SpendKinds; models: Record<string, SpendModelTotals>; seq: number; timeMs?: number },
    parentSessionId?: string,
  ): void {
    this.owned.add(sessionId)
    this.rememberSession(sessionId)
    if (parentSessionId !== undefined) {
      this.parents.set(sessionId, parentSessionId)
      this.document.sessionParents = { ...(this.document.sessionParents ?? {}), [sessionId]: parentSessionId }
    }
    this.document.sessionTotals = {
      ...(this.document.sessionTotals ?? {}),
      [sessionId]: {
        tokens: spend.tokens,
        kinds: { ...spend.kinds },
        models: Object.fromEntries(
          Object.entries(spend.models).map(([model, modelSpend]) => [
            model,
            { tokens: modelSpend.tokens, kinds: { ...modelSpend.kinds }, timeMs: modelSpend.timeMs ?? 0 },
          ]),
        ),
        timeMs: spend.timeMs ?? 0,
        seq: spend.seq,
      },
    }
    // The reading is now the current shape, so it is no longer stale.
    if ((this.document.staleSessions ?? []).includes(sessionId)) {
      this.document.staleSessions = (this.document.staleSessions ?? []).filter(id => id !== sessionId)
    }
    this.dirty = true
    this.revisionCounter += 1
    this.scheduleFlush()
  }

  /**
   * The sessions whose spend the ledger cannot answer yet.
   *
   * A session needs a reading when it has none at all (it ran before this
   * Host ever saw it), when its reading carries no cut (a file written before
   * the per-model split existed, whose models are only names and therefore
   * carry no share), or when its reading carries no input / cache / output
   * split (a file written before the split existed). Such a reading is read
   * again rather than reported with an empty split.
   * @param extra - session ids the caller knows of beyond the file's own.
   * @returns the sessions a history read would settle.
   */
  pendingSessions(extra: readonly string[] = []): string[] {
    const candidates = new Set<string>([...this.document.sessions, ...extra])
    const stale = new Set(this.document.staleSessions ?? [])
    const pending: string[] = []
    for (const sessionId of candidates) {
      const totals = this.document.sessionTotals?.[sessionId]
      if (totals === undefined) {
        pending.push(sessionId)
        continue
      }
      if (totals.seq === undefined || totals.kinds === undefined) {
        pending.push(sessionId)
        continue
      }
      // A reading written before the time existed carries none, so it is read
      // again rather than reported as a feature that took no time at all.
      if (totals.timeMs === undefined) {
        pending.push(sessionId)
        continue
      }
      // A reading written before the current shape names its models the old
      // way, so it is read again rather than reported as it was.
      if (stale.has(sessionId)) pending.push(sessionId)
    }
    return pending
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
    this.document.sessionParents = { ...(this.document.sessionParents ?? {}), [session.id]: parent }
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
   * @param sessionId - the session the call happened in.
   * @returns the owning session id, or undefined when the session is not the
   * board's work.
   */
  private ownerSessionId(sessionId: string): string | undefined {
    let current = sessionId
    const seen = new Set<string>()
    while (true) {
      if (seen.has(current)) return undefined
      seen.add(current)
      // Every step of the chain must be the board's own work: a child of a
      // session the board never opened is not the board's spend, however deep
      // the delegation went.
      if (!this.owned.has(current)) return undefined
      const parent = this.parents.get(current)
      if (parent === undefined) return current
      current = parent
    }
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
      const version = typeof parsed.version === 'number' ? parsed.version : 0
      const sessionTotals = normalizeSessionTotals(parsed.sessionTotals)
      // A file written before the current shape names its models the old way
      // and cannot answer for the current one, so its readings are read again
      // from the sessions' own history. The readings themselves stay until
      // that read settles: a session whose log is gone keeps the tokens it
      // really spent rather than dropping to zero.
      const stale = version < SPEND_LEDGER_VERSION
      const sessions = Array.isArray(parsed.sessions)
        ? parsed.sessions.filter((id): id is string => typeof id === 'string' && id !== '').slice(-SPEND_MAX_SESSIONS)
        : []
      return {
        version: typeof parsed.version === 'number' ? parsed.version : SPEND_LEDGER_VERSION,
        days: normalizeDays(parsed.days),
        sessions,
        sessionTotals,
        ...(stale
          ? { staleSessions: [...new Set([...sessions, ...Object.keys(sessionTotals)])] }
          : {}),
        // The delegation links do not depend on the shape of a reading, so
        // they survive: a child's tokens stay the work of the session that
        // delegated it even while its numbers are read again.
        sessionParents: normalizeSessionParents(parsed.sessionParents),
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
    for (const key of Object.keys(this.document.sessionParents ?? {})) {
      if (!remembered.has(key)) delete this.document.sessionParents?.[key]
    }
  }
}

/** An empty document, for a ledger that does not exist yet. */
function emptyDocument(): SpendLedgerDocument {
  return { version: SPEND_LEDGER_VERSION, days: {}, sessions: [], sessionTotals: {}, sessionParents: {} }
}

/**
 * Read the persisted day buckets, keeping only the well-formed ones.
 * @param days - the raw buckets of a loaded document.
 * @returns the buckets that carry a finite token count.
 */
function normalizeDays(days: unknown): Record<string, SpendDay> {
  if (typeof days !== 'object' || days === null || Array.isArray(days)) return {}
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

/**
 * Read the persisted per-session totals, keeping only the well-formed ones.
 *
 * A file written before the per-model split carries the tokens and the model
 * names but no per-model counts: the tokens are kept (they are a fact) and
 * the models are dropped (their counts are unknown), so the session is
 * pending a fresh reading rather than reporting a model it cannot prove.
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
    const seq = (value as { seq?: unknown }).seq
    const kinds = (value as { kinds?: unknown }).kinds
    const timeMs = (value as { timeMs?: unknown }).timeMs
    result[key] = {
      tokens,
      // A reading written before the split existed carries none, and says so:
      // the session is pending a fresh reading rather than split by zero.
      ...(typeof kinds === 'object' && kinds !== null ? { kinds: normalizeSpendKinds(kinds) } : {}),
      models: normalizeModelCounts(models),
      ...(typeof seq === 'number' && Number.isFinite(seq) ? { seq } : {}),
      ...(typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs >= 0 ? { timeMs } : {}),
    }
  }
  return result
}

/**
 * Read the input/cache/output split of one reading.
 *
 * A reading written before the split existed carries no split: its kinds stay
 * empty, and the session is pending a fresh reading rather than reporting a
 * split it cannot prove.
 * @param kinds - the raw kinds.
 * @returns the kinds that carry finite counts.
 */
function normalizeSpendKinds(kinds: unknown): SpendKinds {
  if (typeof kinds !== 'object' || kinds === null || Array.isArray(kinds)) return emptySpendKinds()
  const read = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const raw = kinds as { input?: unknown; output?: unknown; cache?: unknown }
  return {
    input: read(raw.input),
    cache: read(raw.cache),
    output: read(raw.output),
  }
}

/**
 * Read the per-model token counts of one session.
 *
 * A model entry of the older shape is a bare token count with no split; it is
 * read as a count whose input/cache/output split is unknown, which is what
 * makes the session pending a fresh reading.
 * @param models - the raw model counts.
 * @returns the counts that carry a finite token number.
 */
function normalizeModelCounts(models: unknown): Record<string, SpendModelTotals> {
  if (typeof models !== 'object' || models === null || Array.isArray(models)) return {}
  const result: Record<string, SpendModelTotals> = {}
  for (const [model, value] of Object.entries(models as Record<string, unknown>)) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value <= 0) continue
      result[model] = { tokens: value, kinds: emptySpendKinds() }
      continue
    }
    if (typeof value !== 'object' || value === null) continue
    const tokens = (value as { tokens?: unknown }).tokens
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) continue
    const timeMs = (value as { timeMs?: unknown }).timeMs
    result[model] = {
      tokens,
      kinds: normalizeSpendKinds((value as { kinds?: unknown }).kinds),
      ...(typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs >= 0 ? { timeMs } : {}),
    }
  }
  return result
}

/**
 * Read the persisted delegation links, keeping only the well-formed ones.
 * @param parents - the raw links of a loaded document.
 * @returns the links that name a parent.
 */
function normalizeSessionParents(parents: unknown): Record<string, string> {
  if (typeof parents !== 'object' || parents === null) return {}
  const result: Record<string, string> = {}
  for (const [child, parent] of Object.entries(parents as Record<string, unknown>)) {
    if (typeof parent !== 'string' || parent === '' || parent === child) continue
    result[child] = parent
  }
  return result
}
