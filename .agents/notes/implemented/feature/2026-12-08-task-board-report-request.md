# Agent Note: A card asks its run to report the result

Status: implemented

> Note: The prompt placement recorded here is superseded by [a run reads one report instruction](2026-12-08-task-board-one-report-section.md): the card-level prompt section is gone, and the card's request now decides whether the board's one work-report section is included. This note still owns the field itself — its tri-state shape, its content gate, the dispatch naming and the operator's surfaces. Fact: the live contract now sits in `packages/dsh-tasks-flow/docs/features/reports.md`, and the current owner of the `report-missing` failure gate is [stage automation takes over the gates](2026-12-10-task-board-stage-automation.md) — what this note shipped as a request later became a gate; the decision recorded here stands unchanged.

## Problem

The board already asks every run it launches to write a work report (see [the work-report prompt decision](2026-12-08-task-board-work-report-prompt.md)), and the model can write that report down with `tasks_flow_report` (see [the report tool decision](2026-12-08-task-board-report-tool.md)). But that request is board-wide and global: it comes from the board's own work-report instruction, which the operator edits in one settings field, and it applies to every card the board runs. A card that wants a written result, a card that wants none, and a card whose own prompt forbids one were all treated the same.

Cards differ. Some work is worth a written outcome — "what did the last attempt change?" is a question the run results answer and the final chat answer does not. Other work must stay silent: a card that only pokes at a build, or one whose own prompt says "do not report anything", would be pushed against the board's global instruction. The board had no per-card way to say either thing, and the only lever was the one global instruction — which then applied to every other card as well.

## Decision

**A card carries an optional report request, and the card's request decides whether the run is asked for a result.** `TaskRecord.reportResults` is a tri-state boolean: `true` means this card wants a result written down, `false` means this card explicitly does not, and an absent field means the card says nothing about it. The request no longer has a paragraph of its own in the prompt: the run carries the board's one work-report section (see [a run reads one report instruction](2026-12-08-task-board-one-report-section.md)), and a card that says `false` carries no report instruction at all.

**The request is a request, not a gate.** The card's own instruction wins over the board's request: if the card's own prompt forbids writing a report, that instruction wins. The Host never fails a card because it wrote no report, and the tool stays the only way a result reaches a card. A soft request that the card may refuse is what makes the field safe to set on every card by default.

**The field is card content, so it inherits the content gate.** It is part of `TASK_FROZEN_FIELDS`: never editable while a run is open, never editable on an archived card, editable between runs like the prompt. A patch that touches it counts as a content patch. On update, `undefined` keeps the current value and an explicit `false` withdraws the request — the field's absence and its `false` are different states, and the card keeps whichever it was given.

**A card that refuses the report carries no report instruction; a card without the field carries the board's one.** A card without the field runs with the board's work-report section and nothing else, so its prompt is exactly what it was before this field existed; a card that says `false` runs with no report instruction at all.

**The dispatch section names the report tool for the subcards that asked for it.** When a run dispatches unfinished subcards, a subcard whose own card turned the request on is named as one whose result has to be written with `tasks_flow_report`. A dispatch with no such subcard keeps its paragraph byte-for-byte what it was.

**The operator's own surfaces carry it.** The create and edit forms render it as a switch beside the description and the prompt, with a one-line hint. A new card asks for a report by default; the create payload sends the request only when it is on, and the edit payload sends it only when the operator changed it. The opened card carries the same switch in its right column, with the launch parameters (workspace, preset, permission, model, reasoning effort), and writes the value through as soon as it is toggled, so the request can be turned on or taken back without opening the edit dialog. Because the request is card content, that switch is disabled while a run is open — with one line saying why — and an archived card has no switch at all. The right column carries only the one-line form of the explanation; the full one rides the switch's tooltip, like the other long hints of that column. The operator's copy lives in the `zh` / `en` locale dictionaries and the `ru` mirror; the model's copy is the English prompt section, one wording, as [the board speaks to the model in English only](2026-12-08-task-board-english-model-prompts.md) requires.

