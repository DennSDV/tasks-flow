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
  it('operator sees a report without a failed check as a passed test', async () => {
    // Given a stub script whose report holds a single passed check
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'typecheck', status: 'passed' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is a passed test that carries the check
    expect(run.outcome).toBe('passed')
    expect(run.checks).toEqual([{ name: 'typecheck', status: 'passed' }])
    expect(run.exitCode).toBe(0)
    expect(run.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('operator sees a report with one failed check as a red test', async () => {
    // Given a stub script whose report holds one failed check beside a passed one
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'typecheck', status: 'passed' }, { name: 'unit', status: 'failed', message: '3 tests failed' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is a failed test that carries both checks
    expect(run.outcome).toBe('failed')
    expect(run.checks).toHaveLength(2)
  })

  it('operator sees a skipped check recorded and the test stays green', async () => {
    // Given a stub script whose report holds one skipped check
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'e2e', status: 'skipped' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is a passed test that records the skipped check
    expect(run.outcome).toBe('passed')
    expect(run.checks).toEqual([{ name: 'e2e', status: 'skipped' }])
  })

  it('operator sees a non-zero exit code with green checks stays green and is recorded', async () => {
    // Given a stub script whose report is green but whose exit code is 3
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'unit', status: 'passed' }] }), 3),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is a passed test that records the exit code
    expect(run.outcome).toBe('passed')
    expect(run.exitCode).toBe(3)
  })

  it('operator sees a missing report file as no report, not a red test', async () => {
    // Given a stub script that writes no report at all
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(undefined),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is no report, and the reason says that no report was written
    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
    expect(run.error).toBe('the test script wrote no report')
  })

  it('operator sees a report that does not parse as no report', async () => {
    // Given a stub script whose report is not JSON
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting('not json at all'),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is no report and carries no checks
    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
  })

  it('operator sees a report without a single check as no report', async () => {
    // Given a stub script whose report holds an empty list of checks
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // Then the run is no report and carries no checks
    expect(run.outcome).toBe('no-report')
    expect(run.checks).toBeUndefined()
  })

  it('operator sees a script that runs past its timeout stopped and the card waits for a person', async () => {
    // Given a stub script that never ends
    const reportPath = join(scratch, 'report.json')

    // When the board runs the test script
    const run = await runTestScript({
      command: stubScript('setTimeout(() => {}, 60000)'),
      cwd: scratch,
      reportPath,
      timeoutMs: 1_000,
    })

    // Then the run is a timeout that carries no checks
    expect(run.outcome).toBe('timeout')
    expect(run.checks).toBeUndefined()
  })

  it('operator sees a board with no command has no test at all', async () => {
    // Given a board whose test command is blank
    // When the board runs the test script
    const run = await runTestScript({
      command: '   ',
      cwd: scratch,
      reportPath: join(scratch, 'report.json'),
      timeoutMs: 30_000,
    })

    // Then the run is not configured and took no time at all
    expect(run.outcome).toBe('not-configured')
    expect(run.durationMs).toBe(0)
  })

  it('operator sees the script learn the absolute path of its report from the environment', async () => {
    // Given a stub script that writes the report where the environment points it
    const reportPath = join(scratch, 'nested', 'report.json')
    const command = stubScript(`
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
const report = process.env.${TEST_REPORT_ENV_VAR}
mkdirSync(dirname(report), { recursive: true })
writeFileSync(report, JSON.stringify({ checks: [{ name: 'unit', status: 'passed' }] }), 'utf8')
`)

    // When the board runs the test script
    const run = await runTestScript({
      command,
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
      env: { [TEST_REPORT_ENV_VAR]: reportPath },
    })

    // Then the run is a passed test and the report is where the board asked for it
    expect(run.outcome).toBe('passed')
    expect(existsSync(reportPath)).toBe(true)
  })

  it('operator sees the tail of the output bounded and the reason survives in it', async () => {
    // Given a stub script that prints a lot and ends with the reason
    const reportPath = join(scratch, 'report.json')
    const command = stubScript(`
process.stdout.write('x'.repeat(50000))
process.stdout.write('\\nTHE REASON\\n')
process.exit(1)
`)

    // When the board runs the test script
    const run = await runTestScript({
      command,
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
      outputTailLimit: 500,
    })

    // Then the tail is exactly the bound the board asked for, and the reason is in it
    expect(run.outputTail?.length).toBe(500)
    expect(run.outputTail).toContain('THE REASON')
  })

  it('operator sees the record of a run carry everything the card shows', async () => {
    // Given a run whose report holds one failed check
    const reportPath = join(scratch, 'report.json')
    const run = await runTestScript({
      command: stubWriting(JSON.stringify({ checks: [{ name: 'unit', status: 'failed', message: 'boom' }] })),
      cwd: scratch,
      reportPath,
      timeoutMs: 30_000,
    })

    // When the board turns the run into the record of the card
    const result = testResultOf(run, { command: 'npm test', commit: 'abc123', attempt: 2, ranAt: 1_700_000_000_000 })

    // Then the record carries the outcome, the command, the commit, the attempt, the time and the checks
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
  it('operator sees a board without settings has no command and the default timeout', () => {
    // Given a board that carries no test settings
    // When the board reads its test settings
    const settings = boardTestSettingsOf()

    // Then there is no command, no report path, and the default timeout of an hour
    expect(settings.command).toBe('')
    expect(settings.reportPath).toBe('')
    expect(settings.timeoutMinutes).toBe(60)
  })

  it('operator sees the settings the board reads are the ones it was given', () => {
    // Given test settings the board was given
    const settings: BoardTestSettings = boardTestSettingsOf({ command: 'npm test', reportPath: 'reports/test.json', timeoutMinutes: 5 })

    // When the board reads its test settings
    // Then it reads exactly the command, the report path and the timeout it was given
    expect(settings.command).toBe('npm test')
    expect(settings.reportPath).toBe('reports/test.json')
    expect(settings.timeoutMinutes).toBe(5)
  })
})

