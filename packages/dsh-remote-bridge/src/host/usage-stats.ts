/**
 * The two routes of the `dsh-usage` plugin on the host, read out in the shape `usage.stats` needs.
 *
 * That plugin hangs the ledger on **the same** web service (`/api/dsh-usage/overview` and
 * `/api/dsh-usage/day`, see its `host/routes.ts`), so this does not look for its service inside the process
 * — it publishes no cordis service at all — but sends a real GET to the local loopback origin. The paths are
 * rewritten here instead of imported: this package depends on no other plugin, and the only thing that could
 * cross over is the frozen path strings.
 *
 * Where the port comes from: first the host's own `webServer.getOrigin()` (the address it has already bound, with
 * protocol and port, the very same path the `dsh-agents` half uses); without it the fallback is the
 * listening-port probe of `${protocol}//127.0.0.1:${port}`. The latter only connects when this host bound its listener
 * to the loopback address, and it fails to connect when it is bound to another interface — then the answer is `probe-failed`,
 * not an invented reading.
 *
 * Three outcomes of one read: answered, the route does not exist, this read did not happen. The third carries a short reason. **A 404 is
 * the second**: that host does not have this plugin mounted, which is a fact; while a refused connection, a timeout, a non-200 and an
 * unreadable JSON are all the third.
 * @module dsh-remote-bridge/host/usage-stats
 */

import type { UsageStatsOutcome, UsageStatsTransport } from '../core/usage-stats.ts'

/**
 * The two routes that plugin mounts; spelled out from its `USAGE_API_PREFIX`.
 */
export const USAGE_OVERVIEW_PATH = '/api/dsh-usage/overview'
export const USAGE_DAY_PATH = '/api/dsh-usage/day'

/** The timeout of one loopback read. That plugin answers from memory, so this limit only keeps one stuck read from holding the connection. */
export const USAGE_PROBE_TIMEOUT_MS = 5_000

/** The two fields of the host web service this path needs; a structured read that imports no type of it. */
export interface WebServerAddress {
  /** The already bound origin, shaped like `http://127.0.0.1:3080`; it throws before the listener is up. */
  getOrigin?(): string
  /** The protocol the listener says, following the configuration rather than the request. */
  readonly protocol?: string
  /** The port actually listened on (the one the system assigned when the port was written as 0); undefined before the binding. */
  readonly port?: number
}

/** Every input for constructing a {@link LoopbackUsage}. */
export interface LoopbackUsageOptions {
  /** The origin is resolved again on every read: when this row mounts, the listener may not have a port yet. */
  readonly origin: () => string | undefined
  /** The seam of the outbound call; the production default is this process's `fetch`. */
  readonly fetch?: typeof fetch
  /** The timeout of one read; the default is {@link USAGE_PROBE_TIMEOUT_MS}. */
  readonly timeoutMs?: number
  readonly log: (message: string) => void
}

/**
 * The origin of the local web service.
 *
 * The one the host provides is asked first (it knows its own bound address), and without it the fallback is the listening port on 127.0.0.1.
 * When neither holds, undefined is returned and the caller answers `probe-failed` accordingly.
 * @param server - the host web service, possibly not mounted yet.
 * @returns the origin, or undefined.
 */
export function hostWebOrigin(server: WebServerAddress | undefined): string | undefined {
  if (server === undefined) return undefined
  try {
    const origin = typeof server.getOrigin === 'function' ? server.getOrigin() : undefined
    if (typeof origin === 'string' && origin !== '') return origin
  } catch {
    // The listener is not bound yet: getOrigin() throws, so it falls back to the port probe below.
  }
  const port = server.port
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0) return undefined
  return `${server.protocol === 'https:' ? 'https:' : 'http:'}//127.0.0.1:${port}`
}

/** The two host routes, over the local loopback. */
export class LoopbackUsage implements UsageStatsTransport {
  readonly #options: LoopbackUsageOptions

  /**
   * @param options - the origin resolver, the outbound call and the timeout.
   */
  constructor(options: LoopbackUsageOptions) {
    this.#options = options
  }

  /**
   * `GET /api/dsh-usage/overview`。
   * @returns the aggregation the host answered with, or why it could not be read.
   */
  overview(): Promise<UsageStatsOutcome> {
    return this.#read(USAGE_OVERVIEW_PATH)
  }

  /**
   * `GET /api/dsh-usage/day?date=<day>`。
   * @param day - the local date key `YYYY-MM-DD`.
   * @returns the ledger of that day, or why it could not be read.
   */
  day(day: string): Promise<UsageStatsOutcome> {
    return this.#read(`${USAGE_DAY_PATH}?date=${encodeURIComponent(day)}`)
  }

  /**
   * Read one route.
   *
   * No origin means "this host has no addressable web service", which is a different thing from the plugin not being
   * mounted, so it lands on `failed`; only a 404 lands on `missing`.
   * @param path - the path starting with `/`, including the query string.
   * @returns the cell that was read.
   */
  async #read(path: string): Promise<UsageStatsOutcome> {
    const origin = this.#origin()
    if (origin === undefined) return { kind: 'failed', reason: 'this host has no web server origin' }
    const call = this.#options.fetch ?? globalThis.fetch
    try {
      const response = await call(`${origin}${path}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.#timeout()),
      })
      // The route does not exist = that host does not have this plugin mounted. That is an implementation fact about the host, not an error.
      if (response.status === 404) return { kind: 'missing' }
      if (!response.ok) return { kind: 'failed', reason: `HTTP ${response.status}` }
      const body: unknown = await response.json().catch(() => undefined)
      return body === undefined ? { kind: 'failed', reason: 'unrecognized response shape' } : { kind: 'answer', body }
    } catch (error) {
      return { kind: 'failed', reason: shortReason(error) }
    }
  }

  /** The origin this read uses; a throwing resolution is treated as "no origin". */
  #origin(): string | undefined {
    try {
      return this.#options.origin()
    } catch (error) {
      this.#options.log(`the host web origin could not be resolved: ${shortReason(error)}`)
      return undefined
    }
  }

  /** The timeout of one read. */
  #timeout(): number {
    return this.#options.timeoutMs ?? USAGE_PROBE_TIMEOUT_MS
  }
}

/**
 * A short reason: only "why this read did not happen" crosses the line, not a whole stack trace.
 * @param error - the thing that was thrown.
 * @returns one line of at most 120 characters.
 */
function shortReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const line = text.split('\n')[0] ?? text
  return line.length > 120 ? `${line.slice(0, 117)}...` : line
}
