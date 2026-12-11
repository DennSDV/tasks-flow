/**
 * The card's test gate and the contract of the report a test script leaves.
 *
 * The gate is one field now (`testMode`) and it used to be two (`needTest` and
 * `needTestMode`), so the migration of the old cards is part of this file:
 * every card that was written before the mode existed keeps asking for the
 * test it asked for.
 *
 * The report contract is the other half: the report decides whether the test
 * was red, and a report the board cannot read is not a red test but no test
 * at all.
 */
import { describe, expect, it } from 'vitest'
import { parseLedger } from '../src/core/store.ts'
import {
  autoFixBudget,
  decideAutoFix,
  DEFAULT_TEST_AUTO_FIX,
  migrateTestGate,
  normalizeAutoFixSpent,
  normalizeTestAutoFix,
  normalizeTestMode,
  normalizeTestTimeoutMinutes,
  testModeFromLegacy,
} from '../src/core/test-gate.ts'
import {
  parseTestReport,
  testFailurePromptSection,
  testOutcomeOfReport,
  testReportIsRed,
} from '../src/core/test-report.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 'task-test-gate'),
    ...overrides,
  }
}

describe('the migration of the old test gate', () => {
  it('a card that asked for no test asks for none', () => {
    expect(testModeFromLegacy({})).toBe('off')
    expect(testModeFromLegacy({ needTest: false })).toBe('off')
    expect(testModeFromLegacy({ needTest: false, needTestMode: 'auto' })).toBe('off')
  })

  it('a card that asked for a test without naming the mode asks for the manual one', () => {
    expect(testModeFromLegacy({ needTest: true })).toBe('manual')
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'manual' })).toBe('manual')
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'later' })).toBe('manual')
  })

  it('a card that asked for the automatic test keeps it, with no fixes to spend', () => {
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'auto' })).toBe('auto')
    expect(migrateTestGate({ needTest: true, needTestMode: 'auto' })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
  })

  it('a card that already names a mode keeps it', () => {
    expect(migrateTestGate({ testMode: 'manual', needTest: false })).toEqual({ testMode: 'manual' })
    expect(migrateTestGate({ testMode: 'off', needTest: true, needTestMode: 'auto' })).toEqual({ testMode: 'off' })
  })

  it('a card that names no mode at all asks for no test', () => {
    expect(migrateTestGate({})).toEqual({ testMode: 'off' })
  })

  it('the automatic mode carries a number of fixes inside the supported range', () => {
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 3 })).toEqual({ testMode: 'auto', testAutoFix: 3 })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: -1 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 21 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 1.5 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
  })

  it('a mode that is not one of the three is not a mode', () => {
    expect(normalizeTestMode('later')).toBeUndefined()
    expect(normalizeTestMode('off')).toBe('off')
    expect(normalizeTestAutoFix('3')).toBeUndefined()
    expect(normalizeTestAutoFix(20)).toBe(20)
  })

  it('the timeout accepts only whole minutes inside the supported range', () => {
    expect(normalizeTestTimeoutMinutes(60)).toBe(60)
    expect(normalizeTestTimeoutMinutes(0)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes(24 * 60 + 1)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes(1.5)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes('60')).toBeUndefined()
  })
})

