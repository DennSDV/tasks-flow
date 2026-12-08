# Agent Note: A run reads one report instruction

Status: implemented

> Note: This decision partially supersedes [a card asks its run to report the result](2026-12-08-task-board-report-request.md): the card-level prompt section that note described is gone, and the card's request now decides whether the board's one work-report section is included. That note still owns the field itself (its tri-state shape, its content gate, the dispatch naming and the operator's surfaces). This note also extends [the work-report prompt decision](2026-12-08-task-board-work-report-prompt.md), which still owns the wording, the template and the report's four parts.

## Problem

A card run's prompt carried two separate instructions to write a report.

The first came from the board: the work-report section (see [the work-report prompt decision](2026-12-08-task-board-work-report-prompt.md)), rendered from the operator's `workReportInstruction` setting, appended last, and present on every run the board launches.

The second came from the card: `reportResultsPromptSection` in `src/host-runner.ts`, rendered whenever `TaskRecord.reportResults === true` and placed between the expected result and the launch context. It named the same tool, the same card and the same four report parts.

A card with the request turned on therefore read "write a report" twice, in two different wordings, from two different places. The two instructions could disagree: the operator's template might say something the card-level paragraph did not say, and a model reading both had no way to tell that the second one was not an additional deliverable. The run's own prompt claimed to name one place the report lands, while carrying two instructions to produce one report — and the board's own rule has always been one report per run, amended with `update` rather than appended as a second result.

The duplication was not a wording problem. It was two owners for one instruction.

## Decision

**A run prompt carries exactly one report instruction: the board's work-report section.** The card-level section is deleted. `src/host-runner.ts` no longer renders a paragraph of its own for `reportResults`, and `workReportPromptSection` is the only place a report instruction enters a prompt.

**The card's own answer decides whether that section is included.** `workReportPromptSection(task, target)` returns nothing when `task.reportResults === false`: a card that refuses a report gets no report instruction at all, not even the board-wide one. A card with `reportResults === true` and a card without the field both run with the board's one instruction — the card's "yes" is what the board-wide request already says, so it needs no second paragraph.

**The board's wording stays the single wording.** The section is still rendered by `src/core/work-report.ts` (the operator's template), still names the tool, the card and the four parts, and still closes the prompt. Nothing about the section's text changed; what changed is that no other paragraph competes with it.

**The prompt's section order is unchanged otherwise.** The card body, the expected result, the launch context and then the work-report section. The card's report request no longer appears as a section between the expected result and the launch context, because it is no longer a section.

**The dispatch section keeps naming the report tool.** A dispatched subcard whose own card asked for a report is still named in the parent's dispatch section as one whose result has to be written with `tasks_flow_report`. That sentence names a different card and a different run — the dispatched subcard's own run — so it is not a second instruction for the running card, and it stays.

**The card's request is still a request, not a gate.** The Host never fails a card because it wrote no report.

## Alternatives considered

**Keep both sections and let the model pick.** Rejected: two instructions that name the same tool, the same card and the same four parts are not two deliverables, and the model cannot be asked to choose between them. The operator's own template is the wording the operator owns; the card-level paragraph was a second, board-authored wording of the same request, and it drifted from the first as the board's section evolved.

**Keep the card-level section and drop the board-wide one.** Rejected: the board-wide section is the one the operator writes and edits in one settings field, and it is the one that exists on cards that say nothing about reporting. Making the card-level paragraph the only instruction would leave every card without the field running with no report request at all, which is the opposite of what the board's work-report decision established.

**Merge the two into one section whose wording depends on the card.** Rejected: the section's text is the operator's template, read from the configuration document at launch. Making the card change the wording would give a card an input into a template the operator owns, and it would make the prompt's report paragraph depend on card content that any editor can change — a much larger surface than the field needs.

**Keep the card-level section but only when the board has no work-report section.** Rejected: it would make the same request have two possible wordings depending on deployment state, so the prompt a model reads would change shape with the configuration rather than with the work.

**Let the card's request be appended to the board's section as one sentence.** Rejected: the board's section is a template with a `%CARD_ID%` token and a fixed shape; a card-driven sentence inside it would put card content into an operator-owned template and reintroduce a second instruction inside the one that is supposed to be single.

## Consequences

- A card run's prompt carries one report instruction instead of two. The card-level paragraph (`Result report (this card asks for one):`) is gone from every prompt.
- A card with `reportResults === false` carries no report instruction at all — the board-wide section is suppressed for it. Before this change the board-wide section was still there, so the card's refusal did not silence the board's request.
- A card with `reportResults === true` and a card without the field carry the same single section, with the operator's wording.
- The prompt of a card without the field is byte-for-byte what it was when the work-report section was the only report instruction; the card-level section is simply absent from the comparison, since it never applied to such a card anyway.
- The dispatch section is unchanged and still names the report tool for a subcard that asked for a report.
- The host half changed, so a running DSH service must be restarted by its owner before the new prompt reaches a model.
- The card's report request remains card content: `TASK_FROZEN_FIELDS`, the content gate, the tri-state patch semantics, the operator's switches and the schema version are untouched.

## Testing

- `packages/dsh-tasks-flow/tests/report-results.spec.ts` pins the single instruction: a card that asked for a report and a board that asks for one produce exactly one `tasks_flow_report({ action: 'record', taskId: '<card id>'` call in the prompt and no card-level report paragraph; a card that refuses the report and a board that asks for one produce no report instruction at all; a card without the field and a board that asks for one produce exactly one; the sections follow the card body, the expected result, the launch context and then the work-report section.
- `packages/dsh-tasks-flow/tests/work-report-prompt.spec.ts` pins the same boundary from the board's side: an operator running a card that asks for a report gets one report instruction, not two, and an operator running a card that refuses a report gets no report instruction.
