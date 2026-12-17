# Agent Note: A rework a reviewer ordered carries the review comments, never the card's prompt again

Status: implemented

Partial supersession of [an automatic test fix continues with the test report, never with the card's prompt again](2026-12-17-test-rework-prompt-carries-only-the-test-report.md): that note owns the minimal-continuation exception for the board's own fix of a red test and the general rule "a rework that continues the card's conversation does not restate the card"; this one applies that rule to the reviewer-ordered rework — the auto-review rejection and the `tasks.rework` of an extension — and corrects the fact in the older note that said the reviewer-ordered rework keeps composing as before. The route of [an answer that carries only the answer](2026-12-13-question-answer-runs-carry-only-the-answer.md) and the return route owned by [the card-phase note](../feature/2026-12-10-task-board-card-phase-interface.md) are untouched.

## Problem

The board's automatic review rejects a card's work and sends it back for rework. The rework runs in the very conversation the work was made in — the conversation the reviewer read — and the board continues it deliberately: a run in a fresh one would answer nothing (`reworkSessionFor` in `src/host-service.ts` refuses the rework when that conversation is gone).

The prompt of that second step was composed on the general path of `promptText` (`src/host-runner.ts`): the card's own instruction stood FIRST, and the board's block followed it under `RUN_INSTRUCTION_BLOCK_HEADER`, with the reviewer's finding inside it as a rework section.

So the second step of the card read the task of the first step a second time. The conversation above already holds that instruction — it is the very conversation that worked it — and the only thing the reviewer adds is what it found. The repetition cost tokens on every rejection, and the header stated a lie: it says "the card's own task is above", while above it was a copy of a task the conversation had already been given.

The same repetition stood in the second route that reaches this state: `tasks.rework` of an extension re-runs an executed card in the session that executed it, and that rework records no origin either, so it landed on the same general path and carried the card's instruction into the conversation that already had it.

## Decision

**A rework whose origin is a reviewer — `review`, or an origin that was not recorded, because an absent origin means a reviewer did it — that continues the card's conversation carries the rework section and the report duty, and no card body.** `promptText` (`src/host-runner.ts`) returns before the general composition when the rework's origin is `review` or absent and the run continues (`continued !== false`): the prompt is the rework preamble — its board wording and the `REWORK INSTRUCTIONS BEGIN`/`END` delimiters around the reviewer's finding — followed by the work-report section, exactly as the `test` origin carries the failed checks and as the return route carries the operator's comment. The reviewer's comments arrive in full: nothing of them is trimmed, deduplicated or reordered.

**The report duty stays.** A rejection REDID the work, so it owes an account of its own: `owesNoSecondResult` (`src/core/card-phase.ts`) exempts every return of an account and keeps the strict rule for a run that redid the work. The card therefore still owes its second result, and the prompt still says so.

**A rework that opens a fresh conversation keeps the full prompt.** When the card's conversation is gone, `continued` is false and the general path stands: that conversation has never seen the card, and the body is the only instruction it can act on.

**The other origins keep composing as before.** The returns of a report (`report`, `reformat`, `evidence`) carry the card body: they rewrite an account, they do not redo the work, and the card-phase note owns them. The operator's send-back from the test column (`operator`), the return with a comment (`return`) and the board's own fix of a red test (`test`) keep their own routes — the `test` one is the minimal route already shipped, and the `return` one is the card-phase note's.

**The first step is unchanged.** The general composition — the card's own text, then the board's block — is untouched, and a card with nothing the board adds keeps its prompt byte for byte.

## Alternatives considered

**Keep the card body and drop only the fragments that repeat.** Rejected: the body IS the instruction of the first step, and the reported defect is its repetition; the general path had no fragment of the body to drop — the whole body was there.

**Give the auto-review route its own origin, so the extension's rework keeps the old prompt.** Rejected: the two routes differ in WHO ordered the rework, not in what the conversation already holds. The extension's rework continues the card's own conversation too, and its prompt carried the same repetition, so a new origin would preserve a known defect under a new name — and it would add a seventh origin to a type that every origin branch of `promptText` and of the session rule already enumerates.

**Send the reviewer's comments with a pointer to the card, as the answer route does.** Rejected: the answer route needs a pointer because its conversation may never have held the card; a rework's conversation IS the card's conversation, and the neighbouring minimal routes — the return and the red-test fix — send no pointer at all. A pointer would ask the model to fetch what it already has.

**Drop the report duty with the body, as the answer route does.** Rejected: an answer owes an answer, not a result; a rejection owes the card a second result, and the settle gate checks it.

**Rewrite the review preamble, which says a "human reviewer" sent the work back.** Rejected as out of scope: the wording is the review preamble's own fact and it is shared with the human review of the same route, so changing it belongs to the review contract, not to this fix.

## Consequences

- The second step of a rejected card reads only what the reviewer found: the finding itself, the board's framing of the rework, and the duty to report. The task of the first step is not re-sent.
- The board's block header no longer opens a prompt that has no card task above it: the second step of a card carries no block header at all.
- The rework of an extension (`tasks.rework`) is the same run and carries the same minimal prompt.
- The prompt of the first step, and of every route that is not a continued reviewer-ordered rework, is unchanged.
- A card that pays for a rejection pays for the reviewer's finding, not for its own task again.

## Required verification

- `packages/dsh-tasks-flow/tests/prompt-composition.spec.ts` pins the reviewer-ordered rework: no card body anywhere in the prompt, the reviewer's finding present, the REWORK delimiter pair and the board framing present, the report duty present; pins that a rework with no recorded origin reads as a reviewer rework; pins that a reviewer rework with `continued: false` keeps the full prompt; and pins that the `operator` and `report` origins still open with the card body.
- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` pins the same through the real board: after a rejection the second prompt of the work session carries the reviewer's finding and NOT the text of the first step, and no fragment of the board's block header.
- `packages/dsh-tasks-flow/tests/extension-sessions.spec.ts` pins the extension route: the rework continues the original session, carries the reviewer's instruction and does not repeat the card's body.
- The first step is pinned unchanged by the existing cases of the same specs (`operator running a bare card gets its own text byte for byte`).
