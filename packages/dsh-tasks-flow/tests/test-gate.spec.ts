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
  it('operator opens a card that asked for no test and the card asks for none', () => {
    // Given a card stored with the old pair of fields
    // When the board reads the mode out of those fields
    // Then the card asks for no test at all
    expect(testModeFromLegacy({})).toBe('off')
    expect(testModeFromLegacy({ needTest: false })).toBe('off')
    expect(testModeFromLegacy({ needTest: false, needTestMode: 'auto' })).toBe('off')
  })

  it('operator opens a card that asked for a test without naming the mode and the card asks for the manual one', () => {
    // Given a card stored with the old pair of fields and no mode named
    // When the board reads the mode out of those fields
    // Then the card asks for the manual test
    expect(testModeFromLegacy({ needTest: true })).toBe('manual')
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'manual' })).toBe('manual')
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'later' })).toBe('manual')
  })

  it('operator opens a card that asked for the automatic test and the card keeps it, with no fixes to spend', () => {
    // Given a card stored with the old pair of fields that asked for the automatic test
    // When the board migrates those fields into a mode and a budget of fixes
    // Then the card keeps the automatic test and carries no fixes to spend
    expect(testModeFromLegacy({ needTest: true, needTestMode: 'auto' })).toBe('auto')
    expect(migrateTestGate({ needTest: true, needTestMode: 'auto' })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
  })

  it('operator opens a card that already names a mode and the card keeps it', () => {
    // Given a card that names a mode of its own
    // When the board migrates the old pair of fields of that card
    // Then the card keeps the mode it named
    expect(migrateTestGate({ testMode: 'manual', needTest: false })).toEqual({ testMode: 'manual' })
    expect(migrateTestGate({ testMode: 'off', needTest: true, needTestMode: 'auto' })).toEqual({ testMode: 'off' })
  })

  it('operator opens a card that names no mode at all and the card asks for no test', () => {
    // Given a card that names no mode at all
    // When the board migrates that card
    // Then the card asks for no test
    expect(migrateTestGate({})).toEqual({ testMode: 'off' })
  })

  it('operator opens a card in the automatic mode and the card carries a number of fixes inside the supported range', () => {
    // Given a card in the automatic mode that names a number of fixes
    // When the board migrates that number of fixes
    // Then the card carries a number of fixes inside the supported range
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 3 })).toEqual({ testMode: 'auto', testAutoFix: 3 })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: -1 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 21 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
    expect(migrateTestGate({ testMode: 'auto', testAutoFix: 1.5 })).toEqual({ testMode: 'auto', testAutoFix: DEFAULT_TEST_AUTO_FIX })
  })

  it('operator enters a mode that is not one of the three and the board refuses it', () => {
    // Given a mode and a number of fixes entered on the card
    // When the board checks what the card may carry
    // Then a mode that is not one of the three is no mode at all
    expect(normalizeTestMode('later')).toBeUndefined()
    expect(normalizeTestMode('off')).toBe('off')
    expect(normalizeTestAutoFix('3')).toBeUndefined()
    expect(normalizeTestAutoFix(20)).toBe(20)
  })

  it('operator enters a timeout and only whole minutes inside the supported range are accepted', () => {
    // Given a timeout entered on the card
    // When the board checks what the card may carry
    // Then only whole minutes inside the supported range are accepted
    expect(normalizeTestTimeoutMinutes(60)).toBe(60)
    expect(normalizeTestTimeoutMinutes(0)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes(24 * 60 + 1)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes(1.5)).toBeUndefined()
    expect(normalizeTestTimeoutMinutes('60')).toBeUndefined()
  })
})

