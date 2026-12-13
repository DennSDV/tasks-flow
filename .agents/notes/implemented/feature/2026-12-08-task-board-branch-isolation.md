# Agent Note: The board develops every card in its own branch and its own checkout

Status: implemented

Partially superseded by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](2026-12-10-task-board-phased-card-workflow.md): the isolation decided here is unchanged — one card asks for it, the checkout lives inside the repository, the card's branch is merged back — but the merge no longer happens at the end of every run, and it waits for the review verdict. The sequence as a whole is described there; this note keeps owning the isolation itself.

## Problem

Two cards of one project could not be worked on at the same time. Every card run opened its session in the workspace the card names, so two runs of the same repository wrote into the same working tree: one run's edits appeared in the other run's tree, one run's `git checkout` moved the other run's files, and the only way to keep two pieces of work apart was for the operator to prepare the branches by hand before every run.

The operator asked for:

1. A setting under which every card and subtask is developed in its own git branch, in an isolated working space.
2. The branch is merged back into the main branch once the development is finished.
3. Several subtasks of one project may be worked on at the same time without interfering with each other.
4. The full cycle to be implemented and verified: creating the isolated space and the branch, making the changes, testing, merging back, and resolving conflicts correctly when they occur.

## Decision

**One card setting, two modes, off by default.** The mode is a field of the card itself: `TaskRecord.isolationMode` (`src/core/branch-isolation.ts`) is `off | worktree`, and an absent field means the default (`off`). The operator switches it with a checkbox in the card panel's Run Mode fold, and the protocol accepts it both when a card is created and in an update patch (`null` clears the request). The deployment-wide key `branchIsolation` is gone; the companion key `branchIsolationBaseBranch` stays and names the branch an isolated card's branch is merged back into; blank means the repository's current branch at the moment the run starts. A card that asks for nothing keeps running in the workspace it names, exactly as before.

**The request is not card content.** `isolationMode` says where the NEXT run of the card happens, not what that run is asked to do, so it is a card setting like `needTest` / `needReview`: it stays editable while a run is open and is not part of `TASK_FROZEN_FIELDS`. It is also not the isolation record: `TaskRecord.isolation` is the OUTCOME of a run (branch, checkout, merge outcome), written by the Host.

**The isolation is real git, driven by the host.** `src/host/git-branch.ts` is the plumbing layer (`git worktree add`, `git worktree remove`, `git merge`, `git update-ref`, `git read-tree --reset`, `git rev-parse`, `git diff --diff-filter=U`), and `src/host/branch-isolation.ts` is the lifecycle: `prepareCardIsolation` opens the branch and the checkout, `settleCardIsolation` closes them and merges the branch back. The host half owns this work because only the host knows the card's workspace path and can create the session that works in it.

**The checkout lives inside the project.** A card's checkout is `<repository>/.dsh-tasks-flow/worktrees/<cardId>` — inside the repository, not beside it. A checkout outside the project tree cannot see the project's `node_modules`, so a run there could not build or test the very code it was asked to change. The board's own directory is hidden from the operator's checkout by appending `/.dsh-tasks-flow/` to the repository's local `.git/info/exclude`; the file is never committed and never touches the project's shared ignore rules. The pattern covers the whole board directory, so the artifacts of the runs are hidden by the same line ([the artifacts policy](2026-12-13-card-run-artifacts-policy.md)).

**The session works in the checkout, not in the workspace.** The runner creates the session with `cwd` set to the checkout instead of `workspaceId` set to the workspace: the DSH session API treats those two as mutually exclusive, and a session that works in the workspace would defeat the whole mechanism. The card's prompt gains a section (`isolationPromptSection`) that names the checkout, the branch, the base branch, and the rule the model must follow: it commits and pushes nothing, it does not merge, and it leaves the branch as it found it for the board to merge back. A reused session keeps the directory it already has, so it is never moved into a checkout.

**The merge happens when the run ends, and it never touches the operator's checkout.** The board settles the isolation in the same place it settles the execution: leftover uncommitted work in the checkout is committed on the card's branch first, the branch is merged into the base branch, and the checkout is removed and pruned after the merge concluded. The merge itself runs in a TEMPORARY detached worktree of the base branch (`merge-<cardId>`), and the base branch is then moved onto the merge commit with `git update-ref refs/heads/<base> <new> <old>` — the old value as a guard, so two cards merging at the same time cannot overwrite each other. `git branch -f` cannot do this: git refuses to move a branch that is checked out somewhere, and the operator's checkout usually holds the base branch. When the operator's checkout was clean, on the base branch and not in a merge of its own, its index is aligned with the new commit (`git read-tree --reset`, without `-u`), so no file of that checkout is read, written or removed: the merged work is seen in the BRANCH, not in the operator's files. A card that owes an automatic review does not get that merge at the end of its run: the merge waits for the review verdict, and the checkout stays where it is until the merge concludes. The outcome lands on the card as `TaskRecord.isolation.merge` (`pending` / `merged` / `no-changes` / `conflict` / `skipped` / `failed`), together with the merge commit and, in the conflict case, the list of conflicting paths. A conflicting merge is never forced: the merge is aborted (inside that temporary worktree), the base branch is left exactly as it was, the card's branch is kept, and the operator is told which paths collided. The merge itself, its conditions and the resolution of a conflict are owned by [the isolation merge lifecycle](../bug-fix/2026-12-09-task-board-isolation-merge-lifecycle.md): only a successful run is merged back, a conflict is resolved by the model inside the card's own checkout, and the card's branch is deleted only when the card reaches `done`.

