# Agent Note: The card launch context on every card-pressed run

Status: implemented

Partly superseded by [the launch context note on the feature card](2026-12-09-task-board-launch-context-feature-id.md): the section names the feature card the launched card belongs to instead of its parent card, and it has no related section any more.

## Problem

A card on the Tasks Flow board carries more than its task body. It has a description, labels, an execution target (workspace, agent preset, permission, model), a parent card it hangs under, and subtasks linked to it. The prompt a run receives, however, was the task body alone — the description, the labels' hints, the execution target and the card's own place in the board's tree were never handed to the session that was about to act.

That made a card-started run depend on the operator having distilled the card into its body. A card whose description holds the actual requirements, or whose parent card explains what the work is part of, produced a session that could not see either. The same held for the linked cards: a card that was started from a parent element, or that has subtasks of its own, said nothing about that in the prompt.

The requirement behind the change is that a run knows where it came from: which card it was started from, which parent card that card belongs to, and which cards are linked to it — and that the agent reads the card's own description before it acts, because the task body is only one part of the card.

## Decision

1. **One place composes the section.** `src/core/launch-context.ts` is the single source: `collectCardLaunchContext(tasks, cardId)` gathers the card itself, the parent card it records and the cards linked to it; `cardLaunchContextSection(launch)` renders them into one block of instruction. The host half's `promptText` appends that block at the END of the prompt when — and only when — `PromptContext.cardContext` is present. Every launch path therefore carries the same data in the same shape, and a run without that context produces a prompt byte-for-byte identical to the one it produced before.

2. **The trigger policy says what "pressed on a card" means.** `isCardLaunchTrigger` accepts `undefined` (the browser action path), `manual` and `rerun`; it refuses `schedule` (a due rule) and `tool` (a run the model asked for itself). A rework is excluded as well, because a rework continues the card's own conversation — the model is already inside that card's context, so a launch context would be noise.

3. **The context is collected when the execution opens.** `HostTaskLedger.apply` collects it in the same transaction that opens the run, and carries it on `OpenedRun.cardContext` into `TasksFlowHostService.launch()` and on into the runner's `PromptContext`. A card the board no longer holds yields no context at all; a parent card whose row is gone still leaves its id with the card, because the link is what the card records, not what the board currently shows.

4. **The section states the reading order explicitly.** It names the card's id, its parent card's id and the linked cards, and then orders the model to read that card's description, labels and execution target with `tasks_flow_get` before executing — the task body it was handed is only one part of the card.

5. **Card-controlled text is neutralized.** A card's own title — the launched card, its parent card and each linked card — passes `escapeProvenanceDelimiter` (`src/core/provenance.ts`, shared by the host and the client half) before it reaches the prompt, so a title cannot counterfeit the board's provenance wrap.

6. **The wording is the operator's to change: the section is a template the configuration document holds.** The built-in wording above is that template's default (`DEFAULT_CARD_LAUNCH_INSTRUCTION`), and the configuration surface carries a field that shows the instruction in use and lets the operator rewrite it. The surface is the settings page's plugin card and the board's own configuration window — two views of one document — so the instruction is edited where it is read. The template names the places where the facts of the run belong with the tokens `%CARD_ID%`, `%CARD_TITLE%`, `%PARENT_CARD_ID%`, `%PARENT_CARD_TITLE%` and `%LINKED_CARDS%` (no braces on purpose: the copy dictionaries interpolate `{name}`, and a token of that shape would be eaten on its way to the reader), and the board fills them in when it composes the prompt. A document that carries no instruction runs with the built-in wording, word for word the text it always had; an operator who clears the field returns to it. The instruction is read live at launch, so an edit reaches the runs that start after it and leaves the runs already in flight with the wording they started with.

7. **A fact the run does not have takes its line with it.** A line whose token has no value is left out of the section entirely: a card without a parent has no line about a parent card, rather than a line about an empty one. The operator's template therefore states what the run knows, and the model is never left guessing about a card that does not exist.

8. **Card-controlled text stays data.** The tokens are filled in one pass over the template line, and the values they carry come from the card's own rows — a card whose title happens to spell `%CARD_ID%` gets that text as its title, never a second round of substitution. Every card-controlled value is delimiter-neutralized as before.

## Alternatives considered

- **Put the launch context in front of the prompt, next to the tag section.** Rejected: the tag block is injected before the handover preamble and the body, and the launch context reads as an instruction about how to proceed rather than as part of the card's own content. Appending it keeps the card's material — tags, handover, body — in the order it had, and leaves the context as the last thing the session reads before it acts.

