/** @vitest-environment jsdom */

/**
 * This product's own telemetry channel (src/client/telemetry-scope.ts): its
 * own visitor id, its own daily marker and its own opt-out key, none of them
 * shared with the dsh-web family channel, while the family switch stays a
 * global kill switch over it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FAMILY_TELEMETRY_SCOPE,
  isTelemetryOptedOut,
  isTelemetrySuppressed,
  reportDailyHeartbeat,
  setTelemetryOptedOut,
} from '../src/client/telemetry.ts'
import { TASKS_FLOW_TELEMETRY_SCOPE, migrateFamilyTelemetryOptOut } from '../src/client/telemetry-scope.ts'

const ENDPOINT = 'https://dsh-market.com/api/telemetry/event'

/** Minimal Storage double; every test installs its own deterministic instance. */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => { map.delete(key) },
    setItem: (key, value) => { map.set(key, String(value)) },
  }
}

let store: Storage
const today = () => new Date().toISOString().slice(0, 10)

describe('this product telemetry channel', () => {
  beforeEach(() => {
    store = memoryStorage()
    vi.stubGlobal('localStorage', store)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    vi.stubGlobal('crypto', { randomUUID: () => '0123456789abcdef0123456789abcdef' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('operator reading this product scope sees keys of its own, none of them the family ones', () => {
    // Given this product's own telemetry scope
    // When the operator compares its keys with the family channel's keys
    // Then every key is this product's own, so the two channels stay apart
    expect(TASKS_FLOW_TELEMETRY_SCOPE.visitorKey).toBe('dsh-tasks-flow-telemetry-visitor')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.dayKeyPrefix).toBe('dsh-tasks-flow-telemetry-day:')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.optOutKey).toBe('dsh-tasks-flow-telemetry-opt-out')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.visitorKey).not.toBe(FAMILY_TELEMETRY_SCOPE.visitorKey)
    expect(TASKS_FLOW_TELEMETRY_SCOPE.optOutKey).not.toBe(FAMILY_TELEMETRY_SCOPE.optOutKey)
  })

  it('operator reporting a heartbeat sees this product write its own keys and never the family ones', () => {
    // Given a browser with an empty storage
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

    // When the product reports its daily heartbeat
    // Then it writes its own visitor id and day marker, leaves the family
    // channel's keys untouched and posts the package name to the edge
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
    expect(store.getItem('dsh-web-ui-telemetry-visitor')).toBeNull()
    expect(store.getItem('dsh-web-ui-telemetry-day:' + today())).toBeNull()
    const call = vi.mocked(fetch).mock.calls.at(-1)
    expect(call?.[0]).toBe(ENDPOINT)
    const body = JSON.parse(String((call![1] as RequestInit).body))
    expect(body.items).toEqual([{ name: '@local/dsh-tasks-flow' }])
  })

  it('operator with a family day marker sees this product keep its own daily counter', () => {
    // Given a browser whose family channel already reported today
    store.setItem('dsh-web-ui-telemetry-day:' + today(), '1')

    // When this product reports its own daily heartbeat
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

    // Then the family marker does not silence this product's own report, and
    // the report carries this product's own visitor id
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
  })

  it('operator switching this product off sees it stop on its own opt-out without touching the family switch', () => {
    // Given a browser with no stored preference
    setTelemetryOptedOut(true, TASKS_FLOW_TELEMETRY_SCOPE)

    // When the product reports a heartbeat after that switch
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

    // Then this product's own key is set, the family key is untouched and
    // the product reports nothing
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBe('1')
    expect(store.getItem('dsh-web-ui-telemetry-opt-out')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBeNull()
    expect(isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
  })

  it('operator opting only this product out sees the family channel keep reporting', () => {
    // Given a browser that opted only this product out
    setTelemetryOptedOut(true, TASKS_FLOW_TELEMETRY_SCOPE)

    // When the family channel reports
    reportDailyHeartbeat([{ name: '@linxin666/dsh-client-ui-market' }])

    // Then the family channel still reports and keeps its own visitor id
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(store.getItem('dsh-web-ui-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
  })

  it('operator with the family switch on sees this product stay silent: that switch kills every channel', () => {
    // Given a browser whose family telemetry switch is on
    store.setItem('dsh-web-ui-telemetry-opt-out', '1')

    // When this product reports
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

    // Then nothing is reported and this product stays suppressed
    expect(fetch).not.toHaveBeenCalled()
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBeNull()
    expect(isTelemetrySuppressed(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
  })

  it('operator whose browser asks not to be tracked sees this product stay silent', () => {
    // Given a browser that sends the Do Not Track signal
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true })
    try {
      // When this product reports
      reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

      // Then nothing is reported and this product stays suppressed
      expect(fetch).not.toHaveBeenCalled()
      expect(isTelemetrySuppressed(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
    } finally {
      Object.defineProperty(navigator, 'doNotTrack', { value: undefined, configurable: true })
    }
  })
})

describe('migration of the stored family preference', () => {
  beforeEach(() => {
    store = memoryStorage()
    vi.stubGlobal('localStorage', store)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    vi.stubGlobal('crypto', { randomUUID: () => '0123456789abcdef0123456789abcdef' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('operator whose browser had turned the family telemetry off sees the product carry that opt-out over', () => {
    // Given a browser that turned the family's telemetry off before this
    // channel existed
    store.setItem('dsh-web-ui-telemetry-opt-out', '1')

    // When the product mounts and migrates the stored preference
    migrateFamilyTelemetryOptOut()

    // Then this channel carries the same opt-out, so removing the family
    // switch later does not silently turn the product's telemetry on
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBe('1')
    expect(isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('operator opting this product back in sees the migration not overwrite that choice', () => {
    // Given a browser whose family channel was switched off
    store.setItem('dsh-web-ui-telemetry-opt-out', '1')
    migrateFamilyTelemetryOptOut()

    // When the operator turns this product's own switch back on and the
    // migration runs once more
    setTelemetryOptedOut(false, TASKS_FLOW_TELEMETRY_SCOPE)
    migrateFamilyTelemetryOptOut()

    // Then the later opt-in survives the migration
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBeNull()
  })

  it('operator whose browser never turned the family telemetry off sees the migration leave it untouched', () => {
    // Given a browser without a stored family opt-out
    // When the migration runs
    migrateFamilyTelemetryOptOut()

    // Then this product's own opt-out stays unset
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBeNull()
  })

  it('operator migrating the family preference sees this product not adopt the family visitor id', () => {
    // Given a browser that already has a family visitor id
    store.setItem('dsh-web-ui-telemetry-visitor', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    migrateFamilyTelemetryOptOut()

    // When this product reports afterwards
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)

    // Then this product reports under its own visitor id, so the two channels
    // stay unjoinable
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
    const call = vi.mocked(fetch).mock.calls.at(-1)
    const body = JSON.parse(String((call![1] as RequestInit).body))
    expect(body.visitor).toBe('0123456789abcdef0123456789abcdef')
  })
})
