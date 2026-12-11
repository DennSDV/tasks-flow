/**
 * The `usage.stats` answer: the aggregation of the host's own per-day token ledger.
 *
 * This half differs fundamentally from the two halves of `usage.ts`: those two read this process's own facts, while this
 * half reads the HTTP routes another plugin (`dsh-usage`) mounted on this host. So its way of being absent is
 * different too — the host simply not having that plugin mounted is a fact about this Mac (`no-usage-plugin`),
 * not an error; an unreachable route, a wrong shape or a timeout is what makes it `probe-failed`.
 *
 * Two iron rules run through this module:
 *
 * - Never invent a zero. The five buckets are always present in a row, but that says "this row was read": an aggregation that
 *   could not be read answers `probe-failed` with a short reason and never passes off the previous round's values as this one's. A day on
 *   the calendar with no entry in the host's ledger really had no usage — the host's own `/day` route answers
 *   all zeros for such a day too, so taking it as zero is relaying, not inventing.
 * - Once every 30 seconds on the host side. The same aggregation is read at most once per window, and concurrent calls
 *   merge into one: the ledger is a fact about this Mac, and one phone asking twice must not make the host read it twice.
 *
 * Two routes are read (both under that plugin's `/api/dsh-usage` prefix): `GET /overview` gives in one call
 * today's ledger, the ledger of the last 30 days that have records, and the observed spend; `GET /day?date=YYYY-MM-DD`
 * fills in one day. So one aggregation is 1 + K local loopback reads, and K is only other than 0 when the requested window is
 * deeper than the stretch `/overview` brings by itself, or this month's ledger is cut off by that stretch.
 * @module dsh-remote-bridge/core/usage-stats
 */

import { failureText } from './gateway-errors.ts'

/** How many days to answer when `days` is omitted. */
export const STATS_DAYS_DEFAULT = 14

/** How many days one answer carries at most: anything above is clamped to this number. */
export const STATS_DAYS_MAX = 60

/** How many times the same aggregation is read at most within this window (on this bridge's side). */
export const STATS_CACHE_TTL_MS = 30_000

/** How many aggregations of different windows are remembered at most; one screen open asks for one. */
export const STATS_CACHE_LIMIT = 8

/** How many milliseconds a day has; date arithmetic always goes through UTC, so daylight saving cannot make a day 23 or 25 hours long. */
const DAY_MS = 86_400_000

/** One row of a reading: five non-overlapping token buckets, unused meaning a real 0. */
export interface UsageBuckets {
  /** Input tokens that missed the cache. */
  readonly input: number
  /** Output tokens (including reasoning). */
  readonly output: number
  /** Input tokens that hit the cache. */
  readonly cacheRead: number
  /** Tokens written into the cache. */
  readonly cacheWrite: number
  /** Reasoning tokens, only present when the provider reported them. */
  readonly reasoning: number
}

/** One per-day row: the date key `YYYY-MM-DD` plus the five buckets. */
export interface UsageDayBucket extends UsageBuckets {
  /** The local date key `YYYY-MM-DD`. */
  readonly day: string
}

/** The observed real spend: the accumulated drop of the official account balance, in CNY. */
export interface UsageObservedSpend {
  /** The accumulated spend, in yuan. */
  readonly cny: number
  /** The moment of the balance observation this accumulation starts from (epoch ms). */
  readonly since: number
}

/** The one returned when `usage.stats` can be read. */
export interface UsageStatsView {
  /** The moment the host assembled this aggregation (epoch ms), not the moment this bridge answered. */
  readonly updatedAt: number
  /** Today in the host's local time. */
  readonly today: UsageBuckets
  /** This month in the host's local time, accumulated from the 1st to today. */
  readonly month: UsageBuckets
  /** One row per day in ascending date order within the requested window, at most `days` of them. */
  readonly days: UsageDayBucket[]
  /** This key exists only when the host has an observed spend. */
  readonly observedSpend?: UsageObservedSpend
}

/** The one returned when it cannot be read: why it cannot be read, not an error code. */
export interface UsageStatsUnsupported {
  /**
   * `no-usage-plugin` — this host does not have `dsh-usage` mounted (a fact about this Mac);
   * `probe-failed` — the route is unreachable, has the wrong shape, or timed out.
   */
  readonly unsupported: 'no-usage-plugin' | 'probe-failed'
  /** A short reason, only for `probe-failed`. */
  readonly reason?: string
}

