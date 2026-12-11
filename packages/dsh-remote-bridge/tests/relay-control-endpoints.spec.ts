/**
 * The configurability of the relay control plane endpoints and of the stable subdomain: relayControlUrl and relayPublicSuffix.
 *
 * Two properties are fixed here. With nothing configured, the four endpoint URLs, the stable hostname and today are word for word
 * the same; the defaults come only from the constants in relay-control.ts / relay-registry.ts; configured with a self-hosted meeting point,
 * claim / release / register / unregister move along with the hostname by the derivation rules.
 *
 * All of it is asserted by behavior: real RelayConnectorPair / RelayRegistrar / announcer with a counting
 * fake control plane (the global fetch is stubbed, no network ever), and what is waited for is the certain signal "that request really arrived".
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, createRelayAnnouncer, resolveBridgeConfig, ROSTER_PATH } from '../src/index.ts'
import { RELAY_CLAIM_URL, RELAY_CONTROL_URL, RELAY_RELEASE_URL, relayControlEndpointOf } from '../src/host/relay-control.ts'
import { RelayConnectorPair } from '../src/host/relay-connector.ts'
import {
  loadRelayIdentity,
  RELAY_BASE_SUFFIX,
  RELAY_REGISTER_URL,
  RELAY_UNREGISTER_URL,
  RelayRegistrar,
  relayBaseOf,
  type RelayIdentity,
} from '../src/host/relay-registry.ts'

/** An empty process environment. */
const NO_ENV: NodeJS.ProcessEnv = {}

/** The relay identity of this profile (every path only reads it). */
const IDENTITY: RelayIdentity = { id: 'abcd1234abcd1234', secret: 'A'.repeat(43) }

/** The control plane base address of the self-hosted meeting point, different from the default one. */
const SELF_HOSTED_BASE = 'https://relay.chatwithai.icu/v1/relay'

/** The stable subdomain suffix of the self-hosted meeting point. */
const SELF_HOSTED_SUFFIX = '.relay.chatwithai.icu'

/** The URL this run of the quick tunnel reported. */
const TUNNEL = 'https://warm-river-42.trycloudflare.com'

/** The webServer port one mount reported (the fake host only reports a number, it does not listen). */
const WEB_PORT = 41000

/** The points of one control plane request. */
interface ControlCall {
  readonly url: string
  readonly method: string
}

/** A counting fake control plane. */
interface FakeControlPlane {
  /** The requests received, the older ones first. */
  readonly calls: ControlCall[]
  /** Wait until a request to this URL arrived count times. */
  until(url: string, count?: number): Promise<void>
}

/** A JSON answer. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/**
 * Replace the global fetch with a counting fake control plane that never touches the network.
 *
 * Every claim is answered with one bridge lease: it has neither a tunnel nor a bridge grant, so no connector really
 * comes up on that path and only the control plane request itself is left. The waiters are settled as the request arrives, so what the
 * case waits for is "that request really went out", not a span of time.
 * @returns the fake control plane itself, with the requests it received and the waiters.
 */
function stubControlPlane(): FakeControlPlane {
  const calls: ControlCall[] = []
  const listeners = new Set<() => void>()
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string'
      ? input
      : input instanceof URL ? input.toString() : String((input as { url?: unknown }).url)
    calls.push({ url, method: init?.method ?? 'GET' })
    for (const listener of [...listeners]) {
      listeners.delete(listener)
      listener()
    }
    return url.endsWith('/claim')
      ? jsonResponse({ mode: 'bridge', hostname: IDENTITY.id + '.dsh-market.com' })
      : jsonResponse({ ok: true })
  })
  return {
    calls,
    async until(url: string, count = 1): Promise<void> {
      while (calls.filter(call => call.url === url).length < count) {
        await new Promise<void>((resolve) => { listeners.add(resolve) })
      }
    },
  }
}

/** Let the queued microtasks and the immediate tasks run to completion first. */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

/** Everything one mount left on the fake host. */
interface MountedHost {
  readonly disposers: (() => void)[]
}

/**
 * Mount the plugin the way the loader does: the same apply, the same row configuration, and the fake host carries only
 * the few services the host really injects.
 * @param config - the row configuration of this mount.
 * @returns the host; its disposers are the teardown functions of the effects.
 */
