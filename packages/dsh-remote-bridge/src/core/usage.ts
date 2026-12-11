/**
 * The two readings of `usage.v1`: what the next request of a session is composed of, and the balance of the account
 * behind some provider route; plus the aggregation of the host ledger of `usage.stats.v1` (see
 * `usage-stats.ts`, this module only forwards its reading).
 *
 * The first two halves are both "this process's own facts", so neither of them interrupts a session and neither writes to disk:
 *
 * - The session half folds the events the host broadcast to this process over `session/event`. The context window
 *   exists only if the host really broadcast it (the `contextWindow` of the latest `request/context`), and the
 *   composition is folded by this bridge from the text length, so `composition` always carries `estimated: true`: it is
 *   an estimate and never passes itself off as a host reading.
 * - The balance half sends one upstream request only when the route really points at the official origin and the
 *   credentials are really obtainable. The same provider plus credentials are used at most once within
 *   {@link BALANCE_CACHE_TTL_MS}, and concurrent calls merge into one; a 401, a timeout and a wrong shape all answer `probe-failed`, and none of them
 *   ever sends the previous round's stale value off as a new one.
 *
 * Host services always go through a structured face: a service that is not mounted means one reading fewer, not that the whole
 * method fails (`session-meta.ts` and `wire.ts` share the same reasoning).
 *
 * The session half has a third reading: when the host never broadcast a `request/context` window, the model catalog of that
 * route is asked (`GET {baseURL}/models`), and the window the model itself declares is put into
 * `modelContextWindow`. The two keys are never mixed — `contextWindow` is always the host's measured value,
 * `modelContextWindow` is always the model's declared value, so a client can tell which one to believe; when the host has broadcast a window,
 * this reading does not appear at all.
 * @module dsh-remote-bridge/core/usage
 */

import { failureText } from './gateway-errors.ts'
import { METHOD_USAGE_BALANCE, METHOD_USAGE_SESSION } from './protocol.ts'
import type { SessionStoreFace } from './session-meta.ts'
import { STATS_DAYS_DEFAULT, type UsageStatsAnswer, type UsageStatsReader } from './usage-stats.ts'

/** The two methods behind `usage.v1`: the capability gate is decided by this table. */
export const USAGE_METHODS: ReadonlySet<string> = new Set([METHOD_USAGE_SESSION, METHOD_USAGE_BALANCE])

/** The folding denominator: one token is about four UTF-8 bytes. */
export const BYTES_PER_TOKEN = 4

/** How many sessions the session fold remembers at most; the oldest one is dropped beyond that. */
export const USAGE_SESSIONS_MAX = 512

/**
 * The cache window of the host roster inside this process.
 *
 * The roster is only read when "the live session store has nothing and the event fold has nothing either", but one screen open may ask about
 * several in a row, so several existence decisions inside the same window share one read; the window is short because the roster itself
 * changes with every new session.
 */
export const ROSTER_CACHE_TTL_MS = 5_000

/** How often the same provider plus credentials may hit the upstream within this window. */
export const BALANCE_CACHE_TTL_MS = 60_000

/** The timeout of one upstream probe; a timeout is `probe-failed` just like a 401. */
export const BALANCE_PROBE_TIMEOUT_MS = 10_000

/** How many provider plus credential combinations the balance cache remembers at most. */
export const BALANCE_CACHE_LIMIT = 64

/**
 * How often the model catalog of a route is read within this window.
 *
 * The window in the catalog is a static fact the model declares itself and does not change because of one request, so this reading lasts much
 * longer than the balance one: ten minutes keeps up with a user changing the configuration without making every `usage.session`
 * call the upstream.
 */
export const MODEL_WINDOW_CACHE_TTL_MS = 600_000

/** The timeout of one model catalog probe; a timeout is "this read did not happen" just like a 404. */
export const MODEL_WINDOW_PROBE_TIMEOUT_MS = 5_000

/** How many routes the model catalog cache remembers at most. */
export const MODEL_WINDOW_CACHE_LIMIT = 32

/**
 * The official DeepSeek API origin.
 *
 * The balance endpoint is accounted per origin: only a route that really goes there can see the money of the official account.
 */
export const DEEPSEEK_API_ORIGIN = 'https://api.deepseek.com'

/** The official balance endpoint; amounts are in yuan, shaped like `balance_infos:[{currency,total_balance,...}]`. */
const DEEPSEEK_BALANCE_URL = `${DEEPSEEK_API_ORIGIN}/user/balance`

/** The provider route ids the official balance adapter accepts, the same list as the deepseek adapter of dsh-usage. */
const DEEPSEEK_ROUTES: ReadonlySet<string> = new Set(['deepseek', 'deepseek-official'])

/** The scope of a pi-ai credential record: one record is addressed by `<scope>/<id>`. */
const PI_AI_CREDENTIAL_SCOPE = 'llm-pi-ai'

/** The settings namespace of the pi-ai adapter. */
const PI_AI_SETTINGS_NS = 'llm-pi-ai'

