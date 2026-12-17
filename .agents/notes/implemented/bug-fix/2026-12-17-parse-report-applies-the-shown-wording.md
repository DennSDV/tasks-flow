# Agent Note: The parse report applies the wording each section shows

Status: implemented

Revision (same card, operator follow-up): the first implementation of this note removed **both** apply buttons; the operator's rule replaces only the note-wording one. "Add in English" is back, shown exactly when the report carries an English wording of its own. The decision text below already reads this way — this line records that the correction landed in the same commit, before any shipped build carried the one-button state.

Extends: [The parse report follows the language of the note](2026-12-17-parse-report-follows-the-note-language.md) — the wording sides of a section, the per-section toggle and the English whole-report button stand as decided there; this note replaces the note-wording apply button with one that applies the selection, and answers what happens when the note is already English.

Supersedes in part: [The parse report follows the language of the note](2026-12-17-parse-report-follows-the-note-language.md) — only in that the button which added the whole report in the wording of the note is replaced by "Add as selected"; every other consequence of that note stays.

## Problem

Card #313, escalated from card #310. With two whole-report buttons, "Add in English" and "Add in the language of the note", the operator could only take the report as one version: to put the run prompt in English under a Russian card they had to rewrite the field by hand, because the toggle of the prompt section changed only the screen, not what any button added. The same card asked what to do when the note is already English: the English side then repeats the note, so a second button over a second copy of the same text is pure noise.

The operator's decision: "if the instruction is originally in English, nothing has to be duplicated", and the note-language button becomes "add as currently selected in the result window" — the user toggles the parts they want (for example only the prompt), and what the window shows is what the card gets, in that language.

## Decision

**"Add as selected" replaces the note-wording button, not the English one.** `new.aiReport.applyNote` is gone; `new.aiReport.applySelected` (`data-report="apply"`) takes each section into the card in the wording that section currently displays: a section toggled to English lands in its field in English, every section left alone lands in the wording of the note (`reportTextFor('selected')` in `src/client/board/NewTaskModal.tsx`). `new.aiReport.applyEnglish` (`data-report="apply-english"`) stays: it adds the whole report in the English wording at once (`reportTextFor('english')`), and it appears only when at least one section has an English wording that differs (`reportHasEnglish`) — with a note already in English the button would only repeat the report, and the operator's complaint was the reverse case: a **Russian** note must show the English button.

**The selection rides under the note-side labels.** `reportTextAsSelected` copies the shown wording of each section into its `note` side and renders once with the note-side label set: the section name is the grammar that finds the field, the body is what the card carries, so no new parser, no mixed-label match, and the round-trip and field mapping of the earlier design are untouched.

**An already-English note stays a one-wording report.** No forced second wording, no toggle, and no English button either: the report has one wording and "Add as selected" adds it. The model prompt rule "Write it even when the fields above are already in English: then it repeats them" (`SYSTEM_PROMPT`, `src/host-ai.ts`) stands: the equal wordings are exactly what the `translated` flag collapses into no toggle and what `reportHasEnglish` collapses into a hidden English button.

**The applied markers belong to the button, not to the wording pair.** `appliedReports` is keyed by the two takes (`selected` / `english`): each marker holds while its own text still matches, and adding one take clears the marker of the take it replaced. An edit or a section switch moves the selected text away from the snapshot and clears its marker.

## Alternatives considered

**Removing the English button as well.** Tried in the first pass of this card and rejected by the operator: the note was Russian and "Add in English" had vanished with it. The English button is the one-step way to take the whole translation; the selection button is the per-section way. They answer different needs and both stay.

**Asking the model to always produce a separate English wording.** Rejected by the operator: when the note is English there is nothing to translate, and a duplicated second side only manufactures a toggle that changes nothing — the failure the previous note already ruled out for equal wordings.

**Rendering the as-selected report with each section under its own label set (mixed-language text) and parsing with both.** Rejected: the parser would have to know two label sets at once and disambiguate; the single render with the note-side labels gives the same fields through the existing grammar with no new parser surface.

## Consequences

`ParseReportViewProps.applied` is keyed `{ selected, english }` and `onApply` takes `'selected' | 'english'`. `new.aiReport.applyNote` is gone from `en` and `ru`; `new.aiReport.applySelected` is new; `new.aiReport.applyEnglish` and `new.aiReport.appliedEnglish` stay; the hint names both buttons. The live board at 127.0.0.1:3080 serves the old client bundle until the DSH service is restarted; restarting is the owner's call, as before.

## Testing

`tests/parse-report.spec.ts` keeps the `translated` flag and the two wordings of a section. `tests/ai-parse.spec.tsx` covers the selection button adding each section in the wording it shows (English title, note description and prompt, second apply taking the switched description too), the marker clearing on a post-apply switch, the English button adding the whole report in English and swapping the markers with the selection apply, and the one-wording and equal-wording reports hiding the English button while keeping the selection one.
