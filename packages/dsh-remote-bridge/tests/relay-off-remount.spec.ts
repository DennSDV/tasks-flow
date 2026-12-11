/**
 * The real path of the relay going from on to off: the plugin row is mounted again, so "turning it off" is not a runtime switch,
 * it is two steps: "the old unload + the new mount".
 *
 * The unload of the old effect does not release by design (that row is the favorite address of the phone), and the new effect builds
 * no lease half under relay=false, so the release can only happen on the mount path. The cases below walk the real mount
 * path: really mounting the plugin, really starting the gate, really letting the lease half claim one lease (the control plane is stood in for
 * by a fake fetch, no network ever). Every wait waits for a certain signal — the fake control plane exposes "a request on some path has arrived n
 * times" as a promise, and not one case sleeps for a span of time.
 */
import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64UrlEncode } from '../src/core/crypto.ts'
import { DeviceRoster } from '../src/core/devices.ts'
import { PAIR_TOKEN_PATH } from '../src/core/protocol.ts'
import { apply, ROSTER_PATH } from '../src/index.ts'
import { loadRelayIdentity, relayIdentityFile } from '../src/host/relay-registry.ts'
import { settle } from './support/harness.ts'

/** One control plane request the plugin really sent. */
interface ControlCall {
  readonly url: string
  readonly method: string
}

/** Everything one mount left on the fake host. */
interface MountedHost {
  readonly disposers: (() => void)[]
  readonly routes: WebRoute[]
}

/** The webServer port every mount of this file reports. */
const WEB_PORT = 41000

/** A JSON answer. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/**
 * The fake control plane: it records the requests one by one and exposes "a request ending on this path has arrived n times" as a certain signal,
 * so what a case waits for is that the code under test really sent that request, not a span of time.
 */
class FakeControlPlane {
  /** The requests received, the older ones first. */
  readonly calls: ControlCall[] = []
  /** The waiters to settle when a request arrives. */
  private readonly listeners = new Set<() => void>()
  /** The answer of one request; a successful answer by default. */
  private answer: (call: ControlCall) => Promise<Response> | Response = () => jsonResponse({ ok: true })

  /** Swap the answer: both a non-2xx and a transport failure are expressed here. */
  respondWith(answer: (call: ControlCall) => Promise<Response> | Response): void {
    this.answer = answer
  }

  /** Replace the global fetch with this fake control plane. */
  stub(): void {
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string'
        ? input
        : input instanceof URL ? input.toString() : String((input as { url?: unknown }).url)
      const call: ControlCall = { url, method: init?.method ?? 'GET' }
      this.calls.push(call)
      for (const listener of [...this.listeners]) {
        this.listeners.delete(listener)
        listener()
      }
      return await this.answer(call)
    })
  }

  /** How many requests end on this path. */
  countOf(path: string): number {
    return this.calls.filter(call => call.url.endsWith(path)).length
  }

  /**
    * Wait until a request ending on this path has arrived count times.
    * @param path - the suffix of the control plane path.
    * @param count - how many times are needed (from 1 on).
   */
  async until(path: string, count = 1): Promise<void> {
    while (this.countOf(path) < count) {
      await new Promise<void>((resolve) => { this.listeners.add(resolve) })
    }
  }
}

/**
 * Mount the plugin the way the loader does: the same apply, the same row configuration, and the fake host carries only the few services
 * the host really injects.
 * @param config - the row configuration of this mount.
 * @returns the host; its disposers are the teardown functions of the effects.
 */
function mountPlugin(config: Record<string, unknown>): MountedHost {
  const disposers: (() => void)[] = []
  const routes: WebRoute[] = []
  const ctx = {
    typertGateway: {
      invoke: async () => ({}),
      stream: async () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
    },
    webServer: {
      port: WEB_PORT,
      getOrigin: () => 'http://127.0.0.1:' + String(WEB_PORT),
      register: (route: WebRoute) => {
        routes.push(route)
        return () => undefined
      },
      registerUpgrade: () => () => undefined,
    },
    tools: { register: () => () => undefined },
    effect: (callback: () => () => void) => { disposers.push(callback()); return () => undefined },
    on: () => () => undefined,
  } as unknown as Context
  apply(ctx, config)
  return { disposers, routes }
}