/** The settings namespace of the official DeepSeek adapter. */
const DEEPSEEK_SETTINGS_NS = 'llm-deepseek'

/** The environment variable name read when the official adapter has no `apiKeyEnv` configured. */
const DEEPSEEK_API_KEY_ENV = 'DEEPSEEK_API_KEY'

/** The UTF-8 encoder: the host side and the browser side use the same implementation, so the length measure is the same everywhere. */
const encoder = new TextEncoder()

/** The fields of a session event this module reads; a structured read that imports no SDK event type. */
export interface UsageEventLike {
  readonly type: string
  readonly data?: unknown
}

/** The composition estimate of the next request of a session, in tokens, each of the three parts floored. */
export interface UsageComposition {
  /** The part folded from the text of the system message. */
  readonly system: number
  /** The part folded from the raw tools schema of the latest `request/header`. */
  readonly tools: number
  /** The part folded from the message text observed in the session. */
  readonly messages: number
  /** Always true: this is this bridge's estimate, the host never broadcast this number. */
  readonly estimated: true
}

/** The answer body of `usage.session`; an empty object when neither reading is obtainable. */
export interface UsageSessionAnswer {
  /** The context window the host broadcast; this key is absent when it never broadcast one. */
  readonly contextWindow?: number
  /**
   * The window the model catalog of the session's current route declares; it never appears when the host broadcast a `contextWindow`,
   * and it does not appear when the catalog cannot be read either.
   *
   * It and {@link contextWindow} are two sources: that one is measured by the host, this one is declared by the model. The two
   * must never be mixed, so the presence of this key itself means "the host has no measured value".
   */
  readonly modelContextWindow?: number
  /** The composition estimate; this key is absent when nothing at all was observed. */
  readonly composition?: UsageComposition
}

/** The cases `usage.balance` cannot support. */
export type UsageUnsupported = 'no-credential' | 'not-deepseek-route' | 'probe-failed'

/** The answer body of `usage.balance`: either the four amounts of a successful reading, or why it could not be read. */
export type UsageBalanceAnswer =
  | {
    readonly provider: string
    readonly currency: string
    readonly total: number
    readonly toppedUp: number
    readonly granted: number
    readonly updatedAt: number
  }
  | {
    readonly provider: string
    readonly unsupported: UsageUnsupported
    readonly reason?: string
  }

/** The four fields of a successful reading besides the provider and the timestamp. */
interface ParsedBalance {
  readonly currency: string
  readonly total: number
  readonly toppedUp: number
  readonly granted: number
}

/** The readings a session has accumulated inside this process. */
interface SessionFacts {
  /** The context window broadcast by the latest `request/context`. */
  contextWindow?: number
  /** The raw length of the tools schema of the latest `request/header`; undefined means it was never broadcast. */
  toolsBytes?: number
  /** The length of the text of the latest system message; undefined means it was never broadcast. */
  systemBytes?: number
  /** The accumulated length of the observed message text. */
  messagesBytes: number
  /** Whether any message event has been observed at all. */
  sawMessages: boolean
}

/**
 * The fold of session events: the context window a session broadcast last, and the raw length of its composition.
 *
 * Only a session that appeared in an event has a record, so "the host never broadcast" and "the value happens to be 0" are
 * two different things, and the answer never sends an unobserved part off as a reading.
 */
export class UsageTracker {
  readonly #limit: number
  readonly #facts = new Map<string, SessionFacts>()

  /**
   * @param limit - how many sessions to remember at most; the default is {@link USAGE_SESSIONS_MAX}.
   */
  constructor(limit = USAGE_SESSIONS_MAX) {
    this.#limit = limit
  }

  /**
   * Fold one session event in.
   *
   * Only four kinds of raw text change the readings are recognized: the window of `request/context`, the
   * tools schema of `request/header`, the system text of `system/message`, and the message text of `user/message`,
   * `assistant/message` and `tool/result`. Every other event leaves no record at all,
   * so a session that only ran tool events does not grow a composition out of thin air.
   * @param sessionId - the session the event belongs to.
   * @param event - the event the host broadcast.
   */
  record(sessionId: string, event: UsageEventLike): void {
    if (sessionId === '' || typeof event?.type !== 'string') return
    const data = event.data
    switch (event.type) {
      case 'request/context': {
        const window = contextWindowOf(data)
        if (window === undefined) return
        this.#factsFor(sessionId).contextWindow = window
        return
      }
      case 'request/header': {
        // A header counts as observed: a header without tools means "this request has no
        // tools", so the tools part is a real 0 rather than an unobserved one.
        const header = isRecord(data) ? data.header : undefined
        if (!isRecord(header)) return
        const tools = header.tools ?? []
        this.#factsFor(sessionId).toolsBytes = utf8Bytes(JSON.stringify(tools) ?? '')
        return
      }
      case 'system/message': {
        // The system prompt is derived history: the latest system message is the current prompt,
        // and the text that was replaced earlier must not be counted again.
        this.#factsFor(sessionId).systemBytes = utf8Bytes(messageText(messageOf(data)))
        return
      }
      case 'user/message':
      case 'assistant/message':
      case 'tool/result': {
        const facts = this.#factsFor(sessionId)
        facts.messagesBytes += utf8Bytes(messageText(messageOf(data)))
        facts.sawMessages = true
        return
      }
      default: return
    }
  }

