/**
 * The branch-isolation lifecycle of a card run: the isolated checkout a run
 * works in, and the merge that brings its branch back.
 *
 * The lifecycle has three moments:
 *
 * - **prepare** — before the session is created. The card's branch and its
 *   worktree are made, and the run starts inside that checkout instead of the
 *   operator's own one.
 * - **settle** — after the run ended. Whatever the run left behind is
 *   committed, and the branch is merged back into the base branch — but only
 *   when the run SUCCEEDED. The checkout is removed after the merge
 *   concluded, never before: a checkout that is gone cannot hold a conflict
 *   anybody could resolve.
 * - **resolve** — after a merge collided. The base branch is merged INTO the
 *   card's branch inside the card's own checkout (the model cannot write into
 *   the operator's checkout), the model resolves the conflict there and
 *   commits it, and the board merges the card's branch back afterwards.
 *
 * The checkout lives INSIDE the repository (`.dsh-tasks-flow/worktrees/<card>`)
 * on purpose: a checkout outside the project tree cannot see the project's
 * `node_modules`, so the run could not build or test there, and an isolated
 * checkout that cannot run the project's own tests isolates nothing that
 * matters. The directory is therefore hidden from the operator's checkout with
 * the repository's own local exclude file (`.git/info/exclude`), which is
 * local-only, is never committed, and leaves `git status` of the operator's
 * checkout exactly as it was.
 *
 * Everything here reports instead of throwing: a git command that fails is a
 * result the board writes on the card, never an exception that takes the run
 * down with it.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  attachWorktree,
  addDetachedWorktree,
  addWorktree,
  abortMerge,
  branchExists,
  branchIsMergedInto,
  commitAll,
  commitOfRef,
  currentBranchOf,
  deleteBranch,
  headCommitOf,
  mergeBranchInto,
  mergeIntoCheckout,
  pruneWorktrees,
  repositoryRootOf,
  resetBranchTo,
  removeWorktreeForce,
  revertMergeInCheckout,
  updateRef,
  worktreeExists,
  type GitRunner,
} from './git-branch.ts'
import {
  branchNameFor,
  resolveBaseBranch,
  type BranchMergeOutcome,
  type CardIsolation,
} from '../core/branch-isolation.ts'
import type { RevertOutcome } from '../core/verification-verdict.ts'

/**
 * The directory the board keeps its isolated checkouts in, relative to the
 * repository root. It is a dot directory so it reads as the board's own
 * bookkeeping, and it is excluded from the operator's checkout locally.
 */
export const WORKTREE_DIRECTORY = '.dsh-tasks-flow/worktrees'

/** What the board prepared for a card run. */
export interface IsolationPreparation {
  /** The isolation the run works under, when one could be prepared. */
  isolation?: CardIsolation
  /**
   * Why no isolation was prepared, in one line. Present exactly when
   * `isolation` is absent: the run then happens in the card's workspace as
   * it did before the setting existed.
   */
  reason?: string
}

/**
 * The path of the isolated checkout of one card.
 *
 * @param repositoryRoot - the repository the checkout is made from.
 * @param cardId - the card the checkout belongs to.
 * @returns the absolute path of the checkout.
 */
export function worktreePathFor(repositoryRoot: string, cardId: string): string {
  return join(repositoryRoot, ...WORKTREE_DIRECTORY.split('/'), cardId)
}

/**
 * The path of a TEMPORARY checkout of the repository.
 *
 * The board needs a checkout of its own for the work it does in the operator's
 * repository but not in the operator's checkout: the merge of a card branch
 * back, the rollback of that merge and the checkout a tester works in. The
 * checkout lives inside the repository, next to the card's own checkout, so it
 * sees the project's `node_modules` and it stays hidden from the operator's
 * `git status` by the same local exclude file.
 *
 * @param repositoryRoot - the repository the checkout is made from.
 * @param name - the name of the checkout inside the board's directory.
 * @returns the absolute path of the checkout.
 */
export function temporaryCheckoutPathFor(repositoryRoot: string, name: string): string {
  return join(repositoryRoot, ...WORKTREE_DIRECTORY.split('/'), name)
}

