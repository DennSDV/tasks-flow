/**
 * The stretch where the port has not settled: the webServer type of 0.2.1-rc.2 gives undefined before the listener binds,
 * and one recompose can run apply ahead of the bind.
 *
 * Three properties are pinned by behavior (without reading the body of the sources): a retry plan with an injectable clock, a lease claim
 * that still happens in the branch without a tunnel, and an ingress-sync that follows the gate port.
 */
import { describe, expect, it } from 'vitest'
import {
  PORT_SETTLE_RETRY_MS,
  bridgeWiringPlanOf,
  createLeaseClaimer,
  createPortSettleRetry,
  resolveBridgeConfig,
  type PortSettleTimer,
} from '../src/index.ts'

/** A counting fake timer: it records what was scheduled and when it is let go, and never really waits. */
function recordingTimer(): PortSettleTimer & { fireAll(): void; readonly armedMs: number[] } {
  const pending = new Map<unknown, () => void>()
  const armedMs: number[] = []
  const arm = (fn: () => void, ms: number): unknown => {
    const handle = Symbol('handle')
    pending.set(handle, fn)
    armedMs.push(ms)
    return handle
  }
  const disarm = (handle: unknown): void => { pending.delete(handle) }
  return {
    armedMs,
    setTimeout: arm,
    clearTimeout: disarm,
    fireAll(): void {
      for (const fn of [...pending.values()]) fn()
      pending.clear()
    },
  }
}

/** An empty process environment, for the configuration resolution. */
const NO_ENV: NodeJS.ProcessEnv = {}

/** Let the microtasks and the immediate tasks in the queue run to completion first. */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

describe('the retry plan while the port has not settled', () => {
  it('operator: only one retry is scheduled, and another one may be scheduled only after the replay', () => {
    // Given a plan over a fake clock
    const timer = recordingTimer()
    let retries = 0
    const retry = createPortSettleRetry({ onRetry: () => { retries += 1 }, timer })
    // When it is asked twice for the same unsettled port
    expect(retry.request()).toBe(true)
    expect(retry.request()).toBe(false)
    // Then one timer is armed, at the constant the family has always used
    expect(timer.armedMs).toEqual([PORT_SETTLE_RETRY_MS])
    expect(retry.pending).toBe(true)
    // When it fires
    timer.fireAll()
    // Then the re-plan ran exactly once and the slot is free again
    expect(retries).toBe(1)
    expect(retry.pending).toBe(false)
    expect(retry.request()).toBe(true)
  })

  it('operator: the retry is dropped once the port settles, and one unsettled window warns only once', () => {
    // Given a plan that already complained once
    const timer = recordingTimer()
    const warns: string[] = []
    let retries = 0
    const retry = createPortSettleRetry({
      onRetry: () => { retries += 1 },
      timer,
      warn: message => { warns.push(message) },
    })
    retry.request()
    retry.request()
    expect(warns).toHaveLength(1)
    // When the port settles
    retry.reset()
    // Then the armed retry is gone and never replays
    expect(retry.pending).toBe(false)
    timer.fireAll()
    expect(retries).toBe(0)
    // And a later unsettled window complains again instead of staying silent
    retry.request()
    expect(warns).toHaveLength(2)
  })

  it('operator: after the unload it neither schedules nor replays anything', () => {
    // Given an armed retry
    const timer = recordingTimer()
    let retries = 0
    const retry = createPortSettleRetry({ onRetry: () => { retries += 1 }, timer })
    retry.request()
    // When the plugin disposes
    retry.dispose()
    // Then nothing is armed, and no new request is taken
    expect(retry.request()).toBe(false)
    timer.fireAll()
    expect(retries).toBe(0)
  })
})

describe('every face waits for the port while it has not settled', () => {
  it('operator: the quick tunnel plans no unsettled target, the lease is not claimed, and the ingress is one zero-request wait', () => {
    // Given autoTunnel + ingressSync on and no gate port yet
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({ autoTunnel: true, ingressSync: true }, NO_ENV),
      gatePort: undefined,
    })
    // When the plan is made
    // Then it says the port is missing and schedules nothing against it
    expect(plan.awaitPort).toBe(true)
    expect(plan.tunnel).toBeUndefined()
    expect(plan.claim).toBe(false)
    expect(plan.ingress.port).toBeUndefined()
  })

  it('operator: the named tunnel does not use the port and is planned even while the port has not settled', () => {
    // Given a named tunnel configured and no gate port yet
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({ tunnelToken: 'tok', publicBaseUrl: 'https://dsh.example.com' }, NO_ENV),
      gatePort: undefined,
    })
    // When the plan is made
    // Then its target is on the cloud side, so it plans anyway
    expect(plan.awaitPort).toBe(true)
    expect(plan.tunnel).toEqual({ mode: 'named', token: 'tok', publicUrl: 'https://dsh.example.com' })
  })
})

describe('the lease is claimed even without a tunnel', () => {
  it('operator: the tunnel plan is off, the lease is claimed anyway, and it is sent only once', async () => {
    // Given autoTunnel off and the relay on
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({ autoTunnel: false, relay: true }, NO_ENV),
      gatePort: 41000,
    })
    // Then the tunnel runs nothing, and the claim is still on
    expect(plan.tunnel).toEqual({ mode: 'off' })
    expect(plan.claim).toBe(true)
    // When the sync asks for that same claim twice
    const claims: number[] = []
    const claimer = createLeaseClaimer({ start: async (input) => { claims.push(input.port) } })
    expect(claimer.claim(41000, undefined)).toBe(true)
    expect(claimer.claim(41000, undefined)).toBe(false)
    await flush()
    // Then one request left the process, keyed by that port and no tunnel URL
    expect(claims).toEqual([41000])
    expect(claimer.key).toBe('41000|')
  })

  it('operator: with the relay turned off the lease is not claimed', () => {
    // Given the relay toggle off
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({ relay: false }, NO_ENV),
      gatePort: 41000,
    })
    // When the plan is made
    // Then nothing is claimed
    expect(plan.claim).toBe(false)
  })
})

describe('the ingress-sync follows the gate port', () => {
  it('operator: once the port has settled the sync uses the gate port', () => {
    // Given the ingress toggle on with a named tunnel
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({
        ingressSync: true,
        publicBaseUrl: 'https://dsh.example.com',
        cfApiToken: 'token',
        cfAccountId: 'acct',
        cfTunnelId: 'tunnel',
      }, NO_ENV),
      gatePort: 41000,
    })
    // When the plan is made
    // Then the sync targets the gate port, not the web server port
    expect(plan.ingress).toEqual({
      enabled: true,
      hostname: 'dsh.example.com',
      port: 41000,
      token: 'token',
      accountId: 'acct',
      tunnelId: 'tunnel',
    })
  })

  it('operator: while the port has not settled the same configuration becomes one zero-request wait', () => {
    // Given the same toggle and no gate port
    const plan = bridgeWiringPlanOf({
      config: resolveBridgeConfig({
        ingressSync: true,
        publicBaseUrl: 'https://dsh.example.com',
        cfApiToken: 'token',
        cfAccountId: 'acct',
        cfTunnelId: 'tunnel',
      }, NO_ENV),
      gatePort: undefined,
    })
    // When the plan is made
    // Then the switch reads as on but the port is absent: no request can be made
    expect(plan.ingress.port).toBeUndefined()
    expect(plan.ingress.hostname).toBe('dsh.example.com')
  })
})
