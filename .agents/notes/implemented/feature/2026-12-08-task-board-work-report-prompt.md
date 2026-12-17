# Agent Note: The card run writes down what it produced

Status: implemented

> Note: This decision is extended by [a run reads one report instruction](2026-12-08-task-board-one-report-section.md): this section is the run prompt's only report instruction, and a card that refuses a report carries no report instruction at all. The wording, the template and the four parts stay owned here. Fact: the live contract now sits in `packages/dsh-tasks-flow/docs/features/reports.md`; the built-in wording is `DEFAULT_WORK_REPORT_INSTRUCTION` (`src/core/work-report.ts`) and no longer carries the "name the place of the report in the answer" and "write once, amend through update" requirements — those semantics live in the description of the `tasks_flow_report` tool itself.

## Problem

A card keeps the results of its runs, and the model has a tool that writes them there (see [The model writes down what its run produced](2026-12-08-task-board-report-tool.md)), but nothing ever asked the model to use it. The tool existed, the field existed, and the history stayed empty: a run finished, the card kept its column and its execution record, and the next reader of the card learned that something ran and nothing about what came out of it. The report the board wanted existed as a capability, not as a behavior.

The board knows that a run happened and how it ended; it does not know which files changed, which commits were made, what the implementation steps were, or what went wrong on the way. Only the model knows that, and only the model can write it down. So the report has to be asked for — in the prompt, because the prompt is what the run reads.

The section that asks for it has to say more than "report what you did": a report whose shape is left open is a report that answers the wrong question, and a report that never says where it landed leaves the reader without a place to look.

## Decision

**Every card run the board launches carries a work-report section, and it closes the prompt.** The section is rendered by `src/core/work-report.ts` — the single source of the wording — and appended last, after the launch context: it is the instruction the run reads immediately before its work starts, and it is the one that says what the run owes the card when the work is done. It is also the run prompt's only report instruction: no other paragraph asks for a report, so a run reads the request once (see [a run reads one report instruction](2026-12-08-task-board-one-report-section.md)). A card that refuses a report carries no section at all — the board-wide request yields to the card's own answer.

**The report states four things, in this order.** `WORK_REPORT_PARTS` is the one list: the tasks the run performed, the changes it made, the results it obtained, and the important deviations or problems it hit. A part with nothing to report says so plainly ("none"), and a run that could not finish says what stopped it — the report is written either way, because a report that says nothing happened is still the truth the next reader needs.

**The report is written with the board's own report tool, on the card the run is running.** The section names the tool and the card id, and gives the call: `tasks_flow_report({ action: 'record', taskId, summary, steps, files, commits })`. The report lands in the card's run-result history (see [A card keeps the results of its runs](2026-12-08-task-board-run-results.md)), which is not frozen content, so it can be written while the run is still open.

**The run names the place in its final answer.** The tool reports the id of the result it recorded; the section asks the run to state the card id and that result id, so the reader of the final answer knows where to look instead of guessing.

**One report, not many.** The section asks for a single report and says that a correction rewrites that same result with `update` rather than appending a second one: the history of a card is the card's own, and a run that appends on every thought leaves the reader guessing which entry is the truth.

**The section is added exactly when the board can store a report.** The runner reads one runtime face at launch — `TasksFlowRuntimeFaces.reportTool`, fed by the tool registration state in `src/index.ts` — and a deployment that serves no tool registry keeps the prompt it always had. A prompt never demands a report the board cannot store, and the model is never asked to call a tool its session does not have.

**The wording is the operator's to change: the section is a template the configuration document holds.** The built-in wording above is that template's default, and the board's configuration surface carries a field that shows the instruction in use and lets the operator rewrite it. The surface is the settings page's plugin card and the board's own configuration window — two views of one document — so the instruction is edited where it is read. The template names the card's place with the token `%CARD_ID%` (no braces on purpose: the copy dictionaries interpolate `{name}`, and a token of that shape would be eaten on its way to the reader), and the board fills in the card's id, delimiter-neutralized, when it composes the prompt. A document that carries no instruction runs with the built-in wording, word for word the text it always had; an operator who clears the field returns to it. The instruction is read live at launch, so an edit reaches the runs that start after it and leaves the runs already in flight with the wording they started with.

