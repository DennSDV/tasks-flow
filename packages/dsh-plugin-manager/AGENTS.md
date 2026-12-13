# AGENTS.md — dsh-plugin-manager

DSH web GUI plugin dsh-plugin-manager. Package-level rules: only package-specific conventions, no repetition of the global/package-level rules from the root AGENTS.md and packages/AGENTS.md.

## Package essentials

- This package contributes one "Check for updates" block (id `family-update-check`, order 30) to the `plugins.detail.section` slot of the official "Plugins" panel and owns no settings section; the slot type is re-declared in an isomorphic `declare module`, and the host-delivered `PluginPageSubject` is a contract observation, not an import: [contracts.md](docs/contracts.md#page-surface-and-slots)
- The list-level toolbar and the bottom built-in plugins group are mounted into the official page DOM only, because the official page offers no such extension slot: [contracts.md](docs/contracts.md#page-surface-and-slots)
- The row id `ui-plugin-manager-update-check` must not overlap the official `ui-plugin-manager` row (an overlap silently drops the official page, #1794), the row `name` stays exactly `@linxin666/dsh-client-ui-plugin-manager`, and the family row id and the child path `plugin-manager` are pinned by the aggregate manifest's `familyIds:` mapping: [contracts.md](docs/contracts.md#row-identity), [dsh-web-all/AGENTS.md](../dsh-web-all/AGENTS.md)
- The built-in plugin enable/disable switch goes only through the official `setPluginEnabled` remote and the profile patch layer, follows the official manager's locks and re-reads the Loader instead of trusting the return value; no own allowlist exists: [contracts.md](docs/contracts.md#built-in-plugin-enable-and-disable)
- The bulk update policy lives in `src/core/updates.ts` and updates only third-party rows with `compatible !== false`; ignoring an update works by exact version: [contracts.md](docs/contracts.md#update-policy)
- A single update only calls the official `updateBundle` and adds the two documented guards (the bundle index restore and the single retry); a bulk update is a host-side serial run of that primitive, and a rejected row does not end the batch: [contracts.md](docs/contracts.md#update-policy), [the note](../../../.agents/notes/implemented/bug-fix/2026-10-18-plugin-manager-official-update-bundle.md)
- A resolve from the official manager is not a success: the decision is read through `nativeManagerFailure()` and the profile is re-read: [contracts.md](docs/contracts.md#update-policy), [the update-path note](../../../.agents/notes/implemented/bug-fix/2026-09-26-plugin-manager-app-owned-update-path.md)
- The restart modes are `relaunch`, `shell`, `systemd` and `manual`, decided by `planRestart` and executed by `performRestart`; the host never exits when the desktop shell declares no restart guarantee, and "restart" is never a silent failure: [contracts.md](docs/contracts.md#restart)
- The restart route is distinguished by method: `GET` reads the plan only, `POST` executes it, every other method gets 405: [contracts.md](docs/contracts.md#restart)
- The write channel is probed at runtime: the official `/plugin-installer` RPC when it exists, otherwise this package's loopback HTTP gateway over the official `dsh plugin` CLI; the application's own profile is updated through the official in-process `pluginManager` service: [contracts.md](docs/contracts.md#write-channels)
- A CLI that is a Node script is spawned through `process.execPath` or the `node` next to the CLI, never through its shebang: [contracts.md](docs/contracts.md#write-channels)
- All `/api/plugin-manager/*` routes pass the `isLoopbackRequest` gate, the set-enabled write goes through backup + tmp + rename, and the directories keep their partition (`src/index.ts`, `src/host/`, `src/client/`, `src/core/`): [contracts.md](docs/contracts.md#gateway-directories-and-profile-resolution)
- `resolveProfile()` reads the explicit `--profile`, the published profile context, the argv start directory, `DSH_PROFILE`, the `web` subcommand and the desktop's persisted choice, treats published facts as foreign input and never guesses a profile: [contracts.md](docs/contracts.md#gateway-directories-and-profile-resolution), [the Agent Note](../../../.agents/notes/implemented/bug-fix/2026-09-26-plugin-manager-desktop-launch-profile.md)
- The capabilities removed together with the "Plugin management" tab are not brought back as client UI; the host-side conflict / notice ledgers stay observable facts: [contracts.md](docs/contracts.md#page-surface-and-slots)
- The shared file copies `src/mount-once.ts`, `src/host/loopback.ts`, `src/host/dsh-home.ts` and `src/client/body-mutations.ts` are generated and never hand-edited: [contracts.md](docs/contracts.md#shared-file-copies)

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-client-ui-plugin-manager typecheck
pnpm --filter @linxin666/dsh-client-ui-plugin-manager test
pnpm --filter @linxin666/dsh-client-ui-plugin-manager build
```
