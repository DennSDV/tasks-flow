# Agent Note: A text longer than its limit is carried into the history of the question, never dropped

Status: implemented

Supersedes one rule of [the open question numbers and entries note](2026-12-13-open-question-numbers-and-entries.md) — the rule that the repair pass cuts a stored question text and a stored entry to `runResultQuestionMaxLength` — and one sentence of [the run results note](2026-12-08-task-board-run-results.md), the one that says the browser half knows no configuration. Both notes keep everything else they own; their stale sentences were corrected in this change.

## Problem

Escalating an open question into a card copied the question into the new card's description, and the copy arrived cut in mid-sentence. The same thing happened in the windows that show an explanation: a long answer was readable while the run had just written it, and came back a fragment after a reload.

The card that reported this is itself the artifact: its description ends mid-word at exactly 500 characters, which is the default of `runResultQuestionMaxLength`, even though the operator had set every text limit of this board to `-1` (no limit).

Three defects were stacked:

- **A limit was a cut, not a bound.** `runResultQuestionMaxLength` was applied to the question's own text and to every entry of its history, so the part that did not fit simply did not exist. Nothing said so: the reader saw a sentence that stopped.
- **Two paths ignored the configured limit entirely.** The escalation and the browser's local writes called the model with the hardcoded default, so a board configured to store everything still cut at 500, and a board configured to store nothing still wrote 500 characters.
- **The repair pass cut again on load.** `normalizeOpenQuestions` bounded a stored text by the current limit, so widening a limit afterwards could not bring the lost characters back, and a reload of an already-stored answer could show a shorter text than the one that was written.

## Decision

**A limit bounds one piece of text; it does not decide how much of what a person or a run wrote survives.** Where a text does not fit, the board splits it and keeps every piece, and the reader is told where the rest lives.

- `splitTextByLimit` and `cutTextPiece` (`src/core/text-limits.ts`) cut at a line break, then at a word boundary, and only as a last resort mid-word, so a stored piece reads as prose.
- `appendQuestionEntry` (`src/core/tasks.ts`) writes a too-long entry as the head plus continuation pieces marked `continues: true`. Those pieces are storage, not a second thing that was said.
- `carryQuestionText` writes a too-long question text as the question's `text` (its head) plus the remainder in the history of that same question, as entries marked `carries: 'question'` and authored by `board`.
- `questionEntryRuns` reads the pieces back as the runs they are, and `questionFullText` reads a question as the whole text it was written with. The escalation, the review brief and the model-facing surfaces use `questionFullText`; the surfaces that show an answer use the run.
- The row of the card shows a localized note (`questionCarriesText`) rather than an English marker embedded in the data, so the carried text stays exactly what was written in any language.
- The repair pass no longer cuts: `keepStoredText` keeps a stored text whole and takes it away only for the one reading that means "this text is not stored at all" (`0`). `-1` stores the text in one piece.
- The configured limits are the board's single answer. `snapshot()` publishes them as `textLimits`, `BoardController` mirrors them and passes them to every local write, and `applyEscalateQuestion` takes an `limits` option that `HostTaskLedger` fills from its own configuration face.

## Alternatives considered

**Raising the default limit, or turning it off for this board.** Rejected: the operator had already set no limit and the text was still cut, because the escalation and the browser path never read the configuration. Fixing the number would have left the silent cut in place for every other board.

**Embedding an English marker in the stored text** ("(the rest of this question is in its history)"). Rejected: the stored text is the person's or the model's words, and rewriting them to add a UI note both corrupts the round trip and puts English into a Russian interface. The note is a rendering of the `carries` mark instead.

**Trusting each surface to concatenate the pieces itself.** Rejected: three readers needed the same rule (the history list, the explanation window, the escalation), and a rule that each one re-derives is a rule that one of them will get wrong. `questionEntryRuns` and `questionFullText` are that one home.

**Re-cutting the stored text on load so the document always respects the current limit.** Rejected: it is the destructive half of the defect. A limit governs what the board writes, and the settings hint already promised that stored history is not cut.

**Bumping the ledger generation to v21 for the two new entry fields.** Rejected: both fields are optional, normalize preserves them, and the merge reads the stored text of the incoming side, so an older build loses nothing but the note that a piece continues. The schema contract is unchanged.

## Consequences

- Nothing that was written into a question disappears because of a length. A text that does not fit is stored in pieces and read back whole.
- A ledger written by an earlier build keeps its already-cut texts: what was thrown away before this change is not recoverable, and the repair pass will not invent it. The card that was escalated from a truncated question keeps the truncated description until someone edits it.
- Very long texts now occupy more entries, so a question with a great deal written into it reaches `CARD_QUESTION_ENTRIES_LIMIT` (100) sooner. That cap is a count, and dropping the oldest entry of a history is the one loss this change keeps deliberately.
- The board and its mirror agree: a card shown in the browser is bounded by the same configuration that wrote it, because the snapshot carries the limits.
- `escalatedCard.description` now repeats the whole question, which is what the escalation is for; the title is still bounded to 120 characters and the expected result is still a template.
- The explanation window and the history list render the joined run, so a reload shows what the run wrote.

## Required verification

- `packages/dsh-tasks-flow/tests/text-limits.spec.ts` pins the piece cutting (line, then word, then character), the carry of a question text, and that a repaired card reads the same text back.
- `packages/dsh-tasks-flow/tests/open-questions-model.spec.ts` pins that the repair pass no longer re-cuts a stored text and that a limit of `0` reads as "no question at all".
- `packages/dsh-tasks-flow/tests/run-results-redesign.spec.ts` pins that a raised question longer than the limit keeps its head, carries the rest in its history, and reads back whole — including at the untouched default of 500.
- `packages/dsh-tasks-flow/tests/open-question-actions.spec.ts` and `packages/dsh-tasks-flow/tests/run-results-escalation.spec.ts` pin the paths a person uses: a comment stored in pieces that reads as one, a deleted explanation that takes the whole answer, an explanation promoted to a question that stays within its limit, and an escalation that honours `-1` and a short limit alike.
- `packages/dsh-tasks-flow/tests/run-results-view.spec.tsx` pins the painted surfaces: the explanation window shows the whole stored answer, the history counts one thing said, and the row says its question continues in its history.