/**
 * The `.git` directory of a checkout, whether it is a plain clone (a
 * directory) or itself a worktree (a file that names the real directory).
 *
 * @param repositoryRoot - the checkout to inspect.
 * @returns the git directory, or undefined when the checkout has none.
 */
function gitDirOf(repositoryRoot: string): string | undefined {
  const dotGit = join(repositoryRoot, '.git')
  if (!existsSync(dotGit)) return undefined
  if (statSync(dotGit).isDirectory()) return dotGit
  // A checkout that is itself a worktree keeps a `.git` FILE that names the
  // administrative directory it borrows.
  const content = readFileSync(dotGit, 'utf8')
  const match = /^gitdir:\s*(.+)$/m.exec(content)
  if (match === null) return undefined
  const target = match[1].trim()
  return resolve(repositoryRoot, target)
}

/**
 * Hide the board's checkout directory from the operator's checkout.
 *
 * The exclude file is the repository's own LOCAL exclude list: it is never
 * committed and never leaves the machine, so the board's bookkeeping cannot
 * show up as an untracked directory in the operator's `git status`.
 *
 * @param repositoryRoot - the repository to hide the directory in.
 * @returns whether the directory is hidden (or already was).
 */
function excludeWorktreeDirectory(repositoryRoot: string): boolean {
  const gitDir = gitDirOf(repositoryRoot)
  if (gitDir === undefined) return false
  const excludeFile = join(gitDir, 'info', 'exclude')
  const pattern = `/${WORKTREE_DIRECTORY}/`
  try {
    mkdirSync(dirname(excludeFile), { recursive: true })
    const content = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : ''
    if (content.split(/\r?\n/).some(line => line.trim() === pattern)) return true
    const separator = content.length === 0 || content.endsWith('\n') ? '' : '\n'
    appendFileSync(excludeFile, `${separator}${pattern}\n`, 'utf8')
    return true
  } catch {
    // A repository whose exclude file cannot be written still works: the
    // checkout simply shows up as untracked in the operator's status.
    return false
  }
}

/**
 * Make sure no stale checkout of this card is in the way.
 *
 * A card that runs again finds the checkout its previous run left behind:
 * either registered as a worktree (the run was interrupted) or as a plain
 * directory (the run was interrupted before git registered it). Both are
 * removed, so the new checkout starts from a clean slate.
 *
 * @param git - the git runner.
 * @param repositoryRoot - the repository the checkout belongs to.
 * @param path - the checkout path.
 */
function clearStaleCheckout(git: GitRunner, repositoryRoot: string, path: string): void {
  if (worktreeExists(git, repositoryRoot, path)) removeWorktreeForce(git, repositoryRoot, path)
  pruneWorktrees(git, repositoryRoot)
  if (existsSync(path)) {
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      // A directory that cannot be removed is reported by the checkout itself:
      // git refuses to add a worktree onto an existing directory.
    }
  }
}

/**
 * Prepare the isolated checkout a card run works in.
 *
 * The card gets a branch of its own and a checkout of its own. The branch is
 * created from the base branch when it does not exist yet; a branch that
 * exists and is already merged into the base starts over from the base (the
 * card's earlier work is in), and a branch that exists and is NOT merged
 * continues where it stands (the card's earlier work is not in yet, and
 * throwing it away would lose it).
 *
 * @param git - the git runner.
 * @param options - the card, the workspace it runs in, and the configured base branch.
 * @returns the prepared isolation, or the reason there is none.
 */
