# Agent Note: The card tells the operator which phase it waits in, and the operator confirms that phase instead of guessing a column

Status: implemented

Part of the sequence described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md): this note owns the operator's side of a phase — the marks, the Approve button and the merge outcome on the panel — while that note owns the order of the phases as a whole.

## Problem

A card that waits for a person looked exactly like a card that waits for nobody. The board showed six columns, and a card that owed a manual review sat in the Review column with no sign of it. The operator had two ways to move such a card on: drag it into the next column by hand, or — worse — guess.

Guessing was the problem. The column a card belongs in after a review is not a free choice: it depends on the card's own gates (does it owe a test?), on the state of its merge (did the branch actually land?), and on the order of the phases. An operator who drags a card into the Done column by mistake closes a card whose test never ran, and nothing on the board says so afterwards.

The same board also said nothing about the three states a person most wants to see at a glance: a run that fell over, a review that said no, and a project test that went red. And it never showed the outcome of the merge — the commit that carries the work, the branch it lives on — even though that is the fact a person needs before deciding anything.

The operator asked for four things, and the requirements shaped every decision below:

- the three states as **labels**, not as tags and not as new stored fields;
- an **Approve** button that confirms the phase the card is in NOW, where the card goes next being the card's own business;
- that button **active only when the card really waits for a human** — a `manual` stage, or a failure — and absent in an `auto` stage;
- a **Return to work** button that carries a comment, the comment staying on the card.

## Decision

**The three marks are computed at render time and stored nowhere.** `cardLabels(task)` in `src/client/board/card-view.ts` derives them from what the card already holds: `card.label.runFailed` for a card in the `running` column whose last run did not succeed (`lastRunUnfinished`), `card.label.reviewRejected` for a card in the `review` column whose review verdict is `rejected`, and `card.label.testFailed` for a card in the `test` column whose verification verdict is `failed`. The column condition is part of the rule: a mark names what is happening NOW, not what once happened. A card whose review was rejected and that has since moved on does not wear the mark.

A stored field would have been a second source of truth that could drift from the state it names; a tag would have been a thing the operator could remove by accident and a thing the model would then read as part of the card's content. The marks live in the client half only: no field, no tag, and nothing in the prompt the model sees.

**The Approve button confirms the phase the card is in, and the card's own gates decide what comes next.** `applyApprovePhase` (`src/core/use-cases/task-phase.ts`) reads the phase, writes the verdict onto the card and moves the card to the column its gates ask for: after a review, `test` when the card owes a test and `done` when it owes none; after a test, `done`; after a failed run, `done`. The operator never picks a column, and never has to know that the card owes no test at all.

**Two pure functions answer two different questions, and the difference is the whole point.** `humanPhaseOf(task)` in `src/core/card-phase.ts` answers "whom does this card wait for": the `review` stage, the `test` stage, or `failed-run` (a run that fell over moves no card, so the decision is left to a person). `confirmPhaseOf(task)` answers "what may a person confirm": the same, except that a stage the board takes by itself is not confirmable. An automatic stage waits for a person only after it FAILED, and even then there is nothing there for a person to sign — the reviewer or the tester is on the card, and their verdict is theirs. `stageIsManual` reads the card's own gates (`needReview`/`needTest` with mode `manual`, defaulting to `manual`).

**A card that waits for nobody shows no button at all.** The phase section of the right panel returns `null` when `humanPhaseOf` is undefined: the board is on the card, and a button that confirmed nothing would only invite a person to press it.

**The Host merges the branch BEFORE the card is told it was approved.** `mergeApprovedByOperator` in `src/host-service.ts` runs `settleCardIsolation` with `merge: true`, writes the outcome through `ledger.setIsolation`, and only then does the ledger write the approval. The card never claims an approval the repository has not carried out. `afterOperatorApproval` then closes the isolation of a card that reached `done` and starts the project test when the card owes one in the board's mode.

**Return to work carries a comment, and the comment stays on the card.** `applyReturnToWork` writes a `TaskComment` onto `TaskRecord.comments` and puts the card back where work happens: `running` when the card has run before, `todo` when it never ran. A comment without a word is refused ("a comment needs a text"), because a comment is the whole point of the move. The comments ride the card as an optional field, normalized on load (`normalizeComments` in `src/core/store.ts`), so the ledger schema version stays at 18 — the same additive-field precedent the review and verification verdicts set.

**The returns of a card are folded rows, and the number of a return is its place in the history.** The phase section renders every comment as one collapsed row: the label of the return ("Return to work 1", "Return to work 2", ...) and the moment it happened; the comment itself opens on a click on the row (`ReturnCommentRow` in `src/client/board/ReturnCommentRow.tsx`). The number is the position of the return among the card's comments — the comments are appended in the order the returns happened, so the number and the date of a row always name the same return. The row owns its own open state, so a second return adds a row and never a second block under the row that is already open. A card that was returned many times therefore still reads as a short list of returns instead of a wall of text that pushes the rest of the panel away.

