/**
 * The resolution of the board's test settings: the project's test passport
 * (as the probe read it from the base branch) takes priority over the board's
 * global testCommand / testReportPath / testTimeoutMinutes, and a project
 * without a passport behaves exactly as before — the global settings stand.
 *
 * The resolver is pure: the runner still owns the run, the checkout and the
 * report; this function only answers "which settings does this test use".
 */
import { describe, expect, it } from 'vitest'
import { boardTestSettingsOf, resolveTestSettings } from '../src/host/test-runner.ts'
import { DEFAULT_TEST_TIMEOUT_MINUTES } from '../src/core/test-gate.ts'
import type { TestPassport } from '../src/core/test-passport.ts'

describe('the test settings resolution', () => {
  it('operator tests a project without a passport sees the global board settings stand', () => {
    // Given a board configured with its own command, report path and timeout
    const board = { command: 'pnpm test', reportPath: 'report.json', timeoutMinutes: 30 }

    // When the settings are resolved with no passport at all
    const settings = resolveTestSettings(board, undefined)

    // Then the resolution is exactly what boardTestSettingsOf answers today
    expect(settings).toEqual(boardTestSettingsOf(board))
    expect(settings.command).toBe('pnpm test')
    expect(settings.reportPath).toBe('report.json')
    expect(settings.timeoutMinutes).toBe(30)
  })

  it('operator tests an unconfigured board with no passport sees the same defaults as before', () => {
    // Given a board that configured nothing and a null passport
    // When the settings are resolved
    // Then the blank command and the default timeout answer, as always
    const settings = resolveTestSettings(undefined, null)
    expect(settings).toEqual({ command: '', reportPath: '', timeoutMinutes: DEFAULT_TEST_TIMEOUT_MINUTES })
  })

  it('operator tests a project whose passport exists sees the passport beat every global setting', () => {
    // Given a global configuration and a project passport that disagree
    const board = { command: 'pnpm test', reportPath: 'global-report.json', timeoutMinutes: 30 }
    const passport: TestPassport = {
      command: 'node scripts/board-test.mjs',
      reportPath: '.dsh-tasks-flow/test-report.json',
      timeoutMinutes: 90,
      runner: 'scripts/board-test.mjs',
    }

    // When the settings are resolved
    const settings = resolveTestSettings(board, passport)

    // Then the project owns the command, the report and the timeout
    expect(settings).toEqual({
      command: 'node scripts/board-test.mjs',
      reportPath: '.dsh-tasks-flow/test-report.json',
      timeoutMinutes: 90,
    })
  })

  it('operator tests a passport that names no timeout sees the global timeout still apply', () => {
    // Given a passport without a timeout and a board configured with one
    const board = { command: 'pnpm test', reportPath: 'global.json', timeoutMinutes: 15 }
    const passport: TestPassport = { command: 'make check', reportPath: 'build/check.json' }

    // When the settings are resolved
    const settings = resolveTestSettings(board, passport)

    // Then the passport owns command and report, the bound stays the board's
    expect(settings.command).toBe('make check')
    expect(settings.reportPath).toBe('build/check.json')
    expect(settings.timeoutMinutes).toBe(15)
  })

  it('operator tests a hand-built passport with a blank command sees the global settings stand', () => {
    // Given a passport whose command cannot be run (the parser would refuse
    // it; the resolver stays defensive for hand-built values)
    const board = { command: 'pnpm test', reportPath: 'global.json', timeoutMinutes: 30 }
    const passport: TestPassport = { command: '   ', reportPath: 'x.json' }

    // When the settings are resolved
    const settings = resolveTestSettings(board, passport)

    // Then a passport with no runnable command does not silence the board
    expect(settings.command).toBe('pnpm test')
    expect(settings.reportPath).toBe('global.json')
    expect(settings.timeoutMinutes).toBe(30)
  })
})
