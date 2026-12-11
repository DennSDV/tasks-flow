# Agent Note: A run the host re-queued keeps its own verdict

Status: implemented

## Problem

A card stayed in the running column with a failed run and no error anywhere on it. The chat showed nothing: the run was not broken, the model was not gone, the work had been done.

The session log of that run says what happened. The first turn ended with a provider failure — `reason.kind === 'error'`, `reason.error = { code: 'RATE_LIMIT', status: 429 }`. The host did not end the session: it re-queued the very same prompt as an input whose source is `retry` (`agent/inbox/spliced` with `inserted[].source.kind === 'retry'`, and the same input arrives as a `user/message` with `source.kind === 'retry'`), a second turn started, and that turn did the work.

`HostExecutionRunner.inspect` read the FIRST `turn/end` it found in the execution window and settled the whole run on it. The board therefore closed a run that was still working, and the sentence it wrote on the card — `agent turn ended with an error` — named no cause at all: it was a sentence about the board, not about the provider. The card kept the "run failed" label and stayed in `running`, because a failed run never moves a card, and the operator had no way to learn that the run had failed for a reason the host had already recovered from.

Two defects share this one report: the verdict is taken from the wrong turn, and a failure that names its cause does not say it.

## Decision

**The verdict of a run is computed from the session's whole turn history by `src/core/turn-verdict.ts`.** `turnVerdictOf(events, { startedAt, now, graceMs, teammate, awaitUserAnswer })` reads the log in sequence order and decides in this order:

- **The run's own first turn completed** → the run succeeded. A later turn in that session belongs to whoever wrote it (the operator taking the session over), not to the run.
- **The run's first turn failed and the host re-queued the prompt** → the turn that followed the re-queue is the run's own outcome: the same prompt ran again, and what it earned is what the run earned. The verdict is the LAST `turn/end` after the re-queue. If the session has started a turn after that one, the session is working right now and the verdict is still `pending` (`session-continued`).
- **The run's first turn failed and the host re-queued nothing yet** → the failure is **held** for a grace period before it becomes the verdict. The host re-queues a prompt after a recoverable provider failure, and that re-queue arrives a little later (the provider's own backoff decides when); the board must not close the run before the recovery had a chance to arrive.
- **The failure names a cause the host does not retry** → the failure is the verdict at once. Nothing in the log says the session could pick the work up again.
- **A durable teammate** (`whileRunning === true`) keeps its session alive after its turn ends, so the verdict is the first turn's and nothing after it.

**A turn that ended by asking the operator something does not settle the run.** The session log has no event for "the model asked": the model ends its turn with the question in its own words, and the answer arrives later as an ordinary message whose source says `user`. The only machine-readable sign of such a turn is therefore the closing prose of a **completed** turn — the last `assistant/message` with text inside that turn, after the previous `turn/end` and not before the run started — which, once trailing whitespace, quotes and emphasis are stripped, ends with a question mark (ASCII or full-width). A turn that failed stays a failure whatever its last words were. When the run's own first turn ends like that and the caller allows waiting (`inspect(..., { awaitUserAnswer: true })`, which only the reconciliation of a card's own run passes), the run stays open with reason `awaiting-user`: the board writes neither success nor failure, the card is not red and never earns `report-missing`. The turn the operator's answer opens belongs to the run itself, so the verdict is the LAST `turn/end` of the run: a question again is `awaiting-user` again, a turn in progress is `session-continued`, a completed turn is success, and a failed turn is its failure (held inside the grace when its code is continuable). Sessions whose contract is to judge by what they said — reviewer, tester, conflict resolution — do not wait: their silence is not an approval and their question is not a verdict.

**A held failure waits `TURN_FAILURE_GRACE_MS` (120 s), measured against the board's own clock.** The grace is measured from the moment of the failure, not from the last poll, so a session that is making progress inside the term is untouched. The set of codes the hold covers is `CONTINUABLE_FAILURE_CODES` — `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`, `STREAM_CLOSED`, `INVALID_TOOL_ARGUMENTS` — the same set the host's own continuation policy retries, so the board waits exactly as long as the host would. A failure outside that set never grows into a new turn on its own, and the board settles it at once.

**A failure that names its cause says so, and keeps the wording it always had.** `turnFailureText` returns `agent turn ended with an error` for a failure with no readable cause (the sentence history is built on), and `agent turn ended with an error: RATE_LIMIT (429): provider is busy` when the harness recorded the provider's code, status and message. A failure of another kind keeps `agent turn ended without completing: <kind>`.

**The board's clock is a named face.** `TasksFlowRuntimeFaces.now` lets a deployment decide when a held failure comes due; the runner reads it through `private now()`, and the Host passes the board's own clock (`host-service.ts`). Absent that face the host clock is used.

**The hold is remembered, so a quiet session is not re-read.** `HostExecutionRunner.failureHolds` keeps, per session, the newest sequence number the hold was taken at, the instant it comes due, and the failure text. The hold is read BEFORE the scan memo short-circuit (a session that stood still is exactly the case the memo short-circuits) and is dropped as soon as the session moves: the run went on, and its new turn is the verdict.

## Testing

