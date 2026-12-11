/**
 * The board's own test runner: the process the board starts to find out
 * whether a change works.
 *
 * The cases below run a REAL stub process — a small node script that writes a
 * report, or does not write one — so the rules of the contract are checked
 * against what really happens on disk, not against a stub of the runner.
 *
 * The rules the runner owns:
 *
 * - the report decides: red is exactly one failed check;
 * - a missing report, a report that does not parse and a report without a
 *   single check are all "no report was received", which is not red;
 * - a non-zero exit code and a skipped check are recorded and never red;
 * - a script that runs past its timeout is stopped, and the card waits for a
 *   person;
 * - a board with no command has no test at all.
 */
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runTestScript, boardTestSettingsOf, testResultOf, type BoardTestSettings } from '../src/host/test-runner.ts'
import { TEST_REPORT_ENV_VAR } from '../src/core/test-report.ts'

/** The stub scripts run fast; the timeout case gets a short bound of its own. */
const RUNNER_TEST_TIMEOUT_MS = 60_000

let scratch: string

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-test-runner-'))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/**
 * The stub script: it writes the report it was told to write and ends with the
 * exit code it was told to end with.
 *
 * @param body - the body of the script, as javascript.
 * @returns the command that runs the script.
 */
function stubScript(body: string): string {
  const path = join(scratch, `stub-${Math.random().toString(36).slice(2)}.mjs`)
  writeFileSync(path, body, 'utf8')
  return `node "${path}"`
}

/**
 * A stub that writes the given report and ends with the given code.
 *
 * @param report - the JSON text of the report, or undefined to write none.
 * @param exitCode - the code the script ends with.
 * @returns the command that runs the script.
 */
function stubWriting(report: string | undefined, exitCode = 0): string {
  return stubScript(`
import { writeFileSync } from 'node:fs'
const report = process.env.${TEST_REPORT_ENV_VAR}
${report === undefined ? '' : `writeFileSync(report, ${JSON.stringify(report)}, 'utf8')`}
process.exit(${exitCode})
`)
}

describe('the board test runner', () => {
  it('a report without a failed check is a passed test', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'typecheck', status: 'passed' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('passed')
    expect(run.checks).toEqual([{ name: 'typecheck', status: 'passed' }])
    expect(run.exitCode).toBe(0)
    expect(run.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('a report with one failed check is a red test', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'typecheck', status: 'passed' }, { name: 'unit', status: 'failed', message: '3 tests failed' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('failed')
    expect(run.checks).toHaveLength(2)
  })

  it('a skipped check is recorded and stays green', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'e2e', status: 'skipped' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('passed')
    expect(run.checks).toEqual([{ name: 'e2e', status: 'skipped' }])
  })

  it('a non-zero exit code with green checks stays green and is recorded', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'unit', status: 'passed' }] }), 3),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('passed')
    expect(run.exitCode).toBe(3)
  })

  it('a missing report file is no report, not a red test', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(undefined),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
    expect(run.error).toBeTruthy()
  })

  it('a report that does not parse is no report', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting('not json at all'),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
  })

  it('a report without a single check is no report', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
  })

  it('a script that runs past its timeout is stopped and the card waits for a person', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubScript('setTimeout(() => {}, 60000)'),
      cwd: scratch,
      reportPath,
      timeoutMs: 1_000,
    })

    expect(run.outcome).toBe('timeout')
    expect(run.checks).toBeUndefined()
  })

  it('a board with no command has no test at all', async () => {
    const run = await runTestScript({
      command: '   ',
      cwd: scratch,
      reportPath: join(scratch, 'report.json'),
      timeoutMs: 30_000,
    })

    expect(run.outcome).toBe('not-configured')
    expect(run.durationMs).toBe(0)
  })

  it('the script learns the absolute path of its report from the environment', async () => {
    const reportPath = join(scratch, 'nested', 'report.json')
    const command = stubScript(`
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
const report = process.env.${TEST_REPORT_ENV_VAR}
mkdirSync(dirname(report), { recursive: true })
writeFileSync(report, JSON.stringify({ checks: [{ name: 'unit', status: 'passed' }] }), 'utf8')
`)
    const run = await runTestScript({
      command,
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
      env: { [TEST_REPORT_ENV_VAR]: reportPath },
    })

    expect(run.outcome).toBe('passed')
    expect(existsSync(reportPath)).toBe(true)
  })

  it('the tail of the output is bounded, and the reason survives in it', async () => {
    const reportPath = join(scratch, 'report.json')
    const command = stubScript(`
process.stdout.write('x'.repeat(50000))
process.stdout.write('\\nTHE REASON\\n')
process.exit(1)
`)
    const run = await runTestScript({
      command,
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
      outputTailLimit: 500,
    })

    expect(run.outputTail).toBeDefined()
    expect(run.outputTail?.length).toBeLessThanOrEqual(500)
    expect(run.outputTail).toContain('THE REASON')
  })

  it('the record of a run carries everything the card shows', async () => {
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'unit', status: 'failed', message: 'boom' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })
    const result = testResultOf(run, { command: 'npm test', commit: 'abc123', attempt: 2, ranAt: 1_700_000_000_000 })

    expect(result.outcome).toBe('failed')
    expect(result.command).toBe('npm test')
    expect(result.commit).toBe('abc123')
    expect(result.attempt).toBe(2)
    expect(result.ranAt).toBe(1_700_000_000_000)
    expect(result.exitCode).toBe(0)
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
    expect(result.checks).toEqual([{ name: 'unit', status: 'failed', message: 'boom' }])
  })
})

