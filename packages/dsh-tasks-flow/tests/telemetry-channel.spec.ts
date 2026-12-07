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

  it('owns keys of its own, none of them the family ones', () => {
    expect(TASKS_FLOW_TELEMETRY_SCOPE.visitorKey).toBe('dsh-tasks-flow-telemetry-visitor')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.dayKeyPrefix).toBe('dsh-tasks-flow-telemetry-day:')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.optOutKey).toBe('dsh-tasks-flow-telemetry-opt-out')
    expect(TASKS_FLOW_TELEMETRY_SCOPE.visitorKey).not.toBe(FAMILY_TELEMETRY_SCOPE.visitorKey)
    expect(TASKS_FLOW_TELEMETRY_SCOPE.optOutKey).not.toBe(FAMILY_TELEMETRY_SCOPE.optOutKey)
  })

  it('reports on its own keys and never writes the family ones', () => {
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
    expect(store.getItem('dsh-web-ui-telemetry-visitor')).toBeNull()
    expect(store.getItem('dsh-web-ui-telemetry-day:' + today())).toBeNull()
    const call = vi.mocked(fetch).mock.calls.at(-1)
    expect(call?.[0]).toBe(ENDPOINT)
    const body = JSON.parse(String((call![1] as RequestInit).body))
    expect(body.items).toEqual([{ name: '@local/dsh-tasks-flow' }])
  })

  it('keeps its own daily counter: a family day marker does not silence it', () => {
    store.setItem('dsh-web-ui-telemetry-day:' + today(), '1')
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stops on its own opt-out without touching the family switch', () => {
    setTelemetryOptedOut(true, TASKS_FLOW_TELEMETRY_SCOPE)
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBe('1')
    expect(store.getItem('dsh-web-ui-telemetry-opt-out')).toBeNull()
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(fetch).not.toHaveBeenCalled()
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBeNull()
    expect(isTelemetryOptedOut(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
  })

  it('leaves the family channel reporting when only this product is opted out', () => {
    setTelemetryOptedOut(true, TASKS_FLOW_TELEMETRY_SCOPE)
    reportDailyHeartbeat([{ name: '@linxin666/dsh-client-ui-market' }])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(store.getItem('dsh-web-ui-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
  })

  it('stays silent while the family switch is on: that switch kills every channel', () => {
    store.setItem('dsh-web-ui-telemetry-opt-out', '1')
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(fetch).not.toHaveBeenCalled()
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBeNull()
    expect(isTelemetrySuppressed(TASKS_FLOW_TELEMETRY_SCOPE)).toBe(true)
  })

  it('stays silent when the browser asks not to be tracked', () => {
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true })
    try {
      reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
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

  it('carries the family opt-out over, so the product does not start reporting on it', () => {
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

  it('migrates once: a later opt-in on this channel is not overwritten', () => {
    store.setItem('dsh-web-ui-telemetry-opt-out', '1')
    migrateFamilyTelemetryOptOut()
    // The user turns this product's own switch back on
    setTelemetryOptedOut(false, TASKS_FLOW_TELEMETRY_SCOPE)
    migrateFamilyTelemetryOptOut()
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBeNull()
  })

  it('leaves a browser without a stored family opt-out untouched', () => {
    migrateFamilyTelemetryOptOut()
    expect(store.getItem('dsh-tasks-flow-telemetry-opt-out')).toBeNull()
  })

  it('does not adopt the family visitor id: the two channels stay unjoinable', () => {
    store.setItem('dsh-web-ui-telemetry-visitor', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    migrateFamilyTelemetryOptOut()
    reportDailyHeartbeat([{ name: '@local/dsh-tasks-flow' }], TASKS_FLOW_TELEMETRY_SCOPE)
    expect(store.getItem('dsh-tasks-flow-telemetry-visitor')).toBe('0123456789abcdef0123456789abcdef')
    const call = vi.mocked(fetch).mock.calls.at(-1)
    const body = JSON.parse(String((call![1] as RequestInit).body))
    expect(body.visitor).toBe('0123456789abcdef0123456789abcdef')
  })
})
