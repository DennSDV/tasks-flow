# Agent Note: The light reviewer is told only the card, the account and the verdict format — the skills of the work stay with the work

Status: implemented

Partially supersedes [a card's review runs at a level](../feature/2026-12-11-card-review-levels.md), which keeps the four levels, the mask, the step 0 and the verdict form; this note takes over the content of the LIGHT brief and what reaches the masked reviewer's prompt. It extends [the board decides how the reviewer speaks](../feature/2026-12-13-card-review-output-settings.md), whose conditional output lines and returned-round block survive the trimming unchanged.

## Problem

A light reviewer is a masked session: it serves `tasks_flow_list`, `tasks_flow_get` and `tasks_flow_review` and nothing else. Yet its prompt carried the whole shared instruction — several thousand characters (3 107 at unit scale, 3 967 measured in the `request`-side user message of a live review) — of which a large part described things this session can neither reach nor break: where the checkout is and what the branch holds, the legacy `approved` form, the guardrail "do not change any file", the evidence rule and question-deduplication spelled out as their own essays. A sentence about a tool the session does not have is noise the model pays tokens for, and the mask — not the sentence — is the restriction (a rejection this note stands on, made by the levels note under "Prompt-only limits for `light`").

Two further facts made the block worse than merely redundant. The reviewer record in `startReview` spread the work card's fields, so a card that named skills for its runs leaked the `Skills for this run: load each of them with the skill tool BEFORE you act...` section into the light reviewer's prompt — naming a tool the mask had taken away, for skills that describe the work, not the review. And the deployment serves the masked session only summary tool descriptions: the live review's `request/header` recorded `tasks_flow_review` as a bare one-line schema, so whatever the reviewer must know about the verdict's SHAPE cannot be delegated to the schema — the brief is its only source of the format.

## Decision

**The light brief is the minimum instruction.** `reviewPromptSection` branches on the level: `standard` and `full` go down the unchanged path — same role line, feature id, reading brief, shared rules and session-end wording, byte for byte — and `light` gets `lightReviewerBrief`, which carries exactly four things:

1. `Card: <taskId>. This is review round <n> of at most 2.` — the id and the round the reviewer cannot read from anywhere else at the moment it is opened.
2. One statement of what a light review is: it judges the ACCOUNT of the work, not the code, and the reviewer reads the card from the board, because the card holds what the work was asked to do, what a correct outcome looks like, what the run reported and which questions the card already carries.
3. One compressed rule line: proof is asked only for a material disagreement, a non-critical remark is a finding and not a verdict, and a question the card already carries is never repeated.
4. The verdict format: call `tasks_flow_review` ONCE with `taskId`, one of the four outcomes with the meaning each carries, a reason of one or two sentences and optional findings the board keeps as open questions; the call — not text — is the verdict, and the board applies it when the reviewer's session ends.

The conditional output-settings lines (`appendOutputRules`) and the returned-round block (`appendReturnedBrief`) stay in the light brief: the first is the operator's word about how the reviewer speaks, the second is content the next review has to check; a board that configured nothing and returned nothing sees no extra line.

**The card's skills do not reach the light reviewer.** `startReview` builds the reviewer record with `skills: undefined` when the level is `light`, so the run-prompt skills section — an instruction to use a tool the mask removed — is never composed. `standard` and `full` inherit the card's skills exactly as before: they are not masked, the `skill` tool is theirs, and this change touches no other level.

## Alternatives considered

**Keep one shared brief for every level.** Rejected: the shared brief exists to govern a reviewer that reads the change; for a masked session most of it describes mechanisms that are already absent, which is the cost this card was filed against.

**Delegate the verdict format to the tool schema instead of the brief.** Rejected on live evidence: the masked session is served summary descriptions — `tasks_flow_review` reached the wire as "Deliver the review verdict for a card's work." with no outcome vocabulary — so a schema-free brief would leave the reviewer guessing, and the live review of #285 already looped once over an under-specified reason.

**Strip the outcome meanings from the format line and list only the keywords.** Rejected: the four outcomes and the cost of a return are the judgment itself; without the parentheticals a reviewer reaches for `rejected` where the report alone was the problem, and a rejection spends a review round.

**A reviewer-specific agent preset, or a system prompt passed through `session/create`.** Rejected: `SessionCreateRequest` accepts no prompt — only `agentPreset` — and the levels note already rejected a dedicated reviewer preset; composing a persona outside the board would change the other levels too, which this card forbids.

**Clear the card's skills for every level's reviewer.** Rejected: the change is scoped to the light mask leak; the reading levels can load skills, and the operator's card asks that full and standard review stay untouched.

## Consequences

- The light instruction falls to about 1 270 characters at the same scale (from 3 107; a live session measured 3 967 before), and the live reviewer for a card with skills sheds the skills section too.
- The evidence-rule essay and the strict question check keep their full wording only in the standard/full briefs; the light reviewer reads their compressed meaning in one line. The board-side strictness of [the review output settings](../feature/2026-12-13-card-review-output-settings.md) — the repetition check itself — is unchanged, and a duplicated remark is still a finding the card keeps.
- Nothing about the isolation changed: the mask stays `REVIEW_TOOL_ALLOWLIST`, applied before the first prompt and read back; the brief still says nothing about tools the reviewer does not hold.
- The verdict form downstream is untouched: `normalizeVerdictInput`, `recordReviewVerdict`, findings-to-open-questions and the session-end application all read the same call the same minimum brief teaches.
- The host half changed, so the behavior reaches a running service after a DSH restart; `pnpm --filter @local/dsh-tasks-flow build` is required before any instance mounts it.

## Required verification

- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` pins the light brief to the minimum (id and round, the account line, the format line with all four outcomes and the session-end rule; no feature line, no three-things list, no evidence-rule essay, no legacy form, no checkout, no file guardrail, no skills section, and a length bound of 1 400 characters) and pins that a card with skills still sends `Skills for this run` to the unmasked standard reviewer.
- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` pins the light mask to the three `tasks_flow_*` names and the prompt's account line over a real repository.
- A real light auto-review on a verification instance (own `DSH_HOME`) confirms the served tools are exactly the allow-list and the verdict lands valid through the trimmed brief.
