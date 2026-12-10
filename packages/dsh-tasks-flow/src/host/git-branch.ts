/**
 * Git plumbing for the branch-isolation feature.
 *
 * The board develops a card in an isolated checkout (a `git worktree`) on its
 * own branch, and merges that branch back into the main branch after the run.
 * This module is the git half of that feature: it only speaks to git, it never
 * decides policy on its own, and it never throws.
 *
 * Two properties matter more than anything else here:
 *
 * - Every command is spawned with an argv array. There is never a shell, so a
 *   branch name, a path or a commit message can never be interpreted as
 *   shell syntax.
 * - The runner runs OUTSIDE any session sandbox (it is the host process), so
 *   it can write into the repository's `.git` directory. To keep that power
 *   predictable, the inherited git environment selectors are cleared, prompts
 *   are disabled, repository hooks and the fsmonitor are switched off, and
 *   every command is bounded by a timeout. A failing command is a RESULT, not
 *   an exception: the caller decides what a failure means.
 */
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

/** The default bound for one git command. */
export const DEFAULT_GIT_TIMEOUT_MS = 60_000

/**
 * Environment variables that point git at a specific repository, index,
 * object store or configuration. They are cleared before every run: the host
 * process may itself have been started inside some other checkout, and a
 * leaked `GIT_DIR` would silently redirect every command below.
 */
const CLEARED_GIT_ENV_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_CEILING_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE',
  'GIT_ATTR_SOURCE',
] as const

/** The result of one git command. */
export interface GitResult {
  /** Process exit code; 128 when git could not be started at all. */
  code: number
  stdout: string
  stderr: string
}

/** Runs one git command in one directory. */
export type GitRunner = (cwd: string, args: readonly string[]) => GitResult

/** The shape of the failure `execFileSync` throws. */
interface ExecFailure {
  status?: number | null
  stdout?: string | Buffer
  stderr?: string | Buffer
  message?: string
}

/** Turns whatever a child process produced into text. */
function toText(value: string | Buffer | undefined): string {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : value.toString('utf8')
}

/** Creates the runner the host uses. */
export function createGitRunner(options?: { gitCommand?: string; timeoutMs?: number }): GitRunner {
  const gitCommand = options?.gitCommand ?? 'git'
  const timeoutMs = options?.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const name of CLEARED_GIT_ENV_VARS) delete env[name]
  env.GIT_TERMINAL_PROMPT = '0'
  return (cwd: string, args: readonly string[]): GitResult => {
    const argv = ['-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', ...args]
    try {
      const stdout = execFileSync(gitCommand, argv, {
        cwd,
        env,
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return { code: 0, stdout, stderr: '' }
    } catch (error) {
      const failure = error as ExecFailure
      const code = typeof failure.status === 'number' ? failure.status : 128
      const stdout = toText(failure.stdout)
      let stderr = toText(failure.stderr)
      if (stderr.length === 0 && code === 128) stderr = failure.message ?? 'git could not be started'
      return { code, stdout, stderr }
    }
  }
}

/** The first line of a successful command, trimmed. */
function firstLine(result: GitResult): string | undefined {
  if (result.code !== 0) return undefined
  const line = result.stdout.trim()
  return line.length > 0 ? line : undefined
}

/** The repository root of the checkout `cwd` belongs to, or undefined when it is not in a repository. */
export function repositoryRootOf(git: GitRunner, cwd: string): string | undefined {
  return firstLine(git(cwd, ['rev-parse', '--show-toplevel']))
}

/**
 * The branch checked out at `cwd`, or undefined when HEAD is detached or the
 * directory is not a repository.
 *
 * `symbolic-ref` is asked, not `rev-parse --abbrev-ref HEAD`: a branch that
 * has no commit yet is still the branch that is checked out, and only
 * `symbolic-ref` names it.
 */
export function currentBranchOf(git: GitRunner, cwd: string): string | undefined {
  return firstLine(git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']))
}

/** The commit HEAD points at, or undefined. */
export function headCommitOf(git: GitRunner, cwd: string): string | undefined {
  return firstLine(git(cwd, ['rev-parse', 'HEAD']))
}

/** Whether `cwd` has no staged and no unstaged change. */
export function isCleanCheckout(git: GitRunner, cwd: string): boolean {
  const result = git(cwd, ['status', '--porcelain'])
  if (result.code !== 0) return false
  return result.stdout.trim().length === 0
}

/** Whether a local branch of that name exists. */
export function branchExists(git: GitRunner, cwd: string, branch: string): boolean {
  if (branch.trim().length === 0) return false
  return git(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).code === 0
}

/** Removes the quotes git puts around a path that needs them. */
function unquotePath(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string
    } catch {
      return value.slice(1, -1)
    }
  }
  return value
}

