# Agent Note: A test verdict is applied at the end of the tester session

Status: implemented

This note fixes WHEN the verdict of [the project test after the merge](../feature/2026-12-10-task-board-project-verification.md) becomes real; that note owns the test stage itself — the tester session in the project, the tool, the rollback and the report. It makes the test stage follow the timing [the review stage already had](2026-12-10-task-board-review-verdict-applied-at-session-end.md).

## Problem

The tester is a session whose working directory is a temporary checkout of the project. `tasks_flow_verify` applied the verdict inside the tool call: `recordVerificationVerdict` called `applyVerificationVerdict`, which dropped the test from the board's in-flight table on its first line and, in its `finally`, closed the checkout the tester was standing in — on every outcome, and on a pass after `completeVerifiedCard` had already closed the card and taken its branch with it.

Three things followed from that single call site:

1. **The card claimed a test it was still having.** As soon as the tester pressed the button, `isolation.verification.status` read `passed` and the card left the Test column — while the session that made the claim was still running, still reading the project, still writing its answer.
2. **The ground was taken away from under a live tester.** The temporary checkout the tester was reading was deleted in its own turn. Whatever it tried next — a gate it had not run yet, a file it had quoted — addressed a directory that no longer existed.
3. **The death was invisible.** The same call ran `this.verifications.delete(taskId)`, so `pollVerifications` no longer knew the session and never read its outcome again: the board forgot the tester exactly when the tester became capable of failing.

A further gap sat on the same path: the tool accepted a verdict from any session that held it, so a verdict could be delivered while no tester session was running at all, and the tester's brief never said when its decision took effect.

## Decision

**Recording and applying are two events.** `recordVerificationVerdict` records: it writes the verdict with `status: 'recorded'` and a `decision` field (`passed` / `failed`), stores the same verdict in the board's in-flight verification state (`VerificationState.recorded`), and answers `recorded` — the card keeps waiting in the Test column, nothing is rolled back, the temporary checkout stays on disk. `pollVerifications` applies: when `runner.inspect` reports that the tester session has ended, it calls `verificationVerdictAtSessionEnd` (`src/core/verification-verdict.ts`) to turn "what was recorded, how the session ended" into the conclusion, and hands that to the existing `applyVerificationVerdict`. Everything downstream — the completion, the rollback, the report, the labels — is the code that already existed, running one step later.

**The board keeps the session until it really ends.** The entry in `this.verifications` carries its session and its `recorded` verdict and is removed when the verdict is applied, not when it is spoken. `verificationInFlight()` therefore stays true across the whole life of the tester, including after the tester has answered, so the board keeps reading the roster and sees how that session ended.

**A conclusion is written once.** `verificationVerdictAtSessionEnd` takes the decision only from a `recorded` verdict; a session that ends without one is `silent`, which is never a pass and never a rollback. `pollVerifications` skips a card whose stored verdict is already concluded (`verificationIsConcluded`), so a conclusion is not overwritten by a later poll — and an operator who settles a card under a live tester is not undone by the board. The recorded verdict is read back off the card when the board's memory lost it, so a card and its test cannot drift apart.

**A verdict delivered before the session died is still applied.** The tester spoke, and the board does not invent a verdict it did not hear: the decision is carried out and `UNFINISHED_TESTER_NOTE` is appended to its reason, so the operator sees that the session did not finish. A crash without a verdict stays `silent` — the project was not tested, and a person decides.

**Only the session the board opened as the tester can speak.** `recordVerificationVerdict` refuses: an unknown card, a card with no test in flight, a test with no live session, an empty reason, and a second verdict from a test that already spoke.

**A recorded verdict opens no second test.** `maybeStartVerification` treats `recorded` like a concluded verdict: the tester that is still speaking is not replaced by a new one. The boot reconciliation (`reconcileVerificationPhase`) restores a `recorded` verdict together with its session, so a Host restart between the record and the application applies the decision instead of inventing a silence.

**The rule about where a card waits follows the conclusion, not the announcement.** `humanPhaseOf` (`src/core/card-phase.ts`) treats `recorded` as the board's own business — no Approve button appears while a verdict waits for its session — and reads `verificationIsConcluded` instead of a hand-written list of statuses, so client labels, the phase gate and the poll share one definition of "this test is over".

**The tester is told the timing.** The brief (`verificationPromptSection`) states that the board applies the verdict when the tester's session ends, not when the tool is called; the tool answer says the same in its message.

## Alternatives considered

**Take the teardown out of the pass path and keep the checkout until `done`.** Rejected: the removal belongs to the completion of the card — a checkout of a card that is done is dead weight — and the completion must happen on a pass. Moving only the teardown would leave the first half of the defect untouched: the card would still announce a test whose tester was still alive.

**End the tester session from inside the tool call.** Rejected: the tester's own answer is the record of what it ran, and the board killing a session in the middle of its turn manufactures the very crash this note is about. The session ends when the model is done with it.

**Keep applying eagerly and defer only the completion.** Rejected: the two halves of the defect are one lie about the phase. A card whose merge was not rolled back and whose branch still exists does not belong in `done`.

**Give the test its own `crashed` status, as the review stage has.** Rejected: a review has an automatic rework to protect, so a crash must be told apart from a silence — the card must not spend its single correction on the board's fault. A test has no automatic rework at all, so the difference would change nothing the board does: both leave the card in the Test column for a person. The reason text carries the distinction instead.

**Refuse a verdict whose session later crashes.** Rejected: the verdict is evidence about the project, and the tester delivered it. Throwing it away would turn a delivered pass into the silence of an untested project.

## Consequences

- A verdict is visible twice: `recorded` while the tester lives (card in Test, nothing rolled back, checkout on disk, no Approve button), then `passed` / `failed` / `silent` when that session ends.
- The temporary checkout of the tester now outlives its decision and dies with its session: nothing under a live session is removed by the board.
- `tasks_flow_verify` answers `recorded` for both decisions; `passed` / `failed` / `needs-human` remain the board's internal results of applying a verdict, no longer the tool's answer.
- The verdict gained an optional `decision` and the new status joined the vocabulary: the field is still additive, the ledger schema stays v18, and an old card record loads unchanged.
- One more computed label on the card (`card.label.testRecorded`) with hints in `zh` / `en` / `ru`.
- The host half changed (when a verdict is applied, what the tool answers, what a recorded verdict does to the phase), so the new behavior reaches the running service only after the user restarts the DSH service; the client half (label) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/workflow-auto-verification.spec.ts` runs the real board over a real git repository and fixes the timing: a recorded verdict moves nothing and the tester keeps its checkout; the card is labelled and waits for nobody; the tester is told that the board applies its verdict when the session ends; a second verdict from the same test is refused; a verdict delivered before a crash is applied with the crash noted; a recorded verdict survives a Host restart and is applied when the session ends.
- `packages/dsh-tasks-flow/tests/auto-verification.spec.ts` states the same contract on the real git repository: every applied effect (the completed card, the revert commit, the refused rollback) happens after the tester session ended, while the tool answers `recorded`.
- `packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` and `packages/dsh-tasks-flow/tests/workflow-harness-auto-verification.spec.ts` state the column walk and the closing of a card through the end of the tester session.