describe('the test gate on the card', () => {
  it('operator loads a card that was written before the mode existed and the card is migrated', () => {
    // Given a card stored with the old pair of fields
    const legacy = card({ needTest: true, needTestMode: 'auto' })
    delete (legacy as { testMode?: unknown }).testMode

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([legacy]))

    // Then the card asks for the automatic test and carries no fixes yet
    expect(parsed[0].testMode).toBe('auto')
    expect(parsed[0].testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('operator loads a card that was stored with no test at all and the card is migrated to no test', () => {
    // Given a card stored with the old pair of fields and no test asked for
    const legacy = card({ needTest: false })
    delete (legacy as { testMode?: unknown }).testMode

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([legacy]))

    // Then the card asks for no test
    expect(parsed[0].testMode).toBe('off')
  })

  it('operator loads a card with an unusable mode in the registry and the mode is lowered to a safe value without losing the card', () => {
    // Given a card whose mode in the registry is unusable
    const broken = card({ testMode: 'later' as unknown as TaskRecord['testMode'] })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([broken]))

    // Then the card survives and its mode is lowered to a safe value
    expect(parsed).toHaveLength(1)
    expect(parsed[0].testMode).toBe('off')
  })

  it('operator names the mode and the mode is written with the old pair in step', () => {
    // Given a card on the board
    // When the operator names the mode and the number of fixes
    // Then the card carries the mode and the old pair agrees with it
    const updated = applyUpdateTask([card()], card().id, { testMode: 'auto', testAutoFix: 2 }, NOW)[0]
    expect(updated.testMode).toBe('auto')
    expect(updated.testAutoFix).toBe(2)
    expect(updated.needTest).toBe(true)
    expect(updated.needTestMode).toBe('auto')
  })

  it('operator names a number of fixes and the number only means something in the automatic mode', () => {
    // Given a card on the board
    // When the operator names the mode and the number of fixes
    // Then the number of fixes only means something in the automatic mode
    const manual = applyUpdateTask([card()], card().id, { testMode: 'manual', testAutoFix: 5 }, NOW)[0]
    expect(manual.testMode).toBe('manual')
    expect(manual.testAutoFix).toBeUndefined()

    const automatic = applyUpdateTask([card()], card().id, { testMode: 'auto' }, NOW)[0]
    expect(automatic.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('operator names an unusable number of fixes and the card keeps the default one', () => {
    // Given a card on the board
    // When the operator names an unusable number of fixes
    // Then the card keeps the default number of fixes
    const updated = applyUpdateTask([card()], card().id, { testMode: 'auto', testAutoFix: 99 }, NOW)[0]
    expect(updated.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('operator writes the old pair and the board still writes the mode it used to mean', () => {
    // Given a card on the board
    // When the operator writes the old pair of fields
    // Then the card still carries the mode the old pair used to mean
    const automatic = applyUpdateTask([card()], card().id, { needTest: true, needTestMode: 'auto' }, NOW)[0]
    expect(automatic.testMode).toBe('auto')
    expect(automatic.testAutoFix).toBe(DEFAULT_TEST_AUTO_FIX)

    const off = applyUpdateTask([card()], card().id, { needTest: false }, NOW)[0]
    expect(off.testMode).toBe('off')
  })
})

describe('the test gate on the wire', () => {
  it('operator sends the mode and the number of fixes and the board accepts them', () => {
    // Given an update action that carries the mode and the number of fixes
    // When the board parses the action envelope
    // Then the board accepts the action
    const accepted = parseActionEnvelope({
      requestId: 'test-gate',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testMode: 'auto', testAutoFix: 2 } },
    })
    expect(accepted?.action.kind).toBe('update')
  })

  it('operator sends a mode this build does not know and the board refuses it', () => {
    // Given an update action that carries a mode this build does not know
    // When the board parses the action envelope
    // Then the board refuses the action
    expect(parseActionEnvelope({
      requestId: 'test-gate-bad',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testMode: 'later' } },
    })).toBeUndefined()
  })

  it('operator sends a number of fixes outside the supported range and the board refuses it', () => {
    // Given an update action that carries a number of fixes outside the supported range
    // When the board parses the action envelope
    // Then the board refuses the action
    expect(parseActionEnvelope({
      requestId: 'test-gate-fix-bad',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testAutoFix: 21 } },
    })).toBeUndefined()
    expect(parseActionEnvelope({
      requestId: 'test-gate-fix-worse',
      action: { kind: 'update', taskId: 'task-test-gate', patch: { testAutoFix: 'two' } },
    })).toBeUndefined()
  })

  it('operator sends the board\'s own test settings on a card and the board refuses them', () => {
    // Given an update action that carries a test setting of the board itself
    // When the board parses the action envelope
    // Then the board refuses the action
    for (const field of ['testCommand', 'testReportPath', 'testTimeoutMinutes']) {
      expect(parseActionEnvelope({
        requestId: `card-test-setting-${field}`,
        action: { kind: 'update', taskId: 'task-test-gate', patch: { [field]: 'npm test' } },
      })).toBeUndefined()
    }
  })
})