**The comment is the work order of the run the button opens.** A card that ran before leaves the board with an open execution: the ledger opens it inside the `return-to-work` action (`src/host-ledger.ts`), the comment rides it as the rework instructions (`origin: 'return'` in `ExecutionRework`), and the Host service continues the session the card worked in (`returnSessionFor` in `src/host-service.ts`), so the comment is answered by the model that still holds the work. A card whose checkout is gone (its work already reached the base branch) starts a fresh conversation in a fresh checkout instead of continuing a session with no directory to write in. A card that never ran has no session to continue and no work to continue: it stays in the queue with the comment on it, and no run opens.

**Both phase moves close the card window.** The Approve button closes the window when the board took the confirmation; the Return to work button closes it the same way when the board took the comment. The move is the end of the operator's business with that card: the card goes where its own gates send it, and the window that only existed for that phase has nothing left to say. A write that did not reach the board keeps the window open, because the operator still has to read why.

**The prompt of a return run is the operator's comment, and nothing else.** A return that continues the card's own conversation sends the comment alone (`promptText` in `src/host-runner.ts`): the conversation above already holds the card's instruction, its yardstick and the report of the previous work, so repeating them would make the model read the same task twice, and the comment is the only thing that says what has to change now. The report instruction stays, because the run still owes the card its result. A return that opens a FRESH conversation (the card's checkout is gone, so there is no directory to continue in) keeps the full prompt: that conversation has never seen the card, and the card's own instruction is the only instruction it can act on.

**A return owes no second result: the account the work keeps is the one it rewrites.** The card keeps ONE result record, and the work that continues the conversation keeps it true: the model answers the comment by rewriting that record (`update`) or by writing a new one. Either way the return is answered, so a return run is not judged by the ordinary rule that a run owes a result of its own — `reportMissing` (`src/core/card-phase.ts`) exempts every return of an ACCOUNT through `owesNoSecondResult`: the review's returns (`reformat`, `evidence`), the board's own return of a report that does not match the change (`report`) and the operator's return (`return`). A rewritten record counts when its `editedAt` is at or after the run's start; a return nobody answered (the record untouched and no new one) still fails with `report-missing`, exactly like any run without a report. A run that REDID the work (a rejection, a red test) keeps the strict rule and owes an account of its own: the record that was on the card talks about the work before it.

**Two actions joined the wire protocol.** `approve-phase` (with `taskId`) and `return-to-work` (with `taskId` and `comment`) are members of the `TasksFlowAction` union in `src/protocol.ts`, are parsed by `parseEnvelopeAction` (the comment must be non-blank and within `MAX_COMMENT_LENGTH`), are listed in `ACTION_KINDS` in `src/host-service.ts`, and are applied by the ledger through the same two use cases. The browser half reaches them through `BoardController.approvePhase` and `BoardController.returnToWork`.

**The merge outcome is on the panel.** The right column shows the merge status, the card's branch, the base branch and the merge commit — the facts the board itself wrote down.

