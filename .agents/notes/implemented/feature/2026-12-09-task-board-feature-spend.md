# Agent Note: A feature card counts the tokens of its own work and names the model that spent them

Status: implemented

## Problem

A feature card is a container: the work it holds is done by the cards inside it. Once that work is done, nobody can answer the two questions an operator actually has — *what did this cost?* and *which model solved it?*

The board already measures the tokens of its own work, but only as a day total: `src/host-spend.ts` folds the session event stream into `YYYY-MM-DD` buckets so the daily cap can refuse a run that already spent the budget. That measurement answers "how much did the board spend today", it is pruned after thirty days, and it names no model at all. Nothing in the ledger ties a run to the tokens it spent, so the card that paid for the work cannot show what it paid.

The accounting has to be scoped: only a feature has an inside to add up. A task is a leaf and a bug stands alone, so neither of them owns work that could be summed up, and both must keep the panel they always had.

## Decision

**The board's own spend ledger remembers what every session it owns spent, and which model spent it.** The ledger's file (`$DSH_HOME/tasks-flow/spend-ledger.json`) gains a `sessionTotals` map: per session, the tokens it spent and the model names its calls came from. The model name is read from the assistant message itself (`message.source.model`), not from the card's pinned route — a card may run on a different model than the one it names. A delegated subagent child is charged to the session that delegated it, because the child's tokens are the board session's work one level down: the card that opened the session is the card that paid for them. The file's shape version goes from 1 to 2; a document written before it carries no per-session totals, and the day buckets it already holds stay untouched.

**One pure module owns the addition.** `src/core/feature-spend.ts` is the single source: `aggregateFeatureSpend` walks the parent links from a feature to every card below it, adds up the tokens of the sessions those cards ran in, and collects the model names. A session two cards share is counted once, on the first card that claims it, so a feature's total is the sum of its cards' totals and never a double count. The module asks `taskTypeOf` (see [The cards of a board come in three kinds](2026-12-08-task-board-card-kinds.md)) which card is a feature, so a task and a bug have no report at all.

**The Host publishes the reports, the browser mirrors them.** The snapshot carries `featureSpend`: one report per feature card, keyed by card id, holding the total, the model names and one row per card. The Host reads the measurement through a live reader, so a board that measures nothing publishes no report and every feature reads zero. The controller mirrors the reports like the other Host-owned constants.

**The feature card shows the counter in a fold at the very top of the right column.** `src/client/board/TaskDetail.tsx` renders a `FoldSection` above everything else in the execution column: the total tokens, the models that spent them, and one row per card of the feature. The fold is closed by default and its summary carries the total, so the number is readable without opening anything. A card that is not a feature renders no such section, so the panel of a task and of a bug is byte-identical to what it was.

## Alternatives considered

**A new per-card field in the task ledger (`spentTokens`, `spentModels`), with a ledger schema bump.** Rejected: the tokens are not a card's content but a measurement of its runs, and the board's spend ledger already owns the measurement. A per-card field would freeze a number into the ledger, would have to be migrated on every schema version, and would drift from the measurement the daily cap reads.

**Count the feature's own runs only.** Rejected: the work of a feature is done by the cards inside it. A feature that never ran itself but whose three tasks ran has spent those tasks' tokens, and a counter that only saw the feature's own runs would report zero for it.

**Read the tokens out of the session transcripts when the card is opened.** Rejected: the browser has no access to the session history, so every opened card would have to ask the Host to read its sessions again — the Host measures while the run happens and keeps the answer.

**Show the counter on every card.** Rejected: a task is a leaf and a bug stands alone, so neither has an inside to add up, and the accounting is scoped to features. A per-card counter would also add a surface to every card of the board for a question only a container can answer.

**Reuse the daily buckets for the per-card numbers.** Rejected: they are a day total for the cap, they carry no model, and they are pruned after thirty days — a feature whose work happened last month would read zero.

## Consequences

- A feature card shows what it cost and which model spent it, and the number is there after a reload and after a Host restart, because the per-session totals are persisted beside the board's own ledger.
- The panel of a task and of a bug is unchanged: no fold, no row, no locale key that only a feature would read.
- The task ledger's schema did not change: no new card field, no new card status, no migration. The only format that changed is the board's own spend file (version 1 to 2), which the loader fills with empty per-session totals for a document written before the field.
- The counter follows the sessions the board owns. A run that a provider performed outside the Host (`record-external-outcome`) has no session and therefore no tokens, and reads zero.
- The measurement is the board's own: the operator's own conversation is not board work and never appears in a feature's counter.
- The fold reads the Host's last published snapshot, so the counter moves when the board's revision moves.

## Required verification

- `packages/dsh-tasks-flow/tests/feature-spend.spec.ts` pins the addition (a feature's total is its own spend plus the spend of the cards inside it, the models are named, a card that never ran reads zero, a session two cards share is counted once, a task and a bug have no report at all, the cards count at any depth), the measurement (a board session remembers its tokens and its model, a delegated child's tokens are charged to the session that delegated them, and the totals survive a restart) and the publication (the snapshot carries a report for the feature only).
- `packages/dsh-tasks-flow/tests/feature-spend-ui.spec.tsx` pins the operator's surface: the fold sits at the very top of the right column of a feature card, it names the model and the cards inside the feature when it is opened, and a task or a bug shows no counter at all.
