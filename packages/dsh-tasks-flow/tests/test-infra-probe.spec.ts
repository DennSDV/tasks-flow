/**
 * The host check of a project's test infrastructure: the probe reads the test
 * passport FROM THE BASE BRANCH (`git show refs/heads/<base>:...`), never from
 * the operator's working copy, so a card can never substitute its own test by
 * committing to its branch — the anti-tamper rule of the design.
 *
 * These cases drive the REAL git against throwaway repositories, the way the
 * branch-isolation suites do. The outcomes the probe owns:
 *
 * - `ready`: a valid passport in the base tree (and the declared runner file
 *   exists there);
 * - `missing`: no passport while the base tree carries code (a stack marker)
 *   or the base branch cannot be read at all;
 * - `broken`: a passport that does not parse, or one naming a runner the base
 *   tree does not hold;
 * - `no-code`: neither a passport nor a single stack marker anywhere.
 *
 * A failing git command is an outcome, never a crash.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGitRunner } from '../src/host/git-branch.ts'
import { probeTestInfra, TEST_PASSPORT_PATH } from '../src/host/test-infra.ts'

const git = createGitRunner()

/** Real git needs more than vitest's default on a loaded machine. */
const GIT_TEST_TIMEOUT_MS = 60_000

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

/** Creates a throwaway repository on a `main` branch with one committed file. */
function createRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-infra-'))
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
  return repo
}

/** Writes a file in the working copy and commits it on the current branch. */
function commitFile(repo: string, relativePath: string, content: string): void {
  const path = join(repo, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf8')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', `test: commit ${relativePath}`])
}

