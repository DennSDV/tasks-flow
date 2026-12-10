# Agent Note: A card walks fixed phases — isolation, review, merge, test — and the board owns the order

Status: implemented

Partially supersedes [The board develops every card in its own branch and its own checkout](2026-12-08-task-board-branch-isolation.md): the isolation itself is unchanged — one card asks for it, the checkout lives inside the repository, the card's branch is merged back — but the merge no longer happens at the end of every run, and the merge now waits for the review verdict. This note owns the sequence as a whole. The notes that own the individual phases stay, are cross-linked, and keep their own detail: [the column is derived from the card's phase](2026-12-09-card-column-from-phase.md), [the board reviews a card's work in a separate session](2026-12-10-task-board-automatic-review.md), [the board tests the project after the merge](2026-12-10-task-board-project-verification.md), [the card tells the operator which phase it waits in](2026-12-10-task-board-card-phase-interface.md), [the merge lifecycle of an isolated card](../bug-fix/2026-12-09-task-board-isolation-merge-lifecycle.md).

## Problem

A card ran from `running` straight to `done`, and nothing in between ever happened. The two gates a card could declare (`needReview`, `needTest`) picked a column and stopped there: with the mode `auto` a card sat in the Review column waiting for a person to open the diff by hand, and the same was true of the Test column. A gate was a column, not a stage.

The isolation around that run was shaped the same way. It was a deployment-wide switch, so one card could not ask for isolation and another could not be left alone. The checkout sat inside the project's tree with no life of its own: it was removed before the merge that needed it, so a conflicting merge had nowhere to be resolved. The merge ran on every outcome, so the code of a run that had crashed travelled into the base branch anyway.

The operator asked for one thing: a card that goes through a fixed sequence, with the phases the operator kept for themselves left to the operator — work in isolation, a review, the merge, a test — and every failure leaving the card in the phase where the failure happened, with the decision made by a person.

## Decision

**The card asks for its own isolation.** `TaskRecord.isolationMode` (`off` | `worktree`) is a field of the card, switched with a checkbox in the card panel's Run Mode fold; the deployment-wide `branchIsolation` setting is gone, and `branchIsolationBaseBranch` stays as the branch an isolated card's branch is merged back into (blank = the branch the repository sits on when the run starts). The field says where the NEXT run works, so it is a card setting like the two gates and stays editable while a run is open. It is not the isolation record: `TaskRecord.isolation` remains the Host-written outcome (branch, checkout, merge outcome).

**The work happens in the card's own checkout, inside the repository.** The checkout is `<repository>/.dsh-tasks-flow/worktrees/<cardId>` — inside the repository, not beside it — so the run sees the project's own `node_modules` and can build and test the very code it was asked to change. The board's directory is hidden from the operator's checkout by appending `/.dsh-tasks-flow/worktrees/` to the repository's local `.git/info/exclude`; that file is never committed. The session is created with `cwd` pointing at the checkout, so the model cannot write into the project at all: the sandbox IS the checkout. The Host opens the branch and the checkout, commits the leftovers of the run onto the card's branch, and merges — the model never chooses where it works and never merges by itself.

**The order of the phases is fixed: review, then merge, then test.** The column a card waits in is derived from the card's phase and never stored on its own: `phaseColumn` in `src/core/card-phase.ts`, read by the board and by the settlement (`settledStatus` in `src/core/tasks.ts`) alike.

```
the model works                → running
a review is owed                → review    (auto: the reviewer session; manual: the operator)
the merge                       → the base branch, on a succeeded run only
a test is owed                  → test      (auto: the tester session in the project; manual: the operator)
nothing is left to do           → done
```

A review comes before the merge because a review of work that is not in the base branch judges the wrong tree; the test comes after the merge because the question it answers is whether the PROJECT still works with this card's changes and everyone else's in it.

**The review is a separate session, and the merge waits for its verdict.** A card whose review is owed in the mode `auto` does not get its branch merged when its run succeeds: the settlement defers the merge, the branch stays on the card, and a separate `read-only` session opens in the card's own checkout with a brief carrying the base branch, the card's branch, the changed files, the diff and the card's run results. A card whose review is owed in the mode `manual` defers its merge the same way — the review judges the branch before the work may reach the base branch, so the branch waits for the operator's confirmation, and the Host merges it when the operator confirms the phase. The verdict arrives through the tool `tasks_flow_review` (`taskId`, `approved`, `reason`); prose in the conversation is not a verdict, and a reviewer that says nothing is recorded as `silent` and follows the rejection path. A rejection sends the work back exactly once, in the very session where the work happened, and the review repeats; a second rejection leaves the card in the Review column for a person. The board merges the branch itself when the reviewer approves.

**The merge happens on a succeeded run only, and a conflict is resolved in the card's own checkout.** A run that failed or was cancelled merges nothing back and keeps its checkout, so the base branch never receives broken work. The merge is never forced: on a conflict the Host merges the base branch INTO the card's checkout, the model resolves the conflict there and commits the resolution, and the Host then repeats the merge back into the base branch. If the model does not resolve it, the merge is aborted, the base branch is left exactly as it was, and the card waits in the Review column with a computed "merge conflict" mark — its branch and its checkout stay intact. The checkout is removed once the merge concluded; the card's branch is deleted only when the card reaches `done`.

**The project is tested after the merge, and a red test rolls the merge back.** When a card owes a test in the mode `auto` and its merge is through, a separate tester session opens IN THE PROJECT, on the base branch, with `workspace-write` (the project's gates write their own artifacts) and a brief that forbids changing a source file, committing, merging, switching branches and pushing. It runs the project's own gates — `typecheck`, `test` and `build` of the package, then `docs:check`, `test:standards`, `i18n:check` and `emoji:check` — and reports through the tool `tasks_flow_verify` (`taskId`, `passed`, `reason`, `failedChecks`); prose is not a verdict, and a tester that says nothing neither completes the card nor rolls anything back. A green verdict completes the card. A red verdict rolls the merge back with a REVERT COMMIT: the tree is brought back to `mergeCommit^` and committed on top, so the merge and its rollback both stay in the history and the card's branch stays reachable. The rollback is refused when the base branch has moved on since the merge — somebody else's work must not be thrown away — and the card then stays in the Test column with the reason in its report. There is no automatic rework after a red test: a person decides.

**The failure states are computed, and the operator confirms the phase the card is in.** Three marks are derived at render time and stored nowhere: "run failed" for a card in the Running column whose last run did not succeed, "review rejected" for a card in the Review column whose verdict was a rejection, and "test failed" for a card in the Test column whose verification was red. The right panel carries an Approve button that confirms the phase the card is in NOW — where it goes next is the card's own gates' business — and it is active exactly when the card really waits for a person: a manual stage, or a failure. A Return to work button sends the card back with a comment that stays on the card. The merge outcome (status, branch, commit) is shown on the panel.

**`done` is reached two ways, and the failed column is gone.** The workflow itself closes a card when every phase it declared is through. A person may also close a card by hand when the work cannot be done — that is the answer to "what if it cannot be done at all", and it is a decision, not a column. The board has six columns; there is no `failed` column, because a failed run means "the card is at work, the error will be fixed", and a run that falls over moves no card at all.

## The phases and who owns them

| Phase | Who takes it | What the card waits in |
| --- | --- | --- |
| open the branch and the checkout | Host | — |
| work in the checkout | the model, in its own session | `running` |
| commit the leftovers of the run | Host | — |
| review the diff | a separate `read-only` session, or the operator | `review` |
| merge the branch back | Host, on a succeeded run and an approved review | — |
| resolve a conflict | the model, in the card's own checkout | `review` |
| test the project | a separate session in the project, or the operator | `test` |
| close the card | the workflow, or the operator | `done` |

The checkout is removed as soon as the merge concluded; the card's branch is deleted only when the card reaches `done`.

## What the operator sees

The column is the place a card waits in, and the card says which phase that is. A card that waits for a person carries a mark that says why, the Approve button is there exactly then, and the merge outcome — status, branch, commit — is on the panel, so the person can see that the work is in the base branch and on which commit. Nothing of this reaches the model's prompt: the model has no business approving phases or reading git history.

## Alternatives considered

**Let the gates stay columns and let the operator do the review and the test by hand.** Rejected: that was the state this feature replaces. A gate that only names a column asks the operator to be the review and the test, which is exactly the work the board was asked to take over.

**Keep the isolation a deployment-wide setting.** Rejected: a card that wants its own branch and a card that must not be touched are different requests, and only the card knows which one it is. The setting became a field of the card, and the deployment keeps only the branch to merge back into.

**Merge the branch back as soon as the run ends, and review the base branch afterwards.** Rejected: the review would judge the base branch, where the work is already mixed with everyone else's changes, and a rejection could no longer keep the work out of it. The order review → merge → test is the order the work happens in.

**Merge on every outcome, as before.** Rejected: the code of a run that had crashed travelled into the base branch. The merge is now conditional on a succeeded run, and everything else keeps its work on the card's branch for a person to look at.

**Let the model merge the base branch into the card's branch itself.** Rejected: the model cannot be given the project — the sandbox is the card's checkout — and the direction of a merge cannot be chosen by the side that owns neither. The Host performs the reversed merge into the checkout and repeats the merge back after the model committed the resolution.

**Remove the card's checkout before the merge.** Rejected: a checkout that is gone cannot hold a conflict. The checkout lives until the merge concluded, and the branch until the card reaches `done`.
**Test the card's own branch instead of the project.** Rejected: that is the model's own job — it wrote the code and it wrote the test. The risk the stage exists for is the MERGE, and only the project after the merge shows it.

**Roll a red test back with `reset --hard`.** Rejected: it rewrites the history and leaves no trace that a merge ever happened. A revert commit keeps both the merge and its rollback visible in `git log`.

**Add a `failed` column for a run that fell over.** Rejected: a failed run is not a phase of the workflow, it is work that is still being done. The card stays in Running, and "the work cannot be done" is a decision a person makes by closing the card.

**Let the operator choose the target column by hand.** Rejected: the column is a consequence of the card's own gates and the state of its merge, and a wrong drag closes a card whose test never ran. The operator confirms the phase; the card's settings decide what comes next.

## Consequences

- A card that asks for `worktree` runs the whole sequence: its own branch and checkout, work, commit, review, merge, project test, `done` — and a failure in any of them leaves the card in that phase, with a computed mark, and the decision with a person.
- The card's checkout is removed once the merge concluded, and the card's branch lives until the card reaches `done`; a failed, cancelled, rejected or red card keeps both, so the work is still there to look at.
- The base branch never receives the work of a run that did not succeed, and a red project test leaves the history showing the merge and the rollback that undid it.
- The model-facing surface grows by two tools, `tasks_flow_review` and `tasks_flow_verify`; eleven `tasks_flow_*` tools are visible to the model, and both briefs and both tool descriptions are English.
- The board stays awake (reads the session roster) while a reviewer or a tester session is open, even though such a card has no open execution of its own.
- The host half changed (the review phase, the verification phase, the phase-derived column, the approval path): the new behavior reaches the running service after the user restarts the DSH service. The client half (marks, buttons, merge outcome) needs a page reload.
- The ledger schema version stays at 18: the review verdict, the verification verdict and the card comments are additive optional fields, repaired on load.

## Required verification

- `packages/dsh-tasks-flow/tests/branch-isolation.spec.ts`, `branch-isolation-git.spec.ts`, `branch-isolation-lifecycle.spec.ts` and `branch-isolation-board.spec.ts` pin the isolation itself: the card's own request, the branch and the checkout, the checkout inside the repository, the session created with `cwd` in the checkout, the branch merged back, and the unchanged behaviour of a card that asks for no isolation.
- `packages/dsh-tasks-flow/tests/branch-isolation-merge-lifecycle.spec.ts` and `branch-isolation-conflict-board.spec.ts` pin the merge: only on a succeeded run, the checkout alive until the merge concluded, the conflict resolved in the card's own checkout, the base branch untouched when the model does not resolve, and the branch deleted only on `done`.
- `packages/dsh-tasks-flow/tests/card-phase.spec.ts` pins the truth table of the column over `needReview`, `needTest` and the merge status, the manual mode in each stage, the conflict, the failure and the skipped merge.
- `packages/dsh-tasks-flow/tests/auto-review.spec.ts` pins the review phase: the separate `read-only` session, the verdict through the tool, the deferral of the merge, the single rework in the work's own session, the second round, and the silent reviewer.
- `packages/dsh-tasks-flow/tests/auto-verification.spec.ts` pins the project test: the tester session in the project, the verdict through the tool, the green verdict, the revert commit, the refused rollback on a moved base branch, and the silent tester.
- `packages/dsh-tasks-flow/tests/card-phase-actions.spec.ts` and `card-phase-ui.spec.tsx` pin the operator's side: the three marks, the Approve button that is active exactly when a card waits for a person, the Return to work comment, and the merge outcome on the panel.
- `packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` pins the order of the phases and the column a card waits in: a card walks review → merge → test, a manual stage holds the card in the column of that stage, and the merge of an isolated card waits for the approval — the verdict of the board's own reviewer or the operator's word.
