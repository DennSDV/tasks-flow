/**
 * The Russian copy of the board's test column.
 *
 * The family dictionary mirrors the keys the board's own dictionaries carry:
 * a new key of the board has to be mirrored here, or the Russian operator sees
 * an English string in the middle of a Russian panel. The repository's own i18n
 * gate checks the whole key set; what this file holds is the part the gate
 * cannot see from here — that the keys of the test column really are mirrored.
 */
import { describe, expect, it } from 'vitest'
import { ru as tasksFlow } from '../src/client/ru/tasks-flow.ts'

/** Every key the test column of the board uses. */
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

describe('the Russian copy of the test column', () => {
  it('operator reading the board in Russian finds every key of the test column', () => {
    // Given the family dictionary of the board
    // When the keys of the test column are read
    // Then every key is mirrored
    for (const key of testColumnKeys) {
      expect(Object.keys(tasksFlow), key).toContain(key)
    }
  })

  it('operator reading a test column message sees the same placeholders as the board does', () => {
    // Given the family dictionary of the board
    // When the messages of the test column are read
    // Then the duration keeps its placeholder
    expect(placeholders(tasksFlow['detail.test.durationValue'])).toEqual(['{ms}'])
  })

  it('operator reading the board in Russian finds no key of the surface that was replaced', () => {
    // Given the family dictionary of the board
    // When the keys of the replaced checkbox and switch are read
    // Then none of them is there any more
    for (const key of retiredKeys) {
      expect(Object.keys(tasksFlow), key).not.toContain(key)
    }
  })
})
