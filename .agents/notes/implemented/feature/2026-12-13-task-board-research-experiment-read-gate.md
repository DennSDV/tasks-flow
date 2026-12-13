# Agent Note: The answer of a research or experiment card is read before the card closes

Status: implemented

Refines the settle rule of [the phased card workflow](2026-12-10-task-board-phased-card-workflow.md) for the two kinds of [the card kinds note](2026-12-08-task-board-card-kinds.md) whose work never reaches the base branch; the columns and the shared pipeline of every other kind are unchanged.

## Problem

A card of the kind `research` is a question to the project, and a card of the kind `experiment` is a hypothesis tried in a thrown-away checkout. Their result is not a diff — it is the TEXT of the answer the run reports. Until now the board treated such a run as finished the moment it succeeded: `phaseColumn` sent the card straight to `done`, because there was no merge to wait for. The operator who asked the question therefore had to go hunting for the answer in the Done column, and the board had no way to say that the only stage left — a person reading the answer — had not happened yet.

## Decision

**The review column is the reading stage of a merge-forbidden card.** `phaseColumn` asks the kind rule BEFORE the generic `discarded` outcome, and the answer is a column, not a verdict: a `research` or `experiment` card whose automatic pass is complete waits in `review`, and it reaches `done` only when its `reviewConfirmed` mark says a person took the stage. The mark pairs with `testConfirmed`: written only by a human phase action, read only by the column rule, cleared when a new run opens (`startExecution`) and when a person sends the card back (`applyReturnToWork`) — fresh work owes a fresh read.

**The confirmation of that stage is the existing `approve-phase` action.** `confirmPhaseOf` counts the review of a merge-forbidden card as the operator's own, whatever the gates say — the reading can only be a human stage. `applyApprovePhase` for such a card writes NO approval verdict (there is no diff to approve, and an "approved by the operator" verdict would claim one was judged); it writes the mark and lets `settledStatus` place the card — `done`, or back to `todo` when its schedule is armed.

**The reviewer session stays closed to these kinds.** `reviewOwed` still answers no: a reviewer judges a branch, and the work is discarded. The reading is not the review stage of a pipeline card; it is the same column, held by a different hand.

**The UI says what the stage is.** `PhaseSection` shows a dedicated waiting phrase for a merge-forbidden card in review ("the result of this card is the answer it says — read it and confirm"), because the ordinary review phrase promises a merge into the base branch that will never happen.

## Alternatives considered

**Keep the card done and rely on the Done column's unread marker.** Rejected: the green dot is a hint, not a stage; the board has a column named for exactly this wait, and hiding a human decision inside a history list makes the workflow unreadable.

**Open the automatic reviewer on these cards, judging the report text.** Rejected as out of scope: the reviewer contract is a verdict on a branch, and by the time the run settles, the experiment worktree is already discarded; making the reviewer real would move the discard behind the review and re-open the merge-forbidden settle path. The operator's card asked where the card lands and who closes it, not whether a model reads the answer first.

**A new column for "read the answer".** Rejected: the six columns are fixed and the review column already means "a person looks at the finished work"; a seventh column would re-teach the scheduler, the runner and the hierarchy to a word of UI.

**A `needsRead` flag on the card.** Rejected: whether the read is owed follows from the KIND — it is not a gate the operator can switch off, and a flag would drift from `mergeForbidden`.

## Consequences

- The automatic pass of a `research`/`experiment` card now ends in `review`; the Done column keeps only cards somebody closed.
- Manual moves to `done` stay allowed: an operator may always close a card by hand, as before.
- A scheduled research card runs, waits readable in `review`, and returns to `todo` only when its read is confirmed — the schedule re-arm keeps working through `settledStatus`.
- The ledger grew one additive field; the schema stays v20, absent on every card written before it.
- The locale gained `detail.phase.waiting.read` (en in the package, ru mirror in `dsh-i18n`).

## Required verification

- `packages/dsh-tasks-flow/tests/card-kind.spec.ts` pins the column: an unconfirmed merge-forbidden card waits in `review` (no stage, owed review, discarded work, even an approved verdict), a confirmed one is `done`, and a failed run (`skipped`) still waits in `running`.
- `packages/dsh-tasks-flow/tests/card-phase-actions.spec.ts` pins the actions: the reading is confirmable for these kinds and not for an automatic review of an ordinary card; the confirmation writes the mark, writes no verdict, closes the card, and returns a recurring card to the queue.
- `packages/dsh-tasks-flow/tests/tasks.spec.ts` pins that a new run clears the mark.
- `packages/dsh-tasks-flow/tests/workflow-no-merge.spec.ts` pins the whole board path: run settles to `review` with the work `discarded`, and `approve-phase` moves the card to `done` with the mark on it.