/** The paths git reports for the worktrees of a repository. */
function worktreePaths(git: GitRunner, repositoryRoot: string): string[] {
  const result = git(repositoryRoot, ['worktree', 'list', '--porcelain'])
  if (result.code !== 0) return []
  const paths: string[] = []
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.startsWith('worktree ')) continue
    paths.push(unquotePath(line.slice('worktree '.length).trim()))
  }
  return paths
}

/** Compares two paths the way the platform does. */
function samePath(left: string, right: string): boolean {
  const a = resolve(left)
  const b = resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** Whether a worktree registered at `path` exists for the repository at `repositoryRoot`. */
export function worktreeExists(git: GitRunner, repositoryRoot: string, path: string): boolean {
  return worktreePaths(git, repositoryRoot).some((entry) => samePath(entry, path))
}

/** Creates a worktree at `path` with a new branch `branch` starting at `baseCommit`. */
export function addWorktree(
  git: GitRunner,
  options: { repositoryRoot: string; path: string; branch: string; baseCommit: string },
): GitResult {
  return git(options.repositoryRoot, ['worktree', 'add', '-b', options.branch, options.path, options.baseCommit])
}

/**
 * Creates a worktree at `path` that checks out `commit` in a DETACHED HEAD
 * state.
 *
 * A detached worktree is what the board uses for the work it does in the
 * operator's repository but not in the operator's checkout: the merge of a card
 * branch back, the rollback of that merge and the checkout a tester works in.
 * The branch itself is never checked out there — it usually IS checked out in
 * the operator's own checkout, and git refuses to check one branch out twice.
 *
 * @param git - the git runner.
 * @param options - the repository, the path of the checkout and the commit it
 * starts at.
 * @returns the result of the command that created the checkout.
 */
export function addDetachedWorktree(
  git: GitRunner,
  options: { repositoryRoot: string; path: string; commit: string },
): GitResult {
  return git(options.repositoryRoot, ['worktree', 'add', '--detach', options.path, options.commit])
}

/**
 * Creates a worktree at `path` that checks out the EXISTING branch `branch`.
 *
 * The branch is not created and not moved: the worktree continues the branch
 * where it stands, which is what a card whose previous run left the branch
 * unmerged needs.
 */
export function attachWorktree(
  git: GitRunner,
  options: { repositoryRoot: string; path: string; branch: string },
): GitResult {
  return git(options.repositoryRoot, ['worktree', 'add', options.path, options.branch])
}

/** Removes the worktree at `path` (force is NOT used). */
export function removeWorktree(git: GitRunner, repositoryRoot: string, path: string): GitResult {
  return git(repositoryRoot, ['worktree', 'remove', path])
}

/**
 * Removes the worktree at `path` even when it carries modifications.
 *
 * A worktree the board cleans up after a run may still hold files the run
 * wrote; the board has already committed what was worth keeping, so the
 * checkout itself may go.
 */
export function removeWorktreeForce(git: GitRunner, repositoryRoot: string, path: string): GitResult {
  return git(repositoryRoot, ['worktree', 'remove', '--force', path])
}

/** Drops the administrative records of worktrees whose directory is gone. */
export function pruneWorktrees(git: GitRunner, repositoryRoot: string): GitResult {
  return git(repositoryRoot, ['worktree', 'prune'])
}

/**
 * Whether every commit of `branch` is already contained in `base`.
 *
 * A branch that is contained in the base carries nothing that still has to be
 * merged, so a card that runs again may start over from the base branch
 * instead of continuing on a branch whose work is already in.
 */
export function branchIsMergedInto(git: GitRunner, cwd: string, branch: string, base: string): boolean {
  return git(cwd, ['merge-base', '--is-ancestor', branch, base]).code === 0
}

/** Points `branch` at `commit` (the branch must not be checked out anywhere). */
export function resetBranchTo(git: GitRunner, cwd: string, branch: string, commit: string): GitResult {
  return git(cwd, ['branch', '-f', branch, commit])
}

/**
 * Moves a ref to a commit.
 *
 * `update-ref` is the only way to move a branch that IS checked out somewhere:
 * `git branch -f` refuses it, and the board moves the base branch while the
 * operator's own checkout sits on it. The move itself touches no file: the
 * working tree of the checkout that holds the branch stays exactly as it was,
 * and only the branch moves on.
 *
 * The old value is passed along when the caller knows it: git then refuses the
 * move if somebody moved the ref in the meantime, so two cards that merge at
 * the same time cannot overwrite each other.
 *
 * @param git - the git runner.
 * @param cwd - the directory the command runs in.
 * @param ref - the full ref to move, e.g. `refs/heads/main`.
 * @param newCommit - the commit the ref points at afterwards.
 * @param oldCommit - the commit the ref is expected to point at right now.
 * @returns the result of the command that moved the ref.
 */
export function updateRef(
  git: GitRunner,
  cwd: string,
  ref: string,
  newCommit: string,
  oldCommit?: string,
): GitResult {
  const args = ['update-ref', ref, newCommit]
  if (oldCommit !== undefined) args.push(oldCommit)
  return git(cwd, args)
}

/**
 * Brings the INDEX of a checkout in line with a commit, leaving its files
 * alone.
 *
 * A branch that moved on leaves the checkout that holds it with an index that
 * belongs to the old commit: git then reports changes that were staged by
 * nobody. The index is brought along with the branch, so the checkout reports
 * the truth — the files on disk differ from the branch, and nothing is staged.
 *
 * @param git - the git runner.
 * @param cwd - the checkout whose index is aligned.
 * @param commit - the commit the index is aligned with.
 * @returns the result of the command that aligned the index.
 */
export function alignIndexWith(git: GitRunner, cwd: string, commit: string): GitResult {
  return git(cwd, ['read-tree', '--reset', commit])
}

/** Whether a merge is in progress in the checkout at `cwd`. */
export function mergeInProgress(git: GitRunner, cwd: string): boolean {
  return git(cwd, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).code === 0
}

/**
 * Deletes a local branch.
 *
 * The safe form is tried first: a branch git considers merged goes away with
 * it, and a branch that still carries unmerged work is only removed by the
 * forced form. The forced form is the board's own decision — it deletes a
 * card's branch when the card is done — so the caller states that intent by
 * calling this function at all.
 *
 * @param cwd - the checkout the branch belongs to.
 * @param branch - the branch to delete.
 * @returns the result of the command that removed the branch.
 */
export function deleteBranch(git: GitRunner, cwd: string, branch: string): GitResult {
  const safe = git(cwd, ['branch', '-d', branch])
  if (safe.code === 0) return safe
  return git(cwd, ['branch', '-D', branch])
}

/**
 * Aborts a merge that is in progress in the checkout at `cwd`.
 *
 * @param cwd - the checkout the merge runs in.
 * @returns the result of the abort.
 */
export function abortMerge(git: GitRunner, cwd: string): GitResult {
  return git(cwd, ['merge', '--abort'])
}

/** The commit a ref points at, or undefined when the ref does not exist. */
export function commitOfRef(git: GitRunner, cwd: string, ref: string): string | undefined {
  return firstLine(git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]))
}