export function prepareCardIsolation(
  git: GitRunner,
  options: { cardId: string; title: string; workspacePath: string; baseBranch?: string },
): IsolationPreparation {
  const repositoryRoot = repositoryRootOf(git, options.workspacePath)
  if (repositoryRoot === undefined) {
    return { reason: 'the workspace is not a git repository, so no isolated branch could be prepared' }
  }
  const currentBranch = currentBranchOf(git, repositoryRoot)
  const baseBranch = resolveBaseBranch(options.baseBranch, currentBranch)
  const baseCommit = commitOfRef(git, repositoryRoot, baseBranch) ?? headCommitOf(git, repositoryRoot)
  if (baseCommit === undefined) {
    return { reason: `the repository has no commit on branch ${baseBranch}, so no isolated branch could be prepared` }
  }
  const branch = branchNameFor(options.cardId, options.title)
  const worktreePath = worktreePathFor(repositoryRoot, options.cardId)
  excludeWorktreeDirectory(repositoryRoot)
  clearStaleCheckout(git, repositoryRoot, worktreePath)

  const exists = branchExists(git, repositoryRoot, branch)
  if (exists && branchIsMergedInto(git, repositoryRoot, branch, baseBranch)) {
    // The card's earlier work is already in the base branch: this run starts
    // over from the base, on the card's own branch.
    const reset = resetBranchTo(git, repositoryRoot, branch, baseCommit)
    if (reset.code !== 0) {
      return { reason: `the card's branch ${branch} could not be reset onto ${baseBranch}: ${reset.stderr.trim()}` }
    }
  }
  const added = exists
    ? attachWorktree(git, { repositoryRoot, path: worktreePath, branch })
    : addWorktree(git, { repositoryRoot, path: worktreePath, branch, baseCommit })
  if (added.code !== 0) {
    return { reason: `the isolated checkout of branch ${branch} could not be created: ${added.stderr.trim() || added.stdout.trim()}` }
  }
  const startedAt = headCommitOf(git, worktreePath)
  if (startedAt === undefined) {
    return { reason: `the isolated checkout of branch ${branch} was created but holds no commit` }
  }
  return {
    isolation: {
      branch,
      worktreePath,
      repositoryRoot,
      baseBranch,
      baseCommit: startedAt,
      merge: { status: 'pending' },
    },
  }
}

/**
 * The merge message a card's branch is merged back with.
 *
 * @param cardId - the card the work belongs to.
 * @param title - the card's title.
 * @param branch - the branch that is merged.
 * @param baseBranch - the branch it is merged into.
 * @returns the commit message.
 */
export function mergeMessageFor(cardId: string, title: string, branch: string, baseBranch: string): string {
  return `Merge branch '${branch}' into ${baseBranch}\n\nTask card: ${cardId} ${title}`
}

/**
 * The commit message the run's leftovers are committed with.
 *
 * @param cardId - the card the work belongs to.
 * @param title - the card's title.
 * @returns the commit message.
 */
export function leftoverCommitMessageFor(cardId: string, title: string): string {
  return `tasks-flow: unfinished work of card ${cardId} (${title})`
}

/**
 * Finish an isolated card run: keep the work, merge the branch back, close the
 * checkout.
 *
 * The order matters. What the run left behind is committed FIRST (so nothing
 * it produced is lost), the branch is merged back SECOND (so the branch that is
 * merged is the branch with all the work on it), and the checkout is removed
 * THIRD — after the merge concluded, never before. A checkout that goes away
 * before the merge is the place where a conflict could have been resolved, so
 * it outlives a conflicted merge and stays where the model can work in it.
 *
 * Only a successful run merges back: `options.merge` is false for a run that
 * failed or was cancelled, and then the work stays on the card's branch, the
 * base branch is not touched at all, and the branch is kept for the operator
 * to look at.
 *
 * A run of a card whose KIND forbids the merge (`options.discard`) never
 * merges at all: the work stays on the card's branch, the branch and its
 * checkout go away, and the base branch never learns about any of it. That is
 * the outcome `discarded`, and it is NOT the outcome `skipped`: a skipped
 * merge leaves the work on the branch and the card at work, while a discarded
 * one ends the card.
 *
 * A merge that collides is aborted, which leaves the base branch exactly as
 * it was and the branch's commits intact: the conflict is reported on the
 * card with the paths that collided, and resolving it is the board's next step
 * (see {@link prepareConflictResolution}).
 *
 * A DEFERRED merge is the one a card owes a review: the work is committed on
 * the card's branch, but the branch is NOT merged back yet and the merge stays
 * pending, because the review has to approve the work first. The checkout
 * stays where it is: it is where the work lives until the verdict is known.
 *
 * @param git - the git runner.
 * @param isolation - the isolation the run worked under.
 * @param options - the card, the messages to use, whether the run ever started,
 * whether the branch may be merged back, and whether the work is to be
 * discarded instead of merged.
 * @returns the isolation with the outcome of the merge.
 */
