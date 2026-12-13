# Agent Note: The AI parse answers with one editable report, shaped by the card being created

Status: implemented

Supersedes in part: [Structured AI analysis beside the parsed task draft](2026-12-13-ai-parse-structured-analysis.md) — the analysis facets, roster feeding and submit-time feature plan stand; the review panel and the one-shot "Add analysis to description" action are replaced by the report described here.

## Problem

Card #16 (second pass). The shipped parse review was an information-poor read-only panel beside a parse that had already written three fields and merged skills into the form. The operator could not correct the model's words before they landed, and the model did not know what card it was writing for: a task under a feature, a bug fixing a source card, or a copy reads nothing into the note it parses.

## Decision

**A parse answers with one editable report, never with a filled form.** The parse button renders a single plain-text report (`renderParseReport` / `parseParseReport` / `formatParseReportNotes`, `src/core/parse-report.ts`): the proposed field values first, each under its field name (Title, Kind, Expected result, Skills, Description, Run prompt), then the analysis sections. The action below is "Add to fields" — the step that maps the (edited) report back onto the form. Nothing touches the form until that click, so the operator's correction of the model's words is the normal path, not a rescue.

**The report grammar is small and round-trip safe.** A section starts on a trimmed line beginning `Label:` (case-insensitive); Title, Kind, Skills and Tools carry their value on the start line, every other section its body on the following lines (facets as `- ` bullets). A body line that would read as a section start is escaped by two leading spaces on render and unescaped on read, so a report re-parses to what it rendered. Short unknown `Label:` lines are the operator's own columns: they survive parsing and ride into the description block, so the report is extensible without a format change. Empty sections render nothing and skip their field on apply; applying an empty report is a no-op signal.

**Apply writes fields, unions skills, proposes the kind, and moves the rest into the description.** The apply step fills only non-empty sections, joins report skills with the operator's selection through the card's own skill grammar, and turns a named kind into the existing propose-only kind proposal (never a silent switch, and nothing after a hand-picked kind). Everything that is not a field — tools, facets, operator columns, a stray preamble — is appended to the description as one labelled block, so the analysis persists with the card the same way the old append button persisted it, with the block rebuilt from the report text rather than duplicated (the applied report is remembered, and apply is idempotent while the text is unchanged). The feature-container proposal keeps its own accept UI driven by the parse `analysis`, outside the report text: it is a plan that changes what submit creates, not a field value to reword.

**The request tells the model which card is being created.** The parse request gains a bounded `context` (`TasksFlowParseContext` in `src/protocol.ts`): the kind the form creates, plus a reference (type and title) to the parent feature for a task form and to the source card for a duplicate. The wire gate drops any unusable context silently — prompt material is never a reason to reject a request. `SYSTEM_PROMPT` gains the `CARD CONTEXT` rules (a task under a feature states the slice of the feature it delivers; a bug naming its source reproduces and fixes it; research states the question and how it is answered; an experiment states the hypothesis, the measure and the threshold) and one more analysis facet, `suggestions` ("Proposals", rendered under "Open questions"), so the report answers not only what is unknown but what the board could do about it. The dynamic part of the user message becomes CARD CONTEXT + rosters before the note; with neither, the message is the bare note, byte-identical as before.

## Alternatives considered

**Keeping auto-fill and adding a "fix it after" panel.** Rejected: it preserves the bad order — the model writes, the operator cleans up; the report makes review the first step and the write a single deliberate action.

**A structured form of section inputs (one field per facet).** Rejected: editing many small boxes is slower than editing one text, it pins the section set, and operator columns would need schema; one text block answers "add your own columns" for free.

**Parsing the feature plan out of the report text.** Rejected: accepting a plan changes what submit creates (two cards instead of one); a reworded title in free text must not silently retarget that — it stays an explicit accept UI outside the report.

**Writing facets into separate ledger fields.** Rejected: the owning note's decision stands — schema stays v20; the description block is the durable form the operator chooses.

## Consequences

The parse costs the same one model call; the report is rendered locally from the draft, and the apply step is local text parsing with bounds (40 items, 1000 characters per item, 8 skills, 16 tools, 12 operator columns) so a hostile or mangled report degrades instead of breaking the form. The user message now also carries the card context, a few lines, whenever the form names a shape; the byte-identical bare note survives only when both the rosters and the context are absent — the board's own forms always send a kind, so the bare case remains for callers that do not. Locale keys: `new.aiReport.*` name the report and its fields, `new.aiAnalysis.*` keeps the section names (skills, tools, facets, block heading) and gains `suggestions`; the old panel keys (`title`, `hint`, `addToDescription`, `addedToDescription`) are gone in `en` and `ru` alike.

## Testing

`tests/parse-report.spec.ts` covers the grammar both ways: field-first order, facets as bullets, escaping, round-trip identity, edited text, operator columns, kind by display name or raw id, deleted sections, bounded malformed input, the cap on extra columns, the preamble, and the notes block. `tests/host-ai.spec.ts` covers the CARD CONTEXT preamble (present with a context, absent without), its place before the rosters, and the `suggestions` facet. `tests/host-routes.spec.ts` covers the context gate: usable context passes, unusable drops without rejecting the request. `tests/ai-parse.spec.tsx` covers the flow: the report leaves the fields empty, apply fills them, edits reach the form, operator columns land in the description, the kind is proposed only after apply, a second parse replaces the report, and the subtask form sends its parent feature in the context.
