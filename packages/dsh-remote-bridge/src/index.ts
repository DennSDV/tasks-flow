/**
 * `@linxin666/dsh-remote-bridge` — the Host half of the DSH remote bridge.
 *
 * One plugin row exposes the frozen protocol v1 to a paired remote client:
 *
 * - `/ios/v1` (WebSocket upgrade) carries the whole protocol. Admission is
 *   unconditional: a connection without a valid device token is UNPAIRED and
 *   may only call `hello`, `pair.begin` and `pair.finish` — even from loopback.
 * - `/remote-bridge/pair/token` (exact HTTP route) mints the one-shot bootstrap
 *   token. It is admitted only when the request arrives from this machine AND
 *   its `Host` header names this machine: a tunneled request reaches the origin
 *   from loopback too, so the socket address alone is not a loopback proof.
 * - `approval/request` is claimed in-process while a paired device is connected,
 *   and delegated (`next()`) in every other case, which the Host normalizes to
 *   the fail-closed `'unavailable'`.
 * - `ui_present` is this bridge's own model tool (protocol §35): one whole
 *   self-contained page is announced as `ui.request` to the paired clients that
 *   declared `ui.v1`, and the user's first action inside it comes back as that
 *   tool call's result. `ui.event` settles it, `ui.list` reads the cards still
 *   held. No paired client that declared the channel means the call answers
 *   `unavailable` at once instead of holding the agent.
 * - `user-questions/request` is claimed the same way and published as
 *   `question.request` to the devices that declared `questions.v1`; their
 *   `question.answer` settles the host's own ask while it is open, or reaches a
 *   continued question through the host's Remote `answer`. With no paired
 *   connection on the wire the claim is still made when a roster device registered
 *   for notifications, and the alert is then its delivery (§11.3, §32). Every other
 *   case delegates, and a timed question keeps the Host's own deadline.
 *
 * The browser half lives in `src/client/` and is declared by `dsh.client`: one
 * sidebar-foot panel that reads the same loopback-gated token route over a
 * same-origin request and renders the secret as a QR symbol beside its
 * plaintext. It is display-only — it cannot mint, spend, list or revoke
 * anything — and this module does not import it.
 * @module @linxin666/dsh-remote-bridge
 */

import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import { ApprovalRegistry } from './core/approvals.ts'
import type { ConnectionAuth } from './core/connection.ts'
import { DeviceRoster } from './core/devices.ts'
import { createRemoteBridgeFace, RemoteBridgeRegistry, REMOTE_BRIDGE_SERVICE } from './core/extension.ts'
import { JobRoster, type JobRegistryFace } from './core/jobs.ts'
import { ModelEffortPreferences } from './core/model-efforts.ts'
import { BridgeHub } from './core/hub.ts'
import { createOwnerPeer } from './core/owner-peer.ts'
import { PairingService } from './core/pairing.ts'
import { LiveActivityNotifier } from './core/liveactivity.ts'
import { PushNotifier, type PushRoute } from './core/push.ts'
import { QuestionClaims } from './core/questions.ts'
import { UiCards } from './core/ui.ts'
import { WS_PATH } from './core/protocol.ts'
import { SessionMeta, type SessionStoreFace, type SessionTitleFace, type WorkspacesFace } from './core/session-meta.ts'
import { sessionQuietProbe, TURN_END_QUIET_REPORT_MS, TurnEndQuietGate } from './core/turn-end-quiet.ts'
import { SessionPermissions, type ApprovalPolicyFace, type PermissionPresetsFace, type SandboxPolicyFace } from './core/session-permissions.ts'
import { selectionOf, modelSelectionOf, type RelayTierFace } from './core/connection.ts'
import { UsageService, type CredentialStoreFace, type SessionRosterFace, type SessionRouteFace, type SettingsFace } from './core/usage.ts'
import { UsageStatsReader } from './core/usage-stats.ts'
import { wireArgs, type GatewayPeer } from './core/wire.ts'
import { dshHome } from './host/dsh-home.ts'
import { ApnsSender, apnsConfigFromEnv } from './host/apns.ts'
import { pushChannelLine, pushRouteOf, RelaySender, relayUrlFromEnv, type PushChannelDescription } from './host/relay.ts'
import { StandingWatchers } from './host/watchers.ts'
import { LoopbackSquads } from './host/squads.ts'
import { mountOnce } from './mount-once.ts'
import { makePairTokenRoute } from './host/routes.ts'
import { createUiPresentTool } from './host/ui-tools.ts'
import { hostWebOrigin, LoopbackUsage } from './host/usage-stats.ts'
import { ensureFirewallRule, firewallSummary, removeFirewallRule, type FirewallSummary } from './host/firewall.ts'
import { bindUrlHostOf, isWildcardLiteral, wildcardBindSupported, type ConfigSchemaFactory } from './host/host-bind-capability.ts'
import { createIngressGate, type IngressGate } from './host/ingress-gate.ts'
import { IngressSync, ingressInputOf, livePortOf, type IngressSyncInput } from './host/ingress-sync.ts'
import { lanIPv4Addresses } from './host/lan.ts'
import {
  firewallActionNeeded,
  forwardPlanOf,
  isLanReachableBind,
  type AppliedFirewallState,
  type ForwardPlan,
  type ForwardStopReason,
  type LanBindCapability,
  type StartupFacts,
} from './host/lan-bind-plan.ts'
import { removeManagedBlock, type LegacyBlockCleanup } from './host/lan-bind.ts'
import { LanForwarder, type LanForwardState } from './host/lan-forward.ts'
import { createRelayBridgeRunner, type RelayBridgeState } from './host/relay-bridge-connector.ts'
import {
  RELAY_CONTROL_URL,
  relayControlEndpointOf,
  releaseRelayLease,
  type RelayClaim,
  type RelayConnectorMode,
} from './host/relay-control.ts'
import {
  createNamedRelayConnector,
  readPluginVersion,
  RelayConnectorPair,
  relayClaimKeyOf,
  type RelayBridgeStart,
  type RelayConnectorPairOptions,
  type RelayPairState,
} from './host/relay-connector.ts'
import {
  loadRelayIdentity,
  readExistingRelayIdentity,
  RELAY_BASE_SUFFIX,
  RelayRegistrar,
  unregisterRelay,
  type RelayIdentity,
  type RelayState,
} from './host/relay-registry.ts'
import {
  createRelaySecondaryHalf,
  relaySecondaryBridgeStateFile,
  relaySecondaryOf,
  type RelaySecondaryHalf,
} from './host/relay-secondary.ts'
import { TunnelManager, type TunnelPhase } from './host/tunnel.ts'
import { tunnelPlanOf, type TunnelPlan } from './host/tunnel-plan.ts'
import { isWebSocketUpgrade, presentedTokenOf, readSecWebSocketKey, refuseUpgrade, serveUpgrade } from './host/websocket.ts'

/** Loader row identity of this plugin. */
export const name = 'remote-bridge'

/**
 * The Host services this plugin cannot run without.
 *
 * `tools` is what protocol §35 added: this bridge contributes one model tool of
 * its own (`ui_present`), so a host that composes no tool registry is a host where
 * the card channel has no caller — the row simply does not mount here.
 */
export const inject = ['typertGateway', 'webServer', 'tools']

/** Where the paired-device roster lives inside the DSH home. */
export const ROSTER_PATH = 'remote-bridge/devices.json'

/**
 * Where this host remembers one reasoning level per model.
 *
 * Beside the roster, and for the same reason: it belongs to this bridge rather
 * than to any one session, and it outlives every process (core/model-efforts.ts).
 */
export const EFFORT_PATH = 'remote-bridge/model-efforts.json'

/**
 * The environment variable that moves when a still-waiting turn end is reported (§28).
 *
 * The name is the one deployments already set and is kept as it is; what it moves is
 * the point at which the bridge says it is still waiting, because the wait itself has
 * no cap.
 */
export const TURN_END_QUIET_MAX_ENV = 'DSH_REMOTE_BRIDGE_TURN_END_QUIET_MAX_MS'

/**
 * The still-waiting report point this process runs with.
 *
 * It is the bridge's own constant and never a host fact, so a deployment moves it
 * here. A value that is missing, unreadable or not positive falls back to the
 * constant: the point only decides when the log line saying the wait continues is
 * written, and nothing about it can make the bridge announce work that is still
 * running or withhold a turn end whose family is quiet.
 * @param env - the process environment, injectable for a suite.
 * @returns the report point in milliseconds.
 */
export function turnEndQuietMaxWait(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env[TURN_END_QUIET_MAX_ENV])
  return Number.isFinite(configured) && configured > 0 ? configured : TURN_END_QUIET_REPORT_MS
}

/** This machine's IANA time zone, or undefined when the platform has none. */
function localTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return zone === '' ? undefined : zone
  } catch {
    return undefined
  }
}

/**
 * The `/ios/v1` upgrade handler.
 *
 * A bad, absent or bootstrap token is NOT a refusal: the connection is simply
 * unpaired, which is the state the pairing handshake starts from. Only a
 * malformed handshake is refused.
 */
function makeUpgradeHandler(hub: BridgeHub, roster: DeviceRoster, log: (message: string) => void) {
  return async (req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    if (!isWebSocketUpgrade(req)) {
      refuseUpgrade(socket, 400, 'Bad Request')
      return
    }
    const key = readSecWebSocketKey(req)
    if (key === undefined) {
      refuseUpgrade(socket, 400, 'Bad Request')
      return
    }
    try {
      await roster.load()
    } catch (error) {
      // An unreadable roster leaves every candidate unpaired. Refusing the upgrade
      // says so; letting the handler's promise reject instead would hand the host's
      // upgrade dispatcher a failure it has no answer for and no client would ever see.
      log(`could not read the device roster: ${String(error)}`)
      refuseUpgrade(socket, 503, 'Service Unavailable')
      return
    }
    const token = presentedTokenOf(req)
    const device = token === undefined ? undefined : roster.authenticate(token)
    const auth: ConnectionAuth | undefined = device === undefined ? undefined : { deviceId: device.deviceId }
    serveUpgrade({
      socket,
      secWebSocketKey: key,
      head,
      hub,
      ...(auth === undefined ? {} : { auth }),
    })
  }
}

/**
 * Resolve the host services session metadata is read from, now.
 *
 * All of them are read per call rather than captured at mount: none is in this
 * plugin's `inject` list, because requiring them would let the title or
 * workspace plugin's absence take the whole bridge down with it. An unmounted
 * service simply reads as undefined, and the protocol degrades one key of one
 * row instead of failing a method. The faces are structural — this package
 * imports no part of those services' own types.
 *
 * One registry answers two faces: `archive` is the slice a roster row reads and
 * `workspaces` the wider slice `workspace.list` publishes, so a single lookup
 * serves both and a host either composes a registry or composes none.
 * @param ctx - the plugin's context.
 * @returns the metadata faces as they stand right now.
 */
function sessionMetaFaces(ctx: Context) {
  const registry = ctx.get('workspaceRegistry') as WorkspacesFace | undefined
  return {
    sessions: ctx.get('sessions') as SessionStoreFace | undefined,
    titles: ctx.get('sessionTitle') as SessionTitleFace | undefined,
    archive: registry,
    workspaces: registry,
  }
}

