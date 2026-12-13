# Agent Note: A card's review runs at a level — manual, light, standard or full — and the board checks the report before it opens a reviewer

Status: implemented

Partially supersedes [the automatic review of a card](2026-12-10-task-board-automatic-review.md): this note takes over the reviewer's brief, the shape of the verdict and the returns a review may spend, and that note keeps the separate reviewer session, the verdict as a structural tool call, and the round and single-rework machinery. It extends [a review verdict is applied at the end of the reviewer session](../bug-fix/2026-12-10-task-board-review-verdict-applied-at-session-end.md), which keeps when a verdict becomes real (`recorded`, `silent`, `crashed`); the returns and the `unisolated` state are owned here.

## Problem

The review stage was one thing for every card: the reviewer got the branches, the changed files and a diff of up to 40 000 characters, and it read the code. That is the right price for a card whose change is the product, and the wrong one for a card whose reader only has to know that the work answers the card and that its description can be read. The board had no way to say which of the two a card needs, so the expensive review was the only review.

The reviewer also did what only the work session should do. It ran tests, and it could write a change or a report of its own; a review that judges a change it may edit, or spends a session on a report that is plainly empty, is work the board pays for twice.

A report that could not be read cost a whole development step. A run whose result said nothing, whose steps were empty, or whose files were not the files the change touched still opened a reviewer, the reviewer rejected the work, and the work went back to be rewritten — although only the report was wrong. The same happened to a report that claimed what the facts did not show: the review could only reject the work, never ask for the proof.

Finally, the report's own remarks had nowhere to land. A reviewer with three non-critical observations either rejected the work over them or dropped them, so what it saw was lost to the person who reads the card afterwards.

## Decision

Five decisions, expanded below:

1. The review of a card runs at a level — `manual`, `light`, `standard` or `full` — and the level is a field of the card, read when a review starts.
2. Before any automatic review opens, the board checks the run's report against facts it can read itself, and sends a report that does not pass back to the work session without opening a reviewer.
3. The reviewer's brief is built from the level: `light` judges the account of the work, `standard` reads the change under limits, `full` reads everything.
4. The verdict carries an outcome (`approved`, `rejected`, `reformat`, `evidence`) and the reviewer's non-critical remarks, and `reformat` and `evidence` are returns that spend no review round.
5. A `light` reviewer holds the review tool and nothing else, and a board that cannot take the other tools away opens no reviewer at all.

## The levels, and where a card's level lives

**`TaskRecord.reviewLevel` names the level, and `needReview` still says whether the stage exists.** `ReviewLevel` is `manual` | `light` | `standard` | `full` (`REVIEW_LEVELS` in `src/core/review-level.ts`), and a card with no level reads `DEFAULT_REVIEW_LEVEL`, which is `light`. `manual` is a person's stage; `reviewIsAutomatic(level)` is false only for it, and the board takes every other level. The test gate is untouched: it keeps its own `testMode` and its own budget.

**The level is read on every review start and never cached.** `reviewLevelOf(task)` reads the field fresh in `startReview`, so a level the operator changes while the card waits in Review applies from the next review — the first round, the round after a rejection and the re-review after a return alike. `light` is therefore the level a card gets by saying nothing, not a level stored at creation.

**The migration keeps what the card already got.** `migrateReviewLevel` translates the old gate mode for cards written before the level existed: `needReviewMode: 'auto'` becomes `full`, which is exactly the review such a card already had, and `manual` stays `manual`; a card that already names a level keeps it, and a card that names neither still states nothing. `needReviewMode` stays accepted for one release on both edges: an update patch that carries only the mode is translated into the level (`reviewLevelFromGateMode`), and a card snapshot still carries the mode derived from the level (`gateModeFromReviewLevel`: `manual` stays `manual`, every automatic level reads `auto`), so an operator's tab or an extension that has not reloaded keeps rendering and updating cards correctly.

**A subcard starts from its feature's level.** The level is one of the settings a task inherits from a feature (`src/core/feature-defaults.ts`), so a feature set to `standard` gives its tasks `standard` until a task states its own.

**The operator picks it beside the review gate.** The card's right column carries a `<select>` next to the review checkbox (`TaskDetail.tsx`), labelled `detail.gates.reviewLevel`, with the four options `detail.gates.reviewLevel.manual` / `.light` / `.standard` / `.full`; the choice is written through with the card's other settings, and a card with an open run keeps the gate locked as it always did.

## Step 0: the board checks the report before it opens a reviewer