describe('the settings of the board test', () => {
  it('a board without settings has no command and the default timeout', () => {
    const settings = boardTestSettingsOf()
    expect(settings.command).toBe('')
    expect(settings.reportPath).toBe('')
    expect(settings.timeoutMinutes).toBe(60)
  })

  it('the settings the board reads are the ones it was given', () => {
    const settings: BoardTestSettings = boardTestSettingsOf({ command: 'npm test', reportPath: 'reports/test.json', timeoutMinutes: 5 })
    expect(settings.command).toBe('npm test')
    expect(settings.reportPath).toBe('reports/test.json')
    expect(settings.timeoutMinutes).toBe(5)
  })
})

describe('the board test runner in a real checkout', () => {
  it('a card without isolation is tested at the HEAD of the working copy, and the working copy is never written to', async () => {
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const repository = createScenarioRepository({ name: 'runner-repo' })
    try {
      // Given a working copy with a committed file
      const before = join(repository.repo, 'base.txt')

      // When the board tests a card that has no isolation
      const { runCardTest } = await import('../src/host/test-runner.ts')
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-1',
        workspacePath: repository.repo,
        settings: { command: 'node -e ""', reportPath: 'report.json', timeoutMinutes: 1 },
      })

      // Then the card has no report, and the working copy is untouched
      expect(result.outcome).toBe('no-report')
      expect(existsSync(before)).toBe(true)
      expect(existsSync(join(repository.repo, 'report.json'))).toBe(false)
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('a board with no command does not even open a checkout', async () => {
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-nocmd' })
    try {
      const { runCardTest } = await import('../src/host/test-runner.ts')
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-2',
        workspacePath: repository.repo,
        settings: { command: '', reportPath: 'report.json', timeoutMinutes: 1 },
      })

      expect(result.outcome).toBe('not-configured')
      expect(result.commit).toBeUndefined()
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('an isolated card is tested at the tip of its own branch, and the checkout is gone afterwards', async () => {
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const { runCardTest } = await import('../src/host/test-runner.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-branch' })
    try {
      // Given a card whose branch carries work of its own
      const branch = 'tasks-flow/fix-login-card-runner'
      repository.git(repository.repo, ['checkout', '-b', branch])
      repository.writeFile(repository.repo, 'feature.txt', 'the work of the card\n')
      repository.commitAll(repository.repo, 'the work of the card')
      const tip = repository.git(repository.repo, ['rev-parse', 'HEAD']).stdout.trim()

      // When the board tests the card
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-3',
        isolation: {
          branch,
          worktreePath: join(repository.repo, '.dsh-tasks-flow', 'worktrees', 'card-runner-3'),
          repositoryRoot: repository.repo,
          baseBranch: 'main',
          baseCommit: tip,
          merge: { status: 'pending' },
        },
        settings: {
          // The script reads the tree it runs in and writes what it saw.
          command: 'node -e "const fs=require(\'fs\');fs.writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'feature\',status:fs.existsSync(\'feature.txt\')?\'passed\':\'failed\'}]}))"',
          reportPath: 'report.json',
          timeoutMinutes: 1,
        },
      })

      // Then the test saw the work of the card, and the checkout is gone
      expect(result.outcome).toBe('passed')
      expect(result.commit).toBe(tip)
      expect(existsSync(join(repository.repo, '.dsh-tasks-flow', 'worktrees', 'test-card-runner-3'))).toBe(false)
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('a card whose branch does not exist gets no report, not a red test', async () => {
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const { runCardTest } = await import('../src/host/test-runner.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-nobranch' })
    try {
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-4',
        isolation: {
          branch: 'tasks-flow/no-such-branch',
          worktreePath: join(repository.repo, '.dsh-tasks-flow', 'worktrees', 'card-runner-4'),
          repositoryRoot: repository.repo,
          baseBranch: 'main',
          baseCommit: 'abc1234',
          merge: { status: 'pending' },
        },
        settings: { command: 'node -e ""', reportPath: 'report.json', timeoutMinutes: 1 },
      })

      expect(result.outcome).toBe('no-report')
      expect(result.error).toBeTruthy()
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)
})
