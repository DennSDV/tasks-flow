# Agent Note: The board tests the PROJECT after the merge, and a red test rolls the merge back with a revert commit

Status: implemented

Part of the sequence described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md): this note owns the project test itself — the tester session in the project, the tool, the verdict and the rollback — while that note owns the order of the phases as a whole.

## Problem

A card could say that its work needs a test (`needTest`) and the board could say who takes that stage (`auto` or `manual`) — but with the mode `auto` nothing happened: the card sat in the Test column and waited for a person.

Testing the work in the card's own branch is not what the board is for. That is the model's own job — it writes the test together with the code, in the same session, where it still knows what it wrote. The board's question is a different one: **does the PROJECT still work after the merge?** The merge brings other people's changes into the base branch at the same time, and it may have collided with them. Nobody has checked that, and the card says it is done.

The operator asked for that check, with requirements that shaped every decision below:

- the tester must work **in a checkout of the project**, on the base branch, not in the card's folder and not in the operator's own checkout — the project is what has to keep working, and the files the operator is looking at must not change under them;
- the verdict must be **structural** — green or red plus what failed, read through a tool, exactly like the reviewer;
- a red verdict must roll the merge back **without destroying the history**;
- a red verdict must **not** trigger an automatic rework: a person decides.

## Decision

**The test starts after the merge, in the project.** `maybeStartVerification` in `src/host-service.ts` fires when `isolation.merge.status === 'merged'` — the work is in the base branch, so the question exists — and only when the card owes the test in the board's mode (`needTest === true` and `needTestMode === 'auto'`, `testOwed`). It is called from every place a merge can complete: the deferred settlement of a resolved conflict (`applyDeferredSettlement`), the ordinary settlement (`settleAndNotify`) and the approval path of the automatic review (`mergeApprovedCard`).

**The tester is a separate session in a temporary checkout of the project.** `startVerification` builds a `TaskRecord` that is the card with its prompt replaced by `verificationPromptSection(brief)`, and with everything that belongs to the WORK dropped: the expected result, the report request, the handover bundle, the freeze, the session reuse, the attachments and the tag prompts. It then launches it with `cwd` pointing at a temporary detached worktree of the base branch (`createVerificationCheckout` in `src/host/branch-isolation.ts`, `<repository>/.dsh-tasks-flow/worktrees/test-<cardId>`) — NOT at the operator's own checkout, whose files must stay byte-identical — and `permission: 'workspace-write'`, because the project's gates write their own artifacts (a build output, a coverage report). The brief forbids changing a source file, committing, merging, switching branches and pushing: the artifacts are fine, a change to the project is not. The checkout lives only as long as the test: the APPLIED verdict removes it, and a card that reaches `done` removes it as well.

The `cwd` option on the runner (`src/host-runner.ts`) is what makes this possible; the review phase already needed it for the card's own checkout.

**The gates are the project's own gates.** `PROJECT_GATES` in `src/core/verification-verdict.ts` names them: `typecheck`, `test` and `build` of the `@local/dsh-tasks-flow` package, then `docs:check`, `test:standards`, `i18n:check` and `emoji:check` at the repository root. The tester receives the list in its brief and runs them one after another.

**The verdict arrives through a new tool, `tasks_flow_verify`.** The tool takes `taskId`, `passed`, `reason` and `failedChecks`, and it is the ONLY way a project test concludes: a tester that only writes prose in the conversation has delivered no verdict. The tool itself decides nothing — it hands the verdict to the Host (`recordVerificationVerdict` in `src/host-service.ts`), which RECORDS it and answers `recorded`; the board applies it when the tester session ends, and what it led to (`passed` / `failed` / `needs-human`) is the board's own result of applying it. It follows the shape of `tasks_flow_review` in the same file, and the timing is the one [the test verdict note](../bug-fix/2026-12-11-task-board-test-verdict-applied-at-session-end.md) owns.

**Silence is not a pass.** A tester session that ends without calling the tool is recorded as `silent` (`pollVerifications`), and a tester that could not even be opened is recorded the same way. Silence neither completes the card nor rolls anything back: the card waits for a person. As in the review phase, a card waiting for a verdict has no open execution, so `verificationInFlight` keeps the board reading the roster while a tester session is open.

**A green verdict completes the card.** The project works with the card's work in it, so the card becomes `done` (`completeVerifiedCard`), its checkout is closed and its branch goes with it, like the branch of every card that reaches `done`.

**A red verdict rolls the merge back with a revert commit.** This is the deliberate difference from `reset --hard`: the merge stays in the history, and a new commit on top of it brings the base branch's tree back to what it was before the merge. `revertMergeInCheckout` in `src/host/git-branch.ts` resolves `<mergeCommit>^`, writes that tree into the checkout (`git read-tree --reset -u`) and commits it (`git commit --allow-empty`). `git log` then shows the merge AND the revert that undid it — the fact that the work was merged and then rolled back is itself part of the project's history, and a reset would have hidden it.