**The check is deterministic and needs no session.** `reportCheckFailures` in `src/host-service.ts` hands the run's latest report and the facts the board read to `checkRunReport` in `src/core/report-check.ts`, and only a report that passes lets `startReview` go on to build a reviewer.

**The facts come from the change, not from the report.** `reportFacts` reads them out of the card's checkout: the base is the isolation's `baseCommit`, or, for a card without isolation, `runBaseCommit`; the changed files come from `git diff --name-only` and the commits from `git log --format=%H%x1f%s` on the card's branch. A card without isolation gets `{ isolated: false }` — no file list and no commit list — because its base would be derived from the report under test, and a check against itself proves nothing.

**What is checked, and only that.** The report states a result (non-empty, and at most `MAX_REPORT_RESULT_LENGTH` of 600 characters — a conclusion, not a wall of text); the report names at least one step; and, on an isolated card, the files and the commits are compared with the branch in both directions: every file the report names was touched by the change, every file the change touched is named, a report on a branch that carries commits names at least one of them, and every commit it names exists on that branch. File paths are compared after normalisation (`./a` and `a` are the same file), and a commit is accepted by its full hash or by the short hash the report shows. Whatever a machine cannot judge — whether the result answers the card, whether it is readable, whether it is honest — is the reviewer's.

**A report that does not pass goes back into the work session and no reviewer opens.** `sendReportRework` starts a `rework` execution with `origin: 'report'` in the same session, carrying `reportCheckInstructions(failures)`: the list of what did not pass, the request to write the report again with the support of every claim, the plain statement of what was not done and not checked, and the rule that the work stays on the card's branch. No reviewer session is opened, and the review round counter does not move.

**A failed report is bounded like any other return.** The board keeps a `reportReturns` count in memory per card (`MAX_REPORT_CHECK_RETURNS` is three); a pass clears it, and the fourth failure stops asking: the counter is dropped and the card is marked for a person in the Review column. The report's own history still shows what was wrong each time.

**A card that asks for no report is not checked, and its level is not changed.** `reportResults === false` means the run owes no report at all (`reportCheckFailures` returns no failures for it), and `reportCheckInstructions` is never reached. Such a card keeps the level it carries: a review level is the operator's decision about the price of an error, not a consequence of whether a report exists, so nothing in the board raises a `light` card to `standard` because it has no report to check.

## The brief of each level

`reviewBrief` builds one `ReviewBrief` — the card's own request (title, description, prompt, expected result), its parent feature when it has one, the report, the open questions, what the previous round returned, the facts, and the board's output settings — and `reviewPromptSection` in `src/core/review-verdict.ts` turns it into the text the reviewer reads, branching on the level. How the verdict is *worded* (language, detail, expression) is the board's, decided in [the review output settings](2026-12-13-card-review-output-settings.md), and never part of a level.

**`light` judges the account, and gets no code.** `appendLightBrief` carries the card, the parent feature, the report in full (result, summary, steps, files, commits), the card's open questions with their statuses and the note that an earlier review raised some of them, and the facts `reviewFacts` computed: the changed file names, a per-file `+added/-deleted` count, and the subjects of the card's commits. It carries no branch pair, no file list of the change and no diff. The brief says in words that the reviewer does not see the change itself, and asks it to judge exactly three things: whether the result answers what the card asked for and what the expected result says, whether the report is consistent with the facts and the open questions, and whether the description is fit for a person who did not see the work.

**`standard` reads the change under limits.** `appendReadingBrief` carries what the review used to carry — the base branch, the card's branch, the base commit, the changed file names, the diff (cut at `MAX_REVIEW_DIFF_CHARS` of 40 000 and marked as cut short), the report as its outcome with the steps, files and commits, the open questions and the facts — and adds the limits in words: the reviewer may read the change and the code around it and inspect the branches, but may not run tests, builds or linters or execute the project's code, because the project test is the next phase of the card. It judges two things: whether the work does what the card asked and only that, and whether the change carries a blocking defect visible in the change itself.

**`full` reads everything.** It carries the same brief without any limits and asks the reviewer to judge the work against the card: it does what the card asked and only that, it is correct, complete and consistent with the code around it, and it does not leave the project broken.

