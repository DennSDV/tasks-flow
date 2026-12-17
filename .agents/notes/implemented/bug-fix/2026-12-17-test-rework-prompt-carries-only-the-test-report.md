# Agent Note: An automatic test fix continues with the test report, never with the card's prompt again

Status: implemented

Extends the minimal-continuation exception owned by [the single-block run prompt](../feature/2026-12-13-task-board-run-prompt-single-block.md): that note owns the composition contract and its return-route exception; this one adds the same exception for the board's own fix of a red test, which the contract had left on the general path. The route of [an answer that carries only the answer](2026-12-13-question-answer-runs-carry-only-the-answer.md) is untouched.

## Problem

A card whose board test came out red, with automatic fixes allowed, gets a rework run in its OWN conversation: the board's session rule continues the card's latest session whenever it is still there, and the fix carries its instructions — the failed checks and the tail of the script's output — as a rework section. But the prompt of that run was composed on the general path of `promptText`: the card's whole instruction stood FIRST, and the test report was appended after it.

So the second step of the session read the task of the first step a second time. The conversation above already holds that instruction — it is the very conversation that worked it — and the only thing the fix adds is what the test found. The repetition cost tokens every fix, and with a budget of several fixes in a row the same task text was paid for again on every one.

The rule this broke was already written down for the neighbouring route: the card-phase note says the prompt of a return that continues the conversation is the operator's comment and nothing else. The automatic fix is the same kind of continuation — the board sends the card back to its own conversation with what it found — yet it was the only such route still restating the card.

## Decision

**A `test`-origin rework that continues the card's conversation carries the rework section and the report duty, and no card body.** `promptText` (`src/host-runner.ts`) returns before the general composition when `context.rework.origin === 'test'` and the run continues (`continued !== false`): the prompt is the rework preamble — its board wording and the `REWORK INSTRUCTIONS BEGIN`/`END` delimiters around the failed checks and the output tail — followed by the work-report section, exactly as the return route carries its comment and the report duty. The fix still owes the card its result, so the report instruction stays.

**A fix that opens a fresh conversation keeps the full prompt.** When the card's conversation is gone, `continued` is false and the general path stands: that conversation has never seen the card, and the body is the only instruction it can act on. The preamble already says so in its own words (`This run starts a fresh conversation`).

**Only the `test` origin changes here.** The reviewer-ordered rework (`review`, `report`, `reformat`, `evidence`), the operator's send-back from the test column (`operator`) and the return with a comment keep composing as before — the first group by the card-phase note's decision, the `operator` route deliberately left alone because the card that sent it back asked for the fix through a human action, and the DoD names only the automatic scenario. A passed test opens no rework at all, so its prompt is unchanged by construction.

**The reviewer-ordered rework has since joined the minimal route.** [A rework a reviewer ordered carries the review comments, never with the card's prompt again](2026-12-18-reviewer-rework-prompt-carries-only-the-review-comments.md) applies the same rule to the `review` origin (and to an origin that was not recorded, which means a reviewer did it): a reviewer-ordered rework that continues the card's conversation carries the reviewer's finding and the report duty, and no card body. The `report`, `reformat` and `evidence` origins are still the card-phase note's, and the `operator` route still composes as before.

## Alternatives considered

**Keep the card body but trim the board sections around it.** Rejected: the body IS the instruction of the first step, and the reported defect is precisely its repetition; trimming the framing keeps the token cost the fix does not need.

**Fold the change into all continued rework origins at once.** Rejected as out of scope: the reviewer-ordered rework's prompt is the decision of the card-phase note and was not reported broken; changing several contracts in one bug fix hides which one the evidence covers. The `test` origin is the route the automatic rewind spends. (The reviewer-ordered rework was reported broken later, on its own evidence, and was fixed by its own note.)

**Send only `rework.instructions` without the preamble, mirroring the return branch verbatim.** Rejected: the return branch sends the operator's raw comment because the comment is the whole order; a red-test fix needs the board's framing — that the board ran the script, that it failed, that this run continues — which `reworkPromptPreamble` carries, and the delimiter pair that keeps card-derived report text marked as board text.

**Drop the report duty with the body, as the answer route does.** Rejected: the fix is a run of the card's own work and its settle gate checks the report; the answer route is exempt because it answers a question, and this route is not.

## Consequences

- The second step of an automatically rewound session reads only what the test found: the failed checks, the output tail, the board's framing of the fix, and the report duty. Nothing of the first step is repeated.
- A card with a fix budget pays no card-body cost per fix: with N automatic fixes the body is not re-sent N times.
- The wording of the continued-fix prompt is unchanged in the parts that stay — the preamble and the failure section are the same text the general path emitted inside the block — so an agent that knows the old prompt recognizes the fix it is ordered to do.
- The `optionalReworkSessionFor` fallback keeps the old full prompt for a lost conversation, so the fix never arrives in a conversation that cannot tell what the card is.

## Required verification

- `packages/dsh-tasks-flow/tests/prompt-composition.spec.ts` pins the continued `test` fix: no card body anywhere in the prompt, the failed check and its message present, the REWORK delimiter pair and the board framing present, the report duty present; pins that a `test` fix with `continued: false` keeps the full prompt; and pins that the `operator` and `report` reworks still open with the card body. The `review` rework is pinned by the later note above.
- `packages/dsh-tasks-flow/tests/test-modes.spec.ts` pins the same through the real board: after a red script the automatic fix's delivered prompt contains the red check and the output tail and NOT the card's own instruction.
- The passed-test and no-autofix scenarios are pinned unchanged by the existing cases of the same two specs (`operator sees a red test leave the card waiting, with no rework of its own`, `operator sees a card whose test was green wait for a person too`, the bare-card byte-for-byte composition pin).