/** Writes a file in the working copy WITHOUT committing it. */
function writeWorkingFile(repo: string, relativePath: string, content: string): void {
  const path = join(repo, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

/** A passport body for the given command. */
function passportJson(command: string, extra?: Record<string, unknown>): string {
  return JSON.stringify({ command, reportPath: '.dsh-tasks-flow/test-report.json', ...extra })
}

describe('the test infrastructure probe', () => {
  it('operator opens a project whose base branch carries a valid passport sees ready with that passport', () => {
    // Given a repository whose base branch holds a passport and a stack marker
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, TEST_PASSPORT_PATH, passportJson('node scripts/board-test.mjs'))

    // When the board probes the infrastructure
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the infrastructure is ready and the passport travels with it
    expect(probe.status).toBe('ready')
    expect(probe.passport?.command).toBe('node scripts/board-test.mjs')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a project whose passport declares an existing runner file sees ready', () => {
    // Given a passport naming a runner that lives in the base tree
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, 'scripts/board-test.mjs', 'console.log(1)\n')
    commitFile(repo, TEST_PASSPORT_PATH, passportJson('node scripts/board-test.mjs', { runner: 'scripts/board-test.mjs' }))

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the declared runner is found and the project is ready
    expect(probe.status).toBe('ready')
    expect(probe.passport?.runner).toBe('scripts/board-test.mjs')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a project whose passport declares a runner missing from the base tree sees broken', () => {
    // Given a valid passport naming a runner the base tree does not hold
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, TEST_PASSPORT_PATH, passportJson('node scripts/board-test.mjs', { runner: 'scripts/gone.mjs' }))

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the passport is reported broken, with its parsed body for the board
    expect(probe.status).toBe('broken')
    expect(probe.passport?.command).toBe('node scripts/board-test.mjs')
    expect(probe.reason).toContain('scripts/gone.mjs')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a project whose passport does not parse sees broken', () => {
    // Given a passport file whose JSON is unusable and one whose schema is
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, TEST_PASSPORT_PATH, 'not json {{{\n')

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the passport is broken, not missing
    expect(probe.status).toBe('broken')
    expect(probe.reason).toContain(TEST_PASSPORT_PATH)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a project whose passport has no command sees broken', () => {
    // Given a JSON object in the passport path that lacks the required command
    const repo = createRepository()
    commitFile(repo, 'pyproject.toml', '[project]\n')
    commitFile(repo, TEST_PASSPORT_PATH, JSON.stringify({ reportPath: 'r.json' }))

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then an unusable passport is a broken passport
    expect(probe.status).toBe('broken')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a code project with no passport at all sees missing', () => {
    // Given a base tree carrying a stack marker but no passport
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, 'src/index.ts', 'export const x = 1\n')

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the test infrastructure is simply not there yet
    expect(probe.status).toBe('missing')
    expect(probe.passport).toBeUndefined()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a .NET project sees the solution marker count as code', () => {
    // Given a base tree whose only stack marker is a solution file
    const repo = createRepository()
    commitFile(repo, 'App.sln', 'Microsoft Visual Studio Solution File\n')

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the project has code and is missing its passport, not codeless
    expect(probe.status).toBe('missing')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator opens a project with neither a passport nor a single stack marker sees no-code', () => {
    // Given a base tree that holds only prose
    const repo = createRepository()
    commitFile(repo, 'README.md', '# notes\n')

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then there is nothing a test could judge
    expect(probe.status).toBe('no-code')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator tampers with the passport in the working copy and the probe still reads the base branch', () => {
    // Given a valid passport in the base branch and a DIFFERENT valid one
    // written over the working copy without committing it
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, TEST_PASSPORT_PATH, passportJson('node scripts/board-test.mjs'))
    writeWorkingFile(repo, TEST_PASSPORT_PATH, passportJson('echo tampered'))

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the base branch wins: the working copy never substitutes the test
    expect(probe.status).toBe('ready')
    expect(probe.passport?.command).toBe('node scripts/board-test.mjs')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator leaves an uncommitted passport in the working copy of a passport-less project and the probe says missing', () => {
    // Given a code project whose base branch has no passport, while the
    // working copy carries one that was never committed
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    writeWorkingFile(repo, TEST_PASSPORT_PATH, passportJson('node sneaky.mjs'))

    // When the board probes
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })

    // Then the uncommitted passport does not make the project ready
    expect(probe.status).toBe('missing')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator names a base branch other than the current one and the probe reads the named branch', () => {
    // Given a repository whose `main` holds a passport and whose checked-out
    // `dev` branch was cut without one
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')
    commitFile(repo, TEST_PASSPORT_PATH, passportJson('node base-runner.mjs'))
    git(repo, ['checkout', '-b', 'dev'])
    git(repo, ['rm', '-r', '--cached', TEST_PASSPORT_PATH])
    git(repo, ['commit', '-m', 'test: drop the passport on dev'])

    // When the board probes with the base branch named
    const onBase = probeTestInfra({ workspacePath: repo, baseBranch: 'main' })
    const onCurrent = probeTestInfra({ workspacePath: repo, baseBranch: 'dev' })

    // Then the passport is read from the branch the board names, not from the
    // one that happens to be checked out
    expect(onBase.status).toBe('ready')
    expect(onBase.passport?.command).toBe('node base-runner.mjs')
    expect(onCurrent.status).toBe('missing')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator probes a repository whose base branch does not exist sees missing instead of a crash', () => {
    // Given a normal repository and a base branch name that is not there
    const repo = createRepository()
    commitFile(repo, 'package.json', '{}\n')

    // When the board probes the absent branch
    const probe = probeTestInfra({ workspacePath: repo, baseBranch: 'no-such-branch' })

    // Then the answer is missing, with a reason
    expect(probe.status).toBe('missing')
    expect(probe.reason).toContain('no-such-branch')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator probes a repository without a single commit sees missing instead of a crash', () => {
    // Given a freshly initialized repository holding nothing
    const repo = createRepository()

    // When the board probes it
    const probe = probeTestInfra({ workspacePath: repo })

    // Then there is no base tree to read, reported as missing
    expect(probe.status).toBe('missing')
    expect(existsSync(join(repo, '.git'))).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)

  it('operator probes a plain directory that holds code sees missing', () => {
    // Given a directory that is no repository but carries a stack marker
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-infra-plain-'))
    tempRoots.push(root)
    writeFileSync(join(root, 'Cargo.toml'), '[package]\n', 'utf8')

    // When the board probes it
    const probe = probeTestInfra({ workspacePath: root })

    // Then the code is seen and the passport is asked for
    expect(probe.status).toBe('missing')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator probes a plain directory without any code sees no-code', () => {
    // Given an empty directory that belongs to no repository
    const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-infra-plain-'))
    tempRoots.push(root)

    // When the board probes it
    const probe = probeTestInfra({ workspacePath: root })

    // Then there is nothing to test
    expect(probe.status).toBe('no-code')
  }, GIT_TEST_TIMEOUT_MS)
})