  /**
   * Whether this process has observed this session.
   * @param sessionId - the session id.
   * @returns true when any relevant event was observed.
   */
  known(sessionId: string): boolean {
    return this.#facts.has(sessionId)
  }

  /**
   * The readings of a session; an empty object when neither is obtainable.
   *
   * An empty object rather than a zero: for a session that has broadcast no window and whose text was never observed,
   * this bridge knows nothing about its composition, and inventing a zero turns "I do not know" into "there is no content".
   * @param sessionId - the session id.
   * @returns the answer body, with the fields that could be observed.
   */
  answer(sessionId: string): UsageSessionAnswer {
    const facts = this.#facts.get(sessionId)
    const composition = facts === undefined ? undefined : compositionOf(facts)
    if (facts?.contextWindow === undefined && composition === undefined) return {}
    return {
      ...(facts?.contextWindow === undefined ? {} : { contextWindow: facts.contextWindow }),
      ...(composition === undefined ? {} : { composition }),
    }
  }

  /** Get (creating if needed) the record of a session, and keep the capacity bound. */
  #factsFor(sessionId: string): SessionFacts {
    const existing = this.#facts.get(sessionId)
    if (existing !== undefined) return existing
    const fresh: SessionFacts = { messagesBytes: 0, sawMessages: false }
    this.#facts.set(sessionId, fresh)
    while (this.#facts.size > this.#limit) {
      const oldest = this.#facts.keys().next()
      if (oldest.done === true) break
      this.#facts.delete(oldest.value)
    }
    return fresh
  }
}

/** A corner of the credential service: pi-ai records and external references. */
export interface CredentialStoreFace {
  readRecord(key: string): Promise<{ readonly kind?: string; readonly key?: string } | undefined>
  resolve(ref: string): Promise<{ readonly value?: string } | undefined>
}

/** A corner of the settings service: read a resolved section by namespace. */
export interface SettingsFace {
  get?(ns: string): unknown
  describe?(options?: unknown): readonly { readonly ns?: string; readonly value?: unknown }[]
}

/**
 * The host's own session roster.
 *
 * This is the same source as the `session.list` service, and therefore the source of the phone roster: it holds both the live
 * sessions and the sessions this process never observed and that are not even live right now. The live session store cannot answer half
 * of that question (`ctx.sessions.list()` only lists the sessions that entered the store), so the roster gets its own face.
 */
export interface SessionRosterFace {
  /**
   * The session ids in the roster.
   * @returns the id list; undefined when it cannot be read, and the caller falls back to "the roster is unknown".
   */
  ids(): Promise<readonly string[] | undefined>
}

/** The route of a session right now: which model of which provider the next step uses. */
export interface SessionRouteFace {
  /**
   * The current route of a session.
   *
   * The same fold as the `current` of `session.models`: the choice for the next step, then the one that was used,
   * and only then the catalog default — none of the three can be derived by this module itself, so it only forwards.
   * @param sessionId - the session id.
   * @returns the provider and model ids, or undefined when this route cannot be read.
   */
  current(sessionId: string): Promise<{ readonly provider: string; readonly model: string } | undefined>
}

/** The host services this module reads; every one of them may be absent. */
export interface UsageFaces {
  /** The store of live sessions: `usage.session` relies on it to tell "does not exist" from "exists but has no readings". */
  readonly sessions?: SessionStoreFace | undefined
  /** The host's own session roster: a session this process never observed proves it exists by it. */
  readonly roster?: SessionRosterFace | undefined
  /** The credential service: the source of the key for a balance probe. */
  readonly credentials?: CredentialStoreFace | undefined
  /** The settings service: the source of a route's `apiKeyEnv` and `baseURL`. */
  readonly settings?: SettingsFace | undefined
  /** The route of a session right now: the source of `modelContextWindow`. */
  readonly route?: SessionRouteFace | undefined
}

