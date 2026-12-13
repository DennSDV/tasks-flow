# Agent Note: A run that answers an open question carries the answer, never the prompt of the card

Status: implemented

Partial supersession of [the question-scoped continuation runs](../feature/2026-12-13-question-scoped-continuation-runs.md): that note owns why an answer is a run of its own, how the conversation is chosen and which gates apply; this one changes the single fact that a conversation which did not raise the question was given the card's whole run prompt beside the question block. The rest of that note stands, and its facts are corrected in place.

## Problem

An open question is answered from the results of a run: the person presses Explain, or types an instruction into the session. The board then chose a conversation by the rule of the redesign — the session that raised the question, else the card's newest usable session, else a fresh one — and only the first of those was given the question block alone. Every other answer was handed the card's full run prompt: the body of the card, its expected result, its tags and skills, its launch context, framed by the block header that says "the card's own task is above".

That prompt is the instruction to *do the work of the card*, and an answer is not that work. The model read its task a second time, in a run whose whole purpose was one sentence of it, and did what a run holding the card's task does: it took up the card again instead of answering the question, and the answer of a card that had already merged was a re-run of merged work. Cost went with it: each repeat request — a question explained twice, an instruction followed by another instruction — paid for the whole prompt of the card again, so the operator's cheapest correction cost the most expensive run.

The bug was invisible in the case the feature was demoed with. A question answered in the session that raised it was already minimal; the repeated prompt appeared only on the fallback and the fresh route, which is exactly where a person presses the button when the old conversation is gone.

## Decision

**The prompt of an answer is the question block plus the facts of this execution, in every route.** `promptText` (`src/host-runner.ts`) returns for `context.continuation` before any card content is composed: the isolation section (where this run works, since a card whose checkout the merge closed is re-isolated for the answer), the launch gate's preamble, the artifacts directory of this run, and the block itself. No card body, no expected-result section, no tags, no skills, no handover, no schedule, no launch context, no report duty, and no `RUN_INSTRUCTION_BLOCK_HEADER` — the header states that the card's task is above, and here it is not.

**A conversation that did not raise the question is given a pointer instead of a copy.** `questionContinuationPromptSection` carries `cardId` — the card the prompt is composed for — and when `continued` is false it states that this run answers one open question of the card `#<id>`, not the card, and orders the run to read that card with `tasks_flow_get` before acting: the task, the expected result, the history of the question, the labels and the execution target are all on the board. The wording never claims the conversation has never seen the card, because the fallback of the session rule is the card's own newest session, which holds it and did not ask.

**The provenance caution travels with the pointer.** A normal run of a frozen continuation card gets its body wrapped in the PROVENANCE declaration. An answer no longer sends that body, so when the card is frozen and the conversation did not raise the question the block appends the same warning about the text the run is about to read from the board. Without it the security rule of the freeze would have quietly applied to fewer runs than before.

**The question itself stays in the block.** Its quoted text, its number `#<card>/<n>` and its id are what the answer is about, and the report tool needs the id; they are a sentence, not the prompt of the card. Both intents are otherwise unchanged: an explanation says explain from what you know and write it with `answer-question`, an instruction says act on the words, close the question in `resolvedQuestions`, raise anything new in `openQuestions`.

The absorbed route was already correct and is untouched: `deliverQuestionAnswer` sends the block alone into the waiting run.

## Alternatives considered

**Keep the full card prompt for a conversation the board cannot prove holds the card.** Rejected: it was the reported defect, and the claim it protects is weak — the fallback session is by construction a session of this card, and a fresh session has the card's id and the board's tools. Repeating the prompt is what made the model resume the card's work.

**Send the card's body and expected result but drop the framing sections.** Rejected as half a fix: the body of the card IS the instruction to do the card's work, which is the confusion the operator reported, and a repeated request would still pay for it.

**Embed the card's task and yardstick, bounded and clipped, beside the pointer.** Tried and dropped: the run is told to read the card anyway, so the copy buys nothing except a second, possibly stale version of the same text, and it makes the two routes differ in content the model has to reconcile.

**Omit the question text when the conversation raised it.** Rejected: the number and the id do not say which sentence is being answered in a card with several questions, and the text is one line. Removing it saves almost nothing and costs the block its anchor.

**Wire `cardContext` into the continuation launch so the standard launch-context section renders.** Rejected: that section's built-in wording says "the task body above is only one part of it", which becomes a lie on a prompt with no body, and the section is operator-editable text the board must not silently repurpose for a different route.

## Consequences

- An answer costs the answer: a second Explain on the same question is a fresh request of the same size, not a fresh copy of the card's prompt, and it never carries the card's tags, skills, schedule or report duty.
- A run that answers a question no longer restarts the card's work, because its prompt no longer reads like a work order for the card.
- The card's text reaches the model from one place — the board record, read with `tasks_flow_get` — so an answer cannot contradict a card that was edited after its prompt was composed.
- An answer in a fresh conversation makes one extra tool call (reading its own card) that it previously did not need to make; that is the accepted price of not restating the card.
- The freeze of a continuation card is still stated to a run that reads it, in the answer route as in the launch route.
- The contract is documented in `docs/features/execution-runner.md` (the prompt of an answer) and `docs/features/run-prompt-composition.md` (the minimal-continuation exception); the naming of the fallback session in the redesign's design doc is annotated where it stands.

## Required verification

- `packages/dsh-tasks-flow/tests/question-continuation.spec.ts` pins that an answer given in a conversation that does not hold the card names the card and orders `tasks_flow_get` while carrying none of the card's body, block header, launch context or report section; that two answers composed the same way are byte-identical; and that an answer in the raising conversation carries the block alone.
- `packages/dsh-tasks-flow/tests/workflow-question-continuation.spec.ts` pins the same through a real board and a real runner: the fallback to the card's newest session, the fresh session of `route: 'new'`, and a question answered twice in succession, where neither prompt contains the card's task text.