**Every level shares the same rules.** `appendSharedRules` states that a non-critical remark is not a verdict and is left as `findings`, that the open questions the card already carries must not be repeated — with the strict procedural check added by [the review output settings](2026-12-13-card-review-output-settings.md), which holds at every level and every setting — and the evidence rule: ask for proof only when the report and the facts disagree materially and the reviewer is at least 70% sure the report is false. It then names the four outcomes with what each one costs, the one tool call the reviewer makes with `taskId`, `outcome`, `reason` and optional `findings`, the legacy `approved` form, the rule that the call is the verdict, and the fact that the board applies the verdict when the reviewer's session ends.

**After a return the next brief says what was returned.** `appendReturnedBrief` names the kind and the reason, so the next reviewer checks the returned point first instead of judging the work against a question nobody asked. The review also starts again from step 0: a rewritten report is checked by the board before a second reviewer sees it.

## The light reviewer is masked

**The limits of `light` are enforced, not requested.** `startReview` launches the reviewer with `toolMask: { allow: [REVIEW_TOOL_NAME] }` when the level is `light`, which the Host applies to that agent's own tool scope at the runner's `onSession` point, between creating the session and sending the first prompt. A reviewer session is never reused, so the mask belongs to exactly one review. The model is never offered a file, shell or web tool, and the review tool is the only one it can call.

**The mask fails closed.** `isReviewMaskError` recognises the refusals — the service is absent, or the allow-list names a tool the agent does not inherit — and `startReview` then writes the verdict as `unisolated` instead of launching anything: no reviewer session is opened, the work is not merged, no round is spent, and the card waits in the Review column with the label that the light review could not be isolated. The board never falls back to an unrestricted reviewer.

**The board finds the services it needs by name, not by declaration.** The board declares no tool service among its injections, because a deployment that serves none must still mount the whole board and lose only the mask. `createReviewToolMask` in `src/index.ts` therefore looks both services up through `ctx.get(...)`, which answers "absent" instead of throwing; a cordis *property* read of an undeclared service throws, so such a read turns a perfectly good deployment into one that "serves no tool service" and every light review of it ends as `unisolated` with no reviewer at all. The restriction itself is applied through the **scoped** view of the agent of the review session (`agent.ctx.tools.restrict(...)`): the tool service refuses a restriction that is not made inside a scope, because a context-global one would mask every agent of the deployment. The board's own view of the service is used only to ask whether the deployment serves one.

**`standard` and `full` keep the plain read-only session.** They are not masked: the reviewer runs `read-only` in the card's checkout, and `standard`'s limits (no tests, no builds, no executing the project) live in its brief, which is the limit the operator chose for that level.

**A separate folder was not the limit.** Opening the reviewer in a directory that holds only the card's packet does not isolate it: the file and shell tools are mounted at the Host root, `read-only` denies mutation but lets reads through, and a read-only shell reads any path by absolute path. The folder would shape what the reviewer sees in front of it, not what it can reach; with the mask it has no file tool at all, so the packet travels in the brief.

## The verdict form

**`tasks_flow_review` carries an outcome and the reviewer's remarks.** The tool takes `taskId`, `outcome` (`approved` | `rejected` | `reformat` | `evidence`), `reason` and optional `findings` (non-critical remarks, one sentence each). `approved` stays accepted as the legacy form: a call with `approved` and no `outcome` reads as `approved` or `rejected` with no findings, and when both arrive `outcome` wins. `normalizeVerdictInput` in `src/core/review-verdict.ts` is the one place both forms become one: a call that names neither an outcome nor the legacy flag is refused with `outcome-required`, an empty reason with `reason-required`, and the verdict stores `findings` beside `reason`, so an outcome and its remarks survive a restart on `isolation.review` (or `phaseReview` for a card without isolation) and a hand-written verdict is repaired on read.

**The remarks become open questions of the card, whatever the outcome.** `addReviewFindings` in `src/host-service.ts` writes them into `TaskRecord.openQuestions` with `source: 'review'`: blank and repeated texts are dropped, the set is capped at `MAX_REVIEW_FINDINGS` of 20, and each question gets an id of the shape `review-question-<taskId>-<n>`. An approval that carries remarks therefore merges the work and still leaves the remarks on the card, where a person can resolve or escalate them; the reviewer itself holds no report tool, so it can neither close a question nor write a result.

**The question says where it came from.** `CardOpenQuestion.source` is `run` or `review`, and a question without the field reads `run`, so an older ledger row is a run question. The reviewer is told the open questions of both sources and must not repeat them, and the remarks of a rejected or returned round stay on the card and are shown to the next reviewer.

## The returns and their counter