function mountPlugin(config: Record<string, unknown>): MountedHost {
  const disposers: (() => void)[] = []
  const ctx = {
    typertGateway: {
      invoke: async () => ({}),
      stream: async () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
    },
    webServer: {
      port: WEB_PORT,
      getOrigin: () => 'http://127.0.0.1:' + String(WEB_PORT),
      register: () => () => undefined,
      registerUpgrade: () => () => undefined,
    },
    tools: { register: () => () => undefined },
    effect: (callback: () => () => void) => { disposers.push(callback()); return () => undefined },
    on: () => () => undefined,
  } as unknown as Context
  apply(ctx, config)
  return { disposers }
}

/** Tear one mount down the way a profile reload does: the newest effect first. */
function unmount(host: MountedHost): void {
  for (const dispose of host.disposers.splice(0).reverse()) dispose()
}

/**
 * Write one paired device. The lease is claimed on demand: only a host whose roster already holds a device claims it at mount time.
 * @param home - the DSH_HOME of this round.
 */
async function writePairedDevice(home: string): Promise<void> {
  const file = join(home, ROSTER_PATH)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({
    version: 3,
    devices: [{
      deviceId: 'dev_probe',
      pubKey: 'spki-probe',
      fingerprint: 'fingerprint-probe',
      createdAt: 1_700_000_000_000,
      lastSeenAt: 1_700_000_000_000,
      tokenHash: 'hash-probe',
    }],
  }, null, 2) + '\n', 'utf8')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('with nothing configured the control plane address is word for word today', () => {
  it('operator: the defaults of the two new fields are exactly the constants those two host modules export', () => {
    // Given a row with no relay configuration at all
    const config = resolveBridgeConfig(undefined, NO_ENV)
    // When the bridge resolves it into a complete config face
    // Then the two new fields are the constants themselves, not a second copy in index.ts
    expect(config.relayControlUrl).toBe(RELAY_CONTROL_URL)
    expect(config.relayPublicSuffix).toBe(RELAY_BASE_SUFFIX)
    // And they are byte for byte the values this package has always dialled
    expect(config.relayControlUrl).toBe('https://dsh-market.com/api/relay')
    expect(config.relayPublicSuffix).toBe('.dsh-market.com')
  })

  it('operator: with the defaults the four endpoint URLs are word for word the same as today literals', () => {
    // Given the shipped control-plane base
    // When its four endpoints are derived
    // Then each one is exactly the URL this package has always called
    expect(relayControlEndpointOf('claim')).toBe('https://dsh-market.com/api/relay/claim')
    expect(relayControlEndpointOf('release')).toBe('https://dsh-market.com/api/relay/release')
    expect(relayControlEndpointOf('register')).toBe('https://dsh-market.com/api/relay/register')
    expect(relayControlEndpointOf('unregister')).toBe('https://dsh-market.com/api/relay/unregister')
    // And the four exported constants are those four URLs, so the base is their one home
    expect([RELAY_CLAIM_URL, RELAY_RELEASE_URL, RELAY_REGISTER_URL, RELAY_UNREGISTER_URL]).toEqual([
      'https://dsh-market.com/api/relay/claim',
      'https://dsh-market.com/api/relay/release',
      'https://dsh-market.com/api/relay/register',
      'https://dsh-market.com/api/relay/unregister',
    ])
  })

  it('operator: when the two fields are written blank it falls back to the defaults and does not spell half an address', () => {
    // Given a hand-written row whose two relay address fields are blank
    const config = resolveBridgeConfig({ relayControlUrl: '   ', relayPublicSuffix: '' }, NO_ENV)
    // When the bridge resolves it
    // Then both fall back to the shipped constants instead of an empty base
    expect(config.relayControlUrl).toBe(RELAY_CONTROL_URL)
    expect(config.relayPublicSuffix).toBe(RELAY_BASE_SUFFIX)
    // And the claim URL is still a whole URL, not a bare path
    expect(relayControlEndpointOf('claim', config.relayControlUrl)).toBe('https://dsh-market.com/api/relay/claim')
  })

  it('operator: with the defaults the stable hostname is still the first-level subdomain template', () => {
    // Given one relay identity
    // When its stable base is built with no suffix configured
    // Then the hostname is the one this package has always handed out
    expect(relayBaseOf(IDENTITY)).toBe('https://abcd1234abcd1234.dsh-market.com')
    expect(relayBaseOf(IDENTITY)).toBe('https://' + IDENTITY.id + RELAY_BASE_SUFFIX)
  })

  it('operator: with the defaults the lease claim and the release still go to the two addresses of the market control plane', async () => {
    // Given a recording control plane and a lease half that configures nothing
    const plane = stubControlPlane()
    const pair = new RelayConnectorPair({ ...IDENTITY })
    // When it claims one lease and then releases it
    const claim = await pair.start({ port: 3080 })
    await pair.release()
    // Then both requests land on today's two URLs, with today's methods
    expect(plane.calls).toEqual([
      { url: 'https://dsh-market.com/api/relay/claim', method: 'PUT' },
      { url: 'https://dsh-market.com/api/relay/release', method: 'POST' },
    ])
    // And the claim really landed as one lease
    expect(claim?.mode).toBe('bridge')
    pair.dispose()
  })

  it('operator: with the defaults the registration and the revocation still go to the two addresses of the market control plane', async () => {
    // Given a recording control plane and an announcer that configures nothing
    const plane = stubControlPlane()
    const announcer = createRelayAnnouncer({ identity: () => ({ ...IDENTITY }) })
    // When a quick tunnel reports its URL and the relay is then turned off
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    announcer.sync({ relay: false, mode: 'quick', url: TUNNEL })
    await flush()
    // Then the registration row is written on today's URL and withdrawn on today's
    expect(plane.calls).toEqual([
      { url: 'https://dsh-market.com/api/relay/register', method: 'PUT' },
      { url: 'https://dsh-market.com/api/relay/unregister', method: 'POST' },
    ])
    expect(announcer.registered).toBeUndefined()
    announcer.dispose()
  })
})

