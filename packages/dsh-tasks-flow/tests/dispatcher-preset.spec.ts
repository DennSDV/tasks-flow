/**
 * This board's own dispatcher preset: the identity, the prompt and the rows
 * it declares, and the registration that makes it visible to the Host.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  declareDispatcherPreset,
  dispatcherPresetDefinition,
  presetRowNames,
  TASKS_FLOW_PRESET_PLUGINS,
  TASKS_FLOW_PRESET_PROMPT,
} from '../src/dispatcher-preset.ts'
import { TASKS_FLOW_PRESET_ID } from '../src/core/subtask.ts'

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

describe('this board\'s own dispatcher preset', () => {
  it('operator sees a preset identity this board owns', () => {
    // Given the preset this board declares
    // When its definition is read
    // Then it carries this board's own id, a roster name and a description,
    // and never the identity of another board's preset
    const definition = dispatcherPresetDefinition()
    expect(definition.id).toBe(TASKS_FLOW_PRESET_ID)
    expect(definition.id).toBe('tasks-flow-dispatcher')
    expect(definition.id).not.toBe('liangshen')
    expect(definition.name).toBe('Tasks Flow Dispatcher')
    expect(definition.description).toContain('dispatcher preset')
    expect(definition.plugins.length).toBeGreaterThan(0)
  })

  it('operator reads a prompt of this board\'s own making', () => {
    // Given the preset prompt
    // When it is read
    // Then it names this board's own tools and states the unattended rule
    // that keeps a scheduled dispatch from waiting for a human answer
    expect(TASKS_FLOW_PRESET_PROMPT).toContain('tasks_flow_get')
    expect(TASKS_FLOW_PRESET_PROMPT).toContain('subagent')
    expect(TASKS_FLOW_PRESET_PROMPT).toContain('record-external-outcome')
    expect(TASKS_FLOW_PRESET_PROMPT.toLowerCase()).toContain('unattended')
    expect(TASKS_FLOW_PRESET_PROMPT).not.toContain('liangshen')
  })

  it('operator sees the rows the dispatcher needs, and none that could stop it', () => {
    // Given the composition rows of this preset
    // When their module names are read, the nested rows of a group included
    // Then the delegation tools are there (the dispatcher dispatches
    // subtasks itself) and the ask-user tool is not (a scheduled dispatch
    // has nobody to answer it)
    const names = presetRowNames()
    expect(names).toContain('@deepseek-ai/dsh-tool-subagent')
    expect(names).toContain('@deepseek-ai/dsh-persona')
    expect(names).not.toContain('@deepseek-ai/dsh-tool-ask-user')
    expect(names).not.toContain('liangshen')
    expect(TASKS_FLOW_PRESET_PLUGINS.length).toBeGreaterThan(0)
  })
})

describe('the preset declaration reaches the host registry', () => {
  it('operator whose host serves the registry sees this board\'s definition under this board\'s id', async () => {
    // Given a context whose scoped injection offers the agent-preset registry
    const register = vi.fn(async (_definition: { id: string }) => async () => { /* released on unload */ })
    const { ctx, asked } = fakeContext({ register }, () => { /* unused */ })

    // When the board declares its preset
    declareDispatcherPreset(ctx as never)
    await Promise.resolve()
    await Promise.resolve()

    // Then the registry was asked for it by name and handed this board's
    // definition under this board's id
    expect(asked).toEqual([['agentPresets']])
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0][0].id).toBe(TASKS_FLOW_PRESET_ID)
  })

  it('operator whose registry refuses the declaration sees the board keep serving', async () => {
    // Given a registry that rejects the declaration
    const warn = vi.fn()
    const register = vi.fn(async (_definition: { id: string }) => { throw new Error('duplicate preset id') })
    const { ctx } = fakeContext({ register }, warn)

    // When the board declares its preset
    declareDispatcherPreset(ctx as never)
    await Promise.resolve()
    await Promise.resolve()

    // Then the refusal is logged and nothing is thrown at the board
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain(TASKS_FLOW_PRESET_ID)
  })
})
