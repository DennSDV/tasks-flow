/**
 * The per-workspace test infrastructure mode: `testInfraMode` maps a board
 * workspace id to `auto` (the default: the board may probe the project) or
 * `off` (probe and its follow-up work are switched off for that workspace).
 * The mode is a setting of the BOARD, held in the Host config document, not
 * in the repository: it is board behavior, not project content.
 *
 * The schema cases mount the real Config the Host validates the row against;
 * the resolver cases pin the default and the tolerance for junk values.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField } from '../src/index.ts'
import { resolveTestInfraMode } from '../src/core/test-infra.ts'

/** The schema node one Config field declares, as the Host reads it for its settings page. */
function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
  const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
  return dict[field]
}

describe('the test infrastructure mode of the board config', () => {
  it('operator opens the settings of an unconfigured board sees no workspace switched off', () => {
    // Given a row the Host hands without any testInfraMode configured
    const value = Config({})

    // When the map is read the way the plugin reads a volatile field
    const modes = readConfigField(value.testInfraMode, {})

    // Then no workspace is named and the resolver answers the default mode
    expect(modes).toEqual({})
    expect(resolveTestInfraMode(modes, 'workspace-1')).toBe('auto')
  })

  it('operator switches one workspace off sees that workspace off and every other auto', () => {
    // Given a row that switches exactly one workspace off
    const value = Config({ testInfraMode: { 'workspace-1': 'off' } })
    const modes = readConfigField(value.testInfraMode, {})

    // When the mode is resolved per workspace
    // Then only the named workspace is off
    expect(resolveTestInfraMode(modes, 'workspace-1')).toBe('off')
    expect(resolveTestInfraMode(modes, 'workspace-2')).toBe('auto')
  })

  it('admin sees the mode served as a live-editable settings field', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When the testInfraMode schema node is read
    // Then it is volatile, which is what a settings write is fenced on
    expect(configField('testInfraMode')?.meta?.volatile).toBe(true)
  })

  it('operator storing a mode outside auto and off is refused by the schema', () => {
    // Given a row whose mode value for a workspace is not one this build knows
    // When the schema resolves it
    // Then the value is refused instead of stored
    expect(() => Config({ testInfraMode: { 'workspace-1': 'yolo' as never } })).toThrow()
  })

  it('operator reads a stored map carrying junk answers the default mode without a throw', () => {
    // Given a map edited by hand into values the resolver must not trust
    // When the mode is resolved
    // Then an unknown mode, an absent map and an absent id all answer auto
    expect(resolveTestInfraMode({ 'workspace-1': 'yolo' }, 'workspace-1')).toBe('auto')
    expect(resolveTestInfraMode(undefined, 'workspace-1')).toBe('auto')
    expect(resolveTestInfraMode({ 'workspace-1': 'off' }, undefined)).toBe('auto')
    expect(resolveTestInfraMode({ 'workspace-1': 7 }, 'workspace-1')).toBe('auto')
  })
})
