# Agent Note: An answer to an open question is a run of its own — absorbed by the run that asked, or opened under the answer's own gates

Status: implemented

Extends [a question's entries and their named writers](2026-12-13-open-question-actions-and-escalation-carry-over.md): that note gave the model an explanation and the person a comment, a decision and a reopen, and left the act those words are about — the person answering a question so that work happens — to this step. It touches [the card's phase interface](2026-12-10-task-board-card-phase-interface.md) on one point: a column is no longer only the card's own verdict, because an answer carries the column it will return to. It amends [the requirement of a report](2026-12-08-task-board-report-request.md) for one kind of run only, and it reads [the automatic review](2026-12-11-card-review-levels.md) as one more reason a run cannot be continued. It also states, in shipped reality, why [the review of a card runs at a level](2026-12-11-card-review-levels.md)'s gates had to become a per-run override instead of a per-card setting: a question answered while the card is `done` has to be able to open a new cycle.

## Problem

The redesign made a question a first-class object — numbered, kinded, with a history and a set of actions — and stopped there: every one of those actions writes words and none of them changes what the card does. A person could close a question, comment on it or hand it to a new card, and if the answer was "no, use the other format and keep going", there was no way to say that to the run that was working. The card stood where its last run left it, and the operator was left to write the same thing again by hand, in a session they had to find in the sidebar.

Three things made the obvious fix wrong.

**A second run on a card that is already at work.** The board's own rule is that one card is one checkout: a run writes files, and two agents in the same worktree overwrite each other. A card whose run stopped to ask a question is still at work by every other rule the board has — the execution is open and the card sits in `running` — so answering it by opening an execution would have broken the rule in exactly the case where the question came from the work.

**The card's result and its gates.** An execution is what the board reads a card's outcome from: `latestRunResult` is what the tile shows as the card's account, `reportMissing` is what turns a silent run red, and the phase of the card is derived from the newest run. An answer is not the work of the card, so a run that carries it would have taken the tile over: the card would have shown an explanation as its result, or gone red because an explanation owed no report, or moved to `review` because the gates of an old cycle were still on the card.

**Whose conversation the answer belongs in.** The question was asked by a model in a conversation, and the answer is meaningful in that conversation: it refers to work the model did there. Answering it in a fresh session loses everything the question was about. Answering it in the reviewer's session is worse — that session read the card on a read-only leash, and the board deliberately never lets it write.

## Decision

Six decisions, expanded below:

1. Answering an open question is a Host action `question-continuation` whose whole rule lives in one use case; the card itself is written by the run that opens.
2. A run that stopped to ask a person absorbs the answer; no second execution is opened for it.
3. Every other answer opens an execution of its own kind, and the board reads it as a run that answers a question rather than as the card's work.
4. Such a run obeys the gates the answer states, for that one run; without gates it returns the card to the column the question found it in.
5. A run that answers a question owes the card no report and can never become the card's result or its red mark.
6. The conversation is chosen by a pure rule: the raiser, else the newest usable session, else fresh; a reviewer's session is never continued.

## The action and the one rule that decides what an answer is

The wire carries `question-continuation {taskId, questionId, intent, words?, route, needReview?, reviewLevel?, testMode?, testAutoFix?}` — an operator action, applied asynchronously by `TasksFlowHostService` and counted against the spend cap like every other run.

`prepareQuestionContinuation` (`src/core/use-cases/task-question-continuation.ts`) is the only place that decides what the answer is, and the ledger, the Host service and the browser each read its verdict instead of re-deriving it:

- the card must exist and must not be archived;
- the intent is `explain` or `instruction` and the route is `reuse` or `new`, closed vocabularies both;
- the question must exist on the card and still be `open` — a question a person closed or escalated waits for nobody;
- an `instruction` needs the operator's words; an `explain` may be nothing but the intent, because "explain it simply" is a complete request;
- the words are trimmed and bounded by `CONTINUATION_WORDS_MAX_LENGTH` (4000), the same way every other free text of a card is;
- the card may not hold an open execution, unless the Host is handing the answer to that very execution.

The refusals are exported constants and are named by the rule, not by the caller: `task not found`, `archived task is read-only`, `unknown question continuation intent`, `unknown question conversation route`, `this card holds no open question with that id`, `the question is not open any more`, `an instruction needs the operator words`, and `the card is still running; the question is answered in that run or after it`.

