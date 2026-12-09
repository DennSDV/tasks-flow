import { describe, expect, it } from 'vitest'
import {
  branchNameFor,
  conflictResolutionPromptSection,
  isolationPromptSection,
  normalizeCardIsolation,
  resolveBaseBranch,
  type CardIsolation,
} from '../src/core/branch-isolation.ts'

function isolation(overrides: Partial<CardIsolation> = {}): CardIsolation {
  return {
    branch: 'tasks-flow/fix-login-card-123',
    worktreePath: 'D:\\repo\\.worktrees\\card-123',
    repositoryRoot: 'D:\\repo',
    baseBranch: 'main',
    baseCommit: 'abc1234',
    merge: { status: 'pending' },
    ...overrides,
  }
}

describe('branchNameFor', () => {
  it('operator sees the branch named after the card title and the card id', () => {
    // Given a card titled after what it does
    const taskId = 'card-1234'
    const title = 'Fix login'

    // When the branch name is built
    const branch = branchNameFor(taskId, title)

    // Then the name carries the slug and the short card id
    expect(branch).toBe('tasks-flow/fix-login-card-123')
  })

  it('operator sees punctuation runs collapsed into single dashes', () => {
    // Given a title full of punctuation and repeated spaces
    const title = 'Fix: the  login   flow!!'

    // When the branch name is built
    const branch = branchNameFor('card-1234', title)

    // Then every run of unusable characters becomes one dash
    expect(branch).toBe('tasks-flow/fix-the-login-flow-card-123')
  })

  it('operator sees a long title truncated to forty slug characters', () => {
    // Given a title longer than the slug budget
    const title = 'a'.repeat(60)

    // When the branch name is built
    const branch = branchNameFor('card-1234', title)

    // Then the slug stops at forty characters and the short id still follows
    expect(branch).toBe(`tasks-flow/${'a'.repeat(40)}-card-123`)
  })

  it('operator sees the card placeholder when the title carries no usable word', () => {
    // Given a title made of punctuation only
    const title = '---'

    // When the branch name is built
    const branch = branchNameFor('card-1234', title)

    // Then the slug is the fixed placeholder
    expect(branch).toBe('tasks-flow/card-card-123')
  })

  it('operator never sees a branch name that starts with a dash', () => {
    // Given titles that would slug into a leading dash
    const titles = ['---leading', '...dots', '']

    // When the branch names are built
    const branches = titles.map(title => branchNameFor('card-1234', title))

    // Then every name starts with the fixed prefix and holds no illegal shape
    for (const branch of branches) {
      expect(branch.startsWith('-')).toBe(false)
      expect(branch.startsWith('tasks-flow/')).toBe(true)
      expect(branch).not.toContain('..')
      expect(branch).not.toContain(' ')
    }
  })
})

describe('resolveBaseBranch', () => {
  it('operator sees the configured base branch win', () => {
    // Given a configured base branch and a different current branch
    const configured = ' release '
    const current = 'feature/other'

    // When the base branch is resolved
    const base = resolveBaseBranch(configured, current)

    // Then the configured branch wins, trimmed
    expect(base).toBe('release')
  })

  it('operator sees the current branch of the repository answer', () => {
    // Given no configured base branch
    const configured = undefined
    const current = 'develop'

    // When the base branch is resolved
    const base = resolveBaseBranch(configured, current)

    // Then the repository's own branch answers
    expect(base).toBe('develop')
  })

  it('operator sees a detached HEAD ignored', () => {
    // Given a repository in the detached HEAD state
    const configured = undefined
    const current = 'HEAD'

    // When the base branch is resolved
    const base = resolveBaseBranch(configured, current)

    // Then the detached state names no branch and does not become the target
    expect(base).toBe('main')
  })

  it('operator sees main when nothing is known', () => {
    // Given neither a configured branch nor a current branch
    const configured = '   '
    const current = undefined

    // When the base branch is resolved
    const base = resolveBaseBranch(configured, current)

    // Then the fixed default answers
    expect(base).toBe('main')
  })
})

