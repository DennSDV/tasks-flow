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
| aggregate row id | `web-ui-tasks-flow` |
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
| agent preset id | `tasks-flow-dispatcher` |
| user-visible titles | `Tasks Flow` / `Поток задач` |

The on-disk registry moves with the name: the ledger, the scheduler sidecar, and the lock that guards them move from `$DSH_HOME/task-board-sdv` to `$DSH_HOME/tasks-flow`, and the former directory is removed. The new directory keeps its own lock, so the plugin never shares the upstream board's ledger lock.

The identifiers the plugin does not own stay untouched, because they belong to other products and other people's published rows:

- the upstream board's package, row id, service, HTTP prefix, storage key and tool family (`@linxin666/dsh-client-ui-task-board`, `ui-task-board`, `/api/task-board`, `dsh.taskBoard.v1`, `task_board_*`) — the plugin coexists with that product rather than replacing it;
- the upstream aggregate's published row id `web-ui-task-board` — it belongs to the upstream aggregate, and loader row ids live in one global id space: a fork that reuses one makes the two bundles collide, the later row wins silently, and one of the two boards disappears from the plugin list. This fork therefore publishes its own aggregate row id, `web-ui-tasks-flow` (the table above);
- the family subpath `task-board` — the legacy compat export that keeps pre-#1901 profile rows resolvable; no row is mounted under it any more, and it names no id. The aggregate registers it as a retired family (`retiredPlugins`), so a stale row that names the upstream board package mounts as a silent no-op instead of a degraded import;
- the upstream section order `'task-board': 200` in the shared tool-surface table, alongside the new `'tasks-flow': 205`.

The browser storage keys are separated the same way. The upstream board's `dsh.taskBoard.v1` stays with the upstream board: this plugin neither reads nor writes it, because one browser origin has one `localStorage` namespace, and a shared key would make the two boards overwrite each other's task documents and import each other's cards into their own ledgers. The plugin's own key is `dsh.tasksFlow.v1` (`packages/dsh-tasks-flow/src/core/store.ts`), and the one-time import bookkeeping lives under `dsh.tasksFlow.v2.*` (`packages/dsh-tasks-flow/src/client/host-api.ts`).

The shared copies under `shared/` and their 113 consumer copies are generated: the shared source is edited and `scripts/sync-shared.mjs` regenerates the rest.

The board's semantic root is `data-dsh-plugin="tasks-flow"`, and the portrait adaptation layer of `packages/dsh-remote-web-ui` hides that root on a phone together with the upstream board's root: the two boards are the same kind of desktop-oriented surface, and the phone mirror carries neither.

## The separation contract

Two boards in one profile are a normal state rather than an accident, so the boundary between them is stated where a model reads it.

The model-visible surface names the board it reaches. Every one of the `tasks_flow_*` tool descriptions (the family is ten tools today — the roster and action sets are owned by `packages/dsh-tasks-flow/docs/features/model-surface.md`) opens with the board's name, its npm package and its ledger path (`Tasks Flow`, `@local/dsh-tasks-flow`, `$DSH_HOME/tasks-flow/ledger-v2.json`), and says that another board may be mounted in the same profile under its own tool family — the upstream board serves its cards with `task_board_*` — and that the two boards' cards are not reachable through each other. The board summary of `tasks_flow_list` and the result of `tasks_flow_get` carry the same three fields, so an answer names its board even when the answer is empty.

A card id the board does not own is refused by name. The refusal reads "no card with id X on the Tasks Flow board (plugin …, ledger …)", states that the board only knows the cards it owns, and says to work with such a card through the board that owns it and not to create a copy of it here. `tasks_flow_create` refuses an unknown `parentId` before it mints a card, so a subtask is created on the board that owns its parent, and its description states the rule that a foreign card is never re-created on this board.

The single source of these strings is `packages/dsh-tasks-flow/src/core/board-identity.ts`.

### Why the guard is model-visible

The Host offers no channel that attributes a session to the board that launched it: `SessionOrigin` in `dsh-session` admits only `subagent` and `side`, a session header carries no plugin marker, and `session/list` carries no board identity. A mechanical gate at the Host level therefore cannot tell "this agent is working for another board" from "this agent is working in an ordinary conversation". The enforceable layer is the identity the model reads, and the contract is asserted by tests in `packages/dsh-tasks-flow/tests/agent-tools.spec.ts`.

