# Agent Note: A card's review has a level — manual, light, standard, full — and the board checks the report before a reviewer is opened

Status: proposed

Supersedes parts of [The board reviews a card's own work in a separate session, and the verdict arrives as a tool call](../../implemented/feature/2026-12-10-task-board-automatic-review.md) (the reviewer's brief, the verdict's shape and the returns); that note stays the owner of the separate reviewer session, the structural verdict, the apply-at-session-end rule, silence and crash. Depends on [The board checks a card's report before it calls the run finished](../../implemented/feature/2026-12-08-task-board-report-request.md) only through the `reportResults` flag it already owns.

## Problem

The automatic reviewer is unbounded. Its brief says the work must be "correct, complete and consistent with the code around it" and must not leave the project broken, it carries the whole diff, and it says nothing about what the reviewer must NOT do. In real reviews this produced three defects the operator named:

1. **The reviewer runs the tests.** The project test is already a separate phase after the merge (`needTest`); the reviewer repeats it.
2. **The review is a second development.** The reviewer re-reads every line as if it owned the code, which costs time and tokens and finds remarks that do not block anything.
3. **The result of a review is unreadable.** The verdict is a yes/no with a sentence: a reviewer that found only non-critical remarks has nowhere to put them, so it either rejects the work (which spends the single auto-rework and a second review) or approves it silently and the remarks are lost. The reviewer also never sees the open questions the work itself raised, so it duplicates them.

The operator also wants a guarantee that the person reading a finished card finds a well-formed description there, and wants the cheap level to be the default.

## Proposal

### 1. The review level is a card setting

`TaskRecord.needReview` (whether a review stage exists) stays. `TaskRecord.needReviewMode` (`auto` / `manual`) is replaced by `TaskRecord.reviewLevel`:

| Level | Who takes the stage | What the reviewer may do |
|---|---|---|
| `manual` | a person | nothing opens; the card waits in the Review column until a person confirms, exactly as today |
| `light` | the board | judges the report against the card; does not read code, does not run anything |
| `standard` | the board | reads the change and the code around it, with limits |
| `full` | the board | no limits — today's behaviour |

- **Default for a new card and for an unset value: `light`.**
- **Migration:** an existing card with `needReviewMode: 'auto'` becomes `full`, so no card that is already on the board changes behaviour silently. `manual` stays `manual`.
- The level inherits like the other gates: a card under a feature starts from the feature's value. No new board-wide default key is added in this change — an unset level is `light`, and a board default can be added later without touching this contract.
- **When the level is read:** at the moment a review starts — the first review, a re-review after a return, and a new round after a rejection. An operator who changes the level of a card waiting in Review gets the new level from the next review on.
- A card that requires no report (`reportResults === false`) has nothing for `light` to judge: the board opens a `standard` review for it whatever the level says.
- The setting is shown in the card's execution settings where the Auto/Manual switch of the review gate is today.
- **Wire compatibility.** `needReviewMode` stays accepted on the wire and in the ledger for one release cycle: an update patch that carries only `needReviewMode` is translated into the level (`auto` → `full` when no level is set, `manual` → `manual`), and a card snapshot still carries `needReviewMode` derived from its level (`manual` → `manual`, every other level → `auto`), so a browser tab or an extension that has not reloaded keeps rendering and updating cards correctly.

### 2. Step 0: the board checks the report before it opens a reviewer

For every automatic level the board first validates the run's report against facts it can read itself, without a model and without a session. Only when the report passes does a reviewer session open.

The validator checks only what is certainly checkable:

- the run has a result (`report-missing` already owns the case of no report at all);
- `steps` is not empty;
- `files` is not empty when the run changed files, and every named file is among the files the change actually touched;
- `commits` is not empty when the card's branch carries commits beyond its base, and every named commit exists on the branch;
- `result` is a short conclusion, not an empty string and not a wall of text (the threshold is a constant).