export function settleCardIsolation(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string; title: string; abandoned?: boolean; merge?: boolean; defer?: boolean; discard?: boolean },
): CardIsolation {
  const { cardId, title } = options
  if (options.abandoned === true) {
    // The run never reached the checkout: there is nothing to merge, and the
    // checkout is only cleaned up.
    removeWorktreeForce(git, isolation.repositoryRoot, isolation.worktreePath)
    pruneWorktrees(git, isolation.repositoryRoot)
    return {
      ...isolation,
      merge: { status: 'skipped', message: 'the run never started in the isolated checkout, so there was nothing to merge' },
    }
  }
  if (options.discard === true) {
    // The kind of this card forbids the merge: its work was never meant to
    // reach the base branch. Nothing of it is committed: the work is thrown
    // away, and the branch and the checkout go with it.
    const deleted = deleteCardBranch(git, isolation)
    return {
      ...isolation,
      merge: {
        status: 'discarded',
        message: deleted
          ? `the work of this card was thrown away instead of being merged into ${isolation.baseBranch}; the branch ${isolation.branch} and the checkout of the card are gone`
          : `the work of this card was thrown away instead of being merged into ${isolation.baseBranch}; the branch ${isolation.branch} could not be removed`,
      },
    }
  }
  const committed = commitAll(git, isolation.worktreePath, leftoverCommitMessageFor(cardId, title))
  const commitFailed = committed.committed !== true && committed.message !== 'nothing to commit'
  if (commitFailed) {
    return {
      ...isolation,
      merge: {
        status: 'failed',
        message: `the work left in the isolated checkout could not be committed: ${committed.message ?? 'unknown error'}`,
      },
    }
  }
  if (options.merge === false) {
    // The run did not succeed: its work stays on the card's branch, the base
    // branch is not touched, and the checkout stays where it is.
    return {
      ...isolation,
      merge: {
        status: 'skipped',
        message: `the run did not succeed, so the branch ${isolation.branch} was not merged back into ${isolation.baseBranch}`,
      },
    }
  }
  if (options.defer === true) {
    // The work is on the card's branch and the merge waits: the review has to
    // approve the work before it may reach the base branch.
    return {
      ...isolation,
      merge: {
        status: 'pending',
        message: `the merge of ${isolation.branch} into ${isolation.baseBranch} waits for the review of the work`,
      },
    }
  }
  return mergeCardBranch(git, isolation, { cardId, title })
}

/**
 * Merge the card's branch back into the base branch.
 *
 * The merge runs in a TEMPORARY checkout of the base branch and the branch
 * itself is moved with `git update-ref`: the operator's checkout is not read,
 * not written and not removed while the work of the card travels into the base
 * branch. A run that works in the operator's checkout at the same time — the
 * operator's own session, another card — therefore never sees its files
 * change under its feet.
 *
 * The checkout of the card is removed only when the merge concluded: a merged
 * branch and a branch with nothing to merge leave the checkout behind, and
 * every other outcome (a conflict, a refused merge, a failed one) keeps it,
 * because that is where a conflict can still be resolved and where the
 * operator looks at what the run produced.
 *
 * @param git - the git runner.
 * @param isolation - the isolation the run worked under.
 * @param options - the card and the title the merge message names.
 * @returns the isolation with the outcome of the merge.
 */
export function mergeCardBranch(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string; title: string },
): CardIsolation {
  const worktreePath = temporaryCheckoutPathFor(isolation.repositoryRoot, `merge-${options.cardId}`)
  clearStaleCheckout(git, isolation.repositoryRoot, worktreePath)
  const attempt = mergeBranchInto(git, {
    repositoryRoot: isolation.repositoryRoot,
    branch: isolation.branch,
    baseBranch: isolation.baseBranch,
    message: mergeMessageFor(options.cardId, options.title, isolation.branch, isolation.baseBranch),
    worktreePath,
  })
  const outcome: BranchMergeOutcome = {
    status: attempt.status,
    ...(attempt.commit === undefined ? {} : { commit: attempt.commit }),
    ...(attempt.conflicts === undefined ? {} : { conflicts: attempt.conflicts }),
    ...(attempt.message === undefined ? {} : { message: attempt.message }),
  }
  if (attempt.status === 'merged' || attempt.status === 'no-changes') {
    removeWorktreeForce(git, isolation.repositoryRoot, isolation.worktreePath)
    pruneWorktrees(git, isolation.repositoryRoot)
  }
  return { ...isolation, merge: outcome }
}