**The agent tool surface carries it too.** `tasks_flow_create` accepts a `reportResults`, `tasks_flow_update` accepts one, and `tasks_flow_get` returns it with the rest of the card. An agent that writes a card can therefore say whether that card wants its result written down.

**The ledger schema moves from v10 to v11.** The field is additive: every older generation (v2 through v10) migrates losslessly through the existing normalization pass, and a card without the field still has none after the migration. The load repair drops a non-boolean value rather than rejecting the row.

## Alternatives considered

**Use the global work-report instruction alone.** Rejected: it is board-wide by construction. A card that must stay silent cannot opt out of it without changing the instruction for every other card, and a card that wants a written outcome cannot ask for one without changing the instruction for every other card either.

**Make the board record the result automatically.** Rejected: the board does not know what a run produced — only the model does. An automatic record would either restate the execution summary or guess at the changed files, and the run results exist precisely to carry the model's own account.

**Make the request a gate — fail the card that wrote no report.** Rejected: a card whose own prompt forbids reporting would then be guaranteed to fail, and the field would need to be turned on for every card that wants a result, turning a soft request into a second completion criterion with all the machinery that entails. The field is a request the model may decline.

**Make the field a closed two-value switch that defaults to "yes".** Rejected for the stored shape: the tri-state keeps "the card says nothing" and "the card says no" apart, and only `true` produces a prompt section. A two-value switch would have to store `false` on every old card to mean "nothing", which would rewrite the meaning of every existing row.

**Put the request in the card body or the description instead of its own field.** Rejected: it would again mix the instruction with the instruction about the instruction, and the board could no longer tell a card that wants a report from a card that merely mentions one.

**Let the section say "you must".** Rejected: the model cannot be made to comply, and a hard-sounding instruction that the model may still ignore is worse than an honest request that names the exception the card itself may state.

## Consequences

- A card can ask for its result to be written down, and the running model is told which tool to call, on which card, and with what — in the board's one report instruction.
- A card can also say no: a card with `reportResults === false` gets no report instruction at all, and a card whose own prompt forbids reporting keeps that instruction.
- Cards without the field are unaffected: the board's one report section and nothing else, byte-identical prompt, same behaviour as before the field existed.
- The ledger schema is v11; a v10 document migrates losslessly on the next Host start, and a card's request survives the migration.
- The request is content: it is locked while a run is open and on archived cards, and it is editable between runs like the prompt.
- The operator's surface grows by one switch in the create and edit forms, one switch in the card's right column, and the locale keys that carry them in each of `zh`, `en` and `ru`.
- The dispatch section gains one sentence when a dispatched subcard asked for a report, and stays byte-identical when none did.
- The host half changed, so a running DSH service must be restarted by its owner before the new behaviour reaches a model.

## Testing

- `packages/dsh-tasks-flow/tests/report-results.spec.ts` pins the field end to end: the wire gate accepts the key in create input and in an update patch and refuses a non-boolean value; a card created with the request keeps it and a card created without it carries none; an update turns the request on, takes it back, and keeps it when the patch says nothing; a patch on it counts as a content patch; the run prompt of a card that asked for a report carries exactly one report instruction, naming the tool, the card and the four report parts; the run prompt of a card that refused it carries none; the run prompt of a card without the field carries the board's one report instruction and is otherwise byte-for-byte the bare instruction; the sections follow the card body, the expected result, the launch context and then the work-report section in that order; the dispatch section names the report tool only for a subcard that asked for one.
- `packages/dsh-tasks-flow/tests/report-results-ui.spec.tsx` pins the operator's surfaces: a new card asks for a report by default, a card created with the switch off carries no request at all, the edit form sends nothing when the switch was untouched, and it sends the value when the operator turned it on or took it back. The opened card carries the switch in the right column: it shows the card's own state, turning it writes the value through right away, a card with an open run cannot change it (the switch is locked and says why), and an archived card has no switch at all.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` and `tests/run-results.spec.ts` carry the v11 schema fixtures and assert that older generations migrate into it.
