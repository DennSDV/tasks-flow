/**
 * The registration of the "stable subdomain -> local tunnel" row on the Worker (the relay announcer), and the order in which
 * the QR code address is taken.
 *
 * Background of the defect: when the control plane judges a lease to be quick, the fast path of the Worker needs the tunnel URL
 * from that row of the registry to proxy the stable subdomain to this machine; without an announcer that subdomain points at the
 * offline page, and when the QR code takes the lease hostname first, the phone scans an address that cannot be dialled.
 *
 * All of it is asserted by behavior: a real RelayRegistrar with a counting fake fetch (no network), and then this state is
 * fed to livePublicOriginOf / discoverPairOrigin to see which address the QR code would really carry.
 */
import { describe, expect, it } from 'vitest'
import {
  createRelayAnnouncer,
  createRelayHalfSwitch,
  leaseConnectorSeams,
  livePublicOriginOf,
  relayAnnounceTargetOf,
  type RelayAnnouncer,
} from '../src/index.ts'
import type { RelayClaim } from '../src/host/relay-control.ts'
import { RelayConnectorPair } from '../src/host/relay-connector.ts'
import { RELAY_REGISTER_URL, RELAY_UNREGISTER_URL, RelayRegistrar, type RelayIdentity } from '../src/host/relay-registry.ts'
import { discoverPairOrigin } from '../src/host/pair-origin.ts'

/** The relay identity of this profile (the registration and the revocation only read it). */
const IDENTITY: RelayIdentity = { id: 'abc123', secret: 'secret' }

/** The URL this run of the local quick tunnel reported. */
const TUNNEL = 'https://warm-river-42.trycloudflare.com'

/** The hostname of the stable subdomain. */
const HOSTNAME = 'abc123.dsh-market.com'

/** A bridge lease: the control plane hands the transport to the bridge connector, and this machine need not run cloudflared. */
const BRIDGED_CLAIM: RelayClaim = {
  mode: 'bridge',
  hostname: HOSTNAME,
  bridge: { endpoint: 'http://127.0.0.1:1/relay/bridge', instance: 'abc123', credential: 'lease-secret' },
}

/** One call a fake fetch received. */
interface FakeCall {
  url: string
  method: string
  target: string | undefined
}

/** Let the queued microtasks and the immediate tasks run to completion first. */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

/**
 * A counting fake fetch that never touches the network.
 * @param outcome - ok answers 200, fail answers 500.
 * @returns the fetch and the calls it received.
 */
function recordingFetch(outcome: 'ok' | 'fail'): { fetchFn: typeof fetch; calls: FakeCall[] } {
  const calls: FakeCall[] = []
  const fetchFn = async (input: unknown, init?: { method?: string; body?: unknown }): Promise<unknown> => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { target?: string } : {}
    calls.push({ url: String(input), method: init?.method ?? 'GET', target: body.target })
    if (outcome === 'fail') return { ok: false, status: 500, json: async () => ({ error: 'boom' }) }
    return { ok: true, status: 200, json: async () => ({}) }
  }
  return { fetchFn: fetchFn as unknown as typeof fetch, calls }
}

/**
 * Drive a real lease half with the given plan; the backoff retry uses an empty timer, so nothing really retries inside the
 * test window and no pending timer is left behind.
 * @param outcome - how the fake Worker answers.
 * @returns the announcer and the calls it sent.
 */
function announcerOver(outcome: 'ok' | 'fail'): { announcer: RelayAnnouncer; calls: FakeCall[] } {
  const fake = recordingFetch(outcome)
  const announcer = createRelayAnnouncer({
    identity: () => ({ ...IDENTITY }),
    registrar: (identity, onState) => new RelayRegistrar(identity, onState, {
      fetchFn: fake.fetchFn,
      timerFn: () => ({ unref: () => undefined } as unknown as NodeJS.Timeout),
    }),
  })
  return { announcer, calls: fake.calls }
}

describe('the registration row of the quick tunnel', () => {
  it('operator: while the tunnel is running it registers once, and a repeated running event does not register again', async () => {
    // Given a quick plan over a real registrar with a recording Worker
    const { announcer, calls } = announcerOver('ok')
    // When the tunnel reports its URL twice
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    // Then the Worker saw exactly one registration, naming that URL
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(RELAY_REGISTER_URL)
    expect(calls[0]?.target).toBe(TUNNEL)
    // And the announcer now knows the stable subdomain is served
    expect(announcer.registered).toBe(TUNNEL)
    announcer.dispose()
  })

  it('operator: with the relay turned off it does not register, and turning it off revokes that row', async () => {
    // Given a row whose relay toggle is off
    const { announcer, calls } = announcerOver('ok')
    // When a running quick tunnel is reported
    announcer.sync({ relay: false, mode: 'quick', url: TUNNEL })
    await flush()
    // Then nothing is registered at all
    expect(calls).toEqual([])
    // When the toggle is on and the tunnel runs, then turned off again
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    expect(calls.map(call => call.url)).toEqual([RELAY_REGISTER_URL])
    announcer.sync({ relay: false, mode: 'quick', url: TUNNEL })
    await flush()
    // Then the registry row is withdrawn and the stable origin is not claimed
    expect(calls.map(call => call.url)).toEqual([RELAY_REGISTER_URL, RELAY_UNREGISTER_URL])
    expect(announcer.registered).toBeUndefined()
    announcer.dispose()
  })

  it('operator: only a quick tunnel plan writes this row, and neither a named tunnel nor a turned-off tunnel writes it', () => {
    // Given four tunnel states
    // When each is asked what it should register
    const decisions = [
      relayAnnounceTargetOf({ relay: true, mode: 'quick', url: TUNNEL }),
      relayAnnounceTargetOf({ relay: true, mode: 'named', url: TUNNEL }),
      relayAnnounceTargetOf({ relay: true, mode: 'off', url: undefined }),
      relayAnnounceTargetOf({ relay: false, mode: 'quick', url: TUNNEL }),
    ]
    // Then only the running quick tunnel has a target
    expect(decisions).toEqual([TUNNEL, undefined, undefined, undefined])
  })
})