/** The `usage.stats` answer body. */
export type UsageStatsAnswer = UsageStatsView | UsageStatsUnsupported

/**
 * The result of one read of a host route.
 *
 * `missing` is a case of its own, because "the route does not exist" and "the route answered wrong" are two answers in the protocol:
 * the first says that host does not have the plugin mounted, the second says this read did not happen.
 */
export type UsageStatsOutcome =
  | { readonly kind: 'answer'; readonly body: unknown }
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly reason: string }

/** The two host routes, handed over in the shape this module needs. */
export interface UsageStatsTransport {
  /** `GET /api/dsh-usage/overview`。 */
  overview(): Promise<UsageStatsOutcome>
  /**
   * `GET /api/dsh-usage/day?date=<day>`。
   * @param day - the local date key `YYYY-MM-DD`.
   */
  day(day: string): Promise<UsageStatsOutcome>
}

/** Every input for constructing a {@link UsageStatsReader}. */
export interface UsageStatsReaderOptions {
  /** The routes are resolved again on every read, so a late-mounted host route is read too. */
  readonly transport: () => UsageStatsTransport | undefined
  /** The clock the cache window is read with. */
  readonly now: () => number
  /** Where a failed read lands. */
  readonly log: (message: string) => void
  /** The cache window; the default is {@link STATS_CACHE_TTL_MS}. */
  readonly ttlMs?: number
}

/** The few fields of one aggregation this module uses, after the shape was read. */
interface OverviewFacts {
  readonly updatedAt: number
  readonly todayKey: string
  readonly today: UsageBuckets
  readonly rows: Map<string, UsageBuckets>
  readonly availableDays: readonly string[]
  readonly observedSpend?: UsageObservedSpend
}

/**
 * The read service behind `usage.stats`, one per host and shared by every connection.
 *
 * The cache and the merging are both kept apart per window value: two clients asking for 14 days and for 30 days are two different
 * aggregations, but within their own windows neither makes the host read twice.
 */
export class UsageStatsReader {
  readonly #options: UsageStatsReaderOptions
  readonly #cache = new Map<number, { readonly at: number; readonly answer: UsageStatsAnswer }>()
  readonly #inFlight = new Map<number, Promise<UsageStatsAnswer>>()

  /**
   * @param options - the host route resolver, the clock and the log.
   */
  constructor(options: UsageStatsReaderOptions) {
    this.#options = options
  }

  /**
   * The usage aggregation of one window.
   *
   * The window value is first clamped into `[1, 60]`: neither the days below nor the days above are the client's to decide, and "ask for 1000
   * days" must not make this bridge walk 1000 calendar entries.
   * @param days - how many days.
   * @returns the one that was read, or why it could not be read.
   */
  async stats(days: number): Promise<UsageStatsAnswer> {
    const window = clampStatsDays(days)
    const cached = this.#cache.get(window)
    if (cached !== undefined && this.#options.now() - cached.at < this.#ttl()) return cached.answer
    const running = this.#inFlight.get(window)
    if (running !== undefined) return await running
    const settle = (answer: UsageStatsAnswer): UsageStatsAnswer => {
      this.#remember(window, answer)
      this.#inFlight.delete(window)
      return answer
    }
    const read = this.#read(window)
      .then(settle, (error: unknown) => settle({ unsupported: 'probe-failed', reason: failureText(error) }))
    this.#inFlight.set(window, read)
    return await read
  }

  /**
   * Read one aggregation.
   *
   * First one `/overview`: it gives in a single call today's ledger, the ledger of the last 30 days that have records, and the observed spend.
   * Only when the requested window is deeper than that stretch, or this month's ledger is cut off by it (31 days squeezed into 30 can
   * only happen on the last day of some month), the missing days are read by `availableDays` — only the days that really
   * have records are filled in, and the remaining calendar days are taken as real zeros.
   * @param window - the days already clamped into the legal range.
   * @returns the one that was read, or why it could not be read.
   */
  async #read(window: number): Promise<UsageStatsAnswer> {
    const transport = this.#transport()
    if (transport === undefined) return { unsupported: 'probe-failed', reason: 'no host usage route' }
    const overview = await transport.overview()
    if (overview.kind === 'missing') return { unsupported: 'no-usage-plugin' }
    if (overview.kind === 'failed') return { unsupported: 'probe-failed', reason: overview.reason }
    const facts = overviewFactsOf(overview.body)
    if (facts === undefined) return { unsupported: 'probe-failed', reason: 'unrecognized overview shape' }
    const filled = await this.#fill(transport, facts, window)
    if (typeof filled === 'string') return { unsupported: 'probe-failed', reason: filled }
    return {
      updatedAt: facts.updatedAt,
      today: facts.today,
      month: monthBucketsOf(filled, facts.todayKey),
      days: windowDaysOf(filled, facts.todayKey, window),
      ...(facts.observedSpend === undefined ? {} : { observedSpend: facts.observedSpend }),
    }
  }

