# dsh-ssh Contracts

The detailed contracts of the remote SSH plugin. The rules of this package live in [AGENTS.md](../AGENTS.md); this document owns the detail behind them, and the package README owns the user-facing "Security model" statement.

## Security Model

Host configuration is stored in `~/.dsh/dsh-ssh.json` (directory 0700, file 0600, atomic writes); passwords and passphrase key passphrases live in plaintext in that file — the trust model of the ssh skill is followed, the file is not encrypted "for redaction", and that path is not exposed to the model or to the logs.

The connection pool disconnects after 30 minutes of idle time and reconnects automatically after a dropped connection (at most 3 times) — a reconnect may replay non-idempotent commands, so the side effects of long commands are watched (README "Known limitations").

exec / cluster output is returned verbatim (not redacted), so `env` for example may bring remote environment secrets back into the conversation record; transfers and executions consume real remote resources, so they are confirmed before the Agent uses them.

`ssh_upload` / `ssh_download` read and write arbitrary local paths directly with the host process privileges (not through the bash sandbox); `/api/dsh-ssh/*` and the terminal upgrade first use the host connection admission and fall back to strict loopback when it is missing or refuses (forwarded headers are never allowed by themselves), and tunnels only listen on `127.0.0.1`.

The download response names the transferred file after the POSIX basename of the REMOTE path (`path.posix.basename`, never the platform basename: a Windows host would cut a remote name at a backslash and would then name a file other than the one that was downloaded), with control characters, quotes and backslashes stripped from the `Content-Disposition` filename.

`proxyCommand` is a shell command executed by the host process with its own privileges (the same trust model as the line `ssh(1)` executes): it comes only from the user's 0600 config file; the agent tools only expose whether it is configured, never the command text, and the agent cannot create or modify hosts either; on POSIX child processes are reaped by process group, on Windows only the shell is killed (known limitation).