**Why the words of an instruction are written onto the question.** `host-ledger.ts` writes them as an operator `comment-question` entry in the same change that opens the run. The question's history is where a later person reads what was asked and when, and the entry is the operator's own voice because the action that writes it is the operator's — the authorship rule of the previous step applies unchanged.

## The waiting run absorbs the answer

`applyQuestionContinuation` (`src/host-service.ts`) first asks the board whether the card's open run stopped to ask a person: `runWaitingForAnswer` reads the open execution through the runner's own inspection with `{ awaitUserAnswer: true }`, the same verdict the board's poll reads, and accepts only `pending` with reason `awaiting-user`. That is the answer the run is waiting for, so the action is re-applied to the ledger as `absorbed: true` and `absorbQuestionContinuation` (`src/core/tasks.ts`) writes the continuation onto the open `ExecutionRecord` instead of a second one being appended; the words then go into the conversation with `runner.followUp`, which queues behind whatever the session is doing.

An absorbed answer is a step of the card's own run, and every rule that owns the run keeps owning it: the run settles by the ordinary rules, it still owes the card its report, `latestRunResult` still counts its record, and its gates are the card's own. That is the whole point of the distinction: the run did not change identity, it went on.

**The reason has to survive the memo.** `scanMemos` (`src/host-runner.ts`) used to remember only the sequence number a session had reached, so the second inspection of a session that had already been scanned returned a bare `pending` — no reason — and the answer was refused for a run that was in fact waiting for it. The memo now keeps the reason as well (`Map<string, { seq, reason? }>`); a held scan remembers `grace`, a pending one remembers the verdict's reason and drops `no-turn-end` to "nothing known". This is the sort of defect the feature cannot survive: the operator's first attempt at answering would have been the one that failed.

**A delivery that fails changes nothing.** The `followUp` is fired and its failure is logged, not raised: the run is still the card's run and the question is still open, so the operator can try again once the conversation stops moving.

## The run that answers a question is a run of its own kind

Without a waiting run the answer opens an execution through the ordinary `startRun`, with one extra argument — the prepared continuation — which is stamped on the record: `questionId`, `questionNumber`, `intent`, `words`, `route`, the column the card was in (`previousStatus`), and the gates, when the answer asked for them. Every reader that cares about "is this the card's work" asks `isQuestionContinuation` / `isStandaloneAnswer` rather than guessing from the shape of the record.

Four consequences are stated in the code that owns each of them:

- **The column.** `continuationStatus` (`src/core/tasks.ts`) returns `previousStatus` when the run has no gates or did not succeed, and `undefined` otherwise — `undefined` meaning "decide by the ordinary rules". A settled run of the same card goes through `settledStatus` and `phaseColumn` as it always did, so an explanation returns the card to the column it was asked in however the answer went, and an instruction with gates puts the card through the cycle those gates describe.
- **The report.** `reportMissing` (`src/core/card-phase.ts`) answers `false` for a continuation run; `promptText` (`src/host-runner.ts`) gives it no report section at all; `latestRunResult` and `cardRunOf` (`src/core/card-results.ts`) and `lastRunFailed` (`src/core/tasks.ts`) skip it. A run that answers a question is a history entry the person can read — cost, steps, time — and never the card's account of itself.
- **The record.** `attachRunFacts` (`src/host-ledger.ts`) binds a record written by a run to that run, and an answer must not claim the record the card already had: for a standalone answer the record must be written strictly after the run started, so a card whose result was written in the same instant the answer opened keeps its own result.
- **The gates.** `startExecution` writes `continuation.gates` as `TaskRecord.runGates`, and `testModeOf`, `needReviewOf`, `reviewLevelOf` and `autoFixBudget` read that override first. It is per-run by construction: it is dropped when the card settles into `done` and replaced by the next continuation's gates, so an ordinary run of the card goes back to the card's own settings.

## The gates of an answer are the gates of one run

An `instruction` may carry `needReview`, `reviewLevel`, `testMode` and `testAutoFix`. They are stated flat exactly as the wire states them (`normalizeExecutionRunGates` reads them), because the ledger passes the action through as it arrived and the use case is what turns fields into the gates of a run — one shape, one rule.