**The rollback happens in a temporary checkout of the base branch, and only when nothing moved on.** The rollback runs in a detached worktree at the merge commit (`revertCardMerge` in `src/host/branch-isolation.ts`), the tree is brought back there and the revert commit is written there; the base branch is then moved onto that commit with `git update-ref`, with the merge commit passed as the old value, so a ref that moved on in the meantime is not overwritten. The operator's checkout is neither read nor written. Two guards stand in front of the rollback: the base branch must still be at the merge commit, and the temporary checkout must stand exactly where the merge left it. If somebody else landed a commit after the merge, the rollback is REFUSED (`refused`) — the board does not touch the project, the card stays in the Test column, and the reason goes into the card's report history ("the merge was NOT rolled back: the base branch has moved on since the merge"). Rolling back would have thrown away somebody else's work.

**A red test leaves the card in the Test column, with a label, and no rework.** `keepCardInTest` puts the card back into `test`, and `cardLabels` (`src/client/board/card-view.ts`) shows the computed label "test failed" (zh: 测试失败, en: test failed, ru: тест завален). There is no automatic rework and no second round (`MAX_VERIFICATION_ROUNDS = 1`): a human decides what happens to a merge that broke the project. The card's branch stays — the work is not thrown away, and the person who decides can look at it.

**The verdict lives on the card.** `CardIsolation` gained an optional `verification` field (`VerificationVerdict` in `src/core/verification-verdict.ts`: `status`, `reason`, `failedChecks`, `checkedAt`, `sessionId`, `decision`, `revert`), written through `ledger.setIsolation`, which touches that field alone. The field is additive and optional, so the ledger schema version stays at 18 — the same precedent the review verdict set. The phase rule in `src/core/card-phase.ts` reads it: after a merge, a card that owes a test waits in the Test column and only reaches `done` when the test PASSED.

**The failed test is written into the card's report history.** `reportVerificationFailure` records a `report-result` on the card: which gates failed, what the tester said, and what the board did about the merge (reverted with which commit, or refused and why). The card's own history is where a person reads what happened.

## Alternatives considered

**Testing in the card's own checkout.** Rejected: that checkout holds the card's work and nothing else. It would prove that the work compiles, which the model's own session already does — it wrote the code there. The risk this stage exists for is the MERGE: other people's changes, and a conflict resolved by the model. The project after the merge is the only place where that risk is visible.

**Running the gates through the Host instead of a model session.** Rejected: the board would have to know every project's gate set, and a plugin cannot know how an unrelated repository is built. The tester session reads the project's own scripts and reports what failed; the board stays ignorant of the project's build and only knows what is green and what is red.

**A `reset --hard` to the pre-merge commit.** Rejected: it rewrites the history and leaves no trace that a merge ever happened. The operator asked for a revert commit explicitly, and it is the better record — the merge and its rollback both stay visible in `git log`, and the branch stays reachable.

**Rolling the merge back unconditionally.** Rejected: a base branch that has moved on since the merge contains somebody else's commits, and resetting or committing over them would discard their work. The guard (`HEAD === mergeCommit`) turns that case into an explicit refusal that a person reads.

**Deleting the card's branch after the rollback.** Rejected: the rollback undoes the merge in the base branch, it does not undo the work. The person who decides needs the work, and the branch is where it is.

**An automatic rework after a red test.** Rejected: the review phase already owns the "send the work back once" mechanism, and a broken PROJECT is a different question from a bad diff. The merge may be fine and the project may be broken by someone else; the board cannot tell, so it hands the decision to a person.

**Letting the tester fix what it found.** Rejected: then the verdict would be "the tester fixed it", not "the project is green". A tester that repairs the project is no longer evidence about the merge.

## Consequences

- A card with an automatic test gate keeps its branch and its checkout until the test concludes; the branch is deleted only when the card reaches `done`.
- A verdict is recorded at the moment of the tool call and applied when the tester session ends, so the card claims no result the board has not carried out yet; see [the test verdict note](../bug-fix/2026-12-11-task-board-test-verdict-applied-at-session-end.md).
- The board stays awake (reads the roster) while a tester session is open, even though such a card has no open execution.
- The model-visible surface grows by one tool: `tasks_flow_verify`. The announcement in `src/index.ts` names it, and the guidance-visibility gate counts eleven tools now.
- A red test leaves the base branch with one extra commit (the revert) on top of the merge; the project's history shows the merge and its rollback.
- A red test does NOT touch the project when the base branch has moved on: the card stays in the Test column and its report says the rollback was refused and why.
- The host half changes (test phase, new tool, revert commit): the new behavior reaches the running service after the user restarts the DSH service. The client half (labels) needs a page reload.

## Required verification

- `packages/dsh-tasks-flow/tests/auto-verification.spec.ts` runs the real board over a real git repository: the tester session opens in the project (not in the card's checkout) and its brief names the gates and the tool; a green verdict completes the card; a red verdict rolls the merge back with a commit on top of it, leaves the card in the Test column with its label, and keeps the card's branch; a base branch that moved on after the merge is refused and left untouched, with the reason in the report; a tester that says nothing neither completes the card nor rolls anything back; a verdict for a card that owes no test is refused by name.
