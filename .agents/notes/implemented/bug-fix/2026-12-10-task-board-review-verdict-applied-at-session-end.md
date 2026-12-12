# Agent Note: A review verdict is applied at the end of the reviewer session

Status: implemented

This note fixes WHEN the verdict of [the automatic review of a card](../feature/2026-12-10-task-board-automatic-review.md) becomes real; that note owns the review stage itself — the separate session, the structural verdict and the single rework. The shape of the verdict (`outcome`, `reason` and `findings`), the returns and their cap, and the level a review runs at belong to [a card's review runs at a level](../feature/2026-12-11-card-review-levels.md), which builds on this timing.

## Problem

The reviewer is a session whose working directory is the card's own checkout. `tasks_flow_review` applied the verdict inside the tool call: `recordReviewVerdict` called `applyReviewVerdict`, and an approval went straight into `mergeApprovedCard` → `settleCardIsolation(..., merge: true)` → `mergeCardBranch`, which for `merged` and `no-changes` removes the card's worktree and prunes it.

Four things followed from that single call site:

1. **The card claimed a review it was still having.** As soon as the reviewer pressed the button, `isolation.review.status` read `approved` and the card left the Review column — while the session that made the claim was still running, still reading files, still writing its answer.
2. **The ground was taken away from under a live reviewer.** The checkout the reviewer was reading was deleted in its own turn. Whatever it tried next — `git show`, a read of a file it had quoted — addressed a directory that no longer existed, and the session died mid-answer.
3. **The death was invisible.** The same call ran `this.reviews.delete(taskId)`, so `pollReviews` no longer knew the session and never read its outcome again: the board forgot the reviewer exactly when the reviewer became capable of failing.
4. **The verdict could not be corrected by the poll.** `pollReviews` skipped any card whose stored status was not `pending`, so the crash of a reviewer that had already spoken could never be reported at all — silence where a crash happened.

Two further gaps sat on the same path: a verdict for a round could be delivered by a session other than that round's reviewer (between rounds the card's own work session holds the tool, so the work could approve itself), and the reviewer's brief never said when its decision took effect, so a reviewer had no reason to expect that its own tool call dismantled the directory it was standing in.

## Decision

**Recording and applying are two events.** `recordReviewVerdict` records: it writes `isolation.review` with `status: 'recorded'` and a `decision` field (`approved` / `rejected`), stores the same verdict in the board's in-flight review state, and answers `recorded` — the card keeps waiting in the Review column, its branch stays unmerged, its checkout stays on disk. `pollReviews` applies: when `runner.inspect` reports that the reviewer session has ended, it calls `verdictAtSessionEnd` (`src/core/review-verdict.ts`) to turn "what was recorded, how the session ended" into the conclusion, and hands that to the existing `applyReviewVerdict`. Everything downstream — the merge, the rework, the rounds, the labels — is the code that already existed, running one step later.

**The board keeps the session until it really ends.** The entry in `this.reviews` carries `{ sessionId, round, recorded }` and is removed when the verdict is applied, not when it is spoken. `reviewInFlight()` therefore stays true across the whole life of the reviewer, including after the reviewer has answered, so the board keeps reading the roster and sees how that session ended.

**A verdict belongs to a round, and a conclusion is written once.** `verdictAtSessionEnd` takes the decision only from a `recorded` verdict of the SAME round; a session that ends without a verdict becomes `silent` when it finished cleanly and `crashed` when it did not finish. `pollReviews` skips a card whose stored verdict is already concluded (`reviewIsConcluded`), so a conclusion is not overwritten by a later poll — and an operator who settles a card under a live reviewer is not undone by the board.

**A crashed reviewer is a state, not silence.** Silence means "the reviewer looked and said nothing": it keeps the documented rejection path, one rework. A crash means "the board lost the reviewer": the card stays in the Review column with its checkout, is labelled `card.label.reviewCrashed`, and spends NO auto-rework — the card's single correction is not paid for a fault of the board. A verdict the reviewer managed to deliver before dying is applied as delivered, with `CRASHED_REVIEW_NOTE` appended to its reason so the operator sees that the session did not finish.

**Only the session the board opened as the reviewer can speak.** `recordReviewVerdict` refuses: an unknown card, a card with no review in flight, a review with no live session (the gap between rounds), an empty reason, and a second verdict for a round that already spoke. This closes the self-approval route the old code left open.

