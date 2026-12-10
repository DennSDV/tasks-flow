import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  prepareCardIsolation,
  settleCardIsolation,
  worktreePathFor,
} from '../src/host/branch-isolation.ts'
import { createGitRunner, currentBranchOf, headCommitOf, isCleanCheckout } from '../src/host/git-branch.ts'

const git = createGitRunner()

/**
 * These tests drive the REAL git and create a throwaway repository per case.
 * On a loaded machine that takes more than vitest's five second default, so
 * every case states its own bound.
 */
const GIT_TEST_TIMEOUT_MS = 60_000

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

/**
 * Creates a throwaway repository on a `main` branch with one committed file.
 * The identity is written into the repository itself, so the machine's global
 * git configuration is never touched.
 */
function createRepository(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-isolation-'))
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
  git(repo, ['config', 'core.autocrlf', 'false'])
  git(repo, ['config', 'core.eol', 'lf'])
  writeFile(repo, 'base.txt', 'base\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', 'initial commit'])
  return { root, repo }
}

/** Writes a file inside a checkout and returns its absolute path. */
function writeFile(root: string, relativePath: string, content: string): string {
  const path = join(root, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** Commits everything in a checkout. */
function commitAllIn(root: string, message: string): void {
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', message])
}

/**
 * Reads a file out of a branch, the way the work of a card is seen after the
 * merge: the branch carries it, the operator's checkout does not.
 *
 * @param repo - the repository the branch lives in.
 * @param branch - the branch to read from.
 * @param path - the path of the file inside the branch.
 * @returns the content of the file, or undefined when the branch has none.
 */
function fileInBranch(repo: string, branch: string, path: string): string | undefined {
  const shown = git(repo, ['show', `refs/heads/${branch}:${path}`])
  return shown.code === 0 ? shown.stdout : undefined
}

/**
 * The fingerprint of the files a checkout holds.
 *
 * The board's own directory and the git directory are skipped: they belong to
 * git and to the board, and both of them change while a card runs.
 *
 * @param root - the checkout to read.
 * @returns the path of every file and its content.
 */
function filesOf(root: string): Record<string, string> {
  const fingerprint: Record<string, string> = {}
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      const key = relative(root, path).replace(/\\/g, '/')
      if (key.startsWith('.git') || key.startsWith('.dsh-tasks-flow')) continue
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!entry.isFile()) continue
      fingerprint[key] = readFileSync(path).toString('base64')
    }
  }
  walk(root)
  return fingerprint
}

describe('prepareCardIsolation', () => {
  it('operator sees the card work in its own branch and its own checkout', () => {
    // Given a repository with one commit
    const sandbox = createRepository()

    // When the card's isolated checkout is prepared
    const prepared = prepareCardIsolation(git, {
      cardId: 'card-1',
      title: 'Add the widget',
      workspacePath: sandbox.repo,
    })

    // Then the card has a branch of its own and a checkout of its own
    const isolation = prepared.isolation
    if (isolation === undefined) throw new Error('the isolated checkout was not prepared')
    expect(isolation.branch).toBe('tasks-flow/add-the-widget-card-1')
    expect(isolation.baseBranch).toBe('main')
    expect(isolation.worktreePath).toBe(worktreePathFor(resolve(sandbox.repo), 'card-1'))
    expect(existsSync(isolation.worktreePath)).toBe(true)
    expect(currentBranchOf(git, isolation.worktreePath)).toBe(isolation.branch)
    // And the operator's own checkout is untouched: the board's directory is
    // hidden from it, so its status stays exactly as it was
    expect(isCleanCheckout(git, sandbox.repo)).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees no isolation for a workspace that is not a repository', () => {
    // Given a directory that belongs to no repository
    const sandbox = createRepository()
    const outside = join(sandbox.root, 'outside')
    mkdirSync(outside, { recursive: true })

    // When the card's isolated checkout is prepared
    const prepared = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: outside })

    // Then nothing is prepared and the reason says why
    expect(prepared.isolation).toBeUndefined()
    expect(prepared.reason).toContain('not a git repository')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the configured base branch used for the merge back', () => {
    // Given a repository with a second branch
    const sandbox = createRepository()
    git(sandbox.repo, ['branch', 'release'])

    // When the card's isolated checkout is prepared with a configured base
    const prepared = prepareCardIsolation(git, {
      cardId: 'card-1',
      title: 'Add the widget',
      workspacePath: sandbox.repo,
      baseBranch: 'release',
    })

    // Then the card's branch is based on that branch
    expect(prepared.isolation?.baseBranch).toBe('release')
    expect(prepared.isolation?.baseCommit).toBe(headCommitOf(git, sandbox.repo))
  }, GIT_TEST_TIMEOUT_MS)
})

