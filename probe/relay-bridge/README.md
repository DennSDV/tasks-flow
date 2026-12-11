# Durable Object relay-bridge probe (non-production)

This code is a measuring instrument, not a design draft: it proves that a "Worker stays at the door + Durable Object relay bridge sharded by instance id" arrangement carries real protocol v1 relay traffic, and it measures the latency. It is stage 3 ("minimal falsifiable experiment") of the
[relay transport v2 proposal](../../.agents/notes/proposed/architecture/2026-10-23-relay-bridge-transport.md).

## Composition

| File | Role |
| --- | --- |
| `src/probe.ts` | The probe Worker and the `RelayBridge` class, both in the same module |
| `connector.mjs` | The local connector, a mini cloudflared: a WSS to the probe, forwarding the bytes to `http://127.0.0.1:55220` |
| `probe.mjs` | The desktop measurement card: dial, hello, the round-trip median of `session.titles`, and the streaming arrival time |

The Worker side does only two object-independent things: it validates the connector ticket, and it hands the request to the object of that instance by `idFromName(PROBE_INSTANCE)`. Everything else — HTTP, request body, response body, WebSocket upgrade — is multiplexed by stream id after the object and the connector socket are paired.

The phone-side origin is `wss://<worker>.1090093659.workers.dev`, and the path is protocol v1's `/ios/v1`.

## Frame contract

The control frame is the JSON text `{t, id, ...}`, and the payload frame is the binary `[kind:u8][streamId:u32be][payload]`.

| Direction | Frame | Payload |
| --- | --- | --- |
| object to connector | `req` / `end` | `id`, `method`, `url`, `headers`; the body chunks are framed separately |
| connector to object | `res` / `fin` / `fail` | `id`, `status`, `headers`; the body chunks are framed separately |
| object to connector | `ws-open` / `close` | `id`, `url`, `headers` |
| connector to object | `ws-accept` / `ws-fail` / `ws-close` | `id`, `code`, `reason` |
| both ways | binary kind 1 / 2 / 3 | HTTP body chunk / WebSocket binary / WebSocket text (UTF-8) |

## Running

```sh
# 1. Deploy (the ticket only opens the door once, see below).
#    The probe is a non-production measuring instrument: PROBE_INSTANCE is already declared in
#    cloudflare.config.ts, so it does not have to be given every time.
#    The ticket is not put in the config; generate it into a file first (--text @file reads the
#    bytes as they are, so write the file without a trailing newline), then hand it down as a secret
#    after the deploy; every hand-down invalidates the old ticket in the connector's hands.
printf '%s' "$(openssl rand -hex 24)" > /tmp/relay-bridge-ticket
cf deploy
cf workers secrets update CONNECTOR_TICKET --worker dsh-relay-bridge-probe --type secret_text --text @/tmp/relay-bridge-ticket

# 2. The local connector
PROBE_WORKER=wss://<worker>.workers.dev PROBE_INSTANCE=shadow-1 PROBE_TICKET=<ticket> \
  node connector.mjs

# 3. The desktop card
node probe.mjs wss://<worker>.workers.dev

# 4. A real device (the DEBUG driver of the client repository, read-only use)
xcrun devicectl device process launch --console --device <udid> -- \
  dev.dsh.Whale -WhaleOrigin wss://<worker>.workers.dev -WhaleSession first
```

## Two readings that must be remembered

1. **The connector must not rewrite `Host` to the loopback literal.** The host builds the gate of `/remote-bridge/pair/token` out of two conditions — "the socket address and `Host` are both the local machine"; a connector that rewrites `Host` to `127.0.0.1:55220` makes that endpoint answer 200 on the public origin, while the production relay answers 403. `connector.mjs` therefore forwards the `Host` the client gave it as it is.
2. **The ticket is one-shot, and one-shot is a property of the object.** The object writes "ticket already used" into its own storage, so a connector reconnect needs a new ticket **and** a new instance id (a new object). This probe does not measure the reconnect.
