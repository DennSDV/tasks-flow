import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  branchExists,
  commitAll,
  commitsSince,
  createGitRunner,
  isCleanCheckout,
  mergeBranchInto,
  worktreeExists,
  type GitRunner,
} from '../src/host/git-branch.ts'
import { prepareCardIsolation, settleCardIsolation, worktreePathFor } from '../src/host/branch-isolation.ts'
import { isBranchIsolationMode, normalizeCardIsolation } from '../src/core/branch-isolation.ts'

/**
 * These tests drive the git plumbing through a SCRIPTED runner: the board must
 * survive every way git can refuse, and a refusal is exactly what a script can
 * produce on purpose. The real git is exercised by `branch-isolation-git.spec.ts`
 * and `branch-isolation-lifecycle.spec.ts`.
 */

/** What a scripted git command answers. */
interface Answer {
  code?: number
  stdout?: string
  stderr?: string
}

/** A scripted git runner and the record of what it was asked. */
interface ScriptedGit {
  run: GitRunner
  calls: string[]
}

/** Builds a git runner that answers from a script and records every call. */
function scriptedGit(handler: (cwd: string, args: readonly string[]) => Answer): ScriptedGit {
  const calls: string[] = []
  const run: GitRunner = (cwd, args) => {
    calls.push(`${cwd} ${args.join(' ')}`)
    const answer = handler(cwd, args)
    return {
      code: answer.code ?? 0,
      stdout: answer.stdout ?? '',
      stderr: answer.stderr ?? '',
    }
  }
  return { run, calls }
}

/**
 * The answer a script gives for one command line.
 *
 * An override may name the whole command line or its head (`worktree add -b
 * tasks-flow/x`), so a test can pin a command whose tail carries a path the
 * test does not know beforehand.
 *
 * @param overrides - the pinned answers.
 * @param key - the command line that was asked for.
 * @returns the pinned answer, or undefined when the command is not pinned.
 */
function pinnedAnswer(overrides: Record<string, Answer>, key: string): Answer | undefined {
  if (overrides[key] !== undefined) return overrides[key]
  for (const [pinned, answer] of Object.entries(overrides)) {
    if (key.startsWith(pinned + ' ')) return answer
  }
  return undefined
}

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

/** Creates a throwaway directory that the test may shape as it needs. */
function createTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-paths-'))
  tempRoots.push(root)
  return root
}

describe('git command failures', () => {
  it('operator sees a missing git binary reported instead of a thrown error', () => {
    // Given a runner whose git command does not exist on this machine
    const runner = createGitRunner({ gitCommand: 'dsh-git-binary-that-does-not-exist' })

    // When the runner is asked for a commit
    const result = runner(process.cwd(), ['rev-parse', 'HEAD'])

    // Then the failure is a result that names the problem
    expect(result.code).toBe(128)
    expect(result.stderr.length > 0).toBe(true)
  })

  it('operator sees the refusal of a git command reported as a result', () => {
    // Given a directory that belongs to no repository
    const outside = createTempRoot()
    const runner = createGitRunner()

    // When the runner is asked for the repository root
    const result = runner(outside, ['rev-parse', '--show-toplevel'])

    // Then git's own refusal comes back as text
    expect(result.code).toBe(128)
    expect(result.stderr).toContain('not a git repository')
  })
})

describe('checkout inspection', () => {
  it('operator sees a checkout reported dirty when the status command fails', () => {
    // Given a git that refuses every command
    const { run } = scriptedGit(() => ({ code: 1 }))

    // When the checkout is asked whether it is clean
    const clean = isCleanCheckout(run, '/repo')

    // Then it is not clean, because nothing could be read
    expect(clean).toBe(false)
  })

  it('operator sees a blank branch name refused without asking git', () => {
    // Given a git that would answer anything
    const { run, calls } = scriptedGit(() => ({ code: 0 }))

    // When a branch name that carries no word is asked about
    const exists = branchExists(run, '/repo', '   ')

    // Then the branch does not exist and git was never troubled with it
    expect(exists).toBe(false)
    expect(calls.length).toBe(0)
  })

  it('operator sees the worktrees of a repository listed with their quoted paths', () => {
    // Given a repository whose worktree list quotes two of its paths
    const { run } = scriptedGit((_cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'list') {
        return {
          stdout: [
            'worktree /plain',
            'worktree "/quoted repo"',
            'worktree "/bad\\path"',
          ].join('\n'),
        }
      }
      return {}
    })

    // When each of those paths is looked for
    const plain = worktreeExists(run, '/repo', '/plain')
    const quoted = worktreeExists(run, '/repo', '/quoted repo')
    const unparsable = worktreeExists(run, '/repo', '/bad\\path')

    // Then every path of the listing is found
    expect(plain).toBe(true)
    expect(quoted).toBe(true)
    expect(unparsable).toBe(true)
  })

  it('operator sees no worktree listed when the repository refuses the listing', () => {
    // Given a git that refuses the worktree listing
    const { run } = scriptedGit(() => ({ code: 1 }))

    // When a worktree is looked for
    const exists = worktreeExists(run, '/repo', '/plain')

    // Then the board sees none
    expect(exists).toBe(false)
  })
})