describe('normalizeCardIsolation', () => {
  it('operator sees a malformed isolation record dropped', () => {
    // Given records that miss one of their required facts
    const missing = { branch: 'tasks-flow/x-1', worktreePath: 'D:\\wt', repositoryRoot: 'D:\\repo', baseBranch: 'main' }
    const notAnObject = 'tasks-flow/x-1'

    // When the records are normalized
    const droppedMissing = normalizeCardIsolation(missing)
    const droppedType = normalizeCardIsolation(notAnObject)

    // Then both are dropped instead of being repaired with invented values
    expect(droppedMissing).toBeUndefined()
    expect(droppedType).toBeUndefined()
  })

  it('operator sees a good isolation record kept', () => {
    // Given a stored isolation record with every required fact
    const stored = {
      branch: 'tasks-flow/fix-login-card-123',
      worktreePath: 'D:\\repo\\.worktrees\\card-123',
      repositoryRoot: 'D:\\repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: { status: 'merged', commit: 'abc1234' },
    }

    // When the record is normalized
    const normalized = normalizeCardIsolation(stored)

    // Then every fact survives
    expect(normalized).toEqual(stored)
  })

  it('operator sees a missing merge outcome default to pending', () => {
    // Given a stored isolation record without a merge outcome
    const stored = {
      branch: 'tasks-flow/fix-login-card-123',
      worktreePath: 'D:\\repo\\.worktrees\\card-123',
      repositoryRoot: 'D:\\repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
    }

    // When the record is normalized
    const normalized = normalizeCardIsolation(stored)

    // Then the outcome is pending
    expect(normalized?.merge).toEqual({ status: 'pending' })
  })

  it('operator sees an unknown merge status downgraded to pending', () => {
    // Given a stored isolation record with a status outside the closed set
    const stored = {
      branch: 'tasks-flow/fix-login-card-123',
      worktreePath: 'D:\\repo\\.worktrees\\card-123',
      repositoryRoot: 'D:\\repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: { status: 'half-merged' },
    }

    // When the record is normalized
    const normalized = normalizeCardIsolation(stored)

    // Then the outcome is pending instead of an unknown status
    expect(normalized?.merge.status).toBe('pending')
  })

  it('operator sees a conflicts value that is not an array dropped', () => {
    // Given a stored isolation record whose conflicts are not a list
    const stored = {
      branch: 'tasks-flow/fix-login-card-123',
      worktreePath: 'D:\\repo\\.worktrees\\card-123',
      repositoryRoot: 'D:\\repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: { status: 'conflict', conflicts: 'src/app.ts' },
    }

    // When the record is normalized
    const normalized = normalizeCardIsolation(stored)

    // Then the conflicts are gone and the rest of the outcome survives
    expect(normalized?.merge.status).toBe('conflict')
    expect(normalized?.merge.conflicts).toBeUndefined()
  })

  it('operator sees the conflicts list capped at fifty entries', () => {
    // Given a stored isolation record with more conflicts than the board keeps
    const stored = {
      branch: 'tasks-flow/fix-login-card-123',
      worktreePath: 'D:\\repo\\.worktrees\\card-123',
      repositoryRoot: 'D:\\repo',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      merge: { status: 'conflict', conflicts: Array.from({ length: 80 }, (_, index) => `src/file-${index}.ts`) },
    }

    // When the record is normalized
    const normalized = normalizeCardIsolation(stored)

    // Then the list stops at fifty paths
    expect(normalized?.merge.conflicts).toHaveLength(50)
    expect(normalized?.merge.conflicts?.[49]).toBe('src/file-49.ts')
  })
})

describe('isolationPromptSection', () => {
  it('operator sees the branch and the worktree path named', () => {
    // Given a card run that works in an isolated checkout
    const card = isolation()

    // When the prompt section is rendered
    const section = isolationPromptSection(card)

    // Then the section names the branch and the checkout literally
    expect(section).toContain(card.branch)
    expect(section).toContain(card.worktreePath)
    expect(section).toContain(card.baseBranch)
    expect(section).toContain(card.baseCommit)
  })

  it('operator sees the rules of the isolated run stated in English', () => {
    // Given a card run that works in an isolated checkout
    const card = isolation()

    // When the prompt section is rendered
    const section = isolationPromptSection(card)

    // Then the section is English only and names what the run must not do
    expect(section).not.toMatch(/[\u3000-\u9fff]/)
    expect(section).toContain('Do not switch to another branch')
    expect(section).toContain('do not push')
    expect(section).toContain('untouched')
  })

  it('operator sees the conflict phase allow the model to merge the base branch into its own', () => {
    // Given a card run that resolves a merge conflict
    const card = isolation()

    // When the prompt section is rendered for that phase
    const section = isolationPromptSection(card, { phase: 'conflict' })

    // Then the model may merge the base branch into its own branch, but the
    // merge back into the base branch stays the board's
    expect(section).not.toMatch(/[\u3000-\u9fff]/)
    expect(section).toContain('You MAY merge main into tasks-flow/fix-login-card-123 yourself')
    expect(section).toContain('Do not merge tasks-flow/fix-login-card-123 into main')
    // And the ordinary phase still forbids every merge of its own
    expect(isolationPromptSection(card)).toContain('do not merge tasks-flow/fix-login-card-123 into main yourself')
  })
})

describe('conflictResolutionPromptSection', () => {
  it('operator sees the model told how to find, resolve and commit the conflict', () => {
    // Given a card run that resolves a merge conflict
    const card = isolation()

    // When the instruction of the resolution is rendered
    const section = conflictResolutionPromptSection(card)

    // Then it names the steps that make the resolution travel with the merge
    expect(section).not.toMatch(/[\u3000-\u9fff]/)
    expect(section).toContain('git diff --name-only --diff-filter=U')
    expect(section).toContain('git add')
    expect(section).toContain('commit the resolution on the branch tasks-flow/fix-login-card-123')
    // And the merge back into the base branch stays the board's
    expect(section).toContain('Do not merge tasks-flow/fix-login-card-123 into main')
  })
})