/** A corner of fetch used for upstream probes. */
export type FetchFace = (
  url: string,
  init?: { readonly headers?: Record<string, string>; readonly signal?: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>

/** Every input for constructing a {@link UsageService}. */
export interface UsageServiceOptions {
  /** The host services are resolved again on every read, so a late-mounted service is read too. */
  readonly faces: () => UsageFaces
  /** The clock the cache window and `updatedAt` are read with. */
  readonly now: () => number
  /** Where a host service that cannot be read lands. */
  readonly log: (message: string) => void
  /** The upstream probe; the default is this process's `fetch`. */
  readonly fetch?: FetchFace
  /** The balance cache window; the default is {@link BALANCE_CACHE_TTL_MS}. */
  readonly ttlMs?: number
  /** The timeout of one probe; the default is {@link BALANCE_PROBE_TIMEOUT_MS}. */
  readonly timeoutMs?: number
  /** The timeout of a model catalog probe; the default is {@link MODEL_WINDOW_PROBE_TIMEOUT_MS}. */
  readonly modelTimeoutMs?: number
  /** The aggregation of the host ledger; without it `usage.stats` answers `probe-failed`. */
  readonly stats?: UsageStatsReader
}

/**
 * The read service behind the two methods of `usage.v1`, one per host and shared by every connection.
 *
 * The session readings are facts of the host rather than of one device, and a balance is a fact of the account, so both halves
 * sit on the host side: one phone asking twice and two phones asking at once must both not make the upstream take one request more.
 */
export class UsageService {
  readonly #options: UsageServiceOptions
  readonly #tracker = new UsageTracker()
  readonly #cache = new Map<string, { readonly at: number; readonly answer: UsageBalanceAnswer }>()
  readonly #inFlight = new Map<string, Promise<UsageBalanceAnswer>>()
  /** The model catalog of every route (model id → the window it declares), and when it was read. */
  readonly #catalogs = new Map<string, { readonly at: number; readonly windows: ReadonlyMap<string, number> | undefined }>()
  readonly #catalogInFlight = new Map<string, Promise<ReadonlyMap<string, number> | undefined>>()
  /** The host roster read most recently, and when it was read. */
  #roster: { readonly at: number; readonly ids: ReadonlySet<string> | undefined } | undefined

  /**
   * @param options - the host service resolver, the clock and the upstream probe.
   */
  constructor(options: UsageServiceOptions) {
    this.#options = options
  }

  /**
   * Fold one host-broadcast session event in.
   *
   * An event that was never broadcast appears in no answer: this module reads no session log and fills no history in,
   * so a session that ended before the bridge was mounted can only be proven to exist by the live session store.
   * @param sessionId - the session the event belongs to.
   * @param event - the event itself.
   */
  record(sessionId: string, event: UsageEventLike): void {
    this.#tracker.record(sessionId, event)
  }

  /**
   * The context window and the composition estimate of a session.
   *
   * "Does not exist" and "exists but neither reading is obtainable" are two answers, and "exists" has three witnesses: the live session
   * store holds it, this process observed its events, or the host roster holds it. The first two are synchronous, so
   * the roster is only asked when both of them answer nothing — the roster is the only evidence for a session "this process never
   * observed and that is not live right now", and calling it non-existent would become a fake failure.
   *
   * When the roster cannot be read either, only the first two witnesses are left: answering undefined then is the protocol's
   * `unknown-session`, word for word the same as before the roster was added.
   * @param sessionId - the session id.
   * @returns the answer body, or undefined when this session does not exist.
   */
  async session(sessionId: string): Promise<UsageSessionAnswer | undefined> {
    if (!this.#live(sessionId) && !this.#tracker.known(sessionId) && !(await this.#inRoster(sessionId))) return undefined
    const answer = this.#tracker.answer(sessionId)
    // The host's measured value comes first and the two are never mixed: when a window was broadcast
    // this reading does not appear at all, and only a session without a measured value asks the model catalog.
    if (answer.contextWindow !== undefined) return answer
    const declared = await this.#modelContextWindow(sessionId)
    return declared === undefined ? answer : { ...answer, modelContextWindow: declared }
  }

  /**
   * The aggregation of the host's own per-day token ledger.
   *
   * The cache, the merging and the "read / not read" distinction all live in `usage-stats.ts`: that is a reading of another plugin's
   * HTTP routes, which is not the same kind of thing as the "this process's own facts" of the two halves of this section, so it gets
   * its own face. This method only forwards.
   * @param days - how many days; omitted means {@link STATS_DAYS_DEFAULT}.
   * @returns the ledger aggregation, or why it could not be read.
   */
  async stats(days?: number): Promise<UsageStatsAnswer> {
    const reader = this.#options.stats
    if (reader === undefined) return { unsupported: 'probe-failed', reason: 'no host usage route' }
    return await reader.stats(days ?? STATS_DAYS_DEFAULT)
  }

  /**
   * The balance of the account behind a provider route, in the official DeepSeek reading.
   *
   * The order of the decisions is the order in which upstream requests are saved: an id that is not an official route is not queried,
   * a route pointing at another origin is not queried, a route without obtainable credentials is not queried; only after all
   * three gates are passed do the cache and the probe come into play.
   * @param provider - the provider route id the client sent.
   */
  async balance(provider: string): Promise<UsageBalanceAnswer> {
    if (!DEEPSEEK_ROUTES.has(provider)) return { provider, unsupported: 'not-deepseek-route' }
    const faces = this.#faces()
    if (!officialRoute(provider, faces.settings)) return { provider, unsupported: 'not-deepseek-route' }
    const credential = await this.#credentialOf(provider, faces)
    if (credential === undefined) return { provider, unsupported: 'no-credential' }
    // The cache key carries a credential fingerprint: another key means another account and must not be passed off by the reading of the previous one.
const cacheKey = `${provider}\u0000${fingerprint(credential)}`
    const cached = this.#cache.get(cacheKey)
    if (cached !== undefined && this.#options.now() - cached.at < this.#ttl()) return cached.answer
    const running = this.#inFlight.get(cacheKey)
    if (running !== undefined) return await running
    const settle = (answer: UsageBalanceAnswer): UsageBalanceAnswer => {
      this.#remember(cacheKey, answer)
      this.#inFlight.delete(cacheKey)
      return answer
    }
    const probe = this.#probe(provider, credential)
      .then(settle, (error: unknown) => settle({ provider, unsupported: 'probe-failed', reason: failureText(error) }))
    this.#inFlight.set(cacheKey, probe)
    return await probe
  }

  /** One resolution of the host services; a throwing resolution is treated as "nothing is mounted". */
  #faces(): UsageFaces {
    try {
      return this.#options.faces()
    } catch (error) {
      this.#options.log(`the usage faces could not be resolved: ${failureText(error)}`)
      return {}
    }
  }

  /** Whether this session is in the host roster; no roster or an unreadable one is treated as "unknown". */
  async #inRoster(sessionId: string): Promise<boolean> {
    return (await this.#rosterIds())?.has(sessionId) === true
  }

  /**
   * The host roster inside one cache window.
   *
   * One screen open may ask about several sessions in a row, so the decisions inside the same window share one read; a failed read (or
   * this process having no roster source at all) caches undefined, that is "the roster is unknown", and the decision therefore
   * falls back to the two testimonies of the live session store and the event fold.
   */
  async #rosterIds(): Promise<ReadonlySet<string> | undefined> {
    const now = this.#options.now()
    if (this.#roster !== undefined && now - this.#roster.at < ROSTER_CACHE_TTL_MS) return this.#roster.ids
    let ids: ReadonlySet<string> | undefined
    try {
      const read = this.#faces().roster?.ids
      const listed = read === undefined ? undefined : await read()
      ids = listed === undefined ? undefined : new Set(listed)
    } catch (error) {
      this.#options.log(`the host session roster could not be read: ${failureText(error)}`)
      ids = undefined
    }
    this.#roster = { at: this.#options.now(), ids }
    return ids
  }

  /** Whether this session is in the live session store; an unreadable store is treated as "no". */
  #live(sessionId: string): boolean {
    try {
      return this.#faces().sessions?.get(sessionId) !== undefined
    } catch (error) {
      this.#options.log(`the live session "${sessionId}" could not be read: ${failureText(error)}`)
      return false
    }
  }

  /**
   * The key this route uses this time: the pi-ai credential record, then the profile's
   * `apiKeyEnv`, and finally the official adapter's own environment variable reference.
   *
   * An OAuth grant in a record does not count as a credential: the official balance endpoint only accepts an API key, and a grant
   * would only earn a 401, so this falls straight to the environment variable level.
   */
  async #credentialOf(provider: string, faces: UsageFaces): Promise<string | undefined> {
    const store = faces.credentials
    if (store === undefined) return undefined
    try {
      const record = await store.readRecord(`${PI_AI_CREDENTIAL_SCOPE}/${provider}`)
      if (record?.kind === 'api-key' && typeof record.key === 'string' && record.key !== '') return record.key
    } catch (error) {
       // A record that cannot be read or written is treated as absent: the next level is the environment variable, where there is one more chance.
      this.#options.log(`the pi-ai credential of route "${provider}" could not be read: ${failureText(error)}`)
    }
    const name = nonEmptyText(profileOf(faces.settings, provider)?.apiKeyEnv) ?? deepseekApiKeyEnv(faces.settings)
    try {
      const resolved = await store.resolve(name)
      if (typeof resolved?.value === 'string' && resolved.value !== '') return resolved.value
    } catch (error) {
      this.#options.log(`the credential reference "${name}" of route "${provider}" could not be resolved: ${failureText(error)}`)
    }
    return undefined
  }

  /**
   * Probe the official balance endpoint once.
   *
   * A failure always folds into `probe-failed` with a short reason: a 401, a timeout and a wrong shape are all
   * "this read did not happen", and none of them lets a stale value from the previous round stand in.
   */
  async #probe(provider: string, credential: string): Promise<UsageBalanceAnswer> {
    const call = this.#options.fetch ?? defaultFetch
    try {
      const response = await call(DEEPSEEK_BALANCE_URL, {
        headers: { authorization: `Bearer ${credential}` },
        signal: AbortSignal.timeout(this.#timeout()),
      })
      if (!response.ok) return { provider, unsupported: 'probe-failed', reason: `HTTP ${response.status}` }
      const body: unknown = await response.json().catch(() => undefined)
      const balance = parsedBalance(body)
      if (balance === undefined) return { provider, unsupported: 'probe-failed', reason: 'unrecognized response shape' }
      return { provider, ...balance, updatedAt: this.#options.now() }
    } catch (error) {
      return { provider, unsupported: 'probe-failed', reason: failureText(error) }
    }
  }

  /**
   * The context window the model declares for the current route of a session.
   *
   * Three gates, none of which makes an upstream request: a route that cannot be read is not queried, a route without an addressable
   * base URL is not queried, and the key does not appear when the catalog has no such model. The catalog is cached per route for
   * {@link MODEL_WINDOW_CACHE_TTL_MS}, and a failed read is cached for the same window — the window is a static fact the model
   * declares itself, a retry cannot change the answer, and calling the upstream on every `usage.session` would only turn this path into noise.
   * @param sessionId - the session id.
   * @returns the window the model declares, or undefined when this reading is not obtainable.
   */
  async #modelContextWindow(sessionId: string): Promise<number | undefined> {
    const faces = this.#faces()
    const route = faces.route
    if (route === undefined) return undefined
    let selection: { readonly provider: string; readonly model: string } | undefined
    try {
      selection = await route.current(sessionId)
    } catch (error) {
      this.#options.log(`the route of session "${sessionId}" could not be read: ${failureText(error)}`)
      return undefined
    }
    if (selection === undefined) return undefined
    const baseURL = catalogBaseUrl(selection.provider, faces.settings)
    if (baseURL === undefined) return undefined
    const windows = await this.#catalogOf(`${selection.provider}\u0000${baseURL}`, baseURL, selection.provider, faces)
    return windows?.get(selection.model)
  }

  /**
   * The model catalog of a route, cached per window with concurrent reads merged.
   * @param key - the cache key of provider plus baseURL.
   * @param baseURL - the address of the catalog (the trailing slash removed).
   * @param provider - which provider route this catalog belongs to, used to get the credentials.
   * @param faces - the host services of this round.
   * @returns model id → the window it declares; undefined when it cannot be read.
   */
  async #catalogOf(key: string, baseURL: string, provider: string, faces: UsageFaces): Promise<ReadonlyMap<string, number> | undefined> {
    const cached = this.#catalogs.get(key)
    if (cached !== undefined && this.#options.now() - cached.at < MODEL_WINDOW_CACHE_TTL_MS) return cached.windows
    const running = this.#catalogInFlight.get(key)
    if (running !== undefined) return await running
    const settle = (windows: ReadonlyMap<string, number> | undefined): ReadonlyMap<string, number> | undefined => {
      this.#rememberCatalog(key, windows)
      this.#catalogInFlight.delete(key)
      return windows
    }
    const read = this.#readCatalog(baseURL, provider, faces).then(settle, () => settle(undefined))
    this.#catalogInFlight.set(key, read)
    return await read
  }

  /**
   * Read `GET {baseURL}/models` once.
   *
   * The credentials come from the same source as the ledger (the pi-ai record, then `apiKeyEnv`): the request goes to **this route's own**
   * origin, so the official-origin decision of the balance half does not apply — what is asked here is the fact this route declares
   * itself. It is sent even without credentials, because some self-hosted endpoints do not authenticate; a failure is always undefined.
   * @param baseURL - the address of the catalog (the trailing slash removed).
   * @param provider - which provider route this catalog belongs to.
   * @param faces - the host services of this round.
   * @returns model id → the window it declares; undefined when it cannot be read.
   */
  async #readCatalog(baseURL: string, provider: string, faces: UsageFaces): Promise<ReadonlyMap<string, number> | undefined> {
    const call = this.#options.fetch ?? defaultFetch
    const headers: Record<string, string> = { accept: 'application/json' }
    const credential = await this.#credentialOf(provider, faces)
    if (credential !== undefined) headers.authorization = `Bearer ${credential}`
    try {
      const response = await call(`${baseURL}/models`, {
        headers,
        signal: AbortSignal.timeout(this.#modelTimeout()),
      })
      if (!response.ok) return undefined
      const body: unknown = await response.json().catch(() => undefined)
      return catalogWindowsOf(body)
    } catch (error) {
      this.#options.log(`the model catalog of route "${provider}" could not be read: ${failureText(error)}`)
      return undefined
    }
  }

  /** Remember the catalog of a route (read or not read) and keep the capacity bound. */
  #rememberCatalog(key: string, windows: ReadonlyMap<string, number> | undefined): void {
    this.#catalogs.delete(key)
    this.#catalogs.set(key, { at: this.#options.now(), windows })
    while (this.#catalogs.size > MODEL_WINDOW_CACHE_LIMIT) {
      const oldest = this.#catalogs.keys().next()
      if (oldest.done === true) return
      this.#catalogs.delete(oldest.value)
    }
  }

  /** The timeout of one model catalog probe. */
  #modelTimeout(): number {
    return this.#options.modelTimeoutMs ?? MODEL_WINDOW_PROBE_TIMEOUT_MS
  }

  /** Remember one reading (successful or failed) and keep the capacity bound. */
  #remember(cacheKey: string, answer: UsageBalanceAnswer): void {
    this.#cache.delete(cacheKey)
    this.#cache.set(cacheKey, { at: this.#options.now(), answer })
    while (this.#cache.size > BALANCE_CACHE_LIMIT) {
      const oldest = this.#cache.keys().next()
      if (oldest.done === true) return
      this.#cache.delete(oldest.value)
    }
  }

  /** The balance cache window. */
  #ttl(): number {
    return this.#options.ttlMs ?? BALANCE_CACHE_TTL_MS
  }

  /** The timeout of one probe. */
  #timeout(): number {
    return this.#options.timeoutMs ?? BALANCE_PROBE_TIMEOUT_MS
  }
}

