# Agent Note: A question's explanation reaches the comments as one link line, not as copied text

Status: implemented

Extends [a question's entries and their named writers](../feature/2026-12-13-open-question-actions-and-escalation-carry-over.md): that note decided who may write which entry and left what the explanation window stores when the operator adds an explanation to the comments to the window; the window stored the full text, and this step changes what it stores and what the history shows. It keeps [the shape of an open question](../feature/2026-12-13-open-question-numbers-and-entries.md) and gives a comment one more optional field, and it reads an added explanation through [the carried text of a stored entry](2026-12-13-question-text-carried-not-dropped.md).

## Problem

The explanation a run wrote appeared twice the moment it arrived. The history under the question — the area the operator reads as the comments of the question — rendered every entry of the question, and an `explanation` is an entry, so the wall of the model's text was shown there without anyone asking; the explanation already has a window of its own, and the duplicate buried the person's own words under the model's.

Adding the explanation to the comments — the one action the window offers for keeping it — made the duplication permanent: pressing add stored the full text as one comment, so the history could not tell "the operator chose to keep this explanation" from "the operator typed these words", and a long explanation occupied the comments forever although its window still shows it.

Two requirements followed. An explanation lives in its window alone until a person decides otherwise. And when they decide to keep it, the comments carry a line that opens exactly that explanation again: a question can hold several explanation runs, the window shows one at a time, and a line that opened "the latest one" would lie about which one was kept.

## Decision

**The history renders the words of persons only.** `RunResultQuestionHistory` (`src/client/board/RunResults.tsx`) filters `explanation` entries out of the runs it lists and counts: the model's words reach the operator through the window, never through the comments area. A question whose only entry is an explanation carries no history block at all.

**A comment can name the explanation it is about.** `QuestionEntry` and `NewQuestionEntry` (`src/core/tasks.ts`) carry an optional `linksExplanation: string` — the id of the head entry of the explanation run the line points at. `appendQuestionEntry` writes the anchor on the head piece only, `normalizeQuestionEntries` keeps it when it is readable non-empty text and drops it otherwise, and `explanationRunById(entries, entryId)` resolves an anchor to the joined run or to nothing.

**The window writes one line.** Saving the explanation posts a `comment-question` action whose `text` is the localized label ("Open explanation", "Открыть объяснение") and whose `linksExplanation` is the id of the explanation the window shows. The wire gate (`src/protocol.ts`) accepts the field bounded as an entry id (at most 128 characters, trimmed; a blank link is dropped rather than stored), and `commentQuestion` (`src/core/use-cases/task-result.ts`) refuses a stated anchor that is not an explanation entry of the same question — a link is never stored pointing at nothing, and never at a person's own words.

**The link line opens the window of its own explanation.** A history line that names a living explanation renders as a button (`[data-run-question-explanation-link]`) instead of its text, and the section opens the explanation window with the anchored run: the text shown is that run's, and the window recognizes the explanation as already added through the anchor, so one explanation is added once and the link cannot offer it again. A line whose explanation was deleted keeps rendering its stored label as a plain comment: the line dies honest, and no path leaves a wall of text in the comments after all.

## Alternatives considered

**Storing the full text and collapsing it in the history.** Rejected: the text would still travel as the operator's own words — the escalation carry-over copies a question's `comment` entries into the new card's description, and a collapsed wall is still a wall the next reader inherits as something a person said.

**Hiding the explanation in the history only after it was added.** Rejected: the defect was that the text appears without anyone asking; showing it by default and hiding it later inverts the rule the requirement states.

**Pointing the line at the latest explanation instead of at an id.** Rejected: a question can hold several explanation runs and the window shows one of them at a time, so a line bound to "the latest" opens a different text after the next answer arrives.

**Binding the line to the explanation's text.** Rejected as the key: an edited or piece-split entry moves its text and not its id; matching the stored text stays only as the legacy recognizer for comments added before this step, so a question whose operator line already carries the full explanation is still read as added.

## Consequences

- The comments area stays clean after an explanation arrives, and no path writes an explanation's text into a comment: the client has two writers of `commentOpenQuestion` — the comment dialog, which writes the person's words, and this window, which writes one link line — and the ledger's instruction continuation writes only the person's own words.
- Comments written before this step keep working: an old full-text comment stays a comment of the operator, nobody's history is rewritten, and the exact-text match still suppresses offering the same explanation twice.
- The `linksExplanation` key rides the wire gate, which is host-half validation: a service built before this step refuses the action at the gate and the board shows its failure line, so the full path takes effect when the operator restarts the DSH service; the client half — the clean history, the link line, the window — is live after a reload once `pnpm build` has run.
- Required verification:
  - `packages/dsh-tasks-flow/tests/run-results-view.spec.tsx` pins the painted surfaces: a question whose only entry is an explanation has no history block; an explanation never appears among the counted comments; a link line opens the window of the anchored explanation and does not offer it again; a link whose explanation is gone renders the plain stored line.
  - `packages/dsh-tasks-flow/tests/report-result.spec.ts` pins the use case and the gate: a comment with a live anchor stores the anchor, a comment naming a gone entry or a person's entry is refused by name, the wire passes the bounded id, drops a blank one and refuses a stranger or an over-long one.
  - `packages/dsh-tasks-flow/tests/open-questions-model.spec.ts` pins the repair: a stored anchor survives reading back, an unreadable one is dropped and the line stays a plain comment.
