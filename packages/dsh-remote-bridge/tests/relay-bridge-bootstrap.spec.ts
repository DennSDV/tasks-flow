/**
 * The nature of the wiring between the bridge connector and the lease, pinned by behavior.
 *
 * The old plugin wrote those rules into the body of the sources (bodyOf); this package drives a real RelayConnectorPair
 * and the wiring functions instead: in every cell of the plan and the lease, what is visible is "what came up and what did not".
 *
 * One rule kept by the migration: the connector writes its state to disk by default, because the Desktop host runs in a process
 * where nobody reads stdout. That rule is asserted by behavior too — give it no stateFile, let it land in $DSH_HOME by itself, then read it
 * back and see what the state machine wrote, without reading the body of the sources.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bridgeWiringPlanOf,
  createLeaseClaimer,
  leaseConnectorSeams,
  resolveBridgeConfig,
} from '../src/index.ts'
import type { RelayClaim } from '../src/host/relay-control.ts'
import { createRelayBridgeRunner, type RelayBridgeStateRecord } from '../src/host/relay-bridge-connector.ts'
import { RelayConnectorPair } from '../src/host/relay-connector.ts'
import type { TunnelPlan } from '../src/host/tunnel-plan.ts'

/** The DSH_HOME and the temporary directories the cases touched, all restored at the end. */
const savedHome = process.env.DSH_HOME
const tempHomes: string[] = []

afterEach(() => {
  if (savedHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = savedHome
  while (tempHomes.length > 0) rmSync(tempHomes.pop() as string, { recursive: true, force: true })
})

/**
 * Wait until the condition holds.
 * @param ready - the condition.
 * @returns the condition holding or the polling exhausted.
 */
async function until(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (ready()) return
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  }
}

/**
 * Read the state record back.
 * @param file - the path of the record.
 * @returns the record, undefined while it is not on disk.
 */
function recordAt(file: string): RelayBridgeStateRecord | undefined {
  if (!existsSync(file)) return undefined
  return JSON.parse(readFileSync(file, 'utf8')) as RelayBridgeStateRecord
}

/** The relay identity of this process (the lease half only reads it and does not validate it). */
const IDENTITY = { id: '0123456789abcdef', secret: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }

/** A lease with a tunnel: the control plane wants this machine to run cloudflared itself. */
const NAMED_CLAIM: RelayClaim = {
  mode: 'named',
  hostname: 'abc123.dsh-market.com',
  tunnel: { id: '11111111-2222-3333-4444-555555555555', token: 'run-token' },
}

/** A bridge lease: the control plane lets this machine dial the object, and there is no tunnel to run. */
const BRIDGED_CLAIM: RelayClaim = {
  mode: 'bridge',
  hostname: 'abc123.dsh-market.com',
  bridge: { endpoint: 'wss://edge.dsh-market.com/relay/bridge', instance: 'abc123', credential: 'lease-secret' },
}

/** A bridge lease that dials an empty local port: this case touches no external host. */
const LOCAL_CLAIM: RelayClaim = {
  mode: 'bridge',
  hostname: 'abc123.dsh-market.com',
  bridge: { endpoint: 'http://127.0.0.1:1/relay/bridge', instance: 'abc123', credential: 'lease-secret' },
}

/** An empty process environment. */
const NO_ENV: NodeJS.ProcessEnv = {}

/** Let the queued microtasks and the immediate tasks run to completion first. */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

/**
 * Drive a real lease half once with the given plan.
 * @param plan - the plan of this round (undefined = the port has not settled).
 * @param claim - the lease the control plane has to answer.
 * @param started - the counting array.
 * @returns the pair that ran.
 */
async function drive(plan: TunnelPlan | undefined, claim: RelayClaim, started: string[]): Promise<RelayConnectorPair> {
  const pair = new RelayConnectorPair(IDENTITY, {
    claim: async () => ({ ok: true, claim }),
    ...leaseConnectorSeams({
      plan: () => plan,
      startNamed: (_token, hostname) => { started.push('named:' + hostname) },
      startBridge: (start) => { started.push('bridge:' + String(start.port)) },
    }),
  })
  await pair.start({ port: 41000 })
  return pair
}

