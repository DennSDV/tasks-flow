# Agent Note: Run-result history compression keeps questions and report bindings

Status: implemented

## Problem

A card's run-result history grows without a cap on the number of records, and the board's own rule is that open questions live on the card, not inside a record. When several records are compressed into one summary — by `delete`/`clear` plus a consolidated `record`, the path the report tool's description offers to the model — two contracts were at risk of silently breaking:

- a question waiting for a human decision could die together with the record that raised it, because `raisedQuestions` lives in the record while the reader expects the question to survive;
- a compressed run could lose its report after the fact: `reportMissing` (`src/core/card-phase.ts`) matches a report to its run by `entry.executionId === execution.id` or by a record written no earlier than the run's start, so a summary that drops the binding or carries another run's binding turns a completed run into a `report-missing` failure retroactively.

No separate decision record covered this pair of rules; they were stated only in the feature contract and pinned in `tests/run-results-compression.spec.ts`. The contracts compression (card #265/#266) required the history and rationale to have a home before the contract text was moved to `docs/features/reports.md`.

## Decision

Two rules hold the card's history together, stated in the live contract [reports.md](../../../../packages/dsh-tasks-flow/docs/features/reports.md) (section «Контракт сжатия истории») and pinned by tests:

- **Open questions live on the card and compression never touches them.** They are in `TaskRecord.openQuestions`, not inside a record; `applyReportResult` (`src/core/use-cases/task-result.ts`) writes only `runResults`, so `delete`, `clear` and consolidation leave the card's question list — and each question's `entries` history — untouched.
- **A summary record either keeps the `executionId` of at least one compressed run or carries no binding at all and is written after the run started.** A summary bound to a foreign run leaves the compressed run without its report, and the run then fails with the code `report-missing`. The rule is stated in the `tasks_flow_report` tool description (`src/host/agent-tools.ts`), which the model reads when it compresses.

## Alternatives considered

**Enforce "this binding is foreign" as a code check.** Rejected (and recorded as such in the contract): records are written through `record`, and the run binding is a fact of work the model brings itself; refusing an `executionId` the card does not currently list would break legitimate cases where a report names the run that is still being settled. The rule therefore lives in the tool description, the contract and the tests, not in an extra validation branch.

## Consequences

- The compression path is safe to offer the model: history shrinks, questions and report accounting stay intact.
- The second rule is a description-and-test invariant, not a code gate: changing the tool description away from the binding sentence, or deleting `tests/run-results-compression.spec.ts`, removes the only enforcement — future work must keep both.
- The live contract is `packages/dsh-tasks-flow/docs/features/reports.md`; the question data contract moved with this split to `packages/dsh-tasks-flow/docs/features/open-questions.md`. The record shape and its limits remain owned by [the run results decision](2026-12-08-task-board-run-results.md) and [the report tool decision](2026-12-08-task-board-report-tool.md).
