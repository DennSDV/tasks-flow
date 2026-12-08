/**
 * The work-report instruction as the deployment configures it: the volatile
 * key the settings card edits, its built-in default, and the value a run reads.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField } from '../src/index.ts'
import { DEFAULT_WORK_REPORT_INSTRUCTION } from '../src/core/work-report.ts'

/** The schema node one Config field declares, as the Host reads it for its settings page. */
function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
  const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
  return dict[field]
}

describe('the work-report instruction setting', () => {
  it('operator opening the settings sees the board wording until they write one', () => {
    // Given a row the Host hands without an instruction configured
    const value = Config({})

    // When the key is read the way the plugin reads it
    // Then it carries the built-in wording, so a board nobody configured says
    // exactly what it always said
    expect(readConfigField(value.workReportInstruction, '')).toBe(DEFAULT_WORK_REPORT_INSTRUCTION)
  })

  it('operator writing an instruction sees it stored as configured', () => {
    // Given a row that configures an instruction
    const value = Config({ workReportInstruction: 'Say what you did, in one line.' })

    // When the key is read back
    // Then it carries what was configured
    expect(readConfigField(value.workReportInstruction, '')).toBe('Say what you did, in one line.')
  })

  it('admin sees the instruction served as a live-editable setting', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When the instruction key's schema node is read
    // Then it is volatile, which is what a settings write is fenced on: an
    // edit reaches the next run without a remount
    expect(configField('workReportInstruction')?.meta?.volatile).toBe(true)
  })
})
