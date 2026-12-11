/**
 * The nature of the wiring itself: the configuration face keeps the field names and the defaults of the old plugin, all three public-side ports are gate ports, and
 * the unload order of the inbound stack.
 *
 * All of it is asserted by behavior: call the exported wiring functions and see what they compute and what calls they drive.
 */
import { describe, expect, it } from 'vitest'
import {
  bridgeWiringPlanOf,
  createDedupedStateLogger,
  disposeBridgeStack,
  relayBridgeStateLine,
  relayStateLine,
  resolveBridgeConfig,
} from '../src/index.ts'
import { RELAY_CONTROL_URL } from '../src/host/relay-control.ts'
import { RELAY_BASE_SUFFIX } from '../src/host/relay-registry.ts'

/** An empty process environment. */
const NO_ENV: NodeJS.ProcessEnv = {}

/** Let the queued microtasks and the immediate tasks run to completion first. */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

describe('the configuration face keeps the field names and the defaults of the old plugin', () => {
  it('operator: what is read when nothing is configured is exactly the old set of defaults', () => {
    // Given a row with no config at all
    // When the bridge resolves it
    const config = resolveBridgeConfig(undefined, NO_ENV)
    // Then every field carries the value dsh-remote-web-ui has always used
    expect(config).toEqual({
      relay: true,
      autoTunnel: false,
      tunnelToken: undefined,
      publicBaseUrl: undefined,
      profile: 'desktop',
      lanBind: undefined,
      ingressSync: false,
      cfApiToken: undefined,
      cfAccountId: undefined,
      cfTunnelId: undefined,
      relayControlUrl: RELAY_CONTROL_URL,
      relayPublicSuffix: RELAY_BASE_SUFFIX,
    })
  })

  it('operator: the profile YAML is carried over as is, blanks count as unset, and a wrong boolean falls back to the default', () => {
    // Given a YAML row written for the old plugin, plus a few malformed values
    const config = resolveBridgeConfig({
      relay: 'false',
      autoTunnel: true,
      tunnelToken: '  tok  ',
      publicBaseUrl: '',
      profile: 'web',
      lanBind: 'true',
      ingressSync: 'yes',
      cfApiToken: '   ',
      cfAccountId: 'acct',
      cfTunnelId: 'tunnel',
    }, { DSH_PROFILE: 'rescue' })
    // When the bridge resolves it
    // Then the well-formed fields land, and the rest fall back instead of guessing
    expect(config).toEqual({
      relay: false,
      autoTunnel: true,
      tunnelToken: 'tok',
      publicBaseUrl: undefined,
      profile: 'web',
      lanBind: true,
      ingressSync: false,
      cfApiToken: undefined,
      cfAccountId: 'acct',
      cfTunnelId: 'tunnel',
      relayControlUrl: RELAY_CONTROL_URL,
      relayPublicSuffix: RELAY_BASE_SUFFIX,
    })
  })

  it('operator: without a profile it takes DSH_PROFILE, and desktop is the fallback', () => {
    // Given an environment naming one profile, and then none
    // When each row resolves its profile
    // Then the launched profile wins, and the family default is the last resort
    expect(resolveBridgeConfig({}, { DSH_PROFILE: 'web' }).profile).toBe('web')
    expect(resolveBridgeConfig({}, NO_ENV).profile).toBe('desktop')
  })
})

describe('the public-side ports are gate ports, not webServer ports', () => {
  it('operator: the target URL of the quick tunnel is the gate', () => {
    // Given autoTunnel on and the gate on 41234
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({ autoTunnel: true }, NO_ENV),
      gatePort: 41234,
    })
    // When the plan is made
    // Then cloudflared is pointed at the gate, not at the web server
    expect(plan.tunnel).toEqual({ mode: 'quick', targetUrl: 'http://127.0.0.1:41234', ignored: [] })
  })

  it('operator: the LAN edge picks the address by the criterion of the old plugin', () => {
    // Given two candidate addresses
    const capability = { candidates: ['192.168.1.5', '10.0.0.3'], wildcardSupported: false }
    const lanOn = resolveBridgeConfig({ lanBind: true }, NO_ENV)
    // When the plan is made in four situations
    // Then the first candidate is chosen, never the wildcard
    expect(bridgeWiringPlanOf({ config: lanOn, gatePort: 41234, ...capability }).forward)
      .toEqual({ host: '192.168.1.5', reason: undefined })
    // And an operator who bound the host to the network gets the yield, not a second listener
    expect(bridgeWiringPlanOf({ config: lanOn, gatePort: 41234, startupHost: '192.168.1.5', ...capability }).forward)
      .toEqual({ host: undefined, reason: 'host-bind' })
    // And a machine with no LAN address is told, not silently skipped
    expect(bridgeWiringPlanOf({ config: lanOn, gatePort: 41234, candidates: [] }).forward)
      .toEqual({ host: undefined, reason: 'no-address' })
    // And an untouched toggle keeps the edge off
    expect(bridgeWiringPlanOf({ config: resolveBridgeConfig({}, NO_ENV), gatePort: 41234, ...capability }).forward)
      .toEqual({ host: undefined, reason: 'off' })
  })
})