describe('committing the work of a run', () => {
  it('operator sees the failure of staging reported', () => {
    // Given a git that refuses to stage
    const { run } = scriptedGit((_cwd, args) => {
      if (args[0] === 'add') return { code: 1, stderr: 'index is locked' }
      return {}
    })

    // When the leftovers are committed
    const result = commitAll(run, '/repo', 'work')

    // Then the refusal is reported instead of a commit
    expect(result.committed).toBe(false)
    expect(result.message).toBe('index is locked')
  })

  it('operator sees the failure of reading the staged files reported', () => {
    // Given a git that stages but cannot list what it staged
    const { run } = scriptedGit((_cwd, args) => {
      if (args[0] === 'add') return {}
      if (args[0] === 'diff') return { code: 1, stderr: 'the index is unreadable' }
      return {}
    })

    // When the leftovers are committed
    const result = commitAll(run, '/repo', 'work')

    // Then the refusal is reported instead of a commit
    expect(result.committed).toBe(false)
    expect(result.message).toBe('the index is unreadable')
  })

  it('operator sees the failure of the commit itself reported', () => {
    // Given a git that stages and lists but refuses to commit
    const { run } = scriptedGit((_cwd, args) => {
      if (args[0] === 'add') return {}
      if (args[0] === 'diff') return { stdout: 'file.txt\n' }
      if (args[0] === 'commit') return { code: 1, stderr: 'the commit was refused' }
      return {}
    })

    // When the leftovers are committed
    const result = commitAll(run, '/repo', 'work')

    // Then the refusal is reported instead of a commit
    expect(result.committed).toBe(false)
    expect(result.message).toBe('the commit was refused')
  })

  it('operator sees no commits listed when the log fails', () => {
    // Given a git that cannot walk the history
    const { run } = scriptedGit(() => ({ code: 1 }))

    // When the commits of a branch are asked for
    const commits = commitsSince(run, '/repo', 'main', 'feature')

    // Then the board sees none
    expect(commits).toEqual([])
  })
})

/** The temporary checkout the merge of the card branch runs in. */
const MERGE_CHECKOUT = '/tmp/merge-card-1'

/** The answers of a repository that can hand out an isolated checkout. */
function mergeEnvironment(overrides: Record<string, Answer> = {}): ScriptedGit {
  return scriptedGit((_cwd, args) => {
    const key = args.join(' ')
    const pinned = pinnedAnswer(overrides, key)
    if (pinned !== undefined) return pinned
    if (key === 'rev-parse --show-toplevel') return { stdout: '/repo\n' }
    if (key === 'rev-parse --verify main^{commit}') return { stdout: 'abc1234\n' }
    if (key === 'symbolic-ref --quiet --short HEAD') return { stdout: 'main\n' }
    if (key === 'status --porcelain') return { stdout: '' }
    if (key === 'rev-parse --verify --quiet MERGE_HEAD') return { code: 1 }
    if (key.startsWith('show-ref')) return { code: 0 }
    if (key === 'log --format=%H main..feature') return { stdout: 'abc1234\n' }
    if (key.startsWith('worktree add')) return { code: 0 }
    if (key.startsWith('merge --no-ff')) return { stdout: 'merged\n' }
    if (key === 'rev-parse HEAD') return { stdout: 'def5678\n' }
    return {}
  })
}

/** The options every merge of the card branch is attempted with. */
function mergeOptions(): {
  repositoryRoot: string
  branch: string
  baseBranch: string
  message: string
  worktreePath: string
} {
  return {
    repositoryRoot: '/repo',
    branch: 'feature',
    baseBranch: 'main',
    message: 'merge the card branch',
    worktreePath: MERGE_CHECKOUT,
  }
}

