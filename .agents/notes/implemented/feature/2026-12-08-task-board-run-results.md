# Agent Note: A card keeps the results of its runs

Status: implemented

## Problem

A board card records that a run happened and how it ended: the execution list holds the verdict, the session id and the initiator. What the run actually PRODUCED was nowhere. The closing text of the run rode the execution record only as a summary of the last assistant message (see [The execution summary](2026-10-18-task-board-execution-summary.md)), which is a transcript excerpt, not a result: it does not say which files were changed, which commits were made, or which steps the work took.

The person who asked for this wanted the board to answer the question a card is asked most often — "what came out of it?" — without leaving the board. The answers they chose to keep are: a short summary of what was done, the main steps of the implementation, the files and the commits the run touched, and a snapshot of the prompt the run was given. Records are editable and deletable, the history has no cap on the number of records, and the list is ordered.

The field has to live on the card itself: a separate execution-scoped record would have disappeared with the bounded execution history the board keeps (the most recent 20 attempts), while the history of a card is the card's own and outlives any single run.

## Decision

**A card carries an optional list of run results.** `TaskRecord.runResults` is a list of `RunResultRecord` entries: an id, the instant the record was written, the summary, the steps, the files, the commits, and the optional prompt snapshot, execution id, session id and manual-edit instant. The field is optional and additive — a card written before it existed has no such field and behaves exactly as it did, byte for byte.

**The repair is per record, never per card.** `normalizeRunResults` in `src/core/tasks.ts` is the single source of truth, beside `normalizeExecutionRework` and `normalizeExecutionSummary`. A record without a usable (non-blank) summary loses ITSELF; the card that carries it, and every other record of that card, survive. This is the same discipline the execution records use: the run history is what the card is for, and one unusable entry is not a reason to throw a card away.

**Every record is bounded, the number of records is not.** The text lengths are configuration, not constants: six settings state them for the whole board (`runResultSummaryMaxLength` / `runResultStepMaxLength` / `runResultFileMaxLength` / `runResultCommitMaxLength` / `runResultPromptMaxLength` / `executionSummaryMaxLength`), and their defaults are the limits this board has always used — a summary of 4000 characters, steps of 1000 characters, files of 500 characters, commits of 200 characters, and a prompt snapshot of 64 KiB cut at a line boundary. The meaning of a configured value is one home (`src/core/text-limits.ts`): a negative length means NO length limit, 0 means the text is not stored at all, and a positive length is the number of characters the text is cut to. The COUNT of entries (50 steps, 200 files, 100 commits) is not a text length and stays fixed. The lists are trimmed, blanks are dropped, and repeats are dropped with the original order preserved. The COUNT of records is deliberately uncapped: the history of a card is the card's own, and trimming it would silently lose exactly the runs nobody looked at in time.

**A configured length of 0 removes the text, it does not shorten it.** The per-text landing is fixed: a summary limit of 0 leaves the record without a usable summary, so the record loses itself (the rule above); a steps/files/commits limit of 0 leaves that list empty; a prompt limit of 0 stores no snapshot; an execution-summary limit of 0 records no closing summary. A board nobody configured keeps the caps it always had, because the defaults are the old constants.

**The load path repairs the field where the card is read.** `src/core/store.ts` (`parseLedger`, shared by the browser document and the Host ledger) and the loader in `src/host-ledger.ts` normalize the field exactly as they normalize the executions, so a hand-edited document loses only its unusable records.

**The field is NOT frozen card content.** A result is written while the execution is still OPEN — the work is recorded before the run settles — so `runResults` does not join `TASK_FROZEN_FIELDS` and never falls under `canEditTaskContent`. The gate that protects the prompt protects the plan of the card; the results say what a past run did, and an archived card remains wholly immutable on its own terms.

**The ledger versions the field.** `TASKS_FLOW_SCHEMA_VERSION` moves from v9 to v10 and v9 joins `TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS`, so every older generation (v2 through v9) migrates through the existing normalization pass. A card that never had the field simply does not get it during the migration.

**The write entry is a separate decision.** How a record reaches the field — the `tasks_flow_report` tool, the `report-result` action and the rules that decide what an edit may touch — is owned by [The model writes down what its run produced](2026-12-08-task-board-report-tool.md).