/**
 * Prepare the resolution of a conflicted merge.
 *
 * The direction of the merge is reversed here: the base branch is merged INTO
 * the card's branch, inside the card's own checkout. The model cannot write
 * into the operator's checkout, so this is the only place a conflict can be
 * resolved at all. A merge that conflicts is LEFT in place — the files carry
 * the conflict markers the model has to read — and a merge that comes out
 * clean means there is nothing to resolve.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose merge conflicted.
 * @param options - the card and the title the merge message names.
 * @returns what the reverse merge produced.
 */
export function prepareConflictResolution(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string; title: string },
): { state: 'ready' | 'conflicted' | 'failed'; conflicts?: string[]; message?: string } {
  const attempt = mergeIntoCheckout(git, {
    cwd: isolation.worktreePath,
    branch: isolation.baseBranch,
    message: `Merge branch '${isolation.baseBranch}' into ${isolation.branch}\n\nTask card: ${options.cardId} ${options.title}`,
  })
  if (attempt.status === 'merged') return { state: 'ready' }
  if (attempt.status === 'conflict') {
    return {
      state: 'conflicted',
      ...(attempt.conflicts === undefined ? {} : { conflicts: attempt.conflicts }),
      ...(attempt.message === undefined ? {} : { message: attempt.message }),
    }
  }
  return { state: 'failed', ...(attempt.message === undefined ? {} : { message: attempt.message }) }
}

/**
 * Finish the resolution of a conflicted merge: commit what the model resolved
 * and merge the card's branch back into the base branch.
 *
 * The commit is the safety net: a model that resolved the conflict but did not
 * commit it still gets its work into the branch, and a model that resolved
 * nothing leaves the merge in progress, which is reported as an unresolved
 * conflict instead of being merged through.
 *
 * @param git - the git runner.
 * @param isolation - the isolation the conflict was resolved in.
 * @param options - the card and the title the merge message names.
 * @returns the isolation with the outcome of the merge.
 */
export function finishConflictResolution(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string; title: string },
): CardIsolation {
  const committed = commitAll(git, isolation.worktreePath, leftoverCommitMessageFor(options.cardId, options.title))
  if (committed.committed !== true && committed.message !== 'nothing to commit') {
    return {
      ...isolation,
      merge: {
        status: 'conflict',
        ...(isolation.merge.conflicts === undefined ? {} : { conflicts: isolation.merge.conflicts }),
        message: `the conflict could not be resolved and committed: ${committed.message ?? 'unknown error'}`,
      },
    }
  }
  return mergeCardBranch(git, isolation, options)
}

/**
 * Abort the merge that is in progress in the card's own checkout.
 *
 * A resolution that did not succeed leaves the conflict markers in the files.
 * Aborting the merge takes them out again, so the checkout is a working copy
 * the operator can look at and the next run of the card starts from the
 * branch's own state. The card's branch keeps every commit the model made.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose checkout is cleaned up.
 */
export function abortCardMerge(git: GitRunner, isolation: CardIsolation): void {
  abortMerge(git, isolation.worktreePath)
}

/**
 * Close the checkout of a card, whatever the state of its branch.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose checkout is closed.
 */
export function removeCardCheckout(git: GitRunner, isolation: CardIsolation): void {
  removeWorktreeForce(git, isolation.repositoryRoot, isolation.worktreePath)
  pruneWorktrees(git, isolation.repositoryRoot)
}

/**
 * Delete the branch of a card that is done.
 *
 * The branch is the card's own work, and it lives until the card is done:
 * a card that failed, that is waiting for a review, or whose merge conflicted
 * keeps its branch, so nothing the run produced is ever thrown away by the
 * board. A card that reached `done` has its work in the base branch, and its
 * branch is then removed.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose branch is deleted.
 * @returns whether the branch is gone.
 */
