# Task handoff: issue #316 edit message and retry (waiting for the manual review and merge)

- Date: 2026-08-17
- Branch: `feat/issue-316-edit-retry` (based on the then-latest main e9ffe35e; main later advanced to
  807c3e92 and the branch was rebased again, with no conflict)
- Working tree: `/private/tmp/dsh-web-ui-issue316` (kept for the review; after the merge it can be
  deleted with `git worktree remove /private/tmp/dsh-web-ui-issue316`)

## The changes

- A new plugin package `packages/dsh-chat-recovery` (`@linxin666/dsh-chat-recovery`, v0.1.19,
  private, BSD-3-Clause, row id `ui-chat-recovery`):
  - Editing the most recent message: the "Edit" button on `conversation.chat.turnTail`, an inline editing state,
    and on save it forks a child branch from the turn/end prefix before that message and resends the edited text, leaving the original conversation untouched;
    the first message degrades to a blank session in the same workspace; only plain text messages can be edited.
  - Retry supervision: a recoverable failure (timeout / network / server / rate limit / empty response, with no tool activity) is retried automatically at most
    5 more times with an exponential backoff (1s/2s/4s/8s/16s) and can be cancelled; each retry forks a new branch from the prefix before the failed turn and prompts
    only the original text once (the user message is not repeated and the failed fragment does not enter the next request);
    the status row lives in `conversation.input.dock` (the count / the wait / the final reason / the cancel / the immediate retry);
    the other failures only get a manual retry button; it yields while the host llm/retry chain is running.
- The aggregate registration: `packages/dsh-web-ui-all/aggregate.yml` (patchFrom + deps),
  `node scripts/aggregate.mjs` regenerates cordis.patch.yml and package.json;
  `docs/publish-prep.md` gains a row (24 packages in total); the package README is paired in one English version.

## The verification evidence (all measured inside the working tree)

- `pnpm typecheck`: the whole repository passed.
- `pnpm test`: this package passes 57/57; in the whole repository only the 1 case of dsh-ssh's "sftp (real sshd)" fails,
  which is unrelated to this change (the main checkout fails the same way; it is environmental).
- `pnpm build`: the whole repository passed (including the lib/client artifacts of the aggregate package web-ui-all and of chat-recovery; the
  browser bundle only requires react, so the purity gate passes).
- `pnpm aggregate:check`, `pnpm docs:check`, `pnpm test:scripts` (90/90) and
  `pnpm runtime-deps:check`: all passed.

## Why it was not merged into main (waiting for the manual review)

The working tree of the main checkout contains the uncommitted WIP of another session (the aggregate id namespace rework, see
the task-handoff-aggregate-id-namespace document of the same day), in which
`packages/dsh-web-ui-all/aggregate.yml` and `packages/dsh-web-ui-all/cordis.patch.yml`
happen to be exactly the files this branch wants to change. Merging directly would overwrite that session's uncommitted changes, so per the parallel development
discipline `git merge --ff-only feat/issue-316-edit-retry` was not executed and git refused it (local changes would be
overwritten); both sets of changes were kept.

## The merge steps after the manual review

1. Wait for the other session to commit its WIP to main (or confirm that its changes have landed);
2. `git -C /private/tmp/dsh-web-ui-issue316 rebase main`; if it conflicts with the aggregate rework, keep both
   changes (that session's id namespace change + this branch's chat-recovery row) and then continue;
3. `git checkout main && git merge --ff-only feat/issue-316-edit-retry`
   (or --no-ff to keep the merge record);
4. Re-run `pnpm aggregate:check` to confirm that the generated files match the final aggregate.yml;
5. `git worktree remove /private/tmp/dsh-web-ui-issue316`.
