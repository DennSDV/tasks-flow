# The Transport Side Moves to the Self-Hosted Relay: Cutover Handoff

The self-hosted relay is online, and the pairing and the session streaming on the probe instance pass on the new path. The real desktop profile now points at the new relay and waits for a host restart to take effect. This file records only the state at the moment of the cutover, the evidence and the remaining two steps; the design is in [the self-hosted relay meeting point](../.agents/notes/proposed/architecture/2026-11-01-selfhosted-relay-meeting-point.md).

## What is already in place

| Object | Fact |
| --- | --- |
| DNS | The two greycloud A records of `relay.chatwithai.icu` and `*.relay.chatwithai.icu` point at 43.153.135.11 |
| Certificate | `/etc/letsencrypt/live/relay.chatwithai.icu/`, the SAN is `relay.chatwithai.icu` and `*.relay.chatwithai.icu`, it expires on 2027-01-30, and certbot has the auto-renewal scheduled (dns-cloudflare, the credentials are in `/etc/cloudflare/credentials.ini`) |
| Service | The systemd unit `whale-relay-go.service`, the binary `/opt/whale-go/relay/whale-relay`, listening on 127.0.0.1:18789, the environment file `/opt/whale-go/relay/relay.env`, the database `/var/lib/whale-go/relay.db` |
| Reverse proxy | `/etc/nginx/sites-available/whale-relay`, two server_name entries, the Host header is passed through unchanged, and the upgrade headers go through the existing `$whale_connection_upgrade` |
| The desktop profile | The `web-ui-remote-bridge` row of `~/.dsh/profiles/desktop/cordis.patch.yml` gains `relayControlUrl: https://relay.chatwithai.icu/v1/relay` and `relayPublicSuffix: .relay.chatwithai.icu`, and the backup is the `.bak-relay-cutover-*` file in the same directory |

## The cutover measurement

The raw server-side records after the real host restarted:

```
13:38:15 lease claimed  instance=8957f5eb13560cdc plugin=0.4.13 refreshed=false
13:38:15 connector attached instance=8957f5eb13560cdc replaced=false
13:39:35 connector read failed 1006 -> connector detached
13:39:37 lease claimed  refreshed=true
13:39:38 connector attached
```

- The public address: `wss://8957f5eb13560cdc.relay.chatwithai.icu` (the original relay id is kept, only the suffix changes)
- From the disconnect to the reconnection: 13:39:35 to 13:39:38, 3 seconds, with no new ticket needed
- The three chains pass on the real host: pairing (the device roster lands on disk); session streaming (the phone sees the real-time deltas, the tool output and the in-progress state); the approval/question card (the phone pops up "Waiting on you" at the bottom, and that host call was waiting for its answer)

## The real-device evidence obtained on the probe instance

The probe host (`DSH_HOME=/tmp/dsh-verify-relay`, profile `probe-relay`) obtained the following on a real iPhone 17:

- Claiming: `relay lease: claimed bridge 1d2b31ad49c413fd.relay.chatwithai.icu`
- Outbound: `relay bridge: connected`; after the relay service restarted, `relay bridge: failed socket closed` is immediately followed by `connected`, with no new ticket needed
- Pairing: `connection open (device dev_g2ar7f-4dzSbKWps)`, and the probe's device roster landed on disk
- Session streaming: the phone sees the real-time deltas of the probe session, the tool output and the running tool rows

## The rollback measurement

The configuration was deleted at 13:44:59, the host exited at 13:46:33 and came up at 13:46:41, and the phone changed back to `wss://8957f5eb13560cdc.dsh-market.com` and connected. The protocol log recorded `LINK dial ... ready=227ms` and `SEND hello` (the capabilities include `approvals.v1`). Over the 1 minute 42 seconds end to end, the host's own restart took 8 seconds and the rest was the scheduled restart delay.

## The rollback and the second cutover

The rollback touches only one file: the two `config:` lines of the `web-ui-remote-bridge` row in `~/.dsh/profiles/desktop/cordis.patch.yml` are removed, the host is restarted, and the phone's connection address is changed back to `wss://8957f5eb13560cdc.dsh-market.com`.

To switch back to the new relay, overwrite it with the backup that holds the new relay state (`bak-relay-cutover-*` is the no-configuration state from before the traffic switch, so do not use it to switch back; `bak-relay-newrelay` is the new relay state):

```sh
cp ~/.dsh/profiles/desktop/cordis.patch.yml.bak-relay-newrelay ~/.dsh/profiles/desktop/cordis.patch.yml
```

After the overwrite the host is restarted and the phone's address is changed back to `wss://8957f5eb13560cdc.relay.chatwithai.icu`. The configuration only takes effect at the host restart, and on the phone side only one origin changes; neither direction has to touch the dsh-market relay row.

Known boundary: `packages/dsh-remote-bridge/src/index.ts:1858` does not use `prepend` for the listener of `approval/request`, so when the desktop GUI is connected it catches the approval first and the phone may not receive the card; that is independent of which relay is used.

## To be cleaned up

The probe instance `/tmp/dsh-verify-relay` and its processes are deleted after the canary wrap-up; it also left a `1d2b31ad49c413fd` lease row on the real host, which the 90 day GC reclaims without any manual handling.
