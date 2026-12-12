/**
 * The board's own test settings: the three keys of the `tasks-flow`
 * configuration namespace.
 *
 * These settings belong to the BOARD and not to a card: the command runs the
 * project's test script, the report path says where that script writes down
 * what it found, and the timeout says how long the board waits for it. A card
 * cannot name a command and the agent cannot change one — the only place these
 * facts live is the Host's configuration document.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField } from '../src/index.ts'
import { DEFAULT_TEST_TIMEOUT_MINUTES } from '../src/core/test-gate.ts'

/** The three keys the settings card edits. */
const TEST_SETTING_FIELDS = ['testCommand', 'testReportPath', 'testTimeoutMinutes'] as const

/** The schema node one Config field declares, as the Host reads it for its settings page. */
function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
  const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
  return dict[field]
}

describe('the board test settings in the configuration document', () => {
  it('operator reading a board with no test configured finds no command and the default timeout', () => {
    // Given a row the Host hands without any test configured
    const value = Config({})

    // When the three keys are read the way the plugin reads them
    // Then the command and the report path are blank, and the timeout is the default
    expect(readConfigField(value.testCommand, 'x')).toBe('')
    expect(readConfigField(value.testReportPath, 'x')).toBe('')
    expect(readConfigField(value.testTimeoutMinutes, 0)).toBe(DEFAULT_TEST_TIMEOUT_MINUTES)
  })

  it('operator reading a configured board sees exactly what they set', () => {
    // Given a row that names the command, the report and the timeout
    const value = Config({
      testCommand: 'npm run test:report',
      testReportPath: 'reports/tasks-flow.json',
      testTimeoutMinutes: 15,
    })

    // When the three keys are read back
    // Then each one carries what was configured
    expect(readConfigField(value.testCommand, '')).toBe('npm run test:report')
    expect(readConfigField(value.testReportPath, '')).toBe('reports/tasks-flow.json')
    expect(readConfigField(value.testTimeoutMinutes, 0)).toBe(15)
  })

  it('admin sees all three keys served as live-editable settings', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When each test key's schema node is read
    // Then every one of them is volatile, which is what a settings write is fenced on
    for (const field of TEST_SETTING_FIELDS) {
      expect(configField(field)?.meta?.volatile, field).toBe(true)
    }
  })

  it('operator typing a timeout outside the supported range is refused by the schema', () => {
    // Given a row whose timeout is not a whole number of minutes inside the range
    // When the schema resolves it
    // Then the value is refused instead of being stored as a timeout no run can use
    expect(() => Config({ testTimeoutMinutes: 0 })).toThrow()
    expect(() => Config({ testTimeoutMinutes: 24 * 60 + 1 })).toThrow()
    expect(() => Config({ testTimeoutMinutes: 1.5 })).toThrow()
  })

  it('operator setting the timeout of an hour sees it accepted as the default', () => {
    // Given a timeout of an hour, the default the board waits with
    // When the schema resolves the row
    // Then the value is accepted as a timeout the board can wait with
    expect(() => Config({ testTimeoutMinutes: DEFAULT_TEST_TIMEOUT_MINUTES })).not.toThrow()
  })
})