describe('the lease follows the transport, not the tunnel', () => {
  it('operator: whether the tunnel plan is off, named or quick, the setup claims the lease', () => {
    // Given three rows: no tunnel, a named tunnel, and the quick tunnel
    const configs = [
      resolveBridgeConfig({ autoTunnel: false }, NO_ENV),
      resolveBridgeConfig({ autoTunnel: false, tunnelToken: 'tok', publicBaseUrl: 'https://dsh.example.com' }, NO_ENV),
      resolveBridgeConfig({ autoTunnel: true }, NO_ENV),
    ]
    // When each is planned against a settled gate port
    const plans = configs.map(config => bridgeWiringPlanOf({ config, gatePort: 41000 }))
    // Then every one of them claims, whatever the tunnel branch decided
    expect(plans.map(plan => plan.claim)).toEqual([true, true, true])
    expect(plans.map(plan => plan.tunnel?.mode)).toEqual(['off', 'named', 'quick'])
  })

  it('operator: the claim has a single exit, and the same key never claims twice', async () => {
    // Given the one claimer the whole bridge goes through
    const claims: number[] = []
    const claimer = createLeaseClaimer({ start: async (input) => { claims.push(input.port) } })
    // When the same trigger fires twice
    expect(claimer.claim(41000, undefined)).toBe(true)
    expect(claimer.claim(41000, undefined)).toBe(false)
    await flush()
    // Then one request left the process
    expect(claims).toEqual([41000])
    // When the tunnel mints a URL the key moves, so the lease is refreshed
    expect(claimer.claim(41000, 'https://new.trycloudflare.com')).toBe(true)
    await flush()
    expect(claims).toEqual([41000, 41000])
    // And a disposed claimer never claims again
    claimer.dispose()
    expect(claimer.claim(42000, undefined)).toBe(false)
  })

  it('operator: without a quick tunnel plan the bridge connector still comes up, and it dials the gate port', async () => {
    // Given a bridged lease and a plan that runs no tunnel
    const started: string[] = []
    // When the pair accepts the lease
    const pair = await drive({ mode: 'off' }, BRIDGED_CLAIM, started)
    // Then the bridge connector is up on the gate port, and no second cloudflared ran
    expect(started).toEqual(['bridge:41000'])
    expect(pair.served).toBe('bridge')
  })

  it('operator: the named connector of the lease starts only under a quick tunnel plan', async () => {
    // Given a lease that carries a tunnel, under a plan that runs none
    const offPlan: string[] = []
    await drive({ mode: 'off' }, NAMED_CLAIM, offPlan)
    // Then the named connector stays off: the bridge does not spawn a tunnel
    // behind the operator's back
    expect(offPlan).toEqual([])
    // When the plan is the quick tunnel, the lease's tunnel is its sibling
    const quickPlan: string[] = []
    await drive({ mode: 'quick', targetUrl: 'http://127.0.0.1:41000', ignored: [] }, NAMED_CLAIM, quickPlan)
    expect(quickPlan).toEqual(['named:abc123.dsh-market.com'])
  })
})

describe('the connector records its state where no stdout is', () => {
  it('operator: without a stateFile the state really lands in $DSH_HOME and is rewritten along with the state machine', async () => {
    // Given a throwaway DSH home and the runner the host builds with no stateFile
    const home = mkdtempSync(join(tmpdir(), 'relay-bridge-state-'))
    tempHomes.push(home)
    process.env.DSH_HOME = home
    const file = join(home, 'remote-web-ui-relay-bridge.json')
    const runner = createRelayBridgeRunner()
    // When one bridged lease starts it against a loopback port nothing listens on
    runner.start({ claim: LOCAL_CLAIM, identity: IDENTITY, port: 41000 })
    // Then the dialling record is already on disk, naming the lease it dials
    const dialling = recordAt(file)
    expect(dialling).toMatchObject({
      state: 'dialing',
      instance: IDENTITY.id,
      hostname: LOCAL_CLAIM.hostname,
      endpoint: LOCAL_CLAIM.bridge?.endpoint,
      upstream: 'http://127.0.0.1:41000',
    })
    expect(dialling?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    // When the refused dial settles
    await until(() => recordAt(file)?.state === 'failed')
    // Then the same file carries the failure the state machine reported
    const failed = recordAt(file)
    expect(failed?.state).toBe('failed')
    expect(typeof failed?.error).toBe('string')
    runner.stop()
  })
})