**An explanation takes no gates at all, whatever the caller states.** An explanation changes nothing and is judged by nobody, so the stage it would open has nothing to judge; the use case drops the gates rather than refusing, because the intent is what the operator chose and the gates are a consequence of it.

**Gates need a branch to judge.** `gatesRefusalOf` refuses them for a card whose kind never reaches the base branch (`research`, `experiment`) and for a card that runs in the operator's own checkout (`isolationMode` is not `worktree`): the review judges a branch, the test judges that branch synchronized with the base, and the merge carries that tree. The refusal is thrown by the ledger rather than silently dropped, because an operator who asked for a review and got none would believe the work was reviewed.

An instruction with gates on a card in `done` is the case the whole override exists for: the card is re-isolated (a merged worktree is gone), the run works under the stated gates, and the column afterwards is derived from them — the card goes through the cycle again instead of staying settled.

## The conversation is chosen by one pure rule

`continuationSessionId` (`src/core/session-reuse.ts`) reads, in order: the session that raised the question, when the card still names it and the roster sees it as present, idle and not archived; otherwise the newest settled session that can still be reused; otherwise nothing, and the answer opens a fresh conversation.

`raiserSessionId` returns nothing for a question raised by a review. That is not a defect of the roster but the board's own rule: a reviewer's session may change nothing, and continuing it would let the answer into the judge's conversation. The fallback then applies, so the answer still lands in the card's work conversation.

`continuation.continued` on the prompt context records whether the chosen conversation raised the question, and it decides what the block has to point at: a session that holds the card gets the question block ALONE, and a fresh or fallback session gets the same block with the id of the card and the order to read it — never the card's own run prompt, whose body, yardstick, tags, skills, launch context and report duty would make the answer read like the card's work. [This later note](../bug-fix/2026-12-13-question-answer-runs-carry-only-the-answer.md) records why the repeating variant was wrong. Getting this wrong is not cosmetic: a run told to re-read a card wastes the answer's whole budget restating a task it is not there to do.

Reuse never creates or renames a session, and a reused conversation is re-isolated first: a card whose worktree was carried away by a merge gets a new one before the prompt is queued, so the answer never lands in a directory that no longer exists.

## The prompt

`questionContinuationPromptSection` (`src/host-runner.ts`) is English, like every host prompt, and states: the reference `#<card>/<question>` (or `#<question>` when the card has no number), the question in quotes, the operator's words — or, for a silent explanation, the plain sentence that the operator asked for an explanation in plain words — and then the intent.

For `explain`: explain in plain words from what you already know, do not investigate further, change no code, do not close or rewrite the question, and write the explanation with `tasks_flow_report` / `answer-question`. The explanation lands in the question's history and a person decides what follows.

For `instruction`: act on the words, close the question by naming its id in `resolvedQuestions`, raise anything new in `openQuestions`, change nothing the operator did not ask for, and leave the question open when the words do not settle it. The two operational instructions are the point — an instruction that leaves its own question open forever is indistinguishable from one that was ignored.

Text the person wrote passes through `escapeProvenanceDelimiter`, so words of an operator cannot pass for board text.

## Alternatives considered

**A `report-result` operation instead of a new action.** Rejected: answering a question opens a run, and the report action is the wire of a run that already exists. An operation inside it would have had to carry an execution target, a session route and gates — everything the launch action already carries — and the ledger would have needed a second entry point for "start something", which is exactly what the action set exists to prevent.

**Answering a waiting run by opening a second execution.** Rejected: one card is one checkout. Two agents in one worktree overwrite each other's files, and the run that asked the question is by definition still at work: it holds the session, the worktree and the record. `absorbed` exists because the answer's destination is a fact the Host has already observed, not a guess the caller makes.

**Refusing every answer while an execution is open.** Rejected as the only rule: a run that stopped to ask a person is open for as long as nobody answers, so that rule would have made the question unanswerable in precisely the case the feature exists for. The distinction is `awaiting-user`, which the board already computes for its own poll.

**Letting an answer be a normal run of the card.** Rejected: it would owe a report (and go red for not writing one), it would replace the card's result on the tile, and it would push the card through the gates of a cycle that is already over. Each of those is a real behaviour of a normal run, none of them is what an answer is.

