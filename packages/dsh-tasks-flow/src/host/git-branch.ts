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
 * Roll a merge back with a REVERT COMMIT.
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
 * The rollback only happens when the project still stands exactly where the
 * merge left it: `HEAD` must be the merge commit itself. Somebody else may
 * have committed into the project since, and a rollback then would throw away
 * their work as well — so the board refuses and says so instead.
 *
 * @param git - the git runner.
 * @param options - the checkout, the merge commit and the message of the
 * revert commit.
 * @returns what the rollback produced.
 */
export function revertMergeCommit(
  git: GitRunner,
  options: { repositoryRoot: string; mergeCommit: string; message: string },
): RevertAttempt {
  const { repositoryRoot, mergeCommit, message } = options
  const head = headCommitOf(git, repositoryRoot)
  if (head === undefined) {
    return { status: 'failed', message: 'the project checkout holds no commit, so there is nothing to roll back' }
  }
  if (head !== mergeCommit) {
    return {
      status: 'refused',
      message: `the project moved on since the merge: HEAD is ${head}, but the merge was ${mergeCommit}`,
    }
  }
  if (!isCleanCheckout(git, repositoryRoot)) {
    return {
      status: 'refused',
      message: 'the working tree of the project checkout has uncommitted changes, so the board did not touch it',
    }
  }
  const parent = commitOfRef(git, repositoryRoot, `${mergeCommit}^`)
  if (parent === undefined) {
    return { status: 'failed', message: `the first parent of the merge commit ${mergeCommit} could not be read` }
  }
  const read = git(repositoryRoot, ['read-tree', '--reset', '-u', parent])
  if (read.code !== 0) {
    return {
      status: 'failed',
      message: `the tree of the project could not be brought back to ${parent}: ${read.stderr.trim() || read.stdout.trim()}`,
    }
  }
  const committed = git(repositoryRoot, ['commit', '--allow-empty', '-m', message])
  if (committed.code !== 0) {
    return {
      status: 'failed',
      message: `the rollback could not be committed: ${committed.stderr.trim() || committed.stdout.trim()}`,
    }
  }
  const commit = headCommitOf(git, repositoryRoot)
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
 * Merges `branch` into `baseBranch` in the checkout at `repositoryRoot`.
 *
 * The attempt never throws: it reports what happened. A checkout that is not
 * on the base branch, a dirty working tree and a branch that does not exist
 * are all refusals (`skipped`), a branch with nothing new is `no-changes`, a
 * merge that collides is `conflict` (the checkout is left exactly as it was),
 * and any other failure is `failed`.
 */
export function mergeBranchInto(
  git: GitRunner,
  options: { repositoryRoot: string; branch: string; baseBranch: string; message: string },
): MergeAttempt {
  const { repositoryRoot, branch, baseBranch, message } = options

  const root = repositoryRootOf(git, repositoryRoot)
  if (root === undefined) {
    return {
      status: 'skipped',
      message: `merge skipped: ${repositoryRoot} is not a git repository (expected branch ${baseBranch}, no branch checked out)`,
    }
  }

  const current = currentBranchOf(git, repositoryRoot)
  if (current !== baseBranch) {
    const actual = current === undefined ? 'no branch checked out' : `branch ${current}`
    return {
      status: 'skipped',
      message: `merge skipped: expected branch ${baseBranch}, but the base checkout has ${actual}`,
    }
  }

  if (!isCleanCheckout(git, repositoryRoot)) {
    return {
      status: 'skipped',
      message: `merge skipped: the working tree of the base checkout has uncommitted changes`,
    }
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

  const merge = git(repositoryRoot, ['merge', '--no-ff', '-m', message, branch])
  if (merge.code === 0) {
    const commit = headCommitOf(git, repositoryRoot)
    return commit === undefined ? { status: 'merged', message: merge.stdout.trim() } : { status: 'merged', commit }
  }

  const conflicts = conflictedFiles(git, repositoryRoot)
  if (conflicts.length > 0) {
    const abort = git(repositoryRoot, ['merge', '--abort'])
    if (abort.code === 0) {
      return {
        status: 'conflict',
        conflicts,
        message: `merge of ${branch} into ${baseBranch} conflicted and was aborted`,
      }
    }
    return {
      status: 'conflict',
      conflicts,
      message: `merge of ${branch} into ${baseBranch} conflicted; the abort failed: ${abort.stderr.trim() || 'git merge --abort failed'}`,
    }
  }

  return { status: 'failed', message: merge.stderr.trim() || merge.stdout.trim() || 'git merge failed' }
}

/**
 * Merges `branch` into the checkout at `cwd`, keeping a conflicted merge in
 * place.
 *
 * This is the mirror image of {@link mergeBranchInto}: there the merge runs in
 * the operator's checkout and a conflict is ABORTED, so the base branch stays
 * untouched. Here the merge runs in the card's own checkout and a conflict is
 * LEFT in place, because the conflict is what the model has to resolve: the
 * files carry the conflict markers, and the model reads and rewrites them.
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