Whatever the validator cannot judge mechanically — whether the result answers the card, whether it is readable for a person who did not see the work, whether it is honest — is left to the reviewer.

A report that fails validation is sent back to the work session with the exact list of what failed. No reviewer session is opened, and no review round is spent.

The file check works in both directions on an isolated card, where the branch and its base commit are the board's own facts: every file the report names was touched by the change, and every file the change touched is named in the report. On a card without isolation the board has no facts of its own — the base would be derived from the report it is validating — so step 0 checks there only what the report says about itself (a `result` that is present and short, `steps` that is not empty), and the reviewer receives the workspace facts the brief gathers today.

A card that requires no report (`reportResults === false`) skips step 0 entirely; there is nothing to validate. Open questions never have to be resolved before a review opens.

### 3. The reviewer's brief depends on the level

The reviewer stays a separate session with a clean context and `read-only` permission, and its verdict stays the board's `tasks_flow_review` tool call, applied at the end of its session. What changes is the brief and its limits.

**`light`** receives:

- the card: title, description, prompt, expected result;
- the parent feature's title, description and expected result, when the card has a parent;
- the report: `result`, `summary`, `steps`, `files`, `commits`;
- the card's open questions, with their statuses;
- the facts the board computed: the names of the changed files, a per-file line count, the subjects of the card's commits;
- **no diff body.**

It judges three things: the result answers what the card asked and the expected result; the report is consistent with the facts and with the open questions; the description is fit for a person who did not see the work. It must not read code, open files, run commands or tests; its only tool is the review tool.

**`standard`** receives today's brief (branches, changed files, the diff, the report) plus the card's request, expected result, open questions and the facts above. It may read the change and the code around it and inspect branches. It must not run tests, builds or linters and must not execute the project's code: the project test is the next phase. It judges whether the work does what the card asked and only that, and whether the change carries a blocking defect visible in the change itself — an obvious error, data loss, a security hole, a broken contract with code the change touches.

**`full`** receives today's brief with the card's request and open questions added and no limits at all.

Every level's brief states what a non-critical finding is for (see 4) and the evidence rule (see 5).

### 4. The verdict carries an outcome and findings

`tasks_flow_review` takes:

- `outcome`: `approved` | `rejected` | `reformat` | `evidence`;
- `reason`: what the reviewer found, as today;
- `findings`: non-critical remarks, each one sentence.

`findings` become open questions on the card whatever the outcome: `CardOpenQuestion` gains an optional `source` (`run` | `review`), so a person can tell a reviewer's remark from a question the work raised. A review question lives exactly like a run question — it can be resolved, and it can be escalated into a new card. The reviewer is told the open questions the card already carries (both sources) and must not repeat them; findings of a rejected or returned round stay on the card and are shown to the next reviewer.

**Tool and extension compatibility.** `approved` stays accepted as the legacy form: a call with `approved` and no `outcome` is read as `approved` / `rejected` with no findings, and the Host face `recordReviewVerdict` accepts both the old `{ approved, reason }` and the new shape. The return cap is the board's and is counted by the board, so a verdict delivered through the tool by an external provider's reviewer is subject to it; a provider that judges the work outside the board's tool is not.

The human-facing result of a card does not change: the short conclusion and the open questions. Everything else in the report (`summary`, `steps`, `files`, `commits`) is read by models only and may change freely.

### 5. Three kinds of return

| Outcome | Sent back for | Spends a review round | Auto-rework |
|---|---|---|---|
| `rejected` | a blocking defect, or the work does not do what the card asked | yes (two rounds at most, as today) | yes, once, as today |
| `reformat` | the report is not fit to read | no | no |
| `evidence` | the report claims what the facts do not show | no | no |

All three go back into the session the work happened in, through the existing rework path, with instructions that fit the kind: `reformat` asks for the same result to be rewritten with `tasks_flow_report` `update` and forbids touching code; `evidence` asks for the proof to be added to the report, or the claim corrected, and forbids touching code unless the claim is in the code.