/**
 * The host's own session roster, read for the slot `usage.session` needs.
 *
 * It goes through the same endpoint of the `session.list` service (`session/list`),
 * which is also the source of the phone roster: it holds live sessions as well as
 * sessions this process never observed that are not live right now, so those are
 * never reported as nonexistent. `ctx.sessions.list()` cannot answer this question - it
 * only lists sessions that already entered the store. A failed read answers undefined,
 * and the usage service then falls back to the live session store and the event fold.
 * @param ctx - the plugin's context, carrying the gateway.
 * @param peer - this bridge's own owner peer; every call speaks through it.
 * @param log - where a failed roster read lands.
 * @returns the roster face.
 */
function sessionRoster(ctx: Context, peer: GatewayPeer, log: (message: string) => void): SessionRosterFace {
  return {
    ids: async (): Promise<readonly string[] | undefined> => {
      try {
        const value = await ctx.typertGateway.invoke({
          namespace: 'session',
          method: 'list',
          args: wireArgs('session', 'list', {}),
          peer,
        })
        const items = typeof value === 'object' && value !== null ? (value as { items?: unknown }).items : undefined
        if (!Array.isArray(items)) return undefined
        const ids: string[] = []
        for (const item of items) {
          const id = typeof item === 'object' && item !== null ? (item as { sessionId?: unknown }).sessionId : undefined
          if (typeof id === 'string' && id !== '') ids.push(id)
        }
        return ids
      } catch (error) {
        log(`the host session roster could not be read: ${String(error)}`)
        return undefined
      }
    },
  }
}

/**
 * The route of one session right now, read for the model-window slot `usage.session`.
 *
 * The fold matches `session.models`'s `current` word for word: the next choice, then the one used last,
 * and the catalog default last. Both methods read the same fold, so the selector and the
 * window can never disagree. Every read goes through this bridge's own owner peer; an
 * unreadable slot answers undefined, so that reading (`modelContextWindow`) does not appear instead of getting a default.
 * @param ctx - the plugin's context, carrying the gateway.
 * @param peer - this bridge's own owner peer; every call speaks through it.
 * @param log - where a failed read logs one line.
 * @returns the route face.
 */
function sessionRoute(ctx: Context, peer: GatewayPeer, log: (message: string) => void): SessionRouteFace {
  const invoke = async (method: string, args: Readonly<Record<string, unknown>>): Promise<unknown> => await ctx.typertGateway.invoke({
    namespace: 'session',
    method,
    args: wireArgs('session', method, args),
    peer,
  })
  return {
    current: async (sessionId: string) => {
      try {
        const folded = modelSelectionOf(await invoke('projections', { sessionId }))
        const selected = folded.next ?? folded.lastUsed
        // A session that never picked a model sits on the catalog default - that is
        // what it will use next, and exactly what `session.models` reports for the
        const fallback = selected === undefined ? selectionOf(catalogDefaultOf(await invoke('modelCatalog', {}))) : undefined
        const answer = selected ?? fallback
        return answer === undefined ? undefined : { provider: answer.provider, model: answer.model }
      } catch (error) {
        log(`the route of session ${sessionId} could not be read: ${String(error)}`)
        return undefined
      }
    },
  }
}

/** The `default` slot of `session/modelCatalog`. */
function catalogDefaultOf(value: unknown): unknown {
  return typeof value === 'object' && value !== null ? (value as { default?: unknown }).default : undefined
}

/**
 * Resolve the host services `usage.v1` reads, once, right now.
 *
 * For the same reason as the three metadata faces: none of the four is in this
 * plugin's `inject` list, so a missing one must not take the whole bridge down.
 * Without the live session store, `usage.session` can only judge whether a session
 * exists from the roster and from the events this process observed; without the
 * credential service, `usage.balance` answers `no-credential`; without the settings
 * service, the route's `baseURL` and `apiKeyEnv` cannot be read, so both the origin
 * decision and the credential fallback fall back to the official defaults. The faces
 * are structural - this package imports no part of those services' own types.
 * @param ctx - the plugin's context.
 * @param peer - this bridge's own owner peer; the roster read speaks through it.
 * @param log - where a failed roster read lands.
 * @returns these faces as they stand right now.
 */
function usageFaces(ctx: Context, peer: GatewayPeer, log: (message: string) => void) {
  return {
    sessions: ctx.get('sessions') as SessionStoreFace | undefined,
    roster: sessionRoster(ctx, peer, log),
    credentials: ctx.get('credentials') as CredentialStoreFace | undefined,
    settings: ctx.get('settings') as SettingsFace | undefined,
    route: sessionRoute(ctx, peer, log),
  }
}

/**
 * Resolve the host services permission presets are read and switched through, now.
 *
 * Read per call, never captured at mount, for the reason the metadata faces are:
 * none of these is in this plugin's `inject` list, and a host that composes no
 * permission plugin answers `unknown-method` instead of failing to start. The
 * `Session` object the preset service needs is the store's own live instance —
 * the same object `sessionTitle` already takes — so no second lookup path exists
 * for it.
 * @param ctx - the plugin's context.
 * @returns the permission faces as they stand right now.
 */
function permissionFaces(ctx: Context) {
  return {
    sessions: ctx.get('sessions') as SessionStoreFace | undefined,
    presets: ctx.get('permissionPresets') as PermissionPresetsFace | undefined,
    sandbox: ctx.get('sandboxPolicy') as SandboxPolicyFace | undefined,
    approval: ctx.get('approval') as ApprovalPolicyFace | undefined,
  }
}

/**
 * Resolve the host's job registry, now.
 *
 * Read per call, never captured at mount, for the reason the metadata faces
 * are: `jobs` is not in this plugin's `inject` list, so a host that composes
 * no job plugin still serves protocol v1 — `jobs.list` answers
 * `jobs-unavailable` instead of the bridge failing to start. The face is
 * structural: this package imports no part of the registry's own types.
 * @param ctx - the plugin's context.
 * @returns the job faces as they stand right now.
 */
function jobFaces(ctx: Context) {
  return {
    jobs: ctx.get('jobs') as JobRegistryFace | undefined,
  }
}

/**
 * The bridge's configuration face.
 *
 * The field names are word for word the ones in `dsh-remote-web-ui`, so an existing
 * profile YAML carries over as is; this package has no schema dependency, and
 * {@link resolveBridgeConfig} fills in the defaults, so every field that was not
 * written is treated as absent. {@link Config.relayControlUrl} and
 * {@link Config.relayPublicSuffix} only change the meeting-point address; their
 * defaults are still the market endpoint and the market suffix, so they introduce
 * no new switch.
 *
 * {@link Config.relaySecondaryControlUrl} and {@link Config.relaySecondaryPublicSuffix}
 * are different: they have no defaults, and only writing both of them adds a second meeting point (see
 * {@link relaySecondaryOf} in `host/relay-secondary.ts`).
 */
export interface Config {
  /** Whether to claim a relay lease (default true). With it off only the local loopback entry is available. */
  relay?: boolean
  /** Whether to start a quick tunnel (default false): the tunnel target is always the ingress gate, never the webServer. */
  autoTunnel?: boolean
  /** The tunnel token: a named tunnel runs cloudflared with it. */
  tunnelToken?: string
  /** The fixed public base URL of the named tunnel (https://host[:port]). */
  publicBaseUrl?: string
  /** The managed profile; defaults to $DSH_PROFILE, then to 'desktop'. */
  profile?: string
  /** The LAN binding switch; unset means off (the old plugin's synonym: only true turns the edge on). */
  lanBind?: boolean
  /** Whether to sync the named tunnel's ingress service port to this machine (default false). */
  ingressSync?: boolean
  /** The Cloudflare account-level API token (used by ingress-sync, default undefined). */
  cfApiToken?: string
  /** The Cloudflare account id (default undefined). */
  cfAccountId?: string
  /** The named tunnel id (default undefined). */
  cfTunnelId?: string
  /** The relay control-plane base address (default https://dsh-market.com/api/relay): with a self-hosted
   * meeting point the four claim/release/register/unregister endpoints move with it. */
  relayControlUrl?: string
  /** The public suffix of the relay's stable subdomain (default .dsh-market.com): the hostname is
   * https://<id> plus it, and it decides the first-level subdomain. */
  relayPublicSuffix?: string
  /** The control-plane base address of the second meeting point (default undefined = no second meeting point):
   * with it the same identity claims a separate lease on the second relay, and the handshake starts announcing
   * that address too. */
  relaySecondaryControlUrl?: string
  /** The public suffix of the second meeting point (default undefined): the announced meeting point is
   * `wss://<id>` plus it, and without either field there is no second meeting point. */
  relaySecondaryPublicSuffix?: string
}

/** The configuration face with its defaults filled in: every field is a value a caller can use directly. */
export interface ResolvedBridgeConfig {
  relay: boolean
  autoTunnel: boolean
  tunnelToken: string | undefined
  publicBaseUrl: string | undefined
  profile: string
  lanBind: boolean | undefined
  ingressSync: boolean
  cfApiToken: string | undefined
  cfAccountId: string | undefined
  cfTunnelId: string | undefined
  relayControlUrl: string
  relayPublicSuffix: string
  relaySecondaryControlUrl: string | undefined
  relaySecondaryPublicSuffix: string | undefined
}

/** The configuration face after the defaults are filled in: every field is a value the caller can use directly. */
function configFieldsOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
}

/**
 * Read a boolean field.
 *
 * The profile YAML is written by hand, so 'true'/'false' are taken as booleans too; every
 * other value (absent, null, a mistyped literal) falls back to the default and never reads
 * a mistake as "off".
 * @param fields - the configuration field table.
 * @param key - the field name.
 * @param fallback - the default value.
 * @returns the effective boolean.
 */