**A return judges the report, not the work.** `reformat` says the report is not fit to read; `evidence` says the report claims what the facts do not show. Neither spends a review round (`nextReviewRound` returns the same round) and neither starts the automatic fix: the work goes back into the session where it happened as a `rework` execution whose `origin` names the kind (`reformat` or `evidence`), and that origin is what `isReturnRework` recognises and what exempts the run from a second result — the rewritten record satisfies the report requirement when it carries an `editedAt` at or after the execution's start. The exemption itself lives in `owesNoSecondResult` (`src/core/card-phase.ts`) and covers every return of an account, not only the review's two: the board's own return of a report that does not match the change (`report`) and the operator's «Вернуть в работу» (`return`) are exempt the same way (see [the card tells the operator which phase it waits in](2026-12-10-task-board-card-phase-interface.md)). A rejection keeps the shape it always had: it spends a round and buys the single automatic rework.

**The instructions fit the kind.** A `reformat` return asks for the same result to be rewritten with `tasks_flow_report` `update` and forbids touching code; an `evidence` return asks for the proof to be added or the claim corrected, and forbids touching code unless the claim is in the code. A return that cannot be delivered — the work session cannot be reopened — parks the card in the Review column for a person, exactly as a rejection whose rework cannot start does, and costs nothing.

**The cap is a field of the card and the paths agree on it.** `TaskRecord.reviewReturns` counts the returns of one review cycle, and `MAX_REVIEW_RETURNS` is three: after the third, `applyReviewVerdict` refuses to send the work back again and the card waits for a person with the label that says the returns are used up. The counter is spent before the return is delivered and refunded when the ledger refuses it, so a return that never happened is not charged. `reviewReturnsUsed` and `reviewReturnsExhausted` in `src/core/card-phase.ts` are its only readers, so the label and the cap cannot disagree.

**The cycle resets on what starts a new one.** `startExecution` keeps the counter only when the next run is a rework, so an ordinary run and a repeated run reset it; `applyApprovePhase` clears it when a person confirms the review, and `applyReturnToWork` clears it when a person sends the card back to work. A `rejected` rework does not reset it.

**Between a return and the re-review the card is working.** The verdict that caused the return stays on the card as history with its own kind, the card sits in the Running column while the return runs, and the re-review overwrites the verdict with a new `pending` one when it opens.

## What a person sees

The board's card labels are computed on the fly and stored nowhere (`cardLabels` in `src/client/board/card-view.ts`). Beside the states the review already had, the card shows that its report was sent back for reformatting (`card.label.reviewReformat`), that the review asked for proof (`card.label.reviewEvidence`), that the returns are used up and a person is needed (`card.label.reviewReturnsExhausted`), and that the light review could not be isolated (`card.label.reviewUnisolated`), each with its hint. The two return labels are not gated on the Review column, because the card sits in Running while it answers a return. The English copy lives in `src/client/locales.ts` and the Russian in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`.

The person-facing result of a card does not change: the short conclusion and the open questions, now including the review's remarks.

## Alternatives considered

**The model checks the report's formatting (no board-side validation).** Rejected: the operator asked `light` to guarantee a well-formed description, and a guarantee that rests on a prompt is not a guarantee. A model also spends a session on a report that is plainly empty.

**A live dialogue between the reviewer and the work session for evidence.** Rejected: two sessions alive at once means a reviewer that waits and a reconciliation after a Host restart. The return-and-re-review path already exists and costs one short review; a dialogue can be added later without changing the verdict's shape.

**The board picks the level itself, by diff size, card type or test gate.** Rejected: the level is the operator's decision about the price of an error, not about the size of a diff.

**A level `off` instead of the `needReview` flag.** Rejected: whether a review stage exists at all stays the separate flag it is, and the test gate keeps its own flag and mode.

**Migrating existing `auto` cards to `light`.** Rejected: a card already on the board would silently change the review it gets. `full` is exactly today's behaviour, so migration changes nothing until the operator sets a level.

**Letting the reviewer close the work's open questions.** Rejected: a question is what a person has to decide, so the reviewer may raise one and may not decide it.

**Prompt-only limits for `light`.** Rejected: the complaint was a reviewer that runs tests and reads every line, and a sentence in the brief does not stop that. The Host's per-agent tool mask does.

**A separate folder for the reviewer, with the card's packet as files.** Rejected as the limit: the file and shell tools are mounted at the Host root and `read-only` lets reads through by absolute path, so the folder would shape what the reviewer sees, not what it can reach.

