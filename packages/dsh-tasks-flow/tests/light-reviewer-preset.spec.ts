/**
 * This board's own light-reviewer preset: the identity, the one line, and the
 * registration that makes it visible to the Host.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  declareLightReviewerPreset,
  LIGHT_REVIEW_PRESET_PLUGINS,
  LIGHT_REVIEW_PRESET_PROMPT,
  lightReviewerPresetDefinition,
  TASKS_FLOW_LIGHT_REVIEW_PRESET_ID,
} from '../src/light-reviewer-preset.ts'

/** The registry surface this declaration uses, reduced to what it calls. */
interface FakeRegistry {
  register: (definition: { id: string }) => Promise<() => Promise<void>>
}

/**
 * A plugin context whose scoped injection offers the agent-preset registry.
 * @param registry - the registry the declaration will call.
 * @param warn - the logger the declaration reports a refusal to.
 * @returns the context, and the names the scoped injection was asked for.
 */
function fakeContext(registry: FakeRegistry, warn: () => void): { ctx: unknown; asked: string[][] } {
  const asked: string[][] = []
  const ctx = {
    inject: (names: readonly string[], callback: (scoped: unknown) => unknown) => {
      asked.push([...names])
      return callback({ agentPresets: registry })
    },
    logger: { warn },
  }
  return { ctx, asked }
}

describe('this board\'s own light-reviewer preset', () => {
  it('operator sees a preset identity this board owns', () => {
    // Given the preset this board declares for a light review
    // When its definition is read
    // Then it carries this board's own id and a roster description that says
    // what the preset is for
    const definition = lightReviewerPresetDefinition()
    expect(definition.id).toBe(TASKS_FLOW_LIGHT_REVIEW_PRESET_ID)
    expect(definition.id).toBe('tasks-flow-light-reviewer')
    expect(definition.name).toBe('Tasks Flow Light Reviewer')
    expect(definition.description).toContain('light review')
  })

  it('operator sees one persona line as the whole composition', () => {
    // Given the rows of this preset
    // When they are read
    // Then the composition is exactly one persona row, made COMPLETE so that
    // one line is the whole system prompt, with the runtime snapshot off
    expect(LIGHT_REVIEW_PRESET_PLUGINS).toHaveLength(1)
    const row = LIGHT_REVIEW_PRESET_PLUGINS[0]
    expect(row.id).toBe('persona')
    expect(row.name).toBe('@deepseek-ai/dsh-persona')
    expect(row.config).toEqual({
      prefix: LIGHT_REVIEW_PRESET_PROMPT,
      complete: true,
      includeRuntimeContext: false,
    })
    // And the line itself says only what the session is: the card, the round
    // and the verdict format arrive in the user prompt, not here
    expect(LIGHT_REVIEW_PRESET_PROMPT).toBe('You are the light reviewer of a task board card.')
    expect(LIGHT_REVIEW_PRESET_PROMPT.length).toBeLessThan(120)
  })

  it('operator sees no tool, no instructions and no skills in the preset', () => {
    // Given the module names of the preset's rows
    // When they are read
    // Then nothing mounts: the board's tools come from the board's own
    // registration, and the workspace instructions, the skills catalog and
    // the time context have no row to reach this session
    const names = lightReviewerPresetDefinition().plugins.map(row => row.name)
    expect(names).toEqual(['@deepseek-ai/dsh-persona'])
    for (const forbidden of ['dsh-tool-', 'dsh-agent-instructions', 'dsh-time-context', 'dsh-skill']) {
      expect(names.some(name => name.includes(forbidden))).toBe(false)
    }
  })
})

describe('the light-reviewer preset declaration reaches the host registry', () => {
  it('operator whose host serves the registry sees this board\'s definition under this board\'s id', async () => {
    // Given a context whose scoped injection offers the agent-preset registry
    const register = vi.fn(async (_definition: { id: string }) => async () => { /* released on unload */ })
    const { ctx, asked } = fakeContext({ register }, () => { /* unused */ })

    // When the board declares its preset
    declareLightReviewerPreset(ctx as never)
    await Promise.resolve()
    await Promise.resolve()

    // Then the registry was asked for it by name and handed this board's
    // definition under this board's id
    expect(asked).toEqual([['agentPresets']])
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0][0].id).toBe(TASKS_FLOW_LIGHT_REVIEW_PRESET_ID)
  })

  it('operator whose registry refuses the declaration sees the board keep serving', async () => {
    // Given a registry that rejects the declaration
    const warn = vi.fn()
    const register = vi.fn(async (_definition: { id: string }) => { throw new Error('duplicate preset id') })
    const { ctx } = fakeContext({ register }, warn)

    // When the board declares its preset
    declareLightReviewerPreset(ctx as never)
    await Promise.resolve()
    await Promise.resolve()

    // Then the refusal is logged and nothing is thrown at the board: the
    // soft pin lets the light review run under the default preset
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain(TASKS_FLOW_LIGHT_REVIEW_PRESET_ID)
  })
})
