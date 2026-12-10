# Agent Note: The card column is derived from the card's phase

Status: implemented

Partially supersedes [The card gains a test gate and a review gate](2026-12-08-task-board-test-review-gates.md): the two gates and their modes stay exactly as they were, but the column a card waits in is no longer decided by the first gate that applies — it is derived from the card's phase, and a manual stage keeps the card in the column of that stage until a human takes it. The column set itself is unchanged; see [the board gains a Test column and a Review column](2026-12-08-task-board-test-review-columns.md) for the columns. The order of the phases as a whole is described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md); this note owns the derivation of the column itself.

## Problem

The board derived a card's column from the gates alone: `gateColumn(task)` in `src/core/tasks.ts` returned the column of the first gate that applied, and the second gate was unreachable whenever the first one was switched on. Two checkboxes, one column — with `needTest` and `needReview` both on, the card went to Test and the review never happened at all, because the gate that was supposed to follow the test simply overrode it.

The rule had no place for the work itself. A card whose run ended on an isolated branch had a merge behind it, and the merge is what puts the work into the base branch; a card that owed a review owed it *before* that merge, because a review of work that is not in the base branch reviews the wrong tree. The board asked the gates in the wrong order and ignored the merge entirely.

The manual mode skipped the stage instead of waiting in it: a card whose review was manual settled straight into Done, so the column said the card was finished while the operator's own step had not been taken. The stage a human owns was the one stage the board did not show.

Meanwhile the board polled the session registry on the strength of the `running` column, so a card parked there by hand — a failed run being fixed, a card a person moved — kept every Host reading every persisted session every few seconds, forever, over a card that no session could decide.

## Decision

**The column is derived by one pure function.** `phaseColumn(task, mergeStatus)` in `src/core/card-phase.ts` answers the question "where does this card wait now?" from the card's own gates and the state of its merge. `phaseColumnOfTask(task)` in `src/core/tasks.ts` is the shortcut for a surface that holds the card and reads `task.isolation?.merge.status`. There is no second derivation: the settlement, the board and the tests read the same answer.

**The order of the phases is fixed: review, then merge, then test.** The rule, in the order the phases happen:

```
merge.status is 'merged' or 'no-changes'      → needTest ? 'test' : 'done'
otherwise needReview                         → 'review'
otherwise merge.status is 'conflict'/'failed' → 'review'
otherwise merge.status is 'skipped'           → 'running'
otherwise                                   → needTest ? 'test' : 'done'
```

The merge sits between the review and the test because that is where it belongs in the work: a review looks at the card's own branch, the merge puts the work into the base branch, and the test runs in the project *after* the merge, with the changes of other cards in it.

**A merge that is not through keeps the card in work.** A merge that collided or failed leaves the work on the card's branch, so the card waits in the review column with the conflict on it — the decision is a human one. A merge that was never attempted (`skipped`: a run that failed or was cancelled) leaves the work on the branch as well, so the card waits in the running column: the work is still at work.

**A manual stage waits in its column.** The mode says who takes the stage, not where the card waits: a card whose review is manual waits in the review column until a human confirms it, exactly like a card whose review is automatic. What differs is who moves the card on. The old behaviour — the manual stage being skipped and the card settling into Done — is gone: the board never claims a stage is over when nobody took it.

**The gates keep their meaning.** `needTest` and `needReview` still say whether the stage applies, and `needTestMode` / `needReviewMode` still say who takes it; an absent mode is still `manual`. They are card settings, not card content, and stay editable while a run is open.

**The settlement asks the phase, and only the phase, for the column.** `settledStatus(task, outcome)` in `src/core/tasks.ts` reads `phaseColumnOfTask(task)` on a successful outcome, so every settlement path — a Host-run execution and an outcome an outside agent reported — lands in the same column by the same rule. A card whose phase is `done` and that carries an armed schedule returns to `todo` instead of closing, because the rule is due again. A failed run moves no column at all: the card stays where it was, which for a run the runner owns is the running column.

**The roster poll no longer reads the running column.** `HostTaskLedger.runtimeView().needsSessionState` is true when the document holds an open execution and false otherwise. The running column alone never asked for the roster: a card may stand there with nothing in flight — a failed run being fixed, a card parked by hand — and no session could decide anything about it. The running column is still the card's place in the workflow; it is not a statement about a session.

## Alternatives considered

**Keep the first gate that applies and add the merge to it.** Rejected: the order of the phases is not a preference, it is the order the work happens in. A review of work that is not yet in the base branch reviews the wrong tree, and a test of work that was never merged tests nothing that will ship. The rule has to say review, then merge, then test, and it has to be one rule rather than two gates each with their own idea of what comes next.

**Let `needTest` override `needReview` as before, and add a third flag for the review.** Rejected: three flags make the operator declare the order of the workflow in the card's settings, and every pair of them would need its own rule. The order is the same for every card, so it belongs in one function.

**Have the manual mode skip the stage and settle the card.** Rejected: that was the bug. A stage the operator owns is a stage the board must show — the card waits in that column and the operator moves it on. The board claiming the card is finished while its own step is open is exactly the claim the column scheme exists to avoid.

**Keep `needsSessionState` counting the running column.** Rejected: the column says where the card waits, and a card waiting in `running` with nothing in flight asks no roster any question. Counting it kept every idle Host re-reading every persisted session every few seconds, forever, over cards that no session could move. The poll follows executions, which is what the roster can actually decide.

**Derive the column in the Host half, where the merge is known.** Rejected: the derivation would then exist twice — once in the host service and once in the ledger that settles executions — and the two could answer differently for the same card. One pure function, read by every surface, is the point.

**Make the merge status part of the card's gates.** Rejected: the merge outcome is a result the Host writes onto the card, not a setting the operator declares. Putting it in the same field as `needTest` would let the card claim a merge that never happened.

## Consequences

- A card with both gates on goes through both stages in order: the review first, the merge behind it, the test after the merge.
- A card whose review is manual waits in the review column until a human confirms it; a card whose test is manual waits in the test column.
- A card whose merge collided or failed waits in the review column with the conflict on it; a card whose merge was skipped waits in the running column.
- A card with no gates and no merge goes straight to `done`, as before.
- The gates on the wire, in the ledger and in the right column of the opened card are unchanged; only the column they lead to is different.
- The board polls the session roster only while an execution is open.
- `gateColumn` is gone; `src/core/card-phase.ts` owns the rule.

## Testing

- `packages/dsh-tasks-flow/tests/card-phase.spec.ts` pins the truth table over `needReview`, `needTest` and the merge status — every pair of them — plus the manual mode in each stage, the conflict, failure and skipped merges, and the settlement that follows from them.
- `packages/dsh-tasks-flow/tests/card-gates.spec.ts` keeps pinning the gates on the wire and in the ledger, and pins the column a settled run leaves behind under the new rule.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` pins the projection: a board with a card parked in `running` and no open execution reports `needsSessionState: false`.
- `packages/dsh-tasks-flow/tests/host-service.spec.ts` pins the Host's reaction: a card parked in `running` without an execution gets no roster read at all.
- Gates: `pnpm --filter @local/dsh-tasks-flow typecheck`, `pnpm --filter @local/dsh-tasks-flow test`, `pnpm --filter @local/dsh-tasks-flow build`, `pnpm docs:check`, `pnpm test:standards`, `pnpm i18n:check`, `pnpm emoji:check`.
