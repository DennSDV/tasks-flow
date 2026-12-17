# Agent Note: The parse report follows the language of the note, not the language of the interface

Status: implemented

Extends: [The AI parse answers with one editable report](../feature/2026-12-13-ai-parse-editable-report.md) — the report shape, the section grammar and the apply step stand as decided there; this note decides which language the report is written in.

Superseded in part by: [The parse report applies the wording each section shows](2026-12-17-parse-report-applies-the-shown-wording.md) (card #313) — the wording sides, the `translated` flag and the rule about equal wordings stand as decided here; the two whole-report apply buttons this note kept were replaced by one button that applies the per-section selection, and the keys `new.aiReport.applyNote` / `new.aiReport.applyEnglish` named there no longer exist.

## Problem

Card #310, after card #307. The operator pasted a Russian note and got the whole report in English, and the per-section toggles did nothing: both states showed the badge `EN` and the same text.

The cause was the decision behind #307: the wording of the report followed the *user*, and "the user" was read as the language of the interface. The board takes that language from `document.documentElement.lang`, which the DSH locale service pins to the interface locale — the live profile pins it to `preference: en` — so a Russian note was parsed with an English preamble and answered in English. The toggle was then a control with two identical states, and the reply of a model that offered no `english` object made the English side fall back to the user's own wording, which hid the difference instead of showing it.

Two complaints met here: the report was not in the language the note was written in, and the toggle looked dead.

## Decision

**The wording of the report follows the note.** The model answers in the language of the note and names that language in its reply (`language` in `TasksFlowParseDraft`, `src/protocol.ts`); the board reads the code with `readParseLanguageCode` (`src/core/parse-language.ts`), which normalizes it and drops an unusable value. The English wording of the same work rides beside it in the `english` object, and it is optional: a reply without it is not an error.

**The language of the interface is a fallback, not the source.** The request still carries the language the browser shows (`language` in `TasksFlowParseRequest`), but the Host names it to the model as a fallback (`INTERFACE LANGUAGE` in `rosterPreamble`, `src/host-ai.ts`) and asks for it only when the language of the note cannot be told. `SYSTEM_PROMPT` says the wording follows the note and names the reply member `language` as the code of the language the fields are written in — never the language of the interface.

**A toggle that would change nothing is not shown.** A section carries `translated` (`ParseReportSection`, `src/core/parse-report.ts`): whether its English wording differs from the wording of the note. The toggle appears only on a section that differs, and the English apply button appears only when the report carries an English wording of its own (`reportHasEnglish` in `src/client/board/NewTaskModal.tsx`). The badge on the toggle names the wording the click leads to, not the one on screen; with no named language the badge shows the globe alone rather than a guessed code.

**The per-section wording of #307 survives, with the note as its first side.** The two sides of a section are the wording of the note and the English one (`ParseReportLanguage` is `'note' | 'en'`), a section toggle still shows one and returns to the other without losing an edit or a filled field, and the two apply buttons still add one version each.

## Alternatives considered

**Reading the language of the operator from the note itself.** Rejected: the note is the work, not the person; a note in another language belongs to a task about that language, and answering in the interface's language would be just as wrong as answering in the note's.

**Keeping the interface language as the source and asking the operator to set the language preference.** Rejected: it makes the report's language depend on a setting the operator may never touch, and the live profile pins the interface to English by default; the note is already at hand and says what language it is in.

**Asking the model for both wordings always and letting the operator pick.** Rejected: the model already answers in one language; asking for a second wording is the English side that exists. A model that answers in English for an English note then has nothing to translate, and the toggle disappears — which is the honest outcome.

**Keeping the toggle on every section and marking the equal ones.** Rejected: a control whose two states look the same is the complaint of this card; the difference is stated by the presence of the toggle itself.

## Consequences

The prompt carries one more rule and one more reply member, and the report carries a language per section instead of a language of the interface. The keys `new.aiReport.applyUser` and `new.aiReport.toggleUser` became `new.aiReport.applyNote` and `new.aiReport.toggleNote` in `en` and `ru` alike, and the hint names the language of the note. The interface language still decides the wording of the *interface* — this note does not touch that: the DSH locale service pins `document.documentElement.lang` to the interface locale, and the board's own UI strings follow it.

A note whose language cannot be told — an empty note, a note of pictures, a model that answers without naming the language — gets the interface language as its wording, and no badge on the toggle.

## Testing

`tests/parse-language.spec.ts` covers the code named by the reply: a plain code in, an unusable value out. `tests/host-ai.spec.ts` covers the preamble (`INTERFACE LANGUAGE`, the name of the language), the system prompt's rule about the language of the note, the reply member `language` carried into the draft, and a reply with no usable language. `tests/parse-report.spec.ts` covers the `translated` flag and the two wordings of a section. `tests/ai-parse.spec.tsx` covers the badge of the toggle, the missing toggle on equal wordings, the missing English button on a one-wording report, and the language of the interface as the fallback the request carries.