- **Always add the section, whatever started the run.** Rejected: a scheduled occurrence and a model-requested run are not somebody pressing a card, and a rework already sits in the card's own conversation. Adding the section there would change the prompt of every existing schedule and tool run for no gain, and it would contradict the promise that a board without this feature keeps its prompts unchanged.

- **Send the card's description and execution target inline instead of pointing at them.** Rejected: that would put card-controlled text into the prompt as authoritative content, and it would duplicate the whole description on every run. Pointing at `tasks_flow_get` keeps one source of truth for the card and lets the session read the card as it stands.

- **Collect the context in the browser and send it as part of the action.** Rejected: the browser is not the authority here — a client-asserted context would let any caller name any card as its origin. Collecting it in the ledger, where the card's own rows are read, keeps the claim the board's own state supports.

- **Let each launch path write its own version of the section.** Rejected: the same instruction written in four places drifts, and "the card data, the parent card data and the linked elements are passed identically in all scenarios" is exactly the property that a single composer gives.

- **Leave the wording fixed and let the operator only change it per card.** Rejected: the section describes how a run started from a card is to be read — a house rule of the board ("read the card first, then the body"), not a property of one card. A per-card field would have to be written on every card, and the cards nobody wrote on would keep saying the board's way anyway.

- **Give the operator a general prompt editor for the board.** Rejected: the section is one block with one job, and a free-form prompt field would let the facts of the run — the card, its parent, the linked cards — be dropped by accident, which is what the section exists to tell the model.

- **Spell the card's id and title out in the operator's own text.** Rejected: the card changes from run to run, so a spelled-out id would be wrong the next time. The template names the places and the board fills them in, which is why the tokens exist.

- **Leave an empty fact in place instead of dropping its line.** Rejected: a line about a parent card the run does not have is noise the model would have to interpret ("is the parent missing, or is the wording broken?"). The line goes, and with it the whole question.

## Consequences

- A run pressed on a card now ends its prompt with a block naming that card, its parent card (when it has one) and the cards linked to it, plus the instruction to read the card's description before acting. A run pressed on a subtask names the parent card it belongs to.
- The prompts of card-started runs changed, so the assertions that pinned them byte-for-byte were updated to the new shape. The prompts of runs nobody pressed on a card did not change at all.
- `PromptContext` carries an optional `cardContext`, and `OpenedRun` carries an optional `cardContext`; both are absent rather than empty when there is nothing to say.
- `PromptContext` carries an optional `cardLaunchInstruction` as well, and the board gains one volatile config key (`cardLaunchInstruction`) plus one runtime face of the same name. The configuration surface gains a topic with a text area: the instruction in use, editable in place. A board nobody configured keeps the built-in wording word for word, and the instruction reaches the prompt of the runs that start after the edit — the runs already in flight keep the wording they started with, because the template is read once, at launch.
- The section's copy is agent-facing text in the host half, not a browser string: it is not in the locale dictionaries, and it is written in English — the host half speaks to the model in one language (see `2026-12-08-task-board-english-model-prompts.md`).

## Testing

- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` pins the whole rule: the trigger policy (`undefined` / `manual` / `rerun` carry the context, `schedule` / `tool` do not); the collector (parent and linked cards, a card without a parent, a card the board no longer holds, a parent whose row is gone); the rendered section (ids, parent, linked list, the "none" marker, the read-the-description instruction, delimiter neutralization); `promptText` with and without a context; and the host-level runs — a card run carries the section, a subtask run names its parent, a tool run and a due schedule carry none. It also pins the configured instruction at the launch boundary: a card-pressed run carries the operator's wording with the card's facts filled in, a board with a blank instruction keeps the built-in wording, and a tool run carries neither.
- `packages/dsh-tasks-flow/tests/card-launch-instruction.spec.ts` pins the template itself: the config key's default and its stored value, the volatile flag, the built-in wording, the substitution of every token, the line that is dropped when its fact is missing, the blank instruction falling back to the built-in wording, and a card-controlled title never being filled in as a token.
- `packages/dsh-tasks-flow/tests/card-launch-settings.spec.tsx` pins the field itself: that it shows the instruction in use, that an edit is written into the configuration document, that an emptied field is unset rather than stored blank, and that an untouched field writes nothing.
- `packages/dsh-tasks-flow/tests/extension-launch.spec.ts`, `tests/extension-sessions.spec.ts` and `tests/host-service.spec.ts` carry the updated expectations for the card-pressed prompts.