**The rule about where a card waits follows the conclusion, not the announcement.** `humanPhaseOf` (`src/core/card-phase.ts`) treats `recorded` as the board's own business — no Approve button appears while a verdict waits for its session — and reads `reviewIsConcluded` instead of a hand-written list of statuses, so client labels, the phase gate and the poll share one definition of "this review is over".

**The reviewer is told the timing.** The brief (`reviewPromptSection`) states that the board applies the verdict when the reviewer's session ends, not when the tool is called; the tool answer says the same in its message.

## Alternatives considered

**Take the teardown out of the approval path and keep the checkout until `done`.** Rejected: the removal belongs to the merge — `mergeCardBranch` prunes the worktree precisely because a merged checkout is dead weight — and the merge must happen on approval. Moving only the teardown would leave the first half of the defect untouched: the card would still announce an approval whose reviewer was still alive.

**End the reviewer session from inside the tool call.** Rejected: the reviewer's own answer is the record of what it looked at, and the board killing a session in the middle of its turn manufactures the very crash this note is about. The session ends when the model is done with it.

**Keep applying eagerly and defer only the merge.** Rejected: the two halves of the defect are one lie about the phase. Deferring the merge without deferring the status would put a card whose branch is unmerged into the Test column, which is a worse board than the dishonest one.

**Re-read the reviewer's history to learn that it crashed.** Rejected: `runner.inspect` already answers "did this session end, and how"; the defect was that the board stopped asking, not that the answer was unavailable.

**Treat a crashed review as silence and send the work back once.** Rejected: silence is a judgement about the work, a crash is a failure of the board. Spending the card's only auto-rework on the board's own fault hides the real problem from the operator and burns the correction the work might still need.

**Repair the lost verdict at boot.** Out of scope here and deferred to the reconciliation of lost phase sessions (card #115): this note only guarantees that a `recorded` verdict survives on the card WITH its `decision`, so that reconciliation has a decision to apply rather than a silence to invent. That reconciliation has since shipped: see [A card that reached a phase always gets its tester, and a lost phase session is named](2026-12-10-task-board-phase-session-recovery.md) — the boot reconciliation restores the review session together with its recorded `decision`.

## Consequences

- A verdict is visible twice: `recorded` while the reviewer lives (card in Review, merge `pending`, checkout on disk, no Approve button), then `approved` / `rejected` / `silent` / `crashed` when that session ends.
- The card's checkout now outlives the reviewer's decision and dies with the reviewer's session: nothing under a live session is removed by the board.
- A reviewer session that crashes is observed and named on the card instead of being forgotten; it does not consume the card's single auto-rework.
- `tasks_flow_review` answers `recorded` for both decisions; `approved` / `rework` / `needs-human` remain the board's internal results of applying a verdict, no longer the tool's answer.
- `isolation.review` gained an optional `decision`, and the two new statuses joined the vocabulary: the field is still additive, the ledger schema stays v18, and an old card record loads unchanged.
- A Host restart between the record and the application leaves `recorded` plus `decision` on the card, because the in-flight review map is memory only. The boot reconciliation owes such a card an application of that decision, not a `silent`.
- Two more computed labels on the card (`card.label.reviewRecorded`, `card.label.reviewCrashed`) with hints in the English dictionary and the Russian one.
- The host half changed (when a verdict is applied, what the tool answers, the crash state), so the new behavior reaches the running service only after the user restarts the DSH service; the client half (labels) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` runs the real board over a real git repository and fixes the timing: a recorded verdict moves nothing; the card's checkout exists while the reviewer lives and is gone after it ends, with the work on the base branch; the approval is carried out at the session's end; the rework is sent at the session's end and not before; a crashed session leaves the card in Review, labelled, unmerged, with its checkout and with no rework spent; a verdict delivered before a crash is applied with the crash noted; a second verdict for the same round is refused and the first decision stands; a card with a recorded verdict waits for nobody.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` covers the same contract on the round machinery (rounds, one rework, the second rejection, the silence, the refusals) and the crash of a reviewer that said nothing.
- `packages/dsh-tasks-flow/tests/workflow-harness-auto-review.spec.ts` and `packages/dsh-tasks-flow/tests/run-results-survival.spec.ts` state the merge, the reviewer's brief and the survival of the run results across the recorded phase.
