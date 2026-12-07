/**
 * This product's own telemetry channel.
 *
 * The board is a standalone product, not a member of the `dsh-web-*` family,
 * so its heartbeat does not share the family's browser-side identity: it has
 * its own anonymous visitor id, its own per-day marker and its own opt-out
 * key. Two channels that share a visitor id can be joined by whoever holds the
 * server-side table, and one shared opt-out switch leaves the owner no way to
 * say "not from this one".
 *
 * The family-wide switch stays a global kill switch over this channel as well
 * (see `shared/client/telemetry.ts`): a browser that turned telemetry off for
 * the family reports on no channel. This channel's own switch is the
 * additional, independent one.
 */

import { createTelemetryScope, FAMILY_TELEMETRY_SCOPE } from './telemetry.ts'

/**
 * The channel this package reports on: `dsh-tasks-flow-telemetry-visitor`,
 * `dsh-tasks-flow-telemetry-day:*` and `dsh-tasks-flow-telemetry-opt-out`.
 */
export const TASKS_FLOW_TELEMETRY_SCOPE = createTelemetryScope('tasks-flow')

/**
 * Marker recording that the one-time migration of the family's stored
 * preference into this channel already ran on this browser.
 */
const TASKS_FLOW_TELEMETRY_MIGRATION_KEY = 'dsh-tasks-flow-telemetry-migrated'

/**
 * Carry the family's stored opt-out over into this channel, once per browser.
 *
 * A browser that turned telemetry off for the family before this channel
 * existed must not find the product reporting on it afterwards: the family
 * switch is a global kill switch over this channel too, but it is not this
 * product's own stored preference, so removing the family switch (or
 * uninstalling the family plugins) would silently turn this product's
 * telemetry on. The migration copies the stored family opt-out into this
 * channel's own opt-out key, so the product's switch starts in the state the
 * user already chose.
 *
 * The family's stored visitor id is deliberately NOT migrated: reusing it
 * would put this product's traffic and the family's traffic under one browser
 * identity again, which is exactly what the separate channel exists to
 * prevent. This channel mints its own anonymous id instead.
 */
export function migrateFamilyTelemetryOptOut(): void {
  try {
    if (localStorage.getItem(TASKS_FLOW_TELEMETRY_MIGRATION_KEY) !== null) return
    if (localStorage.getItem(FAMILY_TELEMETRY_SCOPE.optOutKey) === '1') {
      localStorage.setItem(TASKS_FLOW_TELEMETRY_SCOPE.optOutKey, '1')
    }
    localStorage.setItem(TASKS_FLOW_TELEMETRY_MIGRATION_KEY, '1')
  } catch {
    // Storage unavailable: there is no stored preference to carry over, and
    // nothing to persist either.
  }
}