describe('the order in which the QR code takes its address', () => {
  it('operator: while the lease is quick and the registration has not succeeded yet, the QR code falls back to the tunnel URL instead of an empty subdomain', async () => {
    // Given a quick lease and a Worker that refuses the registration
    const { announcer } = announcerOver('fail')
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    // Then nothing landed in the registry
    expect(announcer.registered).toBeUndefined()
    // When the pairing origin is computed from that state
    const facts = discoverPairOrigin({
      realtime: () => livePublicOriginOf({
        lease: { mode: 'quick', hostname: HOSTNAME },
        registered: announcer.registered,
        tunnel: { phase: 'running', url: TUNNEL },
      }),
    })
    // Then the QR names the tunnel the phone can actually reach
    expect(facts).toEqual({ origin: TUNNEL, source: 'realtime' })
    announcer.dispose()
  })

  it('operator: the stable subdomain still comes first when the lease is bridge or named', () => {
    // Given leases whose own transport serves the hostname
    // When the origin is computed with a running tunnel behind them
    // Then the stable subdomain is what the QR carries
    expect(livePublicOriginOf({
      lease: { mode: 'bridge', hostname: HOSTNAME },
      registered: undefined,
      tunnel: { phase: 'running', url: TUNNEL },
    })).toBe('https://' + HOSTNAME)
    expect(livePublicOriginOf({
      lease: { mode: 'named', hostname: HOSTNAME },
      registered: undefined,
      tunnel: { phase: 'running', url: TUNNEL },
    })).toBe('https://' + HOSTNAME)
    // And a quick lease whose registration landed prefers it too
    expect(livePublicOriginOf({
      lease: { mode: 'quick', hostname: HOSTNAME },
      registered: TUNNEL,
      tunnel: { phase: 'running', url: TUNNEL },
    })).toBe('https://' + HOSTNAME)
  })

  it('operator: without a lease it uses the tunnel URL, and with nothing started it gives nothing', () => {
    // Given no accepted lease
    // When the tunnel is running, and then not running
    // Then the tunnel URL answers first, and a stopped tunnel names nothing
    expect(livePublicOriginOf({ lease: undefined, registered: undefined, tunnel: { phase: 'running', url: TUNNEL } }))
      .toBe(TUNNEL)
    expect(livePublicOriginOf({ lease: undefined, registered: undefined, tunnel: { phase: 'stopped' } }))
      .toBeUndefined()
    expect(livePublicOriginOf({ lease: undefined, registered: undefined, tunnel: undefined })).toBeUndefined()
  })
})
describe('turning the relay off and unloading are two things', () => {
  it('operator: turning the relay off releases the lease exactly once and turns the connector off after the release', async () => {
    // Given a running relay half: one accepted bridged lease beside its registry row
    const events: string[] = []
    const { announcer, calls } = announcerOver('ok')
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    const pair = new RelayConnectorPair(IDENTITY, {
      claim: async () => ({ ok: true, claim: BRIDGED_CLAIM }),
      release: async () => { events.push('release') },
      ...leaseConnectorSeams({
        plan: () => ({ mode: 'off' }),
        startNamed: () => { events.push('named') },
        startBridge: () => { events.push('start') },
        stopBridge: () => { events.push('dispose') },
      }),
    })
    await pair.start({ port: 41000 })
    expect(events).toEqual(['start'])
    const half = createRelayHalfSwitch({ announcer, pair: () => pair })
    // When the relay is switched off twice
    half.off()
    await flush()
    half.off()
    await flush()
    // Then the lease was released exactly once, after the connector came up and
    // before it was closed (the pair stops its own connectors on release, and the
    // switch's dispose is what stops the retry timer behind them)
    expect(events.filter(name => name === 'release')).toHaveLength(1)
    expect(events.indexOf('release')).toBeGreaterThan(events.indexOf('start'))
    expect(events.indexOf('dispose')).toBeGreaterThan(events.indexOf('release'))
    // And the Worker row went with it
    expect(calls.map(call => call.url)).toEqual([RELAY_REGISTER_URL, RELAY_UNREGISTER_URL])
    expect(announcer.registered).toBeUndefined()
  })

  it('operator: the unload releases no lease and revokes no registration row', async () => {
    // Given the same running half
    const events: string[] = []
    const { announcer, calls } = announcerOver('ok')
    announcer.sync({ relay: true, mode: 'quick', url: TUNNEL })
    await flush()
    const pair = new RelayConnectorPair(IDENTITY, {
      claim: async () => ({ ok: true, claim: BRIDGED_CLAIM }),
      release: async () => { events.push('release') },
      ...leaseConnectorSeams({
        plan: () => ({ mode: 'off' }),
        startNamed: () => undefined,
        startBridge: () => undefined,
      }),
    })
    await pair.start({ port: 41000 })
    const half = createRelayHalfSwitch({ announcer, pair: () => pair })
    // When the plugin unmounts
    half.dispose()
    await flush()
    // Then neither the lease nor the registry row is touched: both are the phone's
    // bookmark, and a Host restart must not erase it
    expect(events).toEqual([])
    expect(calls.map(call => call.url)).toEqual([RELAY_REGISTER_URL])
  })
})
