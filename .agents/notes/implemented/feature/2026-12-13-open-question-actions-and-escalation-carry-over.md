# Agent Note: A question's entries are written by named actions, and an escalation carries what the person already said

Status: implemented

Extends [the shape of an open question](2026-12-13-open-question-numbers-and-entries.md): that note fixed `number`, `kind` and `entries` as data and left the writers of each entry kind to the steps that own them; this note is those writers, and it keeps that note's shape, repair, numbering, merge and operator mark. It partially supersedes [the run results of a card](2026-12-08-task-board-run-results.md) on one point: the actions a run may take on a card's questions are no longer only `record` and `resolve-question`, and the tool surface is no longer the whole set of question actions. It touches [the automatic review of a card](2026-12-11-card-review-levels.md) only by stating in the data what that note already did — a reviewer's remark is `kind: 'decision'`. It is partly carried on by [a question's explanation reaches the comments as one link line](../bug-fix/2026-12-15-question-explanation-enters-comments-as-one-link.md): the actions and their authors stand, and that step bounds what the explanation window writes through `comment-question` and gives a comment its optional `linksExplanation` anchor.

## Problem

The redesign gave a question a history and a kind, and left three questions open in the very places it had to be answerable.

**Who may write which entry.** A question's entries carry an `author`, and an author is a claim about a person: the board shows a mark on the tile when a person spoke, and it presents a question to the next reader as something a human already weighed in on. If any caller could state an author, the mark would be worth nothing — a run could mark its own question as the operator's decision.

**What the model may do to a question.** A run that raised a question usually knows something about it a moment later, and it had no way to say so: it could only raise another question or close the one it raised. The obvious fix — let the run comment, answer and reopen — hands the run the operator's voice, because "comment" and "decision" are exactly the entries a reader treats as the person's position.

**What an escalation takes with it.** An escalation turned a question into a card of its own, and the operator's own reasoning stayed behind: the new card's description was the question and links to where it came from. If a person had already decided the naming or the scope in a comment on the question, the run that receives the new card could not read it, and the person had to say it again in the escalation field or not at all. The new card also had no way to be born with the gates it needs: a question handed to a card that needs a review gate got the board's default instead.

## Decision

Four decisions, expanded below:

1. The action fixes the author of an entry, and the use case refuses an author named by the caller.
2. `comment-question` (with the decision flag) and `reopen-question` are operator actions outside the model surface; `answer-question` is the model's, writes an `explanation`, and never moves the question.
3. A question's kind is raised by the run (`openQuestions` items, `decision` by default), and a reviewer's `findings` are always `decision`.
4. An escalation carries the operator's `comment` and `decision` entries into the new card's description and accepts the gates the new card is born with.

## The author is the action, not the payload

`applyReportResult` (`src/core/use-cases/task-result.ts`) owns three question actions beside `resolve-question`:

