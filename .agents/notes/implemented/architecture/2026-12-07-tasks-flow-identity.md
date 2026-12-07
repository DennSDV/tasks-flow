# Agent Note: Tasks Flow identity

Status: implemented

## Problem

This repository ships a board plugin that started as a fork of the upstream task board. Every published identifier carried the fork author's initials: the npm package name, the loader row id, the cordis service, the HTTP prefix, the eight model-callable tool names, the browser storage keys, the locale and settings namespace, the panel id, the extension seats, the settings-card renderer hook, the on-disk registry directory, the system-prompt section, the proxy-token variable, and the package constant. A reader who saw those names read "a variant of that board" and reached for the upstream package instead; the product never presented itself as a thing of its own.

## Decision

The plugin is named **Tasks Flow** (`tasks_flow`), and every identifier it owns follows that name. The rename is total inside the plugin's own surface: no surviving token of the former name, of the fork author's initials, or of "board" remains in its sources.

| Surface | Identity |
| --- | --- |
| npm package | `@local/dsh-tasks-flow` |
| package directory | `packages/dsh-tasks-flow` |
| loader row id (standalone) | `ui-tasks-flow` |
| cordis service | `tasksFlow` |
| HTTP prefix | `/api/tasks-flow` |
| model-callable tools | `tasks_flow_list`, `tasks_flow_get`, `tasks_flow_create`, `tasks_flow_update`, `tasks_flow_set_parent`, `tasks_flow_run`, `tasks_flow_manage`, `tasks_flow_schedule` |
| browser storage keys | `dsh.tasksFlow.v1`, `dsh.tasksFlow.v2.hostImported`, `dsh.tasksFlow.v2.sourceId`, `dsh.tasksFlow.v2.importRequestId` |
| locale and settings namespace | `tasks-flow` |
| panel id | `tasks-flow` |
| extension seats | `tasks-flow.detail.section`, `tasks-flow.settings.section`, `tasks-flow.card.decoration`, `tasks-flow.compose.section` |
| settings-card renderer hook | `tasksFlowSettingsCard` |
| on-disk registry directory | `$DSH_HOME/tasks-flow` |
| system-prompt section | `plugin:tasks-flow`, order `205` in `PLUGIN_TOOL_SECTION_ORDERS` |
| proxy-token variable and header | `DSH_TASKS_FLOW_PROXY_TOKEN`, `x-dsh-tasks-flow-proxy-token` |
| package constant | `TASKS_FLOW_PACKAGE = '@local/dsh-tasks-flow'` |
| user-visible titles | `任务流` / `Tasks Flow` / `Поток задач` |

The on-disk registry moves with the name: the ledger, the scheduler sidecar, and the lock that guards them move from `$DSH_HOME/task-board-sdv` to `$DSH_HOME/tasks-flow`, and the former directory is removed. The new directory keeps its own lock, so the plugin never shares the upstream board's ledger lock.

The identifiers the plugin does not own stay untouched, because they belong to other products and other people's published rows:

- the upstream board's package, row id, service, HTTP prefix, storage key and tool family (`@linxin666/dsh-client-ui-task-board`, `ui-task-board`, `/api/task-board`, `dsh.taskBoard.v1`, `task_board_*`) — the plugin coexists with that product rather than replacing it;
- the aggregate bundle's published row id `web-ui-task-board` and its family subpath `task-board` — a published aggregate row id is part of old profiles' per-row overrides, so the aggregate keeps publishing the ids it always published while the standalone row uses the new `ui-tasks-flow`;
- the upstream section order `'task-board': 200` in the shared tool-surface table, alongside the new `'tasks-flow': 205`.

The shared copies under `shared/` and their 113 consumer copies are generated: the shared source is edited and `scripts/sync-shared.mjs` regenerates the rest.

The board's semantic root is `data-dsh-plugin="tasks-flow"`, and the portrait adaptation layer of `packages/dsh-remote-web-ui` hides that root on a phone together with the upstream board's root: the two boards are the same kind of desktop-oriented surface, and the phone mirror carries neither.

## Alternatives considered

**Lanes, rhythm, nodes.** Rejected: all three read as a board metaphor again, and "lanes" collides with the column metaphor the product inherited. The owner rejected any name built on the word "flow" until "tasks flow" was chosen, and the final name keeps the subject (the tasks) in front of the metaphor.

**Developer-flavored flow names (`dev_flow`, `develop_flow`, `tasks_flow`).** Rejected: the first two claim a workflow role the plugin does not own.

**Keeping the initials as a suffix.** Rejected: that is exactly the association the rename exists to remove — a reader would still file the product under the upstream board.

**Renaming the upstream identifiers too (row ids, aggregate subpath, the other board's tool family).** Rejected: those identifiers belong to the upstream product and to published rows in other people's profiles; a rename there breaks unrelated installs and is not this plugin's decision to make.

**A cosmetic rename of the npm package only.** Rejected: the product would keep publishing `task_board_sdv_*` tools and a `task-board-sdv` registry directory, so the association would survive every place a user actually meets it.

## Consequences

A profile installs the plugin with `dsh plugin --profile <name> add link:<repo>/packages/dsh-tasks-flow` and mounts one loader row with the id `ui-tasks-flow`. The eight model-callable tools are reachable under `tasks_flow_*`; nothing publishes the former names any more.

An install that already ran under the former identity keeps its board data only through the explicit directory migration; a fresh install starts with an empty ledger in `$DSH_HOME/tasks-flow`. The plugin writes its own ledger lock in that directory, so two boards — this one and the upstream one — can run side by side in the same home.

The aggregate bundle keeps publishing `web-ui-task-board` and `task-board`, so an old profile's per-row overrides still resolve; only the standalone row id and everything the plugin owns itself moved. A reader who greps the package sources for the former names, for the initials, or for the old tool prefix finds nothing but the historical Agent Notes and the archived documentation, which record the former name as such.