describe('settleCardIsolation', () => {
  it('operator sees the work of the card merged back into the main branch', () => {
    // Given a card that ran in its own checkout and left a committed change
    const sandbox = createRepository()
    const prepared = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo })
    const isolation = prepared.isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')
    commitAllIn(isolation.worktreePath, 'the work of the card')

    // When the run is settled
    const settled = settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget' })

    // Then the change is in the main branch and the checkout is gone
    expect(settled.merge.status).toBe('merged')
    expect(settled.merge.commit).toBe(headCommitOf(git, sandbox.repo))
    expect(fileInBranch(sandbox.repo, 'main', 'feature.txt')).toBe('the work\n')
    expect(existsSync(isolation.worktreePath)).toBe(false)
    // And the operator's own checkout still holds exactly the files it held
    // before: the merge moved the branch, it did not touch the checkout
    expect(existsSync(join(sandbox.repo, 'feature.txt'))).toBe(false)
    expect(readFileSync(join(sandbox.repo, 'base.txt'), 'utf8')).toBe('base\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the checkout of the operator byte-identical through the whole card', () => {
    // Given a repository with one commit
    const sandbox = createRepository()
    const before = filesOf(sandbox.repo)

    // When a card runs in its own checkout and its work is merged back
    const prepared = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo })
    const isolation = prepared.isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')
    commitAllIn(isolation.worktreePath, 'the work of the card')
    settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget' })

    // Then the operator's checkout holds exactly the same files, byte for byte
    expect(filesOf(sandbox.repo)).toEqual(before)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the unfinished work of the run kept and merged back', () => {
    // Given a card that ran in its own checkout and left an uncommitted change
    const sandbox = createRepository()
    const prepared = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo })
    const isolation = prepared.isolation!
    writeFile(isolation.worktreePath, 'scratch.txt', 'half done\n')

    // When the run is settled
    const settled = settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget' })

    // Then the change is committed on the card's branch and merged back
    expect(settled.merge.status).toBe('merged')
    expect(fileInBranch(sandbox.repo, 'main', 'scratch.txt')).toBe('half done\n')
    // And the operator's checkout does not hold it
    expect(existsSync(join(sandbox.repo, 'scratch.txt'))).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a conflicting merge reported and the main branch left as it was', () => {
    // Given two cards of one project that changed the same file
    const sandbox = createRepository()
    const first = prepareCardIsolation(git, { cardId: 'card-a', title: 'Card A', workspacePath: sandbox.repo }).isolation!
    const second = prepareCardIsolation(git, { cardId: 'card-b', title: 'Card B', workspacePath: sandbox.repo }).isolation!
    writeFile(first.worktreePath, 'shared.txt', 'from card A\n')
    writeFile(second.worktreePath, 'shared.txt', 'from card B\n')

    // When the first card is settled and the second one after it
    const settledFirst = settleCardIsolation(git, first, { cardId: 'card-a', title: 'Card A' })
    const settledSecond = settleCardIsolation(git, second, { cardId: 'card-b', title: 'Card B' })

    // Then the first merge lands and the second one is reported as a conflict
    expect(settledFirst.merge.status).toBe('merged')
    expect(settledSecond.merge.status).toBe('conflict')
    expect(settledSecond.merge.conflicts).toContain('shared.txt')
    // And the main branch keeps the first card's content: the conflicted merge
    // was aborted inside the temporary checkout, so no half-merged state is
    // left behind
    expect(fileInBranch(sandbox.repo, 'main', 'shared.txt')).toBe('from card A\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees two cards of one project worked on at the same time', () => {
    // Given two cards of one project that run at the same time
    const sandbox = createRepository()
    const first = prepareCardIsolation(git, { cardId: 'card-a', title: 'Card A', workspacePath: sandbox.repo }).isolation!
    const second = prepareCardIsolation(git, { cardId: 'card-b', title: 'Card B', workspacePath: sandbox.repo }).isolation!

    // Then each of them has a checkout and a branch of its own
    expect(first.branch).not.toBe(second.branch)
    expect(first.worktreePath).not.toBe(second.worktreePath)
    expect(existsSync(first.worktreePath)).toBe(true)
    expect(existsSync(second.worktreePath)).toBe(true)

    // When both of them write their own file
    writeFile(first.worktreePath, 'a.txt', 'work of A\n')
    writeFile(second.worktreePath, 'b.txt', 'work of B\n')

    // Then both of them are merged back without interfering with each other
    const settledFirst = settleCardIsolation(git, first, { cardId: 'card-a', title: 'Card A' })
    const settledSecond = settleCardIsolation(git, second, { cardId: 'card-b', title: 'Card B' })
    expect(settledFirst.merge.status).toBe('merged')
    expect(settledSecond.merge.status).toBe('merged')
    expect(fileInBranch(sandbox.repo, 'main', 'a.txt')).toBe('work of A\n')
    expect(fileInBranch(sandbox.repo, 'main', 'b.txt')).toBe('work of B\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a card that runs again start from the base branch', () => {
    // Given a card whose earlier run was already merged back
    const sandbox = createRepository()
    const first = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!
    writeFile(first.worktreePath, 'feature.txt', 'the work\n')
    settleCardIsolation(git, first, { cardId: 'card-1', title: 'Add the widget' })

    // When the card runs again
    const second = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo })

    // Then it starts from the state the base branch is in now
    expect(second.isolation?.baseCommit).toBe(headCommitOf(git, sandbox.repo))
    expect(second.isolation?.merge.status).toBe('pending')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a run that never started leave nothing behind', () => {
    // Given a card whose run failed before it reached its checkout
    const sandbox = createRepository()
    const prepared = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo })
    const isolation = prepared.isolation!

    // When the run is settled as abandoned
    const settled = settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget', abandoned: true })

    // Then nothing is merged and the checkout is closed
    expect(settled.merge.status).toBe('skipped')
    expect(existsSync(isolation.worktreePath)).toBe(false)
    expect(isCleanCheckout(git, sandbox.repo)).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})