**The evidence rule.** The reviewer may ask for proof only when the report and the facts disagree in a way that matters, and only when it is at least 70% sure the report is false. A missing proof for an action that is otherwise consistent with the facts is never a reason to ask. The brief says this in the reviewer's own terms, with the two conditions.

**The cap.** `reformat` and `evidence` returns together are limited to three per card review. After the third the card stops moving and waits in the Review column for a person, with a label that says the board and the work session could not agree on the report.

**Scope and reset of the cap.** The counter is a field of the card, so it survives a Host restart. It counts the returns of one review cycle and is reset when the review approves the work, when a person sends the card back to work, and when a person starts a new run (`Run Again`). A `rejected` rework does not reset it.

**A return run and its report.** A return is delivered as a new execution that continues the work session. It does not owe a second result: its report requirement is satisfied by the record the work wrote when that record was rewritten after the return started, or by a new record the return wrote itself. The rule for ordinary runs is unchanged.

**A return that cannot be delivered.** When the work session cannot be reopened, the return parks the card in the Review column for a person with a label, exactly as a rejection whose rework cannot start does today. It does not count against the cap and does not fail the run.

**State between a return and the re-review.** The verdict that caused the return stays on the card as history with its own kind, and the next review overwrites the current verdict with a new `pending` one. While the return runs the card is in the Running column, like any rework, and it goes back to Review when the re-review opens.

After a return the review starts again from step 0. The new brief carries what was returned and asks the reviewer to check it first.

### 6. The report instruction asks for proof

`DEFAULT_WORK_REPORT_INSTRUCTION` in `src/core/work-report.ts` and the description of `tasks_flow_report` are rewritten so that the work session writes the proof itself:

- `result` — what is now true, in one or two sentences, for a person who did not see the work; unchanged in shape;
- for every claim in `result`, its support: the output of the command or test that shows it, the file path, the commit hash;
- what was NOT done and what was NOT checked, named plainly;
- `steps`, `files`, `commits` filled with the real values, because the board checks them against the change before a reviewer is opened;
- `openQuestions` — what a person still has to decide; unchanged.

The operator may still replace the instruction through the configuration document, as today.

### 7. What a person sees

