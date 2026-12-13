# Agent Note: Structured AI analysis beside the parsed task draft

Status: implemented

Partially superseded by: [The AI parse answers with one editable report](2026-12-13-ai-parse-editable-report.md) — the report and its apply step replaced the review panel and the one-shot description-append action; the analysis facets, the roster feeding, and the submit-time feature plan stand as decided here.

## Problem

Card #16 asked the board's AI parse to grow past the three text fields: pick the skills the work needs, name the tools it will use, judge whether the work deserves a feature of its own (proposing its title or creating it), state the expected result, and surface context, constraints, dependencies, risks, unknowns, and definition of done — structured, and ready to become a kanban card. The parse itself is owned by [AI parsing of pasted text](2026-09-13-task-board-ai-task-parsing.md); the kind proposal and expected result by [the new-kind model surface](2026-12-11-task-board-new-kind-model-surface.md). This note owns the analysis that rides beside them.

## Decision

**The analysis is creation-time enrichment, not a ledger field.** The draft gains an optional `analysis` (`TasksFlowParseAnalysis` in `src/core/parse-analysis.ts`, re-exported through `src/protocol.ts`); the ledger schema stays v20. The analysis lives in the form, and only what the operator applies reaches the ledger through the existing create path: the skills join the card's own `skills` selection, an accepted feature plan becomes a feature card plus a nested task at submit, and the facet lists persist only if the operator appends them to the description.

**The Host feeds the model the rosters it can actually serve.** The parse request carries the form's targets (`workspaceId`, `mode`); the Host resolves the workspace to its path and reads the skill roster in the preset scope (`skillCatalogOptions`), the same roster the form's skill picker shows, and reads the tool names defensively (`ctx.get('tools')` through `getAll()`, capped at 100). Both rosters travel in the user message before the note; `SYSTEM_PROMPT` stays a stable English constant, and with no catalogs the request is byte-identical to the pre-analysis one. A roster read that fails degrades to no skills, never to a failed parse. Suggested skills are filtered Host-side against the roster actually passed to the model and normalized by the card's own skill grammar (kebab-case, at most 8), so every suggested skill is one a run can load; the form unions them into the operator's selection without duplicates. Tools are advisory: they grant no permission and open nothing in a run session.

**The feature proposal is propose-then-apply, and creation happens at submit.** The model may answer `feature: {title, reason}` when the note describes more than one card of work. The offer appears only in a root creation whose kind is still feature — never for a subtask (it already sits under a feature), a duplicate (it keeps its source's place), or a standalone kind the operator named. Accepting switches the form to "task in a new feature": the kind picker is replaced by the plan statement and the skill picker appears. Submitting creates the feature card first (the proposal's title, its reason as description, the same workspace), then the work card as `type: 'task'` with `parentId`. If the work-card create fails, the retry reuses the feature the first attempt created (`createdId` in the form state) instead of duplicating it; once the feature exists, the cancel action is gone. Nothing reaches the ledger while the form is open — the owning note's decision holds.

**The facet lists are defensively normalized and never reject the draft.** Context, constraints, dependencies, risks, unknowns, and definition of done are lists of short items in the note's language: at most 12 items of 300 characters each, trimmed and deduped; the feature title is capped at 120 characters and its reason at 300. A malformed analysis is dropped whole, an analysis with nothing usable is omitted, and the three text fields survive either way. `expectedResult` stays the form field the parse fills; `definitionOfDone` is the broader checklist the operator may carry into the description.

**The review lives inside the existing parse region.** No new `data-dsh-part` values: the review renders inside `ai-parse` in `NewTaskModal.tsx`, so the satellite skin contract is untouched. (The original one-shot "Add analysis to description" panel was replaced the same day by the editable report and its "Add to fields" step — see the superseding note; the durable form of the facets is still a labelled block carried into the description, and skills and the feature proposal still have their own homes.)

## Alternatives considered

**A ledger field for the analysis (schema v21).** Rejected: the analysis is creation-time advice the operator may ignore, and a durable field would invent a format every consumer — import/export, mirroring, the remote surface — must carry. The description block is the durable form, and the operator chooses it.

**Creating the feature when the proposal is accepted.** Rejected: an accepted-then-abandoned form would leave an orphan feature in the ledger, and the owning note forbids anything reaching the ledger before submit. Submit-time creation with the `createdId` retry keeps one feature per submitted plan.

**Auto-appending the analysis to the description.** Rejected: the description is the operator's text; the explicit one-shot action keeps the review step real.

**New semantic parts for the analysis panel.** Rejected: the panel is part of the parse region, and a new part would push a satellite contract change for no structural gain.

**Letting the model name any skill.** Rejected: a skill the deployment does not serve cannot be loaded by a run, so an unfiltered suggestion would name something the card's own prompt could never honor.

## Consequences

The parse spends one model call as before; the 45 s budget and the 16 KiB paste cap are unchanged, and the rosters add bytes to the user message only when they exist. The analysis is advisory everywhere except the two places the operator applies it: the skill selection and the feature plan. The inherited coverage gap stands — this repository's environment has no model channel, so the shipped evidence is a fake `llm` service plus the route, transport, and form tests.

## Testing

`tests/parse-analysis.spec.ts` covers the normalization (caps, dedupe, grammar, roster filter, feature proposal). `tests/host-ai.spec.ts` covers the analysis extraction, the roster filtering, the malformed and empty drops, and the user-message preamble (present with catalogs or card context, absent without). `tests/ai-parse.spec.tsx` covers the report flow around these decisions, the skills joining the created card, the workspace target in the request, the feature accept/cancel/submit flows, the hidden offer for subtasks and standalone kinds, and the retry reusing the created feature. `tests/host-routes.spec.ts` covers the form targets passing through the wire gate. The description block and its report grammar are covered by `tests/parse-report.spec.ts` in the superseding note.