  /**
   * Fill in the requested window and this month's missing days that have records from `/day`.
   *
   * Only the intersection of two sets is filled: the days that really have records (named in `availableDays`) and the days
   * falling into one of the two date stretches this time looks at (the requested window, or this month). Both stretches are short,
   * so K has an upper bound: at most `window - 30` days more than that stretch within the window, at most 31 days this month. Filling in not a single day is the norm.
   * @param transport - the host routes.
   * @param facts - the `/overview` whose shape was already read.
   * @param window - the requested number of days.
   * @returns the filled rows, or a short reason (a failed fill answers no aggregation at all).
   */
  async #fill(transport: UsageStatsTransport, facts: OverviewFacts, window: number): Promise<Map<string, UsageBuckets> | string> {
    const rows = new Map(facts.rows)
    const oldest = shiftDay(facts.todayKey, -(window - 1))
    const month = facts.todayKey.slice(0, 7)
    const wanted = facts.availableDays.filter(day => !rows.has(day)
      && ((day >= oldest && day <= facts.todayKey) || day.startsWith(month)))
    if (wanted.length === 0) return rows
    const answers = await Promise.all(wanted.map(async day => ({ day, outcome: await transport.day(day) })))
    for (const { day, outcome } of answers) {
      if (outcome.kind === 'failed') return outcome.reason
      if (outcome.kind === 'missing') return `the day route is missing ${day}`
      const buckets = dayBucketsOf(outcome.body)
      if (buckets === undefined) return `unrecognized day shape for ${day}`
      rows.set(day, buckets)
    }
    return rows
  }

  /** One resolution of the host routes; a throwing resolution is treated as "no routes". */
  #transport(): UsageStatsTransport | undefined {
    try {
      return this.#options.transport()
    } catch (error) {
      this.#options.log(`the host usage routes could not be resolved: ${failureText(error)}`)
      return undefined
    }
  }

  /** Remember one aggregation (read or not read) and keep the capacity bound. */
  #remember(window: number, answer: UsageStatsAnswer): void {
    this.#cache.delete(window)
    this.#cache.set(window, { at: this.#options.now(), answer })
    while (this.#cache.size > STATS_CACHE_LIMIT) {
      const oldest = this.#cache.keys().next()
      if (oldest.done === true) return
      this.#cache.delete(oldest.value)
    }
  }

  /** The cache window. */
  #ttl(): number {
    return this.#options.ttlMs ?? STATS_CACHE_TTL_MS
  }
}

/**
 * Clamp the days the client sent into a legal window.
 * @param days - the days the client sent.
 * @returns an integer between `[1, 60]`; the default 14 days when it is not a finite number.
 */
export function clampStatsDays(days: number): number {
  if (!Number.isFinite(days)) return STATS_DAYS_DEFAULT
  return Math.min(STATS_DAYS_MAX, Math.max(1, Math.floor(days)))
}

/** All five buckets at zero: the real reading of a day with no usage. */
function emptyBuckets(): UsageBuckets {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
}

/** The sum of two buckets. */
function addBuckets(left: UsageBuckets, right: UsageBuckets): UsageBuckets {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
    reasoning: left.reasoning + right.reasoning,
  }
}

/**
 * One cell of the host ledger folded into the five buckets.
 *
 * A row with one of the five numbers missing is not accepted at all: reading only the input and inventing a zero for the
 * reasoning that was not read turns "I do not know" into "there is none".
 * @param value - one cell of the host's `UsageTokenTotals`.
 * @returns the five buckets, undefined when the shape does not match.
 */
function bucketsOfTotals(value: unknown): UsageBuckets | undefined {
  if (!isRecord(value)) return undefined
  const input = countOf(value.inputTokens)
  const output = countOf(value.outputTokens)
  const cacheRead = countOf(value.cacheReadTokens)
  const cacheWrite = countOf(value.cacheWriteTokens)
  const reasoning = countOf(value.reasoningTokens)
  if (input === undefined || output === undefined || cacheRead === undefined || cacheWrite === undefined || reasoning === undefined) return undefined
  return { input, output, cacheRead, cacheWrite, reasoning }
}

