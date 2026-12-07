# Agent Note: A telemetry channel of its own for a standalone product

Status: implemented

## Problem

The anonymous install heartbeat described in [the anonymous install telemetry note](2026-08-24-anonymous-install-telemetry.md) gives one browser-side identity to the whole `dsh-web-*` family: one visitor id, one set of per-day markers, one opt-out key. A product that is NOT a family member inherited that identity anyway, because the shared reporter had no notion of a channel of its own.

Two consequences follow from sharing one browser-side identity across products that are otherwise independent:

- The server-side table can join the standalone product's traffic with the family's traffic under one browser identity, even though the products have nothing to do with each other.
- The owner of the standalone product cannot switch its telemetry off without touching the family boards' telemetry, and cannot leave the family's switch alone while keeping its own product's reporting on. The single opt-out key is a single global answer to a question that two independent owners each need to answer.

A product that ships on its own, under its own npm name, its own loader row, its own settings namespace and its own localStorage namespace, needs the same separation on the telemetry channel.

## Decision

The shared reporter (`shared/client/telemetry.ts`, sync-shared copy) gains a scope: `TelemetryScope` names one channel's `optOutKey`, `visitorKey`, `dayKeyPrefix` and `endpoint`. `FAMILY_TELEMETRY_SCOPE` holds the family's existing keys and stays the default argument of every exported function, so the family packages' behavior is unchanged byte for byte. `createTelemetryScope(namespace)` mints a channel of its own with keys `dsh-<namespace>-telemetry-opt-out`, `dsh-<namespace>-telemetry-visitor` and `dsh-<namespace>-telemetry-day:`.

The standalone Tasks Flow product reports on `TASKS_FLOW_TELEMETRY_SCOPE = createTelemetryScope('tasks-flow')` (`packages/dsh-tasks-flow/src/client/telemetry-scope.ts`). Its heartbeat payload and edge endpoint are unchanged — the same `https://dsh-market.com/api/telemetry/event` with the package name — while its browser-side identity, its daily counter and its opt-out are its own. Its settings card carries a switch under a new "Privacy and telemetry" topic that reads and writes `dsh-tasks-flow-telemetry-opt-out` and nothing else.

Two signals stay above every channel: the family opt-out remains a global kill switch (a browser that turned telemetry off for the family reports on no channel, scoped ones included), and the browser's Do Not Track signal suppresses everything. The scoped channel's own switch is the additional, independent one; the settings card says so while the family switch is on.

A product that moves off the family channel migrates the stored family preference once: the family's opt-out is copied into the new channel's own opt-out key (marker key `dsh-tasks-flow-telemetry-migrated` keeps it to one run), so a user who had already turned telemetry off does not find the product reporting after the family switch is later removed or the family plugins are uninstalled. The family's stored visitor id is deliberately NOT migrated — adopting it would put both streams under one browser identity again, which is exactly what the separate channel exists to prevent.

The contract lives in `docs/telemetry.md`; the product's README pair and package AGENTS.md describe its own keys and switch.

## Alternatives considered

- Keep the family channel and document it as a shared channel (variant B): rejected by the product owner, who wants the telemetry of an independently shipped product to be separately switchable and separately identifiable. The shared channel remains the default for actual family members, so this decision does not touch them.
- A separate endpoint for the standalone product: rejected. The edge endpoint is the market store's API; standing up a second one buys nothing on the browser side, where the joinable identity lives. Isolation is a browser-side property, and it is achieved by the keys, not by the URL.
- Migrate the family visitor id into the new channel: rejected. It would keep the instance count stable across the migration, but it restores exactly the shared identity the channel exists to break. A fresh id per channel is the price of isolation.
- Copy the family opt-out on every mount instead of once: rejected. The user's own choice on the new channel (turning it back on) would be overwritten by the family state on the next page load; the marker key makes the migration a one-time event.

## Consequences

- The family packages are unaffected: their reporter calls keep the default scope, their keys, and their behavior. The shared module's family-facing API did not change.
- Two boards on one browser now show separate visitor ids and separate daily counters; the acceptance criterion for this change is that disabling telemetry on one does not affect the other.
- The product's telemetry is counted separately in the server-side aggregates: the same package name arrives under a different visitor id than before, so the historical instance series for this package is not continuous across the change.
- The product's switch is reachable in its own settings card, but a browser with the family opt-out set reports on no channel whatever that switch says — the settings card states this instead of pretending the two are independent.