/** The default probe implementation: the host side and the browser side both have a global fetch. */
const defaultFetch: FetchFace = (url, init) => globalThis.fetch(url, init)

/** The length of a record: the number of UTF-8 bytes, so a Chinese character counts as the bytes it really takes. */
function utf8Bytes(text: string): number {
  return text === '' ? 0 : encoder.encode(text).length
}

/**
 * The byte count folded into tokens: four bytes each, floored.
 *
 * Floored rather than rounded, because an empty array serialized as `[]` is two bytes long and rounding up would
 * say that a header of "this request has no tools" takes a whole token.
 */
function tokensOf(bytes: number): number {
  return Math.floor(bytes / BYTES_PER_TOKEN)
}

/** The composition estimate of a session; there is no reading when nothing at all was observed. */
function compositionOf(facts: SessionFacts): UsageComposition | undefined {
  if (facts.toolsBytes === undefined && facts.systemBytes === undefined && !facts.sawMessages) return undefined
  return {
    system: tokensOf(facts.systemBytes ?? 0),
    tools: tokensOf(facts.toolsBytes ?? 0),
    messages: tokensOf(facts.messagesBytes),
    estimated: true,
  }
}

/** The context window available in `request/context`: only a non-negative finite integer means anything. */
function contextWindowOf(data: unknown): number | undefined {
  if (!isRecord(data)) return undefined
  const window = data.contextWindow
  return typeof window === 'number' && Number.isInteger(window) && window > 0 ? window : undefined
}