- `comment-question` — `{ questionId, text, decision?, linksExplanation? }`. Writes an entry `author: 'operator'`, `kind: 'decision'` when the flag is true and `kind: 'comment'` otherwise. A stated `linksExplanation` must name an explanation entry of the same question and is stored on the entry as the anchor of the line; [a question's explanation reaches the comments as one link line](../bug-fix/2026-12-15-question-explanation-enters-comments-as-one-link.md) owns that field and is what the explanation window writes. The action does not touch the question's status.
- `answer-question` — `{ questionId, text, executionId? }`. Writes an entry `author: 'model'`, `kind: 'explanation'`, bound to the run that wrote it when it names one. It does not touch the status either.
- `reopen-question` — `{ questionId }`. Returns a closed or escalated question to `status: 'open'`, drops `resolvedAt` and `escalatedCardId`, and keeps every entry.

The author is set by the branch that writes, so no caller can state one: a payload that names `author` is refused with `the author of a question entry is the action that writes it`, and a payload that puts `decision` on the answer is refused with `only the operator marks an architectural decision`. Both refusals sit in the use case, not in the tool, so the wire gate, the Host registry and the tool agree by construction — the same reason the report actions were never re-implemented per caller.

**The refusal is by name, not by dropping the flag.** A silently dropped flag leaves a run believing it marked a decision a person made, and its next report would be written on that belief.

**An answer does not move the question.** Explaining and deciding are different acts with different owners: closing stays with `resolve-question` (the person) and `resolvedQuestions` (the run's own report), so a question never closes because a model talked about it.

**Reopen keeps the history and forgets the closure.** The entries are what a person needs when the question comes back; `resolvedAt` and `escalatedCardId` describe a state the question is no longer in. A reopened question that is escalated again gets the newest escalation's card, so the field keeps meaning "the card that took it last".

## The model surface holds one of the three actions

`tasks_flow_report` (`src/host/agent-tools.ts`) exposes `answer-question` with `questionId` and `text`. It does not expose `comment-question` or `reopen-question` at all — not as refused values, but as absent actions — because those two are the operator's voice and the board's dialogs reach them through `BoardController.commentOpenQuestion` / `.reopenOpenQuestion` and the `report-result` action. A tool that lists an action it always refuses teaches a model to try it.

`answer-question` carries no `decision` parameter, and the execute branch refuses one by name with the code `decision-is-the-operators` as a second line of defence behind the wire gate: a model that fabricates the argument from the tool description's prose gets a refusal it can read, not a silently ignored key.

`tasks_flow_get` returns a question whole — `number`, `kind`, the entries with their own `author` and `kind`, and the state — so the model reads the person's words as the person's and its own as its own. `reportRefusal` gained codes for the new refusals (`decision-is-the-operators`, `not-your-voice`, `text-required`) beside the ones it had, and it now reads a table instead of a nested conditional, because nine causes in a ternary chain stop being readable.

## The kind is stated by the run and never by the reviewer

An `openQuestions` item of `tasks_flow_report` is either a string (read as `decision`) or `{ text, kind }` with `kind` in `decision` | `info`. The wire gate validates the shape through `isRaisedQuestionList` and closes the kind vocabulary, so an unknown kind is refused rather than stored as the default: the vocabulary belongs to the build, and a stored kind this build cannot read would show up as a decision later anyway.

The kind is deliberative and the board shows both values, including `info`: the model can be wrong about who has to settle something, and the person reading the card is the one who knows. That is why the field never gates an action — only the operator's own entries carry weight in `hasOperatorMark`.

`tasks_flow_review`'s `findings` gained no kind parameter, and `addReviewFindings` (`src/host-service.ts`) writes `kind: 'decision'`. A reviewer's remark is what a person has to settle; there is no reading of it under which the run only had to know something. This keeps the reviewer's surface unchanged while the data gains a field.

## An escalation carries the person's words and the card's gates

`applyEscalateQuestion` (`src/core/use-cases/task-escalation.ts`) now reads the entries of the question it leaves behind:

- `escalationCarriedEntries(question)` selects the operator's `comment` and `decision` entries only. `escalationDescription` appends them under `What the operator said about it:` as one line per entry, labelled `Decision:` or `Comment:` in the order they were written, before the `Escalated from card …` and `Raised by run …` lines.
- A model's `explanation` is never carried. The new card is read as a statement of what a person wants; a model's guess placed in that block would be read as the person's position, which is exactly the confusion the author field exists to prevent.
- The record of the escalation itself (`kind: 'escalation'`, `author: 'board'`, `cardId` of the new card, text `words ?? title`) is appended to the question inside the same write, so the question's own history says where it went. It is not carried into a later escalation's description and it does not count as the operator's mark.

The action also accepts `needReview`, `reviewLevel`, `testMode` and `testAutoFix`, and hands them to `applyCreateTask` through the ordinary create path. These are the permanent settings of the new card, not a one-run override — the gate that belongs to a one-run override is the continuation run's, and it arrives with its own step. A gate the operator does not state is the board's default, exactly as in the create dialog; the wire gate validates each value against the build's own vocabulary (`isReviewLevel`, `isTestMode`, `normalizeTestAutoFix`) so an unknown value is refused rather than stored.

## Alternatives considered

**A single `question-entry` action with a `kind` and an `author` in the payload.** Rejected: the caller would state the author, and the operator mark would then rest on the caller's honesty. Three actions whose authors are fixed by the branch cost three small branches and remove the question entirely.

**Letting the model comment, without the decision flag.** Rejected: a `comment` entry of the model is still an entry a reader could take for a person's remark, and the model already has the right word for what it does — an explanation. Two entry kinds for one act would also make the mark's reading depend on which action the client chose.

**Putting the flag check only in the tool.** Rejected: the tool is one of three callers of the action (the wire gate, the Host registry and the browser half). The rule belongs where the entry is written, and the tool's refusal is a convenience in front of it.

**Refusing `answer-question` on a closed question.** Rejected: a run that knows why a question was closed in a particular way is worth reading afterwards, and the history is the place for it. The answer does not move the status, so it cannot reopen what a person closed.

**Carrying every entry of the question into the escalation description.** Rejected: the block says "what the operator said". A model's explanation inside it is a false attribution, and the log of a previous escalation of the same question would say what already happened rather than what the person wants.

**Making the escalation gates a one-run override instead of the card's settings.** Rejected: a question handed to a card because it needs a review is a card that needs a review for its whole life. The one-run override exists for a run of the same card and belongs to the continuation step.

**Writing the escalation's own record with the operator as the author.** Rejected: the record is the board's act, and a board record that claimed the operator would put the person's signature on a mechanical entry.

## Consequences

- A question now has a history a reader can follow: what the person said, what the run explained, and where it went, each attributed by the action that wrote it.
- The operator's mark on the tile is trustworthy: it can only come from the operator's own comment or decision, and the repair of an unknown author to `board` under-reports rather than over-reports.
- A run can settle a question it raised by explaining it, and cannot close it. A card whose question waits for a person still waits, however much the run explains.
- An escalated card starts with the person's reasoning already in its description, so the run that receives it does not have to rediscover or ask it again.
- The escalation's gates are permanent settings, so a card born with a review gate is reviewed for its whole life; a gate the operator does not state cannot be distinguished later from a default, which is the accepted cost of not inventing a third value.
- The question actions are reachable from the browser (`BoardController.commentOpenQuestion`, `.answerOpenQuestion`, `.reopenOpenQuestion`, and gates on `.escalateOpenQuestion`) but have no UI yet; the dialogs that call them belong to the client step of the redesign.
- `docs/features/run-results.md` owns the action contract, the authorship rule, the kinds and the escalation carry-over; `docs/features/agent-tool-surface.md` owns what the model may do to a question; this note owns the reasoning behind the split.
- The host half and the wire gate changed, so a running service picks the actions up after a DSH restart; no page reload is needed for a browser that only reads states it already knows.

## Required verification

- `packages/dsh-tasks-flow/tests/report-result.spec.ts` pins the actions: a comment stays on the question and keeps it open; a comment saved as a decision writes a `decision` entry; an answer writes an `explanation` of the model without moving the question or marking a decision; an answer on a closed question leaves it closed; a decision flag on an answer is refused; an `author` in the payload is refused; a blank comment is refused; a reopen returns the question with its history; a reopen of an unknown question is refused; a raised question states its kind and a plain text reads as `decision`.
- `packages/dsh-tasks-flow/tests/run-results-escalation.spec.ts` pins the escalation: the operator's comment and decision reach the new card's description labelled, the model's explanation does not, the question gains an `escalation`/`board` record naming the new card, and the gates the action states are the new card's own.
- `packages/dsh-tasks-flow/tests/open-question-actions.spec.ts` pins the same three actions through the Host registry, so the authority applies them to a running service and not only to the use case.
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` pins the model surface: `answer-question` writes an explanation, the decision flag is refused by name, `comment-question` and `reopen-question` are absent from the tool, a raised question may carry an `info` kind, and `tasks_flow_get` returns the number, the kind and the entries.
- `packages/dsh-tasks-flow/tests/card-results.spec.ts` pins the browser routes: a comment travels as one `report-result` action with the operator's trimmed words and the flag, an answer and a reopen mutate the local ledger the same way, and an escalation carries the gates it was given.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` pins that a reviewer's remark is written with `kind: 'decision'`.