**The card shows its outcome, its open questions and its expectation without a click.** The results section of the card (`src/client/board/RunResults.tsx`) is not a fold: a reader comes for three things and finds all three at once. The OUTCOME block carries the short outcome of the last run (`result`) and the instant of that run; a record that has no `result` falls back to the FIRST LINE of its report, so the visible part is never empty (`runResultOutcome` in `src/core/tasks.ts`, `latestRunResult` in `src/core/card-results.ts` — the newest record that says something). The OPEN QUESTIONS block sits OUTSIDE the history, marks every question as waiting for a decision, and gives each of them two actions: closing it (a `report-result` resolve action, written through the Host, so the Host keeps owning the rules) and escalating it (PREPARED here — `escalationOf` names the source card, the question and the feature the new card belongs under; the card creation itself arrives with the escalation step). The EXPECTATION the card made (`expectedResult`) stands beside them, so the reader asks "did it work, and what is still open" in one place. The HISTORY is one line per run: the time, the short outcome and the counters of questions, files and commits; the click opens the body of that run, where the WHOLE REPORT of the record lies (when it says more than the short outcome) beside the steps, while the files, the commits and the prompt open in the windows that already exist.

**The counter of the open questions is computed, never stored.** `openQuestionCount` in `src/core/card-results.ts` reads the card's own questions, so the number on the board tile cannot disagree with the list in the card window; a closed (`resolved`) and an escalated (`escalated`) question are not open.

**An archived card is a document to read.** The card window offers no control that would change an archived card: no close, no escalation, no editor of a record.

## Alternatives considered

**Put the results on the execution record instead of the card.** Rejected: the board keeps a bounded execution history (the most recent 20 attempts), so a result recorded there would be trimmed away exactly when a card has run many times — and the history of a card is the card's own, not the run's. The card is the durable place for it.

**Reject the card when one stored record is unusable.** Rejected: the same rule the execution records already follow — a broken entry degrades itself, not the row that carries it. A card with a hundred good records would otherwise be lost to one hand-edited line.

**Cap the number of records like every other list on the board.** Rejected: the list is the card's history, and a cap would silently discard the oldest runs. The per-record limits already bound what one record can cost; the count is left to the card.

**Fold the results into the card content (prompt, description) and freeze them with it.** Rejected: a result is written while the run is still open, so it would be rejected by the very gate it needs to pass — the content gate refuses an edit under an open execution. A frozen-content field cannot carry the result of the run that is happening right now.

**Store the prompt snapshot unbounded, or not at all.** Rejected: the snapshot is what makes a result auditable against the prompt that produced it, and an unbounded one would let a single record grow the ledger without limit. It is kept and bounded at 64 KiB by default, cut at a line boundary so the stored text stays a readable prefix.

**Keep the text lengths as constants beside the model.** Rejected: an operator whose summary is cut mid-sentence at 4000 characters, or who wants the board to keep no prompt snapshot at all, had no way to say so. The lengths became configuration values instead, with the old constants as their defaults, so a board nobody configured behaves exactly as it did. The COUNTS of entries stayed constants: they bound how much a record costs, not how long a text may be, and one number for them was never the operator's decision to make.

## Consequences

- The model gains one optional card field and one pure normalization function; no execution, prompt or scheduling path changes.
- A hand-edited ledger document degrades one record at a time: the card and its other records survive, and the unusable record is dropped.
- The ledger schema is now v10. The migration list grows by one generation, and the load path normalizes the field of every card so a ledger written before this change comes up clean.
- `runResults` stays outside `TASK_FROZEN_FIELDS` and outside `canEditTaskContent`: writing a result under an open execution is legitimate, while an archived card remains immutable as a whole.
- Required verification: `packages/dsh-tasks-flow/tests/run-results.spec.ts` covers the accepted record, the per-record drop, the length and count limits, the prompt cut, the deduplication, a card written before the field existed, the freeze-gate exclusion, and the v9 to v10 migration with the cards preserved; the ledger, protocol and host-face suites carry the v10 schema fixtures.
- The text lengths are volatile configuration keys, read live by the Host: the ledger bounds what it writes and repairs, and the runner bounds the closing summary it observes. The browser half no longer keeps its own defaults — `snapshot()` publishes the same values as `textLimits` and `BoardController` passes them to every local write, so the mirror and the ledger bound a text alike. `packages/dsh-tasks-flow/tests/text-limits.spec.ts` covers the meaning of a configured length (negative, zero, positive), the per-text landing of each limit, the configuration document's defaults and volatility, and the Host's application of them. What a limit may do to a question changed afterwards: [a text longer than its limit is carried into its history, not dropped](../bug-fix/2026-12-13-question-text-carried-not-dropped.md).
- The card window reads the results without a click, and the board tile counts the open questions on the spot. `packages/dsh-tasks-flow/tests/run-results-compact-ui.spec.tsx` covers the outcome block and the fallback to the first line of an old report, the questions block with its mark and its close action, the one-line history row with its counters, the whole report behind the click, the expectation beside the outcome, the counter on the tile and the archived card that offers no control. `packages/dsh-tasks-flow/tests/card-results.spec.ts` covers the derivations themselves: the questions that are still open, the outcome of the last run and the prepared escalation that names the card the question comes from.