/** The message object in an event: `system/message` and `assistant/message` wrap it in `message`, `user/message` is it itself. */
function messageOf(data: unknown): unknown {
  return isRecord(data) && isRecord(data.message) ? data.message : data
}

/**
 * The model-visible text of a message.
 *
 * What is taken is each content block's own `text` (for a tool call block, its raw `arguments`): those two are
 * the parts that really take tokens in one request, while the message id, the source record and the stream records take none.
 */
function messageText(message: unknown): string {
  const content = isRecord(message) ? message.content : undefined
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (typeof block === 'string') {
      text += block
      continue
    }
    if (!isRecord(block)) continue
    if (typeof block.text === 'string') {
      text += block.text
      continue
    }
    if (typeof block.arguments === 'string') text += block.arguments
  }
  return text
}

/**
 * Whether this route's requests really go to the official origin.
 *
 * The balance endpoint is accounted per origin and not per route id: a resold profile sharing the `deepseek` id
 * only changes `baseURL`, and using the official key against the official endpoint would print the official account's money
 * under its own name (a cross-account incident). Another configured origin answers `not-deepseek-route`; a route with no
 * configured origin uses the adapter's own fixed endpoint, which is the official origin.
 */
function officialRoute(provider: string, settings: SettingsFace | undefined): boolean {
  const configured = originOf(nonEmptyText(profileOf(settings, provider)?.baseURL) ?? deepseekBaseUrl(settings))
  return configured === undefined || configured === DEEPSEEK_API_ORIGIN
}

