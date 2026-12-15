# Agent Note: A live review is watched like work, can be stopped by the operator, and leaves a report on the card

Status: implemented

## Problem

A card whose automatic reviewer is reading the work sat in the Review column marked "under review" and said nothing else. The operator could not tell whether the reviewer model was still working, had gone quiet, or was stuck repeating itself: the card's session mark followed the run that had finished long ago, not the reviewer session the board had opened, so the live window of the board never reached the one session that was actually alive. And there was no way out: a review the operator wanted ended could not be ended, and after a review concluded the card carried only its latest verdict — no record of when each round happened or what it said. The board review contract before this note ([the automatic review](2026-12-10-task-board-automatic-review.md), [the review levels](2026-12-11-card-review-levels.md)) defined the verdict but not its visibility while running, its interruptibility, or its history.

## Decision

Three pieces, one per complaint:

**A live review makes the card a card at work.** While `reviewVerdictOf(task)` is open (`reviewIsLive`: `pending` or `recorded`), the card's session mark (`TaskCard`) follows `verdict.sessionId` — the reviewer session — instead of the latest execution's session, and the hint's live window (see [session-hint.md](../../../../packages/dsh-tasks-flow/docs/features/session-hint.md) and [card-phase-interface.md](../../../../packages/dsh-tasks-flow/docs/features/card-phase-interface.md)) opens from it. The mark carries `data-live="review"` so the state is machine-readable. When the verdict concludes the mark falls back to the run's session, exactly as before.

**The operator can stop a review round.** A new wire action `stop-review` carries only the `taskId`; the rule `applyStopReview` (`src/core/use-cases/task-phase.ts`) closes the round with a new verdict status `stopped` — concluded, like `crashed`, but named separately because a person chose it. The card stays in Review for a human; the pipeline stays blocked; the reconcile after a host restart does not resurrect the round, because `stopped` passes `reviewIsConcluded`. `applyReviewStop` (`src/host-service.ts`) writes the verdict through the ledger FIRST, then drops its in-memory review state, then best-effort cancels the reviewer session (`runner.cancelSession`); a refusal leaves the review running, and a verdict the reviewer delivers afterwards cannot overwrite the stop because the poll skips concluded same-round verdicts and `recordReviewVerdict` no longer finds the session. Stopping a `recorded` verdict before it applies voids it. A concluded or absent review refuses the stop; a running card refuses confirmation-style actions as everywhere.

**Every concluded round stays on the card, and the card shows them.** `TaskRecord.reviewHistory` (oldest first, capped at `MAX_REVIEW_HISTORY` = 8 by `appendReviewHistory`, normalized on load by `normalizeReviewHistory`, merged by `mergeReviewHistory` on the `round|status|reviewedAt` key) receives each concluded verdict — automatic or human (`approve-phase` records "approved by the operator") — in the same ledger write as the verdict itself (`setReviewVerdict` in `src/host-ledger.ts`). The detail panel grows a Review section (`ReviewSection`, `data-dsh-part="review-report"`) naming the live round, offering "Open the review session" and "Stop the review", and showing the closed rounds newest first, each as its own folded row; a card whose verdict predates the history falls back to showing that verdict alone.

**Every concluded round folds into one row wearing the verdict's colour, exactly like the test report above it.** The rounds are folded rows (`FoldSection`), not a flat list: the closed row names the outcome and the round number, the summary carries the time, and the reviewer's reason and its findings wait inside the open row. Two rounds are two rows, so a card that went back for rework and came back says so. The row wears the verdict it folds — green for `approved`, red for `rejected` — through the map `REVIEW_TONE` (`src/client/board/card-view.ts`); every other concluded status stays neutral, because `reformat` and `evidence` return the REPORT rather than the work and `silent`, `crashed`, `stopped` and `unisolated` judged nothing, so a round that decided nothing is not a red review. The colour map mirrors the one the test report uses (see [the project verification note](2026-12-10-task-board-project-verification.md)).

## Alternatives considered

**Reusing `crashed` with a reason string for the stop.** Rejected: the two facts mean different things to the operator (the machine broke, versus I intervened), drive the same pipeline consequences, and deserve separate labels; conflating them makes history unreadable and tempts a future "retry crashed reviews" rule to retry a human decision.

**Cancelling the session before writing the verdict.** Rejected: cancellation is best-effort and can fail or lag; if it threw first, the round would stay live with a dead session, which is the silence this note removes. The ledger write first guarantees the stop is durable even when the cancel is lost; the roster poll still catches the death.

**Keeping the history in a separate append-only store instead of the record.** Rejected: the verdict already lives on the card, the wire projects whole records, and a second store would need its own merge, retention and archive rules for data that is bounded (8 entries) and read only with the card.

**Showing only the live round and no history.** Rejected against the card's ask: "after the review there is no report of the review" is answered by WHEN and WHAT, which only a persisted per-round list carries.

**Keeping the history as a flat list and colouring the text instead of the row.** Rejected: the card asked for the review column to behave like the test column, and the test report folds. A flat list gives every round the same weight and no colour, so a card that was sent back for rework looks exactly like a card that passed; folding gives each round its own row, its own verdict colour and a closed state that does not push the card's other sections down.

## Consequences

- `ReviewVerdictStatus` gains `stopped`; every surface that enumerates concluded statuses (verdict merge, labels, `REVIEW_OUTCOME_KEY`, both locales) was updated in the same change, and the schema version moved to 20 for the action union (the field itself needs no migration: unknown fields are dropped on read).
- A stopped round burns nothing (no auto-rework, no merge) and is not resumed after restart; reopening a review is the operator's choice — a failed round may be repeated or approved by hand ([a review that ended without a verdict](../bug-fix/2026-12-15-failed-review-waits-for-a-person.md)), and any round may be reopened by a new run or a return-to-work.
- The history is presentation and audit only: `reviewVerdictOf`, the gates and the pipeline keep reading the single live/latest verdict; nothing may branch on `reviewHistory` for control flow.
- The folded rows reuse the existing semantic anchors (`review-report`, `review-history`, `data-review-status` and the shared `form-section` anchor of `FoldSection`), so the skins contract table needed no new value and the change stayed inside this repository.
- The reviewer session becoming the card's live window means opening the window on a review card shows the reviewer's transcript, not the worker's; the pinned window keeps both reachable through the history.

## Required verification

- `tests/auto-review.spec.ts` — "an operator who stops a live review": a stopped pending round survives a late session end and a late tool verdict; stopping a recorded verdict voids its merge; a concluded round refuses the stop; the history grows with each concluded round and skips the pending approval of a human confirmation.
- `tests/card-phase-actions.spec.ts` — `applyStopReview` guards and the stopped verdict shape; `appendReviewHistory`/`normalizeReviewHistory` (dedupe, cap, junk); the ledger write-through and re-read.
- `tests/protocol.spec.ts` — `stop-review` parses with `taskId` only and rejects extra fields.
- `tests/session-window.spec.tsx` — the live review mark (`data-live="review"`) opens the reviewer session's window; a concluded verdict falls back to the plain hint.
- `tests/task-detail-panel.spec.tsx` — the Review section renders the live round with its session and stop buttons, folds every concluded round into its own row (newest first) with the verdict's colour, opens the reason on a click, falls back to the lone legacy verdict, and is absent for an unreviewed card.
- Gates: package `typecheck` (tsgo), full `vitest`, `build`, root `test:standards`, `docs:check`, `i18n:check`, `emoji:check`.
