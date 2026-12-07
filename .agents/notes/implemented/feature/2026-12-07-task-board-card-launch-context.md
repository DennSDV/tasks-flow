# Agent Note: The card launch context on every card-pressed run

Status: implemented

## Problem

A card on the Tasks Flow board carries more than its task body. It has a description, labels, an execution target (workspace, agent preset, permission, model), a parent card it hangs under, and subtasks linked to it. The prompt a run receives, however, was the task body alone — the description, the labels' hints, the execution target and the card's own place in the board's tree were never handed to the session that was about to act.

That made a card-started run depend on the operator having distilled the card into its body. A card whose description holds the actual requirements, or whose parent card explains what the work is part of, produced a session that could not see either. The same held for the linked cards: a card that was started from a parent element, or that has subtasks of its own, said nothing about that in the prompt.

The requirement behind the change is that a run knows where it came from: which card it was started from, which parent card that card belongs to, and which cards are linked to it — and that the agent reads the card's own description before it acts, because the task body is only one part of the card.

## Decision

1. **One place composes the section.** `src/core/launch-context.ts` is the single source: `collectCardLaunchContext(tasks, cardId)` gathers the card itself, the parent card it records and the cards linked to it; `cardLaunchContextSection(launch)` renders them into one block of instruction. The host half's `promptText` appends that block at the END of the prompt when — and only when — `PromptContext.cardContext` is present. Every launch path therefore carries the same data in the same shape, and a run without that context produces a prompt byte-for-byte identical to the one it produced before.

2. **The trigger policy says what "pressed on a card" means.** `isCardLaunchTrigger` accepts `undefined` (the browser action path), `manual` and `rerun`; it refuses `schedule` (a due rule) and `tool` (a run the model asked for itself). A rework is excluded as well, because a rework continues the card's own conversation — the model is already inside that card's context, so a launch context would be noise.

3. **The context is collected when the execution opens.** `HostTaskLedger.apply` collects it in the same transaction that opens the run, and carries it on `OpenedRun.cardContext` into `TasksFlowHostService.launch()` and on into the runner's `PromptContext`. A card the board no longer holds yields no context at all; a parent card whose row is gone still leaves its id with the card, because the link is what the card records, not what the board currently shows.

4. **The section states the reading order explicitly.** It names the card's id, its parent card's id and the linked cards, and then orders the model to read that card's description, labels and execution target with `tasks_flow_get` before executing — the task body it was handed is only one part of the card.

5. **Card-controlled text is neutralized.** A linked card's title passes `escapeProvenanceDelimiter` (`src/core/provenance.ts`, shared by the host and the client half) before it reaches the prompt, so a title cannot counterfeit the board's provenance wrap.

## Alternatives considered

- **Put the launch context in front of the prompt, next to the tag section.** Rejected: the tag block is injected before the handover preamble and the body, and the launch context reads as an instruction about how to proceed rather than as part of the card's own content. Appending it keeps the card's material — tags, handover, body — in the order it had, and leaves the context as the last thing the session reads before it acts.

- **Always add the section, whatever started the run.** Rejected: a scheduled occurrence and a model-requested run are not somebody pressing a card, and a rework already sits in the card's own conversation. Adding the section there would change the prompt of every existing schedule and tool run for no gain, and it would contradict the promise that a board without this feature keeps its prompts unchanged.

- **Send the card's description and execution target inline instead of pointing at them.** Rejected: that would put card-controlled text into the prompt as authoritative content, and it would duplicate the whole description on every run. Pointing at `tasks_flow_get` keeps one source of truth for the card and lets the session read the card as it stands.

- **Collect the context in the browser and send it as part of the action.** Rejected: the browser is not the authority here — a client-asserted context would let any caller name any card as its origin. Collecting it in the ledger, where the card's own rows are read, keeps the claim the board's own state supports.

- **Let each launch path write its own version of the section.** Rejected: the same instruction written in four places drifts, and "the card data, the parent card data and the linked elements are passed identically in all scenarios" is exactly the property that a single composer gives.

## Consequences

- A run pressed on a card now ends its prompt with a block naming that card, its parent card (when it has one) and the cards linked to it, plus the instruction to read the card's description before acting. A run pressed on a subtask names the parent card it belongs to.
- The prompts of card-started runs changed, so the assertions that pinned them byte-for-byte were updated to the new shape. The prompts of runs nobody pressed on a card did not change at all.
- `PromptContext` carries an optional `cardContext`, and `OpenedRun` carries an optional `cardContext`; both are absent rather than empty when there is nothing to say.
- The section's copy is agent-facing text in the host half, not a browser string: it is not in the locale dictionaries, and it is written in English — the host half speaks to the model in one language (see `2026-12-08-task-board-english-model-prompts.md`).

## Testing

- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` pins the whole rule: the trigger policy (`undefined` / `manual` / `rerun` carry the context, `schedule` / `tool` do not); the collector (parent and linked cards, a card without a parent, a card the board no longer holds, a parent whose row is gone); the rendered section (ids, parent, linked list, the "none" marker, the read-the-description instruction, delimiter neutralization); `promptText` with and without a context; and the host-level runs — a card run carries the section, a subtask run names its parent, a tool run and a due schedule carry none.
- `packages/dsh-tasks-flow/tests/extension-launch.spec.ts`, `tests/extension-sessions.spec.ts` and `tests/host-service.spec.ts` carry the updated expectations for the card-pressed prompts.
