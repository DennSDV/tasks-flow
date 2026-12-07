# Agent Note: The task board extensions leave this fork

Status: implemented

## Problem

The fork shipped four provider extensions next to its task board: `packages/dsh-task-board-github` (GitHub Issues synchronization), `packages/dsh-task-board-team` (cloud `team-hub` collaboration), `packages/dsh-task-board-ssh` (SSH execution of board cards), and `packages/dsh-task-board-remote` (the `board.sdv.v1` surface on the remote bridge). Each one was a full family package with its own npm coordinates, its own aggregate row, its own shared copies, its own ru dictionary, its own settings namespace, and its own row in the published package table.

The product this fork feeds is assembled one extension at a time, so shipping the extensions inside the fork meant shipping them twice: once from the repository and once with the product. The fork's own value is the board, and a fork that carries four provider packages carries four more surfaces to keep coherent with every board change.

## Decision

- **The four extension packages are deleted from this repository.** `packages/dsh-task-board-github`, `packages/dsh-task-board-team`, `packages/dsh-task-board-ssh`, and `packages/dsh-task-board-remote` are gone, together with their tests, their READMEs, and their shared copies.
- **The aggregate no longer mounts or depends on them.** `packages/dsh-web-all/aggregate.yml` drops their `patchFrom` entries, their `deps` entries, and their `familyIds:` overrides; `node scripts/aggregate.mjs` regenerates the aggregate's patch rows, its `dependencies`, its retired-plugin registry, and its shell metadata from that manifest. The aggregate therefore publishes the board and nothing else from this family.
- **The `task-board-github` family keeps its tombstone and gains a retired registration.** The family subpath export `@linxin666/dsh-web-all/task-board-github` stays resolvable and its `shellNotes` entry stays, so a profile written before the removal still resolves the row name instead of failing at import. The family is registered in `retiredPlugins:` with the real package name `@linxin666/dsh-client-ui-task-board-github`, so the shell treats a stale row naming that package as a silent no-op: no import, no degraded record. The other three families never had a subpath tombstone (they were mounted as direct rows) and therefore need none.
- **Every per-package reference to the removed packages is gone.** The ru dictionaries `task-board-github.ts`, `task-board-ssh.ts`, and `task-board-team.ts` and their namespace keys are deleted from `packages/dsh-i18n`; the settings bridge allowlist loses the three extension namespaces and their aliases; `scripts/i18n-audit.mjs` stops auditing the four packages; `scripts/sync-shared.mjs` stops copying shared modules into them; the coverage baseline and the test-shard weight table lose their entries; the root README pair, `docs/architecture.md`, and `docs/publish-prep.md` lose their rows.
- **The board keeps its provider contract.** The four seats `task-board-sdv.detail.section`, `task-board-sdv.settings.section`, `task-board-sdv.card.decoration`, and `task-board-sdv.compose.section` stay, as does the shared extension tool-guidance band. A future extension attaches to `taskBoardSdv` and those seats; nothing in the board changes when it arrives.

## Alternatives considered

- **Keep the extension packages in the repository but unpublished.** Rejected: an unpublished package still occupies an aggregate row, a settings namespace, a ru dictionary, and shared copies, so it costs the same maintenance as a published one while additionally drifting from the versions the product ships.
- **Keep the extensions published from this repository and skip the product delivery.** Rejected: the product assembles its extension set itself, and a package published from two places is published twice.
- **Delete the packages and their tombstones too.** Rejected: dropping the `task-board-github` subpath export would make a stale profile row throw `ERR_PACKAGE_PATH_NOT_EXPORTED` during import, which kills the whole boot group instead of one row. The tombstone plus the retired registration is the same treatment `dsh-git-graph` and `dsh-remote-web-ui` already have.
- **Move the extensions to their own repositories, like the skin center and the pet plugin.** Rejected for now: the product delivers them one at a time, so a repository per extension is a publishing surface that has no consumer yet. The decision stays reversible — the extension contract is intact and the seats are still declared.

## Consequences

- The published family package count drops from 22 to 18, and `docs/publish-prep.md` records that the four extensions are published elsewhere.
- The aggregate's committed `lib/` shrinks: the shell entry no longer emits a fault-isolation chunk per removed family row, so the five stale `shell-*.js` chunks are deleted and one new chunk replaces them.
- A profile that still names `@linxin666/dsh-web-all/task-board-github` boots with that row mounted as a no-op instead of failing.
- Adding an extension back is additive again: a new family package with its own row, its own shared copies, and its own ru dictionary, mounted by the aggregate manifest.
- The board's provider seats are unused in this fork for now; they are the seam the extensions attach to.

## Testing

- `packages/dsh-web-all/tests/retired-plugins.spec.ts` and `tests/shell-subpath.spec.ts` cover the retired registration and the surviving tombstone export.
- `packages/dsh-i18n/tests/ru-dictionaries.spec.ts` pins the reduced namespace count, and `packages/dsh-web-settings/tests/allowlist.spec.ts` pins the surviving alias set.
- Repository gates: `node scripts/aggregate.mjs --check`, `node scripts/sync-shared.mjs --check`, `pnpm docs:check`, `pnpm i18n:check`, `pnpm emoji:check`, `pnpm libs:check`, `pnpm typecheck`, `pnpm test`, and `pnpm test:scripts`.
