# Agent Note: The board moves a card on by itself, and a run that forgot its report does not finish the card

Status: implemented

Part of the phased card workflow described by [A card walks the phases](2026-12-10-task-board-phased-card-workflow.md) and by the card surface described in [The card's phase interface](2026-12-10-task-board-card-phase-interface.md): this note owns the three rules that decide where a card stands after a turn ends, and what a run that owed a report has to leave behind.

## Problem

Three things went wrong on the board.

**A finished turn did not always move the card on.** A card in the Running column whose turn ended had to fall into the stage it owes next, and a card that owes no stage was done. The board had the stages (`phaseColumn`), but a card whose run forgot its report was recorded as a success nobody could check, and the card walked out of the Running column as if the work were finished.

**A comment did not bring the card back.** The operator wrote a comment on a card and went on with the conversation the work had happened in. Nothing on the board noticed: the card stayed where the board had put it, its status did not come back to `running`, and the badge on the card did not count the step. The conversation went on without the card.

**A run that owed a report was counted as a success.** A card can ask its run to write the result onto the card (`reportResults`). A run that closed without writing one had nothing to show for its work, but the board recorded it as succeeded and moved the card on.

## Decision

**The stage a card lands in is derived, and the outcome a run earns is derived in one place.** `effectiveOutcome` (`src/core/card-phase.ts`) is the single source of truth for the outcome a run really earned: a run that the card asked to write its result down and that wrote none earns `failed` with the machine-readable code `report-missing`, whatever the session said about the turn itself. Both places that settle a run call it and nothing else decides: `settleExecution` (`src/core/tasks.ts`) and the `record-external-outcome` branch of `src/host-ledger.ts`.

**A failed run leaves the card in its column.** `settledStatus` (`src/core/tasks.ts`) is unchanged by this: a success moves the card to the stage it owes next (`phaseColumn`), a failure leaves it where it is. So a card whose run forgot its report stays in the Running column, and it says why: `cardLabels` (`src/client/board/card-view.ts`) adds the mark «нет результата» / report missing, the fourth computed mark of the card surface.

**The report is matched to the run it belongs to.** A result belongs to the run when it names it (`executionId`), or — the usual case, because the model does not always know the execution id — when it was written no earlier than the run itself started (`createdAt >= startedAt`). A card that refuses a report (`reportResults === false`) is never failed for want of one: the requirement is the card's, and a card that says "no report" is obeyed.

**A run that answers a return owes no second result.** A return continues the session the work happened in, and the card keeps ONE account of its work, which the work keeps true: the model answers the return by rewriting that record (`update`) or by writing a new one. `reportMissing` (`src/core/card-phase.ts`) exempts every return of an ACCOUNT through `owesNoSecondResult` — the review's returns (`reformat`, `evidence`), the board's own return of a report that does not match the change (`report`) and the operator's «Вернуть в работу» (`return`) — and a rewritten record counts when its `editedAt` is at or after the run's start. A run that redid the work (a rejection, a red test) keeps the strict rule and owes an account of its own. Подробности возврата оператора — в [the card tells the operator which phase it waits in](2026-12-10-task-board-card-phase-interface.md).

**A report that arrives after the run closed cures the failure it caused.** The session the work happened in goes on after the Host closed the run, and the model can write its account then. The report belongs to the card, not to a moment: as soon as it lies on the card, the failure it caused is over. `runEarnedSuccess` (`src/core/card-phase.ts`) answers "did the run really succeed" — a run that failed with the code `report-missing` and whose report is on the card did — and `settleSatisfiedReport` (`src/core/tasks.ts`) repairs the record: the code and the failure text go, the run reads `succeeded`, and the card follows the rules of a successful run. The Host repairs it when the report is written (`report-result` in `src/host-ledger.ts`) and when the board starts (`repairSatisfiedReports`), so a card that already holds its result stops carrying a failure nothing is left of. The marks read the same state: a card whose report is on it carries neither «нет результата» nor «прогон упал», even on a stale copy of the card. A card whose failure the operator already answered with a comment keeps its column: that answer decides what happens next, and a late report does not overrule it.

**The board watches the conversation a card waits for.** `continuationSince` (`src/core/card-phase.ts`) answers "since when does this card wait for its conversation to continue": the moment of the last comment the operator wrote **after** the card's last run closed. `runtimeView()` (`src/host-ledger.ts`) collects those cards into `watchedSessions` — the card, the session its last run happened in, and that instant. `TasksFlowHostService.observeSessionActivity` (`src/host-service.ts`) is called from the host's session stream (`src/index.ts`) and, when a watched session moves on after that instant, `HostTaskLedger.continueSession` opens a step for the card.

**A step is a step like any other.** The continued conversation opens a real execution record on the card: the card returns to the Running column, `task.executions` grows by one (the badge on the card counts it), and the run settles on the turn that follows. The step's `startedAt` is the moment the operator asked, not the moment the board noticed, so the turn that answers the comment is the turn the run reads.

**The operator's own words in the session of a card are a step of that card.** The conversation in which the work of a card happened is the work of that card: when the operator writes into that session, the card takes another step of it — with or without a comment on the card. `conversationSince` (`src/core/card-phase.ts`) answers "since when may the conversation of this card be continued": the moment its last run closed. `sessionEventIsOperatorMessage` and `continueCardOnOperatorMessage` (`src/host-continuation.ts`) tell the operator's own words (`user/message` whose source is `user`, and the same word spliced into a session by `agent/inbox/spliced`) from what the harness put into the session itself (a reminder, a catalog, a checkpoint), and `TasksFlowHostService.observeOperatorMessage` (`src/host-service.ts`) takes the step from the session stream (`src/index.ts`). A card that reached the Done column returns to the Running column, and a card whose run failed stops carrying the failure the conversation took back.

**A card nobody sent back waits for nothing.** Only the operator's own words continue a card: the prompt the board sends for a run of its own arrives while that run is open, and a card that already runs opens no second step. A card that sits in a column with no open run and no comment after it is left alone until the operator writes into its session, and no session is watched on its behalf. The comment box and the "Return to work" button are offered to any card that has run before and does not wait in the queue — that is how a card the board already advanced comes back — while a card that never ran keeps no such button.

## Alternatives considered

**Treating a missing report as an ordinary failure.** Rejected: an ordinary failure says "the model broke", while this says "the model finished and did not write the report down". The operator reads the difference on the badge, so the difference is in the code of the failure.

**Failing the run inside the settlement of the session instead of in the outcome.** Rejected: the settlement of a session is one of several ways a run closes (an outside agent reports one too). Deciding in the outcome keeps one rule for all of them.

**Polling the session roster to notice the continuation.** Rejected: the roster is read only while the board has something to reconcile, and the continuation is told to the board by the session stream itself — the board learns about it at once, without a second poll of the same tree.

**Opening a new session for the continuation.** Rejected: the operator went on with the conversation that was already there. The card's step belongs to that session, and the run reads the turn that answers the comment.

**Letting every card watch its last session.** Rejected: a card nobody sent back to work has nothing to continue. Watching it would open steps nobody asked for. What continues a card is the operator's own word in that session, not the board's own activity in it.

**Letting the comment box appear only while a card waits for somebody.** Rejected: the case that started all this is a card the board already moved on — nobody was waiting for anything on it, and yet the operator had to be able to send it back to work.

## Consequences

- A card whose turn ends moves to the stage it owes next, and a card that owes no stage is done.
- A run that owed a report and wrote none fails with the code `report-missing`: the card keeps its column and carries the mark «нет результата». A report that arrives afterwards cures that failure: the run reads `succeeded` and the card follows the rules of a successful run.
- A comment on a card, followed by the operator going on with the conversation, brings the card back to the Running column, restores its status and grows the step counter on its badge.
- The operator's own words in the session of a card are a step of that card even without a comment: a card that reached Done returns to the Running column, and a card whose run failed stops carrying that failure.
- The step counts as a run: it settles on the turn that answers the comment and lands in the run history like any other.
- A card nobody sent back to work is untouched by all of this until the operator writes into its session.
- The change is in the host half, so the running DSH service has to be restarted for it to take effect; the plugin's bundle has to be rebuilt as well, and the client half changes with it.

## Required verification

- `packages/dsh-tasks-flow/tests/stage-automation.spec.ts` covers the three rules: the stage a finished turn leaves the card in (done, test, review), the run that forgot its report (failed with the code, the card keeps its column, the mark on the card, the outside run that forgot it and the outside run that wrote it), and the continued conversation (the card back in the Running column with a new step, nothing happening before the operator asked, nothing happening in another session, one step for two reports). It also covers the late report: the card that holds its result carries neither mark, the run reads `succeeded` and the card moves on, a failure the operator already answered keeps its column, and a board that starts on such a card repairs it. And it covers the operator's own words in the session of a card: a card that was finished returns to the Running column with a new step, a card whose run failed loses that failure, a card that already runs opens no second step, nothing happens before the run closed or in another session, a card whose work already reached the base branch takes no step, a message the harness injected is not the operator's word, and the operator's word spliced into the session by the inbox counts as the operator's word too.
- `packages/dsh-tasks-flow/tests/card-phase-ui.spec.tsx` covers the client half: the comment box and the "Return to work" button on a card the board already advanced, their absence on a card in the queue.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` pins the shape of the runtime view, which now carries the watched sessions.