/** One row of a day: `/day` wraps it in `{ok:true, day:{...}}`. */
function dayBucketsOf(body: unknown): UsageBuckets | undefined {
  if (!isRecord(body)) return undefined
  return bucketsOfTotals(isRecord(body.day) ? body.day.totals : undefined)
}

/** A non-negative finite number; the host writes token counts as integers. */
function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** The few fields of `/overview` this module uses; undefined when the shape does not match. */
function overviewFactsOf(body: unknown): OverviewFacts | undefined {
  if (!isRecord(body)) return undefined
  const updatedAt = countOf(body.updatedAt)
  const usage = isRecord(body.usage) ? body.usage : undefined
  if (updatedAt === undefined || usage === undefined) return undefined
  const today = isRecord(usage.today) ? usage.today : undefined
  const todayKey = typeof today?.date === 'string' ? today.date : undefined
  const todayBuckets = bucketsOfTotals(today?.totals)
  if (todayKey === undefined || !isDayKey(todayKey) || todayBuckets === undefined) return undefined
  const rows = new Map<string, UsageBuckets>()
  const listed = usage.days
  if (!Array.isArray(listed)) return undefined
  for (const row of listed) {
    if (!isRecord(row) || typeof row.date !== 'string' || !isDayKey(row.date)) return undefined
    const buckets = bucketsOfTotals(row.totals)
    if (buckets === undefined) return undefined
    rows.set(row.date, buckets)
  }
  const availableDays: string[] = []
  if (Array.isArray(usage.availableDays)) {
    for (const day of usage.availableDays) if (typeof day === 'string' && isDayKey(day)) availableDays.push(day)
  }
  const spend = isRecord(usage.observedSpend) ? usage.observedSpend : undefined
  const cny = countOf(spend?.cny)
  const since = countOf(spend?.since)
  const observedSpend = cny === undefined || since === undefined ? undefined : { cny, since }
  return {
    updatedAt,
    todayKey,
    today: todayBuckets,
    rows,
    availableDays,
    ...(observedSpend === undefined ? {} : { observedSpend }),
  }
}

/** One row per day in ascending date order within the window; a day the ledger does not carry is a real zero. */
function windowDaysOf(rows: Map<string, UsageBuckets>, todayKey: string, window: number): UsageDayBucket[] {
  const oldest = shiftDay(todayKey, -(window - 1))
  const days: UsageDayBucket[] = []
  for (let index = 0; index < window; index += 1) {
    const day = shiftDay(oldest, index)
    days.push({ day, ...(rows.get(day) ?? emptyBuckets()) })
  }
  return days
}

/** This month's accumulation: only this month's rows, the other days are real zeros. */
function monthBucketsOf(rows: Map<string, UsageBuckets>, todayKey: string): UsageBuckets {
  const month = todayKey.slice(0, 7)
  let total = emptyBuckets()
  for (const [day, buckets] of rows) if (day.startsWith(month)) total = addBuckets(total, buckets)
  return total
}

/**
 * A date key shifted by a number of days.
 *
 * UTC is used so that daylight saving cannot turn "add one day" into 23 or 25 hours: what is added here is a calendar day.
 * @param day - the date key `YYYY-MM-DD`.
 * @param delta - how many days to add or subtract, negative going back.
 * @returns the new date key.
 */
export function shiftDay(day: string, delta: number): string {
  const number = dayNumberOf(day)
  if (number === undefined) return day
  const shifted = new Date(number + delta * DAY_MS)
  const year = shifted.getUTCFullYear()
  const month = `${shifted.getUTCMonth() + 1}`.padStart(2, '0')
  const date = `${shifted.getUTCDate()}`.padStart(2, '0')
  return `${year}-${month}-${date}`
}

/**
 * Whether `YYYY-MM-DD` is a day that really exists.
 * @param value - the text to judge.
 * @returns true when the format is right and the day exists.
 */
export function isDayKey(value: string): boolean {
  return dayNumberOf(value) !== undefined
}

/** A date key folded into a UTC day number; undefined when the format is wrong or the day does not exist. */
function dayNumberOf(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const date = Number(value.slice(8, 10))
  const ms = Date.UTC(year, month - 1, date)
  const parsed = new Date(ms)
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== date) return undefined
  return ms
}

/** A plain object readable by index. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
