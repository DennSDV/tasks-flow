/**
 * Anonymous install telemetry shared by the DSH Web UI family plugins.
 *
 * Once per UTC day per browser, each wired plugin sends one heartbeat to
 * the dsh-market edge API listing its package name (and version when known).
 * The payload carries no conversation data and no identifiers beyond a random
 * UUID generated in localStorage; the server hashes it with a deployment salt
 * before storage and never persists IP addresses. Sends are fire-and-forget:
 * failures stay silent and simply retry on a later mount or day. Frames where
 * storage is unavailable report nothing.
 *
 * The family-wide opt-out and the browser's Do Not Track signal both suppress
 * the heartbeat; the Web Plugins settings switch writes the same localStorage
 * key. The system is documented in docs/telemetry.md.
 *
 * A plugin that must not share the family's browser-side identity declares
 * its own channel: a `TelemetryScope` with its own visitor id, its own
 * per-day markers and its own opt-out key. Two channels never share a
 * localStorage key, so the server cannot join their traffic and the owner can
 * switch one of them off without touching the other. The family-wide opt-out
 * stays a global kill switch for every channel: a browser that turned
 * telemetry off for the family reports on no channel, scoped ones included.
 */

export type TelemetryChannel = 'market' | 'npm' | 'unknown'

export interface TelemetryItem {
  /** npm package name or asset id, e.g. "@linxin666/dsh-pet" or "skin:harbor". */
  name: string
  /** Installed version when known; omitted otherwise. */
  version?: string
  /** Install channel when determinable (market = Workshop install). */
  channel?: TelemetryChannel
}

/**
 * One telemetry channel's browser-side identity: the localStorage keys it
 * owns and the edge endpoint it posts to.
 */
export interface TelemetryScope {
  /** localStorage key carrying this channel's own opt-out ('1' = off). */
  readonly optOutKey: string
  /** localStorage key carrying this channel's anonymous visitor id. */
  readonly visitorKey: string
  /** localStorage key prefix for this channel's per-day dedup markers. */
  readonly dayKeyPrefix: string
  /** The edge endpoint this channel posts to. */
  readonly endpoint: string
}

/**
 * The family channel: one visitor id, one per-day marker set and one opt-out
 * for the whole `dsh-web-*` family. Every family plugin reports on it unless
 * it declares a channel of its own.
 */
export const FAMILY_TELEMETRY_SCOPE: TelemetryScope = {
  optOutKey: 'dsh-web-ui-telemetry-opt-out',
  visitorKey: 'dsh-web-ui-telemetry-visitor',
  dayKeyPrefix: 'dsh-web-ui-telemetry-day:',
  endpoint: 'https://dsh-market.com/api/telemetry/event',
}

/**
 * A channel of its own, named after the plugin that owns it: its own visitor
 * id, its own per-day markers and its own opt-out key, none of them shared
 * with the family channel or with another scoped channel.
 * @param namespace - the plugin's namespace, e.g. 'tasks-flow'.
 * @param endpoint - the edge endpoint to post to; the family's by default.
 * @returns the channel's keys and endpoint.
 */
export function createTelemetryScope(
  namespace: string,
  endpoint: string = FAMILY_TELEMETRY_SCOPE.endpoint,
): TelemetryScope {
  return {
    optOutKey: `dsh-${namespace}-telemetry-opt-out`,
    visitorKey: `dsh-${namespace}-telemetry-visitor`,
    dayKeyPrefix: `dsh-${namespace}-telemetry-day:`,
    endpoint,
  }
}

// Baked into each client bundle by shared/tsdown.client.ts (the package's own
// package.json version at build time). Undefined in dev/test builds.
declare const __DSH_PKG_VERSION__: string | undefined

