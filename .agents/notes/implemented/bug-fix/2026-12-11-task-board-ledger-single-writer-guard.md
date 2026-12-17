# Agent Note: The ledger file has one writer, and the writer proves it before every commit

Status: implemented

## Problem

The ledger of this board is one file with one writer, and the code said so only in the lock file. Nothing at the write path checked it: `HostTaskLedger.commit()` replaced the WHOLE file with the in-memory document every time, whatever had happened to the file in the meantime.

That is harmless while exactly one Host owns the ledger, and destructive the moment a second one does. A Host that starts against a home whose lock file was left behind takes the ledger over; the previous owner, still running, keeps committing its own copy of the document. The last commit wins, and everything the other writer had written since — a recorded run result, a settled run, a whole card — is gone without a trace and without an error anywhere.

The board saw exactly that on its own card #190. The run recorded its report with `tasks_flow_report` and got `ok: true` with a result id; the card still carried the record four minutes later, read back through the tool. Then the run settled as `failed` with the code `report-missing` — the settlement read a card WITHOUT the record — and the record was gone from the ledger file afterwards. The report had been written, answered, and read back; the run was still judged as never having reported, and the operator saw an empty card after any reload of the browser.

The report tool was not at fault, and neither was the merge of whole-card writes (see [a whole-card write merges the card](../bug-fix/2026-12-10-task-board-run-results-survive-whole-card-writes.md)): that fix makes a card write keep the history the board holds, but it cannot keep what a SECOND writer overwrites in the file underneath it.

## Decision

**The commit proves that this instance is the ledger's writer, and refuses the write when it is not.** `HostTaskLedger.assertSoleWriter()` runs at the head of `commit()`, before the file is touched, and answers three questions:

- **Does the lock file still name this instance?** The lock record carries the owner's token; a takeover writes a different one. An instance whose token is no longer the one in the file does not own the ledger any more.
- **Does the file still hold the revision this instance wrote last?** The file is the truth about who wrote it last. The revision is one of the first fields of the document, so only the head of the file is read. A different revision means another writer committed, and this instance's document is stale.
- **Has this instance already lost the ledger?** A loss is final: the instance keeps its answer and refuses every later write instead of trying to win the race again.

**A refused write is loud and named.** The instance warns once (`[tasks-flow] the ledger lock belongs to another process: ...` / `[tasks-flow] the ledger file was written by another process ...`) and the write throws an error that names the reason: the lock belongs to another process, the file was written by another process, or the ledger is not this process's to write any more. The operator sees a board that stopped writing, not a board that quietly eats its own records.

**A deliberate release is not a lost ledger.** `dispose()` gives the lock back on purpose, and the board keeps settling what it has already started after that. The lock question therefore does not apply to a disposed instance; the revision question still does, because a writer that overtook the file is a writer that must not be overwritten.

## Alternatives considered

**Merge the file instead of replacing it.** Rejected: a merge of two whole documents is still a race between two processes, and it cannot recover a record that the other writer already deleted from the file. The ownership question has to be answered before the write, not after it.

**Re-read the file before every commit and take the newer side.** Rejected: the read and the write are not one atomic step, so the window between them is exactly the window the loss happens in.

**Refuse the takeover in the lock.** Rejected: the takeover exists for an owner that crashed and left its lock behind; refusing it would turn a crashed Host into a permanently dead board.

**Repair the loss on load.** Rejected: the same argument as for the merge — a record that was never written cannot be repaired into existence.

**Trust the lock and the heartbeat alone.** Rejected: the heartbeat stops renewing a lock this instance no longer owns, but it does not stop the commits — the writes continued, and they are what destroyed the data.

## Consequences

- A Host that lost the ledger stops writing and says why; it never overwrites the new owner.
- A write that a second process made is refused instead of silently replaced, so a run result, a settled run or a card cannot vanish without a trace.
- The board needs a restart to get its ledger back: the instance that lost it refuses to write for good, and the message says so.
- The lock file alone is no longer the whole ownership contract — the revision of the file is the second half, and it is what catches the takeover that happens without a lock change.
- Required verification: `packages/dsh-tasks-flow/tests/ledger-single-writer.spec.ts` runs against a real ledger file in a real directory and covers the four outcomes — the write is refused when another process took the lock over, the instance that lost the ledger refuses for good, the write is refused when another process wrote the file (and the foreign write survives), and the write goes through while the instance owns the ledger. `packages/dsh-tasks-flow/tests/workflow-run-results.spec.ts` adds the end-to-end case: a card that wrote its report keeps its run successful after a browser mirror of the card, and the record stays in the Host memory and in the file.

## Ledger schema history (v2–v21)

Migrated out of the live contract `packages/dsh-tasks-flow/docs/features/host-registry.md` during the 2026-12 contract compression, so the target keeps only current rules. The live rule stays in the contract: documents of any older generation migrate to the current schema losslessly by fields on Host start and are written back; a failed migration raises an explicit error and the original file is preserved (no silent zeroing). v2 and v3 are earlier generations with no per-version contract recorded in the source. What each later version added:

| Version | Added |
|---|---|
| v4 | `ScheduleRule.timeZone` — backfilled with the Host time zone |
| v5 | execution acceptance block — later removed |
| v6 | schedule plan view and the run-count budget |
| v7 | card attachment metadata |
| v8 | card `expectedResult` |
| v9 | tag inheritance mode `tagInheritance` |
| v10 | card run results `runResults` |
| v11 | card report requirement `reportResults` |
| v12 | test and review gates `needTest` / `needReview` |
| v13 | card `type` |
| v14 | card isolation record `isolation` |
| v15 | card relation list `relatedTaskIds` |
| v16 | immutable card `number` — on first load the Host assigns it to every card per project |
| v17 | triage `priority` — no backfill: a card without a priority stays a card without a priority |
| v18 | isolation request `isolationMode` — no backfill: a card without a request stays without one |
| v19 | `reviewLevel` — derived from the former `needReview` / `needReviewMode` pair |
| v20 | open-question `number` / `kind` / `entries` plus the card counter `questionNextNumber` — questions are numbered in order of raising and a number is never reused |
| v21 | test-result archive `testHistory` — every board-written result is archived on the card and is never erased by a status change or a new run; no backfill until the board writes the next result |

Two later repairs deliberately did not bump the schema: retiring the `failed` column migrated by value (recorded in [remove the Failed column](../simplification/2026-12-09-remove-task-board-failed-column.md)), and the project backfill changed only the invariant, not a field shape. Fields left over in older rows — `goalRun`, `skipVerification`, `verification` — are ignored and dropped on load: a row is never rejected for them, new values are not written, and the schema is not raised; the run prompt of a Feature card is zeroed by the kind rule (`withoutFeatureRunPrompts` in `src/core/task-type.ts`) the same way.