describe('configured with a self-hosted meeting point the addresses move with the configuration', () => {
  /** A row configuration pointing at a self-hosted control plane. */
  const selfHosted = resolveBridgeConfig({
    relayControlUrl: SELF_HOSTED_BASE,
    relayPublicSuffix: SELF_HOSTED_SUFFIX,
  }, NO_ENV)

  it('operator: the configured base address and suffix land on the resolved configuration face as they are', () => {
    // Given a row pointing at a self-hosted meeting point
    // When the bridge resolves it
    // Then the two fields are the values the operator wrote
    expect(selfHosted.relayControlUrl).toBe(SELF_HOSTED_BASE)
    expect(selfHosted.relayPublicSuffix).toBe(SELF_HOSTED_SUFFIX)
  })

  it('operator: the self-hosted base address derives four self-hosted endpoints', () => {
    // Given the resolved self-hosted base
    // When the four endpoints are derived from it
    // Then every one of them hangs off that base
    expect(relayControlEndpointOf('claim', selfHosted.relayControlUrl)).toBe('https://relay.chatwithai.icu/v1/relay/claim')
    expect(relayControlEndpointOf('release', selfHosted.relayControlUrl)).toBe('https://relay.chatwithai.icu/v1/relay/release')
    expect(relayControlEndpointOf('register', selfHosted.relayControlUrl)).toBe('https://relay.chatwithai.icu/v1/relay/register')
    expect(relayControlEndpointOf('unregister', selfHosted.relayControlUrl)).toBe('https://relay.chatwithai.icu/v1/relay/unregister')
    // And a base written with a trailing slash does not double the separator
    expect(relayControlEndpointOf('claim', SELF_HOSTED_BASE + '/')).toBe('https://relay.chatwithai.icu/v1/relay/claim')
  })

  it('operator: with a self-hosted suffix the stable hostname changes along with it', () => {
    // Given the resolved self-hosted suffix
    // When the stable base is built for one identity
    // Then the hostname sits under that suffix instead of the market one
    expect(relayBaseOf(IDENTITY, selfHosted.relayPublicSuffix)).toBe('https://abcd1234abcd1234.relay.chatwithai.icu')
    expect(relayBaseOf(IDENTITY, selfHosted.relayPublicSuffix)).toBe('https://' + IDENTITY.id + SELF_HOSTED_SUFFIX)
  })

  it('operator: under the self-hosted base address the lease claim, the release, the registration and the revocation all go to the self-hosted control plane', async () => {
    // Given a recording control plane
    const plane = stubControlPlane()
    // When the lease half and the announcer both take the configured base and suffix
    const pair = new RelayConnectorPair({ ...IDENTITY }, { controlUrl: selfHosted.relayControlUrl })
    await pair.start({ port: 3080 })
    await pair.release()
    const announcer = createRelayAnnouncer({
      identity: () => ({ ...IDENTITY }),
      controlUrl: selfHosted.relayControlUrl,
      publicSuffix: selfHosted.relayPublicSuffix,
    })
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    announcer.sync({ relay: false, mode: 'quick', url: TUNNEL })
    await flush()
    // Then all four requests land under the self-hosted base and none touches the market
    expect(plane.calls).toEqual([
      { url: 'https://relay.chatwithai.icu/v1/relay/claim', method: 'PUT' },
      { url: 'https://relay.chatwithai.icu/v1/relay/release', method: 'POST' },
      { url: 'https://relay.chatwithai.icu/v1/relay/register', method: 'PUT' },
      { url: 'https://relay.chatwithai.icu/v1/relay/unregister', method: 'POST' },
    ])
    pair.dispose()
    announcer.dispose()
  })

  it('operator: the hostname template of the registration loop follows the configured suffix', () => {
    // Given one registrar built for the self-hosted suffix, and one that configures nothing
    const selfHostedRegistrar = new RelayRegistrar({ ...IDENTITY }, () => undefined, { publicSuffix: selfHosted.relayPublicSuffix })
    const shippedRegistrar = new RelayRegistrar({ ...IDENTITY }, () => undefined)
    // When each reports the stable base the QR would carry
    // Then the configured one moves and the untouched one keeps today's suffix
    expect(selfHostedRegistrar.baseUrl).toBe('https://abcd1234abcd1234.relay.chatwithai.icu')
    expect(shippedRegistrar.baseUrl).toBe('https://abcd1234abcd1234.dsh-market.com')
  })
})