**Making the gates of an answer the card's permanent settings.** Rejected: the gates of the card have their own dialog and their own meaning, and an answer that opened a review would silently change how the card is judged later. The per-run override (`runGates`) is written by the continuation and dropped when the card settles into `done`, so the answer's gates die with the run they were asked for.

**Giving a question's answer a report of its own, on the question.** Rejected: an explanation already has a place to land — the `answer-question` entry of the previous step — and an instruction closes the question through `resolvedQuestions`. A second account would have been a third place to read the same words.

**Always opening a fresh conversation for an answer.** Rejected: the question was asked in a conversation, and the model that asked it holds the work in its context. A fresh session would have to be told everything the conversation already knew, which is the cost of the whole feature.

**Continuing the reviewer's session.** Rejected: the reviewer is a judge on a read-only leash, and the board does not let it write. An answer delivered there would either fail or, worse, be acted on by a session the board never intended to work.

**Picking the session in the browser.** Rejected: the choice depends on the session roster and the archive set, both of which are the Host's evidence. The browser states the route; the Host picks the session.

## Consequences

- A person can answer an open question and get work done, without leaving the board and without finding the conversation by hand.
- A card whose run asked a question is answered without a second execution, so one card still means one checkout; the run goes on and settles by its own rules.
- An answer is a visible history entry of the card — cost, steps, time — and never its result, its report or its red mark: the tile keeps showing the work.
- An answer without gates returns the card to the column the question found it in, however it went, which makes an explanation safe to ask for on a settled card.
- An instruction with gates can open a new cycle on a settled card, which is the one way a `done` card becomes unfinished again without a person moving it.
- The gates of an answer are a per-run override, so `research` and `experiment` cards and cards without a worktree cannot ask for them; the refusal says why.
- The prompt of an answer is the question block plus the facts of this execution, in every route; a fallback or fresh conversation is pointed at the card to read rather than given its prompt again — see [the later note](../bug-fix/2026-12-13-question-answer-runs-carry-only-the-answer.md).
- The choice of conversation needs the session roster: an unknown roster answers in a fresh conversation instead of a session the board cannot see.
- `docs/features/execution-runner.md` owns the running of an answer and its prompt, `docs/features/card-phase-interface.md` owns what an answer does to the column, `docs/features/report-request.md` owns the report exemption; this note owns the reasoning behind the split.
- The Host half, the wire action and the client controller changed, so a running service picks the action up after a DSH restart; the browser half of the feature (the dialogs) is the next step of the redesign.

## Required verification

- `packages/dsh-tasks-flow/tests/question-continuation.spec.ts` pins the rule and the run: refusals for an unknown card, an archived card, a closed question, an unknown intent and route, an instruction without words and a card at work; an explanation carrying no gates even when they are stated; the gate refusal of `research`, `experiment` and an unisolated card; the continuation a prepared answer records (question, words, column); an explanation returning the card to its column; a failed answer leaving the card quiet with its own result intact; an answer owing no report; an instruction writing the operator's words on the question and running under its gates; the Host handing the answer to the waiting run with no second execution; and the prompt block being the whole message for a conversation that holds the card, with the card named for one that does not.
- `packages/dsh-tasks-flow/tests/workflow-question-continuation.spec.ts` pins the same through the real board, a real repository and a real runner: an active run refusing the answer, the awaiting-user run absorbing it, `reuse` choosing the raising session, the fallback to the card's newest session with the card named instead of repeated, `new` opening a fresh one, a review-raised question never continuing the reviewer, an explanation returning to the column without a `report-missing` failure and without becoming the result, a crashed answer staying quiet, an instruction with gates re-isolating a `done` card and putting it through the cycle, and the gate refusal on an unisolated card opening nothing.
- `packages/dsh-tasks-flow/tests/host-runner.spec.ts` pins the memo: a session that stopped to ask a person still reports `awaiting-user` on the second inspection, so the answer is not refused by its own run.
- `packages/dsh-tasks-flow/tests/session-reuse.spec.ts` and the archive coverage pin the session rule: the raiser first, the newest usable session second, nothing for a reviewer-raised question and nothing for an unknown roster.