/** Stages everything and commits it in `cwd`; reports whether a commit was created. */
export function commitAll(
  git: GitRunner,
  cwd: string,
  message: string,
): { committed: boolean; commit?: string; message?: string } {
  const added = git(cwd, ['add', '-A'])
  if (added.code !== 0) {
    return { committed: false, message: added.stderr.trim() || 'git add failed' }
  }
  const staged = git(cwd, ['diff', '--cached', '--name-only'])
  if (staged.code !== 0) {
    return { committed: false, message: staged.stderr.trim() || 'git diff --cached failed' }
  }
  if (staged.stdout.trim().length === 0) {
    return { committed: false, message: 'nothing to commit' }
  }
  const committed = git(cwd, ['commit', '-m', message])
  if (committed.code !== 0) {
    return { committed: false, message: committed.stderr.trim() || 'git commit failed' }
  }
  const commit = headCommitOf(git, cwd)
  return commit === undefined
    ? { committed: true, message: committed.stdout.trim() }
    : { committed: true, commit }
}

/** What a rollback of a merge produced. */
export interface RevertAttempt {
  /**
   * - `reverted` — the tree was brought back and a revert commit was written.
   * - `refused` — the board did not touch the project: it had moved on since
   *   the merge, or it carried uncommitted changes.
   * - `failed` — the rollback itself did not go through.
   */
  status: 'reverted' | 'refused' | 'failed'
  /** The commit the rollback produced, when it produced one. */
  commit?: string
  /** Why the rollback was refused or failed, in one line. */
  message?: string
}