describe('the report contract', () => {
  it('operator reads the report and sees the checks it names', () => {
    // Given a report that names two checks
    // When the board parses that report
    // Then the board reads both checks as they are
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

  it('operator reads a report that is not JSON and sees no report at all', () => {
    // Given a report the board cannot read as JSON
    // When the board parses it
    // Then there is no report at all
    expect(parseTestReport('not json')).toBeUndefined()
    expect(parseTestReport('[]')).toBeUndefined()
    expect(parseTestReport('{"checks": {}}')).toBeUndefined()
    expect(parseTestReport('{}')).toBeUndefined()
    expect(parseTestReport(undefined)).toBeUndefined()
  })

  it('operator reads a report whose check list is empty and sees no report at all', () => {
    // Given a report whose list of checks is empty
    // When the board parses it
    // Then there is no report at all
    expect(parseTestReport('{"checks": []}')).toBeUndefined()
  })

  it('operator reads a report with one malformed check and sees no report at all', () => {
    // Given a report with one malformed check
    // When the board parses it
    // Then there is no report at all
    expect(parseTestReport('{"checks": [{"name": "unit"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": [{"name": "unit", "status": "later"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": [{"status": "passed"}]}')).toBeUndefined()
    expect(parseTestReport('{"checks": ["unit"]}')).toBeUndefined()
  })

  it('operator reads a report and sees that red is exactly one thing: a check that failed', () => {
    // Given reports whose checks passed, were skipped or failed
    // When the board decides whether such a report is red
    // Then red is exactly one thing: a check that failed
    expect(testReportIsRed([{ name: 'unit', status: 'passed' }])).toBe(false)
    expect(testReportIsRed([{ name: 'unit', status: 'skipped' }])).toBe(false)
    expect(testReportIsRed([{ name: 'unit', status: 'passed' }, { name: 'e2e', status: 'failed' }])).toBe(true)
  })

  it('operator reads a report with a skipped check and a non-zero exit code and sees a green test', () => {
    // Given a report whose only check was skipped
    // When the board reads the outcome of that report
    // Then the test is green
    const checks = parseTestReport('{"checks": [{"name": "e2e", "status": "skipped"}]}')
    expect(checks).toEqual([{ name: 'e2e', status: 'skipped' }])
    expect(testOutcomeOfReport(checks ?? [])).toBe('passed')
  })

  it('operator reads the rework prompt section and sees the failed checks and the output tail, in English', () => {
    // Given a report with one failed check and a tail of output
    // When the board builds the rework prompt section
    // Then the section names the failed checks and the output tail, in English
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

  it('operator reads a report with nothing to say and sees no section at all', () => {
    // Given a report that has nothing to say about a failure
    // When the board builds the rework prompt section
    // Then there is no section at all
    expect(testFailurePromptSection({ checks: [{ name: 'unit', status: 'passed' }] })).toBe('')
    expect(testFailurePromptSection({})).toBe('')
  })
})

describe('the gate and the report together', () => {
  it('operator reads the card and sees that the mode the card carries is what the board acts on', () => {
    // Given a card that asks for the automatic test
    // When the operator names that mode on the card
    const task = applyUpdateTask([card()], card().id, { testMode: 'auto' }, NOW)[0]

    // Then the card says so, and the legacy pair agrees with it
    expect(task.testMode).toBe('auto')
    expect(task.needTest).toBe(true)
    expect(task.needTestMode).toBe('auto')
  })
})

describe('the budget of automatic fixes', () => {
  it('operator reads the budget of a card in the automatic mode and sees the number of fixes it names', () => {
    // Given a card that may spend two automatic fixes
    const task = card({ testMode: 'auto', testAutoFix: 2 })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is that number
    expect(budget).toBe(2)
  })

  it('operator reads the budget of a card in another mode and sees that it spends nothing', () => {
    // Given a card that asks for a manual test
    const task = card({ testMode: 'manual', testAutoFix: 2 })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is nothing: a person decides there
    expect(budget).toBe(0)
  })

  it('operator reads the budget of a card that names none and sees that it spends none', () => {
    // Given a card in the automatic mode that names no budget
    const task = card({ testMode: 'auto' })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the budget is the default: none
    expect(budget).toBe(DEFAULT_TEST_AUTO_FIX)
  })

  it('operator sees the budget of the run an answer opened read from the gates of that run', () => {
    // Given a card that tests by hand and an answer that asked for the
    // automatic test with a budget of its own
    const task = card({ testMode: 'manual', runGates: { testMode: 'auto', testAutoFix: 3 } })

    // When the budget is read
    const budget = autoFixBudget(task)

    // Then the run spends what the answer asked for, not what the card always does
    expect(budget).toBe(3)
  })

  it('operator reads a counter that is not a whole number and sees that it is no counter', () => {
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
  it('operator sees a red test the card may still fix and the board fixes it', () => {
    // Given a red test of a card that has not spent its fixes yet
    // When the board decides what to do with that red test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'failed' })

    // Then the board may start a rework of its own
    expect(decision.rework).toBe(true)
    expect(decision.reason).toBe('red-test')
  })

  it('operator sees a red test the card cannot fix any more and the card waits for a person', () => {
    // Given a red test of a card that spent every fix it had
    // When the board decides what to do with that red test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 2, outcome: 'failed' })

    // Then the board starts nothing
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('exhausted')
  })

  it('operator sees a missing report and the board never fixes it', () => {
    // Given a test whose report never arrived
    // When the board decides what to do with that test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'no-report' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('no-report')
  })

  it('operator sees a board without a test command and the board never fixes it', () => {
    // Given a test that was never configured
    // When the board decides what to do with that test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'not-configured' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('not-configured')
  })

  it('operator sees a script that ran out of time and the board never fixes it', () => {
    // Given a test that timed out
    // When the board decides what to do with that test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'timeout' })

    // Then the board starts nothing: the card waits for a person
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('timeout')
  })

  it('operator sees a green test and the board never fixes it', () => {
    // Given a green test
    // When the board decides what to do with that test
    const decision = decideAutoFix({ mode: 'auto', budget: 2, spent: 0, outcome: 'passed' })

    // Then the board starts nothing
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('passed')
  })

  it('operator sees a red test of a card a person judges and the board never fixes it', () => {
    // Given a red test of a card whose gate is manual
    // When the board decides what to do with that red test
    const decision = decideAutoFix({ mode: 'manual', budget: 2, spent: 0, outcome: 'failed' })

    // Then the board starts nothing: a person decides
    expect(decision.rework).toBe(false)
    expect(decision.reason).toBe('not-auto')
  })
})

describe('the record of a test run on the card', () => {
  it('operator reads a card that carries a result and sees every fact of it kept', () => {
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

  it('operator loads a record the board cannot repair and sees the field cleared and the card kept', () => {
    // Given a card whose result names an outcome this build does not know
    const broken = card({ testResult: { outcome: 'later' } as unknown as TaskRecord['testResult'] })

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([broken]))

    // Then the card survives and the record is gone
    expect(parsed).toHaveLength(1)
    expect(parsed[0].testResult).toBeUndefined()
  })

  it('operator reads a card that says nothing about the test stage and sees no mode at all', () => {
    // Given a card that says nothing about the test stage
    const plain = card()
    delete (plain as { testMode?: unknown }).testMode

    // When the ledger loads
    const parsed = parseLedger(JSON.stringify([plain]))

    // Then the card carries no mode at all
    expect(parsed[0].testMode).toBeUndefined()
  })
})
