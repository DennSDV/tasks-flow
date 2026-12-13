/**
 * The host check of a project's test infrastructure: the probe that answers,
 * without a model, whether a workspace can be tested at all.
 *
 * The probe reads the test passport (`.dsh-tasks-flow/test.json`) FROM THE
 * BASE BRANCH with `git show refs/heads/<base>:...` and looks for the stack
 * markers in the base tree with `git ls-tree`. It never reads the operator's
 * working copy: the passport is what the board runs as the card's test, so the
 * card must not be able to substitute it with an uncommitted or branch-local
 * file (the anti-tamper rule of the design
 * `docs/design/2026-12-13-test-infrastructure-bootstrap.md`). The git plumbing
 * is reused from the branch-isolation layer (`git-branch.ts`); nothing here
 * shells out on its own.
 *
 * The outcomes, and what each one means for the board:
 *
 * - `ready` — the base branch carries a valid passport, and the runner file it
 *   declares exists in the base tree (when one is declared);
 * - `missing` — no passport: the project has code (a stack marker) or the
 *   branch cannot be read at all, and the test infrastructure has to be built;
 * - `broken` — a passport is there but unusable: it does not parse, or it
 *   names a runner the base tree does not hold;
 * - `no-code` — neither a passport nor a single stack marker: there is nothing
 *   a test could judge, so the board must not ask for infrastructure.
 *
 * Every failure mode — not a repository, an absent branch, an empty repository,
 * a failing git command — is an outcome with a reason, never an exception.
 */
import { readdirSync } from 'node:fs'
import { resolveBaseBranch } from '../core/branch-isolation.ts'
import { parseTestPassport, type TestPassport } from '../core/test-passport.ts'
import { commitOfRef, createGitRunner, currentBranchOf, repositoryRootOf, type GitRunner } from './git-branch.ts'

/** The passport file, relative to the repository root. */
export const TEST_PASSPORT_PATH = '.dsh-tasks-flow/test.json'

/** What the probe knows about the project's test infrastructure. */
export type TestInfraStatus = 'ready' | 'missing' | 'broken' | 'no-code'

/** The full answer of one probe. */
export interface TestInfraProbeResult {
  /** The outcome of the check. */
  status: TestInfraStatus
  /** The passport that was read, whenever one parsed (broken included). */
  passport?: TestPassport
  /** Why the board got this answer, in one line. */
  reason?: string
}

/** The stack markers that say a tree holds code the board could test. */
export const STACK_MARKERS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'Makefile'] as const

/**
 * Whether a top-level file name marks a code stack: one of the known markers,
 * or a solution file (`*.sln`).
 *
 * @param name - the file name as the tree or the directory lists it.
 * @returns whether the name marks code.
 */
function isStackMarker(name: string): boolean {
  if ((STACK_MARKERS as readonly string[]).includes(name)) return true
  return name.toLowerCase().endsWith('.sln')
}

/**
 * The marker probe for a workspace that is not a git repository.
 *
 * Without git there is no base branch to read a passport from, so the working
 * directory is consulted for markers ONLY: their absence still means the
 * workspace holds no code, while their presence means a passport the board
 * cannot trust from the working copy is simply missing from version control.
 *
 * @param workspacePath - the directory to look at.
 * @returns the probe result.
 */
function probeOutsideRepository(workspacePath: string): TestInfraProbeResult {
  let names: string[] = []
  try {
    names = readdirSync(workspacePath)
  } catch {
    // A directory that cannot be listed carries no evidence of code.
  }
  if (names.some(isStackMarker)) {
    return { status: 'missing', reason: 'the workspace is not a git repository, so no test passport could be read from a base branch' }
  }
  return { status: 'no-code', reason: 'the workspace holds no git repository and no code stack marker, so there is nothing to test' }
}

/**
 * Check one workspace's test infrastructure against its base branch.
 *
 * @param options - the workspace to check and the base branch to read from
 *   (blank means the repository's current branch, as branch isolation does).
 * @returns the outcome of the probe: status, the passport when one parsed, and
 *   a one-line reason when the answer needs one.
 */
export function probeTestInfra(options: {
  workspacePath: string
  baseBranch?: string
  /** The git runner; the host runner by default, injectable for tests. */
  git?: GitRunner
}): TestInfraProbeResult {
  const git = options.git ?? createGitRunner()
  const repositoryRoot = repositoryRootOf(git, options.workspacePath)
  if (repositoryRoot === undefined) return probeOutsideRepository(options.workspacePath)

  const baseBranch = resolveBaseBranch(options.baseBranch, currentBranchOf(git, repositoryRoot))
  const baseRef = `refs/heads/${baseBranch}`
  if (commitOfRef(git, repositoryRoot, baseRef) === undefined) {
    return { status: 'missing', reason: `the base branch ${baseBranch} does not exist or holds no commit, so no test passport could be read from it` }
  }

  const shown = git(repositoryRoot, ['show', `${baseRef}:${TEST_PASSPORT_PATH}`])
  if (shown.code !== 0) {
    // The base tree answers for the files; the working copy never does.
    const listed = git(repositoryRoot, ['ls-tree', '--name-only', baseRef])
    if (listed.code !== 0) {
      return { status: 'missing', reason: `the tree of the base branch ${baseBranch} could not be read: ${listed.stderr.trim() || listed.stdout.trim()}` }
    }
    const names = listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
    if (names.some(isStackMarker)) {
      return { status: 'missing', reason: `the base branch ${baseBranch} carries no test passport at ${TEST_PASSPORT_PATH}` }
    }
    return { status: 'no-code', reason: `the base branch ${baseBranch} carries no test passport and no code stack marker, so there is nothing to test` }
  }

  const passport = parseTestPassport(shown.stdout)
  if (passport === null) {
    return { status: 'broken', reason: `the test passport ${TEST_PASSPORT_PATH} of the base branch ${baseBranch} is not a valid passport` }
  }
  if (passport.runner !== undefined) {
    const declared = git(repositoryRoot, ['cat-file', '-e', `${baseRef}:${passport.runner}`])
    if (declared.code !== 0) {
      return { status: 'broken', reason: `the runner ${passport.runner} named by the test passport does not exist in the base branch ${baseBranch}`, passport }
    }
  }
  return { status: 'ready', passport }
}