Agent forwarding (`forwardAgent`) is enabled selectively per host and off by default: once enabled the remote side can authenticate as the local identity with the local keys, and such trust can only be granted by the user per host in the GUI. The local endpoint (the host's configured agent path → `SSH_AUTH_SOCK` → the native OpenSSH named pipe on Windows) must resolve to a result, and when it does not resolve it raises an error and drops the connection, it does not silently not forward; when the server refuses that request the server error is thrown verbatim, and degrading into a session without forwarding is forbidden.

`agentPath` is not a secret (it is an address string, not a credential): leaving it empty means auto-detection, and it is submitted as usual in any case. Only the password and the private key path in the host form follow the "leaving it empty while editing keeps the old value" rule — treating the agent path as a secret too would make the PATCH drop the whole `auth` block and silently keep the old authentication method (#1910).

The cross-plugin service `dshSsh` is a capability surface inside the host process, not a network surface: any plugin loaded into this host can execute remote commands and transfer files through it, its reachable scope is the same as the `ssh_*` tools, and there is no permission tiering per consumer. It hands out only the public fields of a host, the `proxyCommand` text and any credentials are never exposed.

## Managed Keys

A managed key only registers a local path, an optional passphrase and a note; the existence check only uses stat and neither reads nor copies the private key content. The browser receives hasPassphrase, not the passphrase in plaintext; the dshSsh and agent host projections still contain no private key path, only the panel-specific projection carries keyPath for the automatic matching of the old hand-typed path.

The persistent host shape is still auth.keyPath + passphrase. The form's managedKeyId is only a transient wire field that the Host resolves and strips before create/update; the automatic matching only changes the display, and only an explicit user choice reapplies the managed passphrase, so that saving an unrelated field does not overwrite the old host credentials. Editing or deleting a managed record does not rewrite the host or the private key file, and the confirmation box must list the referencing hosts.

## Agent Tool Surface

Six tools `ssh_list` / `ssh_exec` / `ssh_upload` / `ssh_download` / `ssh_tunnel` / `ssh_cluster`; the GUI and the Agent share the same host configuration.

The Agent may only use hosts the user configured in the GUI (or imported from `~/.ssh/config`); when an alias is not configured, the user is asked to configure it in the GUI first, and an alias is never invented.

## Host Service dshSsh

The single source of truth of the service surface is `src/service.ts`: `DSH_SSH_SERVICE` / `DSH_SSH_API_VERSION`, the service type and the `declare module` are all in that one import-free file. A consumer package restates it isomorphically and looks the value up by service name; importing this package's `src/**` is forbidden, and no special-case member is added to the service surface for a particular consumer.

The service surface is a thin forwarder of `SshEngine`, its members are fixed to `apiVersion`, `hosts.list()`, `hosts.find(alias)`, `exec`, `upload`, `download`: it copies no engine logic and adds no streaming, directory tree, terminal, tunnel or cluster members. A new engine capability first goes into the engine and is then forwarded by the service surface.

The service surface hands out no secrets: `hosts.*` only gives the fields already public in `SshHostSummary`, the `proxyCommand` text is projected away (the same rule as `ssh_list`), and passwords, passphrases, private key paths and agent paths never appear; `tests/service.test.ts` pins this down field by field. Adding a field to `SshHostSummary` amounts to changing the service surface: that assertion is updated in the same batch, after confirming that the new field is not a secret.

The publication timing follows the master switch: in `sync()` it is provided with `ctx.provide` in the same batch as the other surfaces and withdrawn in the same batch, so disabling or uninstalling releases the inject scope of the dependants. It is not changed to an unconditional provision and does not stay resident by bypassing `sync()`.

## Panel and Terminal Sessions

The client half registers a native middle-column panel through the official slots: `native-panel.tsx` contributes a row to the shell's own panel list (`sidebar.panellist`) and a page to the layout's keyed `main` slot, and it drives `ctx.layout.selectPanel` — the same shape as the task board and the Skill Center, with the row box, label, highlight and collapse rail owned by the shell, and this package no longer takes over the middle column via DOM.

The tab, the "Connect" request of the hosts page and the terminal session id live in `panel/controller.ts`: the layout only mounts the page while the panel is selected, and the component's local state would be lost on a panel switch.

PTY sessions belong to the Host (`src/engine/terminal-sessions.ts`): a session lives by id, unmounting the view only detaches, remounting reattaches by id and replays the scrollback buffer; only an explicit `close` frame, the expiry of the grace period after the remote side exits, or idle reclaim ends the session. The route layer only does connection admission or the loopback fence and the socket wiring, and the session table is disposed together with the route unregistration.

Multiple terminal tabs are supported (#1950): the tab and its state (alias, host session id, status, pending 2FA, close failure) all live in `panel/controller.ts`, the view keeps only one xterm, and switching tabs is rebinding that single terminal rather than stacking terminals. Switching away from an already ready tab only detaches, switching back attaches by sessionId and replays.

The view never detaches before ready: there is no sessionId to reconnect with at that point, and dropping the socket would leave the connecting session on the Host as an unclaimed orphan PTY (the defect of the reference implementation). The connection is handed to the controller's `adoptTerminalLink`, and after the id is obtained it detaches or closes according to the intent; `reclaimTerminalLink` lets a tab that switches back reuse the same connection without opening a second PTY.

The intent is read fresh at ready time: the onReady of `adoptTerminalLink` reads the intent from the registry entry of that moment and does not reuse the value from the adoption closure; when closing a tab that is still connecting, `closeTerminalTab` changes the intent to close (instead of dropping the registry entry), otherwise after ready it would still detach and leave an ownerless PTY. A socket whose tab no longer exists in the view and that is not ready is likewise covered by close.

No output is lost during adoption: during the adoption `onOutput` writes into the retained screen of that tab, and when the socket is taken back the existing content is drawn first and writing continues; every binding (new, switch back, repaint after exit) first clears the screen according to "this screen currently belongs to a different tab", otherwise the output crosses tabs.

2FA answers are isolated per tab: the challenge and the answers (`authPrompt` / `authAnswers`) are both stored in the tab record, a background challenge must not clear the current input, and a submission only sends the current tab's own answer; the view holds no answer state.

A remote exit only clears the sessionId: the tab, the position and the last screen of output are kept, the tab must not be deleted, and a placeholder must not cover the screen; the terminal area only shows the placeholder when there is no tab at all.

Closing a background tab goes through `api.closeTerminalSession`: after a brief attach it sends a `close` frame, and no new HTTP route is added. The decision is "whether the session is no longer running": the frame landing on an already OPEN socket, or the Host answering `exit` (an unknown id answers `terminal session expired`), both count as closed; a socket error, closing before opening, or no conclusion within the bounded wait (5s by default) counts as unproven, the tab and the sessionId are kept and `closeError` is reported, and claiming it is closed is forbidden. Only one close attempt is allowed per tab at a time (in-flight deduplication); the recovery semantics are "retry" or "switch that tab to the foreground and close it through its own socket", and a stale `closeError` is cleared on ready, exit or fail — it is never silently removed just because it could not be closed.

The terminal socket uses the Host announced by the shell (`terminalSocketUrl` in `src/client/api.ts`): the pages delivered by the app (the desktop `dsh-app://app/`) cannot upgrade the socket on their own scheme, but the shell already announces the Host authority it owns through the official hook `__DSH_TRANSPORT__.streamBaseUrl` and rewrites that Host's handshake, so on such a page that address is dialed instead (only when it is a resolvable http(s) origin with no userinfo and a non-empty authority). A web page always resolves by its own origin — the remote channel grants `ownsHost` to paired LAN pages, and those pages must stay inside the gated channel. On the host side the decision is still made by connection admission or the loopback fence, and a remote page cannot bypass it on its own. The decision and the superseded older approach are in [the note](../../../.agents/notes/implemented/bug-fix/2026-10-02-ssh-terminal-dials-shell-owned-host.md).