## Alternatives considered

**Let the Host write the report when the run settles.** Rejected: the Host knows that a run happened and how it ended, but not what the work produced; a summary synthesized from the transcript would be the excerpt the execution summary already carries, and it would have to be guessed while the run is still open.

**Let the browser write the report.** Rejected: a person cannot know what an autonomous run produced, and a manual entry would be indistinguishable from the model's own account.

**Write the report into the card's description.** Rejected: the description is frozen card content, so it cannot be written while the run is open — which is exactly when the model has something to say — and it is the card's own instruction text, which the next run reads as a task rather than as a record of the last one. The run-result history exists for exactly this and is not frozen.

**Ask for the report in the tool description instead of the prompt.** Rejected: the tool description is read by every session that can call the tool, including sessions that never touch this card, and it says what the tool does rather than what this run owes this card. The board's own announcement (`TASKS_FLOW_GUIDANCE`) has the same problem: it is opt-in and host-wide.

**Make the report section opt-in per card.** Rejected: the report is a property of the run, not of the card's author. A card nobody filled in still produces work worth writing down, and an opt-in field would leave the unattended and scheduled runs — the ones nobody watches — without a record.

**Leave the report's shape to the model.** Rejected: an open-ended report answers whatever the model finds worth saying. The four parts are what a reader of the card needs, and stating them in the prompt is the only way the reader gets them.

**Spell the card's id out in the operator's own text.** Rejected: the card changes from run to run, so a spelled-out id would be wrong the next time. The template names the place and the board fills it in, which is why the token exists.

**Give the operator a general prompt editor.** Rejected: the section is one paragraph with one job, and a free-form prompt field would let the report's parts, the tool and the place be dropped by accident — the four parts are what makes the report readable.

## Consequences

- Every prompt of a card run grows by the report section (a dozen lines of English) whenever the board's tools are registered, which is the default. A deployment without a tool registry keeps its prompts byte-for-byte, and a card that refuses a report carries no section.
- The board gains one core module (`src/core/work-report.ts`) and one runtime face (`reportTool`); the ledger, the protocol and the tool surface are unchanged.
- A card's run-result history now fills on its own: the model writes the report the board asked for, and the history says what the run produced instead of staying empty.
- The report is still the model's own account: nothing is recorded automatically, and a run that ignores the instruction leaves the history empty.
- The board gains one volatile config key (`workReportInstruction`) and one runtime face of the same name, and its configuration surface gains a topic with a text area: the instruction in use, editable in place. A board nobody configured keeps the built-in wording word for word.
- The instruction reaches the prompt of the runs that start after the edit; the runs already in flight keep the wording they started with, because the template is read once, at launch.
- Required verification: `packages/dsh-tasks-flow/tests/work-report-prompt.spec.ts` covers the section at the prompt boundary: that a run whose board can store a report is asked to write one on that card, that the four parts are named in order, that the prompt names where the report lands and asks for that place in the final answer, that a deployment without the report tool keeps the prompt it had, that the section closes the prompt, that an operator's own instruction reaches the prompt with the card's id filled into the token, that a card which asks for a report gets one report instruction and not two, and that a card which refuses a report gets no report instruction. `packages/dsh-tasks-flow/tests/work-report-settings.spec.tsx` covers the field itself: that it shows the instruction in use, that an edit is written into the configuration document, and that an emptied field is unset rather than stored blank. `packages/dsh-tasks-flow/tests/work-report-config.spec.ts` covers the config key, and `packages/dsh-tasks-flow/tests/board-configuration-window.spec.tsx` covers the same field in the board's configuration window.
