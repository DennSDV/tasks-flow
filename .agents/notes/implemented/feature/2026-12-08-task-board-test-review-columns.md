# Agent Note: The board gains a Test column and a Review column

Status: implemented

## Problem

The board's workflow had five columns: Backlog, To Do, Running, Done, Failed. A card was planned, then it was running, then it was finished — or it had failed. There was no place to put a card whose implementation was done but which still had to be *tested* or *reviewed* before anyone could call it finished. A team with a test or review step had to fake one: keep the card in Running (which lies — no session is running), or leave it in To Do (which loses the fact that the work exists and only awaits a check), or declare it Done and reopen it later.

The obvious place to put such a stage was the status vocabulary itself, and that is where it belongs — but the vocabulary is closed, shared, and load-bearing. Every gate that reads a status reads it as a statement about who owns the card: the ledger refuses to move a card the runner is executing, the runner settles a finished run into Done, the archive refuses to take a card with an open execution, the parent-card dispatch asks whether a descendant is outstanding, the label cleanup asks whether a card is settled. Adding two columns therefore had to keep every one of those readings intact.

## Decision

**The board's columns are Backlog, To Do, Running, Test, Review and Done, and the two new ones are ordinary hand-movable stages.** (The failed column that also stood on the board is gone: see [Remove the Failed column from the task board](../../simplification/2026-12-09-remove-task-board-failed-column.md).)

**The column set has one home.** `COLUMNS` in `src/core/tasks.ts` is the single list of the board's columns in display order, and `TaskStatus` is the closed union behind it. The two new members sit between Running and Done — the order the work actually happens in — so the board reads left to right as the card travels: planned, to do, running, tested, reviewed, done. `ALL_STATUSES`, `MANUAL_STATUSES` and `ARCHIVABLE_STATUSES` carry the same two members, so the wire gate (`protocol.ts`), the load repair (`core/store.ts`), the manual-move menu and the archive gate all know them without a second list to keep in step.

**The runner's own workflow is unchanged.** A run still opens by parking the card in Running and still settles into Done; a scheduled card still returns to To Do after a successful run. Test and Review are *not* settlement targets: the runner never writes them on its own, and a card that was run and settled stays settled. The new columns are places the operator (or an agent) puts a card by hand, exactly like Backlog and To Do — the settled columns keep their meaning as "a run said so". A card may also *declare* that it needs these stages and let the board move it there: see [the card gains a test gate and a review gate](2026-12-08-task-board-test-review-gates.md), which adds that declaration on top of these columns and does not change what this note decides. *(The runner does write Test and Review on its own now: a card's column is derived from its phase — see [the card column is derived from the card's phase](2026-12-09-card-column-from-phase.md).)*

**A move into a new column writes the column only.** The manual move is the same operation as before: it changes the column and never fabricates an execution record. A card in Test therefore declares that the work was implemented and now waits for a test — the same declaration shape as Done declaring work that finished outside a tracked run. The card's own run history stays the truth about what ran.

**The two columns are visible like every other column.** The board header's Columns picker lists them with their card counts, the column header offers the same density switch and the same source grouping, the detail view's move menu offers them, and a card can be dropped on them. The picker, the density choice and the source groups all read the column list from `COLUMNS`, so the new columns need no separate wiring.

**The agent tool surface knows them too.** `tasks_flow_manage` gains `move-test` and `move-review` alongside the existing `move-*` actions, `tasks_flow_list` accepts the two columns in its `status` filter, and the board summary counts them. The tool surface writes the same column a drag would write, so a model and an operator move a card the same way.

**Nothing about the ledger's format changed.** The two columns are values of the existing `status` field, so no schema bump and no migration are needed: an existing ledger loads unchanged, and a ledger written before this change still loads unchanged. A hand-edited status that names an unknown column is repaired to To Do by the existing load repair.

## Alternatives considered

**Make Test and Review not columns but tags.** Rejected: a tag does not order the board, does not appear as a column, and cannot be the target of a drag or the endpoint of a move. The request was for columns, and the board's whole vocabulary of "where is this card" is the status. Tags also carry a different promise — they filter and prompt, they do not move the card — so a card tagged `test` would still sit in Running.

**Make the runner settle a finished run into Test or Review.** Rejected: a run that ends is a run that finished, and the settled columns say so. Making the runner write "implemented" instead of "done" would mean the board's own verdict about a run no longer reads as a verdict, and a card whose tests failed would still be sitting in a column that claims it is merely waiting for a check. The two new columns are for work the *runner* did not finish — the checks that follow it.

**Give the two columns a different kind of ownership, like Running's.** Rejected: Running belongs to the runner because a card there has an open execution and the board must not let it be moved or edited. Test and Review have no session, no open execution, and no special rights; treating them as a second "owned" column would mean the run lock, the edit gate and the archive gate would all have to learn a second meaning of ownership for no benefit. They are plain hand-movable columns.

**Hide the two new columns behind the column picker instead of painting them.** Rejected: the operator asked for two more columns in the main workflow, not for two more columns that have to be switched on. The picker already answers "this workflow does not use this column" for every column; the two new ones are painted by default like the rest, and an operator who does not want them takes them off the board in one click.

**Keep the board at five columns and let Test and Review replace To Do.** Rejected: To Do is where work waits to be started, and it is the column the board returns a scheduled card to after every successful run. Replacing it would break the schedule loop, and the two stages are additional steps, not a renaming of an existing one.

## Consequences

- The board paints six columns, and a card can be parked in Test or Review by drag, by the detail view's move menu, or by the agent tool surface's `move-test` / `move-review`.
- The workflow logic is untouched: the runner still settles into Done, a scheduled card still returns to To Do, the run lock still refuses to move a card with an open execution, and the parent-card dispatch still treats a card outside Done as outstanding.
- The column vocabulary grew, so the board's own width grew: the picker lists six rows, and the detail view's move menu lists six entries.
- Every status list in the codebase grew by the same two members, and the list that could drift — the status union, the display order, the manual-move set and the archive set — still lives in one module.
- No ledger migration: the two columns are values of the existing field, so old ledgers and new ones read the same way.
- The copy grew by eight locale keys (two column titles and two move labels) in each of `zh`, `en` and `ru`.

## Required verification

- `packages/dsh-tasks-flow/tests/test-review-columns.spec.tsx` pins the column set and its order, the manual-move rules for the two new columns, the Host ledger writing a card into them, the wire gate accepting them and refusing an unknown column, the persisted ledger round trip, the board window painting them with their titles and counts, a drop onto either of them, the picker listing them, and the copy in every shipped language.
- `packages/dsh-tasks-flow/tests/column-visibility.spec.tsx` keeps pinning the picker's view of the board's columns, now that the board has six of them.
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` pins the `move-test` and `move-review` actions: the card reports the new column and holds no execution record.
- `packages/dsh-tasks-flow/tests/task-detail-panel.spec.tsx` keeps pinning the move menu, now with the two new entries.
