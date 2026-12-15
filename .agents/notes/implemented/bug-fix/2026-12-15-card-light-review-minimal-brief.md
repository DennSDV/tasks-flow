# Agent Note: The light reviewer is told only the card, the account and the verdict format, under the board's own one-line preset — the skills of the work stay with the work

Status: implemented

Partially supersedes [a card's review runs at a level](../feature/2026-12-11-card-review-levels.md), which keeps the four levels, the mask, the step 0 and the verdict form; this note takes over the content of the LIGHT brief, the composition the masked reviewer's session runs under, and the levels note's rejection of a dedicated reviewer preset for that composition. It extends [the board decides how the reviewer speaks](../feature/2026-12-13-card-review-output-settings.md), whose conditional output lines and returned-round block survive the trimming unchanged.

## Problem

A light reviewer is a masked session: it serves `tasks_flow_list`, `tasks_flow_get` and `tasks_flow_review` and nothing else. Yet its prompt carried the whole shared instruction — several thousand characters (3 107 at unit scale, 3 967 measured in the `request`-side user message of a live review) — of which a large part described things this session can neither reach nor break: where the checkout is and what the branch holds, the legacy `approved` form, the guardrail "do not change any file", the evidence rule and question-deduplication spelled out as their own essays. A sentence about a tool the session does not have is noise the model pays tokens for, and the mask — not the sentence — is the restriction (a rejection this note stands on, made by the levels note under "Prompt-only limits for `light`").

Two further facts made the block worse than merely redundant. The reviewer record in `startReview` spread the work card's fields, so a card that named skills for its runs leaked the `Skills for this run: load each of them with the skill tool BEFORE you act...` section into the light reviewer's prompt — naming a tool the mask had taken away, for skills that describe the work, not the review. And the deployment serves the masked session only summary tool descriptions: the live review's `request/header` recorded `tasks_flow_review` as a bare one-line schema, so whatever the reviewer must know about the verdict's SHAPE cannot be delegated to the schema — the brief is its only source of the format.

The first round fixed only the BOARD's words. A second live check showed the session still carried, beside the trimmed brief, the harness's own context: an initial system prompt of the full default agent description — 8 810 characters of system sections, most of them essays about tools, mechanisms and skills the masked session does not hold — and 16 875 characters of injected CONTEXT (workspace `AGENTS.md`, the skills catalog, the session snapshot, the time). For a light review the operator's words were: the session should carry only the user prompt; everything else is empty or absent.

## Decision

**The light brief is the minimum instruction.** `reviewPromptSection` branches on the level: `standard` and `full` go down the unchanged path — same role line, feature id, reading brief, shared rules and session-end wording, byte for byte — and `light` gets `lightReviewerBrief`, which carries exactly four things:

1. `Card: <taskId>. This is review round <n> of at most 2.` — the id and the round the reviewer cannot read from anywhere else at the moment it is opened.
2. One statement of what a light review is: it judges the ACCOUNT of the work, not the code, and the reviewer reads the card from the board, because the card holds what the work was asked to do, what a correct outcome looks like, what the run reported and which questions the card already carries.
3. One compressed rule line: proof is asked only for a material disagreement, a non-critical remark is a finding and not a verdict, and a question the card already carries is never repeated.
4. The verdict format: call `tasks_flow_review` ONCE with `taskId`, one of the four outcomes with the meaning each carries, a reason of one or two sentences and optional findings the board keeps as open questions; the call — not text — is the verdict, and the board applies it when the reviewer's session ends.

The conditional output-settings lines (`appendOutputRules`) and the returned-round block (`appendReturnedBrief`) stay in the light brief: the first is the operator's word about how the reviewer speaks, the second is content the next review has to check; a board that configured nothing and returned nothing sees no extra line.

**The card's skills do not reach the light reviewer.** `startReview` builds the reviewer record with `skills: undefined` when the level is `light`, so the run-prompt skills section — an instruction to use a tool the mask removed — is never composed. `standard` and `full` inherit the card's skills exactly as before: they are not masked, the `skill` tool is theirs, and this change touches no other level.

**The masked session runs under the board's own minimal preset.** The board-side brief is one half; the harness-side composition is the other, and the only lever the create request offers is `agentPreset`. The board therefore declares `tasks-flow-light-reviewer` (`src/light-reviewer-preset.ts`): a single `persona` row with `complete: true` and `includeRuntimeContext: false`, whose prefix — one line, "You are the light reviewer of a task board card." — IS the whole system prompt: the default agent description, the tool-guidance sections, the workspace instructions, the skills catalog, the session snapshot and the time context have no row that could reach this session. No tool rows are mounted: the board's `tasks_flow_*` tools arrive through the board's own registration at root scope, exactly as they reach the dispatcher's sessions. `startReview` pins the preset SOFTLY (`softAgentPreset` in `launch`): a deployment that does not serve it — no registry, refused declaration, legacy Agent Teams runtime, or a broken row — runs the light review under the card's own pin or the default composition with the same mask, and the review is never failed closed by the preset. The mask is the safety property; the preset only buys the smaller prompt. `standard`, `full` and `manual` are never pinned to it.

## Alternatives considered

**Keep one shared brief for every level.** Rejected: the shared brief exists to govern a reviewer that reads the change; for a masked session most of it describes mechanisms that are already absent, which is the cost this card was filed against.

**Delegate the verdict format to the tool schema instead of the brief.** Rejected on live evidence: the masked session is served summary descriptions — `tasks_flow_review` reached the wire as "Deliver the review verdict for a card's work." with no outcome vocabulary — so a schema-free brief would leave the reviewer guessing, and the live review of #285 already looped once over an under-specified reason.

**Strip the outcome meanings from the format line and list only the keywords.** Rejected: the four outcomes and the cost of a return are the judgment itself; without the parentheticals a reviewer reaches for `rejected` where the report alone was the problem, and a rejection spends a review round.

**A system prompt passed through `session/create`.** Rejected: `SessionCreateRequest` accepts no prompt — only `agentPreset` — which is what makes a preset the sole lever for the harness half of the prompt.

**A reviewer-specific agent preset.** Rejected by the first round of this card while the fix was board-side only: the levels note kept compositions in the operator's hands, and composing a persona for every level would change the levels this card forbids touching. The operator's second report — the full default agent description and every injection still reaching the light session — retired that rejection, and the preset is now scoped to `light` alone: declared by this board, soft-pinned so an unserved deployment loses only the smaller prompt, and stripped of every row but the persona line.

**Running the light review as a direct LLM call without a session.** Rejected: the verdict must arrive through `tasks_flow_review` from a masked session the board can audit; a bare completion has no tool call to trust, no session record to read back, and it would re-invent the isolation the mask already gives for free.

**Clear the card's skills for every level's reviewer.** Rejected: the change is scoped to the light mask leak; the reading levels can load skills, and the operator's card asks that full and standard review stay untouched.

## Consequences

- The light instruction falls to about 1 270 characters at the same scale (from 3 107; a live session measured 3 967 before), and the live reviewer for a card with skills sheds the skills section too.
- The evidence-rule essay and the strict question check keep their full wording only in the standard/full briefs; the light reviewer reads their compressed meaning in one line. The board-side strictness of [the review output settings](../feature/2026-12-13-card-review-output-settings.md) — the repetition check itself — is unchanged, and a duplicated remark is still a finding the card keeps.
- Nothing about the isolation changed: the mask stays `REVIEW_TOOL_ALLOWLIST`, applied before the first prompt and read back; the brief still says nothing about tools the reviewer does not hold. Mask and preset are independent: on a deployment that does not serve the preset the light review runs at the default composition and remains just as isolated.
- The light session's context falls to the brief, the 48-character persona line and the two things the core insists on: the `read-only` approval notice (141 characters), which the board cannot decline because `session/create` offers no approval parameter, and the required working-directory snapshot (199 characters, one `working-directory:current` section — the runtime-context provider is registered `required: true`, and the harness keeps required parts even under `suppressRuntimeContext`; the session-info, skills, instructions and time parts it used to carry are gone). Whatever else the core adds belongs to the core, not to the board.
- The verdict form downstream is untouched: `normalizeVerdictInput`, `recordReviewVerdict`, findings-to-open-questions and the session-end application all read the same call the same minimum brief teaches.
- The host half changed, so the behavior reaches a running service after a DSH restart; `pnpm --filter @local/dsh-tasks-flow build` is required before any instance mounts it.

## Required verification

- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` pins the light brief to the minimum (id and round, the account line, the format line with all four outcomes and the session-end rule; no feature line, no three-things list, no evidence-rule essay, no legacy form, no checkout, no file guardrail, no skills section, and a length bound of 1 400 characters) and pins that a card with skills still sends `Skills for this run` to the unmasked standard reviewer.
- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` pins the light mask to the three `tasks_flow_*` names and the prompt's account line over a real repository.
- `packages/dsh-tasks-flow/tests/light-reviewer-preset.spec.ts` pins the preset's shape: this board's id, exactly one `persona` row with `complete: true` and `includeRuntimeContext: false`, no tool, instruction, skill or time row, the one-line prefix, and a declaration that tolerates a refused registry.
- `packages/dsh-tasks-flow/tests/host-runner.spec.ts` pins the soft pin: a served preset outranks the card's own mode on the create request; an unserved, broken or legacy-blocked one drops to the card's pin without failing the launch, and that pin is still validated.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` pins that a light review on a deployment serving the preset creates the reviewer under it and leaves the work session unpinned, that a deployment not serving it runs the masked light review anyway, and that a standard reviewer is never pinned to the light preset.
- A real light auto-review on a verification instance (own `DSH_HOME`) confirms the served tools are exactly the allow-list and the verdict lands valid through the trimmed brief.