/**
 * Roll a merge back with a REVERT COMMIT, inside the checkout at `cwd`.
 *
 * The tree of the checkout is brought back to the tree the first parent of the
 * merge carried, and that tree is committed ON TOP of the merge. The merge
 * itself stays in the history: the rollback is a fact about what happened, not
 * an erasure of it, and the person who reads the card afterwards sees both the
 * merge and the rollback that undid it.
 *
 * This is deliberately NOT `reset --hard`: a reset would move the branch and
 * lose the merge, and the card's branch would then be the only place the
 * merged work still existed. A revert keeps the merge, keeps the card's branch
 * untouched and leaves the base branch one commit further along.
 *
 * The rollback only happens when the checkout still stands exactly where the
 * merge left it: `HEAD` must be the merge commit itself. Somebody else may
 * have committed into it since, and a rollback then would throw away their work
 * as well — so the board refuses and says so instead.
 *
 * @param git - the git runner.
 * @param options - the checkout, the merge commit and the message of the
 * revert commit.
 * @returns what the rollback produced.
 */
export function revertMergeInCheckout(
  git: GitRunner,
  options: { cwd: string; mergeCommit: string; message: string },
): RevertAttempt {
  const { cwd, mergeCommit, message } = options
  const head = headCommitOf(git, cwd)
  if (head === undefined) {
    return { status: 'failed', message: 'the checkout holds no commit, so there is nothing to roll back' }
  }
  if (head !== mergeCommit) {
    return {
      status: 'refused',
      message: `the checkout moved on since the merge: HEAD is ${head}, but the merge was ${mergeCommit}`,
    }
  }
  if (!isCleanCheckout(git, cwd)) {
    return {
      status: 'refused',
      message: 'the working tree of the checkout has uncommitted changes, so the board did not touch it',
    }
  }
  const parent = commitOfRef(git, cwd, `${mergeCommit}^`)
  if (parent === undefined) {
    return { status: 'failed', message: `the first parent of the merge commit ${mergeCommit} could not be read` }
  }
  const read = git(cwd, ['read-tree', '--reset', '-u', parent])
  if (read.code !== 0) {
    return {
      status: 'failed',
      message: `the tree of the checkout could not be brought back to ${parent}: ${read.stderr.trim() || read.stdout.trim()}`,
    }
  }
  const committed = git(cwd, ['commit', '--allow-empty', '-m', message])
  if (committed.code !== 0) {
    return {
      status: 'failed',
      message: `the rollback could not be committed: ${committed.stderr.trim() || committed.stdout.trim()}`,
    }
  }
  const commit = headCommitOf(git, cwd)
  return commit === undefined
    ? { status: 'reverted', message: committed.stdout.trim() }
    : { status: 'reverted', commit }
}