**The card's branch is derived from the card.** `branchNameFor` gives every card a branch of its own (`tasks-flow/<slug>-<cardId>`), so two cards of one project never share a branch. A card that runs again starts from the state its base branch is in: if the card's earlier branch was already merged back, it is reset onto the base commit; otherwise the existing branch is continued.

**The isolation is opt-in and best effort.** A card that asks for no isolation, a workspace that is not a git repository, and a workspace the deployment's registry does not know the path of all run exactly as they ran before — the card runs in its own workspace, and the reason is written to the Host log.

**The card records what happened.** `TaskRecord.isolation` (`src/core/branch-isolation.ts`, normalized by `normalizeCardIsolation` in `src/core/store.ts`) carries the branch, the checkout path, the repository root, the base branch, the base commit and the merge outcome. The ledger schema therefore moves to **v14** (v13 added card kinds) for that record, and to **v18** for the card's own request (`isolationMode`, added with no back-fill: a card that never asked stays a card that never asks), and every older generation still migrates losslessly.

## Alternatives considered

**Let the model do the branching itself.** Rejected: a model that is asked to "work on a branch" is a model that will sometimes work on the wrong branch, and the board would have no way to merge the work back or to tell two cards apart. The branch is a fact of the run, established before the session exists.

**Use a separate clone per card instead of a worktree.** Rejected: a clone has its own `node_modules` and its own install step, so a run would have to install the project's dependencies before it could build or test. A worktree shares the repository's objects and the project's dependency tree while giving the run its own working tree.

**Put the checkout outside the project.** Rejected for the reason above: the checkout could not see the project's `node_modules`, and the very cycle the operator asked for — change, test, merge — would break at the testing step.

**Merge the branch back immediately after the run, before the operator reviews it.** Rejected: the merge is the board's last step of the run, so a failed run merges nothing back and its work stays on the card's branch for the operator to inspect.

**Force the merge through a conflict.** Rejected: a forced merge would silently discard one of the two changes. The board reports the conflicting paths, keeps the branch, and leaves the base branch untouched.

**Make isolation the default.** Rejected: it changes the working tree every card run happens in, and a deployment that did not ask for it must not get it. The default is `off`, and turning it on is one switch on the card.

**Track the isolation only in the Host's memory.** Rejected: the board's own ledger is what survives a restart and what the browser reads. The isolation record is part of the card.

## Consequences

- A card that asks for `worktree` is developed in a branch and a checkout of its own; its branch is merged back only after a successful run and, when the card owes an automatic review, only after the review verdict.
- Several cards of one project run at the same time without touching each other's files.
- The card carries its branch, its checkout and the outcome of its merge; the operator sees a conflict with the paths that collided instead of a silent overwrite.
- The ledger schema is v18; v13 documents migrate losslessly, and the card's own request is added without a back-fill.
- The copy grew by eleven locale keys in each of `zh`, `en` and `ru`.
- The host half changed, so a deployment must restart its DSH service before the setting takes effect.

## Required verification

- `packages/dsh-tasks-flow/tests/branch-isolation.spec.ts` pins the shared model: the mode predicate, the branch name, the base branch resolution, the normalization of a stored record and the prompt section.
- `packages/dsh-tasks-flow/tests/branch-isolation-git.spec.ts` pins the git plumbing against the real git: the repository root, the current branch, a clean and a dirty checkout, opening and removing a checkout, the commits a branch gained, committing staged and unstaged work, merging a branch back, the merged content in the base checkout, the skip on a dirty base, the skip on another checked-out branch, the reported conflict, and the "no changes" verdict.
- `packages/dsh-tasks-flow/tests/branch-isolation-lifecycle.spec.ts` pins the lifecycle against the real git: the card's own branch and checkout, no isolation for a workspace that is not a repository, the configured base branch, the merge back of committed work, the merge back of unfinished work, a conflicting merge reported with the base branch left as it was, two cards of one project at the same time, a card that runs again starting from the base branch, and a run that never started leaving nothing behind.
- `packages/dsh-tasks-flow/tests/branch-isolation-board.spec.ts` pins the board: the session is created with `cwd` in the checkout and without `workspaceId`, the prompt names the checkout and forbids the model from merging, the card records the branch, and the change is merged back when the run ends; a board that isolates nothing and a card whose workspace is not a repository both run in the workspace as before.
- `packages/dsh-tasks-flow/tests/branch-isolation-merge-lifecycle.spec.ts` and `packages/dsh-tasks-flow/tests/branch-isolation-conflict-board.spec.ts` pin the merge lifecycle the note above defers to: the merge only on a successful run, the checkout alive until the merge concluded, the conflict resolved in the card's own checkout, the base branch untouched when the model does not resolve, and the branch deleted only on `done`.
