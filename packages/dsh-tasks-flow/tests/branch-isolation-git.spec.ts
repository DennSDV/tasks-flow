import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addWorktree,
  branchExists,
  commitAll,
  commitsSince,
  createGitRunner,
  currentBranchOf,
  headCommitOf,
  isCleanCheckout,
  mergeBranchInto,
  removeWorktree,
  repositoryRootOf,
  worktreeExists,
} from '../src/host/git-branch.ts'

const git = createGitRunner()

/**
 * These tests drive the REAL git, and every case creates a throwaway
 * repository and sometimes a worktree. On a loaded machine that takes more
 * than vitest's five second default, so every case states its own bound.
 */
const GIT_TEST_TIMEOUT_MS = 60_000

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

interface Sandbox {
  /** The temporary root that holds the repository and its worktrees. */
  root: string
  /** The repository under test. */
  repo: string
}

/**
 * Creates a throwaway repository on a `main` branch. The identity is written
 * into the repository itself, so the machine's global git configuration is
 * never touched.
 */
function createRepository(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-git-'))
  tempRoots.push(root)
  const repo = join(root, 'repo')
  mkdirSync(repo)
  const initialized = git(repo, ['init', '-b', 'main'])
  if (initialized.code !== 0) {
    git(repo, ['init'])
    git(repo, ['checkout', '-b', 'main'])
  }
  git(repo, ['config', 'user.email', 'tasks-flow@example.invalid'])
  git(repo, ['config', 'user.name', 'Tasks Flow Test'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  // The machine's global configuration must not decide what a checkout holds,
  // so the line endings of this throwaway repository are pinned.
  git(repo, ['config', 'core.autocrlf', 'false'])
  git(repo, ['config', 'core.eol', 'lf'])
  return { root, repo }
}

/** Writes a file inside a checkout and returns its absolute path. */
function writeFile(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content)
  return path
}

describe('repositoryRootOf', () => {
  it('operator finds the repository root of a subdirectory', () => {
    // Given a repository with a nested directory inside it
    const sandbox = createRepository()
    const nested = join(sandbox.repo, 'src', 'deep')
    mkdirSync(nested, { recursive: true })

    // When the root of that subdirectory is asked for
    const root = repositoryRootOf(git, nested)

    // Then the repository root answers
    expect(resolve(root ?? '')).toBe(resolve(sandbox.repo))
  }, GIT_TEST_TIMEOUT_MS)

  it('operator finds no repository root outside a repository', () => {
    // Given a directory that belongs to no repository
    const sandbox = createRepository()
    const outside = join(sandbox.root, 'outside')
    mkdirSync(outside, { recursive: true })

    // When its repository root is asked for
    const root = repositoryRootOf(git, outside)

    // Then nothing answers
    expect(root).toBeUndefined()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('currentBranchOf', () => {
  it('operator sees the checked out branch of a repository', () => {
    // Given a repository on its main branch
    const sandbox = createRepository()

    // When the current branch is asked for
    const branch = currentBranchOf(git, sandbox.repo)

    // Then the main branch answers
    expect(branch).toBe('main')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees no branch for a detached HEAD', () => {
    // Given a repository whose HEAD is detached
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    git(sandbox.repo, ['checkout', '--detach', 'HEAD'])

    // When the current branch is asked for
    const branch = currentBranchOf(git, sandbox.repo)

    // Then nothing answers
    expect(branch).toBeUndefined()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('isCleanCheckout', () => {
  it('operator sees a clean checkout and a dirty one after a change', () => {
    // Given a repository with a committed file
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'tracked.txt', 'first\n')
    commitAll(git, sandbox.repo, 'add tracked file')

    // When the checkout is clean and then a file changes
    const clean = isCleanCheckout(git, sandbox.repo)
    writeFile(sandbox.repo, 'tracked.txt', 'second\n')

    // Then the checkout is clean first and dirty afterwards
    expect(clean).toBe(true)
    expect(isCleanCheckout(git, sandbox.repo)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('addWorktree', () => {
  it('operator develops a card in an isolated checkout on its own branch', () => {
    // Given a repository with one commit
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const baseCommit = headCommitOf(git, sandbox.repo) ?? ''
    const worktreePath = join(sandbox.root, 'wt-feature')

    // When a worktree is added on a new branch
    const result = addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit,
    })

    // Then the worktree exists on its own branch at the base commit
    expect(result.code).toBe(0)
    expect(worktreeExists(git, sandbox.repo, worktreePath)).toBe(true)
    expect(currentBranchOf(git, worktreePath)).toBe('feature')
    expect(headCommitOf(git, worktreePath)).toBe(baseCommit)
    expect(branchExists(git, sandbox.repo, 'feature')).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator removes an isolated checkout again', () => {
    // Given a repository with a registered worktree
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const worktreePath = join(sandbox.root, 'wt-feature')
    addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit: headCommitOf(git, sandbox.repo) ?? '',
    })

    // When the worktree is removed
    const result = removeWorktree(git, sandbox.repo, worktreePath)

    // Then the worktree is gone
    expect(result.code).toBe(0)
    expect(worktreeExists(git, sandbox.repo, worktreePath)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('commitsSince', () => {
  it('operator lists the commits a branch gained and none for an unchanged branch', () => {
    // Given a branch with one commit on top of main
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const baseCommit = headCommitOf(git, sandbox.repo) ?? ''
    git(sandbox.repo, ['checkout', '-b', 'feature'])
    writeFile(sandbox.repo, 'feature.txt', 'feature\n')
    commitAll(git, sandbox.repo, 'add feature file')
    const featureCommit = headCommitOf(git, sandbox.repo) ?? ''

    // When the commits since the base are asked for
    const gained = commitsSince(git, sandbox.repo, baseCommit, featureCommit)
    const unchanged = commitsSince(git, sandbox.repo, baseCommit, baseCommit)

    // Then the gained commit is listed and an unchanged branch yields nothing
    expect(gained).toEqual([featureCommit])
    expect(unchanged).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)
})

describe('commitAll', () => {
  it('operator commits staged and unstaged work and then finds nothing to commit', () => {
    // Given a repository with one staged and one unstaged file
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'staged.txt', 'staged\n')
    git(sandbox.repo, ['add', 'staged.txt'])
    writeFile(sandbox.repo, 'unstaged.txt', 'unstaged\n')

    // When everything is committed
    const first = commitAll(git, sandbox.repo, 'work in the sandbox')

    // Then a commit is created and reported
    expect(first.committed).toBe(true)
    expect(first.commit).toBe(headCommitOf(git, sandbox.repo))
    expect(readFileSync(join(sandbox.repo, 'unstaged.txt'), 'utf8')).toBe('unstaged\n')

    // And a second call with nothing to commit reports no commit
    const second = commitAll(git, sandbox.repo, 'nothing to do')
    expect(second.committed).toBe(false)
    expect(second.commit).toBeUndefined()
    expect(second.message).toBe('nothing to commit')
  }, GIT_TEST_TIMEOUT_MS)
})

describe('mergeBranchInto', () => {
  it('operator merges the isolated branch back into the main branch', () => {
    // Given an isolated branch that changed a file
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const worktreePath = join(sandbox.root, 'wt-feature')
    addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit: headCommitOf(git, sandbox.repo) ?? '',
    })
    writeFile(worktreePath, 'feature.txt', 'feature\n')
    commitAll(git, worktreePath, 'add feature file')

    // When the branch is merged into the main branch
    const attempt = mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the feature branch',
    })

    // Then the merge is reported with its merge commit
    expect(attempt.status).toBe('merged')
    expect(attempt.commit).toBe(headCommitOf(git, sandbox.repo))
    expect(attempt.commit ?? '').toMatch(/^[0-9a-f]{40}$/)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator finds the merged content in the base checkout after the merge', () => {
    // Given an isolated branch that changed a file
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const worktreePath = join(sandbox.root, 'wt-feature')
    addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit: headCommitOf(git, sandbox.repo) ?? '',
    })
    writeFile(worktreePath, 'feature.txt', 'feature\n')
    commitAll(git, worktreePath, 'add feature file')

    // When the branch is merged into the main branch
    mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the feature branch',
    })

    // Then the merged content is present in the base checkout
    expect(readFileSync(join(sandbox.repo, 'feature.txt'), 'utf8')).toBe('feature\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator skips the merge when the base checkout has uncommitted changes', () => {
    // Given a branch with new commits and a dirty base checkout
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    const worktreePath = join(sandbox.root, 'wt-feature')
    addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit: headCommitOf(git, sandbox.repo) ?? '',
    })
    writeFile(worktreePath, 'feature.txt', 'feature\n')
    commitAll(git, worktreePath, 'add feature file')
    writeFile(sandbox.repo, 'base.txt', 'dirty\n')

    // When the merge is attempted
    const attempt = mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the feature branch',
    })

    // Then the merge is skipped because of the uncommitted changes
    expect(attempt.status).toBe('skipped')
    expect(attempt.message ?? '').toContain('uncommitted changes')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator skips the merge when the base branch is not the checked out branch', () => {
    // Given a repository checked out on another branch
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    git(sandbox.repo, ['checkout', '-b', 'side'])

    // When the merge into main is attempted
    const attempt = mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'main',
      baseBranch: 'main',
      message: 'merge the main branch',
    })

    // Then the merge is skipped and both branch names are named
    expect(attempt.status).toBe('skipped')
    expect(attempt.message ?? '').toContain('main')
    expect(attempt.message ?? '').toContain('side')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator reports the conflict and leaves the base checkout clean', () => {
    // Given a branch and the base branch that changed the same line
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'shared.txt', 'base line\n')
    commitAll(git, sandbox.repo, 'add shared file')
    const worktreePath = join(sandbox.root, 'wt-feature')
    addWorktree(git, {
      repositoryRoot: sandbox.repo,
      path: worktreePath,
      branch: 'feature',
      baseCommit: headCommitOf(git, sandbox.repo) ?? '',
    })
    writeFile(worktreePath, 'shared.txt', 'feature line\n')
    commitAll(git, worktreePath, 'change the shared line')
    writeFile(sandbox.repo, 'shared.txt', 'main line\n')
    commitAll(git, sandbox.repo, 'change the shared line on main')

    // When the merge is attempted
    const attempt = mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the feature branch',
    })

    // Then the conflict is reported with the conflicted file
    expect(attempt.status).toBe('conflict')
    expect(attempt.conflicts ?? []).toContain('shared.txt')

    // And the base checkout is clean and holds no merge state
    expect(isCleanCheckout(git, sandbox.repo)).toBe(true)
    expect(existsSync(join(sandbox.repo, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(readFileSync(join(sandbox.repo, 'shared.txt'), 'utf8')).toBe('main line\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator reports no changes when the branch has no new commit', () => {
    // Given a branch that points at the same commit as the base branch
    const sandbox = createRepository()
    writeFile(sandbox.repo, 'base.txt', 'base\n')
    commitAll(git, sandbox.repo, 'add base file')
    git(sandbox.repo, ['branch', 'feature'])

    // When the merge is attempted
    const attempt = mergeBranchInto(git, {
      repositoryRoot: sandbox.repo,
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the feature branch',
    })

    // Then the attempt reports that there is nothing to merge
    expect(attempt.status).toBe('no-changes')
  }, GIT_TEST_TIMEOUT_MS)
})