Computed card labels (nothing stored, nothing in a model's prompt) gain the new states: the report was sent back for reformatting, the review asked for evidence, the returns are used up and a person is needed. The card's detail panel shows the review's findings where the open questions are shown.

### 8. How the `light` limits are enforced

The `light` reviewer does not get its limits from the prompt. The board masks the reviewer agent's inherited tools down to the review tool before the first prompt, so the model is never offered a file, shell or web tool: `ctx.agents.get(sessionId)` gives the live Agent of the reviewer session, and `agent.ctx.tools.restrict({ allow: ['tasks_flow_review'] })` removes every other inherited tool from that agent's scope. This is the Host's own per-agent mask, the one plan mode uses to hide its tools; it needs no preset and nothing from a deployment.

- The mask is applied between session creation and the first prompt (the runner's `onSession` point). A reviewer session is never reused, so the mask belongs to exactly one review.
- **Fail closed.** When the mask cannot be applied — the service is absent, or the allow-list names a tool the agent does not inherit, which `restrict` refuses — the board opens no reviewer: the card waits in the Review column for a person with a label that says the light review could not be isolated. It never falls back to an unrestricted reviewer.
- The reviewer's own board tools are the only ones left, and the only one of them it needs is `tasks_flow_review`. It cannot write a report, move a card or start a run.
- `standard` and `full` are not masked: they keep today's `read-only` session in the card's checkout, and `standard`'s limits (no tests, no builds, no executing the project's code) are prompt limits, as the operator chose for that level.

**Why not a separate folder for the reviewer.** Opening the reviewer in a directory that holds only the card's packet does not isolate it: the Host mounts the file and shell tools at the root, `read-only` permission denies mutation but lets reads through, and a read-only shell reads any path by absolute path. The folder would shape what the reviewer sees in front of it, not what it can reach. With the mask the reviewer has no file tool at all, so the packet travels in the brief and no folder is needed.

### What the builder chose (sections 4, 5 and 7 as built)

The shipped shape of the verdict form, the returns and the labels, in the names the code now uses:

- The verdict is normalized in one place (`normalizeVerdictInput` in `src/core/review-verdict.ts`): a call naming neither an outcome nor the legacy flag is refused with `outcome-required`, an empty reason with `reason-required`. When both forms arrive, `outcome` wins. The verdict stores `findings` beside `reason`, so an outcome and its remarks survive a Host restart on `isolation.review` (or `phaseReview` for a card without isolation) and the ledger repairs a hand-written verdict on read.
- Findings reach the card through `addReviewFindings` (`src/host-service.ts`): blank and repeated texts are dropped, the whole set is capped at `MAX_REVIEW_FINDINGS` (20), and every question is written with `source: 'review'`. `normalizeOpenQuestions` reads any other value as `run`, so an older ledger row is a run question. Closing and escalating stay the human's and the work's: the reviewer holds no report tool at all.
- A return is a `rework` execution whose `origin` names the kind (`reformat` / `evidence`); a rejection keeps the origin-less shape it has always had. That origin is what makes a rework continue the very session the work happened in (`host-runner.ts`, `reworkInput` in `host-ledger.ts`), what `isReturnRework` recognizes, and what exempts the run from `reportMissing` when the record it rewrote carries `editedAt >= execution.startedAt`.
- The counter is `TaskRecord.reviewReturns`, an integer of the card that needs no schema bump: `startExecution` keeps it only when the run is a rework, so an ordinary or repeated run resets it; `applyReviewVerdict` spends it before delivery and refunds it when the ledger refuses the return; `applyApprovePhase` and `applyReturnToWork` clear it. `reviewReturnsUsed` / `reviewReturnsExhausted` in `src/core/card-phase.ts` are the only readers, so the label and the cap cannot disagree.
- The labels are computed in `card-view.ts` and stored nowhere: `card.label.reviewReformat`, `card.label.reviewEvidence` and `card.label.reviewReturnsExhausted` (each with its hint), en in `src/client/locales.ts`, ru in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`. The two return labels are not gated on the review column, because the card sits in Running while it answers a return.

## Context & Efficiency Impact

- The default review no longer carries a diff of up to 40 000 characters into a prompt, opens no session for a report that fails the board's own checks, and asks for proof only on a real discrepancy. The cost of the default review is the report, the card's request and a short list of facts.
- The board-side validator adds a small deterministic step per finished run; it needs no model.
- The reviewer keeps the card's model and reasoning effort, as today. A cheaper model for `light` is deliberately not part of this proposal.

## Alternatives considered

**The model checks the report's formatting (no board-side validation).** Rejected: the operator asked for `light` to guarantee a well-formed description, and a guarantee that rests on a prompt is not a guarantee. A model also spends a session on a report that is plainly empty.

**A live dialogue between the reviewer and the work session for evidence.** Rejected for now: two sessions alive at once means a reviewer that waits, and a reconciliation after a host restart. The return-and-re-review path exists already and costs one short review. The dialogue can be added later without changing the verdict's shape.

**The board picks the level itself (by diff size, card type, test gate).** Rejected: the level is the operator's decision about the price of an error, not about the size of a diff.

**A level `off` instead of the `needReview` flag.** Rejected: the operator named four levels; whether a review stage exists at all stays the separate flag it is today, and the test gate keeps its own flag and mode.

**Migrating existing `auto` cards to `light`.** Rejected: a card already on the board would silently change the review it gets. `full` is exactly today's behaviour, so migration changes nothing until the operator sets a level.

**Letting the reviewer close the work's open questions.** Not proposed: a question is what a person has to decide; the reviewer may not decide it.

**Prompt-only limits for `light`.** Rejected: the operator's complaint is a reviewer that runs tests and reads every line; a sentence in the brief does not stop that. The Host's per-agent tool mask does.

**A separate folder for the reviewer (the card's packet as files, the reviewer opened there).** Rejected as the limit: the file and shell tools are mounted at the Host root and `read-only` lets reads through, so a reviewer standing in an empty folder can still open the project by absolute path. It would shape what the reviewer sees, not what it can reach.

**A dedicated reviewer agent preset.** Rejected: a preset without tool rows does not remove the Host's own file and shell tools, which every agent inherits; only a scope restriction removes them, and the board can apply that directly to the reviewer agent.

## Acceptance criteria

- A new card with a review gate and no level set gets a `light` review: its reviewer's brief carries the card's request, the report, the open questions and the facts, and carries no diff body; the reviewer session cannot change any file.
- A `light` reviewer session offers the model no tool but `tasks_flow_review`: no file, shell or web tool is visible to it, and a call to any other tool fails. When the mask cannot be applied, no reviewer session opens and the card waits in the Review column for a person.
- A run whose report names a file the change did not touch, or leaves `steps` empty, is sent back to the same work session with the list of what failed, no reviewer session is opened, and the review round counter does not move.
- A `reformat` or `evidence` return that rewrites the report through `tasks_flow_report` `update` leaves one result on the card, not two, and the run is not failed with `report-missing`.
- A reviewer that delivers `approved` with `findings` merges the work as today and the findings appear as open questions on the card, marked as raised by the review.
- A reviewer that delivers `rejected` spends a round and triggers the single auto-rework, exactly as today; a second rejection parks the card for a person.
- The fourth `reformat`/`evidence` return does not happen: the card waits in the Review column with the label that says a person is needed.
- The reviewer's brief on every level carries the card's open questions and says not to repeat them.
- A card with `reportResults === false` and level `light` gets a `standard` review.
- An existing card with `needReviewMode: 'auto'` in the ledger keeps today's review after migration.
- The person-facing result of a card is still the short conclusion and the open questions.

## Risks

- **The validator is too rigid.** A rule that demands commits where there was nothing to commit, or files where the work was a deletion of a file that no longer exists, will bounce honest reports. Mitigation: only rules that are certainly checkable; the messages name the fact the report disagrees with.
- **`light` cannot see a defect in the code.** It is the default, so a wrong change can pass a light review. This is the price the operator chose: the project test after the merge is the next phase, and `standard` exists for work where the code itself must be judged.
- **A stale operator-owned report instruction.** An instruction written before this proposal may not ask for proof; the validator's messages and the reviewer's returns must therefore be self-explanatory.
- **The extension contract.** `recordReviewVerdict` takes `{ approved, reason }` today, and external providers declare a `reviewer` mode. The new outcome and findings need a compatible shape (keep `approved` readable, add the rest) so a provider that has not been updated keeps working.
- **The return path is a run.** A return reopens the work session as a new execution, so the card's execution history grows with returns. The cap bounds it at three per review.
- **Verdict storage.** `ReviewVerdict` stores one decision and a round bounded by `MAX_REVIEW_ROUNDS`; the outcome kinds and the return counter need a place on the card that survives a host restart, since the board's in-memory review state does not.
- **The mask depends on a Host service.** `ctx.agents` and `ctx.tools` are optional services, and `restrict` refuses an allow-list that names a tool the agent does not inherit. The board therefore fails closed (no reviewer, the card waits for a person) instead of opening a reviewer it could not isolate.

## Left to the builder

- The constant for the length of a `result`, and the exact wording of every validation message.
- Whether the re-review after a return is narrowed to the returned point or is a full level review that starts from it.
- The schema version of the ledger migration and the place of the return counter on the card.
- The wording of the labels in `en` / `ru`.
- How the level selector reads next to the test gate's Auto/Manual switch.
