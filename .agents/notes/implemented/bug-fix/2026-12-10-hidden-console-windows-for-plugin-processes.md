# Agent Note: Plugin console processes start without a console window

Status: implemented

## Problem

The DSH host is a GUI application on Windows: it owns no console of its own. Every
console program the plugins start for it therefore gets a console window of its
own, and that window lands on top of whatever the user is doing. It is not only
an annoyance: a user who closes such a window by accident kills the run that
owns it — a pending plugin-manager restart, a CLI job, the tunnel that the
paired phone reaches this machine through.

The host's own subprocess runtime already hides these windows, but the plugins
spawn console programs themselves, and those spawns carried no window flag:
the `dsh` CLI and the relaunch helper in `dsh-plugin-manager`, the staged
binary probe and the tunnel orphan probe in the remote packages, and the
`cloudflared` connector itself — the npm package spawns the binary without
`windowsHide`, so the connector's window sat on the desktop for the whole
tunnel lifetime.

## Decision

1. **Every plugin-level console spawn passes `windowsHide: true`.** In
   `dsh-plugin-manager` this covers the `dsh` CLI (both the direct branch and
   the Windows `cmd.exe` shim branch), the detached relaunch helper and the
   `systemctl --user restart` request; in `dsh-remote-bridge` and
   `dsh-remote-web-ui` it covers the staged-binary readiness probe and the
   `ps` command-line probe. The option changes nothing about the pipes, the
   exit code, the cancellation signal or the `error` event: it only tells
   Windows to start the child without a window. On POSIX it is a no-op, so the
   same call site serves every platform.
2. **The tunnel connector is spawned by the plugin, not by the npm package.**
   `packages/dsh-remote-bridge/src/host/cloudflared-tunnel.ts` (mirrored in
   `packages/dsh-remote-web-ui/src/cloudflared-tunnel.ts`) starts the
   `cloudflared` binary with the same argv the package built and with
   `windowsHide: true`. The package's own log handlers (`ConnectionHandler`,
   `TryCloudflareHandler`) and its option builder (`build_options`) are reused,
   so the minted hostname, the edge registrations and the quick/named argv are
   exactly what they were.
3. **The spawn seams stay seams.** Every changed call site takes its spawn
   function as an injectable parameter (`SpawnImpl`, `RelaunchRuntime.spawn`,
   `CloudflaredSpawnImpl`), so the window option is asserted through the
   documented seam instead of a patched module graph.

## Alternatives considered

- **`CREATE_NO_WINDOW` / `WindowStyle Hidden` through a wrapper.** Rejected: it
  needs platform-specific code in the plugin (or a shell wrapper process that
  would itself need hiding). Node's `windowsHide` maps to the same Windows
  creation flags from every platform and needs no wrapper.
- **Patch the third-party `cloudflared` package.** Rejected: `node_modules` is
  not part of this repository and the patch would be lost on the next install.
  Spawning the binary from the plugin reaches the same outcome without
  touching a dependency.
- **Leave the connector alone and record the gap.** Rejected: the connector is
  the one console program that lives for hours, its window sits on the user's
  work the whole time, and closing it takes the phone's access down with it.
- **Hide only the short-lived probes.** Rejected: the option costs nothing and
  covers the long-running processes just as well.

## Consequences

- Console programs started by the plugins no longer raise a window over the
  user's work on Windows, and there is no such window left for the user to
  close by accident.
- Captured stdout/stderr, exit codes, cancellation (`kill`, `SIGINT`) and the
  `error` event are untouched: `windowsHide` only affects how the child's
  window is created.
- The tunnel's observable behaviour is unchanged (minted hostname, edge
  registrations, quick and named argv, crash recovery record): only the spawn
  options differ from the package's own spawn.
- The third-party package is no longer the process that owns the connector's
  lifetime, so the plugin carries the argv construction for the quick tunnel
  (`quickTunnelArgs`) and reuses the package's option builder for it.

## Testing

- `packages/dsh-plugin-manager/tests/hidden-console-window.spec.ts`,
  `packages/dsh-remote-bridge/tests/hidden-console-window.spec.ts` and
  `packages/dsh-remote-web-ui/tests/hidden-console-window.spec.ts` read the
  spawn options of the CLI, the Windows shim, the relaunch helper and the
  binary probe through the documented seams: no module graph is patched and no
  child is started.
- `packages/dsh-remote-bridge/tests/cloudflared-tunnel.spec.ts` and
  `packages/dsh-remote-web-ui/tests/cloudflared-tunnel.spec.ts` pin the
  connector's hidden spawn, the minted hostname, the edge registration and the
  interrupt signal.
- Measured on a Windows host with a console-less parent: a child started
  without `windowsHide` raised one extra visible console window (4 visible
  windows before, 5 with the child), while the same child started with
  `windowsHide: true` added none (4 before and after). The child's stdout and
  exit code were identical in both cases.