export function deleteCardBranch(git: GitRunner, isolation: CardIsolation): boolean {
  removeCardCheckout(git, isolation)
  const deleted = deleteBranch(git, isolation.repositoryRoot, isolation.branch)
  return deleted.code === 0
}

/**
 * The message the rollback commit of a failed project test carries.
 *
 * @param cardId - the card whose merge is rolled back.
 * @param title - the card's title.
 * @param mergeCommit - the commit the merge produced.
 * @returns the commit message.
 */
export function revertCommitMessageFor(cardId: string, title: string, mergeCommit: string): string {
  return `tasks-flow: roll back the merge of card ${cardId} (${title})\n\nThe project test failed after commit ${mergeCommit} was merged in, so the tree is brought back to the state it had before that merge. The merge stays in the history; the card's branch is untouched.`
}

/**
 * Roll the merge of a card back after the project test failed.
 *
 * The rollback is the board's own work and it happens in a TEMPORARY checkout
 * of the base branch: the tree is brought back there, the revert commit is
 * written there, and the base branch is then moved onto that commit with
 * `git update-ref`. The operator's checkout is not touched by any of it.
 *
 * It is a REVERT COMMIT and not a reset: the merge stays in the history, the
 * card's branch stays where it is, and the base branch is one commit further
 * along with the tree it had before the merge.
 *
 * The rollback is refused when the project moved on since the merge: the board
 * only touches a project that still stands exactly where the merge left it,
 * because a rollback over somebody else's later commit would throw their work
 * away as well.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose merge is rolled back.
 * @param options - the card and the title the message names.
 * @returns what the board did.
 */