describe('the unload order of the inbound stack', () => {
  it('operator: the forwarder goes first, then the connector and the tunnel, and the gate is closed last', () => {
    // Given one stack where every member records its own release
    const order: string[] = []
    const released = disposeBridgeStack({
      ingress: { dispose: () => { order.push('ingress') } },
      forwarder: { stop: () => { order.push('forwarder') } },
      connectors: { dispose: () => { order.push('connectors') } },
      tunnel: { dispose: () => { order.push('tunnel') } },
      gate: { stop: () => { order.push('gate') } },
    })
    // When the stack is released
    // Then the four required members go exactly in that order, the gate last of all
    expect(released).toEqual(['ingress', 'forwarder', 'connectors', 'tunnel', 'gate'])
    expect(order.indexOf('forwarder')).toBeLessThan(order.indexOf('connectors'))
    expect(order.indexOf('connectors')).toBeLessThan(order.indexOf('tunnel'))
    expect(order.indexOf('tunnel')).toBeLessThan(order.indexOf('gate'))
  })

  it('operator: a failing release of one member does not affect the members after it', async () => {
    // Given a forwarder whose asynchronous teardown rejects
    const logs: string[] = []
    // When the stack is released
    const released = disposeBridgeStack({
      forwarder: { stop: async () => { throw new Error('EADDRINUSE') } },
      gate: { stop: () => undefined },
    }, message => { logs.push(message) })
    // Then the gate is still closed
    expect(released).toEqual(['forwarder', 'gate'])
    // And the rejected teardown is stated instead of vanishing into a void
    await flush()
    expect(logs.join(' ')).toContain('EADDRINUSE')
  })
})

describe('the on-demand lease claim and the deduplication of the background state logs', () => {
  it('operator: no lease is claimed while the remote is not active and there is no tunnel, and one is claimed when it is active or there is a tunnel', () => {
    // Given default config (relay: true, autoTunnel: false) and a settled gate port
    const defaultConfig = resolveBridgeConfig({}, NO_ENV)
    const quickConfig = resolveBridgeConfig({ autoTunnel: true }, NO_ENV)
    // When the plan is computed across unarmed, armed, and quick-tunnel states
    const unarmed = bridgeWiringPlanOf({ config: defaultConfig, gatePort: 41000, remoteArmed: false })
    const armed = bridgeWiringPlanOf({ config: defaultConfig, gatePort: 41000, remoteArmed: true })
    const quick = bridgeWiringPlanOf({ config: quickConfig, gatePort: 41000, remoteArmed: false })
    // Then claim stays false only when unarmed with no tunnel, and true when armed or tunnel is active
    expect(unarmed.claim).toBe(false)
    expect(armed.claim).toBe(true)
    expect(quick.claim).toBe(true)
  })

  it('operator: the lease and bridge connector state logs filter the transitional states and deduplicate consecutive identical failures', () => {
    // Given a deduplicated state logger for relay lease and relay bridge
    const leaseLogs: string[] = []
    const bridgeLogs: string[] = []
    const onLeaseState = createDedupedStateLogger('relay lease: ', relayStateLine, line => { leaseLogs.push(line) })
    const onBridgeState = createDedupedStateLogger('relay bridge: ', relayBridgeStateLine, line => { bridgeLogs.push(line) })
    // When repeated claiming -> failed cycles and dialing -> failed cycles occur
    onLeaseState({ state: 'idle' })
    onLeaseState({ state: 'claiming' })
    onLeaseState({ state: 'failed', error: 'invalid-params' })
    onLeaseState({ state: 'claiming' })
    onLeaseState({ state: 'failed', error: 'cf-api-unavailable' })
    onLeaseState({ state: 'claiming' })
    onLeaseState({ state: 'failed', error: 'cf-api-unavailable' })
    onLeaseState({ state: 'claiming' })
    onLeaseState({ state: 'claimed', mode: 'bridge', hostname: 'abc.dsh-market.com' })
    onBridgeState({ state: 'idle' })
    onBridgeState({ state: 'dialing' })
    onBridgeState({ state: 'failed', error: 'socket closed' })
    onBridgeState({ state: 'dialing' })
    onBridgeState({ state: 'failed', error: 'socket closed' })
    onBridgeState({ state: 'dialing' })
    onBridgeState({ state: 'connected', instance: 'abc' })
    // Then transient states (idle/claiming/dialing) and duplicate errors are suppressed
    expect(leaseLogs).toEqual([
      'relay lease: failed invalid-params',
      'relay lease: failed cf-api-unavailable',
      'relay lease: claimed bridge abc.dsh-market.com',
    ])
    expect(bridgeLogs).toEqual([
      'relay bridge: failed socket closed',
      'relay bridge: connected abc',
    ])
  })
})
