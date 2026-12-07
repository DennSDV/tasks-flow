# Agent Note: A card states its expected result

Status: implemented

## Problem

A board card tells the model what to do: a title, a description and a prompt. None of those answers the question the person who wrote the card actually has — "how will I know that this is done?" The prompt states the work; it does not state the outcome that would make the work acceptable. So a run can satisfy its instructions and still miss what the card was for, and the person reading the result has to judge it alone.

The board had no place to write that outcome down. Writing it into the prompt worked, but it destroyed the distinction between the instruction and its yardstick: the model was asked to perform a task and, in the same breath, to be told what "done" meant, with no way to tell instruction from criterion. Writing it into the description was the same problem in a different field, and neither field let the card be read as "the work" plus "the acceptance" side by side.

The board had also deliberately retired its heavier machinery for this question. The `/goal` run mode and the judge-based acceptance subsystem were removed in [Remove task-board /goal runs and goal acceptance](../simplification/2026-11-11-remove-task-board-goal-run-and-acceptance.md): a second model call, a verdict written into the execution record, a settings surface and a wire action, all of it inert for every default card run. That retirement was right for what it was — a verdict-producing subsystem that cost a model call per run and needed manual intervention when it misfired. But it left the underlying need unanswered: a card still could not say what a correct outcome looks like.

That retirement note describes the upstream `dsh-task-board` package, whose ledger stayed at `schemaVersion: 7` and whose rejected alternative included "bump the ledger schema to v8". This board is the independent `dsh-tasks-flow` product with its own ledger at `$DSH_HOME/tasks-flow/ledger-v2.json`, so its v8 is that ledger's own next generation for a field this board ADDS — a different fact from the retired package's schema, and not a resurrection of the rejected alternative. The rejected reasoning still holds here in the form it was written: stripping an optional legacy property needs no schema bump, and this change is not stripping anything — it adds a field, and an added field on a document format the ledger versions is exactly what a version is for.

## Decision

**A card carries an optional expected result, and the Host hands it to the running model.** `TaskRecord.expectedResult` is a trimmed string, written by the person who creates or edits the card. The Host composes it into the run prompt as one English section (`expectedResultPromptSection` in `src/host-runner.ts`): the expectation itself, and an instruction to check the work against it, to verify that every requirement of the task is covered, and to say so in the final answer. The section sits between the card body and the launch-context section, so it reads as part of the card rather than as trailing metadata.

**The field is additive, and a card without it behaves exactly as before.** A card written before the field existed has no expectation, gets no prompt section, and its prompt is byte-for-byte what it was. The create path omits a blank expectation instead of storing an empty one; the load repair drops a non-string or blank value rather than rejecting the row. The ledger schema moves from v7 to v8, and every older generation (v2 through v7) migrates losslessly through the existing normalization pass.

**The expectation is card content, so it inherits the content gate.** It is part of `TASK_FROZEN_FIELDS`: never editable while a run is open, never editable on an archived card, editable between runs like the prompt (the execution record snapshots the prompt it was opened with, so a later edit shapes only the next run). A patch that touches it counts as a content patch. On update, blank text CLEARS the field — the card then hands its run no yardstick at all — while `undefined` keeps the current value.

**The card's own surfaces carry it.** The create and edit forms render it as a three-row text field beside the title, description and prompt; the create payload sends it only when it is non-blank, and the edit payload sends it only when it differs from what the card holds. The detail view renders it as its own section, shown only when the card has one. The operator's copy lives in the `zh` / `en` locale dictionaries and the `ru` mirror; the model's copy is the English prompt section, one wording, as [the board speaks to the model in English only](2026-12-08-task-board-english-model-prompts.md) requires.

**The agent tool surface carries it too.** `tasks_flow_create` accepts an `expectedResult` (omitted when blank), `tasks_flow_update` accepts one (an empty string clears it), and `tasks_flow_get` returns it with the rest of the card. An agent that writes a card can therefore state the outcome it is asking for, in the same call.

**The external provider face carries it as well.** A provider already READS the field — `tasks.list` and `tasks.get` return the whole `TaskRecord` — so a read-only face would be an asymmetry: a provider could see a yardstick it could not write. `tasks.create` therefore accepts `expectedResult` in its draft (a blank one is left out) and `tasks.patchContent` accepts it in its patch (an empty string clears it, an absent one leaves the card as it was). Both travel under the same content gate as the title, the description and the prompt: a provider cannot rewrite the yardstick of a card that already started executing. The contract version stays 1 — the addition is an optional member of an existing face, not a new one.