/**
 * The model catalog address of a route.
 *
 * The catalog hangs under the route's own base URL, so the same configuration section is read here: the `baseURL` of the pi-ai profile,
 * then (for the official adapter's routes) the `baseURL` of `llm-deepseek`, and without either the
 * official origin. Another vendor's route with no `baseURL` configured answers undefined — the adapter's own default endpoint is out of
 * this package's sight, and guessing one would only hit a host that does not exist.
 * @param provider - the provider route id.
 * @param settings - the settings service, possibly not mounted.
 * @returns the base URL with the trailing slash removed, or undefined.
 */
function catalogBaseUrl(provider: string, settings: SettingsFace | undefined): string | undefined {
  const configured = nonEmptyText(profileOf(settings, provider)?.baseURL)
    ?? (DEEPSEEK_ROUTES.has(provider) ? deepseekBaseUrl(settings) : undefined)
  const base = configured ?? (DEEPSEEK_ROUTES.has(provider) ? DEEPSEEK_API_ORIGIN : undefined)
  if (base === undefined) return undefined
  const trimmed = base.trim().replace(/\/+$/, '')
  return trimmed === '' ? undefined : trimmed
}

/**
 * The context window each model declares in an OpenAI-compatible `/models` answer.
 *
 * The first available value of three field names, in order (`context_length`, `context_window`,
 * `max_input_tokens`): different gateways each write their own, and they all mean the same thing. A model with none of them
 * does not enter the table, so "the catalog did not write it" and "it wrote a zero" are two things, and the first never becomes the reading of the second.
 * @param body - the answer body of `GET {baseURL}/models`.
 * @returns model id → window; undefined when the shape does not match.
 */