/** The commits `head` has that `base` does not, newest first; empty when there are none. */
export function commitsSince(git: GitRunner, cwd: string, base: string, head: string): string[] {
  const result = git(cwd, ['log', '--format=%H', `${base}..${head}`])
  if (result.code !== 0) return []
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** What a merge attempt produced. */
export interface MergeAttempt {
  status: 'merged' | 'no-changes' | 'conflict' | 'skipped' | 'failed'
  commit?: string
  conflicts?: string[]
  message?: string
}

/** The files git reports as still conflicted in a checkout. */
function conflictedFiles(git: GitRunner, cwd: string): string[] {
  const result = git(cwd, ['diff', '--name-only', '--diff-filter=U'])
  if (result.code !== 0) return []
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/**
 * Merges `branch` into `baseBranch` WITHOUT touching the operator's checkout.
 *
 * The merge runs in a TEMPORARY worktree of the base branch: a checkout of its
 * own, created for this one merge and removed again right after. The branch
 * itself is then moved with `git update-ref`, which changes a ref and nothing
 * else — no file of the operator's checkout is read, written or removed while
 * the work of a card is merged back.
 *
 * That is the whole point of the arrangement: a run that works in the
 * operator's checkout at the same time (another card, the operator's own
 * session) must not see the files of its checkout change under its feet.
 *
 * The attempt never throws: it reports what happened. A repository that is not
 * a repository and a branch that does not exist are refusals (`skipped`), a
 * branch with nothing new is `no-changes`, a merge that collides is `conflict`
 * (the collision is undone inside the temporary worktree and the base branch
 * stays exactly where it was), and any other failure is `failed`.
 *
 * @param git - the git runner.
 * @param options - the repository, the branch to merge, the branch to merge it
 * into, the message of the merge commit and the path of the temporary
 * checkout the merge runs in.
 * @returns what the merge produced.
 */
export function mergeBranchInto(
  git: GitRunner,
  options: {
    repositoryRoot: string
    branch: string
    baseBranch: string
    message: string
    worktreePath: string
  },
): MergeAttempt {
  const { repositoryRoot, branch, baseBranch, message, worktreePath } = options

  const root = repositoryRootOf(git, repositoryRoot)
  if (root === undefined) {
    return {
      status: 'skipped',
      message: `merge skipped: ${repositoryRoot} is not a git repository (no branch ${baseBranch} could be merged into)`,
    }
  }

  const baseCommit = commitOfRef(git, repositoryRoot, baseBranch)
  if (baseCommit === undefined) {
    return { status: 'skipped', message: `merge skipped: branch ${baseBranch} does not exist` }
  }

  if (!branchExists(git, repositoryRoot, branch)) {
    return { status: 'skipped', message: `merge skipped: branch ${branch} does not exist` }
  }

  const pending = commitsSince(git, repositoryRoot, baseBranch, branch)
  if (pending.length === 0) {
    return {
      status: 'no-changes',
      message: `branch ${branch} has no commit that ${baseBranch} does not have`,
    }
  }

  const added = addDetachedWorktree(git, { repositoryRoot, path: worktreePath, commit: baseCommit })
  if (added.code !== 0) {
    return {
      status: 'failed',
      message: `the temporary checkout of ${baseBranch} could not be created: ${added.stderr.trim() || added.stdout.trim()}`,
    }
  }

  try {
    const attempt = mergeIntoCheckout(git, { cwd: worktreePath, branch, message })
    if (attempt.status === 'conflict') {
      const abort = abortMerge(git, worktreePath)
      const detail = abort.code === 0
        ? ''
        : `; the abort failed: ${abort.stderr.trim() || 'git merge --abort failed'}`
      return {
        status: 'conflict',
        ...(attempt.conflicts === undefined ? {} : { conflicts: attempt.conflicts }),
        message: `merge of ${branch} into ${baseBranch} conflicted and was aborted${detail}`,
      }
    }
    if (attempt.status !== 'merged') {
      return attempt
    }
    const commit = headCommitOf(git, worktreePath)
    if (commit === undefined) {
      return { status: 'failed', message: 'the temporary checkout holds no commit after the merge' }
    }
    // The state of the operator's checkout is read BEFORE the branch moves:
    // afterwards the checkout is no longer clean, and the index is aligned with
    // the branch only when there was nothing of the operator's own in it.
    const operatorOnBase = currentBranchOf(git, repositoryRoot) === baseBranch
    const operatorClean = operatorOnBase && isCleanCheckout(git, repositoryRoot)
    const operatorMerging = operatorOnBase && mergeInProgress(git, repositoryRoot)
    const moved = updateRef(git, repositoryRoot, `refs/heads/${baseBranch}`, commit, baseCommit)
    if (moved.code !== 0) {
      return {
        status: 'failed',
        message: `the branch ${baseBranch} could not be moved to the merge commit: ${moved.stderr.trim() || moved.stdout.trim()}`,
      }
    }
    if (operatorClean && !operatorMerging) {
      alignIndexWith(git, repositoryRoot, commit)
    }
    return { status: 'merged', commit, ...(attempt.message === undefined ? {} : { message: attempt.message }) }
  } finally {
    removeWorktreeForce(git, repositoryRoot, worktreePath)
    pruneWorktrees(git, repositoryRoot)
  }
}

/**
 * Merges `branch` into the checkout at `cwd`, keeping a conflicted merge in
 * place.
 *
 * This is the mirror image of {@link mergeBranchInto}: there the merge runs in
 * a temporary checkout of the base branch and a conflict is ABORTED, so the
 * base branch stays untouched. Here the merge runs in the card's own checkout
 * and a conflict is LEFT in place, because the conflict is what the model has
 * to resolve: the files carry the conflict markers, and the model reads and
 * rewrites them.
 *
 * @param git - the git runner.
 * @param options - the checkout to merge in, the branch to merge, and the
 * message of the merge commit.
 * @returns what the merge produced.
 */
export function mergeIntoCheckout(
  git: GitRunner,
  options: { cwd: string; branch: string; message: string },
): MergeAttempt {
  const { cwd, branch, message } = options
  const merge = git(cwd, ['merge', '--no-ff', '-m', message, branch])
  if (merge.code === 0) {
    const commit = headCommitOf(git, cwd)
    return commit === undefined
      ? { status: 'merged', message: merge.stdout.trim() }
      : { status: 'merged', commit }
  }
  const conflicts = conflictedFiles(git, cwd)
  if (conflicts.length > 0) {
    return {
      status: 'conflict',
      conflicts,
      message: `merge of ${branch} into the checkout conflicted and is left in place for resolution`,
    }
  }
  return { status: 'failed', message: merge.stderr.trim() || merge.stdout.trim() || 'git merge failed' }
}