describe('merging a card branch back', () => {
  it('operator sees the merge skipped when the base checkout is no repository', () => {
    // Given a base checkout that belongs to no repository
    const { run } = mergeEnvironment({ 'rev-parse --show-toplevel': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the merge is skipped and the reason names the missing repository
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('is not a git repository')
  })

  it('operator sees the merge skipped when the base branch does not exist', () => {
    // Given a repository that knows no such branch
    const { run } = mergeEnvironment({ 'rev-parse --verify main^{commit}': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the merge is skipped and the reason names the missing branch
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('does not exist')
  })

  it('operator sees the merge skipped when the card branch does not exist', () => {
    // Given a base checkout that knows no such branch
    const { run } = mergeEnvironment({ 'show-ref --verify --quiet refs/heads/feature': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the merge is skipped and the reason names the missing branch
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('does not exist')
  })

  it('operator sees the merge reported as having nothing to merge', () => {
    // Given a card branch whose commits are already in the base branch
    const { run } = mergeEnvironment({ 'log --format=%H main..feature': { stdout: '' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the board says that there was nothing to merge
    expect(attempt.status).toBe('no-changes')
  })

  it('operator sees the merge reported as done with the commit it produced', () => {
    // Given a base checkout that can take the card branch
    const { run } = mergeEnvironment()

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the merge is reported with the commit it produced
    expect(attempt.status).toBe('merged')
    expect(attempt.commit).toBe('def5678')
  })

  it('operator sees the merge run in a temporary checkout and the branch moved with update-ref', () => {
    // Given a base checkout that can take the card branch
    const { run, calls } = mergeEnvironment()

    // When the card branch is merged back
    mergeBranchInto(run, mergeOptions())

    // Then the merge ran in the temporary checkout, never in the operator's one
    expect(calls.some(call => call.startsWith(`${MERGE_CHECKOUT} merge --no-ff`))).toBe(true)
    expect(calls.some(call => call.startsWith('/repo merge'))).toBe(false)

    // And the branch itself was moved with update-ref
    expect(calls.some(call => call === '/repo update-ref refs/heads/main def5678 abc1234')).toBe(true)

    // And the temporary checkout was removed again
    expect(calls.some(call => call.includes('worktree remove --force'))).toBe(true)
  })

  it('operator sees the index of a clean checkout aligned with the branch that moved', () => {
    // Given a clean checkout of the base branch
    const { run, calls } = mergeEnvironment()

    // When the card branch is merged back
    mergeBranchInto(run, mergeOptions())

    // Then the index follows the branch, without a single file being written
    expect(calls.some(call => call === '/repo read-tree --reset def5678')).toBe(true)
    expect(calls.some(call => call.includes('read-tree --reset -u'))).toBe(false)
  })

  it('operator sees a checkout with uncommitted changes left alone', () => {
    // Given a base checkout with changes the operator did not commit
    const { run, calls } = mergeEnvironment({ 'status --porcelain': { stdout: ' M file.txt\n' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the merge goes through
    expect(attempt.status).toBe('merged')

    // And the index of the operator is not touched at all
    expect(calls.some(call => call.includes('read-tree'))).toBe(false)
  })

  it('operator sees the conflicting paths reported and the merge aborted', () => {
    // Given a merge that collides on one file
    const { run, calls } = mergeEnvironment({
      'merge --no-ff -m merge the card branch feature': { code: 1, stderr: 'CONFLICT\n' },
      'diff --name-only --diff-filter=U': { stdout: 'src/file.txt\n' },
      'merge --abort': { code: 0 },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the conflict is reported with its path and the merge was undone
    expect(attempt.status).toBe('conflict')
    expect(attempt.conflicts).toEqual(['src/file.txt'])
    expect(attempt.message).toContain('was aborted')

    // And the abort ran in the temporary checkout, never in the operator's one
    expect(calls.some(call => call === `${MERGE_CHECKOUT} merge --abort`)).toBe(true)
    expect(calls.some(call => call === '/repo merge --abort')).toBe(false)
  })

  it('operator sees the failure of the abort reported next to the conflict', () => {
    // Given a merge that collides and cannot be undone
    const { run } = mergeEnvironment({
      'merge --no-ff -m merge the card branch feature': { code: 1, stderr: 'CONFLICT\n' },
      'diff --name-only --diff-filter=U': { stdout: 'src/file.txt\n' },
      'merge --abort': { code: 1, stderr: 'the abort was refused' },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the conflict is reported and so is the failed abort
    expect(attempt.status).toBe('conflict')
    expect(attempt.conflicts).toEqual(['src/file.txt'])
    expect(attempt.message).toContain('the abort failed: the abort was refused')
  })

  it('operator sees a broken merge reported as failed', () => {
    // Given a merge that breaks without naming a conflicting file
    const { run } = mergeEnvironment({
      'merge --no-ff -m merge the card branch feature': { code: 1, stderr: 'the merge was refused' },
      'diff --name-only --diff-filter=U': { code: 1 },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the failure is reported with git's own words
    expect(attempt.status).toBe('failed')
    expect(attempt.message).toBe('the merge was refused')
  })

  it('operator sees a temporary checkout that cannot be created reported as failed', () => {
    // Given a git that refuses to create the temporary checkout
    const { run } = mergeEnvironment({ 'worktree add --detach': { code: 1, stderr: 'the path is taken' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the failure is reported with git's own words
    expect(attempt.status).toBe('failed')
    expect(attempt.message).toContain('could not be created')
  })

  it('operator sees a branch that moved on reported as failed', () => {
    // Given a branch that somebody else moved while the merge ran
    const { run } = mergeEnvironment({
      'update-ref refs/heads/main def5678 abc1234': { code: 1, stderr: 'cannot lock ref' },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, mergeOptions())

    // Then the failure is reported with git's own words
    expect(attempt.status).toBe('failed')
    expect(attempt.message).toContain('could not be moved')
  })
})