describe('the board test runner in a real checkout', () => {
  it('operator sees a card without isolation tested at the HEAD of the working copy, and the working copy never written to', async () => {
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

  it('operator sees a board with no command does not even open a checkout', async () => {
    // Given a board whose test command is blank
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-nocmd' })
    try {
      // When the board tests a card
      const { runCardTest } = await import('../src/host/test-runner.ts')
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-2',
        workspacePath: repository.repo,
        settings: { command: '', reportPath: 'report.json', timeoutMinutes: 1 },
      })

      // Then there is no test, and the card carries no commit
      expect(result.outcome).toBe('not-configured')
      expect(result.commit).toBeUndefined()
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('operator sees a project with a passport tested by that passport on a board that configured nothing', async () => {
    // Given a board with no command of its own and a project whose passport
    // names one: the verification of the project says it is set, so its card
    // must be tested, not left in the test column reading "no test".
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const { runCardTest } = await import('../src/host/test-runner.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-passport' })
    try {
      // When the board tests a card with the passport of the base branch
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-passport',
        workspacePath: repository.repo,
        settings: { command: '', reportPath: '', timeoutMinutes: 1 },
        passport: {
          command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'passport\',status:\'passed\'}]}))"',
          reportPath: 'passport-report.json',
        },
      })

      // Then the project's own script ran, and the record names it
      expect(result.outcome).toBe('passed')
      expect(result.command).toContain('TASKS_FLOW_TEST_REPORT')
      expect(result.checks).toEqual([{ name: 'passport', status: 'passed' }])
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('operator sees a project whose passport cannot be trusted fall back to the board it configured', async () => {
    // Given a passport the probe could read but cannot run (a broken one is
    // handed over as null, and a hand-built blank one stays defensive): the
    // board's own command still stands behind it.
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const { runCardTest } = await import('../src/host/test-runner.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-passport-blank' })
    try {
      // When the board tests a card with a passport that names no command
      const result = await runCardTest({
        git: repository.git,
        cardId: 'card-runner-passport-blank',
        workspacePath: repository.repo,
        settings: { command: '', reportPath: '', timeoutMinutes: 1 },
        passport: { command: '  ', reportPath: 'x.json' },
      })

      // Then the card reads as it did before passports existed
      expect(result.outcome).toBe('not-configured')
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)

  it('operator sees an isolated card tested at the tip of its own branch, and the checkout gone afterwards', async () => {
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

  it('operator sees a card whose branch does not exist gets no report, not a red test', async () => {
    // Given a card that names a branch which is not in the repository
    const { createScenarioRepository } = await import('./harness/repository.ts')
    const { runCardTest } = await import('../src/host/test-runner.ts')
    const repository = createScenarioRepository({ name: 'runner-repo-nobranch' })
    try {
      // When the board tests the card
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

      // Then the card has no report, and the reason names the branch that is missing
      expect(result.outcome).toBe('no-report')
      expect(result.error).toBe('the branch tasks-flow/no-such-branch does not exist, so the card could not be checked out for the test')
    } finally {
      repository.cleanup()
    }
  }, RUNNER_TEST_TIMEOUT_MS)
})