/** The building package's version, when the bundle carries it. */
function bakedVersion(): string | undefined {
  try {
    return typeof __DSH_PKG_VERSION__ === 'string' && __DSH_PKG_VERSION__ !== ''
      ? __DSH_PKG_VERSION__
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether the scope's own opt-out key is set ('1' = off); reads storage only.
 * @param scope - the channel to read; the family channel by default.
 * @returns true when this channel is opted out on its own.
 */
export function isTelemetryOptedOut(scope: TelemetryScope = FAMILY_TELEMETRY_SCOPE): boolean {
  try {
    return localStorage.getItem(scope.optOutKey) === '1'
  } catch {
    // Storage unavailable: there is no stored opt-out to honour.
    return false
  }
}

/**
 * Turn the scope's own opt-out on or off (writing '1' / removing the key);
 * never touches another channel's key and never throws.
 * @param optedOut - the preference to store.
 * @param scope - the channel to write; the family channel by default.
 */
export function setTelemetryOptedOut(optedOut: boolean, scope: TelemetryScope = FAMILY_TELEMETRY_SCOPE): void {
  try {
    if (optedOut) localStorage.setItem(scope.optOutKey, '1')
    else localStorage.removeItem(scope.optOutKey)
  } catch {
    // Storage unavailable: the preference cannot be persisted on this machine.
  }
}

/**
 * Whether the family-wide switch also silences this channel. It does for
 * every channel but the family one: the family switch says "no telemetry
 * from these plugins at all", so a scoped channel never reports on top of it.
 * @param scope - the channel to test against the family switch.
 * @returns true when the family-wide opt-out applies to this channel.
 */
function familyOptOutApplies(scope: TelemetryScope): boolean {
  if (scope.optOutKey === FAMILY_TELEMETRY_SCOPE.optOutKey) return false
  try {
    return localStorage.getItem(FAMILY_TELEMETRY_SCOPE.optOutKey) === '1'
  } catch {
    return false
  }
}

/** Whether the browser itself asks not to be tracked; a failed read means no signal. */
function doNotTrackRequested(): boolean {
  try {
    // '1' per the DNT header spec, 'yes' from older Firefox builds.
    return navigator.doNotTrack === '1' || navigator.doNotTrack === 'yes'
  } catch {
    return false
  }
}

/**
 * Whether a heartbeat must be suppressed right now: this channel's own
 * opt-out, the family-wide switch (for a scoped channel), or the browser
 * asks not to be tracked.
 * @param scope - the channel to test; the family channel by default.
 * @returns true when nothing may be sent on this channel.
 */
export function isTelemetrySuppressed(scope: TelemetryScope = FAMILY_TELEMETRY_SCOPE): boolean {
  return isTelemetryOptedOut(scope) || familyOptOutApplies(scope) || doNotTrackRequested()
}

/**
 * Read or lazily create the channel's anonymous visitor id; null when storage
 * is unavailable.
 * @param scope - the channel whose visitor id is read.
 * @returns the visitor id, or null when it cannot be stored.
 */
function visitorId(scope: TelemetryScope): string | null {
  try {
    const existing = localStorage.getItem(scope.visitorKey)
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing
    const fresh = crypto.randomUUID().replaceAll('-', '')
    localStorage.setItem(scope.visitorKey, fresh)
    return fresh
  } catch {
    // Storage unavailable (privacy mode, sandboxed frame): report nothing.
    return null
  }
}

/**
 * Drop stale per-day dedup keys of this channel so localStorage does not
 * grow forever. Other channels' keys are left alone.
 * @param today - the UTC day that is kept.
 * @param scope - the channel whose day keys are pruned.
 */
function pruneDayKeys(today: string, scope: TelemetryScope): void {
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key !== null && key.startsWith(scope.dayKeyPrefix) && key !== scope.dayKeyPrefix + today) {
        localStorage.removeItem(key)
      }
    }
  } catch { /* best effort */ }
}

/**
 * Fire the daily heartbeat for the given items at most once per UTC day per
 * browser. Never throws and never blocks the caller. Items without an explicit
 * version inherit the bundle's baked build version.
 * @param items - the package names and versions to report.
 * @param scope - the channel to report on; the family channel by default.
 */
export function reportDailyHeartbeat(
  items: readonly TelemetryItem[],
  scope: TelemetryScope = FAMILY_TELEMETRY_SCOPE,
): void {
  try {
    // First guard: a stored opt-out or the browser's Do Not Track stops every
    // read below from minting an id, marking the day, or reaching the network.
    if (isTelemetrySuppressed(scope)) return
    if (items.length === 0) return
    const today = new Date().toISOString().slice(0, 10)
    // Automation contexts (CDP-driven QA browsers, fresh isolated profiles)
    // mint a new visitor id per run and would inflate instance counts.
    if (navigator.webdriver) return
    if (localStorage.getItem(scope.dayKeyPrefix + today) !== null) return
    const visitor = visitorId(scope)
    if (visitor === null) return
    pruneDayKeys(today, scope)
    const payloadItems = items.map((item) => {
      const out: Record<string, string> = { name: item.name }
      const version = item.version ?? bakedVersion()
      if (version !== undefined) out.version = version
      if (item.channel !== undefined) out.channel = item.channel
      return out
    })
    const body = JSON.stringify({ kind: 'heartbeat', visitor, items: payloadItems })
    void fetch(scope.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).then((response) => {
      // Mark the day only after an accepted send, so offline browsers retry
      // on a later mount instead of going dark until tomorrow.
      if (response.ok) localStorage.setItem(scope.dayKeyPrefix + today, '1')
    }).catch(() => { /* unreachable endpoint: stay silent */ })
  } catch { /* never break the host UI over telemetry */ }
}
