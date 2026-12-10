# Agent Note: A card that reached a phase always gets its tester, and a lost phase session is named

Status: implemented

This note closes two holes of the same kind — a phase that the board derived but never staffed — in the sequence described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](../../feature/2026-12-10-task-board-phased-card-workflow.md). It does not change what a review or a test means: those stay owned by [the automatic review](../feature/2026-12-10-task-board-automatic-review.md) and [the project verification after the merge](../feature/2026-12-10-task-board-project-verification.md).

## Problem

Two independent facts left a card sitting in the Test column with nobody watching it.

**1. A merge with nothing to bring was not a merge.** `maybeStartVerification` (`src/host-service.ts`) started the tester only when `isolation.merge.status === 'merged'`. The column rule `phaseColumn` (`src/core/card-phase.ts`) had always accepted `'no-changes'` as well: work that changed nothing is in the base branch all the same, so the card left the review column and landed in the Test column. The tester never started, so the card had no session, no verdict and no label — it was parked in a column that promises a verdict. Two halves of one rule had drifted apart, and the card paid for the drift.

**2. A Host restart forgot the phase sessions.** The reviewer and the tester sessions live in the board's memory (`this.reviews`, `this.verifications`), while the phase they belong to lives on the card. A Host that restarted came back knowing that a card waits for a verdict and not knowing WHICH session has to deliver it — and `pollVerifications` / `pollReviews` only read the sessions they were told about. The phase therefore stayed `pending` forever. On a live run this is exactly what happened: card #98 kept the tester session `session-18f79ea1` while `isolation.verification.status` stayed `pending`, and the card sat in the Test column with no label and no movement.

Both halves produced the same user-visible symptom — «карточка остановилась на тест, и непонятно то ли тесты не прошли, то ли что… всё стоит без движения» — and neither half was visible on the card, because a card with no session carries no label.

## Decision

**One rule says a merge went through, and both halves read it.** `mergeIsThrough` (`src/core/card-phase.ts`) answers the question once: a merge that brought a commit (`merged`) and a merge that had nothing to bring (`no-changes`) are both merges; a pending, conflicting, failed or skipped merge is not. `phaseColumn` uses it to derive the column, and `maybeStartVerification` uses it to decide whether the tester starts. A card in the Test column therefore always has a tester, and the two halves cannot drift apart again.

**The board reconciles its phases at boot, the way it reconciles its executions.** `reconcilePhaseSessions` (`src/host-service.ts`) runs at the very beginning of `start()`, before the poll timer is armed: for every non-archived card it restores the phase session from the phase stored on the card — `review.sessionId` / `review.round` / `review.reviewedAt` for the review, `verification.sessionId` / `verification.checkedAt` for the test. The ordinary roster poll then watches that session again, exactly as it did before the restart.

**A phase whose session is gone ends the way the contract says.** The board concludes NOTHING about a live session: a session that survived the restart keeps its phase open, and only the roster — which knows which sessions exist — can say that a session is gone. Then the phase ends as the contract already said it would: a tester that delivered nothing is a **silence** (`silent`, reason `SILENT_VERIFICATION_REASON`, label `card.label.testSilent`), the card stays in the Test column for a person, and nothing is rolled back; a reviewer that finished without a verdict is a **crash** (`crashed`, reason `CRASHED_REVIEW_REASON`, label `card.label.reviewCrashed`), the card stays in the Review column, the work is neither merged nor sent for rework. Silence is never a pass, and a crash is never a judgement about the work — both are the board naming what it lost.

**A phase that names no session at all is closed by the board itself.** A phase that never got a session can never get a verdict, so the board writes the same silence (test) or crash (review) immediately instead of leaving the card waiting for a session that was never opened.

**A recorded review verdict is a decision, not a silence.** A review whose verdict was recorded (`recorded` with its `decision`) before the restart is restored together with its session: the reconciliation reads the decision, and the poll applies it when the session ends. A decision is never crossed out as silence.

## Alternatives considered

**Make the column rule accept only `merged`, so the column follows the tester.** Rejected: it makes the board honest by refusing to show the Test column for work that is in the base branch. The card would then sit in a column that does not say what it is, and the project would go untested after a merge that changed nothing — a worse board than a parked card, and a promise the board cannot keep.

**Keep two rules and assert in a test that they agree.** Rejected: a test pins the agreement at the moment it is written and says nothing about the next change to either half. One exported rule is the only thing that makes the drift impossible rather than unlikely.

**Reconcile the phases lazily, on the first poll after the boot.** Rejected: the first poll is the code that would have consumed the lost session — the tester session is gone from the roster, so the poll would read the phase as pending and do nothing, and the card would hang again. The reconciliation must run before the poll timer is armed.

**Decide at boot that every pending phase is a silence.** Rejected: a session can survive a Host restart, and silencing a phase whose tester is still running the gates would report a failure that did not happen and close the card's phase while the tester is still reading the project. The board may only name a loss when the roster says the session is gone.

**Persist the phase sessions in the ledger so a restart does not lose them.** Rejected for this change: the sessions belong to the DSH host, not to the board's own record, and the board already has a way to ask "is this session still there" — the roster. Storing a second copy of a host-owned fact would need its own migration and could disagree with the host.

**Send the work for rework when a reviewer is lost.** Rejected, and it is the contract that says so: a crash is the board's own fault, and the card's single auto-rework is not spent on the board's failure. The card waits for a person.

## Consequences

- A card that reached the Test column always gets a tester: a `no-changes` merge counts as merged, and the tester starts like it does after any other merge.
- One rule (`mergeIsThrough`) answers "did the merge go through", and the column rule and the tester rule both read it.
- The Host reconciles its phase sessions at boot, in the same spirit as `reconcileExecutions`: an open phase gets its session back, and the roster poll watches it again.
- A phase session lost across a Host restart resolves as a silence (test: `silent`, label `card.label.testSilent`, card stays in `test`) or a crash (review: `crashed`, label `card.label.reviewCrashed`, card stays in `review`) instead of an endless pending wait. The lost session id stays on the card, so the operator can see WHICH session was lost.
- A phase whose session survived the restart keeps waiting — the board does not silence a phase that is still running.
- A recorded review verdict survives the restart as a decision and is applied when the session ends; it is never turned into a silence.
- No new label, no new locale key and no ledger schema change: the labels and the statuses already existed (`silent`, `crashed`, `card.label.testSilent`, `card.label.reviewCrashed`), the board simply reaches them now. The ledger schema stays v18.
- The host half changed (the merge rule, the boot reconciliation, the verdicts it writes), so the new behavior reaches the running service only after the user restarts the DSH service; the client half (labels) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/workflow-phase-recovery.spec.ts` runs the real board over a real git repository and states the whole contract: a card whose merge had nothing to bring gets a tester (the merge is `no-changes`, the card is in `test`, the tester session exists, the verdict is `pending`); a tester that reports a green verdict closes such a card; a tester session deleted from the roster before a restart resolves as a silence with the label on the card, the card still in `test`, and the lost session id preserved; a reviewer session deleted the same way resolves as a crash with the label on the card and the merge still `pending`; a phase whose session survived the restart keeps waiting (`pending`, label `card.label.testRunning`).
- `packages/dsh-tasks-flow/tests/card-phase.spec.ts` pins the shared merge rule itself: `merged` and `no-changes` are merges, every other merge status (and no merge at all) is not, and a card owing a test whose merge had nothing to bring waits in the Test column.
- `packages/dsh-tasks-flow/tests/workflow-harness-phase-order.spec.ts` and the rest of the package suite state that the ordinary phase order (review, merge, test) still holds after the rule became shared.