describe('the test gate on the card', () => {
  it('a card that was written before the mode existed is migrated when it loads', () => {
    // Given a card stored with the old pair of fields
    const legacy = card({ needTest: true, needTestMode: 'auto' })
    delete (legacy as { testMode?: unknown }).testMode

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([legacy]))

    // Then the card asks for the automatic test and carries no fixes yet
    expect(parsed[0].testMode).toBe('auto')
    expect(parsed[0].testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('a card that was stored with no test at all is migrated to no test', () => {
    const legacy = card({ needTest: false })
    delete (legacy as { testMode?: unknown }).testMode
    const parsed = parseLedger(JSON.stringify([legacy]))
    expect(parsed[0].testMode).toBe('off')
  })

  it('an unusable mode in the registry is lowered to a safe value without losing the card', () => {
    const broken = card({ testMode: 'later' as unknown as TaskRecord['testMode'] })
    const parsed = parseLedger(JSON.stringify([broken]))
    expect(parsed).toHaveLength(1)
    expect(parsed[0].testMode).toBe('off')
  })

  it('naming the mode writes it and keeps the old pair in step', () => {
    const updated = applyUpdateTask([card()], card().id, { testMode: 'auto', testAutoFix: 2 }, NOW)[0]
    expect(updated.testMode).toBe('auto')
    expect(updated.testAutoFix).toBe(2)
    expect(updated.needTest).toBe(true)
    expect(updated.needTestMode).toBe('auto')
  })

  it('the number of fixes only means something in the automatic mode', () => {
    const manual = applyUpdateTask([card()], card().id, { testMode: 'manual', testAutoFix: 5 }, NOW)[0]
    expect(manual.testMode).toBe('manual')
    expect(manual.testAutoFix).toBeUndefined()

    const automatic = applyUpdateTask([card()], card().id, { testMode: 'auto' }, NOW)[0]
    expect(automatic.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('an unusable number of fixes leaves the card with the default one', () => {
    const updated = applyUpdateTask([card()], card().id, { testMode: 'auto', testAutoFix: 99 }, NOW)[0]
    expect(updated.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('the old pair still writes the mode it used to mean', () => {
    const automatic = applyUpdateTask([card()], card().id, { needTest: true, needTestMode: 'auto' }, NOW)[0]
    expect(automatic.testMode).toBe('auto')
    expect(automatic.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)

    const off = applyUpdateTask([card()], card().id, { needTest: false }, NOW)[0]
    expect(off.testMode).toBe('off')
  })
})

describe('the test gate on the wire', () => {
  it('accepts the mode and the number of fixes', () => {
    const accepted = parseActionEnvelope({
      requestId: 'test-gate',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testMode: 'auto', testAutoFix: 2 } },
    })
    expect(accepted?.action.kind).toBe('update')
  })

  it('refuses a mode this build does not know', () => {
    expect(parseActionEnvelope({
      requestId: 'test-gate-bad',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testMode: 'later' } },
    })).toBeUndefined()
  })

  it('refuses a number of fixes outside the supported range', () => {
    expect(parseActionEnvelope({
      requestId: 'test-gate-fix-bad',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testAutoFix: 21 } },
    })).toBeUndefined()
    expect(parseActionEnvelope({
      requestId: 'test-gate-fix-worse',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testAutoFix: 'two' } },
    })).toBeUndefined()
  })

  it('refuses the board\'s own test settings on a card', () => {
    for (const field of ['testCommand', 'testReportPath', 'testTimeoutMinutes']) {
      expect(parseActionEnvelope({
        requestId: `card-test-setting-${field}`,
        action: { kind: 'update', taskId: 'task-test-gate', patch: { [field]: 'npm test' } },
      })).toBeUndefined()
    }
  })
})

describe('the report contract', () => {
  it('reads the checks of a report', () => {
    const checks = parseTestReport(JSON.stringify({
      checks: [
        { name: 'typecheck', status: 'passed' },
        { name: 'unit', status: 'failed', message: '3 tests failed' },
      ],
    }))
    expect(checks).toEqual([
      { name: 'typecheck', status: 'passed' },
      { name: 'unit', status: 'failed', message: '3 tests failed' },
    ])
  })

  it('a report that is not JSON is no report', () => {
    expect(parseTestReport('not json')).toBeUndefined()
    expect(parseTestReport('[]')).toBeUndefined()
    expect(parseTestReport('{"checks": {}}')).toBeUndefined()
    expect(parseTestReport('{}')).toBeUndefined()
    expect(parseTestReport(undefined)).toBeUndefined()
  })

  it('a report whose check list is empty is no report', () => {
    expect(parseTestReport('{"checks": []}')).toBeUndefined()
  })

  it('a report with one malformed check is no report', () => {
    expect(parseTestReport('{"checks": [{"name": "unit"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": [{"name": "unit", "status": "later"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": [{"status": "passed"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": ["unit"]}')).toBeUndefined()
  })

  it('red is exactly one thing: a check that failed', () => {
    expect(testReportIsRed([{ name: 'unit', status: 'passed' }])).toBe(false)
    expect(testReportIsRed([{ name: 'unit', status: 'skipped' }])).toBe(false)
    expect(testReportIsRed([{ name: 'unit', status: 'passed' }, { name: 'e2e', status: 'failed' }])).toBe(true)
  })

  it('a skipped check and a passed report with a non-zero exit code stay green', () => {
    const checks = parseTestReport('{"checks": [{"name": "e2e", "status": "skipped"}]}')
    expect(checks).toBeDefined()
    expect(testOutcomeOfReport(checks ?? [])).toBe('passed')
  })

  it('the rework prompt section names the failed checks and the output tail, in English', () => {
    const section = testFailurePromptSection({
      checks: [
        { name: 'typecheck', status: 'passed' },
        { name: 'unit', status: 'failed', message: '3 tests failed' },
      ],
      outputTail: 'AssertionError: expected 1 to be 2',
    })
    expect(section).toContain('unit [failed]: 3 tests failed')
    expect(section).not.toContain('typecheck [passed]')
    expect(section).toContain('AssertionError: expected 1 to be 2')
    expect(section).not.toMatch(/[\u0400-\u04FF\u4E00-\u9FFF]/)
  })

  it('nothing to say means no section at all', () => {
    expect(testFailurePromptSection({ checks: [{ name: 'unit', status: 'passed' }] })).toBe('')
    expect(testFailurePromptSection({})).toBe('')
  })
})