## Alternatives considered

**Reintroduce the judge-based acceptance subsystem.** Rejected: it was removed for good reasons — a second model call per run, a verdict written into the execution record, a settings surface and a wire action, and manual intervention when the verdict misfired. The need behind it is real, but the need is for the card to STATE its outcome, not for the board to produce one.

**Ask the model to judge itself with no statement of what "done" means.** Rejected: "check that you met the requirements" has no referent. Without a written expectation the instruction degenerates into restating the prompt, and the model can only report that it did what it was told.

**Fold the expectation into the prompt text.** Rejected: it destroys the distinction between the instruction and its yardstick. A separate field keeps the two apart in the ledger, in the form, in the detail view and in the prompt, so the operator can see what the card asks for and what it asks the run to reach.

**Keep it in the description.** Rejected for the same reason, plus one more: the description is background prose, and a criterion hidden in prose is a criterion nobody checks.

**Make it required.** Rejected: most cards are one-line maintenance work whose prompt already says everything needed. A required field would push every one of them through a ritual, and would give the existing cards — which have no expectation and run correctly today — a change in behaviour they did not ask for.

**Let a blank update keep the current value, symmetric with the other content fields.** Rejected: the other content fields cannot be cleared, because their emptiness would be meaningless. This one can: "the card states no expectation" is a meaningful state, and it is the state a person reaches for when they want to withdraw a criterion. Blank therefore clears, and `undefined` (the key absent) keeps.

**Let the model report a structured verdict.** Rejected: that is the acceptance subsystem again under a smaller name — a contract to maintain, a field to parse, a failure mode to handle. The board asks for a plain sentence in the final answer, which the model produces anyway.

**Leave the external provider face out of it.** Rejected: a provider already reads the field, because `tasks.list` and `tasks.get` return the whole card. A face that could see a yardstick but not write one would be an asymmetry the provider would have to work around, and the field is card content — the same content `patchContent` already edits. The addition is an optional member of an existing face, so the contract version does not move.

**Add the field without bumping the schema version.** Rejected for THIS ledger: the board's own ledger already versions its document format (v2 through v7 each added something), and a new optional field on a versioned document is exactly what a version is for. The "no bump needed" reasoning that applied to the retired package's stripped legacy properties applies to REMOVING an optional property, not to adding one; here the field is part of the format from now on, and a ledger that says v7 while carrying a v8 field would make the version a lie about the format's shape. The migration itself is the existing lossless normalization pass, and every older generation loads unchanged.

## Consequences

- A card can state what a correct outcome looks like, and the running model reads that statement and is told to check its work against it and to cover every requirement of the task.
- Cards without the field are unaffected: no prompt section, byte-identical prompt, same behaviour as before the field existed.
- The ledger schema is v8; a v7 document migrates losslessly on the next Host start, and a card's expectation survives the migration.
- The expectation is content: it is locked while a run is open and on archived cards, and it is editable between runs like the prompt.
- The operator's surface grows by one field in the create and edit forms, one section in the detail view, and three locale keys in each of `zh`, `en` and `ru`.
- The host half changed, so a running DSH service must be restarted by its owner before the new section reaches a model.

## Testing

- `packages/dsh-tasks-flow/tests/expected-result.spec.ts` pins the field end to end: the wire gate accepts the key in create input and in an update patch and refuses a non-string value; a card created with a padded expectation keeps it trimmed and a blank one is absent; an update replaces, keeps and clears it; a patch on it counts as a content patch; the run prompt of a card with an expectation carries the English section and the instruction to check the work against it; the run prompt of a card without one is byte-for-byte the bare instruction.
- `packages/dsh-tasks-flow/tests/expected-result-ui.spec.tsx` pins the operator's surfaces: the create form sends the expectation only when it says something, the edit form sends it only when it changed and clears it when emptied, and the detail view shows it as its own section — and shows no section at all when the card states none.
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` and `tests/extension-contract.spec.ts` pin the two model- and provider-facing surfaces: creating a card with an expectation, reading it back, replacing it and clearing it; a provider's draft carrying one, a blank one storing nothing, a provider patching it, and the content gate refusing the patch on a card that already started executing.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` pins the migration: a v7 document keeps every card, only a card that stated an expectation keeps it, a blank one is dropped instead of rejecting the row, and the document is written back as v8.
- The package's ledger, protocol, host and client suites carry the v8 schema fixtures and assert the migration of older generations.
