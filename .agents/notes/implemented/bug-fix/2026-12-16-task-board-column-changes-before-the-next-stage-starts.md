# Agent Note: The card leaves a column BEFORE the stage that follows it starts

Status: implemented

This note fixes the ORDER of two events on the board: the card's column changes, and the next stage starts. The order of the stages themselves — review, sync, test, merge — belongs to [a card walks fixed phases](../feature/2026-12-10-task-board-phased-card-workflow.md), the derivation of the column belongs to [the column is derived from the card's phase](../feature/2026-12-09-card-column-from-phase.md), and the review stage itself belongs to [the board reviews a card's work in a separate session](../feature/2026-12-10-task-board-automatic-review.md). This note adds the missing rule between them: a stage starts in the column of that stage.

## Problem

The automatic path approved a card's work and started the next stage in the same breath, without asking where the card now belongs.

`applyReviewVerdict` (`src/host-service.ts`) applied an approved verdict by calling `resetReviewReturns` and then `driveStages(taskId)` — the call that runs the sync, the board's own test and the merge. Nothing between the two recomputed the column. The card was therefore still standing in the Review column while its own test script ran, and it moved on only when the test concluded.

Three things were wrong with that, and only the first is visible on the board:

1. **The card said it was waiting for a review while it was being tested.** The Review column promises a reader a diff; a card in that column is judged, not tested. A card that stood there through its whole test told the operator the opposite of what the board was doing.
2. **The stage ran in the wrong context.** The test of a card is the test of the stage that follows the review: the branch is synchronized and then judged. A stage that starts in the Review column starts from the card's state as the review left it, and the column the operator sees during the test describes a stage that has already concluded.
3. **The operator's own approval did it right, and the board's did not.** The manual path — `applyApprovePhase` (`src/core/use-cases/task-phase.ts`) — computes the column with `phaseColumn` at the moment of the transition and only then calls `afterOperatorApproval` → `driveStages`. Two paths drove the same stages; one moved the card first, the other did not. The card behaved differently depending on WHO approved it, which is the worst kind of difference: the same work, the same stages, two answers.

## Decision

**The column changes first, and the stage starts second.** The approved branch of `applyReviewVerdict` (`src/host-service.ts`) calls `savePhaseStatus(taskId)` before `driveStages(taskId)`. `savePhaseStatus` is the existing settlement entry point: it recomputes the column through `settledStatus` → `phaseColumn`, closes the isolation of a done card, and emits the status changes. The card's column is therefore derived by the ONE rule that owns it — no second derivation, no hand-written column.

**The column is not stored, and the fix adds no state.** The card still carries no column of its own: the board reads the column the derivation gives it. `savePhaseStatus` writes only what the derivation says, and it is idempotent — it writes when the derived status differs and stays silent when it does not.

**The other triggers keep their semantics.** A rejection, a crash, a silence, an unisolated reviewer and a card whose returns are used up still park the card in the Review column through `markCardForReview`; that path is untouched. The rule added here is about the moment a stage BEGINS, not about where a failed stage leaves the card.

**The order is observable, and it is pinned.** The event order is review concluded → column changed → stage started. Two cases assert it: `tests/auto-review.spec.ts` reads the card while the board's own test script is held mid-run, and `tests/workflow-phase-order.spec.ts` does the same on the workflow stand. Both were red before the fix (`expected 'review' to be 'test'`) and green after it.

## Alternatives considered

**Write the column by hand at the moment of the approval.** Rejected: the column is derived, and a hand-written column is a second source of truth — the exact thing [the column is derived from the card's phase](../feature/2026-12-09-card-column-from-phase.md) exists to prevent. The next rule change would then have two places to fix, and one of them would be forgotten.

**Move the column change into `driveStages` itself.** Rejected: `driveStages` is called from five places, and the two of them that are not a phase transition (the settlement of a run and the recovery of a lost session) must not move a card into the column of a stage they are not starting. Making the column change part of the drive would silently change the other triggers, which the card's own constraint forbids.

**Let the stage start first and settle the column after it.** Rejected: that is the state this note replaces. The test would run in the Review column, and the operator would watch a card that claims to wait for a reader while the board's own script judges it.

**Recompute the column inside `runBoardTest` only.** Rejected: it would fix the visible symptom for the test and leave the same gap for the stages around it — the sync phase would still start in the Review column, and a card whose test is off would still be driven from a stale column. The rule belongs to the transition, not to one stage.

## Consequences

- A card whose automatic review is approved now stands in the Test column while its test runs, and the board's log reads as the card's own history: the review concluded, the column changed, the test started. The card is never left in the Review column by a test that has already begun.
- The approval path of the board and the approval path of the operator are now the same shape: the column is derived, and only then the stages start.
- A card whose test is off, or whose stages conclude at once, passes through the Test column briefly and lands in `done`. The operator may see the card in that column for as long as the stages take — that is the derivation speaking, not a new state.
- The host half changed (the order of the column change and the drive): the new behavior reaches the running service after the user restarts the DSH service; the client half is untouched and needs only a page reload.
- The ledger schema is unchanged: the column is still derived from the card's own state, and nothing new is stored.

## Required verification

- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` — `operator sees the card leave the review column before the board test starts`: the card reads `test` while the board's own test script is held mid-run.
- `packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` — `operator sees the card leave the review column before the board test starts`: the same order on the workflow stand, and the card reaches `done` after the released green test.
