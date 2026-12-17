# Agent Note: An open question of a card carries a number, a kind and its own history, and the number is spent once

Status: implemented

Partially supersedes [the run results of a card](2026-12-08-task-board-run-results.md): this note takes over the SHAPE of a card's open question (`number`, `kind`, `entries`) and the numbering the card hands out, and that note keeps the run results themselves, the results section, the open-question counter of the tile and the rule that `tasks_flow_report` is the only writer of a result. It extends [the whole-card write that keeps run results](../bug-fix/2026-12-10-task-board-run-results-survive-whole-card-writes.md): the merge described there now also merges the questions of both sides and keeps their numbers and their history. It is the data layer under [the review levels of a card](2026-12-11-card-review-levels.md), whose `addReviewFindings` now mints its remarks through the card's own numbering instead of appending them. The writers of each entry kind live in [the question actions](2026-12-13-open-question-actions-and-escalation-carry-over.md), which this note's shape made possible.

## Problem

An open question was three fields: an id, a text and a raised moment. That was enough while a question was a line a reader glanced at, and it is not enough for what a person now does with one.

**A reader could not name a question.** The card has had an immutable number since [the numbering decision](2026-12-09-card-numbering.md), and a question had no address inside it, so every reference to a question was a quote of its text: a review remark, a card escalated out of a question and a person's own note about it all pointed at nothing a second reader could follow.

**A question could not say what it waits for.** Some questions ask for a fact the board itself can settle and some ask for a decision only a person makes, and the card showed both the same way. With no field for the difference, every reader had to work it out from the wording, and no machine could answer the easy one.

**A question had no history of its own.** The answer to a question, the operator's reasoning, the model's explanation and the instruction a person gives when sending the question to a session are all things a reader needs afterwards, and none of them had a home. They either went into the question's `text` — where the next writer overwrote them — or into the run results, which the card compresses by deleting old records. A question is the durable half of a run's outcome; its history has to live on the question.

**And a number, once shown, may not be handed out again.** A card that deleted a question and raised a new one would give the new one the old one's number if the number were derived from the list, and a reference written down yesterday would silently point at a different question today.

## Decision

Five decisions, expanded below:

1. `CardOpenQuestion` carries `number`, `kind` and `entries`, and `QuestionEntry` is the question's only history.
2. The card owns the numbering: `TaskRecord.questionNextNumber` is the number it has not spent, a number is minted once and never reused.
3. Normalization repairs the new fields instead of dropping the question: an unknown kind reads `decision`, an unknown entry author reads `board`.
4. The whole-card merge keeps the number, the kind, the history and the counter of the board's side.
5. `hasOperatorMark` is one predicate: the operator marked the question if it left a `comment` or a `decision` there, and nothing else marks it.

## The shape of a question

`CardOpenQuestion` in `src/core/tasks.ts` gained three fields beside the ones it had:

- `number: number` — the question's address inside its card. A closed, immutable number, shown to a reader as `#<card number>/<question number>`; the card number is owned by [the numbering decision](2026-12-09-card-numbering.md).
- `kind: QuestionKind` — `decision` | `info` (`ALL_QUESTION_KINDS`, `isQuestionKind`). A deliberative mark of the model, not a verdict: `info` says the model asked something it could not settle itself, `decision` says a person has to decide. A question that states no kind reads `decision`, which is the conservative reading: it is treated as something a person has to settle rather than as a note.
- `entries: QuestionEntry[]` — the question's history. `QuestionEntry` is `{ id, at, kind, author, text, cardId?, executionId?, continues?, carries?, linksExplanation? }`, with `QuestionEntryKind` = `comment` | `decision` | `explanation` | `instruction` | `escalation` and `QuestionEntryAuthor` = `operator` | `model` | `board`, both closed sets with their own guards (`isQuestionEntryKind`, `isQuestionEntryAuthor`) and their own lists (`ALL_QUESTION_ENTRY_KINDS`, `ALL_QUESTION_ENTRY_AUTHORS`). The last two fields are the marks of a text the board had to store in pieces; [this later decision](../bug-fix/2026-12-13-question-text-carried-not-dropped.md) owns them. `linksExplanation` is the anchor of the explanation a comment line points at; [a question's explanation reaches the comments as one link line](../bug-fix/2026-12-15-question-explanation-enters-comments-as-one-link.md) owns it.