`packages/dsh-tasks-flow/tests/turn-verdict.spec.ts` covers the rules above as pure functions: a re-queued run that succeeds; a re-queued run that is still running stays pending; a continuable failure is held inside the grace; a failure after the grace reports its cause; an unnamed failure settles at once; an `interrupted` turn reports its kind; a completed turn wins over a later operator turn; no turn end means no verdict; a teammate settles from its completed turn; the failure text carries the cause; the continuable code set.

The same file covers the asking turn: a run that waits while its turn asks, and waits again when the next turn asks too; the turn the answer opened keeps the run `session-continued` while it works and settles it on what it earned, success or failure; prose that does not end in a question settles at once; a failed turn whose last words were a question is still held as a failure; a teammate still settles from its first completed turn; a question wrapped in emphasis or written with the full-width mark still reads as a question; a question written before the run started is not this run's question; and a session the board does not let wait settles on its asking turn as before.

`packages/dsh-tasks-flow/tests/host-runner.spec.ts` covers the runner's side of the same rules: the operator sees a run survive the provider failure the host re-queued, and the operator sees a recoverable provider failure held and then reported with its cause. The runner's side of the asking turn is there too: `inspect(..., { awaitUserAnswer: true })` reports `{ outcome: 'pending', reason: 'awaiting-user' }` for a session whose turn ended by asking a question.

`packages/dsh-tasks-flow/tests/host-service.spec.ts` covers the card: while the run waits for the answer the card stays in `running` with an open execution, no failed-run phase and a running tone; after the answer and the turn it opened the card settles on what that turn earned.

## Alternatives considered

**Read the LAST `turn/end` of the execution window instead of the first.** Rejected: the last turn of a session the operator took over is not the run's turn. A run that succeeded and was then continued by a person would be settled by the person's turn, and a person whose turn ended badly would settle a successful run as failed. The re-queue is the fact that separates the run's own turns from the ones that came after it.

**Treat every provider failure as final, as the runner did before.** Rejected: that is the defect. The host's continuation policy retries exactly seven codes; a board that ignores the re-queue reports a failure the host has already recovered from, and the card's only evidence of it is a sentence with no cause in it.

**Hold every failure for the grace, whatever its code.** Rejected: a failure the host does not retry never grows into a new turn, so holding it only delays the news by two minutes. The hold is reserved for the codes that can become a new turn on their own.

**Hold the failure for a fixed time measured from the last poll instead of from the failure.** Rejected: a session that keeps emitting events would keep the hold alive for ever, and a card would sit in `running` with a known failure and no verdict. The grace is a term from the moment of the failure.

**Learn the re-queue from the session's projections instead of from its log.** Rejected: the log already records the re-queue as an input whose source is `retry`, in two shapes (`agent/inbox/spliced` and `user/message`), and the runner already walks the log for the turn ends. Reading it from the log needs no second surface and no new key.

**Report the provider's cause in a separate field instead of after the sentence.** Rejected: the run result carries one error string, and the sentence the board wrote is what the card history shows. Appending the cause after the sentence keeps the historical text searchable and puts the new information exactly where a reader looks for it.

**Take back a card that already went red when the operator answers the question later.** Rejected: the take-back path (`resumeInterruptedRun`) learns about the session from the synchronous `session/event` path, which has no gateway to read that session's history, and the fact that would decide it — did the failing turn end with a question — lives in the turn history, not in the event that woke the board. A card that already failed keeps its failure until the model writes its report (the late-report repair already does that for `report-missing`) or a person answers it.

**Detect the question from the ask tool instead of from the closing prose.** Rejected: a blocking ask (`timeout === -1`) leaves the turn running, so `inspect` already sees that run as pending and no rule is needed; the defect is the model that asks in its own words and ends the turn, and only the closing prose of that turn tells such a run from a finished one.

## Consequences

A run whose provider failed and whose prompt the host re-queued now settles on what the re-queued turn earned: a successful run stays successful, and the card leaves the running column by the rules of a successful run instead of standing there with a "run failed" label.

A run that really failed now says why. The card shows `agent turn ended with an error: RATE_LIMIT (429): ...` instead of a sentence about the board, and an operator can tell a provider rate limit from a missing key without opening the session log.

A recoverable failure that the host has not re-queued yet is held for up to two minutes before it is reported. The board waits that long because the host's own policy waits for its recovery; a run that never recovers reports its failure after the grace instead of immediately.

The verdict of a run no longer depends on a single event. `src/core/turn-verdict.ts` is the one place that reads a run's turn history, and the runner keeps the hold it decided on. The `nonCompletedTurnEnd` predicate that read one `turn/end` is gone; [the note that introduced it](2026-09-23-issue-batch-1707-1708-sub-path-routes-and-failed-reuse-executions.md) keeps the rule it decided — a run succeeds only on positive evidence of a completed turn — and now points at the module that applies it.

A run that really stopped to ask a question stands in `running` until someone answers, comments on the card, or settles the run by hand; a card that already went red before this rule is not taken back by the board. The price of the rule is a run that waits, not a run that fails.

Only the host half of the plugin changed, so the behaviour reaches the running DSH service after the service is restarted.