**Model-visible texts are English, interface texts go through the locale.** The new keys live in `src/client/locales.ts` (zh and en) and are mirrored in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`.

## Alternatives considered

**Storing the three states as fields or as tags.** Rejected: a stored field is a second truth that can drift from the state it names, and a tag is operator-editable content — removable by accident, and read by the model as part of the card. The states are derivable, so they are derived.

**Marking the states without the column condition.** Rejected: a card whose review was rejected and that has since been reworked would keep wearing "review rejected" forever, and the board would cry wolf. The mark names what is happening now.

**One button for both the review and the test.** Rejected: the button has to say which phase it confirms, and the two phases are not the same act — one is a judgement of a diff, the other a judgement of the project. A single button would need a menu, and a menu asks the operator the very question the board is there to answer.

**Letting the operator choose the target column from a dropdown.** Rejected: that is the question the card's own settings already answer. A dropdown would move the decision from the board's gates to the operator, and a wrong pick closes a card whose test never ran.

**An Approve button that is always visible and simply refuses in automatic stages.** Rejected: a button that is there but never does anything teaches the operator that the board has controls it does not honour. The button is there exactly when the card waits for a person.

**Confirming an automatic stage by hand.** Rejected: the reviewer and the tester sessions exist so that a verdict comes from a clean context with the diff or the project in front of it. A person pressing "Approve" next to their own verdict would sign for somebody else's work.

**Merging the branch after the ledger wrote the approval.** Rejected: a crash between the two writes would leave a card that claims an approval while its work is still off the base branch — the exact state the merge gates exist to prevent.

**Keeping the comments in a separate log rather than on the card.** Rejected: a card's own history is where a person reads what happened, and the comment is about THIS card. A separate log would need its own surface, its own rules and its own lifecycle.

**Sending the card back to work with no comment.** Rejected: "send it back" without saying what is wrong sends the work into the same place it failed. The comment is the instruction.

**Showing the comments of the returns unfolded, as they were before.** Rejected: a card that was returned three times pushed the rest of the panel away, and the reader could not tell which return a line belonged to. The return is the unit the operator reads, so the return is the row, and the comment opens only when it is asked for.

**Storing the number of a return on the card.** Rejected: the number of a return is its place in the history, and the history is the order of the comments on the card. A stored counter is a second truth that drifts from the list it numbers — and it would have to be migrated for the cards that were returned before it existed.

**Keeping the board's preamble and the card's own instruction in the prompt of a return run.** Rejected: the return continues the conversation the card worked in, and that conversation already holds the card's instruction, its yardstick and the report of the previous work. Repeating them makes the model read the same task twice, and the operator's comment is the only thing that says what has to change now. A return that opens a fresh conversation keeps the full prompt, because that conversation has never seen the card.

**Adding the phase and the merge outcome to the model prompt.** Rejected: the operator asked for the interface, and the model has no business approving phases or reading git history. The prompt stays what it is.

**Making the return run write a second result.** Rejected: the card keeps one account of its work, and a second record would leave two accounts of the same work on the card, of which the newer one describes the state the older one describes no more. The rule of the card is one account that the work keeps true, so the return answers it by rewriting it.

**Exempting every run that continues a session from the report requirement.** Rejected: a run that redid the work (a rejection, a red test) talks about work the card's account does not describe, so it owes an account of its own; the exemption belongs to the returns of an ACCOUNT, and to them alone.

## Consequences

- The board can no longer be read as "which column is the card in": a card that waits for a person says so on the card and in the panel.
- The Approve button is only ever meaningful, so pressing it is never a guess — but an operator who wants to close a card that owes a test must turn that test off or let the stage run, which is the card's own setting, not a board gesture.
- Two new actions are on the wire: an older client never sends them, and a newer client talking to an older Host is refused by name ("this card is not waiting for a person") rather than silently doing nothing.
- The ledger schema version stays at 18: `TaskRecord.comments` is an additive optional field, repaired on load.
- The host half changes (the approval path, the merge that follows it, the ledger actions): the new behavior reaches the running service after the user restarts the DSH service. The client half (labels, buttons, merge outcome) needs a page reload.
- A card that was sent back to work and whose account was rewritten by the answering run no longer wears a failure it never had: the run is judged by the record it rewrote, and a card that already carries such a run is repaired on the next start of the board (`repairSatisfiedReports`).
- The comments of the returns no longer take room on the panel: each of them is one folded row that names the return and its moment, and the comment opens on a click. The comments themselves are unchanged — the model still reads them as the instructions of the run that opens.

## Required verification

- `packages/dsh-tasks-flow/tests/card-phase-actions.spec.ts` covers the pure rules: which phase a card waits in, which of them a person may confirm, the column each confirmation leads to, the refusals (unknown card, archived card, a card that waits for nobody, a comment without a word), and the ledger applying both actions.
- `packages/dsh-tasks-flow/tests/card-phase-ui.spec.tsx` renders the panel: each mark in its own state, the Approve button active only when the card waits for a human and inactive in an automatic stage, the Return button writing exactly the comment that was typed, the merge outcome on the panel, and the comments of the returns as folded rows numbered in the order of the returns.
- `packages/dsh-tasks-flow/tests/return-comments.spec.tsx` drives the real controller over the whole move: a first return leaves one folded row that names the return and its moment, a second return leaves a second row numbered in order, the comment opens on a click on its own row only, and clicking the row again folds it away.
- `packages/dsh-tasks-flow/tests/return-to-work.spec.ts` covers the board half of the same button over a real ledger and a scripted gateway: the card lands in the running column, the comment reaches the very session the card worked in as the whole prompt (the card's own instruction is not repeated), the run of the comment is recorded on the card, a card that never ran stays in the queue, a card that is already running and a comment without a word are refused, and a card whose checkout is gone answers the comment in a fresh conversation that still carries the card's own instruction.
- `packages/dsh-tasks-flow/tests/card-phase.spec.ts` pins the report of a return: a run that answers a return with a rewritten record and a run that answers it with a fresh record owe nothing more, a return nobody answered still owes its report, and a run that redid the work (a rejection, a red test) owes an account of its own.
- `packages/dsh-tasks-flow/tests/return-to-work.spec.ts` pins the same over a real ledger: the run of the comment keeps its success when the work answers the comment by rewriting the account it left before.
