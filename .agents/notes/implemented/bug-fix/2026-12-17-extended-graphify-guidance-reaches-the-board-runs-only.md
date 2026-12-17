# Agent Note: The extended knowledge-graph guidance reaches the board's own runs only

Status: implemented

Refines [the mandatory knowledge-graph navigation](../process/2026-12-16-knowledge-graph-navigation-is-mandatory.md): that note owns the rule that navigation goes through the graph and that the graph is refreshed once per change batch; this one owns the audience of the wording that carries that rule into a session's system prompt. The rule itself is untouched.

## Problem

The repository mounted a knowledge graph, and the rule "navigate by the graph" had to reach the sessions that work in this repository. The way it was carried into a session was a local patch of the installed `dsh-graphify` plugin: two blocks were added to the plugin's prompt section (`### Mandatory: Query the Graph Before Reading Files` and `### Freshness and Cost`), and the section they live in is registered GLOBALLY by the plugin.

A global section reaches every session of every workspace on the machine. The measurement of the deployment's own session logs (29 logs, taken from the sessions the service wrote) showed the extended wording in 15 of them — 12 in the board's own workspace and 3 in a workspace that has nothing to do with the board (`D:\AI\FreeChat`). A conversation that never heard of the board was told which graph tools to call before it opened a file, and was told that a change batch ends with `graphify update .`.

The wording was never the plugin's own. Upstream v0.2.0, v0.2.1 and main carry the policy section without those two blocks, and the installed file differed from the shipped one by exactly those two blocks and nothing else. The plugin's own instruction was therefore correct and stayed where it was; only the local patch was wrong, and it was wrong in the worst way: it was invisible, global, and lost on every reinstall.

The board already owns channels that reach its own runs only: the run prompt (`cardLaunchInstruction`, `workReportInstruction`), the board's own prompt block, and the hooks that tell the Host which sessions the board opened (`onBoardSession`). The guidance had no such channel and needed one.

## Decision

**The board owns the extended wording and hands it to the sessions it opened.** `src/core/graphify-guidance.ts` holds the wording verbatim, the section name `plugin:tasks-flow:graphify-guidance` and the order 251 (directly after the plugin's own policy section, order 250, so the two read as one policy). The host half registers that section once, and its provider renders the text for a session of the board and an empty text for every other session.

**An empty section is not admitted at all.** The SDK's admission admits a section only when its text is non-empty, so a session outside the board reads the plugin's own policy and nothing more — no empty block, no withdrawal notice, no trace of the board's section in its system message.

**A session belongs to the board when the board opened it.** The runner tells the Host the id of every session it creates and of every session it continues (`onBoardSession`), and the board keeps those ids in memory (`BoardSessionRegistry`) and in the ledger (`HostTaskLedger.ownsSession`). The ledger half matters across a restart: a session opened before the Host restarted is still the board's own, and its guidance must not be withdrawn from a run that is already following it.

**The guidance is withdrawn when the graph is gone.** The provider renders the text only while the scope still reaches a graph tool (`query_graph`, `get_node`, `get_neighbors`, `shortest_path`), the same convention the board's own announcement follows. A registry that cannot be read is not proof that the tools are gone, so the text stays in that case.

**The plugin's own wording stays untouched.** The installed copy of the plugin was restored to the shipped file (`lib/prompt.js` of v0.2.0, byte for byte), so the plugin contributes exactly what upstream contributes. The board's section does not duplicate it and does not replace it.

## Alternatives considered

**Keep the patch and make the plugin's section session-scoped.** Rejected: the plugin is third-party and its section is global by construction. Patching it again to become scoped would replace one invisible global patch with another, and the patch would die with the next reinstall.

**Put the guidance into the run prompt (`cardLaunchInstruction` or the board's prompt block).** Rejected: the wording would then live in an operator-configurable template, where it can be edited away, and it would arrive as prompt text rather than as a system section. The card's own constraint was that the wording must not be altered, and a template is edited.

**Filter the plugin's section by session through the assembly waterfall.** Rejected: a waterfall listener sees the assembled presentation and would have to remove or rewrite the plugin's own section, which is the plugin's business and would break the plugin's contract for every deployment.

**Mark a session as the board's through session metadata.** Rejected: the SDK's `SessionHeader` has no free-form metadata field (cwd, parent session, origin, delegation depth and agent preset only), and the assembly context hands the section provider the session object, not the board's ledger. The board's own knowledge of its sessions is the only channel that exists.

**Keep an in-memory registry only.** Rejected: after a restart the registry is empty, the section would render empty for a session that had already been admitted with the text, and the SDK would then admit a withdrawal notice ("the earlier instructions no longer apply") into a board run. The ledger keeps the membership across the restart.

## Consequences

- A session of the board keeps the full guidance; a session outside the board reads the plugin's own policy and nothing else. The deployment's own sessions carry no trace of the board's section.
- The wording is unchanged and is pinned by a checksum in the test, so a run is told exactly what the runs that used to receive the guidance everywhere were told.
- The board's section is registered once and never re-registered: a settings edit has nothing to change there.
- The board's guidance and the operator's `cardLaunchInstruction` both tell the run to navigate by the graph. They are not duplicates: the first is the board's contract and cannot be edited, the second is the operator's own instruction for this deployment.
- The installed profile copy of the plugin is back to the shipped file. The change reaches the running service only after the owner restarts it; the service was not restarted by the agent.

## Required verification

- `packages/dsh-tasks-flow/tests/graphify-guidance-scope.spec.ts` pins the audience: a board session reads the guidance verbatim, a session outside the board reads nothing, an assembly without a session reads nothing, a session whose graph tools are gone reads nothing, and a session whose tool registry cannot be read keeps the guidance. It pins the wording by its checksum and pins that the section does not carry the plugin's own policy. It pins that the ledger knows the session a card run used and no other.
- The run artifacts of card #309 carry the assembly evidence: the installed SDK's own system-prompt service assembles the prompt for a board session and for a session outside the board with the plugin's own section and the board's section registered side by side. The board session is admitted with `graphify:guidance` and `plugin:tasks-flow:graphify-guidance`; the session outside the board is admitted with `graphify:guidance` only.
