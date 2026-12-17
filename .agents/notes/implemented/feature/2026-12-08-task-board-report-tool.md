# Agent Note: The model writes down what its run produced

Status: implemented

## Problem

A card keeps the results of its runs (see [A card keeps the results of its runs](2026-12-08-task-board-run-results.md)), but nothing could put a result there. The field existed, the load path repaired it, and the bounds were decided — and there was no way to write a single record into it. The model, the only party that knows what the run just did, had no way to say so.

The write entry could not be the browser (a person cannot know what an autonomous run produced) and it could not be the ledger on its own (the ledger cannot ask the model what happened). It has to be a model-facing tool, and the tool has to obey the same board rules as every other mutation: the same Host ledger, the same wire gate, the same refusals.

A second question follows from the first: who may change a record afterwards? A record carries text (what was done, the steps, the files, the commits) and it carries facts of the run (when it was written, the prompt it was given, the execution and the session it belongs to). The text is the model's own wording and may be corrected; the facts are the evidence the history exists for and may not be rewritten by hand.

## Decision

**The ninth model-facing tool is `tasks_flow_report`.** It is registered in `src/host/agent-tools.ts` beside the eight existing tools, under the same `enabled` switch, and its description opens with `TASKS_FLOW_BOARD_SCOPE` so the tool surface keeps naming its own board. It carries four operations: `record` appends one result, `update` rewrites the text of one result, `delete` removes one result and `clear` empties the history. It is not a `tasks_flow_manage` action: it moves no card, changes no column, and touches no lifecycle.

**The write goes through the same Host service as every other mutation.** The tool builds a `report-result` action and hands it to `TasksFlowHostService.apply`, which validates it against the action table and lets the ledger write it. No rule about the history is decided at the tool: the tool only maps model parameters onto the action.

**The rules live in one use-case module.** `src/core/use-cases/task-result.ts` holds `applyReportResult`, the single place that decides what a report action does: the card must exist and must not be archived, a record must carry a summary, an id may not name two records of the same card, and the record is bounded by the same `normalizeRunResults` repair pass every stored record goes through. The ledger calls it, the wire gate mirrors it, and the tool refuses by its refusals — none of them decides the rules a second time.

**The wire gate is strict.** `src/protocol.ts` carries the `report-result` member of the action union and its own gate: each operation accepts exactly its own keys, a record accepts `resultId`, `summary`, `steps`, `files`, `commits`, `prompt`, `executionId` and `sessionId`, a patch accepts only `summary`, `steps`, `files` and `commits`, and a wrongly typed field or an unknown key is refused instead of being dropped.

**Only the text may be rewritten.** `update` touches the summary and the three lists. The prompt snapshot, the writing instant, the execution id and the session id are facts of the run: a patch that names one of them is refused by name, and the board's own stamps (`createdAt`, `editedAt`) are never written by hand at all.

**The field stays unfrozen.** The history is not frozen card content, so a result may be written while the execution is still open — which is exactly when the model has something to say. The one card that refuses every report action is an ARCHIVED card, which is immutable as a whole.

**Nothing is recorded automatically.** A run that never calls the tool leaves no result on the card. The history says what the model reported, not what the board inferred.

## Alternatives considered

**Let the Host write a result when a run settles.** Rejected: the Host knows that a run happened and how it ended, but it does not know what the work produced — which files changed, which commits were made, what the implementation steps were. A summary synthesized from the transcript would be the same excerpt the execution summary already carries, and would have to be guessed while the run is still open. The model is the only party that knows, so the model is the only writer.

**Let the browser write results.** Rejected: a person cannot know what an autonomous run produced, and a manual entry would be indistinguishable from the model's own account. The history would stop being evidence of the run.

**Put the write inside `tasks_flow_manage` as another action.** Rejected: `tasks_flow_manage` is the lifecycle surface — it moves cards between columns, archives them and settles executions. A result is not a status change, and folding it in would blur a status move with a note about the work, making the refusal vocabulary of the two indistinguishable for the model.

**Let `update` rewrite the facts of a run as well.** Rejected: the prompt snapshot, the execution id and the session id are what make a record auditable against the run that produced it. A hand-edited fact would turn the history into a claim rather than a record, and nothing would be able to tell the difference afterwards.

**Freeze the history together with the card content.** Rejected: the content gate refuses an edit under an open execution, and a result is written precisely while the run is open. The field stays outside `TASK_FROZEN_FIELDS`; an archived card remains the single immutable case.

**Mint the record id inside the ledger.** Rejected: the caller needs the id back to address the record later — an `update` or a `delete` names it. The tool mints it (a UUID) and the board reports it, so the identifier that addresses a record is the one the writer was told.

**Add a separate per-operation tool.** Rejected: four tools for one field would widen the tool surface four times over for one action, and the operation belongs in the parameters, as it already does for the other tools of this board.

## Consequences

- The tool surface of this board grows from eight tools to nine; the description of the new one names the board like every other, and the guidance that lists the tool names grows with it.
- The board gains one use-case module (`src/core/use-cases/task-result.ts`), one action kind (`report-result`) and one tool (`tasks_flow_report`); no execution, prompt or scheduling path changes.
- The rules of the history are decided once. A future surface — a browser panel, an extension provider — must call `applyReportResult` rather than re-derive the bounds.
- The record id is the handle: the tool reports it, and `update` and `delete` address the record by it.
- The tool is asked for, not just available: every card run the board launches carries a work-report section that requires the report and names this tool. See [The card run writes down what it produced](2026-12-08-task-board-work-report-prompt.md).
- Required verification: `packages/dsh-tasks-flow/tests/report-result.spec.ts` covers the append order, the missing summary, the preserved facts, the trimming and bounds, the duplicate id, the write under an open execution, the text-only edit, the refused fact edit, the delete and clear, the archived card and the unknown card, plus the wire gate (the accepted record action, the refused unknown key, the refused wrongly typed payload and the accepted clear). `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` covers the tool itself: the record read back through `tasks_flow_get`, the edit that keeps the prompt snapshot, the delete that leaves the other results, the clear, the missing summary, the unknown card and the archived card. `packages/dsh-tasks-flow/tests/second-result.spec.ts` covers a card that ran twice: the second report lands next to the first one, the card reads both back through the tool, and both survive a restart that reads the ledger from disk.
- 2026-12 fact update (the decisions above stand; the live contract is `packages/dsh-tasks-flow/docs/features/model-surface.md`): the surface grew to ten tools with `tasks_flow_review`; this tool now carries six operations — `record`, `update`, `delete`, `clear` plus `resolve-question` and `answer-question`, which the open-question interface added ([Open question actions and escalation carry-over](2026-12-13-open-question-actions-and-escalation-carry-over.md)). `answer-question` writes a `kind: 'explanation'`, `author: 'model'` entry and never changes the question status; naming the author in a request is refused (`not-your-voice`) and the `decision` flag is refused by this tool (`decision-is-the-operators`) — closing and deciding belong to the person at the board. The refused fact edit carries the code `fact-not-editable`. An `update` rewrites the TEXT of one result only; after `MAX_REPORT_CHECK_RETURNS = 3` report-check returns the card stays with a person.
