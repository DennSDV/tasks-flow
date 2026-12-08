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

/** The answers of a base checkout that is ready to be merged into. */
function mergeEnvironment(overrides: Record<string, Answer> = {}): ScriptedGit {
  return scriptedGit((_cwd, args) => {
    const key = args.join(' ')
    const pinned = pinnedAnswer(overrides, key)
    if (pinned !== undefined) return pinned
    if (key === 'rev-parse --show-toplevel') return { stdout: '/repo\n' }
    if (key === 'symbolic-ref --quiet --short HEAD') return { stdout: 'main\n' }
    if (key === 'status --porcelain') return { stdout: '' }
    if (key.startsWith('show-ref')) return { code: 0 }
    if (key === 'log --format=%H main..feature') return { stdout: 'abc1234\n' }
    if (key.startsWith('merge --no-ff')) return { stdout: 'merged\n' }
    if (key === 'rev-parse HEAD') return { stdout: 'def5678\n' }
    return {}
  })
}

describe('merging a card branch back', () => {
  it('operator sees the merge skipped when the base checkout is no repository', () => {
    // Given a base checkout that belongs to no repository
    const { run } = mergeEnvironment({ 'rev-parse --show-toplevel': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is skipped and the reason names the missing repository
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('is not a git repository')
  })

  it('operator sees the merge skipped when the base checkout sits on another branch', () => {
    // Given a base checkout that is on another branch
    const { run } = mergeEnvironment({ 'symbolic-ref --quiet --short HEAD': { stdout: 'feature\n' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is skipped and the reason names the branch it found
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('the base checkout has branch feature')
  })

  it('operator sees the merge skipped when the base checkout has no branch', () => {
    // Given a base checkout in a detached HEAD state
    const { run } = mergeEnvironment({ 'symbolic-ref --quiet --short HEAD': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is skipped and the reason says that no branch is checked out
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('no branch checked out')
  })

  it('operator sees the merge skipped when the base checkout carries uncommitted changes', () => {
    // Given a base checkout with changes the operator did not commit
    const { run } = mergeEnvironment({ 'status --porcelain': { stdout: ' M file.txt\n' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is skipped instead of touching the operator's work
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('uncommitted changes')
  })

  it('operator sees the merge skipped when the card branch does not exist', () => {
    // Given a base checkout that knows no such branch
    const { run } = mergeEnvironment({ 'show-ref --verify --quiet refs/heads/feature': { code: 1 } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is skipped and the reason names the missing branch
    expect(attempt.status).toBe('skipped')
    expect(attempt.message).toContain('does not exist')
  })

  it('operator sees the merge reported as having nothing to merge', () => {
    // Given a card branch whose commits are already in the base branch
    const { run } = mergeEnvironment({ 'log --format=%H main..feature': { stdout: '' } })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the board says that there was nothing to merge
    expect(attempt.status).toBe('no-changes')
  })

  it('operator sees the merge reported as done with the commit it produced', () => {
    // Given a base checkout that can take the card branch
    const { run } = mergeEnvironment()

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the merge is reported with the commit it produced
    expect(attempt.status).toBe('merged')
    expect(attempt.commit).toBe('def5678')
  })

  it('operator sees the conflicting paths reported and the merge aborted', () => {
    // Given a merge that collides on one file
    const { run } = mergeEnvironment({
      'merge --no-ff -m merge the card branch feature': { code: 1, stderr: 'CONFLICT\n' },
      'diff --name-only --diff-filter=U': { stdout: 'src/file.txt\n' },
      'merge --abort': { code: 0 },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the conflict is reported with its path and the merge was undone
    expect(attempt.status).toBe('conflict')
    expect(attempt.conflicts).toEqual(['src/file.txt'])
    expect(attempt.message).toContain('was aborted')
  })

  it('operator sees the failure of the abort reported next to the conflict', () => {
    // Given a merge that collides and cannot be undone
    const { run } = mergeEnvironment({
      'merge --no-ff -m merge the card branch feature': { code: 1, stderr: 'CONFLICT\n' },
      'diff --name-only --diff-filter=U': { stdout: 'src/file.txt\n' },
      'merge --abort': { code: 1, stderr: 'the abort was refused' },
    })

    // When the card branch is merged back
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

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
    const attempt = mergeBranchInto(run, {
      repositoryRoot: '/repo',
      branch: 'feature',
      baseBranch: 'main',
      message: 'merge the card branch',
    })

    // Then the failure is reported with git's own words
    expect(attempt.status).toBe('failed')
    expect(attempt.message).toBe('the merge was refused')
  })
})

/** The card the isolation tests work with. */
const CARD = { cardId: 'card-1', title: 'Do the thing' }

/** The branch the card's run works on. */
const CARD_BRANCH = 'tasks-flow/do-the-thing-card-1'

/**
 * The answers of a repository that can hand out an isolated checkout.
 *
 * @param repo - the repository root the answers speak about.
 * @param overrides - the answers that differ from the default ones.
 * @returns the scripted git.
 */
function prepareEnvironment(repo: string, overrides: Record<string, Answer> = {}): ScriptedGit {
  const worktreePath = worktreePathFor(repo, CARD.cardId)
  return scriptedGit((cwd, args) => {
    const key = args.join(' ')
    const pinned = pinnedAnswer(overrides, key)
    if (pinned !== undefined) return pinned
    if (key === 'rev-parse --show-toplevel') return { stdout: `${repo}\n` }
    if (key === 'symbolic-ref --quiet --short HEAD') return { stdout: 'main\n' }
    if (key === 'rev-parse --verify main^{commit}') return { stdout: 'abc1234\n' }
    if (key === 'rev-parse HEAD') return { stdout: cwd === worktreePath ? 'abc1234\n' : 'abc1234\n' }
    if (key.startsWith('show-ref')) return { code: 1 }
    if (key === 'worktree list --porcelain') return { stdout: '' }
    if (key.startsWith('worktree add')) return { code: 0 }
    if (key === 'worktree prune') return { code: 0 }
    if (key.startsWith('merge-base --is-ancestor')) return { code: 1 }
    return {}
  })
}

describe('preparing the isolated checkout', () => {
  it('operator sees a card prepared on its own branch inside the project', () => {
    // Given a repository that holds no git directory of its own
    const repo = createTempRoot()
    const { run } = prepareEnvironment(repo)

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the card gets its own branch and its own checkout inside the project
    const isolation = preparation.isolation
    if (isolation === undefined) throw new Error('the isolated checkout was not prepared')
    expect(isolation.branch).toBe(CARD_BRANCH)
    expect(isolation.worktreePath).toBe(worktreePathFor(repo, CARD.cardId))
    expect(isolation.baseBranch).toBe('main')
    expect(isolation.merge.status).toBe('pending')
    expect(preparation.reason).toBeUndefined()
  })

  it('operator sees the board directory hidden in the local exclude list', () => {
    // Given a checkout that borrows the git directory of another one
    const repo = createTempRoot()
    const admin = join(repo, 'admin')
    writeFileSync(join(repo, '.git'), 'gitdir: admin\n', 'utf8')
    const { run } = prepareEnvironment(repo)

    // When the card's isolated checkout is prepared
    prepareCardIsolation(run, { cardId: CARD.cardId, title: CARD.title, workspacePath: repo })

    // Then the board's directory is hidden from the operator's checkout
    const excludeFile = join(admin, 'info', 'exclude')
    expect(existsSync(excludeFile)).toBe(true)
    expect(readFileSync(excludeFile, 'utf8')).toContain('/.dsh-tasks-flow/worktrees/')
  })

  it('operator sees a checkout that names no git directory left alone', () => {
    // Given a `.git` file that names no git directory
    const repo = createTempRoot()
    writeFileSync(join(repo, '.git'), 'this is not a git directory pointer\n', 'utf8')
    const { run } = prepareEnvironment(repo)

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the run still happens, and nothing was written to hide the directory
    expect(preparation.isolation?.branch).toBe(CARD_BRANCH)
    expect(existsSync(join(repo, 'admin'))).toBe(false)
  })

  it('operator sees the run continue when the exclude list cannot be written', () => {
    // Given a repository whose exclude path is a directory
    const repo = createTempRoot()
    mkdirSync(join(repo, '.git', 'info', 'exclude'), { recursive: true })
    const { run } = prepareEnvironment(repo)

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the run is prepared anyway; only the hiding of the directory is lost
    expect(preparation.isolation?.branch).toBe(CARD_BRANCH)
    expect(existsSync(join(repo, '.git', 'info', 'exclude'))).toBe(true)
  })

  it('operator sees the run refused when the base branch holds no commit', () => {
    // Given a repository without a single commit
    const repo = createTempRoot()
    const { run } = prepareEnvironment(repo, {
      'rev-parse --verify main^{commit}': { code: 1 },
      'rev-parse HEAD': { code: 1 },
    })

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the board says that there is nothing to branch from
    expect(preparation.isolation).toBeUndefined()
    expect(preparation.reason).toContain('no commit on branch main')
  })

  it('operator sees the run refused when the card branch cannot be reset', () => {
    // Given a card branch that is checked out somewhere else
    const repo = createTempRoot()
    const { run } = prepareEnvironment(repo, {
      'show-ref --verify --quiet refs/heads/tasks-flow/do-the-thing-card-1': { code: 0 },
      'merge-base --is-ancestor tasks-flow/do-the-thing-card-1 main': { code: 0 },
      'branch -f tasks-flow/do-the-thing-card-1 abc1234': { code: 1, stderr: 'the branch is checked out' },
    })

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the board says that the branch could not be reset
    expect(preparation.isolation).toBeUndefined()
    expect(preparation.reason).toContain('could not be reset onto main')
  })

  it('operator sees the run refused when the checkout cannot be created', () => {
    // Given a git that refuses to add the worktree
    const repo = createTempRoot()
    const { run } = prepareEnvironment(repo, {
      'worktree add -b tasks-flow/do-the-thing-card-1': { code: 1, stderr: 'the path already exists' },
    })

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the board says that the checkout could not be created
    expect(preparation.isolation).toBeUndefined()
    expect(preparation.reason).toContain('could not be created')
  })

  it('operator sees the run refused when the checkout holds no commit', () => {
    // Given a worktree that was added but holds no commit
    const repo = createTempRoot()
    const worktreePath = worktreePathFor(repo, CARD.cardId)
    const { run } = scriptedGit((cwd, args) => {
      const key = args.join(' ')
      if (key === 'rev-parse --show-toplevel') return { stdout: `${repo}\n` }
      if (key === 'symbolic-ref --quiet --short HEAD') return { stdout: 'main\n' }
      if (key === 'rev-parse --verify main^{commit}') return { stdout: 'abc1234\n' }
      if (key === 'rev-parse HEAD') return cwd === worktreePath ? { code: 1 } : { stdout: 'abc1234\n' }
      if (key.startsWith('show-ref')) return { code: 1 }
      if (key === 'worktree list --porcelain') return { stdout: '' }
      if (key.startsWith('worktree add')) return { code: 0 }
      return {}
    })

    // When the card's isolated checkout is prepared
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the board says that the checkout holds no commit
    expect(preparation.isolation).toBeUndefined()
    expect(preparation.reason).toContain('holds no commit')
  })

  it('operator sees the checkout of an interrupted run removed before the next one', () => {
    // Given the checkout a previous run left behind
    const repo = createTempRoot()
    const worktreePath = worktreePathFor(repo, CARD.cardId)
    mkdirSync(worktreePath, { recursive: true })
    writeFileSync(join(worktreePath, 'leftover.txt'), 'work of the interrupted run\n', 'utf8')
    const { run, calls } = prepareEnvironment(repo, {
      'worktree list --porcelain': { stdout: `worktree ${worktreePath}\n` },
    })

    // When the card's isolated checkout is prepared again
    const preparation = prepareCardIsolation(run, {
      cardId: CARD.cardId,
      title: CARD.title,
      workspacePath: repo,
    })

    // Then the stale checkout is gone and the new one is prepared
    expect(preparation.isolation?.branch).toBe(CARD_BRANCH)
    expect(existsSync(worktreePath)).toBe(false)
    expect(calls.some(call => call.includes('worktree remove --force'))).toBe(true)
  })
})

describe('settling the isolated checkout', () => {
  it('operator sees the run reported as failed when the leftovers cannot be committed', () => {
    // Given an isolated checkout whose work cannot be staged
    const repo = createTempRoot()
    const isolation = {
      branch: CARD_BRANCH,
      worktreePath: worktreePathFor(repo, CARD.cardId),
      repositoryRoot: repo,
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: { status: 'pending' as const },
    }
    const { run } = scriptedGit((_cwd, args) => {
      if (args[0] === 'add') return { code: 1, stderr: 'the index is locked' }
      return {}
    })

    // When the run is settled
    const settled = settleCardIsolation(run, isolation, {
      cardId: CARD.cardId,
      title: CARD.title,
    })

    // Then the card says that the work could not be committed
    expect(settled.merge.status).toBe('failed')
    expect(settled.merge.message).toContain('could not be committed')
  })
})

describe('the stored isolation record', () => {
  it('operator sees the isolation modes of this build named', () => {
    // Given the mode names a stored configuration may carry
    const stored = ['off', 'worktree', 'clone']

    // When the stored names are asked about
    const known = stored.map(name => isBranchIsolationMode(name))

    // Then the two modes of this build are recognized and the third one is not
    expect(known).toEqual([true, true, false])
  })

  it('operator sees a stored record keep only the paths it can trust', () => {
    // Given a record whose conflict list mixes paths with rubbish
    // When the record is read
    const record = normalizeCardIsolation({
      branch: CARD_BRANCH,
      worktreePath: '/repo/.dsh-tasks-flow/worktrees/card-1',
      repositoryRoot: '/repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: {
        status: 'conflict',
        conflicts: ['src/file.txt', 42, '   ', 'src/other.txt'],
        message: 'the merge conflicted',
      },
    })

    // Then only the readable conflict paths and the message survive
    expect(record?.merge.status).toBe('conflict')
    expect(record?.merge.conflicts).toEqual(['src/file.txt', 'src/other.txt'])
    expect(record?.merge.message).toBe('the merge conflicted')
  })
})
