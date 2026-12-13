# Agent Note: The board decides how a reviewer speaks — output language, detail level and expression level are global settings of the auto-review

Status: implemented

Extends [a card's review runs at a level](2026-12-11-card-review-levels.md), which owns what each level *shows* the reviewer and the shape of the verdict; this note owns how the verdict and the findings are *worded*, and it carries that wording choice from a single card to the whole board. It does not change the levels, the step 0 check, the returns or the mask.

## Problem

The reviewer's brief spoke in one voice for every board and every person. Its reason and findings came out in English, at whatever length and in whatever jargon the model felt like, so a Russian-speaking operator read a machine-translated verdict by habit, a board that only wanted real defects paid for three style nits in the card's open questions, and a card whose remarks go to a person who never saw the code got findings phrased for another model.

The complaint about duplicate noise had a second half. A reviewer was already told not to repeat the card's open questions, but the instruction was a single flat sentence, and a reviewer that wrote a finding whose wording merely drifted near an existing question still produced one: the card grew a second copy of a question nobody decided, and the review's own remarks from the previous round returned as "new" findings. A stricter, procedural check was missing, and it had to hold whatever the wording settings said.

Making the voice configurable raised the placement question: a card has a level, but no card asked to speak French. These are dispositions of the board's readership, not of one card's risk, and per-card knobs would multiply what an operator must keep consistent.

## Decision

Three global settings of the board, one unconditional prompt rule, and one conditional section of the brief:

1. `reviewOutputLanguage`, `reviewDetailLevel` and `reviewExpressionLevel` are keys of the `tasks-flow` configuration document (`Config` in `src/index.ts`), each a closed union with the old behaviour as its default: `en`, `all`, `as-is`. All three are volatile — read live when a review starts, so a saved edit reaches the next review without a restart.
2. The rosters and the pure record (`ReviewOutputSettings`) live in `src/core/review-settings.ts`: eleven languages, three detail levels (`all`, `no-minor`, `critical-only`), three expression levels (`as-is`, `technical`, `plain`), with type guards and a normalizer, so a hand-edited document carrying a stranger value resolves to the default rather than reaching a brief.
3. `reviewPromptSection` composes the output lines conditionally (`appendOutputRules` in `src/core/review-verdict.ts`): a default-everything board gets no output lines at all — the brief of an unconfigured board is byte-identical to the brief before this change — and each non-default choice adds its own instruction line.
4. The strictness rule is unconditional. `appendSharedRules` keeps the flat sentence ("Never repeat the open questions this card already carries") and adds a procedure: before the tool call the reviewer checks its reason and every finding against all open questions of the card — the ones the work raised and the ones earlier reviews raised — and drops any remark that duplicates a question the card already carries. This holds at every setting, including all defaults.
5. The settings are the BOARD's: they enter the client half as three fields of the one settings card (a new "Auto-review output" topic in `TasksFlowSettingsBody.tsx`, `choiceField`s in `TasksFlowSettingsCardController`), and the Host service takes a live reader (`reviewOutputSettings` option of `TasksFlowHostService`) whose values `reviewBrief` stamps onto every `ReviewBrief` as its `output` field.

## What each choice says to the reviewer

- **Language** (`Output language: write your verdict reason and every finding in <name>`): the reason and findings are written in the chosen language, and the line states what does not translate — the outcome keyword (`approved` / `rejected` / `reformat` / `evidence`), the tool name and the parameters stay exactly as specified, so a language choice can never cost the board its verdict.
- **Detail** (`no-minor`): report only remarks that matter; style, naming and taste nitpicks are left out. (`critical-only`): findings carry serious remarks only; a non-critical observation is not a finding at all. Both lines name the invariant: a blocking defect belongs to the verdict itself, so no detail level can hide it, and the verdict rules of the levels note stand untouched.
- **Expression** (`technical`): name exact files, symbols and contracts. (`plain`): everyday language an operator who never saw the code can act on. Both lines state the invariant: the choice changes wording only, never what is judged or reported.

## Where the settings live, and why there

Configuration lives in the Host config document for this plugin (the card-defaults precedent: [new cards carry the board's defaults](2026-10-14-task-board-new-card-defaults.md) and [card defaults](../../../../packages/dsh-tasks-flow/docs/features/card-defaults.md)) — `localStorage` stores views, not configuration. Schemastery declares each key as `z.union(ROSTER).default(...).volatile()`, so the settings page serves the closed choice list, an absent key resolves to the default, and `readConfigField` unwraps the live reference at use time; the same defaults are the schema's serialization, so nothing else needs to store them.

The card is deliberately not a carrier: a per-card voice would let one board produce verdicts in three languages and two strictnesses, and none of the three choices changes the *price* of a wrong merge — which is what the per-card level already prices. A feature default or tag could not express "the whole board" either; the board is the only owner with that scope.

The strictness rule lives in the shared rules and not behind a setting because duplicate open questions are noise at any verbosity: even `all` gains nothing from a finding that repeats an existing question, so the rule cannot be traded away.

## Alternatives considered

**Per-card output settings (a fourth gate beside the review level).** Rejected: the three groups decide the readership's language, not the risk of one card; per-card knobs would fragment one board's verdicts and re-ask the operator the same question on every card.

**A `ReviewLevel`-style migration to per-feature defaults.** Rejected: features inherit task settings, but a review voice that differs between two features of one board is the bug this card was about, not a capability worth having.

**Storing the language as a free-text instruction (one "reviewer style" textarea).** Rejected: an open prompt fragment cannot guarantee the outcome keyword survives, cannot be validated by the schema, and cannot be rendered as three honest choice groups in the settings card.

**Translating the brief itself (a localized prompt per language).** Rejected: host-half model prompts are English by the package rule ([model prompt language](../../../../packages/dsh-tasks-flow/docs/features/model-prompt-language.md)); only the reviewer's *output* is configurable, and the verdict contract's English keywords stay single-sourced.

**Making the strictness a fourth toggle.** Rejected: there is no setting under which duplicating a question helps the card, so a toggle would only add a way to turn off a fix the operator asked for unconditionally.

**Always writing all three output lines, defaults included.** Rejected: every unconfigured board would pay three lines of prompt for instructions that restate its current behaviour, and the brief-composition tests that pin today's brief would churn. The conditional `appendOutputRules` keeps the default brief byte-identical.

## Consequences

- A board that never opens the new topic sends exactly the brief it sent before, plus the strictness sentence; no existing review behaviour moves.
- The strictness sentence costs a little prompt on every review, at every level and every language, and it is the only unconditional addition.
- The three rosters are single-sourced in `core/review-settings.ts`: adding a language means adding it to the union, the names table, the `en` locale keys and the `ru` mirror (gate `pnpm i18n:check`); the settings card and the schema both read the same arrays.
- A setting read fails safe: an unknown stored value normalizes to the default group by group, so a hand-edited document cannot poison a brief.
- The choice applies to reviews that *start* after the save; an open round keeps the brief it was sent with, which is the same timing as the review level.
- Russian UI copy for the new topic lives in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`; the model-visible lines stay English in `src/core/review-verdict.ts`.

## Required verification

- `packages/dsh-tasks-flow/tests/review-output-settings.spec.ts` pins the schema: defaults, explicit reads, a JSON round trip of a stored document, volatile metadata on all three keys, refusal of stranger values, and acceptance of every roster member; plus the normalizer's group-by-group fallback and the default test.
- `packages/dsh-tasks-flow/tests/review-output-prompt.spec.ts` pins the brief composition: no output lines for absent or default settings, one line per non-default group, the untranslatable-tool-call clause, the verdict-invariant clauses on both detail levels, and the strictness sentence present at defaults.
- `packages/dsh-tasks-flow/tests/review-output-settings-ui.spec.tsx` mounts the settings card: the topic opens to three choice fields, each offering inherit-first and its full roster under the locale copy.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` carries the end-to-end wiring: a board configured with `ru` / `no-minor` / `plain` sees all three lines in the real reviewer's first prompt.
- `pnpm i18n:check` keeps the en/ru key sets equal.