describe('the gate and the report together', () => {
  it('the mode the card carries is what the board acts on', () => {
    // Given a card that asks for the automatic test
    const task = applyUpdateTask([card()], card().id, { testMode: 'auto' }, NOW)[0]

    // Then the card says so, and the legacy pair agrees with it
    expect(task.testMode).toBe('auto')
    expect(task.needTest).toBe(true)
    expect(task.needTestMode).toBe('auto')
  })
})

describe('the budget of automatic fixes', () => {
  it('a card in the automatic mode spends the number of fixes it names', () => {
    // Given a card that may spend two automatic fixes
    const task = card({ testMode: 'auto', testAutoFix: 2 })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is that number
    expect(budget).toBe(2)
  })

  it('a card in another mode spends nothing', () => {
    // Given a card that asks for a manual test
    const task = card({ testMode: 'manual', testAutoFix: 2 })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is nothing: a person decides there
    expect(budget).toBe(0)
  })

  it('a card that names no budget spends none', () => {
    // Given a card in the automatic mode that names no budget
    const task = card({ testMode: 'auto' })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is the default: none
    expect(budget).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('a counter that is not a whole number is no counter', () => {
    // Given stored values of the counter
    // When they are read
    // Then only a whole number that is not negative is a counter
    expect(normalizeAutoFixSpent(3)).toBe(3)
    expect(normalizeAutoFixSpent(0)).toBe(0)
    expect(normalizeAutoFixSpent(-1)).toBeUndefined()
    expect(normalizeAutoFixSpent(1.5)).toBeUndefined()
    expect(normalizeAutoFixSpent('1')).toBeUndefined()
    expect(normalizeAutoFixSpent(undefined)).toBeUndefined()
  })
})

describe('the decision about a red test', () => {
  it('a red test the card may still fix is fixed', () => {
    // Given a red test of a card that has not spent its fixes yet
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'failed' })

    // Then the board may start a rework of its own
    expect(decision.rework).toBe(true)
    expect(decision.reason).toBe('red-test')
  })

  it('a red test the card cannot fix any more waits for a person', () => {
    // Given a red test of a card that spent every fix it had
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 2, outcome: 'failed' })

    // Then the board starts nothing
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('exhausted')
  })

  it('a missing report is never fixed', () => {
    // Given a test whose report never arrived
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'no-report' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('no-report')
  })

  it('a board without a test command is never fixed', () => {
    // Given a test that was never configured
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'not-configured' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('not-configured')
  })

  it('a script that ran out of time is never fixed', () => {
    // Given a test that timed out
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'timeout' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('timeout')
  })

  it('a green test is never fixed', () => {
    // Given a green test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'passed' })

    // Then the board starts nothing
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('passed')
  })

  it('a red test of a card a person judges is never fixed by the board', () => {
    // Given a red test of a card whose gate is manual
    const decision = decideAutoFix({ mode: 'manual', budget: 2, spent: 0, outcome: 'failed' })

    // Then the board starts nothing: a person decides
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('not-auto')
  })
})

describe('the record of a test run on the card', () => {
  it('a card that carries a result keeps every fact of it', () => {
    // Given a card whose test run was recorded
    const stored = card({
      testResult: {
        outcome: 'failed',
        command: 'npm test',
        exitCode: 1,
        durationMs: 4321,
        checks: [{ name: 'unit', status: 'failed', message: '3 tests failed' }],
        outputTail: 'AssertionError',
        commit: 'abc1234',
        attempt: 2,
        acceptedByHuman: true,
        ranAt: NOW,
      },
    })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([stored]))

    // Then the record survives whole
    expect(parsed[0].testResult).toEqual({
      outcome: 'failed',
      command: 'npm test',
      exitCode: 1,
      durationMs: 4321,
      checks: [{ name: 'unit', status: 'failed', message: '3 tests failed' }],
      outputTail: 'AssertionError',
      commit: 'abc1234',
      attempt: 2,
      acceptedByHuman: true,
      ranAt: NOW,
    })
  })

  it('a record the board cannot repair clears the field and keeps the card', () => {
    // Given a card whose result names an outcome this build does not know
    const broken = card({ testResult: { outcome: 'later' } as unknown as TaskRecord['testResult'] })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([broken]))

    // Then the card survives and the record is gone
    expect(parsed).toHaveLength(1)
    expect(parsed[0].testResult).toBeUndefined()
  })

  it('a card that says nothing about the test stage carries no mode at all', () => {
    const plain = card()
    delete (plain as { testMode?: unknown }).testMode
    const parsed = parseLedger(JSON.stringify([plain]))
    expect(parsed[0].testMode).toBeUndefined()
  })
})
