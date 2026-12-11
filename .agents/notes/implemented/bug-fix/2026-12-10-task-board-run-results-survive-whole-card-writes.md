# Agent Note: A whole-card write merges the card instead of replacing it

Status: implemented

## Problem

A card's run results could be written by the model and read back — and then vanish. The tool `tasks_flow_report` answered `ok: true` with a result id, the Host memory held the record, and the ledger file on disk had no `runResults` key for that card at all. The result was there for the rest of the run and gone for the next reader.

The cause was not the write itself but the shape of every other write that touched the same card. Several paths write a WHOLE card: the Host settles a card into a new column, an extension writes its own metadata onto a card, a browser backup is imported. Each of them holds a snapshot of the card and writes that snapshot back, and a write that REPLACES the card throws away whatever the snapshot did not happen to carry. The card's own history is exactly what a stale snapshot does not carry: a result written after the snapshot was taken, an isolation record of a run the snapshot never saw. One of those paths — the browser import — also dropped the field on the way in, so a card that had results lost them even when the incoming snapshot was the only writer.

Four facts of the board made this a real defect and not a theoretical one:

1. **The write paths were four different write paths.** `saveTaskRecord` in the Host ledger replaced the row, `writeIntegration` in the extension registry wrote a card snapshot, `mergeTask` on the import path took the newer side wholesale, and `importedTask` in the wire protocol dropped `runResults` (and `isolation`) while parsing. There was no single place where "what a whole-card write does" was decided.
2. **The Host and the browser told different stories.** The Host memory held the result, the ledger file did not; a card was "with results" in the running service and "without results" in every later session.
3. **The review brief read the card, not the run.** The reviewer session got the card as the ledger held it, so the reviewer judged a diff whose own report was already gone.
4. **Nothing in the load path could repair it.** `normalizeRunResults` fixes a malformed record; it cannot bring back a record that was never written.

## Decision

**One module decides what a whole-card write does.** `src/core/task-merge.ts` holds `mergeTaskRecords(existing, incoming)` and the helpers it uses — `mergeExecutions`, `mergeRunResults`, `mergeIsolation`. Every whole-card write path goes through it, so "replace the card" is not a thing a path can do by accident:

- the incoming snapshot wins for the card's OWN fields (that is the write's intent), while a field the snapshot does not carry never erases what the board holds;
- the run results are merged BY ID: a record is kept when either side has it, the incoming side's text wins for a record both sides carry, and the order is the order the runs happened in;
- the executions are merged by id as well, so a snapshot taken before a run settled cannot drop that run;
- the isolation record is the incoming one, and the board's own when the incoming snapshot carries none;
- the number of a card is immutable: the board's own number wins.

**The whole-card write in the ledger merges.** `HostTaskLedger.saveTaskRecord` reads the card the ledger holds, merges the snapshot into it and writes the merged card. A stale snapshot that carries no `runResults` therefore cannot erase the history the board already holds, and the status write it does carry still applies.

**The import path merges too, and it carries the results in.** `mergeTask` on the import path delegates to the same merge authority (the newer side still wins for the card's own fields, and the Host still wins ties), and `importedTask` in `src/protocol.ts` now carries `runResults` through the import envelope, normalized by `parseLedger` exactly like every other stored record. A browser backup that carries the history does not lose it on the way in, and a browser backup that does not carry it cannot take the Host's history away.

**The isolation record is not imported.** It names the paths of the Host's own filesystem (the card's checkout, the base branch), and a browser document may not point the Host at a checkout or a repository of its own choosing. The card keeps the record the Host wrote for it, which the merge preserves.

**The field is absent or present, never empty.** A card without results carries no `runResults` key at all, so the merge never writes an empty history where there was none.

## Alternatives considered

**Let each write path keep its own merge rule.** Rejected: that is the defect. Four paths, four rules, and the rule that decides whether a card keeps its history was written down in none of them.

**Merge the whole card field by field, including the card's own fields.** Rejected: the snapshot's own fields ARE the write's intent — a column change must land, a prompt edit must land. Only the HISTORY is merged.

**Keep the results out of the import envelope and only merge on the Host side.** Rejected: the browser half is a mirror, and a mirror that drops a field the Host holds makes the two halves disagree. The field rides the import like the description and the prompt do.

**Import the isolation record as well.** Rejected: it names Host filesystem paths, and a browser document must not be able to make the Host believe a card's work happened in a checkout of the document's choosing. The Host's own record wins, and the merge keeps it.

**Make the merge a deep merge of nested structures.** Rejected: the two structures that matter (the run results, the executions) are lists of records with ids, and a union by id is the whole rule. A deep merge would invent semantics for fields that never needed them.

**Repair the loss in the load path.** Rejected: `normalizeRunResults` repairs a malformed record; a record that was never written cannot be repaired into existence. The loss has to stop at the write.

## Consequences

- A run result recorded on a card survives the run settlement, the merge, the review phase and a browser import: it is in the Host memory, in the ledger file on disk, in the review brief and in the tool answer.
- The board gains one shared module (`src/core/task-merge.ts`) that owns the meaning of a whole-card write; `saveTaskRecord`, the extension write path and the import path all call it.
- The browser import carries the run results, and a card whose history is only on the Host side keeps it.
- The isolation record stays the Host's own: a browser document cannot redirect where a card's work happened.
- A card without results still carries no `runResults` key: the merge never invents an empty history.
- A second loss path exists next to this one: a Host that no longer owns the ledger can overwrite the whole file under the board's feet, and no merge can keep what another writer erased. That path is owned by [the ledger single-writer guard](../bug-fix/2026-12-11-task-board-ledger-single-writer-guard.md), and this note's merge keeps the history of a card inside the ledger, not against a second writer of the file.
- Required verification: `packages/dsh-tasks-flow/tests/run-results-survival.spec.ts` covers the result after the settlement and the merge (in the Host memory, in the ledger file on disk and inside the reviewer's brief prompt), the result after the auto-review approval and the merge, the tool answer of `tasks_flow_report` and the card that holds it, the browser import without results (the Host's history and the isolation record survive), the browser import that carries the result (no duplicate), and the stale whole-card write (the history survives and the status write still applies).
