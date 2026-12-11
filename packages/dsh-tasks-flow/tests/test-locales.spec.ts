/**
 * The copy of the test column: the mode picker, the report of the board's own
 * script, the two answers of the test column and the marks of a card that
 * waits there.
 *
 * The board ships two languages of its own (zh and en); the Russian one lives
 * in the family dictionary package and is checked by the repository's own
 * i18n gate. What this file holds is the parity of the two languages the board
 * owns: every key of the new surface is in both of them, the placeholders
 * match, and the keys of the surface that was replaced are gone.
 */
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'

/** Every key the test column uses. */
const testColumnKeys = [
  'detail.gates.testMode',
  'detail.gates.testMode.off',
  'detail.gates.testMode.manual',
  'detail.gates.testMode.auto',
  'detail.gates.testAutoFix',
  'detail.gates.testModeHint',
  'detail.test.title',
  'detail.test.outcome',
  'detail.test.outcome.passed',
  'detail.test.outcome.failed',
  'detail.test.outcome.no-report',
  'detail.test.outcome.not-configured',
  'detail.test.outcome.timeout',
  'detail.test.command',
  'detail.test.exitCode',
  'detail.test.duration',
  'detail.test.durationValue',
  'detail.test.commit',
  'detail.test.attempt',
  'detail.test.acceptedByHuman',
  'detail.test.check.passed',
  'detail.test.check.failed',
  'detail.test.check.skipped',
  'detail.test.outputTail',
  'detail.phase.testRework',
  'detail.phase.testReworkHint',
  'detail.phase.testAccept',
  'detail.phase.testAcceptHint',
  'card.label.baseConflict',
  'card.label.baseConflictHint',
  'card.label.testRunning',
  'card.label.testRunningHint',
  'card.label.testFailed',
  'card.label.testFailedHint',
  'card.label.reportNotReceived',
  'card.label.reportNotReceivedHint',
  'card.label.testNotConfigured',
  'card.label.testNotConfiguredHint',
  'card.label.testTimedOut',
  'card.label.testTimedOutHint',
] as const

/** The keys the mode picker replaced. */
const retiredKeys = [
  'detail.gates.needTest',
  'detail.gates.needTestMode',
  'detail.gates.needTestHint',
] as const

/** The placeholders one message carries. */
function placeholders(text: string): string[] {
  return (text.match(/\{[a-zA-Z]+\}/g) ?? []).sort()
}

describe('the copy of the test column', () => {
  it('operator reading the test column copy finds every key in every language', () => {
    // Given the dictionaries the board ships
    // When the keys of the test column are read
    // Then every language carries every key of that column
    for (const key of testColumnKeys) {
      expect(Object.keys(zh), key).toContain(key)
      expect(Object.keys(en), key).toContain(key)
    }
  })

  it('operator reading a test column message sees the same placeholders in every language', () => {
    // Given the dictionaries the board ships
    // When the messages of the test column are read
    // Then the placeholders of the two languages match
    for (const key of testColumnKeys) {
      expect(placeholders(en[key]), key).toEqual(placeholders(zh[key]))
    }
  })

  it('operator reading the board copy finds no key of the surface that was replaced', () => {
    // Given the dictionaries the board ships
    // When the keys of the replaced checkbox and switch are read
    // Then none of them is there any more
    for (const key of retiredKeys) {
      expect(Object.keys(zh), key).not.toContain(key)
      expect(Object.keys(en), key).not.toContain(key)
    }
  })

  it('operator reading the duration of a test sees the number of milliseconds', () => {
    // Given the message that carries the duration of a test
    // When the operator reads it
    // Then it names the unit the number is counted in
    expect(en['detail.test.durationValue']).toContain('{ms}')
    expect(zh['detail.test.durationValue']).toContain('{ms}')
  })
})