**A dedicated reviewer agent preset.** Rejected: a preset without tool rows does not remove the Host's own file and shell tools, which every agent inherits; only a scope restriction removes them, and the board can apply that to the reviewer agent directly.

## Consequences

- The default review is cheap: `light` carries no diff, so a prompt that used to hold up to 40 000 characters of diff holds the report, the card's request and a short list of facts instead. A report the board's own check rejects opens no session at all, and proof is asked for only on a real disagreement.
- A card on the board keeps the review it had: `auto` migrated to `full` is the same review, and nothing changes until the operator picks a level. A new card's default is `light`, which is a review of the account, not of the code.
- A wrong change can pass a light review. That is the price of the default: the project test after the merge is the next phase of the card, and `standard` exists for work whose code itself must be judged.
- `light` depends on a Host service for its limits. When the mask cannot be applied the board opens no reviewer and the card waits for a person (`unisolated`) instead of reviewing without limits.
- The validator is deliberately narrow: only rules that are certainly checkable are checked, a file path is compared after normalisation and a short commit hash is accepted, and every message names the fact the report disagreed with.
- A stale operator-owned report instruction may not ask for proof. The step 0 messages and the reviewer's returns are therefore self-explanatory, and the built-in wording was rewritten to ask for the support of every claim, the plain naming of what was not done and not checked, and real `steps`/`files`/`commits` because the board checks them before a reviewer opens (the wording stays owned by [the work-report prompt decision](2026-12-08-task-board-work-report-prompt.md)).
- An external provider that declares a `reviewer` mode keeps working: `approved` and `reason` stay readable, and the return cap is the board's and is counted by the board. A provider that judges the work outside the board's tool is not subject to it.
- A return is a run, so the card's execution history grows with each one; the cap bounds it at three per review cycle, and the returns themselves spend no review round.
- The return counter needs no schema bump: it is an integer of the card, and the ledger reads an absent or broken value as no returns spent.
- The host half changed (the level, step 0, the mask, the verdict form and the returns) and the client half gained four labels and the level selector, so the behavior reaches a running service after a DSH restart and the labels after a page reload.
- The board's card labels, the tests above and the capability map are the places that carry the new behaviour to a reader; the phase order and the verdict timing are not restated here.

## Required verification

- `packages/dsh-tasks-flow/tests/review-level.spec.ts` pins the level: a new card with a gate and no level gets `light`, a card without a gate gets none, an explicit level and a feature's level are kept, an unstated one reads `light`, a loaded ledger migrates `auto` to `full` and keeps `manual`, a stated level wins over the old mode, a stranger level is dropped while the card is kept, an update patch translates `auto` and keeps `manual`, clearing the level returns to the default, an unknown level keeps the previous one, and the wire and the Host boundary carry the same translation.
- `packages/dsh-tasks-flow/tests/report-check.spec.ts` pins step 0: a named file the change did not touch, a touched file the report does not name, a commit that is not on the branch, an empty step list and a result that is empty or too long each fail with their own message; a short hash is accepted; an unisolated card is checked only against itself; and the instructions name every failure.
- `packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts` runs the real board over a real git repository: a report that does not match is sent back without a reviewer, a report without steps is sent back, a card that asks for no report is not checked at all, the fourth failed report leaves the card to a person, and the light reviewer holds only the review tool, opens no reviewer when the deployment cannot isolate, and judges nothing when the mask is refused.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` covers the level's brief (a light reviewer is told the account and shown no code and holds only the review tool, a standard reviewer is told the change and the limits, a full reviewer has no limits) and the verdict form with the returns: approving remarks become open questions, returned remarks are kept, a verdict with neither outcome nor the old flag is refused, `reformat` and `evidence` ask for the right rewrite, a rewritten report without a second result is not failed, the next reviewer is told what was returned, the cap holds, an undeliverable return costs nothing, and a rejection still spends a round and buys the one automatic fix.
- `packages/dsh-tasks-flow/tests/card-phase.spec.ts` pins the counter's readers: an absent, a spent and a broken `reviewReturns` are read as the label and the cap need them.
- `packages/dsh-tasks-flow/tests/review-mask-face.spec.ts` pins the mask face against a real cordis context: the board, which declares no tool service, still finds the deployment's tool service and agent registry; the restriction is asked in the scope of the review agent (and the board's own view of the service is no scope at all); a deployment that serves no tool service, no agent registry or no live agent for the review session is refused with the reason a person reads on the card.
