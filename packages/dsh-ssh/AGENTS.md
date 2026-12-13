# AGENTS.md — dsh-ssh

The remote SSH operations plugin for the dsh Web GUI: a persistent ssh2 connection pool inside the Host process + a Web GUI host management panel / web terminal / file transfer / port forwarding / cluster execution, plus Agent tools.

## Security model (the heaviest discipline of this package)

- Host configuration lives in `~/.dsh/dsh-ssh.json` (0700 / 0600, atomic writes); the passwords and passphrases are stored in plaintext under the trust model of the ssh skill, and that path is not exposed to the model or to the logs: [contracts.md](docs/contracts.md#security-model)
- The pool disconnects after 30 minutes idle and reconnects at most 3 times, and a reconnect may replay non-idempotent commands: [contracts.md](docs/contracts.md#security-model)
- exec / cluster output is returned verbatim, so remote secrets can enter the conversation record, and transfers and executions consume real remote resources and are confirmed before the Agent uses them: [contracts.md](docs/contracts.md#security-model)
- `ssh_upload` / `ssh_download` work on arbitrary local paths with the host process privileges, the `/api/dsh-ssh/*` routes and the terminal upgrade use the connection admission with a strict loopback fallback, and tunnels listen only on `127.0.0.1`: [contracts.md](docs/contracts.md#security-model)
- The download file name is the POSIX basename of the remote path with control characters, quotes and backslashes stripped: [contracts.md](docs/contracts.md#security-model)
- `proxyCommand` runs with the host process privileges and comes only from the user's 0600 config file; the agent tools expose only whether it is configured: [contracts.md](docs/contracts.md#security-model)
- Agent forwarding is per host, off by default, and only the user grants it in the GUI; an unresolved local agent endpoint raises an error and drops the connection, and a server refusal is thrown verbatim: [contracts.md](docs/contracts.md#security-model)
- `agentPath` is not a secret and is submitted as usual; only the password and the private key path keep their old value when the field is left empty: [contracts.md](docs/contracts.md#security-model)
- The `dshSsh` service is a capability surface inside the host process, not a network surface, and it exposes no secret: [contracts.md](docs/contracts.md#host-service-dshssh)

## Managed keys

- A managed key registers a local path, an optional passphrase and a note; the existence check uses stat only, and the browser receives hasPassphrase instead of the passphrase: [contracts.md](docs/contracts.md#managed-keys)
- The persistent host shape stays auth.keyPath + passphrase, the form's managedKeyId is a transient wire field stripped by the Host, and editing or deleting a managed record rewrites neither the host nor the key file: [contracts.md](docs/contracts.md#managed-keys)

## Agent tool surface

- Six tools `ssh_list` / `ssh_exec` / `ssh_upload` / `ssh_download` / `ssh_tunnel` / `ssh_cluster`, and the GUI and the Agent share the same host configuration: [contracts.md](docs/contracts.md#agent-tool-surface)
- The Agent uses only the hosts the user configured in the GUI (or imported from `~/.ssh/config`), and an unconfigured alias is never invented: [contracts.md](docs/contracts.md#agent-tool-surface)

## Host service dshSsh (cross-plugin reuse)

- `src/service.ts` is the single source of truth of the service surface; a consumer restates it isomorphically, importing this package's `src/**` is forbidden, and no member is added for a particular consumer: [contracts.md](docs/contracts.md#host-service-dshssh)
- The surface is a thin forwarder of `SshEngine` with the members `apiVersion`, `hosts.list()`, `hosts.find(alias)`, `exec`, `upload`, `download`: [contracts.md](docs/contracts.md#host-service-dshssh)
- The surface hands out no secrets, and a new field in `SshHostSummary` updates the assertion of `tests/service.test.ts` in the same batch: [contracts.md](docs/contracts.md#host-service-dshssh)
- The publication follows the master switch: provided and withdrawn in the same `sync()` batch, never unconditionally: [contracts.md](docs/contracts.md#host-service-dshssh)

## Panel and terminal sessions

- The client half registers a native middle-column panel through the official slots (`sidebar.panellist` plus the layout's keyed `main` slot) and no longer takes over the column via DOM: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- The tab, the "Connect" request and the terminal session id live in `panel/controller.ts`, because the layout unmounts the page on a panel switch: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- PTY sessions belong to the Host: unmounting detaches, remounting reattaches by id and replays the scrollback, and only an explicit close frame, the grace period after a remote exit or idle reclaim ends a session: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- Multiple terminal tabs share one xterm and switch by rebinding it; the view never detaches before ready, the intent is read fresh at ready time, and no output is lost during the adoption: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- The 2FA answers are isolated per tab, and a remote exit only clears the sessionId without deleting the tab: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- Closing a background tab goes through `api.closeTerminalSession` with a bounded wait; an unproven close keeps the tab and reports `closeError`: [contracts.md](docs/contracts.md#panel-and-terminal-sessions)
- The terminal socket uses the Host announced by the shell through `__DSH_TRANSPORT__.streamBaseUrl`, and the host side decision stays with the connection admission or the loopback fence: [contracts.md](docs/contracts.md#panel-and-terminal-sessions), [the note](../../../.agents/notes/implemented/bug-fix/2026-10-02-ssh-terminal-dials-shell-owned-host.md)

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-ssh test   # store + engine unit tests (embedded ssh2 Server + a real sshd)
pnpm run typecheck
pnpm run build
```