## Alternatives considered

**Lanes, rhythm, nodes.** Rejected: all three read as a board metaphor again, and "lanes" collides with the column metaphor the product inherited. The owner rejected any name built on the word "flow" until "tasks flow" was chosen, and the final name keeps the subject (the tasks) in front of the metaphor.

**Developer-flavored flow names (`dev_flow`, `develop_flow`, `tasks_flow`).** Rejected: the first two claim a workflow role the plugin does not own.

**Keeping the initials as a suffix.** Rejected: that is exactly the association the rename exists to remove — a reader would still file the product under the upstream board.

**Renaming the upstream identifiers too (row ids, aggregate subpath, the other board's tool family).** Rejected: those identifiers belong to the upstream product and to published rows in other people's profiles; a rename there breaks unrelated installs and is not this plugin's decision to make.

**Keeping the upstream aggregate row id `web-ui-task-board` for this fork.** Rejected by the owner on 2026-12-07, and the reason is structural rather than cosmetic: the aggregate row id is not a name the plugin owns but a slot in the loader's global id space, and the upstream aggregate publishes that slot for the upstream board. A fork that occupies it makes the two bundles collide — the later row wins silently, no error is raised, and one of the two boards vanishes from the plugin list. The fork's aggregate now mounts the board under `web-ui-tasks-flow` (`packages/dsh-web-all/aggregate.yml`, `familyIds:`), and the settings surface already resolves that id to the `tasks-flow` namespace.

**A cosmetic rename of the npm package only.** Rejected: the product would keep publishing `task_board_sdv_*` tools and a `task-board-sdv` registry directory, so the association would survive every place a user actually meets it.

**Patching the upstream board's tool descriptions.** Rejected: the upstream package is a third-party install (`@linxin666/dsh-client-ui-task-board`), not part of this repository, and a profile must keep working when that package is upgraded or absent.

**A shared board registry that both boards consult.** Rejected: it would make one board's cards visible to the other, which is exactly the coupling the separation exists to prevent. The contract runs one way: each board names itself, and neither reads the other.

**Guarding on the calling session's origin.** Rejected: no such signal exists at the Host level (see above), and a gate that guessed would either refuse legitimate card creation from an ordinary conversation or miss a foreign one.

**Guessing from the card title.** Rejected: titles are neither unique nor owned by this board, and matching on them would refuse legitimate work.

## Consequences

A profile installs the plugin with `dsh plugin --profile <name> add link:<repo>/packages/dsh-tasks-flow` and mounts one loader row with the id `ui-tasks-flow`. The model-callable tools are reachable under `tasks_flow_*` — eight at the rename, ten today after `tasks_flow_report` and `tasks_flow_review` joined; `tasks_flow_verify` existed as an eleventh tool and was removed with the acceptance subsystem ([The board runs the project's own test script](../feature/2026-12-10-task-board-project-verification.md)); nothing publishes the former names any more.

An install that already ran under the former identity keeps its board data only through the explicit directory migration; a fresh install starts with an empty ledger in `$DSH_HOME/tasks-flow`. The plugin writes its own ledger lock in that directory, so two boards — this one and the upstream one — can run side by side in the same home.

The aggregate bundle mounts this board under its own row id `web-ui-tasks-flow`, so the fork's aggregate and the upstream aggregate can be installed side by side: each board keeps its own row, its own title and its own switch. The family subpath `task-board` stays exported as the legacy compat shell that keeps pre-#1901 profile rows resolvable; it is a display label, not an id any row is mounted under. A reader who greps the package sources for the former names, for the initials, or for the old tool prefix finds nothing but the historical Agent Notes and the archived documentation, which record the former name as such.

Until this contract shipped, the two tool families carried byte-identical descriptions, so nothing in a session's prompt said which board a tool reached. A run launched by the upstream board told the agent to find its subtask card; the agent asked this board, found an empty ledger, and re-created the card here — an unlinked copy that no later tool call could find, and that left the original card without the report the run had produced. The contract removes that mechanism: the board names itself before the agent has to guess, and a card id the board does not own is refused with the board's name on it.
