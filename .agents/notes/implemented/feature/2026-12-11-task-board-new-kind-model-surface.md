# Agent Note: The model may create a card of any kind, and a card that stands alone shows what it cost

Status: implemented

Part of the new card kinds described by [The board gains card kinds](2026-12-08-task-board-card-kinds.md): that note owns the kinds themselves and the tree they form, and the Research and Experiment kinds were added to it later. This note owns what the kinds look like to the model — how the model asks for one, how it reads one back — and where the tokens of a card that stands alone are counted. The feature summary keeps its own home in [What a feature costs](2026-12-09-task-board-feature-spend.md).

## Problem

The board learned two kinds it did not have before: a Research card, whose work is an answer, and an Experiment card, whose work is a try-out. Both stand alone, both are thrown away instead of merged, and both must state what a correct outcome looks like. The kinds existed in the ledger, in the picker of the new-card dialog and in the badges of the board — but the model could not reach them.

**The model could not ask for them.** `tasks_flow_create` enumerated the kinds it knew, and a model that wanted to ask a question created a Feature. The parameter said nothing about what the kinds were for, so the model had no way to tell "make it", "figure it out" and "try it out" apart, and it reached for the familiar kind every time. The kinds were reachable by hand and by no one else.

**The model could not read them back.** `tasks_flow_get` reported the kind a card really has, and a card of a kind this build does not know reports no kind at all — but the tool said nothing about it, so a model that read such a card saw a card with no kind and no name, and could not tell a card with a broken kind from a card whose kind was simply missing.

**A pasted note always became a Feature.** The parse of free text read a title, a description and a prompt, and nothing else. A note that asked a question — "why is the cache cold?" — became a card that asked for a change.

**The tokens of a Research and an Experiment card were invisible.** The spend was counted for Features only, because only a Feature has an inside to add up. But a Research and an Experiment card runs real sessions in real models, and those tokens were spent on nothing visible: a board could burn a whole quota on a question and show no trace of it.

## Decision

**The create tool offers the kinds and says what each one is for.** The `type` parameter of `tasks_flow_create` enumerates the four root kinds and describes each of them by what the work leaves behind: a change that stays in the project is a Feature or a Bug, an answer about the project is a Research card ("figure out how it works", "find out why it fails"), and a try-out whose change is thrown away is an Experiment card ("test the hypothesis", "try it this way and see"). The tool's own description carries the same rule, so the model reads the difference even where it reads only the description.

**The get tool reports the kind the card really has.** `tasks_flow_get` answers with the kind of the card in `type`: `feature`, `task`, `bug`, `research` or `experiment`. A card of a kind this build does not know reports no `type` and names the kind it claims in `unknownType`. Such a card does not run and waits for a human, and it is never degraded into a kind this build knows — the name is the honest answer, and a model that reads it can report the problem instead of guessing.

**The parser of free text recognizes the kinds, and the form proposes what it found.** The parse asks the model for the kind and the expected result along with the title, the description and the prompt, and the answer is taken into the draft. A kind the board does not know is dropped, so a name that means nothing never reaches the form. The kind of a card belongs to the operator: the form never picks the parsed kind and never overwrites a kind the operator named by hand — it offers the parsed kind as a proposal beside the picker, and the operator takes it with one click or names another. A kind the position fixes (a subtask is always a Task, a copy keeps the kind of its source) is not proposed at all. The form still fills the expected result the parse named, because that field is one the operator may leave empty.

**The spend of a card that stands alone is counted in the card.** `src/core/card-spend.ts` counts the sessions a card ran in itself: `aggregateCardSpend(tasks, sessionSpend, cardId)` answers what one card cost, and `aggregateCardSpends` answers it for the cards that stand alone. The Host publishes that map beside the feature summary — `cardSpend` in the snapshot, mirrored into the browser as `cardSpend` — and the detail view of a Research or an Experiment card shows the same fold a Feature shows, counting its own runs.

**The feature summary is untouched.** `featureSpend` keeps counting Features only, and the two maps answer two different questions: the feature summary adds up the work a Feature holds, the card spend adds up the work a card did itself. The summary across the whole board is assembled at the level of the project, which is separate work.

## Alternatives considered

**Let the model name a kind freely and let the ledger refuse the unknown ones.** Rejected: the model would spend a turn on a refusal for a name the board does not know, and the tool that enumerates its kinds is the place where the model learns what the board can do. The enumeration stays closed, and the unknown kind is named where it does appear — a card that already carries one.

**Count the spend of a Research and an Experiment card inside the feature summary.** Rejected: a Research and an Experiment card owns nothing and hangs under nothing, so there is no Feature to count it in, and folding it into the summary of a Feature it is not part of would make the summary of that Feature lie. Two maps, two questions.

**Count the spend of every card, whatever its kind.** Rejected: a Task is counted inside the Feature that owns it, and counting it again in itself would show the same tokens twice — once in the Feature, once in the Task. Only the cards that own nothing are counted in themselves.

**Leave the parser reading a title, a description and a prompt.** Rejected: a card created from a pasted note is created by a person who did not have to learn the vocabulary of the board, so the note has to carry the kind. The parser asks for it and the form proposes it.

**Let the parsed kind overwrite a kind the operator picked by hand.** Rejected: the owner decided that the kind of a card is always the operator's own choice, made by hand. The parse may say which kind the note looked like, but the form asks the operator, and a kind named by hand is never replaced. The parsed kind is offered as a proposal instead, so nothing the parse knows is lost and the operator still answers the question.

## Consequences

- The model can create a card of any of the four root kinds and can tell them apart by the wording of the tool, and it cannot create a kind the board does not know.
- The model reads the real kind of a card back, and reads the name of an unknown kind in `unknownType` instead of a kind this build happens to know.
- A card created from a pasted note carries the kind the operator picked, and the kind the note asked for is offered as a proposal beside the picker; a Research or an Experiment card created that way arrives with the expected result it must have.
- A Research and an Experiment card shows what its own runs cost, in the fold a Feature shows.
- The feature summary is what it was: a total per Feature, Features only.
- The change is in the host half and in the client half: the plugin's bundle has to be rebuilt for the browser half to change, and the running DSH service does not need to be restarted for this work.

## Required verification

- `packages/dsh-tasks-flow/tests/board-agent-tools.spec.ts` covers the model surface: the create tool offers the four root kinds and says what the new ones are for, a card of the Experiment kind is really created, `tasks_flow_get` reports the kind the card really has, and a card of a kind this build does not know is named in `unknownType` and is never degraded into a Feature.
- `packages/dsh-tasks-flow/tests/host-ai.spec.ts` covers the parser: the draft carries the kind the model named, carries the expected result, keeps no kind when the model names none, and drops a kind the board does not know.
- `packages/dsh-tasks-flow/tests/ai-parse.spec.tsx` covers the form: a parse that names a Research card offers that kind as a proposal instead of picking it, the operator takes the proposal with one click, a kind the operator named by hand is never overwritten, and the expected result is filled.
- `packages/dsh-tasks-flow/tests/card-spend.spec.ts` covers the spend of the cards that stand alone: a Research card and an Experiment card count their own sessions, a Feature and a Task are counted nowhere in the card map, and the Host publishes the map beside the feature summary, which still holds the Feature alone.
- `packages/dsh-tasks-flow/tests/feature-spend-ui.spec.tsx` covers the client half: a Research and an Experiment card show the fold of their own spend, and a Task and a Bug keep the panel they always had.