/** Write one paired device under the given DSH_HOME. */
async function seedPairedDevice(home: string): Promise<void> {
  const roster = new DeviceRoster({ file: join(home, ROSTER_PATH) })
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const spki = base64UrlEncode(pair.publicKey.export({ format: 'der', type: 'spki' }))
  await roster.enroll(spki)
}

/** Simulate this machine opening the pairing panel and asking once for /remote-bridge/pair/token. */
function requestLocalPairToken(host: MountedHost): void {
  const route = host.routes.find(candidate => candidate.path === PAIR_TOKEN_PATH)
  if (route === undefined) throw new Error('pair token route not registered')
  const req = {
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:' + String(WEB_PORT) },
  } as unknown as IncomingMessage
  const res = {
    writeHead: () => res,
    end: () => undefined,
  } as unknown as ServerResponse
  route.handler(req, res)
}

/** Tear one mount down the way a profile reload does: the newest effect first. */
function unmount(host: MountedHost): void {
  for (const dispose of host.disposers.splice(0).reverse()) dispose()
}

/** The log lines that mention the relay half left over from the previous mount. */
function previousRelayLines(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls
    .map(args => String(args[0]))
    .filter(line => line.includes('previous relay'))
}

describe('the real path of the relay being turned off', () => {
  let home: string
  let plane: FakeControlPlane

  beforeEach(async () => {
    // The relay identity file lives under DSH_HOME; point it at a temp directory so
    // the suite never reads or writes the identity of this machine's installation.
    home = await mkdtemp(join(tmpdir(), 'dsh-remote-bridge-relay-off-'))
    process.env.DSH_HOME = home
    plane = new FakeControlPlane()
    plane.stub()
    // A bridged lease carries no tunnel and no bridge grant, so nothing spawns a
    // connector for it: the claim stays a pure control-plane exchange.
    plane.respondWith(call => (call.url.endsWith('/api/relay/claim')
      ? jsonResponse({ mode: 'bridge', hostname: 'abcdefghijklmnop.dsh-market.com' })
      : jsonResponse({ ok: true })))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  })

  it('operator: with the relay on but no paired device and no tunnel the startup stays quiet and claims nothing, and opening the pairing panel for the code claims once on demand', async () => {
    // Given a host with no paired devices on disk, mounted with relay on and no tunnel
    const host = mountPlugin({ relay: true, autoTunnel: false, profile: 'web' })
    await settle()
    // Then no relay claim is sent while no device is paired and no pairing was requested
    expect(plane.countOf('/api/relay/claim')).toBe(0)
    expect(existsSync(relayIdentityFile('web', home))).toBe(false)
    // When the operator opens the pairing panel on this machine (requests a bootstrap token)
    requestLocalPairToken(host)
    await plane.until('/api/relay/claim')
    // Then the lease is claimed on demand and the identity file is minted
    expect(plane.countOf('/api/relay/claim')).toBe(1)
    expect(existsSync(relayIdentityFile('web', home))).toBe(true)
    unmount(host)
  })

  it('operator: the lease mounted while the relay was on is released exactly once and its registration row revoked once in the mount that turns the relay off', async () => {
    // Given a host with a paired device, mounted with the relay on, which claims its lease and mints its identity
    await seedPairedDevice(home)
    const withRelay = mountPlugin({ relay: true, autoTunnel: false, profile: 'web' })
    await plane.until('/api/relay/claim')
    expect(plane.countOf('/api/relay/claim')).toBe(1)
    expect(existsSync(relayIdentityFile('web', home))).toBe(true)
    // When that row is unmounted (the relay toggle write that precedes the remount)
    unmount(withRelay)
    await settle()
    // Then the unmount itself releases nothing: that row is the phone's bookmark
    expect(plane.countOf('/api/relay/release')).toBe(0)
    expect(plane.countOf('/api/relay/unregister')).toBe(0)
    // When the row is mounted again with the relay off
    const withoutRelay = mountPlugin({ relay: false, autoTunnel: false, profile: 'web' })
    // Then the release goes out on this mount, right after the registration is withdrawn
    await plane.until('/api/relay/release')
    await settle()
    expect(plane.countOf('/api/relay/release')).toBe(1)
    expect(plane.countOf('/api/relay/unregister')).toBe(1)
    // In that order: withdraw the row first, then free the lease
    expect(plane.calls.map(call => call.url.split('/').pop())).toEqual(['claim', 'unregister', 'release'])
    expect(plane.calls[1]?.method).toBe('POST')
    expect(plane.calls[2]?.method).toBe('POST')
    // And that mount built no relay half of its own: it claimed nothing
    expect(plane.countOf('/api/relay/claim')).toBe(1)
    unmount(withoutRelay)
  })

  it('operator: with the relay off and no identity file there is zero release, zero register, and the mount mints no identity', async () => {
    // Given a DSH home with no relay identity on disk
    const identityFile = relayIdentityFile('web', home)
    expect(existsSync(identityFile)).toBe(false)
    // When the plugin mounts with the relay off
    const host = mountPlugin({ relay: false, autoTunnel: false, profile: 'web' })
    await settle()
    // Then no control-plane call was made at all: nothing to release, nothing to register
    expect(plane.calls).toHaveLength(0)
    expect(plane.countOf('/api/relay/release')).toBe(0)
    expect(plane.countOf('/api/relay/register')).toBe(0)
    expect(plane.countOf('/api/relay/claim')).toBe(0)
    // And the identity path is still absent: a mount never mints an identity to release
    expect(existsSync(identityFile)).toBe(false)
    expect(existsSync(join(home, 'remote-web-ui-registry'))).toBe(false)
    unmount(host)
  })

  it('operator: when the control plane answers 500 the mount goes on as usual and neither the revocation nor the release writes a line (the implementation only looks at whether the fetch succeeded)', async () => {
    // Given an identity on disk and a control plane that answers 500 to everything
    loadRelayIdentity('web', home)
    plane.respondWith(() => jsonResponse({ error: 'relay control plane unavailable' }, 500))
    const logged = vi.spyOn(console, 'log').mockImplementation(() => undefined) // test-standards-allow: the log of applyImpl goes straight to console.log and has no injection seam; only the output is taken over here to count the log lines, no module graph is patched, mockRestore in the finally
    try {
      // When the plugin mounts with the relay off
      const host = mountPlugin({ relay: false, autoTunnel: false, profile: 'web' })
      // Then both best-effort calls still leave the process and the caller sees no exception
      await plane.until('/api/relay/release')
      await settle()
      expect(plane.countOf('/api/relay/unregister')).toBe(1)
      expect(plane.countOf('/api/relay/release')).toBe(1)
      // And a non-2xx reply is not a transport failure: the status code is never read, so
      // this path records no line at all (the one-line log belongs to a rejected fetch)
      expect(previousRelayLines(logged)).toEqual([])
      unmount(host)
    } finally {
      logged.mockRestore()
    }
  })

  it('operator: when the control plane fails at the transport level the mount goes on as usual, and the revocation and the release each write one line', async () => {
    // Given an identity on disk and a control plane the process cannot reach at all
    loadRelayIdentity('web', home)
    plane.respondWith(() => Promise.reject(new Error('connect ECONNREFUSED 104.21.0.1:443')))
    const logged = vi.spyOn(console, 'log').mockImplementation(() => undefined) // test-standards-allow: the log of applyImpl goes straight to console.log and has no injection seam; only the output is taken over here to count the log lines, no module graph is patched, mockRestore in the finally
    try {
      // When the plugin mounts with the relay off
      const host = mountPlugin({ relay: false, autoTunnel: false, profile: 'web' })
      // Then both attempts were made and the mount itself did not throw
      await plane.until('/api/relay/release')
      await settle()
      expect(plane.countOf('/api/relay/unregister')).toBe(1)
      expect(plane.countOf('/api/relay/release')).toBe(1)
      // And each failure is stated exactly once, carrying its own reason
      const lines = previousRelayLines(logged)
      expect(lines).toHaveLength(2)
      expect(lines[0]).toContain('could not be withdrawn')
      expect(lines[0]).toContain('ECONNREFUSED')
      expect(lines[1]).toContain('could not be released')
      expect(lines[1]).toContain('ECONNREFUSED')
      unmount(host)
    } finally {
      logged.mockRestore()
    }
  })
})