`NewOpenQuestion` is `Omit<CardOpenQuestion, 'number'>`: a producer states everything except the number, because the number is not the producer's to choose. The producers are `applyReportResult` (`src/core/use-cases/task-result.ts`, the run's `openQuestions`) and `addReviewFindings` (`src/host-service.ts`, a reviewer's remarks); both build `NewOpenQuestion` values and hand them to the card.

**The entries are the only home of the question's history, and the actions that write each kind sit on top of this contract.** This note owns the data shape, the repair and the reading; the writers of an operator's comment, an operator's decision, a model's explanation and the record of an escalation belong to [the question actions note](2026-12-13-open-question-actions-and-escalation-carry-over.md), which owns the authorship rule. What is fixed here is that the history lives on the question and nowhere else, and that no path of this feature rewrites a question's `text` to record an answer. The `instruction` entry is written by the continuation run of a question and has no writer yet.

## The number is minted once and never reused

`nextQuestionNumber(questions?, stored?)` reads one past the highest number the questions carry, compares it with the counters handed in, and returns the greater of them — or `undefined` when the card never asked anything and stores no counter. `appendOpenQuestions(task, added)` is the one way a question enters a card: it numbers the added questions in the order given, starting from `nextQuestionNumber`, and returns the questions together with the counter the card must store.

**The counter is a field of the card, not a derivation.** `TaskRecord.questionNextNumber` is the number the card has not spent. Closing, escalating or dropping a question does not free its number, because the counter remembers what was spent while the list remembers only what is still there. A card that never asked anything carries no counter at all, so an untouched ledger grows no field.

**Why a derivation was not enough.** `questionNextNumber = max(number) + 1` is idempotent and needs no field, and it hands out a number twice the moment the question that held the highest one is deleted or resolved away. The card has to remember a number it no longer shows.

**The number is immutable in every path that writes a card.** The whole-card merge takes the board's number and ignores the snapshot's, exactly as the card's own number is taken (`src/core/task-merge.ts`), and the counter only moves forward: `mergeTaskRecords` stores `nextQuestionNumber` over both sides, so neither a stale snapshot nor an import can make the card reuse a number.

**A card that is imported brings its counter.** `importedTask` in `src/protocol.ts` carries `questionNextNumber` beside `openQuestions`, and `validImportedKnownFields` refuses a malformed counter rather than repairing it, because a repaired counter is exactly the reuse the field exists to prevent.

## Normalization repairs the new fields

`normalizeOpenQuestions(value, limit?)` keeps its old rules — a blank text loses the question, repeats by text keep the first, the list is capped at `CARD_OPEN_QUESTIONS_LIMIT`, `source` survives — and adds the repair of the new fields. (The rule that a stored text was cut to `runResultQuestionMaxLength` no longer holds: [a text longer than its limit is carried, not dropped](../bug-fix/2026-12-13-question-text-carried-not-dropped.md) replaced it, and the repair now keeps what the ledger already holds.)

- **The number is repaired, not trusted.** A question that states a whole number at least 1 keeps it; every other question is numbered after the highest number the list states, in the order of `raisedAt`. The pass is therefore idempotent on a numbered card and gives a hand-written or older list a stable numbering.
- **The kind is repaired to `decision`.** A kind this build does not know, and a missing one, read `decision`; the question is never dropped over its kind.
- **The entries are repaired one by one** (`normalizeQuestionEntries`): an entry without a usable text loses itself; a kind this build does not know reads `comment`; an author this build does not know, and a missing one, reads `board` — a reading that never impersonates the operator, because `hasOperatorMark` is what makes the board show that a person spoke; an entry without an id gets one derived from its instant and its position (`question-entry-<at>-<n>`), so an id is stable across loads; the marks that say a piece continues the entry before it, or carries the question's own text, survive the repair, and the list is capped at `CARD_QUESTION_ENTRIES_LIMIT`.

`CARD_QUESTION_ENTRIES_LIMIT` is a fixed count of 100, like `CARD_OPEN_QUESTIONS_LIMIT`: it is a count, not a text limit, so it does not follow the `text-limits` configuration.

## Migration v19 to v20

The ledger generation goes to `TASKS_FLOW_SCHEMA_VERSION = 20`, and `TASKS_FLOW_PRE_OPEN_QUESTIONS_SCHEMA_VERSION = 19` joins `TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS`. The redesign plan named the step v18 to v19; v19 had already shipped as the card's review level ([that decision](2026-12-11-card-review-levels.md)), so the migration keeps the plan's meaning and takes the next free generation instead of reusing a published one.

**The migration has no separate step, and that is deliberate.** `parseHostTasks` (`src/core/store.ts`) repairs every row, `normalizeOpenQuestions` numbers the questions a card already carries in `raisedAt` order, and `nextQuestionNumber` stamps `questionNextNumber` from the repaired list and the counter the row already stored. Loading and writing the document back is the migration, exactly as the migrations before it worked: each earlier generation also only added a field that normalizes to a safe reading. The questions of an older card therefore come back numbered oldest first, with `kind: 'decision'` and an empty history, and none of them is lost; the document is written back as v20 by the ordinary save.

**A question's number is also repaired on the way in, so a damaged ledger does not lose a numbering.** A stored number that is not a whole number at least 1 is replaced by the position-derived one, and a stored counter that is not one is ignored in favour of the list.

## The whole-card merge

`mergeTaskRecords` (`src/core/task-merge.ts`) merged questions by id and replaced the list otherwise. It now merges one question field by field (`mergeQuestion`):

- **The number and the id come from the board**, so a snapshot cannot renumber a question that a reference already points at.
- **The state, the text and the kind come from the incoming snapshot**, which is the side that knows whether the question was closed, escalated or reworded.
- **The entries are merged by id** (`mergeQuestionEntries`): an entry that either side holds survives, the incoming text wins for an id both sides hold, and the history is ordered by `at`, so the two sides read as one chronicle.

`questionNextNumber` is recomputed from the merged questions and both stored counters, and written only when it is defined, so a card without questions carries no counter and a card that has one never loses a spent number.

## The operator mark

`hasOperatorMark(question)` in `src/core/card-results.ts` is true when the question holds an entry whose `author` is `operator` and whose `kind` is `comment` or `decision`. An `explanation` of the model, an `instruction` given to a session and an `escalation` record do not mark the question: they are the board's and the model's acts, and only a person's comment or decision is a person having spoken. The predicate is one function because the tile mark and the briefs must not disagree about it, and it is why an unknown author is repaired to `board` rather than guessed. The readers that show the mark arrive with the steps that show them; this step owns the reading. The board tile is the first reader: `settledMarkCount` in `packages/dsh-tasks-flow/src/client/board/question-summary.ts` counts the settled questions that carry the mark, and the tile wears the stamp of settled questions only when that count is above zero.

## Alternatives considered

**Deriving the next number from the list.** Rejected: it is idempotent and cheaper, and it hands out a spent number as soon as the question holding the highest one is deleted or resolved away. A reference `#12/3` would then point at a different question.

**Making `number` optional until a surface shows it.** Rejected: an optional number is a field every reader has to guard and a state the migration would have to keep creating. A question without a number is a question produced by an older build, and normalization gives it one at the boundary.

**A `kind` of `question` and a `kind` of `blocker`.** Rejected: the field says what the question waits for, and there are exactly two answers — a fact the model lost (`info`) and a decision a person makes (`decision`). Any third name would be a severity, and severity has its own precedence rules on the card.

**Dropping a question whose kind or entries are unreadable.** Rejected: the question is what a person has to read, and a damaged kind or a damaged entry has a safe reading. Only a blank text loses a question, because there is nothing left to read.

**Keeping the question's history in the run results.** Rejected: the results are compressed by deleting old records, and the question outlives every record that mentions it. A history stored in the results dies with them.

**Repairing an unknown entry author to `operator`.** Rejected: the mark says a person spoke, so a reading that guesses the operator would put a person's signature on a machine's sentence. `board` is the reading that claims nothing.

**A separate optimistic counter written by each producer.** Rejected: two producers that each count for themselves renumber on the same list, and the merge would have to reconcile two counters instead of one. The card owns the number and the producer only states what it raised.

## Consequences

- A question is addressable: a review remark, an escalated card and a person's note can point at `#<card>/<question>` and stay correct after the list changes, because the number is spent once.
- An older ledger upgrades on load and is written back as v20 without a dedicated migration step; every question survives and gains a number in `raisedAt` order, `kind: 'decision'` and an empty history.
- A card that never asked a question carries neither `openQuestions` nor `questionNextNumber`, so an untouched document grows no fields.
- The whole-card write keeps a question's history, so the paths that rewrite a card (moving a card, extension metadata, an import) can no longer lose an answer a person wrote.
- The entries have a shape and a repair, and the actions that add a comment, an answer or an escalation record write into it: [the question actions note](2026-12-13-open-question-actions-and-escalation-carry-over.md) owns them. The `instruction` entry waits for the continuation run of a question.
- The repair of an unknown author to `board` means an old or hand-edited entry can never show up as an operator mark: the mark under-reports rather than over-reports a person's participation.
- `docs/features/open-questions.md` owns the data contract and the numbering; `docs/features/host-registry.md` owns the generation and its migration sentence; the capability map states the current generation.
- The host half changed (`src/protocol.ts`, `src/core/store.ts`) and the client half gained nothing, so this step reaches a running service after a DSH restart and needs no page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/open-questions-model.spec.ts` pins the model: a v19 document is numbered oldest first and written back as v20, `questionNextNumber` follows the highest number, a question without a kind reads `decision`, an unknown kind reads `decision`, an older question carries an empty history, a deleted question's number is not handed out again, `appendOpenQuestions` mints from the counter, `nextQuestionNumber` is undefined for a card that never asked, an entry is repaired by author, by kind and by the question's text limit, and `hasOperatorMark` is true only for the operator's own comment and decision.
- `packages/dsh-tasks-flow/tests/task-merge.spec.ts` pins the merge: a snapshot without the question keeps its number, kind, entries and the card's counter; the entries of both sides merge by id in `at` order with the incoming text winning and the number unchanged; a stated board number wins over the snapshot's; a card without questions carries no counter after the merge.
- `packages/dsh-tasks-flow/tests/run-results-redesign.spec.ts` pins that the questions of both sides survive a whole-card write, and `packages/dsh-tasks-flow/tests/run-results.spec.ts` pins that a v9 ledger is written back as the current generation.
- `packages/dsh-tasks-flow/tests/question-summary.spec.ts` pins the tile reader: a settled question closed as trivia, an escalation record and the instruction of a session escalation leave no mark, a comment and a saved decision of the operator do, and the summary line still counts every settled question of the card; `packages/dsh-tasks-flow/tests/board-view.spec.tsx` pins that the painted tile wears no stamp for the silent card and names only the spoken-on questions for the other one.
