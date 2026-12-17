# Agent Note: Code navigation goes through the knowledge graph, and the graph is refreshed after a change batch

Status: implemented

## Problem

The workspace mounts a Graphify knowledge graph for this repository (42 629 nodes, 83 305 edges, 2 152 communities at the 2026-12-16 measurement; the live numbers live in `graphify-out/GRAPH_REPORT.md`), and a measured query through it costs about 1.6k tokens against a corpus of roughly 2.66M tokens, a reduction of more than two orders of magnitude. The navigation instructions did not survive contact with a session anyway.

The rule that pointed at navigation named a tool set that does not exist in this profile: `query`, `explore`, `node`, `impact`, `affected` (CodeGraph). The mounted plugin is `dsh-graphify`, and its tools are named `query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `god_nodes`, `get_community`, `get_pr_impact` and `list_prs`. A session that followed the rule literally had no tool to call, so it fell back to search. The plugin's own injected prompt was advisory in the same way: it offered `query_graph` for high-level discovery and listed the file-first principles without ever requiring the graph, so "use the graph when useful" was satisfied by a session that never touched it. The cost of that silence is the full corpus per query, not a few tokens.

Two further gaps sat outside the prompt. Nothing told a session that a graph carrying a stale notice must not be quoted as fact, and nothing told it that the graph goes out of date after its own edits, so a stale graph answered with confident wrong edges. Nothing stopped the LLM stages of the Graphify CLI (`label`, `extract --mode deep`) either, which spend tokens and buy nothing here.

A third gap appeared only after the rule was in force. A session that made the mandatory `query_graph` call still did its discovery with search and file reads: the broad BFS answer was cut off at the token budget (58 of 1 822 nodes shown), it never named the symbol that had to change, and the session fell back to grep and to fourteen reads of a 248 KB source file. The mandatory call was satisfied; the navigation was not.

## Decision

Navigation in this repository goes through the knowledge graph, and the graph is refreshed once per change batch.

- **The rule and the procedure each have one home.** The one-line rule sits in the Development Workflow section of the root [AGENTS.md](../../../../AGENTS.md); [dsh-web-agent-coding](../../../skills/dsh-web-agent-coding/SKILL.md) owns the procedure, because the root file already assigns navigation to that skill.
- **The procedure names the real tools.** The skill lists the mounted `dsh-graphify` tools by their actual names and states that a session which greps or lists files before asking the graph has violated the skill. Documentation-only work needs no graph query.
- **A broad query is the start of navigation, not navigation itself.** After `query_graph` returns, the session descends to the concrete symbols with `get_node` (exact symbol), `get_neighbors` (callers, callees, dependencies) and `shortest_path` (a path between two modules), and only then reads the files the graph points to. An answer cut off by the token budget does not count as navigation: when the graph can name the symbol, the session does not search for it again.
- **The graph is an index, not an authority.** Every claim is confirmed by reading the source file; a reply carrying a "Graph may be stale" notice means the files win over the edges.
- **A change batch ends with a refresh.** After its own code changes a session runs `graphify update .` once, at the end of the batch. The command is AST-only, costs no LLM tokens, and takes about 100 seconds for this repository; the refresh is not repeated per edit.
- **The LLM stages stay out.** `graphify label` and `graphify extract --mode deep` are forbidden: they call an LLM and spend tokens with no gain. `label` only writes human-readable community names over the clusters the structural pipeline already produced.

The same mandatory rule was also written into the injected prompt of the installed `dsh-graphify` plugin. That wording did not stay there: it was a local patch of a globally registered section, so it reached every session on the machine. The board now carries the wording itself and only its own runs read it — see [the extended guidance reaches the board's runs only](../bug-fix/2026-12-17-extended-graphify-guidance-reaches-the-board-runs-only.md).

## Measured cost

Two card runs of 2026-12-16 were measured against the rule, from their own session logs:

| | card #305 | card #308 |
| --- | --- | --- |
| `query_graph` | 1 call, about 1 677 tokens | 1 call, about 1 637 tokens |
| other graph calls | about 2 495 tokens spent probing for a way to refresh the graph | none |
| `read` + `grep` + `glob` | 26 calls, about 31 337 tokens | 120 calls, about 160 075 tokens |
| discovery phase before the first edit | not measured | 41 calls, about 35 927 tokens |
| `graphify update .` | not run, the CLI was absent | exit 0, 41 seconds of wall clock, 0 LLM tokens |

The mandatory graph call is 0.8 % of the tool output of card #308 and about 0.4 % of its fresh input tokens, so the call is cheap insurance and not the cost centre. The cost centre in that run was repeated reading of a large source file: 122k tokens of `read` across 76 calls, of which the 248 KB `host-service.ts` was read fourteen times.

The saving was not collected, though. The broad query of card #308 named the test file but not the symbol to change (`applyReviewVerdict`, `phaseColumn`, `driveStages` — zero mentions), and the session then searched for it. A targeted `get_node` on the symbol the broad answer surfaced would have cost a fraction of the reads that replaced it.

## Alternatives considered

**Keep the advisory wording and rely on the model to prefer the graph.** Rejected: it was already tried and a session was observed reading files without touching the graph. Advisory wording that the model may skip cannot enforce a tool-call policy; only an explicit "you MUST" plus a statement that skipping it is a failure can.

**Describe the graph in the prompt (its size, its token saving, its files) and ask for its use.** Rejected: the description is not the requirement. A description competes for attention with the rest of the prompt and gives the model a reason to treat the graph as optional context; the requirement names the action, the tool and the consequence of skipping it.

**Turn on `freshness.mode: auto` so the plugin refreshes the graph before a query.** Rejected: the update is a full AST pass over roughly 2 269 files, about 98 seconds even when nothing changed, so it would add that delay to every navigation query after any edit. One refresh at the end of a batch costs the same once.

**Keep the stale notice as the only freshness signal.** Rejected: the notice tells a session that the graph is behind but not that it must then read the files instead of quoting the edges, and it says nothing about refreshing the graph after the session's own edits.

**Let the graph replace the file reads entirely.** Rejected: the graph is derived from the code, so it is never the authority; the source files remain the single source of truth and the graph is the index that finds them.

**Accept one broad `query_graph` call as the whole navigation step.** Rejected: measured on card #308 — the broad answer was cut at the token budget (58 of 1 822 nodes shown), it named the test file but not the symbol that had to change, and the session fell back to search and to fourteen reads of the largest source file in the package. A call that satisfies the rule without answering the question is not navigation.

## Consequences

- A navigation query costs about 1.6k tokens instead of the full corpus, and the session learns the dependency structure before it opens a file.
- The mandatory graph call is cheap insurance rather than a cost centre (about 1.6k tokens against about 201k tokens of tool output in the same run); the cost centre in a run is repeated reading of large sources, and the graph is what shortens that part when the session descends to symbols instead of stopping at the broad answer.
- A session that changes code refreshes the graph before it reports, so the next session reads edges that match the tree.
- The refresh costs zero tokens and about 41 seconds of wall clock for an incremental `graphify update .` on this repository, once per change batch rather than once per edit.
- The rule names tool names that exist in this profile; a session without the graph tools mounted falls back to source search and says so in its report.
- The plugin patch was removed: the installed copy of the plugin is back to the shipped file, and the wording the board carries lives in the repository, so it survives a reinstall of the plugin. The rule in the skill and the root file is unchanged, and the plugin-side wording is still worth an upstream pull request to the plugin repository.
- This decision changed no runtime code of the repository at the time it was written; the wording it describes is now carried by the board's own section, as the linked note records. Its gate is `pnpm docs:check` for the links, `pnpm agents:check` for the instruction sizes, and review of the three edited instruction files (this note, the root [AGENTS.md](../../../../AGENTS.md) and the coding skill).
