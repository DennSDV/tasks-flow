# Agent Note: The task board runs as the SDV fork with its own identity

Status: implemented

Superseded by: [the Tasks Flow identity](2026-12-07-tasks-flow-identity.md) — the fork's own identity no longer carries the author's initials; the plugin is now `@local/dsh-tasks-flow` with the loader row id `ui-tasks-flow`, the service `tasksFlow`, the seats `tasks-flow.*`, the tools `tasks_flow_*`, the HTTP prefix `/api/tasks-flow`, and the registry directory `$DSH_HOME/tasks-flow`. The coexistence decision below still stands: the board keeps a separate identity from the upstream board.

## Problem

This repository is a fork of the upstream `dsh-web` monorepo that ships a second task board alongside the upstream one instead of replacing it. The upstream board's identity is baked into every surface it owns: the npm package name `@linxin666/dsh-client-ui-task-board`, the standalone loader row id `ui-task-board`, the cordis service `taskBoard`, the seat namespace `task-board.*`, the eight model-facing tools `task_board_*`, the locale and settings namespaces, the HTTP route prefix `/api/task-board`, the on-disk ledger directory, and the prompt section `plugin:task-board`. Reusing any of those names in one profile would collide with the upstream package: loader row ids live in a global id space, cordis services are single-instance per context, and a second board would fight the first over the same ledger file.

The fork also needed its own registry coordinates, because the upstream coordinates are taken on npm and a fork cannot publish over them.

## Decision

- **The board package is `@linxin666/dsh-client-ui-task-board-sdv`.** The npm scope and the `dsh-` prefix rule still hold; the `-sdv` suffix is what makes the package installable next to the upstream board. The package directory stays `packages/dsh-task-board` — the directory name is not a published coordinate, and moving it would churn every in-repo path for no runtime gain.
- **The standalone loader row id is `ui-task-board-sdv`.** It must be unique in the loader's global id space, so the upstream spelling is not available. The aggregate row id stays `web-ui-task-board`: `packages/dsh-web-all/aggregate.yml` decouples the two through its `familyIds:` mapping (`ui-task-board-sdv` -> `web-ui-task-board`), so published aggregate rows keep their identity and old profiles need no migration.
- **The cordis service is `taskBoardSdv`.** Host and client halves each publish it under that name, and providers negotiate against the `TASK_BOARD_API_VERSION = 1` constant. A provider written against `taskBoard` therefore cannot attach to this board by accident.
- **The seat namespace is `task-board-sdv.*`.** The four provider seats are `task-board-sdv.detail.section`, `task-board-sdv.settings.section`, `task-board-sdv.card.decoration`, and `task-board-sdv.compose.section`; cross-package extensions declare these keys without value-importing the board.
- **The model-facing tools are `task_board_sdv_*`.** The eight tools keep their upstream semantics one-for-one: `task_board_sdv_list`, `task_board_sdv_get`, `task_board_sdv_create`, `task_board_sdv_update`, `task_board_sdv_set_parent`, `task_board_sdv_run`, `task_board_sdv_manage`, `task_board_sdv_schedule`.
- **The locale and settings namespaces are `task-board-sdv`.** The third-language ru dictionary in `packages/dsh-i18n` and the settings bridge allowlist both key on the fork's namespace, so a profile running both boards keeps one settings form and one locale dictionary per board.
- **The HTTP route prefix is `/api/task-board-sdv`** and the ledger lives in `$DSH_HOME/task-board-sdv/` (`ledger-v2.json`, `ledger-v2.lock`, `scheduler-v2.json`). Two boards in one profile therefore hold two independent ledgers and never contend for the single-writer lock.
- **The prompt section is `plugin:task-board-sdv`** and the tool-guidance band is order `205`, right after the upstream board's `200`, so two boards in one profile never share an announcement order.
- **The wire method names carry the fork's suffix.** The remote bridge surface calls `board.sdv.snapshot`, `board.sdv.options`, and `board.sdv.apply`, and the change topic is `board.sdv.changed`. The host capability *members* (`snapshot()`, `apply()`, `changed()`, the `*Error` values) keep their plain names: those are the board's own object API, not the wire protocol.

## Alternatives considered

- **Rename the package directory to `packages/dsh-task-board-sdv` as well.** Rejected: the directory name is not a published coordinate, and the rename would touch every in-repo path, the aggregate manifest, the sync-shared manifest, the docs table, and the coverage and shard tables for no runtime gain. The published name carries the fork's identity; that is where the distinction has to be visible.
- **Keep the upstream package name and publish a different fork version.** Rejected: npm coordinates are unique per package name, so the fork could never be installed beside the upstream board; the fork's whole point is coexistence.
- **Reuse the upstream service name `taskBoard` and separate the boards by row id alone.** Rejected: cordis services are single-instance per context, so the second registration would collide and one of the boards would fail to mount. The service name is the actual separation mechanism.
- **Rename the upstream board instead of the fork.** Rejected: the upstream coordinates belong to the upstream repository and to users who already installed them; this fork is the newcomer, so it yields the names.

## Consequences

- The upstream board and this fork can be installed in one profile: separate package, row id, service, seat namespace, tool names, locale namespace, settings namespace, HTTP prefix, ledger directory, and prompt band.
- The aggregate keeps its published row ids, so a profile written against the upstream aggregate resolves the same rows; only the package each row names changed.
- Extensions must target `taskBoardSdv` and the `task-board-sdv.*` seats to attach to this board. The upstream extension packages target `taskBoard` and `task-board.*`, so they cannot serve this fork.
- `packages/dsh-i18n` mirrors only the fork's namespace, and `packages/dsh-web-settings` resolves the fork's package name, row id, and namespace to `task-board-sdv`.

## Testing

- `packages/dsh-task-board` covers the fork's service name, seat keys, tool names, route prefix, and ledger directory in its own suites (`pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test`).
- `packages/dsh-i18n/tests/i18n-apply.spec.ts` pins the `task-board-sdv` namespace, and `packages/dsh-web-settings/tests/allowlist.spec.ts` pins the fork's alias resolution.
- `node scripts/aggregate.mjs --check` pins the aggregate row id and its `familyIds:` mapping.
