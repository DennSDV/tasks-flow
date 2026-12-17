# Agent Note: Remove the Failed column from the task board

Status: implemented

Partially supersedes [The board gains a Test column and a Review column](../feature/2026-12-08-task-board-test-review-columns.md): that note stays in the active tree as the authority for the test and review stages and for the shape of the column set; the failed column it also listed is gone.

## Problem

The board had seven columns, and one of them — Failed — carried a meaning that did not hold still. The runner put a card there when a run ended in failure, so the column said "this work failed"; a hand-move put a card there too, so the column also said "this work cannot be done"; and the board painted the two cases alike. A card in Failed looked finished, but the operator's rule is that a failed run means "the card is at work, the error will be fixed" — the work is not over. The decision "this cannot be done at all" is a human one, taken by closing the card in Done with a comment.

The column therefore mixed two different statements, and the automated one was the wrong one: it declared the work over at the moment the error appeared, while the actual repair work had not started. The board also grew a second reading of the same word: `ExecutionOutcome.failed` — the recorded verdict of a run — stayed, and it has to stay, because it is the run history's truth and the label cleanup and the gate rules read it.

## Decision

- **The board has six columns.** `TaskStatus` in `src/core/tasks.ts` is the closed union `backlog | todo | running | test | review | done`; `COLUMNS`, `ALL_STATUSES`, `MANUAL_STATUSES` and `ARCHIVABLE_STATUSES` carry the same six members, and the wire gate, the load repair, the manual-move menu and the archive gate all read them from there. The failed column is gone from the core, from the client and from the tool surface.
- **A failed run moves no column.** `RUNNER_SETTLE_STATUSES` is `['done']`, and `settledStatus` returns the card's own status for a failed outcome, so the card stays where the runner put it — `running`. The work is at work; the error is fixed in place. A card is settled only by a successful run or by a human closing it in `done`.
- **The run verdict keeps its name.** `ExecutionOutcome` still reads `succeeded | failed | cancelled`. The failure lives in the execution history, where it belongs; only the *column* is retired.
- **The agent tool surface loses `move-failed`.** `tasks_flow_manage` no longer offers a way to move a card into the retired column, and `tasks_flow_list` no longer accepts it as a status filter. The tool description says so in English, because the model reads it.
- **The copy follows.** `board.status.failed`, `status.move.failed` and `card.subtasksFailed` are removed from `zh`, `en` and `ru`, together with the failed entry in the subtask breakdown.
- **Old records migrate by value, not by schema.** The ledger's storage format does not change, so the schema stays at v18 at this change (later unrelated fields raised it again — the live contract `packages/dsh-tasks-flow/docs/features/host-registry.md` owns the current version); only the persisted value `failed` stops being legal. `normalizePersistedStatus(status, hasOpenExecution)` in `src/core/tasks.ts` reads a retired `failed` as `running` when the card still holds an open execution — the work is in flight and the error will be fixed — and as `todo` otherwise. `src/core/store.ts` applies it on the current load path, and `migrateLegacyDocument` in `src/host-ledger.ts` applies the same repair *before* the shape gate, because the retired value would fail that gate and cost the whole document.
- **A failed run does not make a card busy.** The scheduler's busy check used to refuse every card in `running`. A card whose own last run failed keeps the column but holds nothing in flight, so it is not busy: `lastRunFailed` in `src/core/tasks.ts` lets the scheduler serve its next occurrence as usual. A card parked in `running` by hand or by an outside run still blocks the scheduler, because somebody is waiting for it.

## Alternatives considered

- **Keep the column but stop the runner from writing it.** Rejected: the column would then hold only hand-moved cards, so it would still say "this work cannot be done" — the exact statement the operator reserves for a human — while the failure itself would have to live somewhere else. The board would carry a column whose only writer is the one writer who has no reason to write it.
- **Move a failed card to `todo` instead of leaving it in `running`.** Rejected: `todo` is the queue of work nobody has started, and a card whose run just failed is work in flight — its error is being fixed right now. Putting it in `todo` would make the board claim the repair had not begun, which is the same kind of lie the failed column told.
- **Keep the column as a filter or a view over the run history.** Rejected: the board already shows the run verdict — the word of the result on the card, the run count and the timeline all read `execution.result`. A second surface for the same fact is where the two meanings drifted apart in the first place.
- **Rename the column (to "Error" or "Needs Fix") instead of removing it.** Rejected: a rename keeps the automation making the statement. The operator's rule is that the *run* does not decide the work is over; only the column's *existence* makes that decision disappear.

## Consequences

- The board paints six columns, and the picker lists six with their counts.
- A failed run is visible as a failed run — in the word of the result on the card and in its history — and leaves the card in `running`, so the operator sees a card at work with a red verdict on it rather than a card in a shelf.
- The agent surface has no way to move a card into a column that does not exist; a model that asks for it gets the tool's own description saying so.
- A ledger written by an older build loads without loss: the retired value becomes `running` or `todo` and the repair is written back, so the old spelling disappears from the file on the next save.
- The scheduler serves a card whose last run failed, so a card on a cron rule is not parked forever by one bad run; a card whose run is still open, or which was parked in `running` by hand, still blocks its next occurrence.
- `ExecutionOutcome.failed` remains a legal value everywhere it was legal before, so the run history, the label cleanup and the gate rules are untouched.

## Testing

- `packages/dsh-tasks-flow/tests/task-types.spec.ts` pins the closed union and its six members.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` pins the migration: a ledger that still names the retired column loads with one card in `running` (it holds an open execution) and one in `todo`, and the repair is written back to disk.
- `packages/dsh-tasks-flow/tests/card-gates.spec.ts` and `packages/dsh-tasks-flow/tests/test-review-columns.spec.tsx` pin that a failed run leaves the card where it was and that the column set is six.
- Gates: `pnpm --filter @local/dsh-tasks-flow typecheck`, `pnpm --filter @local/dsh-tasks-flow test`, `pnpm --filter @local/dsh-tasks-flow build`, `pnpm docs:check`, `pnpm i18n:check`, `pnpm emoji:check`, `pnpm test:standards`.
