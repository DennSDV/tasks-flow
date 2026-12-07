# Agent Note: The board dispatches under its own agent preset

Status: implemented

## Problem

A card that still carries unfinished subtasks runs as an autonomous dispatcher: the Host opens no session for those subtasks and the card's own session dispatches them with the subagent tool. That run was forced under the `liangshen` agent preset, which another package owns and declares (`packages/dsh-liangshen`). The dependency was invisible in the sources and lethal in a deployment: a profile without that package serves no `liangshen` preset, every such run failed closed with `agent preset not found: liangshen`, and a board that cannot run a card with subtasks is a board without its main feature. Two boards in one profile also shared one preset identity, so the two products could not be told apart at the preset level at all.

The board therefore needs an agent preset of its own: an identity it owns, a prompt it owns, a composition it owns, and a failure that stays inside the board instead of pointing at somebody else's package.

## Decision

- **The preset identity is `tasks-flow-dispatcher`, declared by this board.** `TASKS_FLOW_PRESET_ID` in `packages/dsh-tasks-flow/src/core/subtask.ts` is the one source of that identity, and the forced preset of a card with unfinished descendants is read from it (`src/host-service.ts`). No other board's preset id appears in the sources, and the run never falls back to one: a deployment that serves the other board's preset alone still fails closed on this board's own missing preset.
- **The preset is declared in this package, in one module.** `packages/dsh-tasks-flow/src/dispatcher-preset.ts` holds the roster name and description, the persona prompt, the composition rows, and `declareDispatcherPreset`, which registers the definition with the Host's agent-preset registry through `ctx.agentPresets.register` and releases it when the row unloads. The host half calls it from `src/index.ts`. The declaration waits for the registry through a scoped injection instead of requiring it at activation, and a registration that fails is logged rather than thrown: a board whose preset cannot be declared must still mount and still serve its cards.
- **The prompt is the board's own.** The persona prefix states that the session is this board's dispatcher, that it reads every unfinished subtask with `tasks_flow_get`, dispatches it with the subagent tool in dependency order, briefs each dispatched subtask completely (a subtask inherits the preset), writes every conclusion back with `tasks_flow_manage({action:'record-external-outcome'})`, and never waits for a human answer.
- **The composition names only official packages.** The rows are `persona`, `agent-instructions`, `time-context`, the file and shell tools, `todo`, `web`, a compaction group, and a delegation group carrying the subagent tools. The registry mounts a preset's rows under the Host installation's resolution base, so a bare `@deepseek-ai/*` name resolves to the Host's own package in every deployment that serves the registry. The ask-user tool is deliberately absent: a dispatch may be started by a schedule, and a session that stops to ask a question nobody answers would leave the card running forever.
- **Both failure modes stay closed.** A deployment that serves no `tasks-flow-dispatcher` preset fails the run before any session exists, with the missing preset named on the card; a deployment where the preset is declared but cannot be mounted fails the same way, with the mount diagnostic. Neither path substitutes another preset.
- **The legacy Agent Teams refusal stays.** The fingerprint `LEGACY_AGENT_TEAMS_TOOL` (`spawn_teammate`) still refuses the forced run before any session exists, because that generation cannot orchestrate an unattended dispatch and would stop to await a reply. The refusal sentence now names this board's own preset.

## Alternatives considered

- **Keep using `liangshen` and declare that dependency.** Rejected: the dependency is exactly the problem. The preset belongs to a package this board does not ship, a profile may omit that package, and the board's headline feature then fails at launch with a reason that names a foreign preset. The board would also be unable to shape the dispatch prompt without patching another product's files.
- **Ship the preset as a declarative `@deepseek-ai/dsh-agent-preset` row in `cordis.patch.yml`.** Rejected as the primary mechanism: the row would have to be inserted by the profile's patch list, so the preset's presence would depend on how the package was installed, and the board could not release it when its own row unmounted. A programmatic registration next to the board's own row keeps the preset's lifetime tied to the board's lifetime.
- **Give the board its own execution model instead of a preset.** Rejected: the Host composes a session from a preset, and the forced-preset mechanism is the one the board already uses to shape a run. Owning a model instead would change what a run is, not only where its composition comes from.
- **Register the preset only when the registry is present, and let the board mount without it.** Accepted, deliberately: the registry is an optional service of the deployment, and a board that requires it at activation would refuse to mount at all. The board stays mounted and the failure lands on the card that needed the preset, which is the visible place for it.

## Consequences

The board depends on no other board's package for its main feature, and two boards in one profile run under two different preset identities. The Host's preset roster lists `tasks-flow-dispatcher` under the board's own name once the plugin row is mounted; a deployment that does not mount the row serves no such preset, and the board says so on the card instead of running under a neighbour's preset.

The preset is registered when the plugin row mounts and released when it unmounts, so a profile reload leaves no stale declaration behind: the registry refuses a duplicate id, and the board's declaration logs that refusal rather than failing. The board's own agent tools (`tasks_flow_*`) are registered by the board's own row and are available to a dispatched session through the Host's tool registry, so the dispatch prompt can name them.

The change is visible only after the Host reloads the plugin: the preset's registration and the board's row are read at mount time. A running `dsh web` keeps serving the previous composition until it is restarted.
