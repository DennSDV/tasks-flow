# Agent Note: The board speaks to the model in English only

Status: implemented

## Problem

The host half of this board composes the text a run's model receives. That text grew one section at a time, and the sections did not share a language: the card launch context, the dispatch instruction, the schedule preamble, the rework wrap, the handover preamble, the tag hints, the attachment section and the provenance wrap were written in Chinese, while the agent tool descriptions, the dispatcher preset's persona and the announcement guidance were written in English.

A model therefore met a board whose instructions arrived in two languages, and a Chinese-language section is a section a model whose working language is English reads worst — precisely the section that says what the run is and where it came from. The operator reads the board's own UI, which is localized; the model reads the prompt, which was not.

## Decision

1. **Every model-facing prompt section is English.** The host half writes one wording per section, in English: the card launch context (`src/core/launch-context.ts`), the dispatch instruction, the schedule preamble, the rework wrap, the handover preamble, the tag hints, the expected-result section and the provenance wrap (`src/host-runner.ts`), the attachment section (`src/host/attachments.ts`), the inherited-verdict note (`src/host-ledger.ts`) and the model-facing announcement (`TASKS_FLOW_GUIDANCE` in `src/index.ts`). No prompt section is written in any other language, and no second wording of the same section exists anywhere.

2. **The provenance wrap keeps its contract, in English letters.** The delimiters are `PROVENANCE BEGIN` and `PROVENANCE END`; `escapeProvenanceDelimiter` (`src/core/provenance.ts`) neutralizes them in card-controlled text exactly as before, with the space replaced by an interpunct (`PROVENANCE·BEGIN` / `PROVENANCE·END`). The property the review hardening note established — card text cannot counterfeit the board's wrap — is unchanged; only the spelling of the delimiters moved.

3. **The operator's language stays where it belongs.** The browser half keeps its own `zh` / `en` locale dictionaries for everything the operator reads, and the host's user-facing error text keeps its own wording. Neither is a prompt, and neither is localized by this decision.

4. **Non-English trigger words stay trigger words.** The announcement keeps the Chinese phrases for "task flow", "task board" and "scheduled task" as the phrases that name this plugin, because an operator who says them in Chinese must still reach the board. They are trigger words inside an English sentence, not a Chinese instruction.

5. **The freeze block is an input format, not a prompt.** The `<<<FREEZE ... >>>FREEZE` section headers (the Chinese `Goal:` / `Progress:` / `Next step:` labels) and the Host's parse errors stay as they are: a freeze block is content a user pastes from a session, its headers are a documented contract with content that already exists in the field, and the parse errors are user-facing text rather than prompt text. Translating the headers would break the blocks users already have; translating the errors alone would mix languages inside one operator-facing surface.

## Alternatives considered

- **Localize the prompt text per deployment locale.** Rejected: the prompt is not operator copy, and the board would then have to know the model's language before it composes the prompt — a per-run locale that the ledger does not carry, and that the browser half would have to assert. One language for the model is simpler, and it is the language the model is asked to work in.
- **Translate only the section this change was about.** Rejected: the board would keep a prompt whose instructions arrive in two languages, and the next section would be written in whichever language its author used. The rule is about the whole model-facing surface.
- **Keep the Chinese wrap delimiters and translate only the prose.** Rejected: the delimiters are prompt text too, and a wrap spelled in one language around prose in another is harder to read than a wrap spelled in the prose's language. The neutralization contract survives the rename unchanged, so the rename costs nothing.
- **Translate the freeze headers as well.** Rejected: the headers are the board's input contract with existing user content, and the parse errors around them are operator-facing text; changing both together would break blocks already in the field for a benefit no model sees.

## Consequences

- The prompt of every run changed where the host half wrote a Chinese section: card-started runs, scheduled runs, rework runs, runs with tag hints, runs with attachments, and runs of a continuation card. The prompts of runs that carry none of those sections did not change.
- The assertions that pinned those prompts were updated to the new wording; the sections' positions, their data and their order did not change.
- The board's Chinese-language operator surface is unchanged: the locale dictionaries, the column labels, the card views and the Host's user-facing errors keep their wording.
- The host half changed, so a running DSH service must be restarted by its owner before the new wording reaches a model.

## Testing

- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` pins the English launch-context section: the ids, the linked list, the "none" marker, the read-the-description instruction and the delimiter neutralization.
- `packages/dsh-tasks-flow/tests/claim-runner.spec.ts`, `tests/tags.spec.ts`, `tests/subtask-run.spec.ts` and `tests/attachments-execution.spec.ts` pin the English provenance wrap, tag hints, dispatch instruction, schedule preamble and attachment section.
- `packages/dsh-tasks-flow/tests/guidance.spec.ts` pins the English announcement.
- `packages/dsh-tasks-flow/tests/extension-launch.spec.ts`, `tests/extension-sessions.spec.ts` and `tests/host-service.spec.ts` carry the updated expectations for the card-pressed prompts.
