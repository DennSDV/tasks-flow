import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  abortCardMerge,
  commitConflictResolution,
  deleteCardBranch,
  mergeCardBranch,
  prepareCardIsolation,
  prepareConflictResolution,
  settleCardIsolation,
} from '../src/host/branch-isolation.ts'
import { branchExists, createGitRunner, headCommitOf, isCleanCheckout, type GitRunner } from '../src/host/git-branch.ts'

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
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-merge-'))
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

/** Writes a file inside a checkout. */
function writeFile(root: string, relativePath: string, content: string): void {
  const path = join(root, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** Commits everything in a checkout. */
function commitAllIn(root: string, message: string): void {
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', message])
}

/**
 * Reads a file out of a branch: after a merge the branch carries the work of
 * the card, the operator's checkout does not.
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
 * A git runner that remembers whether a path existed at the moment a command
 * ran. It is how the tests watch the checkout's lifetime: the merge must find
 * the folder still there.
 */
function watchingRunner(path: string, onCommand: (args: readonly string[]) => void): GitRunner {
  return (cwd, args) => {
    onCommand(args)
    return git(cwd, args)
  }
}

describe('a run that did not succeed', () => {
  it('operator sees its work stay on the card branch and the main branch untouched', () => {
    // Given a card that ran in its own checkout and left a change behind
    const sandbox = createRepository()
    const isolation = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')
    commitAllIn(isolation.worktreePath, 'the work of the card')
    const mainBefore = headCommitOf(git, sandbox.repo)

    // When the run is settled as a run that did not succeed
    const settled = settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget', merge: false })

    // Then the branch is not merged back and the main branch is exactly as it was
    expect(settled.merge.status).toBe('skipped')
    expect(headCommitOf(git, sandbox.repo)).toBe(mainBefore)
    expect(existsSync(join(sandbox.repo, 'feature.txt'))).toBe(false)
    expect(isCleanCheckout(git, sandbox.repo)).toBe(true)
    // And the work is still on the card's own branch, for the operator to look at
    expect(branchExists(git, sandbox.repo, isolation.branch)).toBe(true)
    expect(readFileSync(join(isolation.worktreePath, 'feature.txt'), 'utf8')).toBe('the work\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the checkout of a card that failed stay open', () => {
    // Given a card that ran in its own checkout
    const sandbox = createRepository()
    const isolation = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!

    // When the run is settled as a run that did not succeed
    settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget', merge: false })

    // Then the folder is still there: a checkout that is gone cannot hold a
    // conflict anybody could resolve
    expect(existsSync(isolation.worktreePath)).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('the merge of a card branch', () => {
  it('operator sees the checkout alive while the branch is merged back', () => {
    // Given a card that ran in its own checkout and left a committed change
    const sandbox = createRepository()
    const isolation = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')
    commitAllIn(isolation.worktreePath, 'the work of the card')

    // When the branch is merged back, with a runner that watches the folder
    const seen: boolean[] = []
    const watcher = watchingRunner(isolation.worktreePath, args => {
      if (args[0] === 'merge') seen.push(existsSync(isolation.worktreePath))
    })
    const settled = settleCardIsolation(watcher, isolation, { cardId: 'card-1', title: 'Add the widget' })

    // Then the merge found the folder still there, and the folder is closed
    // only after the merge concluded
    expect(settled.merge.status).toBe('merged')
    expect(seen).toEqual([true])
    expect(existsSync(isolation.worktreePath)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('a merge that collided', () => {
  it('operator sees the conflict resolved in the card folder and the branch merged back', () => {
    // Given two cards of one project that changed the same file
    const sandbox = createRepository()
    const first = prepareCardIsolation(git, { cardId: 'card-a', title: 'Card A', workspacePath: sandbox.repo }).isolation!
    const second = prepareCardIsolation(git, { cardId: 'card-b', title: 'Card B', workspacePath: sandbox.repo }).isolation!
    writeFile(first.worktreePath, 'shared.txt', 'from card A\n')
    writeFile(second.worktreePath, 'shared.txt', 'from card B\n')
    settleCardIsolation(git, first, { cardId: 'card-a', title: 'Card A' })

    // When the second card is settled and its merge collides
    const conflicted = settleCardIsolation(git, second, { cardId: 'card-b', title: 'Card B' })

    // Then the collision is reported and the folder of the card stays
    expect(conflicted.merge.status).toBe('conflict')
    expect(conflicted.merge.conflicts).toContain('shared.txt')
    expect(existsSync(second.worktreePath)).toBe(true)

    // When the base branch is merged INTO the card's branch inside the card's
    // own checkout, the way the resolution runs
    const prepared = prepareConflictResolution(git, conflicted, { cardId: 'card-b', title: 'Card B' })

    // Then the conflict is left in place for the model to resolve
    expect(prepared.state).toBe('conflicted')
    expect(prepared.conflicts).toContain('shared.txt')
    expect(readFileSync(join(second.worktreePath, 'shared.txt'), 'utf8')).toContain('<<<<<<<')

    // When the model resolves the conflict in the card's own checkout and the
    // board commits it there: nothing reaches the base branch at this step, the
    // card's branch only comes to carry the resolved work.
    writeFile(second.worktreePath, 'shared.txt', 'resolved\n')
    const committed = commitConflictResolution(git, conflicted, { cardId: 'card-b', title: 'Card B' })
    expect(committed.resolved).toBe(true)
    // And the card's branch now holds the resolved content, while the main
    // branch is still exactly what the first card left in it
    expect(fileInBranch(sandbox.repo, second.branch, 'shared.txt')).toBe('resolved\n')
    expect(fileInBranch(sandbox.repo, 'main', 'shared.txt')).toBe('from card A\n')

    // When the board goes on with the synchronized branch and merges it back
    const merged = mergeCardBranch(git, conflicted, { cardId: 'card-b', title: 'Card B' })

    // Then the merge got through and carried the resolved content into main
    expect(merged.merge.status).toBe('merged')
    expect(fileInBranch(sandbox.repo, 'main', 'shared.txt')).toBe('resolved\n')
    // And the operator's own checkout still holds exactly the files it held
    // before: the merge moved the branch, it did not touch the checkout
    expect(existsSync(join(sandbox.repo, 'shared.txt'))).toBe(false)
    // And the folder is closed after the merge concluded
    expect(existsSync(second.worktreePath)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the main branch untouched when the model does not resolve the conflict', () => {
    // Given two cards of one project that changed the same file
    const sandbox = createRepository()
    const first = prepareCardIsolation(git, { cardId: 'card-a', title: 'Card A', workspacePath: sandbox.repo }).isolation!
    const second = prepareCardIsolation(git, { cardId: 'card-b', title: 'Card B', workspacePath: sandbox.repo }).isolation!
    writeFile(first.worktreePath, 'shared.txt', 'from card A\n')
    writeFile(second.worktreePath, 'shared.txt', 'from card B\n')
    settleCardIsolation(git, first, { cardId: 'card-a', title: 'Card A' })
    const mainBefore = headCommitOf(git, sandbox.repo)

    // When the second card's merge collides and the model cannot resolve it
    const conflicted = settleCardIsolation(git, second, { cardId: 'card-b', title: 'Card B' })
    prepareConflictResolution(git, conflicted, { cardId: 'card-b', title: 'Card B' })
    abortCardMerge(git, conflicted)

    // Then the main branch is exactly as it was and the conflict markers are gone
    expect(headCommitOf(git, sandbox.repo)).toBe(mainBefore)
    expect(fileInBranch(sandbox.repo, 'main', 'shared.txt')).toBe('from card A\n')
    expect(readFileSync(join(second.worktreePath, 'shared.txt'), 'utf8')).not.toContain('<<<<<<<')
    // And the branch of the card is still there for the operator
    expect(branchExists(git, sandbox.repo, second.branch)).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('the branch of a card', () => {
  it('operator sees it deleted together with its checkout when the card is done', () => {
    // Given a card whose work was merged back
    const sandbox = createRepository()
    const isolation = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')
    commitAllIn(isolation.worktreePath, 'the work of the card')
    settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget' })

    // When the card is done and its branch is closed
    const deleted = deleteCardBranch(git, isolation)

    // Then the branch and the checkout are gone
    expect(deleted).toBe(true)
    expect(branchExists(git, sandbox.repo, isolation.branch)).toBe(false)
    expect(existsSync(isolation.worktreePath)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees it kept when the run did not succeed', () => {
    // Given a card whose run did not succeed
    const sandbox = createRepository()
    const isolation = prepareCardIsolation(git, { cardId: 'card-1', title: 'Add the widget', workspacePath: sandbox.repo }).isolation!
    writeFile(isolation.worktreePath, 'feature.txt', 'the work\n')

    // When the run settles without merging the branch back
    settleCardIsolation(git, isolation, { cardId: 'card-1', title: 'Add the widget', merge: false })

    // Then the branch is still there: nothing the run produced is thrown away
    expect(branchExists(git, sandbox.repo, isolation.branch)).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})
