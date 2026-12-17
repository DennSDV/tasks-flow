# Agent Note: Tasks Flow feature contracts are compressed to twenty thematic files

Status: implemented

## Problem

`packages/dsh-tasks-flow/docs/features/` had grown to 52 contract files totalling 674 481 bytes at HEAD `85c506c`. Session measurements (design document for card #204, `session-analysis.json`): across 4 sessions an agent read 64 documents, 543 748 characters, carrying roughly 5.49 M tokens of document context. Seven files above 30 KB (316 KB, 47 % of the corpus) dominated the cost: a single read of the largest run-results contract was 79 KB. The owner approved a compression plan in card #265; the application ran in card #266 and landed the tree as 20 files totalling 182 895 bytes (largest file 10 237 bytes), a 72.9 % reduction of the corpus.

## Decision

The contracts tree collapses from 52 files to 20 thematic files, each carrying only live rules:

- **Size rule.** Each target file holds its topic's live rules at a goal of 8 192 bytes; the owner's tolerance is +25 %, so up to 10 240 bytes is acceptable and a theme over the goal but under the tolerance is not an error and is not squeezed further.
- **Target map.** `host-registry.md`, `execution.md`, `card-defaults.md`, `card-model.md`, `board-view.md`, `authoring.md`, `attachments.md`, `reports.md`, `open-questions.md`, `review.md`, `workflow.md`, `project-testing.md`, `contributing.md`, `prompt.md`, `view-state.md`, `spend.md`, `model-surface.md`, `platform.md`, `tag-inheritance.md`, `run-artifacts.md`. The composition of each is the plan table in card #265's `contracts-compression-plan.md`. `run-artifacts.md` keeps its name because the root `AGENTS.md` links it and `docs:check` validates that link.
- **History moves, never dies.** Superseded facts, schema-migration narratives, incident histories and rationale are moved into the owning Agent Notes; where a contract had no owning note, one is created (or an archive record left) before the text is removed. No rule content is lost without a note or the git history as its home.
- **Numeric contracts stay numeric.** Limits and ranges (record caps, byte caps, MiB limits, seconds, MAX_* constants) are kept as tables or lists, never paraphrased into prose.
- **Fail-closed negations keep their wording.** Anti-scenario negations ("unknown archive set is not empty", "unreadable spend is not a measurement") stay as text because issues #2068/#1821/#2031 stand behind them.
- **Cross-links are mandatory.** Related topics link each other (reports <-> open-questions and every adjacent pair) so a model reading one file sees the topic structure, not a lone document.
- **The defect-to-test matrix relocates.** The workflow-test-suite matrix and defect log move whole into `packages/dsh-tasks-flow/docs/testing.md`; `contributing.md` keeps a compressed pointer section.
- **Boundaries held.** `attachments.md` remains a separate security contract; dispatcher-delegation stays a section inside `execution.md`.
- **Fact fixes ride along.** Six known contract-versus-code discrepancies (card-priority, card-detail-defaults, auto-review L9, work-report-prompt L5/L9, model-prompt-language, create-bug tool count) are corrected against the code in the same change, before the theme is compressed.

## Alternatives considered

- **Compress in place without merging topics**: rejected by the owner in #204 - the file count keeps the reading pattern at one document per micro-feature, and the map in `AGENTS.md` stays 52 lines.
- **Hard 8 192-byte gate per file**: rejected; the owner set 8 192 as a goal with a +25 % tolerance (decision 7 of #265) so a legitimate theme is not squeezed into losing rules.
- **A separate fact-check card before compression**: rejected (decision 8) - the application card fixes discrepancies against the code itself, avoiding a second full-context pass.
- **Leaving the defect-to-test matrix in the contract**: rejected (decision 6) - it is a 117-line traceability log, not a live rule; it belongs in `docs/testing.md` beside the other testing documentation.

## Consequences

- The package `AGENTS.md` map shrinks from 52 entries to 20 sections' worth of one-line pointers; inbound links in notes, tests, design docs and the package README were repointed, and a grep sweep over the 32 removed basenames must stay clean.
- `pnpm docs:check` stays green because only the root `AGENTS.md`, `packages/AGENTS.md`, `docs/AGENTS.md`, `CONTRIBUTING.md`, package READMEs and top-level `docs/*.md` are link-checked, and `run-artifacts.md` was not renamed; cross-links inside `docs/features/` and notes are enforced only by the manual grep sweep.
- `pnpm agents:check` is a report, not a gate (owner decision 2026-12-13-agent-instructions-report-not-gate), so the shrinking map is reported, not required.
- Typical topic reads drop from 12-79 KB to roughly one 8 KB file; carried document tokens in card runs shrink proportionally.
- Anchor links into renamed headings were not a risk: the corpus had zero `file.md#anchor` inbound links before the move.
