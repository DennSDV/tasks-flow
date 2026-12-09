# Agent Note: A feature card counts the tokens of its own work, as one total, and names the model that spent them

Status: implemented

## Problem

A feature card is a container: the work it holds is done by the cards inside it. Once that work is done, nobody can answer the two questions an operator actually has — *what did this cost?* and *which model solved it?*

The board already measures the tokens of its own work, but only as a day total: `src/host-spend.ts` folds the session event stream into `YYYY-MM-DD` buckets so the daily cap can refuse a run that already spent the budget. That measurement answers "how much did the board spend today", it is pruned after thirty days, and it names no model at all. Nothing in the ledger ties a run to the tokens it spent, so the card that paid for the work cannot show what it paid.

The accounting has to be scoped: only a feature has an inside to add up. A task is a leaf and a bug stands alone, so neither of them owns work that could be summed up, and both must keep the panel they always had.

## Decision

**The board's own spend ledger remembers what every session it owns spent, and how each model spent it.** The ledger's file (`$DSH_HOME/tasks-flow/spend-ledger.json`) carries a `sessionTotals` map: per session, the tokens it spent and the token share of every model its calls came from. The model name is read from the assistant message itself (`message.source.model`), not from the card's pinned route — a card may run on a different model than the one it names. A delegated subagent child is charged to the session that delegated it, because the child's tokens are the board session's work one level down: the card that opened the session is the card that paid for them. The file's shape version is 3: version 2 remembered per-session totals and the model names, version 3 replaces the names with the token share of each model and adds the event sequence the reading covers. A document written before the field carries no per-session totals, and the day buckets it already holds stay untouched.

**A feature has one total, split only by the model.** The operator's question is "what did this feature cost", so the panel answers with one number for the whole feature — its own runs plus the runs of every card inside it — and the only breakdown is by the model that spent the tokens. There is no per-card breakdown: the cards are an implementation detail of the feature, and a row per card answers a question nobody asked. `src/core/feature-spend.ts` is the single source: `aggregateFeatureSpend` walks the parent links from a feature to every card below it, adds up the tokens of the sessions those cards ran in, and sorts the models by their share. A session two cards share is counted once, on the first card that claims it, so a feature's total is the sum of its cards' totals and never a double count. The module asks `taskTypeOf` (see [The cards of a board come in three kinds](2026-12-08-task-board-card-kinds.md)) which card is a feature, so a task and a bug have no report at all.

**The ledger reads the sessions' own history, because a live-only ledger reads every past feature as free.** The ledger counts the events this Host process saw; a session that ran before the ledger existed produced no such event here, so a feature built earlier reads zero — the counter is not wrong, it is blind. The session's own log is the record that does not depend on which process was watching, so `src/host-spend-history.ts` reads it (`$DSH_HOME/sessions/<workspace>/<sessionId>/session*.jsonl*`, plain or zstd) and `src/host-spend-recovery.ts` drives the pass over the sessions the board's cards ran in, plus the delegated children those sessions spawned. The reading is absolute and carries the event sequence it covers, so a live event that arrives afterwards is added once and only once; a log that cannot be found, decompressed or parsed yields no reading at all, and that session stays uncounted rather than being guessed at. Only the sessions the ledger has no reading for are read, so a restart does not re-read the whole history.

**The Host publishes the reports, the browser mirrors them.** The snapshot carries `featureSpend`: one report per feature card, keyed by card id, holding the total and the per-model shares. The Host reads the measurement through a live reader, so a board that measures nothing publishes no report. The controller mirrors the reports like the other Host-owned constants, and the snapshot also carries `spendRevision`: the ledger's revision moves whenever the measurement moves, the SSE frame carries it, and a browser whose mirror disagrees re-reads the state, so a spend that happens while the board is open reaches the panel. The frames are published throttled (five seconds), so a model call does not cause a state read.

**The feature card shows the counter in a fold at the very top of the right column.** `src/client/board/TaskDetail.tsx` renders a `FoldSection` above everything else in the execution column: the total tokens and one row per model with the tokens that model spent. The fold is closed by default and its summary carries the total, so the number is readable without opening anything. Tokens that no model claimed are named apart instead of being spread over the models. A card that is not a feature renders no such section, so the panel of a task and of a bug is byte-identical to what it was.

## Alternatives considered

**A new per-card field in the task ledger (`spentTokens`, `spentModels`), with a ledger schema bump.** Rejected: the tokens are not a card's content but a measurement of its runs, and the board's spend ledger already owns the measurement. A per-card field would freeze a number into the ledger, would have to be migrated on every schema version, and would drift from the measurement the daily cap reads.

**Count the feature's own runs only.** Rejected: the work of a feature is done by the cards inside it. A feature that never ran itself but whose three tasks ran has spent those tasks' tokens, and a counter that only saw the feature's own runs would report zero for it.

**Read the tokens out of the session transcripts when the card is opened.** Rejected: the browser has no access to the session history, so every opened card would have to ask the Host to read its sessions again — the Host measures while the run happens and keeps the answer.

**Show the counter on every card.** Rejected: a task is a leaf and a bug stands alone, so neither has an inside to add up, and the accounting is scoped to features. A per-card counter would also add a surface to every card of the board for a question only a container can answer.

**Reuse the daily buckets for the per-card numbers.** Rejected: they are a day total for the cap, they carry no model, and they are pruned after thirty days — a feature whose work happened last month would read zero.

**A row per card inside the feature, next to the total.** Rejected: the operator asks what the feature cost, not how the work was divided between the cards that happened to run under it. The cards are the feature's implementation; the model split is the one division that answers a question about the work itself.

**Read the session history on every state request.** Rejected: the history is megabytes per session, and reading it again for every browser refresh would turn a measurement into a scan. The reading is taken once, kept in the ledger, and carried by the revision.

## Consequences

- A feature card shows one total and the models that spent it, and the number is there after a reload and after a Host restart, because the per-session totals are persisted beside the board's own ledger.
- A feature whose work happened before the board's spend ledger existed now reads its real cost, because the Host reads the sessions' own history once at startup.
- The panel of a task and of a bug is unchanged: no fold, no row, no locale key that only a feature would read.
- The task ledger's schema did not change: no new card field, no new card status, no migration. The only format that changed is the board's own spend file (shape version 3), which the loader fills with empty per-session totals for a document written before the field.
- The counter follows the sessions the board owns. A run that a provider performed outside the Host (`record-external-outcome`) has no session and therefore no tokens, and reads zero.
- The measurement is the board's own: the operator's own conversation is not board work and never appears in a feature's counter.
- The fold reads the Host's last published snapshot, so the counter moves when the spend's revision moves.

## Required verification

- `packages/dsh-tasks-flow/tests/feature-spend.spec.ts` pins the addition (a feature's total is its own spend plus the spend of the cards inside it, the models are named with their shares, the bigger share reads first, tokens no model claimed are named apart, a card that never ran reads zero, a session two cards share is counted once, a task and a bug have no report at all, the cards count at any depth), the measurement (a board session remembers its tokens and each model's share, a delegated child's tokens are charged to the session that delegated them, and the totals survive a restart), the recovery (a feature that ran before this Host reads as spent, a delegated child reads as the work of the session that delegated it, a live call after a recovered reading is counted once, a session with no readable history stays uncounted) and the publication (the snapshot carries a report for the feature only, with the spend's revision).
- `packages/dsh-tasks-flow/tests/feature-spend-ui.spec.tsx` pins the operator's surface: the fold sits at the very top of the right column of a feature card, it names every model with its share when it is opened, and a task or a bug shows no counter at all.
