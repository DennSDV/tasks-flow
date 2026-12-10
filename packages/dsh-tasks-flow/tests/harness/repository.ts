/**
 * The throwaway git repository a scenario works in.
 *
 * A workflow scenario needs a REAL repository: the board creates worktrees,
 * branches, merges and reverts with real git, so a fake repository would test
 * nothing. This module creates one on a `main` branch with one commit and a
 * clean working tree, and removes it again afterwards.
 *
 * The identity lives in the repository itself (`user.email` / `user.name` are
 * set with `git config` inside the repository), so the machine's global git
 * configuration is never touched and never has to be restored.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createGitRunner, type GitRunner } from '../../src/host/git-branch.ts'

/** The git calls of a scenario need more than the five second vitest default. */
export const REPOSITORY_TEST_TIMEOUT_MS = 60_000

/** Prefix of every scenario repository directory, so a leftover is recognisable. */
const REPOSITORY_PREFIX = 'dsh-tasks-flow-repo-'

/**
 * One throwaway repository, and the tools to work in it.
 */
export interface ScenarioRepository {
  /** The directory that holds the repository (and the sandboxes beside it). */
  readonly root: string
  /** The repository itself — the operator's checkout. */
  readonly repo: string
  /** The branch the operator's checkout sits on. */
  readonly branch: string
  /** The git runner bound to the repository. */
  readonly git: GitRunner
  /**
   * Write a file inside a checkout.
   * @param checkout - the directory the file goes into.
   * @param relativePath - the path of the file, relative to that directory.
   * @param content - what the file says.
   */
  writeFile(checkout: string, relativePath: string, content: string): void
  /**
   * Commit everything a checkout holds.
   * @param checkout - the directory the commit is made in.
   * @param message - the commit's message.
   */
  commitAll(checkout: string, message: string): void
  /**
   * Read a file as a branch holds it — the tree of the branch, not the tree
   * of the checkout that happens to sit on it.
   * @param branch - the branch to read from.
   * @param relativePath - the path of the file, relative to the repository root.
   * @returns the content of the file, or undefined when the branch has none.
   */
  readOn(branch: string, relativePath: string): string | undefined
  /** Remove the repository and everything beside it. */
  cleanup(): void
}

/**
 * Create a throwaway repository on a `main` branch with one committed file.
 *
 * The repository is real git: the board's own isolation rules create their
 * worktrees and branches inside it, so a scenario can assert on the tree the
 * board produced.
 *
 * @param options.name - the directory name inside the temp root; omitted uses
 *   `repo`.
 * @returns the repository and the tools to work in it.
 */
export function createScenarioRepository(options: { name?: string } = {}): ScenarioRepository {
  const root = mkdtempSync(join(tmpdir(), REPOSITORY_PREFIX))
  const repo = join(root, options.name ?? 'repo')
  const git = createGitRunner()
  mkdirSync(repo)
  const initialized = git(repo, ['init', '-b', 'main'])
  if (initialized.code !== 0) {
    git(repo, ['init'])
    git(repo, ['checkout', '-b', 'main'])
  }
  // The identity lives in the repository, so the machine's global git
  // configuration is never read and never has to be restored.
  git(repo, ['config', 'user.email', 'tasks-flow@example.invalid'])
  git(repo, ['config', 'user.name', 'Tasks Flow Test'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  git(repo, ['config', 'core.autocrlf', 'false'])
  git(repo, ['config', 'core.eol', 'lf'])
  writeFileSync(join(repo, 'base.txt'), 'base\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', 'initial commit'])
  return {
    root,
    repo,
    branch: 'main',
    git,
    writeFile(checkout: string, relativePath: string, content: string): void {
      const path = join(checkout, relativePath)
      mkdirSync(resolve(dirname(path)), { recursive: true })
      writeFileSync(path, content)
    },
    commitAll(checkout: string, message: string): void {
      git(checkout, ['add', '-A'])
      git(checkout, ['commit', '-m', message])
    },
    readOn(branch: string, relativePath: string): string | undefined {
      const shown = git(repo, ['show', branch + ':' + relativePath])
      if (shown.code !== 0) return undefined
      return shown.stdout
    },
    cleanup(): void {
      rmSync(root, { recursive: true, force: true })
    },
  }
}