describe('the mount path carries the configuration all the way down', () => {
  let home: string

  beforeEach(async () => {
    // The relay identity file lives under DSH_HOME: point it at a temp directory so the
    // suite never reads or writes this machine's own installation.
    home = await mkdtemp(join(tmpdir(), 'dsh-remote-bridge-control-'))
    process.env.DSH_HOME = home
  })

  afterEach(async () => {
    delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  })

  it('operator: with the relay on the lease claim goes to the configured control plane', async () => {
    // Given a row pointing at a self-hosted control plane, a host already paired with a
    // device (leases are claimed on demand, so an unpaired host claims nothing), and a
    // recording control plane
    await writePairedDevice(home)
    const plane = stubControlPlane()
    // When the plugin mounts with that row
    const host = mountPlugin({
      relay: true,
      autoTunnel: false,
      profile: 'web',
      relayControlUrl: SELF_HOSTED_BASE,
      relayPublicSuffix: SELF_HOSTED_SUFFIX,
    })
    // Then the claim really goes out on the configured base
    await plane.until('https://relay.chatwithai.icu/v1/relay/claim')
    expect(plane.calls).toEqual([{ url: 'https://relay.chatwithai.icu/v1/relay/claim', method: 'PUT' }])
    unmount(host)
  })

  it('operator: with the relay off the revocation and the release also go to the configured control plane', async () => {
    // Given an identity already on disk and a row pointing at a self-hosted control plane
    loadRelayIdentity('web', home)
    const plane = stubControlPlane()
    // When the plugin mounts with the relay off
    const host = mountPlugin({ relay: false, autoTunnel: false, profile: 'web', relayControlUrl: SELF_HOSTED_BASE })
    // Then the previous mount's row is withdrawn and its lease released, both on that base
    await plane.until('https://relay.chatwithai.icu/v1/relay/release')
    expect(plane.calls).toEqual([
      { url: 'https://relay.chatwithai.icu/v1/relay/unregister', method: 'POST' },
      { url: 'https://relay.chatwithai.icu/v1/relay/release', method: 'POST' },
    ])
    unmount(host)
  })
})