function catalogWindowsOf(body: unknown): ReadonlyMap<string, number> | undefined {
  const listed = Array.isArray(body)
    ? body
    : isRecord(body) && Array.isArray(body.data) ? body.data : undefined
  if (listed === undefined) return undefined
  const windows = new Map<string, number>()
  for (const entry of listed) {
    if (!isRecord(entry)) continue
    const id = nonEmptyText(entry.id)
    const window = declaredWindowOf(entry)
    if (id === undefined || window === undefined) continue
    windows.set(id, window)
  }
  return windows
}

/** The window a model entry declares itself: the first available value of the three field names. */
function declaredWindowOf(entry: Record<string, unknown>): number | undefined {
  for (const name of ['context_length', 'context_window', 'max_input_tokens'] as const) {
    const value = entry[name]
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  }
  return undefined
}

/** The origin of a base URL; an empty or unparseable URL both answer undefined. */
function originOf(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || baseURL.trim() === '') return undefined
  try {
    return new URL(baseURL).origin
  } catch {
    return undefined
  }
}

/** The object of this route inside the pi-ai profile. */
function profileOf(settings: SettingsFace | undefined, provider: string): Record<string, unknown> | undefined {
  const section = settingsSection(settings, PI_AI_SETTINGS_NS)
  if (!isRecord(section) || !isRecord(section.providers)) return undefined
  const profile = section.providers[provider]
  return isRecord(profile) ? profile : undefined
}

/** The environment variable reference the official adapter level reads. */
function deepseekApiKeyEnv(settings: SettingsFace | undefined): string {
  const section = settingsSection(settings, DEEPSEEK_SETTINGS_NS)
  return (isRecord(section) ? nonEmptyText(section.apiKeyEnv) : undefined) ?? DEEPSEEK_API_KEY_ENV
}

/** The base URL the official adapter configured itself. */
function deepseekBaseUrl(settings: SettingsFace | undefined): string | undefined {
  const section = settingsSection(settings, DEEPSEEK_SETTINGS_NS)
  return isRecord(section) ? nonEmptyText(section.baseURL) : undefined
}

/**
 * Read a section of the settings namespaces.
 *
 * `get` is asked first, then `describe`: the settings service changed its read entry point, and on the host both mean "what does this
 * section resolve to right now". Unreadable, throwing, or no settings service at all are all treated as "this section is not configured",
 * so the origin decision and the credential fallback both fall back to the official default.
 */
function settingsSection(settings: SettingsFace | undefined, ns: string): unknown {
  if (settings === undefined) return undefined
  try {
    if (typeof settings.get === 'function') {
      const value = settings.get(ns)
      if (value !== undefined) return unwrap(value)
    }
    if (typeof settings.describe === 'function') {
      const descriptors = settings.describe({ redactSecrets: false })
      if (Array.isArray(descriptors)) {
        const match = descriptors.find(entry => isRecord(entry) && entry.ns === ns)
        if (match !== undefined) return unwrap(match.value)
      }
    }
  } catch {
    // A section that cannot be read is treated as absent: one log line per call would drown out the real events.
  }
  return undefined
}

/** Unwrap the volatile getter the settings service wraps around a read value. */
function unwrap(value: unknown): unknown {
  let current = value
  for (let depth = 0; depth < 4; depth += 1) {
    if (!isRecord(current) || typeof current.get !== 'function') break
    current = (current as { get(): unknown }).get()
  }
  return current
}

/**
 * The four numbers this protocol wants out of the official `/user/balance` answer body.
 *
 * One missing number makes the shape not match: reading only the total and inventing zeros for the grant and the
 * top-up turns "this read did not happen" into "there is nothing in the account".
 */
function parsedBalance(body: unknown): ParsedBalance | undefined {
  if (!isRecord(body)) return undefined
  const infos = body.balance_infos
  if (!Array.isArray(infos) || infos.length === 0) return undefined
  const first = infos[0]
  if (!isRecord(first)) return undefined
  const currency = nonEmptyText(first.currency)
  const total = amount(first.total_balance)
  const toppedUp = amount(first.topped_up_balance)
  const granted = amount(first.granted_balance)
  if (currency === undefined || total === undefined || toppedUp === undefined || granted === undefined) return undefined
  return { currency, total, toppedUp, granted }
}

/** The balance endpoint writes amounts as strings; only a value readable as a number or a string counts. */
function amount(value: unknown): number | undefined {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * The fingerprint of a credential (FNV-1a).
 *
 * The cache key has to tell credentials apart, but the process must not keep a second copy of a secret just to build a key: the
 * fingerprint goes into the key, and the secret appears only in the one request header that goes upstream.
 */
function fingerprint(secret: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < secret.length; index += 1) {
    hash ^= secret.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

/** A non-empty string, everything else is undefined. */
function nonEmptyText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** A plain object readable by index. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
