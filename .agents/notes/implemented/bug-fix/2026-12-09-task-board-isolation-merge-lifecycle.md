# Agent Note: A card's branch is merged back only after a successful run, and a merge conflict is resolved in the card's own checkout

Status: implemented

Part of the sequence described by [A card walks fixed phases — isolation, review, merge, test — and the board owns the order](../../feature/2026-12-10-task-board-phased-card-workflow.md): this note owns the merge lifecycle of an isolated card, while that note owns the order of the phases as a whole.

## Problem

The board merged a card's branch back into the base branch on every outcome, and it merged it from a checkout that no longer existed.

Three defects sat in the same lifecycle:

1. **The merge happened on any outcome.** `settleIsolation` was called from `settleAndNotify` for every settled execution, so a run that failed — or was cancelled — still merged its work into the base branch. Broken code reached the main branch through the board's own back door.
2. **The checkout was deleted before the merge.** `settleCardIsolation` removed the worktree and pruned it, and only then called `mergeBranchInto`. A checkout that is gone cannot hold a conflict anybody could resolve, so the conflict had nowhere to go: the board reported the conflicting paths and stopped, leaving the operator to redo the merge by hand.
3. **The merge direction could not be reversed.** The model's sandbox is its working directory — the card's checkout — and it physically cannot write into the operator's checkout. Asking it to resolve a conflict in the operator's checkout is asking it to do what it cannot do.

The result was a board that could not be trusted with a failing run, and a conflict path that existed only on paper.

## Decision

**Only a successful run is merged back.** `settleIsolation` merges when the outcome is `succeeded` and reports `skipped` otherwise, with the reason on the card. A failed or cancelled run leaves its work on the card's branch, the base branch is untouched, and the card's checkout stays open for the operator to inspect.

**The checkout lives until the merge concluded.** The order is: commit the leftovers on the card's branch, merge the branch into the base branch, and only then remove the checkout and prune it. A checkout that is gone cannot hold a conflict, so it outlives the merge by exactly as much as the merge needs.

**The conflict is resolved by the model inside the card's checkout, and the merge direction is reversed.** When the merge back collides, the board merges the base branch INTO the card's branch inside the card's own checkout (`mergeIntoCheckout`, which leaves the conflict in place instead of aborting it), and opens a separate session there with the instruction to resolve the conflict and commit the resolution (`conflictResolutionPromptSection`). The board repeats the merge `card → base` afterwards. The merge back is still the board's job alone: the model is told it may merge the base branch into its own, and that it must not merge its own branch into the base branch.

**The run does not settle while the resolution is open.** The settlement of the execution is deferred (`deferredSettlements`) until the resolution concluded, so the card does not reach a terminal column while its branch is still on its way into the base branch.

**A model that does not resolve the conflict leaves the base branch untouched and the card waiting for a human.** The merge in the card's checkout is aborted (`git merge --abort`), the conflict markers leave the files, the base branch is exactly as it was, and the card sits in the `review` column carrying a computed mark (`cardLabels` in `src/client/board/card-view.ts`): the mark is derived from what the record already holds, so it is neither a tag nor a stored field and cannot drift away from the state it names.

**The card's branch is deleted only when the card reaches `done`.** A card that failed, whose merge conflicted, or that waits for a review keeps its branch and its checkout: nothing the run produced is thrown away by the board. A card in `done` has its work in the base branch, and its branch goes then.

**The prompt section is phase-specific.** `isolationPromptSection` takes the phase of the run: in the ordinary `work` phase the model may not merge at all, in the `conflict` phase it may merge the base branch into its own branch and is asked to resolve and commit. The model-visible text stays English.

## Alternatives considered

**Let the model resolve the conflict in the operator's checkout.** Rejected: the model's sandbox is its working directory, so it cannot write there at all. The direction of the merge is the only thing that can give it — reversing the merge gives the model a checkout it owns and asks for a resolution it can commit.

**Force the merge through the conflict.** Rejected, and it was rejected before this change as well: a forced merge silently discards one of the two changes. The base branch stays untouched until the conflict is resolved on the card's branch.

**Ask the operator to resolve the conflict by hand in the card's checkout.** Rejected: it is possible, but it makes every collision a stop of the whole board. The model that wrote the conflicting code is the one that can resolve it, and it works in a checkout that is already there.

**Delete the branch as soon as the merge concluded.** Rejected: the branch is the card's own work, and a card that is still in `review` — a human has not looked at it yet — would lose it. The branch goes when the card is `done`.

**Let the failed run's work be merged and then reverted.** Rejected: a revert is a second history on top of a merge that should never have happened, and the operator would have to read the diff of a revert instead of the diff of a card. The work stays on the card's branch, where it is one merge away from being wanted.

**Store the conflict as a tag on the card.** Rejected: a tag is what a person writes, and it would outlive the state it names — a card that had a conflict once would keep saying so after the conflict was resolved. The mark is computed from the record.

## Consequences

- A failed or cancelled run never reaches the base branch, and the operator finds its work on the card's branch with its checkout still open.
- The checkout is removed after the merge, not before it, so a merge that collides has somewhere to be resolved.
- A collision costs one extra model session inside the card's checkout, and the board repeats the merge afterwards.
- A card that waits for a human says why: it sits in `review` with a computed mark, and its branch and checkout are intact.
- The card's branch is removed when the card reaches `done`, and at no other time; the checkout goes as soon as the merge concluded.
- The host half changed, so a deployment must restart its DSH service before the new lifecycle takes effect.

## Required verification

- `packages/dsh-tasks-flow/tests/branch-isolation-merge-lifecycle.spec.ts` pins the host lifecycle against the real git: a run that did not succeed keeps its work off the main branch and keeps its checkout, the checkout is alive while the branch is merged back, a conflict resolved in the card's folder is merged back, the main branch stays untouched when the model does not resolve, the branch is deleted together with its checkout when the card is done, and it is kept when the run did not succeed.
- `packages/dsh-tasks-flow/tests/branch-isolation-conflict-board.spec.ts` pins the board: the conflict is resolved by a session in the card's own checkout and the branch is then merged back, a model that fails leaves the main branch untouched and the card in `review`, and a run that did not succeed leaves its work off the main branch.
- `packages/dsh-tasks-flow/tests/branch-isolation.spec.ts` pins the phase-specific prompt sections and the conflict-resolution instruction.
- `packages/dsh-tasks-flow/tests/card-view.spec.ts` pins the computed mark: only a card that waits in `review` with an unresolved conflict carries it.