function booleanField(fields: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = fields[key]
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

/**
 * Read an optional boolean field: both absent and mistyped read as undefined (= off).
 * @param fields - the configuration field table.
 * @param key - the field name.
 * @returns the boolean value or undefined.
 */
function optionalBooleanField(fields: Record<string, unknown>, key: string): boolean | undefined {
  const value = fields[key]
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

/**
 * Read an optional text field: absent, not a string, or blank all read as undefined.
 * @param fields - the configuration field table.
 * @param key - the field name.
 * @returns the trimmed non-empty text, or undefined.
 */
function optionalTextField(fields: Record<string, unknown>, key: string): string | undefined {
  const value = fields[key]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Complete the row configuration into the full configuration face the bridge uses.
 * @param raw - the row configuration the loader hands to the plugin (field names as in the old plugin).
 * @param env - the process environment, injected for tests.
 * @returns a configuration where every field has a determined value.
 */
export function resolveBridgeConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): ResolvedBridgeConfig {
  const fields = configFieldsOf(raw)
  return {
    relay: booleanField(fields, 'relay', true),
    autoTunnel: booleanField(fields, 'autoTunnel', false),
    tunnelToken: optionalTextField(fields, 'tunnelToken'),
    publicBaseUrl: optionalTextField(fields, 'publicBaseUrl'),
    profile: optionalTextField(fields, 'profile') ?? (env.DSH_PROFILE?.trim() || 'desktop'),
    lanBind: optionalBooleanField(fields, 'lanBind'),
    ingressSync: booleanField(fields, 'ingressSync', false),
    cfApiToken: optionalTextField(fields, 'cfApiToken'),
    cfAccountId: optionalTextField(fields, 'cfAccountId'),
    cfTunnelId: optionalTextField(fields, 'cfTunnelId'),
    // The defaults come only from the constants in relay-control.ts / relay-registry.ts; no second copy of the literals lives here.
    relayControlUrl: optionalTextField(fields, 'relayControlUrl') ?? RELAY_CONTROL_URL,
    relayPublicSuffix: optionalTextField(fields, 'relayPublicSuffix') ?? RELAY_BASE_SUFFIX,
    // The second meeting point has no defaults: unwritten means it does not exist, so a zero-configuration host sends not a single new request.
    relaySecondaryControlUrl: optionalTextField(fields, 'relaySecondaryControlUrl'),
    relaySecondaryPublicSuffix: optionalTextField(fields, 'relaySecondaryPublicSuffix'),
  }
}

/**
 * The replan interval used when the port is not bound yet.
 *
 * One recompose can let apply run before the listener binds, so the tunnel, the lease and
 * the LAN edge can all get an undecided port; this interval carries the meaning of the old
 * plugin's PORT_SETTLE_RETRY_MS.
 */
export const PORT_SETTLE_RETRY_MS = 1_000

/** The injection face of the one-shot retry timer (tests give it a fake clock). */
export interface PortSettleTimer {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** The one retry timer that exists before the port settles. */
export interface PortSettleRetry {
  /** Ask once for a "retry once the port settles"; if one is already queued nothing happens and this returns false. */
  request(): boolean
  /** The port settled: drop the queued one, and let the next unsettled run be timed and warned about again. */
  reset(): void
  /** Disposal: drop the queued one; later requests are no longer queued. */
  dispose(): void
  /** Whether a retry is queued right now. */
  readonly pending: boolean
}

/** The default timer: node's own setTimeout, unref'd so a pending wait never holds the process open. */
const nodePortSettleTimer: PortSettleTimer = {
  setTimeout(fn: () => void, ms: number): unknown {
    const handle = setTimeout(fn, ms)
    handle.unref()
    return handle
  },
  clearTimeout(handle: unknown): void {
    clearTimeout(handle as NodeJS.Timeout)
  },
}

/**
 * Build a one-shot retry plan for the time before the port settles.
 *
 * There should be only one such plan per process: the tunnel, the lease and ingress-sync
 * share it, otherwise every unsettled run queues another timer and they all replay
 * together after the port settles as duplicate claims and duplicate tunnel starts.
 * @param options - the retry action, the interval, the timer and the warning landing spot.
 * @returns the plan itself.
 */
export function createPortSettleRetry(options: {
  onRetry: () => void
  retryMs?: number
  timer?: PortSettleTimer
  warn?: (message: string) => void
}): PortSettleRetry {
  const retryMs = options.retryMs ?? PORT_SETTLE_RETRY_MS
  const timer = options.timer ?? nodePortSettleTimer
  let handle: unknown
  let armed = false
  let disposed = false
  let warned = false
  const clear = (): void => {
    if (!armed) return
    armed = false
    timer.clearTimeout(handle)
    handle = undefined
  }
  return {
    request(): boolean {
      if (disposed || armed) return false
      // One unsettled window warns only once: sync may be asked repeatedly, and the log must not grow with it.
      if (!warned) {
        warned = true
        options.warn?.('the web server port is not bound yet — the tunnel, the lease and the LAN edge are planned once it settles')
      }
      armed = true
      handle = timer.setTimeout(() => {
        armed = false
        handle = undefined
        if (!disposed) options.onRetry()
      }, retryMs)
      return true
    },
    reset(): void {
      clear()
      warned = false
    },
    dispose(): void {
      disposed = true
      clear()
    },
    get pending(): boolean {
      return armed
    },
  }
}

/** Every fact one plan needs once the port has settled. */
export interface BridgeWiringFacts {
  /** The configuration face after the defaults are filled in. */
  readonly config: ResolvedBridgeConfig
  /** The ingress gate's port: the tunnel, the lease and the LAN edge all point at it, not at the webServer's port. */
  readonly gatePort: number | undefined
  /** The startup binding the host/CLI gave (the criterion for the LAN edge yielding). */
  readonly startupHost?: string
  /** The LAN IPv4 literals this machine can listen on. */
  readonly candidates?: readonly string[]
  /** Whether the installed webserver schema accepts a wildcard bind (reported only, never written). */
  readonly wildcardSupported?: boolean
  /**
   * Whether remote access is already active (a paired device exists, or the user asked for a pairing code).
   * The default is treated as true to keep the pure function backward compatible; when false is passed explicitly and no tunnel is on, no lease is claimed.
   */
  readonly remoteArmed?: boolean
}

/** The product of one plan: the inputs of the tunnel, the lease, the LAN edge and ingress-sync. */
export interface BridgeWiringPlan {
  /** The port has not settled yet: the tunnel, the lease and the forwarder all wait for it. */
  readonly awaitPort: boolean
  /** The tunnel plan; a quick tunnel is undefined while the port is unsettled, and an unsettled target is never planned. */
  readonly tunnel: TunnelPlan | undefined
  /** Whether this run claims a lease. It is independent of the tunnel plan: a lease must be claimed even without a tunnel. */
  readonly claim: boolean
  /** The LAN edge plan: which address to listen on, or why it must stay off. */
  readonly forward: ForwardPlan
  /** The ingress-sync input: while the port is unsettled this is a single wait with no request. */
  readonly ingress: IngressSyncInput
}

/**
 * Plan one configuration and one gate port into four things: tunnel, lease, LAN edge, ingress-sync.
 *
 * All three "not the webServer port" decisions land here: the quick tunnel's target URL, the
 * port the lease claims, and the service port ingress-sync converges to are all the gate
 * port, so the public side only ever sees /ios/v1.
 * @param facts - the configuration, the gate port and the LAN capabilities.
 * @returns what should be done this time.
 */
export function bridgeWiringPlanOf(facts: BridgeWiringFacts): BridgeWiringPlan {
  const config = facts.config
  const gatePort = facts.gatePort
  const capability: LanBindCapability = {
    wildcardSupported: facts.wildcardSupported === true,
    candidates: [...(facts.candidates ?? [])],
  }
  return {
    awaitPort: gatePort === undefined,
    // The quick tunnel's target needs a port, the named tunnel's target lives in the cloud: only the former must wait for the port.
    tunnel: gatePort === undefined && config.autoTunnel ? undefined : tunnelPlanOf(config, gatePort),
    // The lease is a transport matter, but it is claimed on demand while no device is paired and no tunnel is configured (tunnel.mode === 'off'),
    // so a machine that never connected remotely does not spin in the background retrying.
    claim: config.relay && gatePort !== undefined
      && (facts.remoteArmed !== false || tunnelPlanOf(config, gatePort).mode !== 'off'),
    forward: forwardPlanOf(config.lanBind, facts.startupHost, capability),
    ingress: ingressInputOf({
      // This bridge row is on when it is mounted: there is no master switch, the switch is ingressSync itself.
      enabled: true,
      ingressSync: config.ingressSync,
      autoTunnel: config.autoTunnel,
      ...(config.publicBaseUrl === undefined ? {} : { publicBaseUrl: config.publicBaseUrl }),
      ...(config.cfApiToken === undefined ? {} : { cfApiToken: config.cfApiToken }),
      ...(config.cfAccountId === undefined ? {} : { cfAccountId: config.cfAccountId }),
      ...(config.cfTunnelId === undefined ? {} : { cfTunnelId: config.cfTunnelId }),
    }, gatePort),
  }
}

/** The trigger face of one lease claim. */
export interface LeaseClaimer {
  /** Claim once; a repeated call with the same port/target key sends no request. */
  claim(port: number | undefined, target?: string): boolean
  /** The key this process has already claimed. */
  readonly key: string | undefined
  /** Disposal: no further claim request is sent. */
  dispose(): void
}

/**
 * Build a deduplicating lease claimer.
 *
 * The claim has this single exit: the no-tunnel branch, the port-settled retry and the tunnel's URL change all go through it, so the same
 * key is not claimed twice; otherwise one settings sync loop would turn the lease's
 * last_seen into noise.
 * @param options - the claim action and the failure landing spot.
 * @returns the claimer.
 */
export function createLeaseClaimer(options: {
  start: (input: { port: number }) => Promise<unknown>
  log?: (message: string) => void
}): LeaseClaimer {
  let claimedFor: string | undefined
  let disposed = false
  return {
    claim(port: number | undefined, target?: string): boolean {
      const key = relayClaimKeyOf(port, target)
      if (disposed || key === undefined || port === undefined) return false
      if (claimedFor === key) return false
      claimedFor = key
      // The claim is a network round trip: a failure only logs one line and must never bubble up as an unhandled rejection.
      Promise.resolve()
        .then(async () => await options.start({ port }))
        .catch((error: unknown) => {
          options.log?.('the lease claim did not land: ' + (error instanceof Error ? error.message : String(error)))
        })
      return true
    },
    get key(): string | undefined {
      return claimedFor
    },
    dispose(): void {
      disposed = true
    },
  }
}

/** Which connectors an accepted lease should start. */
export interface LeaseConnectorWants {
  /** The named connector: started only under a quick tunnel plan, never a second cloudflared behind the operator's back. */
  readonly named: boolean
  /** The bridge connector: started when the lease carries a bridge authorization, independent of the tunnel plan. */
  readonly bridge: boolean
}

/**
 * The two things the plan and the lease decide, computed in one place.
 * @param plan - the current tunnel plan (undefined while unsettled).
 * @param claim - the lease the control plane accepted.
 * @returns which connectors should start.
 */
export function leaseConnectorWants(plan: TunnelPlan | undefined, claim: RelayClaim): LeaseConnectorWants {
  return {
    named: plan?.mode === 'quick' && claim.tunnel !== undefined,
    bridge: claim.bridge !== undefined,
  }
}

/**
 * The pair of starters for the lease connectors: the named connector reads the tunnel plan, the bridge connector reads only the lease.
 *
 * Both starters are injectable, so the whole "plan x lease" table can drive a real
 * RelayConnectorPair without mounting the plugin on a live host.
 * @param options - the plan reader and the two real starters.
 * @returns the seams RelayConnectorPair needs.
 */
export function leaseConnectorSeams(options: {
  plan: () => TunnelPlan | undefined
  startNamed: (token: string, hostname: string) => void
  startBridge: (start: RelayBridgeStart) => void
  stopNamed?: () => void
  stopBridge?: () => void
  log?: (message: string) => void
}): RelayConnectorPairOptions {
  return {
    startNamed(token: string, hostname: string): void {
      if (!leaseConnectorWants(options.plan(), { mode: 'named', hostname, tunnel: { id: '', token } }).named) {
        options.log?.('the lease names a tunnel but the plan runs none — no second cloudflared is started')
        return
      }
      options.startNamed(token, hostname)
    },
    startBridge(start: RelayBridgeStart): void {
      options.startBridge(start)
    },
    ...(options.stopNamed === undefined ? {} : { stopNamed: options.stopNamed }),
    ...(options.stopBridge === undefined ? {} : { stopBridge: options.stopBridge }),
  }
}


/** The registration facts one tunnel state gives. */
export interface RelayAnnounceFacts {
  /** The relay switch: with it off the row is not only unregistered, it is withdrawn from the Worker. */
  readonly relay: boolean
  /** The current tunnel plan mode. */
  readonly mode: TunnelPlan['mode'] | undefined
  /** The URL the tunnel reports while running; undefined when it is not running. */
  readonly url: string | undefined
}

/**
 * Which URL this tunnel state registers with the Worker, or nothing at all.
 *
 * Only the quick tunnel needs registration: the Worker proxies the stable subdomain to
 * this machine using that URL in the registry. A named tunnel has its own fixed hostname
 * and the bridge mode has its own transport, so neither writes this row.
 * @param facts - the tunnel plan, the URL it reports and the relay switch.
 * @returns the target to register, or undefined.
 */
export function relayAnnounceTargetOf(facts: RelayAnnounceFacts): string | undefined {
  if (!facts.relay || facts.mode !== 'quick') return undefined
  const url = facts.url?.trim()
  return url === undefined || url === '' ? undefined : url
}

/** The "stable subdomain -> this machine's tunnel" row on the Worker has exactly one exit. */
export interface RelayAnnouncer {
  /** Called once whenever the tunnel plan, the URL it reports or the relay switch changes. */
  sync(facts: RelayAnnounceFacts): void
  /** The target that was registered successfully; undefined means the Worker has no row pointing at this machine yet. */
  readonly registered: string | undefined
  /** Disposal: stop the retries; on `unregister` the Worker row is withdrawn as well. */
  dispose(unregister?: boolean): void
}

/**
 * Build an announcer.
 *
 * The semantics align with the old plugin's ensureRelayRegistrar / announceRelay / disposeRelayAnnouncer:
 * the same target is registered only once (a tunnel crash and restart reports a new URL, and
 * only then is it registered again); a failure only logs one line and the registrar backs
 * off and retries by itself, never bubbling up as an exception that would block the tunnel;
 * when the relay goes from on to off the row is withdrawn, so the stable subdomain does
 * not keep pointing at a host that is already off.
 *
 * The registered URL is the tunnel's target, and the tunnel's target is the ingress gate, so this row only exposes
 * `/ios/v1`: the announcer never exposes the host's route table to the public.
 * @param options - the identity source (read lazily, only touched when there really is a registration), the meeting-point address and the failure landing spot.
 * @returns the announcer itself.
 */
export function createRelayAnnouncer(options: {
  identity: () => RelayIdentity | undefined
  registrar?: (identity: RelayIdentity, onState: (state: RelayState) => void) => RelayRegistrar
  /** The relay control-plane base address: the registration row and the withdrawal follow the two paths derived from it (the default is still the market endpoint). */
  controlUrl?: string
  /** The public suffix of the stable subdomain (the default is still .dsh-market.com). */
  publicSuffix?: string
  log?: (message: string) => void
}): RelayAnnouncer {
  const build = options.registrar
    ?? ((identity: RelayIdentity, onState: (state: RelayState) => void) => new RelayRegistrar(identity, onState, {
      registerUrl: relayControlEndpointOf('register', options.controlUrl),
      unregisterUrl: relayControlEndpointOf('unregister', options.controlUrl),
      publicSuffix: options.publicSuffix,
    }))
  let registrar: RelayRegistrar | undefined
  let attempted: string | undefined
  let registered: string | undefined
  let disposed = false

  /** Get (or build) the registrar; if the identity cannot be read the announcer stays lazy. */
  const ensure = (): RelayRegistrar | undefined => {
    if (registrar !== undefined) return registrar
    const identity = options.identity()
    if (identity === undefined) return undefined
    registrar = build(identity, (state: RelayState) => {
      // The registration row is gone or the registration failed: the stable subdomain does not point at this machine right now.
      if (state.state !== 'running' && state.state !== 'registering') registered = undefined
    })
    return registrar
  }

  /** Withdraw the row on the Worker; a failure only logs one line. */
  const withdraw = (live: RelayRegistrar): void => {
    void live.unregister().catch((error: unknown) => {
      options.log?.('the relay registry row could not be withdrawn: '
        + (error instanceof Error ? error.message : String(error)))
    })
  }

  return {
    sync(facts: RelayAnnounceFacts): void {
      if (disposed) return
      if (!facts.relay) {
        const live = registrar
        registrar = undefined
        attempted = undefined
        registered = undefined
        if (live === undefined) return
        withdraw(live)
        live.dispose()
        return
      }
      // The same target is registered only once: repeated running events and the port-settled retry both end up here.
      const target = relayAnnounceTargetOf(facts)
      if (target === undefined || target === attempted) return
      const live = ensure()
      if (live === undefined) return
      attempted = target
      void live.announce(target).then((base) => {
        if (base !== undefined) registered = target
      }).catch((error: unknown) => {
        options.log?.('the relay registration did not land: '
          + (error instanceof Error ? error.message : String(error)))
      })
    },
    get registered(): string | undefined {
      return registered
    },
    dispose(unregister = false): void {
      if (disposed) return
      disposed = true
      const live = registrar
      registrar = undefined
      attempted = undefined
      registered = undefined
      if (live === undefined) return
      if (unregister) withdraw(live)
      live.dispose()
    },
  }
}


/** The relay half's switch: when on it is driven by the plan, when off the row is withdrawn and the lease released. */
export interface RelayHalfSwitch {
  /** Turn off once: withdraw the registration row on the Worker, release the lease, then dispose; a repeated call is a no-op. */
  off(): void
  /** Disposal: neither withdraw the row nor release the lease, only stop the retries (that row is the phone's bookmarked address and the server-side GC reclaims it). */
  dispose(): void
}

/**
 * Build the relay half's switch.
 *
 * The semantics align with the old plugin's `disposeRelayHalf(true)`: when the relay goes from
 * on to off the registration row is withdrawn first, then the lease is released with
 * `pair.release()`, and finally the half is disposed; a failure in either step only logs
 * one line and never bubbles up. Disposal is kept strictly separate - disposal only
 * `dispose()`s, it neither releases the lease nor withdraws the row, because one restart
 * would otherwise erase the stable address the phone has bookmarked.
 * @param parts - the announcer, the lease half and the failure landing spot.
 * @returns the switch itself.
 */
export function createRelayHalfSwitch(parts: {
  announcer: RelayAnnouncer
  /** The lease half: built lazily (it only exists after the port settles), so it is read at the moment of use. */
  pair?: () => { release(): Promise<void>; dispose(): void } | undefined
  log?: (message: string) => void
}): RelayHalfSwitch {
  let retired = false
  return {
    off(): void {
      if (retired) return
      retired = true
      // The announcer's own relay:false branch is responsible for withdrawing the row and stopping the retries.
      parts.announcer.sync({ relay: false, mode: undefined, url: undefined })
      const pair = parts.pair?.()
      if (pair === undefined) return
      void Promise.resolve()
        .then(async () => { await pair.release() })
        .catch((error: unknown) => {
          parts.log?.('the relay lease could not be released: '
            + (error instanceof Error ? error.message : String(error)))
        })
        // A failed release must also stop the connector: otherwise an already-off host still holds a socket.
        .finally(() => { pair.dispose() })
    },
    dispose(): void {
      if (retired) return
      retired = true
      parts.announcer.dispose()
    },
  }
}

/** The facts one live-address decision needs. */
export interface LivePublicOriginFacts {
  /** The accepted lease: the mode and hostname the control plane decided. */
  readonly lease: { readonly mode: RelayConnectorMode; readonly hostname: string } | undefined
  /** The target the relay registration succeeded with; undefined means it has not succeeded yet. */
  readonly registered: string | undefined
  /** The tunnel's current phase and URL. */
  readonly tunnel: { readonly phase: TunnelPhase; readonly url?: string } | undefined
}

/**
 * The bridge's own public entry point right now.
 *
 * The lease's stable subdomain takes priority only when someone really serves behind it:
 * bridge and named each have their own transport, but the quick tunnel relies on the
 * Worker proxying the subdomain to the tunnel URL this machine registered for it -
 * while the registration has not succeeded that subdomain points at the offline page, so
 * the QR code must fall back to the address the tunnel itself reports. The criterion
 * looks only at the two already-settled facts "lease mode and registration state",
 * never reads the clock, so it cannot be a race.
 * @param facts - the lease, the registration state and the tunnel phase.
 * @returns the public base address, or undefined (there is no dialable public entry point right now).
 */
export function livePublicOriginOf(facts: LivePublicOriginFacts): string | undefined {
  const lease = facts.lease
  if (lease !== undefined && (lease.mode !== 'quick' || facts.registered !== undefined)) {
    return 'https://' + lease.hostname
  }
  const tunnel = facts.tunnel
  return tunnel !== undefined && tunnel.phase === 'running' ? tunnel.url : undefined
}

/**
 * The LAN fallback address: taken only from the listen facts the LAN forwarder itself reports.
 *
 * Under the default configuration (lanBind off, the host bound to loopback) nothing listens
 * on this machine's LAN address, and putting that literal into the QR code would produce
 * an address nobody can dial. So there is no second source here: if the forwarder says it
 * is listening, report the address and port it is bound to (the kernel may replace 0 with
 * the real port, and only the pair it reports is dialable by a client); if the forwarder
 * is not listening, or the address and port have not settled, there is no fallback
 * address either. The first entry of the address list is not taken as a guess either -
 * a guessed address has nothing listening behind it.
 * @param forward - the LAN forwarder's current state snapshot; undefined means this row has not mounted the forwarder yet.
 * @returns the LAN address and port, or undefined (this machine has no LAN listener right now).
 */
export function lanOriginOf(forward: LanForwardState | undefined): { address: string; port: number } | undefined {
  if (forward === undefined || !forward.listening) return undefined
  const address = forward.address?.trim()
  const port = forward.port
  if (address === undefined || address === '' || port === undefined || !Number.isFinite(port)) return undefined
  return { address, port }
}

/**
 * One sampling: which LAN addresses this machine can listen on, and whether the installed
 * webserver schema accepts a wildcard bind.
 * @param configOf - the schema factory injection (for tests); by default the installed package is read.
 * @returns the capabilities needed to plan the LAN edge.
 */
export function lanBindCapabilityOf(configOf?: ConfigSchemaFactory): LanBindCapability {
  return { wildcardSupported: wildcardBindSupported(configOf), candidates: lanIPv4Addresses() }
}

/**
 * Which LAN base addresses a non-loopback bind can be reached at.
 *
 * A wildcard bind answers every interface, so every candidate gets a base address of its
 * own (a machine with several network cards can pick the one the phone can really
 * reach); a concrete literal is reachable only at itself, so only it is advertised.
 * @param host - the live bind, or the address pinned in the managed block while the port is unsettled.
 * @param port - the bound port.
 * @returns the base address table, empty when the bind stays on this machine.
 */
export function lanBasesOf(host: string | undefined, port: number): { address: string; base: string }[] {
  if (typeof host !== 'string' || !isLanReachableBind(host)) return []
  const addresses = isWildcardLiteral(host)
    ? lanIPv4Addresses()
    // A literal with no URL shape (a non-loopback IPv6 with a zone id) cannot be advertised: a made-up base address would
    // cost the phone the whole pairing attempt.
    : [bindUrlHostOf(host)].filter((address): address is string => address !== undefined && address !== '')
  return addresses.map(address => ({ address, base: 'http://' + address + ':' + String(port) }))
}

/** The facts the LAN binding status frame needs, read once at request time. */
export interface LanBindFrameInput {
  /** The managed profile. */
  profile: string
  /** The switch: true/false once it was flipped, undefined while it never was. */
  setting: boolean | undefined
  /** The address an old managed block still pins (before the cleanup). */
  blockHost: string | undefined
  /** The live bind of the running webServer (loopback in this design). */
  bindHost: string | undefined
  /** The LAN forwarder's live state. */
  forward: LanForwardState
  /** Why the forwarder is off (when the switch demands it be on). */
  forwardReason: ForwardStopReason | undefined
  /** Whether this process removed the block an old version left behind. */
  legacyBlockRemoved: boolean
  /** The settled port. */
  port: number | undefined
  /** What the installed webserver schema accepts (reported only, never written). */
  wildcardSupported: boolean
  /** The concrete local non-loopback IPv4 literals this process can listen on. */
  candidates: string[]
  /** The startup binding facts the CLI gave. */
  startupHost: string | undefined
}

/**
 * The LAN binding status frame, made a pure value so every field has direct unit coverage.
 *
 * `bindHost` is the address LAN clients can really dial - the forwarder's listener, or
 * the live bind when the operator points `--host` at the network - because the card
 * renders "bind: host:port" from it; `localBindHost` keeps the host process's own
 * listener beside it.
 * @param input - the facts read at request time.
 * @param firewallOf - the firewall summary reader (injected by tests).
 * @returns the frame the settings card reads.
 */
export function lanBindFrameOf(
  input: LanBindFrameInput,
  firewallOf: (port: number, lanOn: boolean) => FirewallSummary = firewallSummary,
): Record<string, unknown> {
  const capability: LanBindCapability = {
    wildcardSupported: input.wildcardSupported,
    candidates: input.candidates,
  }
  const plan = forwardPlanOf(input.setting, input.startupHost, capability)
  // Reachability looks at the LAN edge, not at the host's own bind: when the forwarder is up, look at its listener; when the operator lets
  // the host itself listen on the network, look at that live bind (the forwarder yields the port).
  const reachHost = input.forward.listening ? input.forward.address : input.bindHost
  return {
    profile: input.profile,
    setting: input.setting ?? null,
    blockHost: input.blockHost ?? null,
    bindHost: reachHost,
    localBindHost: input.bindHost ?? null,
    port: input.port,
    lanUrls: input.port !== undefined
      ? lanBasesOf(reachHost, input.port).map(entry => entry.base)
      : [],
    firewall: input.port !== undefined
      ? firewallOf(input.port, isLanReachableBind(reachHost))
      : { ok: true, managed: false },
    platform: process.platform,
    /** The LAN address the forwarder plans to listen on; null when it must stay off. */
    desiredHost: plan.host ?? null,
    /** Whether the running host's schema accepts a wildcard bind (reported only). */
    wildcardSupported: input.wildcardSupported,
    /** The concrete LAN literals this process can listen on. */
    supportedHosts: input.candidates,
    /** The switch is on but this machine has no listenable LAN IPv4 address. */
    lanBlocked: plan.reason === 'no-address',
    // Always false: no step of this design needs a restart. The field stays because the card renders it.
    pendingRestart: false,
    /** The block an old version wrote was removed by this process. */
    legacyBlockRemoved: input.legacyBlockRemoved,
    /** The LAN edge itself: where it listens and, when off, why. */
    forward: {
      listening: input.forward.listening,
      host: input.forward.address ?? null,
      port: input.forward.port ?? null,
      // A listening edge has no "why off": the reason describes only the one that is off.
      reason: input.forward.listening ? null : (input.forwardReason ?? null),
      error: input.forward.error ?? null,
    },
  }
}

/** The cleanup executor for the old managed block: one process cleans once, and it only deletes, never writes. */
export interface LegacyBlockCleaner {
  /** Queue one cleanup (a repeated call is a no-op); the cleanup runs in the deferred callback, not in the caller's frame. */
  run(): void
  /** The outcome that was produced, for the status frame's legacyBlockRemoved to read. */
  readonly cleanup: LegacyBlockCleanup | undefined
}

/**
 * Build a cleanup executor for the old managed block.
 *
 * The write path is gone (the LAN edge is a runtime forwarder), so the only remaining file
 * operation is deleting the block an old version wrote into the profile. It must leave
 * the caller's frame: the settings save holds the host's exclusive HMR transaction, and
 * writing the configuration file from there would re-enter the same transaction in the
 * configuration watcher (#1751/#1754). This cleanup carries a one-shot guard, so the
 * process touches the file at most once and later repeated calls are no-ops.
 * @param options - the profile reader, the delete action, the defer action and the failure landing spot.
 * @returns the cleanup executor.
 */
export function createLegacyBlockCleaner(options: {
  profile: () => string
  remove?: (profile: string) => LegacyBlockCleanup
  defer?: (fn: () => void) => void
  log?: (message: string) => void
}): LegacyBlockCleaner {
  const remove = options.remove ?? ((profile: string): LegacyBlockCleanup => removeManagedBlock(profile))
  const defer = options.defer ?? ((fn: () => void): void => { setImmediate(fn) })
  let started = false
  let cleanup: LegacyBlockCleanup | undefined
  return {
    run(): void {
      if (started) return
      started = true
      defer(() => {
        try {
          cleanup = remove(options.profile())
        } catch (error) {
          // A deferred cleanup that fails must never bubble up as an unhandled rejection: the caller has already answered.
          options.log?.('the legacy lan-bind block could not be removed: ' + (error instanceof Error ? error.message : String(error)))
        }
      })
    },
    get cleanup(): LegacyBlockCleanup | undefined {
      return cleanup
    },
  }
}

/** The members of the inbound stack: their teardown order relative to each other is a hard constraint. */
export interface BridgeIngressStack {
  readonly ingress?: { dispose(): void }
  readonly forwarder?: { stop(): unknown }
  readonly connectors?: { dispose(): void }
  readonly tunnel?: { dispose(): void }
  readonly gate?: { stop(): void }
}

/**
 * Tear down the whole inbound stack, in a fixed order.
 *
 * The forwarder goes first (it holds the outermost listener on the LAN side), then the
 * connectors (they send the socket back to the gate), then the tunnel, and the gate
 * last - the gate must be the last one closed, otherwise the earlier steps pin the
 * still-living connections to an upstream that no longer exists. A member that throws
 * does not affect the ones after it.
 * @param stack - the members that are currently alive.
 * @param log - where a failed teardown lands.
 * @returns the names of the members that were actually released, in release order.
 */
export function disposeBridgeStack(stack: BridgeIngressStack, log?: (message: string) => void): string[] {
  const steps: [keyof BridgeIngressStack, () => void][] = [
    ['ingress', () => { stack.ingress?.dispose() }],
    ['forwarder', () => {
      // The forwarder's stop is asynchronous: a rejected promise must not be voided, so it is caught here.
      void Promise.resolve()
        .then(async () => await stack.forwarder?.stop())
        .catch((reason: unknown) => {
          log?.('the LAN forwarder did not stop cleanly: '
            + (reason instanceof Error ? reason.message : String(reason)))
        })
    }],
    ['connectors', () => { stack.connectors?.dispose() }],
    ['tunnel', () => { stack.tunnel?.dispose() }],
    ['gate', () => { stack.gate?.stop() }],
  ]
  const released: string[] = []
  for (const [name, release] of steps) {
    if (stack[name] === undefined) continue
    try {
      release()
    } catch (error) {
      log?.('the ingress stack member ' + name + ' did not release cleanly: ' + (error instanceof Error ? error.message : String(error)))
    }
    released.push(name)
  }
  return released
}

/**
 * The upstream the gate dials: the host and port the host webServer itself listens on.
 *
 * The port goes through {@link livePortOf} for normalization - one recompose can hand
 * the plugin a half-read webServer, and NaN/Infinity are not ports, so they take the
 * same wait path as "not bound yet". A wildcard bind becomes a loopback literal:
 * the gate itself only listens on loopback, and dialing 0.0.0.0 is not the semantics it wants.
 * @param server - the host web server.
 * @returns the host and port; undefined while the port is unsettled.
 */
function webServerFacts(server: { getOrigin?: () => string; port?: number }): { host: string; port: number | undefined } {
  const port = livePortOf(server.port)
  let host = '127.0.0.1'
  try {
    const name = new URL(server.getOrigin?.() ?? '').hostname
    if (name !== '' && !isWildcardLiteral(name)) host = name
  } catch {
    // A host with no readable origin is dialed as loopback: the gate is loopback-only anyway.
  }
  return { host, port }
}

/**
 * Read a host service; unreadable means it is not mounted.
 *
 * A capture-like test context carries no service registry, a real host does; both read
 * as undefined or as that service, and nothing here ever throws - an absent optional
 * service must not keep the whole row from mounting.
 * @param ctx - the plugin's context.
 * @param name - the service name.
 * @returns the service, or undefined.
 */
function hostService<T>(ctx: Context, name: string): T | undefined {
  const get = (ctx as { get?: (key: string) => unknown }).get
  return typeof get === 'function' ? get.call(ctx, name) as T | undefined : undefined
}

/**
 * Read this profile's relay identity, generating it the first time if needed.
 * @param profile - the managed profile.
 * @param log - where a failed read lands.
 * @returns the identity, or undefined (the profile name cannot be a path segment, or the file cannot be read back).
 */
function relayIdentityOf(profile: string, log: (message: string) => void): RelayIdentity | undefined {
  try {
    return loadRelayIdentity(profile)
  } catch (error) {
    log('the relay identity could not be read, so the relay half stays off: ' + String(error))
    return undefined
  }
}

/**
 * Read an identity that already exists, never generating one.
 *
 * The difference from {@link relayIdentityOf} is exactly "no generation": this path
 * only wants to know whether an identity is on disk, and when there is none it should
 * do nothing at all.
 * @param profile - the managed profile.
 * @param log - where a failed read lands.
 * @returns the identity, or undefined (no usable identity, and nothing was written).
 */
function existingRelayIdentityOf(profile: string, log: (message: string) => void): RelayIdentity | undefined {
  try {
    return readExistingRelayIdentity(profile)
  } catch (error) {
    log('the relay identity could not be read, so the previous registration stays as it is: ' + String(error))
    return undefined
  }
}

/**
 * Close out the relay half left over from the previous mount with an identity that
 * already exists: first withdraw the registration row on the Worker, then release the
 * lease once.
 *
 * The settings are a snapshot taken at mount time, and a user who changes the relay to
 * false remounts the plugin row: the old effect's teardown by design does not release
 * (that row is the phone's bookmarked address), and the new effect under relay=false
 * builds no lease half, so on the real path the release can only happen here. Both
 * steps are best-effort, each failure logs one line and never bubbles up as an
 * exception - one mount must not fail just because the relay control plane is offline.
 * @param parts - the identity and the failure landing spot.
 */
export async function retireStaleRelayHalfOf(parts: {
  identity: RelayIdentity
  /** The relay control-plane base address: the withdrawal and the release both go to the configured one (the default is still the market endpoint). */
  controlUrl?: string
  log?: (message: string) => void
}): Promise<void> {
  try {
    await unregisterRelay(parts.identity, relayControlEndpointOf('unregister', parts.controlUrl))
  } catch (error) {
    parts.log?.('the previous relay registration could not be withdrawn: '
      + (error instanceof Error ? error.message : String(error)))
  }
  try {
    await releaseRelayLease(parts.identity, { url: relayControlEndpointOf('release', parts.controlUrl) })
  } catch (error) {
    parts.log?.('the previous relay lease could not be released: '
      + (error instanceof Error ? error.message : String(error)))
  }
}

/**
 * One log line of text for a lease state.
 *
 * `idle` and `claiming` are internal transitional states before each attempt and produce
 * no console output; only the observable outcomes (`claimed` and `failed`) are kept.
 * @param state - the lease half's current state.
 * @returns one readable status line, or undefined (a transitional state that needs no printing).
 */
export function relayStateLine(state: RelayPairState): string | undefined {
  if (state.state === 'claimed') return 'claimed ' + state.mode + ' ' + state.hostname
  if (state.state === 'failed') return 'failed ' + state.error
  return undefined
}

/**
 * One log line of text for a bridge connector state.
 *
 * `idle` and `dialing` are internal transitional states of the reconnect process; only
 * `connected` and `failed` are kept.
 * @param state - the bridge connector's current state.
 * @returns one readable status line, or undefined (a transitional state that needs no printing).
 */
export function relayBridgeStateLine(state: RelayBridgeState): string | undefined {
  if (state.state === 'connected') return 'connected ' + state.instance
  if (state.state === 'failed') return 'failed ' + state.error
  return undefined
}

/**
 * Wrap a status callback with deduplication and transitional-state filtering: ignore
 * undefined lines, and print a fully identical consecutive line only once.
 *
 * The background exponential backoff retry repeatedly walks through
 * `claiming -> failed` when the network is down or the upstream fails (such as
 * `cf-api-unavailable`); after the transitional states are filtered and the result lines
 * are deduplicated, one failure is reported only once, and the recovery to `claimed`
 * is printed normally again.
 * @param prefix - the log prefix (such as `'relay lease: '`).
 * @param lineOf - the map from state to text line; returning undefined means the state is ignored.
 * @param log - the underlying log function.
 * @returns the status observation callback.
 */
export function createDedupedStateLogger<T>(
  prefix: string,
  lineOf: (state: T) => string | undefined,
  log: (message: string) => void,
): (state: T) => void {
  let lastLine: string | undefined
  return (state: T): void => {
    const line = lineOf(state)
    if (line === undefined || line === lastLine) return
    lastLine = line
    log(prefix + line)
  }
}

/**
 * Mount the bridge.
 *
 * Guarded by the family's single-instance rule: the aggregate row
 * (`web-ui-remote-bridge`) and a standalone install of this same package can
 * both be live in one profile, and the second mount would otherwise register
 * `/ios/v1` and the token route a second time. Whichever source mounts first
 * owns the package name; the other is queued and replayed when that owner
 * disposes.
 * @param ctx - the plugin's context, carrying the gateway and web server.
 */
function applyImpl(ctx: Context, config?: unknown): void {
  const log = (message: string): void => { console.log(`[remote-bridge] ${message}`) }
  // The configuration face: the field names match dsh-remote-web-ui, so an existing profile YAML carries over as is (see Config).
  const settings = resolveBridgeConfig(config)
  const roster = new DeviceRoster({ file: join(dshHome(), ROSTER_PATH), log })
  // The reasoning level per model: one per host, shared by all connections (contract section 4). Read once and used,
  // a broken read is treated as an empty table and logs one line, and the host keeps serving the model catalog.
  const modelEfforts = new ModelEffortPreferences({ file: join(dshHome(), EFFORT_PATH), log })
  const pairing = new PairingService()
  const approvals = new ApprovalRegistry()
  // The owner peer is the full-control credential the gateway demands since
  // 0.2.1; it is safe to hold from mount because every call that can trigger
  // it is gated by the bridge's own pairing check (see core/owner-peer.ts).
  const ownerPeer = createOwnerPeer(ctx)
  const questions = new QuestionClaims({ gateway: ctx.typertGateway, peer: ownerPeer, log })
  // The whole-page cards (section 35): one host-level card table shared by all connections - an action belongs only
  // to the tool call that started it, no matter which device it came back from.
  const ui = new UiCards()
  // One roster per mount, shared by every connection: a background job is a fact
  // about the host, not about the device that asked about it.
  const jobs = new JobRoster({ faces: () => jobFaces(ctx), log })
  const sessionMeta = new SessionMeta(() => sessionMetaFaces(ctx), () => Date.now(), log)
  // Usage readings: a session's window and its composition are folded out of the events the host
  // broadcasts, the balance is looked up with the host's own credentials and settings. One per host,
  // shared by all connections - when two phones ask, the upstream should still see only one
  // request (core/usage.ts).
  // The ledger aggregates over the two HTTP routes of the dsh-usage plugin on this host, through the local loopback origin: that
  // plugin publishes no cordis service, and the port comes from `webServer` (first getOrigin(), and if that fails the
  // listening port). Without it `usage.stats` answers no-usage-plugin and every other reading stays unchanged.
  const usageRoutes = new LoopbackUsage({ origin: () => hostWebOrigin(ctx.webServer), log })
  const usageStats = new UsageStatsReader({ transport: () => usageRoutes, now: () => Date.now(), log })
  const usage = new UsageService({ faces: () => usageFaces(ctx, ownerPeer, log), now: () => Date.now(), stats: usageStats, log })
  // The push channel takes one of two roads and is off when it has neither (§28):
  // this machine's own Apple key, or the hosted relay that signs with the key no
  // deployment may ship. The local key always wins — a developer's delivery never
  // travels through the service — and the relay exists because an App distributed
  // to everyone cannot carry a private key to every machine.
  const apns = apnsConfigFromEnv()
  const relayUrl = relayUrlFromEnv()
  // One client for both channels: an APNs provider token is minted per key and
  // then reused, so a second client would only double the mint rate Apple
  // throttles (core/push.ts, host/apns.ts).
  const apnsSender = apns === undefined ? undefined : new ApnsSender({ config: apns, log })
  // Only one road is ever built. The relay's credential is not on this machine at
  // all until a phone registers it, so the relay is armed per event rather than
  // decided once at mount: a bridge with neither route is as inert as one with no
  // key ever was.
  const relaySender = apnsSender === undefined ? new RelaySender({ url: relayUrl }) : undefined
  const pushSender = apnsSender ?? relaySender
  const pushMode: PushRoute = apnsSender === undefined ? 'relay' : 'direct'
  const relayArmed = (): boolean => roster.relayTargets().length > 0
  // What one event is addressed to. On the direct road every registration is a
  // target; on the relay only a row holding the token that road signs with, because
  // a registration from before the relay existed is a phone this machine cannot
  // reach at all. One mapping for both channels, so a notification and a card can
  // never disagree about who is reachable.
  const pushTargets = () => (apnsSender === undefined ? roster.relayTargets() : roster.pushTargets())
  // What the mount log says once the roster has been read. `off` is a real answer
  // rather than a failure: it is the channel a deployment with no key and no
  // registered relay token has always had (§28).
  const pushChannelDescription = (): PushChannelDescription => {
    const route = pushRouteOf(apnsSender !== undefined, relayArmed())
    if (route === 'direct') return { route, ...(apns === undefined ? {} : { keyId: apns.keyId, teamId: apns.teamId }) }
    return route === 'relay' ? { route, relayUrl } : { route }
  }
  const push = new PushNotifier({
    targets: () => pushTargets().map(({ push: registration }) => ({
      deviceToken: registration.deviceToken,
      environment: registration.environment,
      bundle: registration.bundle,
      ...(registration.locale === undefined ? {} : { locale: registration.locale }),
      ...(registration.relayToken === undefined ? {} : { relayToken: registration.relayToken }),
    })),
    ...(pushSender === undefined ? {} : { sender: pushSender }),
    mode: pushMode,
    ...(relaySender === undefined ? {} : { available: relayArmed }),
    titles: id => sessionMeta.title(id),
    now: () => Date.now(),
    log,
  })
  // The lock-screen card path (§29). It reads the same roster, through the same
  // client, and is inert for exactly the same reason: no route, no sender, no card.
  // A token APNs — or the relay — reports dead is dropped from its device row here,
  // which is the whole of the recovery: the next card registers a fresh one.
  const liveActivity = new LiveActivityNotifier({
    targets: () => pushTargets().flatMap(({ push: registration }) => (registration.liveActivityTokens ?? []).map(({ activityId, token, sessionId }) => ({
      activityId,
      token,
      // The session is the card's address (§29.9). A registration written before
      // that field existed simply has none, and its card is never pushed to.
      ...(sessionId === undefined ? {} : { sessionId }),
      environment: registration.environment,
      bundle: registration.bundle,
      ...(registration.relayToken === undefined ? {} : { relayToken: registration.relayToken }),
    }))),
    ...(pushSender === undefined ? {} : { sender: pushSender }),
    ...(relaySender === undefined ? {} : { available: relayArmed }),
    now: () => Date.now(),
    log,
    retire: async (activityId, token) => {
      const dropped = await roster.removeLiveActivityToken(activityId, token)
      // A dead token is a roster change like any other: the session it named may
      // have just lost its last card, and a watcher for it must close.
      if (dropped) watchers.sync()
      return dropped
    },
  })
  // The quiet gate both channels announce a finished turn through: §28's
  // notification and §29's card end wait for the host's own answer that the session's
  // whole family is quiet — the root its parent chain climbs to, every session under
  // that root at any depth, and any job the host attributes to one of them. A family
  // that stays busy is never announced, and a subagent session's own turn end is
  // dropped unless the phone prompted it. Inert while no key is configured, because
  // both channels are then off and no timer is worth arming.
  const turnEndQuiet = new TurnEndQuietGate({
    push,
    liveActivity,
    probe: sessionQuietProbe({ gateway: ctx.typertGateway, peer: ownerPeer, jobs }),
    reportAfterMs: turnEndQuietMaxWait(),
    log,
  })
  // The bridge's own follow streams (§28/§29): a suspended phone has no socket,
  // so the turn end its card has to show would otherwise be seen by nobody. One
  // watcher per session that still holds a card token, armed from the roster and
  // never from a client frame.
  const watchedSessions = (): readonly string[] => {
    const sessions = new Set<string>()
    for (const { push: registration } of pushTargets()) {
      for (const token of registration.liveActivityTokens ?? []) {
        if (token.sessionId !== undefined) sessions.add(token.sessionId)
      }
    }
    return [...sessions]
  }
  const watchers = new StandingWatchers({
    gateway: ctx.typertGateway,
    peer: ownerPeer,
    sessions: watchedSessions,
    // Both channels are handed over on either road: a watcher is what makes a turn
    // end reach a suspended phone when the bridge can tell it at all, and the
    // notifiers are inert until their route is armed.
    liveActivity,
    push,
    turnEndQuiet,
    log,
  })
  const permissions = new SessionPermissions(() => permissionFaces(ctx), log)
  // The extension seam publishes no protocol vocabulary of its own: another
  // plugin registers the method names, payloads and topics it owns, and this
  // package only dispatches and fans out what it was handed.
  // The squad domain of the `dsh-agents` plugin is read over this host's own
  // loopback origin: that plugin serves its routes on the very web server this
  // bridge already injects. Both the origin and the ledger directory are resolved
  // per call — the listener may not have bound a port when this row mounts, and a
  // DSH home is not a fact to capture once.
  const squads = new LoopbackSquads({
    origin: () => {
      try {
        return ctx.webServer.getOrigin()
      } catch {
        return undefined
      }
    },
    ledgerDirectory: () => join(dshHome(), 'dsh-agents'),
    log,
  })
  const extensions = new RemoteBridgeRegistry()
  /**
   * The two wirings of the second meeting point on the protocol surface: the announcement in `hello` and
   * the receipt of `relay.grant`.
   *
   * Only a host that both configured a second meeting point and has the relay on has this
   * surface; with either condition missing, the handshake is word for word the same as
   * before this channel existed: the capability table has no such name, the answer has no
   * such key, `relay.grant` is still `unknown-method`, and the roster gains no block either.
   * The half that really claims is built in the inbound stack below (it has to wait for the
   * port to settle), and the hub is built earlier, so only a live reference lives here: both
   * wirings take it at call time and never capture a snapshot.
   *
   * The half that really claims is built in the inbound stack below (it has to wait for the
   * port to settle), and the hub is built earlier, so only a live reference lives here: both
   */
  const secondaryWiring = relaySecondaryOf(settings)
  const liveSecondary: { half?: RelaySecondaryHalf } = {}
  const relayFace: RelayTierFace | undefined = secondaryWiring === undefined || !settings.relay
    ? undefined
    : {
      origin: () => liveSecondary.half?.origin(),
      grantLanded: () => {
        // The redemption runs in the background: the answer to `relay.grant` does not wait for the second meeting
        // point's round trip (see core/connection.ts), and a failure here is absorbed by that half's own backoff.
        void liveSecondary.half?.grantReceived().catch((error: unknown) => {
          log('the second meeting point claim did not land: '
            + (error instanceof Error ? error.message : String(error)))
        })
      },
    }
  // Live references of the inbound stack: the tunnel, the lease and the registration state on the Worker are
  // established by the effect below, and the pairing-token route only reads their current
  // state, so a tunnel that has not started and a lease that has not been claimed are never
  // reported as existing addresses.
  const liveIngress: {
    tunnel?: TunnelManager
    pair?: RelayConnectorPair
    registered?: () => string | undefined
    /** The LAN forwarder's current state; undefined means this row has not mounted the forwarder yet. */
    forward?: () => LanForwardState
    /** Wake the lease claim on demand: called when the roster shows an existing device, the user opens the pairing panel, or a new device finishes pairing. */
    armRelay?: () => void
  } = {}

  /** The user asked for a pairing code or completed a device pairing in this process. */
  let pairingRequested = false
  const isRemoteArmed = (): boolean => pairingRequested || roster.devices().length > 0
  const wakeRelay = (): void => {
    pairingRequested = true
    liveIngress.armRelay?.()
  }

  const hub = new BridgeHub({
    extensions,
    gateway: ctx.typertGateway,
    pairing,
    roster,
    modelEfforts,
    approvals,
    questions,
    ui,
    jobs,
    sessionMeta,
    usage,
    permissions,
    ownerPeer,
    squads,
    push,
    liveActivity,
    turnEndQuiet,
    onPushRegistered: () => { watchers.sync() },
    ...(relayFace === undefined ? {} : { relay: relayFace }),
    onDeviceEnrolled: () => { wakeRelay() },
    now: () => Date.now(),
    clientTimeZone: localTimeZone,
    log,
  })

  // A capture-only test context implements no service registry; a Host always
  // does. Without it the bridge still serves protocol v1, minus other plugins'
  // methods, which is exactly what not publishing the seam means.
  if (typeof (ctx as { provide?: unknown }).provide === 'function') {
    ctx.provide(REMOTE_BRIDGE_SERVICE, createRemoteBridgeFace(extensions, hub))
  }



  /**
   * The bridge's own public entry point right now: the order is settled in one place by
   * {@link livePublicOriginOf} - the lease's stable subdomain takes priority only when
   * someone really serves behind it, and while the quick tunnel's registration has not
   * landed it falls back to the tunnel's running URL; a subdomain pointing at the offline
   * page is never used for the QR code.
   * @returns the public base address, or undefined (there is no public entry point right now).
   */
  const realtimeOrigin = (): string | undefined => livePublicOriginOf({
    lease: liveIngress.pair?.lease,
    registered: liveIngress.registered?.(),
    tunnel: liveIngress.tunnel?.info,
  })

  /**
   * The LAN fallback when there is no public address: only the address and port the LAN
   * forwarder itself says it listens on are answered, and while the forwarder does not
   * listen there is no fallback address (which is exactly the case with the default lanBind off).
   * @returns one address and port, or undefined (this machine has no LAN listener right now).
   */
  const lanOrigin = (): { address: string; port: number } | undefined => lanOriginOf(liveIngress.forward?.())

  ctx.effect(() => {
    const upgradeRoute: Parameters<typeof ctx.webServer.registerUpgrade>[0] & {
      readonly auth?: 'anonymous' | 'required' | 'deny'
    } = {
      path: WS_PATH,
      // Protocol v1 accepts unauthenticated connections in UNPAIRED state and restricts
      // them to hello / pair.begin / pair.finish until device-token verification succeeds.
      auth: 'anonymous',
      handler: makeUpgradeHandler(hub, roster, log),
    }
    const disposeUpgrade = ctx.webServer.registerUpgrade(upgradeRoute)
    const disposeRoute = ctx.webServer.register(makePairTokenRoute({
      pairing,
      log,
      // Live first: the QR code carries the bridge's own public entry point, the environment variable comes next,
      // and the LAN forwarder's own reported listen address is the last fallback (with no listener there is no
      // fallback address, and the response shape stays the same).
      realtime: realtimeOrigin,
      lan: lanOrigin,
      onPairTokenIssued: () => { wakeRelay() },
    }))
    log(`protocol v1 listening on ${WS_PATH}`)
    // Where the channel stands is only knowable once the roster is read: a relay
    // token may already be on disk, and a line written before that read would
    // claim a route the bridge is not on. One line, after the one disk read.
    void roster.load()
      .then(() => {
        watchers.sync()
        if (roster.devices().length > 0) liveIngress.armRelay?.()
      })
      .catch(() => undefined)
      .finally(() => { log(pushChannelLine(pushChannelDescription())) })
    return () => {
      disposeUpgrade()
      disposeRoute()
      watchers.dispose()
      turnEndQuiet.dispose()
      hub.dispose()
      jobs.dispose()
    }
  }, 'remote-bridge: protocol v1 routes')

  // The model tool of section 35: `ui_present` hands the agent's whole page to the paired clients and
  // returns the structured events as its own result when the user acts. It is registered in
  // `ctx.effect` and returns a disposer, so on plugin unload the tool name disappears with
  // the row and the host's tool table is left with no pointer to an empty implementation;
  // `execute` passes `exec.signal` all the way to the claim table, so a cancelled turn settles that card at once.
  ctx.effect(() => {
    const disposeTool = ctx.tools.register(createUiPresentTool({
      present: async (card, signal) => await hub.present(card, signal),
    }))
    log('model tool ui_present registered')
    return () => { disposeTool() }
  }, 'remote-bridge: ui_present tool')

  // The bridge's own inbound surface: the gate starts first, and the tunnel, the lease and the LAN edge all
  // point at the gate port, so the public side only sees the single /ios/v1 entry. The whole stack
  // hangs on one effect: while the port is unsettled it queues one retry, and the teardown
  // releases ingress -> forwarder -> connectors -> tunnel -> gate (disposeBridgeStack), with the
  // gate closed last.
  ctx.effect(() => {
    const forwarder = new LanForwarder()
    // The LAN fallback of the pairing token reads this: it has an answer only when the forwarder really listens.
    liveIngress.forward = () => forwarder.snapshot()
    liveIngress.armRelay = () => {
      if (disposed || gatePort === undefined || !settings.relay) return
      ensureRelay()
      claimer?.claim(gatePort, tunnel.info.url)
      // The second meeting point claims under the same trigger: its first claim has to carry the roster's
      // authorization, so the claim waits until the roster has been read (load() is memoized, and repeated
      // calls no longer read the disk). Without this line the on-demand path never claims it.
      void roster.load().then(() => secondary?.claim()).catch(() => undefined)
      liveIngress.pair = relayPair
    }
    const tunnel = new TunnelManager()
    const ingress = new IngressSync()
    // The named connector starts only under a quick tunnel plan (the leaseConnectorSeams criterion).
    const namedConnector = createNamedRelayConnector()
    // The bridge connector: started when the lease carries a bridge authorization, independent of the tunnel plan.
    const runner = createRelayBridgeRunner({
      onState: createDedupedStateLogger('relay bridge: ', relayBridgeStateLine, log),
    })
    const cleaner = createLegacyBlockCleaner({ profile: () => settings.profile, log })
    let plan: TunnelPlan | undefined
    let relayPair: RelayConnectorPair | undefined
    // The lease half of the second meeting point: it shares the same identity with the first half, everything else is its own.
    let secondary: RelaySecondaryHalf | undefined
    let claimer: LeaseClaimer | undefined
    let relayIdentity: RelayIdentity | undefined

    /**
     * This profile's relay identity, read once and shared: the lease half and the announcer must be the same
     * object, otherwise only one half could carry the new_secret of the first registration.
     * @returns the identity, or undefined (when it cannot be read neither half starts).
     */
    const identityOf = (): RelayIdentity | undefined => {
      relayIdentity ??= relayIdentityOf(settings.profile, log)
      return relayIdentity
    }

    // The "stable subdomain -> this machine's tunnel" row on the Worker: only a quick tunnel plan writes it, and a
    // failure only logs one line and never blocks the tunnel. The registered URL is the tunnel's target, that is the
    // ingress gate, so this row only exposes /ios/v1.
    const announcer = createRelayAnnouncer({
      identity: identityOf,
      controlUrl: settings.relayControlUrl,
      publicSuffix: settings.relayPublicSuffix,
      log,
    })
    // The only exit when the relay is off: withdraw the registration row plus release each of the two leases once (the old
    // plugin's disposeRelayHalf(true); today each meeting point has a lease of its own). The two halves release
    // their own leases, and one failure does not affect the other.
    const relayHalf = createRelayHalfSwitch({
      announcer,
      pair: () => {
        const halves = [relayPair, secondary].filter((half): half is RelayConnectorPair | RelaySecondaryHalf => half !== undefined)
        if (halves.length === 0) return undefined
        return {
          async release(): Promise<void> {
            for (const half of halves) await half.release()
          },
          dispose(): void {
            for (const half of halves) half.dispose()
          },
        }
      },
      log,
    })
    liveIngress.registered = () => announcer.registered
    // The moment the tunnel itself reports its URL is the moment to register; events other than running register nothing and
    // withdraw nothing (that row is the phone's bookmarked address, and it is withdrawn only when the relay is turned off).
    tunnel.onPhase((info) => {
      announcer.sync({
        relay: settings.relay,
        mode: plan?.mode,
        url: info.phase === 'running' ? info.url : undefined,
      })
    })

    /**
     * Build the relay half, once only, and only after the port has settled.
     *
     * Reading the identity generates an identity file in $DSH_HOME, so it follows the fact that
     * there really is a port to publish: a host without a webServer port must leave nothing behind.
     */
    const ensureRelay = (): void => {
      if (relayPair !== undefined || claimer !== undefined || !settings.relay) return
      const identity = identityOf()
      if (identity === undefined) return
      relayPair = new RelayConnectorPair(identity, {
        ...leaseConnectorSeams({
          plan: () => plan,
          startNamed: (token, hostname) => { namedConnector.start(token, hostname) },
          startBridge: (start) => { runner.start(start) },
          stopNamed: () => { namedConnector.stop() },
          stopBridge: () => { runner.stop() },
          log,
        }),
        controlUrl: settings.relayControlUrl,
        onState: createDedupedStateLogger('relay lease: ', relayStateLine, log),
      })
      claimer = createLeaseClaimer({
        start: async (input) => { await relayPair?.start({ port: input.port, pluginVersion: readPluginVersion() }) },
        log,
      })
      ensureSecondary(identity)
    }

    /**
     * Build the lease half of the second meeting point: it is built only when it is configured, built once, and shares
     * the same identity with the first half.
     * It reads the newest grant in the roster (the first half never reads it), and the connector, the release and the
     * backoff are a set of their own: however this half fails, the lease and the connector at the market edge are unaffected.
     * @param identity - the relay identity of this profile (both meeting points must be the same object).
     */
    const ensureSecondary = (identity: RelayIdentity): void => {
      if (secondary !== undefined || secondaryWiring === undefined) return
      // The second connector's own state record: two connectors writing the same file would overwrite each other.
      const secondaryRunner = createRelayBridgeRunner({
        stateFile: relaySecondaryBridgeStateFile(),
        onState: (state) => {
          log('relay secondary bridge: ' + state.state + (state.state === 'failed' ? ' ' + state.error : ''))
          // A refused attach (the relay's `403 lease-stale`, or a refused credential) means this lease is no longer fresh:
          // the half claims again at once. Whether it should claim is the half's own decision (only while it still
          // believes it holds the lease); here the connector's reported failure is only relayed.
          if (state.state === 'failed') secondary?.connectorFailed(state.error)
        },
      })
      secondary = createRelaySecondaryHalf({
        identity,
        controlUrl: secondaryWiring.controlUrl,
        publicSuffix: secondaryWiring.publicSuffix,
        grant: () => roster.relayGrant()?.grant,
        port: () => gatePort,
        pluginVersion: () => readPluginVersion(),
        startBridge: (start) => { secondaryRunner.start(start) },
        stopBridge: () => { secondaryRunner.stop() },
        onState: (state) => { log('relay secondary lease: ' + relayStateLine(state)) },
      })
      liveSecondary.half = secondary
    }
    let gate: IngressGate | undefined
    let gatePort: number | undefined
    let disposed = false
    let lastFirewall: AppliedFirewallState | undefined

    /**
     * The LAN edge and the firewall rule: the listen address is chosen by the plan, and the rule is only
     * rewritten when the expected state really moved (both the probe and the rule rewrite are blocking
     * subprocesses and must not hang on every plan).
     * @param forward - the edge this plan produced.
     * @param wsPort - the webServer's port (the forwarder listens on it, the firewall lets it through).
     * @param upstreamPort - the gate port (the forwarder's upstream).
     */
    const applyForward = (forward: ForwardPlan, wsPort: number, upstreamPort: number): void => {
      if (forward.host === undefined) {
        void forwarder.stop()
      } else {
        void forwarder.start(forward.host, wsPort, upstreamPort).then((state) => {
          log(state.listening
            ? 'LAN edge listening on ' + String(state.address) + ':' + String(state.port)
              + ' -> gate ' + String(state.upstreamPort)
            : 'LAN edge could not listen on ' + forward.host + ' (' + (state.error ?? 'unknown error')
              + '); loopback access is unaffected')
        })
      }
      if (settings.lanBind === undefined) return
      const next: AppliedFirewallState = { enabled: settings.lanBind === true, port: wsPort }
      if (!firewallActionNeeded(lastFirewall, next)) return
      const ok = next.enabled ? ensureFirewallRule(next.port) : removeFirewallRule(next.port)
      if (ok) {
        lastFirewall = next
      } else {
        log('the host firewall rule could not be updated (admin rights required on managed platforms)')
      }
    }

    /**
     * One application after the port has settled.
     * @param wsPort - the webServer's port.
     */
    const applyPlan = (wsPort: number): void => {
      const port = gatePort
      if (port === undefined || disposed) return
      const startup = hostService<StartupFacts>(ctx, 'webStartup')
      const next = bridgeWiringPlanOf({
        config: settings,
        gatePort: port,
        ...(startup?.host === undefined ? {} : { startupHost: startup.host }),
        candidates: lanIPv4Addresses(),
        wildcardSupported: wildcardBindSupported(),
        remoteArmed: isRemoteArmed(),
      })
      plan = next.tunnel
      if (next.tunnel === undefined) {
        log('autoTunnel is on but the web server port is not bound yet — the quick tunnel starts once it settles')
      } else if (next.tunnel.mode === 'quick') {
        // The target URL is the gate port: cloudflared dials the gate, not the webServer.
        tunnel.start(next.tunnel.targetUrl)
        for (const ignored of next.tunnel.ignored) log('autoTunnel is on — ignoring the configured ' + ignored)
      } else if (next.tunnel.mode === 'named') {
        tunnel.start({ kind: 'named', token: next.tunnel.token, publicUrl: next.tunnel.publicUrl })
      } else {
        tunnel.stop()
        if (settings.tunnelToken !== undefined) {
          log('tunnelToken is set but publicBaseUrl is missing or not a valid URL — the named tunnel stays off')
        }
      }
      if (settings.relay) {
        // When the plan is a quick tunnel and the tunnel is already running, one registration is added here (the path where
        // the tunnel itself reports its URL is in onPhase); the announcer deduplicates the same target.
        announcer.sync({ relay: true, mode: next.tunnel?.mode, url: tunnel.info.url })
        if (next.claim) {
          // A lease is claimed only when there is already a paired device, the user asked for a pairing code, or a tunnel is
          // on, so nothing spins in the background while unconnected; the other way round, the lease follows the
          // transport and not the tunnel: without a tunnel but with a paired device it must still be claimed, otherwise in
          // bridge mode the edge always answers no-connector.
          ensureRelay()
          claimer?.claim(port, tunnel.info.url)
          // The second meeting point's first claim has to carry the roster's authorization, and the roster is read
          // asynchronously in another effect, so the claim waits until it has been read. Otherwise a host that
          // plainly has an authorization on disk would eat a tier-required at startup, and that backoff is
          // six hours. load() is memoized, and repeated calls no longer read the disk.
          void roster.load().then(() => secondary?.claim()).catch(() => undefined)
        }
      } else {
        // The relay is off: withdraw the registration row and release the lease (once only); the LAN edge and ingress-sync stay as they are.
        relayHalf.off()
      }
      applyForward(next.forward, wsPort, port)
      // ingress-sync converges to the gate port, not the webServer port.
      ingress.schedule(next.ingress)
      liveIngress.pair = relayPair
      liveIngress.tunnel = tunnel
    }

    /** Start the gate and hand the port to the three steps below; queue one retry while the port is unsettled. */
    const start = async (): Promise<void> => {
      const facts = webServerFacts(ctx.webServer)
      if (facts.port === undefined) {
        retry.request()
        return
      }
      retry.reset()
      if (gate === undefined) {
        const created = createIngressGate({ upstreamHost: facts.host, upstreamPort: facts.port })
        try {
          gatePort = (await created.start()).port
          gate = created
          log('ingress gate listening on 127.0.0.1:' + String(gatePort) + ' -> '
            + facts.host + ':' + String(facts.port) + ' (only ' + WS_PATH + ')')
        } catch (error) {
          log('the ingress gate could not start: ' + String(error))
          return
        }
      }
      if (disposed) return
      applyPlan(facts.port)
    }

    /**
     * Mounting with the relay off: the registration row and the lease left over from the previous
     * mount are closed out here. Only an identity that already exists is read - when there is
     * none on disk nothing happens, and mounting never mints a new identity.
     */
    const retireStaleRelayHalf = (): void => {
      if (settings.relay) return
      const identity = existingRelayIdentityOf(settings.profile, log)
      if (identity === undefined) return
      log('relay is off at mount — withdrawing the registration the previous mount left and releasing its lease')
      void retireStaleRelayHalfOf({ identity, controlUrl: settings.relayControlUrl, log })
    }

    const retry = createPortSettleRetry({ onRetry: () => { void start() }, warn: log })
    // The old managed block: one process deletes it once, and it never touches the file in the caller's frame.
    cleaner.run()
    // The release and the unregister on the real path happen on this line (once at mount, independent of the port settling).
    retireStaleRelayHalf()
    void start()

    return () => {
      disposed = true
      retry.dispose()
      liveIngress.pair = undefined
      liveIngress.tunnel = undefined
      liveIngress.registered = undefined
      liveIngress.forward = undefined
      liveIngress.armRelay = undefined
      // Teardown only stops the retries: it neither withdraws the row on the Worker nor releases the lease - that is the
      // phone's bookmarked address, and stale rows are reclaimed by the server-side GC (the old semantics).
      relayHalf.dispose()
      // The connectors of both meeting points stop in the same step: the gate must be closed last, and they all send
      // the socket back to the gate. Each half absorbs its own exception, so one half that does not clean up
      // properly does not affect the other.
      const connectors = [relayPair, secondary].filter((half): half is RelayConnectorPair | RelaySecondaryHalf => half !== undefined)
      disposeBridgeStack({
        ingress,
        forwarder,
        ...(connectors.length === 0 ? {} : {
          connectors: {
            dispose: () => {
              for (const half of connectors) {
                try {
                  half.dispose()
                } catch (error) {
                  log('a relay half did not release cleanly: '
                    + (error instanceof Error ? error.message : String(error)))
                }
              }
            },
          },
        }),
        tunnel,
        ...(gate === undefined ? {} : { gate }),
      }, log)
    }
  }, 'remote-bridge: ingress stack')

  // Session events are the only source of `usage.session`: the bridge reads no session log and
  // backfills no history, so the events broadcast before this listener was mounted have no reading, and a
  // window the host never broadcast is not made up either.
  ctx.on('session/event', (session, event) => { usage.record(session.id, event) })
  ctx.on('approval/request', (request, next) => hub.approve(request, next))
  // Prepended: the host's waterfall is first-come, and the desktop client's own
  // answerer would otherwise claim every question before this listener is
  // consulted. The claim starts the rest of the chain itself, so prepending does
  // not take the desktop panel away — both surfaces show the question and the
  // first answer settles it.
  ctx.on('user-questions/request', (request, next) => hub.question(request, next), { prepend: true })
}

/**
 * The plugin's mount point: {@link applyImpl} behind the family's
 * single-instance guard. The name is the npm package identity, which every
 * install source of this plugin shares — the aggregate's `web-ui-remote-bridge`
 * row and the standalone `remote-bridge` row alike.
 */
export const apply = mountOnce('@linxin666/dsh-remote-bridge', applyImpl)
