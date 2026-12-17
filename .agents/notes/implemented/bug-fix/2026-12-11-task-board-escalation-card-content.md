# Agent Note: An escalated question reaches the new card through its description alone

Status: implemented

Смежное решение: [эскалированная карточка рождается в проекте исходной](2026-12-14-escalated-card-inherits-the-project-of-its-source.md) — эта нота владеет текстом карточки и её заголовком, та владеет её проектом.

## Problem

Escalating an open question created a card that repeated the text of the question three times: the title WAS the question, the prompt WAS the question, and the expected result repeated it as well. The person who asked for this read the resulting card in the board and found it unusable: a prompt that only restates a question tells the model nothing about what to do with it, an expected result that copies the question is not a yardstick, and the same sentence standing in three fields pushes the actual instruction out of sight.

The link the card shows beside the escalated question carried the whole title of the new card, so a long title ran past the edge of the card window.

## Decision

**The text of the open question is copied into the description only.** `applyEscalateQuestion` (`src/core/use-cases/task-escalation.ts`) builds the description through the unchanged `escalationDescription` — the question plus the source card and the run that raised it — and no other field of the new card carries the question.

**The operator's own words shape the title and the prompt.** The escalation window (`src/client/board/RunResultEscalateModal.tsx`) asks for them in a textarea (`data-run-escalate-words`); they travel as the optional `words` field of the `escalate-question` action (`src/protocol.ts`, trimmed, bounded by `TASKS_FLOW_MESSAGE_MAX_LENGTH`, omitted when empty) through `BoardController.escalateOpenQuestion(taskId, questionId, type, words?)`. The words are optional: an escalation stays one action, and a card created without them still says what its kind asks for.

**The title is the operator's first line.** `escalationTitle` takes the first non-empty line of the words, cut with an ellipsis at `ESCALATION_TITLE_MAX_LENGTH` (120); without words it falls back to `Escalated from <title of the source card>`.

**The prompt starts with the verb the kind of the card asks for.** `escalationPrompt` opens with `Explain` for a research card, `Fix` for a defect, and `Implement` for a feature and a task, then says that the text of the question is in the description of the card and has to be read before the work starts, and appends the operator's words as their own block when they were given.

**The expected result is the wording of the kind, never a copy of the question.** `escalationExpectedResult` states, per kind, what counts as done — an explained and answered question with its evidence for research, a fixed defect with the project checks still green for a defect, implemented and verified work for a feature and a task. It is always set, so a research card passes the create path's own `expectedResultRequired` gate without repeating the question.

**A feature keeps the instruction in its description.** The board drops the run prompt of a feature (`carriesRunPrompt`), so the prompt the escalation built would vanish; for that kind the instruction is appended to the description instead, and the question still stands there alone.

**The link to the created card is short.** `shortCardTitle` (`src/client/board/card-view.ts`) shows the card number and the head of its title cut with an ellipsis at `SHORT_CARD_TITLE_MAX_LENGTH` (32), the link itself is bounded by its row (`.runResultEscalatedLink` in `board.module.css`: `overflow: hidden; text-overflow: ellipsis`), and the whole title stays on the link as its tooltip and accessible name.

## Alternatives considered

**Keep the question in the prompt and in the expected result, as before.** Rejected: a prompt that only restates a question gives the model no instruction, and a yardstick that repeats the question cannot judge the answer to it. The question belongs in the one field that carries context — the description — and the instruction belongs in the fields that tell the model what to do.

**Require the operator's words before an escalation can be confirmed.** Rejected: escalation is a single action taken from the results of a run, and refusing it until somebody types a sentence would leave the question open on the board. The words are optional, and the prompt still says what the kind of the card asks for without them.

**Leave the prompt of a feature empty and rely on the tasks created inside it.** Rejected: the words of the operator and the verb of the kind would be lost the moment the card is created, because the create path drops the run prompt of a feature. Appending the instruction to the description keeps it where a feature is read from.

**Shorten the link with CSS alone.** Rejected: an ellipsis that depends on the width of the window hides a different amount of the title on every screen, and a reader cannot tell which card the link names. The label is short by construction — number plus a 32-character head — and the whole title stays reachable on the link itself.

## Consequences

- The card an escalation creates no longer repeats the question: it is in the description, and the title, the prompt and the expected result are built from the operator's words and the kind of the card.
- The `escalate-question` action carries one optional field (`words`); the wire gate accepts it, trims it and bounds it, and an escalation without it behaves as before.
- A research card states an expected result of its own wording, so the create path never refuses an escalated research card for a missing expectation.
- The link beside an escalated question fits its row whatever the length of the new card's title.
- Required verification: `packages/dsh-tasks-flow/tests/run-results-escalation.spec.ts` covers the title taken from the operator's words, the question standing in the description alone, the verb of each kind, the words carried into the prompt, the expected result that copies no question, the research card and the `words` field on the wire; `packages/dsh-tasks-flow/tests/run-results-compact-ui.spec.tsx` covers the words the window hands to the board and the short link to the created card.
- The behaviour is documented in `docs/features/open-questions.md` (the escalation section); the host half of the change takes effect in a running DSH service after its restart.
