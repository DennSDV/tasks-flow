# Agent Note: A card asks one matter once, however a later run rewords it

Status: implemented

## Problem

Card #315, escalated from card #296. A card that goes round a second time — a report returned by the reviewer, a card sent back to work, a run that answers an operator's comment — writes its report again, and the second report restates the questions of the first one in reshaped words. The card carried four questions from the first run and four more from the second: the operator answered the same matter twice, the counter on the tile doubled, and escalating either copy of a question opened a card for a question that already had one.

The board already had a rule against repeats: `appendQuestions` dropped a question whose text was already on the card. That rule catches a copy and nothing else. A model never copies itself — it says the same thing again with the comma moved and one clause shortened, which is exactly what two records of one card did on #296 (their texts differed by a handful of characters and by several whole words).

## Decision

**The words of a question decide whether the card already asks it.** `isSameQuestionText` (`src/core/tasks.ts`) compares the two sets of words of the texts — the Dice coefficient, twice the shared words over their total — and calls them one question at `QUESTION_TEXT_SIMILARITY` = 0.75. Case, punctuation, word order and language carry no weight: the measure never leans on one language's spelling, which matters because the board's cards are written in Russian as often as in English. The two constants are rules of the board like the counters of items, not entries in `text-limits`: a configured length bounds what is stored, and must never change what reads as the same question.

**A text too short to be evidence is matched by its words alone.** "Does the run need a report?" and "Does the run need a reviewer?" share almost everything and ask about different things; a sentence of six words has no vocabulary to overlap by accident. Below `QUESTION_TEXT_MIN_WORDS` = 8 unique words the board requires the identical set of words, and a text of no words at all is matched by its characters. The threshold sits between what was measured on real cards: reworded repeats of one report score 0.80 to 0.98, while two genuinely different questions of the same feature card score 0.07 to 0.36.

**The match reads a stored question whole.** A question longer than `runResultQuestionMaxLength` keeps its head and carries its rest in its own history (`carryQuestionText`); comparing the head alone would let a reworded restatement of the whole text slip through as new. `appendQuestions` therefore compares against `questionFullText` of every question the card holds, and against every text the same report already added, so one report cannot raise a matter twice inside itself either.

**A repeat spends no number and moves no state.** The card hands out numbers from `questionNextNumber` and a dropped repeat never reaches that counter, so the address `#<card>/<question>` of a question stays stable across runs. A restated question keeps the state the person gave it: a question they closed stays closed — a run restating a matter is not a person reopening it, and reopening stays the operator's button (`reopen-question`) — and an escalated one stays escalated and keeps pointing at the card it became. The trace of what a run said survives where it always did: in that run's own record, under `raisedQuestions`.

**The same rule holds the reviewer's remarks.** `addReviewFindings` (`src/host-service.ts`) applied the exact-text test to `findings`; it now applies the same matcher, so a remark that restates a question of the work — which the reviewer brief already forbids in words — is dropped by the board as well.

**The model is told the rule.** The report tool description (`src/host/agent-tools.ts`) states that a question the card already carries is not asked a second time, however it is reworded, and points the run at `tasks_flow_get` for the questions and at `resolvedQuestions` for settling one it already asked.

## Alternatives considered

**Fixing only the prompt.** Cheapest, and the reviewer brief already carried the instruction on card #296 — the reviewer still repeated it. A rule the board cannot check is a wish: the duplicate is created by the write, so the write is where it is refused.

**Reopening a resolved question when a run asks it again.** It keeps the model's signal that the matter is still open, and it was the tempting symmetric move, because a run may already close a question through `resolvedQuestions`. Rejected: it lets a run that never read the answers undo a person's decision on every following report — the loop the operator was complaining about, with the roles reversed. The signal is not lost either: it stays in the record of the run that re-asked, and one click reopens the question.

**An exact-text test kept, with whitespace, case and punctuation folded.** It catches the comma-moving restatements of #296 but not a shortened clause, and the operator's example pairs differ by whole words ("записан только словами" against "записан словами", plus a dropped parenthetical). The card would still have doubled.

**A lower threshold, 0.7.** The margin to unrelated same-topic pairs is enormous either way; 0.75 was chosen because the false-positive cost — a real question silently merged into another and never shown to a person — is worse than the false-negative cost of one more duplicate a person closes by hand.

**Embeddings or an LLM judgment of "same matter".** Non-deterministic, paid, and unavailable to a pure ledger module that must repair and write the same document offline; the vocabulary overlap of a restatement is strong enough evidence on its own.

## Consequences

The write paths `appendQuestions` (`src/core/use-cases/task-result.ts`) and `addReviewFindings` (`src/host-service.ts`) no longer decide a repeat by characters, so a card that runs twice carries one set of questions and the numbering of its earlier questions does not shift. `normalizeOpenQuestions` still drops exact repeats only: reading the ledger never merges questions a person already answered, so no stored document changes under the new rule — the merge happens where a question is written.

The rule can still merge two questions that differ by one content word while sharing eight or more others; the board's records keep every text each run stated, so nothing the model said disappears, and a person who wants the merged matter as its own question asks it on the card.

The report tool description grew by one sentence; the agent tool surface test suite reads descriptions by substring, and nothing asserted the removed wording. Card #296 keeps the eight questions it already holds — the board does not rewrite history it did not write — while its third run onwards cannot add a ninth restatement of them.
