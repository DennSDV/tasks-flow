# Agent Note: A review that ended without a verdict says so and offers two answers — repeat it, or approve the work by hand

Status: implemented

Extends [a live review is watched like work, can be stopped by the operator, and leaves a report on the card](../feature/2026-12-13-review-stop-and-report.md), which owns the round history, the `stopped` verdict and the Review section; this note takes over the state of a round that concluded WITHOUT a verdict and the two moves a person has there. The verdict vocabulary and the review pipeline stay with [the automatic review](../feature/2026-12-10-task-board-automatic-review.md), and the phase buttons stay with [the card phase interface](../../../../packages/dsh-tasks-flow/docs/features/card-phase-interface.md).

## Problem

A card whose automatic reviewer died sat in the Review column and said the thing a card says while it waits for a review to be queued: "This card waits for a review: once the review is through, the board merges its work back into the base branch." That sentence is a lie about that card. Its round had ended — with a crash, with silence, with an isolation the board could not establish, or with a stop by a person — and nothing had judged the work. The card was not waiting for a review; it was waiting for a person, and the panel offered it nothing: the generic "Approve" button was hidden (the review stage is automatic, so there is nothing for a person to confirm) and there was no other move at all. The column agreed with the panel about the failure — the tile carried "the review session crashed" — so the board knew and the operator did not.

The result was a card nobody could move: not by the board (the pipeline is blocked until a verdict exists) and not by the operator (no action existed). The only way out was a run of the card's work, which threw the review away along with the failed round's history.

## Decision

**The state of a review in the Review column is derived, not guessed.** `reviewPhaseStateOf` (`src/core/card-phase.ts`) answers one question with four answers: `queued` (the review has not opened yet — a review that did not START did not fail), `running` (`reviewIsLive`: a reviewer is reading the work, or spoke and its session has not ended), `failed` (the round concluded without a verdict) and `decided` (the reviewer spoke and the board applied its verdict). The failed set is `crashed`, `silent`, `unisolated` and `stopped` — the statuses `reviewFailedVerdict` names, and only those: a rejection, a reformat request and an evidence request are verdicts, and a card waiting for a verdict of its own is not a card waiting for a person.

**A failed review says it was not performed.** The "Current phase" block of the card detail (`PhaseSection`, `src/client/board/TaskDetail.tsx`) prints `detail.phase.reviewFailed` instead of "this card waits for a review" when the state is `failed`, and the generic "Approve" button of the phase is hidden there: it would confirm the very phase the two new buttons answer, and would read as an approval of work nobody judged.

**Two answers, and only two.** The failed state renders its own row (`data-dsh-part="review-failed-actions"`):

- **"Repeat the review"** (`retry-review`) puts the card back into the review QUEUE: the verdict becomes `pending` in the round the board's own rule gives the review that follows (`nextReviewRound`), the card stays in the Review column, and the Host opens a fresh reviewer (`startReview` with the round the card now carries). The round that failed stays in the card's history (`reviewHistory`): it happened, and a later reader must see it.
- **"Approve by hand"** (`approve-review`) writes the operator's own verdict — `approved`, reason "approved by the operator", the very wording a human confirmation of a review writes — and hands the card to the stages that follow a review: the synchronization with the base branch, the test of the branch and the merge. It travels the same road an approved review travels, because it is an approval.

Both actions are refused unless the round that failed is there: a live round is the board's own work and would be contradicted, and a decided one said everything it had to say. The rules live in `src/core/use-cases/task-phase.ts` (`applyReviewRetry`, `applyReviewApproval`), the wire actions in `TasksFlowAction` (`src/protocol.ts`), the Host routes in `src/host-service.ts` (`applyReviewRetry` writes the verdict first and only then opens the reviewer; `applyReviewApproval` writes the approval first and only then drives the stages — a card may not claim an approval the board has not acted on).

**The column and the card agree.** The failed states already carried their own column labels ("the review session crashed", "the reviewer said nothing", "the light review could not be isolated", "the review stopped"), so the tile and the window of the card say the same thing about the same card; the change adds the state the panel was missing, not a second story.

## Alternatives considered

**Treat a review that has not started as a failed review.** Rejected: the difference is the whole point of the card. A queued review has a reviewer on its way and a failed one has nobody; calling the first the second would put the two buttons on every card that waits for its first reviewer, and the "Repeat the review" button would open a second reviewer next to the first.

**Let the generic "Approve" button serve the failed state.** Rejected: it confirms the phase, and the phase here is a review nobody delivered. Its verdict would be written as a review approval — the same record the failed round left — and the operator would be signing for a diff no reviewer ever read. Two named buttons say what they do; one anonymous button cannot.

**Add a third move — send the card back to work — instead of repeating the review.** Rejected: a return to work spends a review round and reopens the work, which is a different repair for a different fault (the work was not good enough). The fault here is that nobody judged the work, and the two repairs that match it are judging it again and judging it by hand.

**Let the board retry the failed review by itself.** Rejected: the board cannot tell a crashed reviewer from a reviewer that would crash again, and an automatic retry loop over a broken deployment is a hot loop against the model provider. The choice of who retries belongs to the person in front of the board.

**Keep the failed round out of the history when it is repeated.** Rejected: the history is the audit of what happened to the card, and a repeated round that hid the first one would make a card that crashed twice look like a card that crashed once.

## Consequences

- The wire action union grows by two kinds (`retry-review`, `approve-review`); the schema version stays where it is — the union is the protocol, and the two new kinds carry no field a card does not already carry.
- `reviewPhaseStateOf` and `reviewFailed` are new reads of the card's own verdict; nothing is stored, so a card written before this change reads its state correctly from the first moment.
- The two new buttons reuse the phase buttons' own semantic anchors (`retry-review`, `approve-review` inside `review-failed-actions`), which the skins contract table does not enumerate — the sibling phase parts (`approve-phase`, `test-rework`, `test-accept`, `return-to-work`) are uncontracted too, so no cross-repository contract change was needed.
- A card whose review failed can now leave the Review column without a new run of its work: the failed round stays in the history and the card keeps its place in the audit.
- The host half changed, so the behavior reaches a running service after a DSH restart; `pnpm --filter @local/dsh-tasks-flow build` is required before any instance mounts it.

## Required verification

- `packages/dsh-tasks-flow/tests/card-phase-actions.spec.ts` — `reviewPhaseStateOf` answers `queued` / `running` / `failed` / `decided` for the four kinds of card; `applyReviewRetry` puts a failed card back into the queue and keeps the failed round in the history; `applyReviewApproval` writes the operator's verdict and moves the card towards the merge; both refuse a card whose review did not fail.
- `packages/dsh-tasks-flow/tests/card-phase-ui.spec.tsx` — the failed card says `detail.phase.reviewFailed` and shows both buttons; the queued, running and decided cards keep their own texts and show neither; the generic "Approve" button is absent in the failed state.
- `packages/dsh-tasks-flow/tests/protocol.spec.ts` — `retry-review` and `approve-review` parse with `taskId` only and reject extra fields.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` — over a real board, a repository and a scripted host: repeating a failed review opens a new reviewer and puts the card back into the review queue; approving it by hand carries the work into the base branch and closes the card; repeating a review that did not fail is refused.
- Gates: package `typecheck` (tsgo), full `vitest`, `build`, root `test:standards`, `docs:check`, `i18n:check`, `emoji:check`.