export function revertCardMerge(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string; title: string },
): RevertOutcome {
  const mergeCommit = isolation.merge.commit
  if (mergeCommit === undefined || mergeCommit.trim() === '') {
    return {
      status: 'not-needed',
      message: 'the card was merged without a merge commit, so there is nothing to roll back',
    }
  }
  const baseCommit = commitOfRef(git, isolation.repositoryRoot, isolation.baseBranch)
  if (baseCommit === undefined) {
    return {
      status: 'refused',
      message: `the branch ${isolation.baseBranch} does not exist, so the merge could not be rolled back`,
    }
  }
  if (baseCommit !== mergeCommit) {
    return {
      status: 'refused',
      message: `the project moved on since the merge: ${isolation.baseBranch} is at ${baseCommit}, but the merge was ${mergeCommit}`,
    }
  }
  const worktreePath = temporaryCheckoutPathFor(isolation.repositoryRoot, `revert-${options.cardId}`)
  clearStaleCheckout(git, isolation.repositoryRoot, worktreePath)
  const added = addDetachedWorktree(git, {
    repositoryRoot: isolation.repositoryRoot,
    path: worktreePath,
    commit: mergeCommit,
  })
  if (added.code !== 0) {
    return {
      status: 'refused',
      message: `the temporary checkout for the rollback could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }
  try {
    const attempt = revertMergeInCheckout(git, {
      cwd: worktreePath,
      mergeCommit,
      message: revertCommitMessageFor(options.cardId, options.title, mergeCommit),
    })
    if (attempt.status !== 'reverted' || attempt.commit === undefined) {
      return {
        status: 'refused',
        ...(attempt.message === undefined ? {} : { message: attempt.message }),
      }
    }
    const moved = updateRef(
      git,
      isolation.repositoryRoot,
      `refs/heads/${isolation.baseBranch}`,
      attempt.commit,
      mergeCommit,
    )
    if (moved.code !== 0) {
      return {
        status: 'refused',
        message: `the branch ${isolation.baseBranch} could not be moved to the rollback commit: ${moved.stderr.trim() || moved.stdout.trim()}`,
      }
    }
    return {
      status: 'reverted',
      commit: attempt.commit,
      ...(attempt.message === undefined ? {} : { message: attempt.message }),
    }
  } finally {
    removeWorktreeForce(git, isolation.repositoryRoot, worktreePath)
    pruneWorktrees(git, isolation.repositoryRoot)
  }
}

/**
 * The path of the temporary checkout a tester works in.
 *
 * @param repositoryRoot - the repository the checkout is made from.
 * @param cardId - the card the checkout belongs to.
 * @returns the absolute path of the checkout.
 */
export function verificationCheckoutPathFor(repositoryRoot: string, cardId: string): string {
  return temporaryCheckoutPathFor(repositoryRoot, `test-${cardId}`)
}

/**
 * The path of the temporary checkout a tester works in, for a card that ran
 * without isolation.
 *
 * @param repositoryRoot - the repository the workspace belongs to.
 * @param cardId - the card the checkout belongs to.
 * @returns the absolute path of the checkout.
 */
export function workspaceVerificationCheckoutPathFor(repositoryRoot: string, cardId: string): string {
  return temporaryCheckoutPathFor(repositoryRoot, `test-${cardId}`)
}

/**
 * Open the temporary checkout a tester of a card WITHOUT isolation works in.
 *
 * A card without isolation worked in the operator's own checkout, so its work
 * is already committed there. The tester still judges the project with that
 * work in it — but in a checkout of its own: the gates of a project write
 * build artifacts, and a tester that worked in the operator's checkout would
 * write them into the files the operator is looking at.
 *
 * The checkout is a detached worktree at the commit the workspace holds, so it
 * carries the card's work with it.
 *
 * @param git - the git runner.
 * @param workspacePath - the workspace the card worked in.
 * @param options - the card the checkout belongs to.
 * @returns the path of the checkout, or why there is none.
 */
export function createWorkspaceVerificationCheckout(
  git: GitRunner,
  workspacePath: string,
  options: { cardId: string },
): { path: string } | { error: string } {
  const repositoryRoot = repositoryRootOf(git, workspacePath)
  if (repositoryRoot === undefined) {
    return { error: 'the card\'s workspace is not a git repository, so the project could not be checked out for the test' }
  }
  const commit = headCommitOf(git, workspacePath)
  if (commit === undefined) {
    return { error: 'the card\'s workspace has no commit to check out for the test' }
  }
  const path = workspaceVerificationCheckoutPathFor(repositoryRoot, options.cardId)
  clearStaleCheckout(git, repositoryRoot, path)
  const added = addDetachedWorktree(git, { repositoryRoot, path, commit })
  if (added.code !== 0) {
    return {
      error: `the temporary checkout of the card's workspace could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }
  return { path }
}

/**
 * Open the temporary checkout a tester works in.
 *
 * The tester judges the PROJECT after the merge, so it needs a checkout that
 * holds the base branch with the merged work in it — but not the operator's
 * checkout: the gates of a project write build artifacts, and a tester that
 * worked in the operator's checkout would write them into the files the
 * operator is looking at.
 *
 * The checkout is a detached worktree at the tip of the base branch, and it
 * lives only as long as the test does.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose merge is being tested.
 * @param options - the card the checkout belongs to.
 * @returns the path of the checkout, or why there is none.
 */
export function createVerificationCheckout(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string },
): { path: string } | { error: string } {
  const baseCommit = commitOfRef(git, isolation.repositoryRoot, isolation.baseBranch)
  if (baseCommit === undefined) {
    return { error: `the branch ${isolation.baseBranch} does not exist, so the project could not be checked out for the test` }
  }
  const path = verificationCheckoutPathFor(isolation.repositoryRoot, options.cardId)
  clearStaleCheckout(git, isolation.repositoryRoot, path)
  const added = addDetachedWorktree(git, {
    repositoryRoot: isolation.repositoryRoot,
    path,
    commit: baseCommit,
  })
  if (added.code !== 0) {
    return {
      error: `the temporary checkout of ${isolation.baseBranch} could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }
  return { path }
}

/**
 * Open the temporary checkout the board tests an ISOLATED card in.
 *
 * The checkout holds the TIP of the card's own branch: the test judges the
 * work of the card as it stands, before that work is merged anywhere. The
 * branch itself is checked out in the card's own checkout, so this checkout is
 * detached at the commit the branch points at — the same tree, without asking
 * git for a second checkout of one branch.
 *
 * The checkout lives inside the repository, so the test sees the project's own
 * `node_modules`, and it lives only as long as the test does.
 *
 * @param git - the git runner.
 * @param isolation - the isolation of the card under test.
 * @param options - the card the checkout belongs to.
 * @returns the path of the checkout and the commit it holds, or why there is none.
 */
export function createCardTestCheckout(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string },
): { path: string; commit: string; repositoryRoot: string } | { error: string } {
  const commit = commitOfRef(git, isolation.repositoryRoot, isolation.branch)
  if (commit === undefined) {
    return { error: `the branch ${isolation.branch} does not exist, so the card could not be checked out for the test` }
  }
  const path = verificationCheckoutPathFor(isolation.repositoryRoot, options.cardId)
  clearStaleCheckout(git, isolation.repositoryRoot, path)
  const added = addDetachedWorktree(git, { repositoryRoot: isolation.repositoryRoot, path, commit })
  if (added.code !== 0) {
    return {
      error: `the temporary checkout of ${isolation.branch} could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }
  return { path, commit, repositoryRoot: isolation.repositoryRoot }
}


/**
 * Open the temporary checkout the board tests a card WITHOUT isolation in.
 *
 * Such a card worked in the operator's own checkout, so its work already
 * stands there: the test runs on the HEAD of that working copy, in a checkout
 * of its own, so the build artifacts the test writes never land in the files
 * the operator is looking at.
 *
 * @param git - the git runner.
 * @param workspacePath - the workspace the card worked in.
 * @param options - the card the checkout belongs to.
 * @returns the path of the checkout and the commit it holds, or why there is none.
 */
export function createWorkspaceTestCheckout(
  git: GitRunner,
  workspacePath: string,
  options: { cardId: string },
): { path: string; commit: string; repositoryRoot: string } | { error: string } {
  const repositoryRoot = repositoryRootOf(git, workspacePath)
  if (repositoryRoot === undefined) {
    return { error: 'the card\'s workspace is not a git repository, so the project could not be checked out for the test' }
  }
  const commit = headCommitOf(git, workspacePath)
  if (commit === undefined) {
    return { error: 'the card\'s workspace has no commit to check out for the test' }
  }
  const path = workspaceVerificationCheckoutPathFor(repositoryRoot, options.cardId)
  clearStaleCheckout(git, repositoryRoot, path)
  const added = addDetachedWorktree(git, { repositoryRoot, path, commit })
  if (added.code !== 0) {
    return {
      error: `the temporary checkout of the card's workspace could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }
  return { path, commit, repositoryRoot }
}


/**
 * Close the temporary checkout a tester worked in.
 *
 * @param git - the git runner.
 * @param isolation - the isolation whose checkout is closed.
 * @param options - the card the checkout belongs to.
 */
export function removeVerificationCheckout(
  git: GitRunner,
  isolation: CardIsolation,
  options: { cardId: string },
): void {
  const path = verificationCheckoutPathFor(isolation.repositoryRoot, options.cardId)
  if (worktreeExists(git, isolation.repositoryRoot, path)) {
    removeWorktreeForce(git, isolation.repositoryRoot, path)
  }
  pruneWorktrees(git, isolation.repositoryRoot)
  if (!existsSync(path)) return
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    // A directory that cannot be removed is reported by git itself: the
    // checkout stays registered until the next prune.
  }
}

/**
 * Close the temporary checkout a board test ran in.
 *
 * The test checkout lives only as long as the test does: it is removed right
 * after the script ended, whatever the script ended with.
 *
 * @param git - the git runner.
 * @param repositoryRoot - the repository the checkout belongs to.
 * @param path - the path of the checkout.
 */
export function removeTestCheckout(git: GitRunner, repositoryRoot: string, path: string): void {
  if (worktreeExists(git, repositoryRoot, path)) {
    removeWorktreeForce(git, repositoryRoot, path)
  }
  pruneWorktrees(git, repositoryRoot)
  if (!existsSync(path)) return
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    // A directory that cannot be removed is reported by git itself: the
    // checkout stays registered until the next prune.
  }
}
