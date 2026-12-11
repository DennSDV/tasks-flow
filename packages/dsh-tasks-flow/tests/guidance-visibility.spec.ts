/**
 * The tasks-flow announcement is visibility-gated: the guidance names the
 * `tasks_flow_*` tools, so it renders only while at least one of them is
 * reachable. This is the native convention
 * (`@deepseek-ai/dsh-tool-subagent` renders its section through the same
 * `tools.get(name, scope)` read), and it is what keeps a deployment that
 * serves no tool registry — or a scope whose tools were restricted away — from
 * carrying guidance for tools it cannot call.
 */
import { describe, expect, it } from 'vitest'
import { TASKS_FLOW_TOOL_NAMES } from '../src/host/agent-tools.ts'
import { visibleToolText } from '../src/tool-surface.ts'
import { TASKS_FLOW_GUIDANCE } from '../src/index.ts'

/** A registry stub exposing exactly the given names. */
function registryWith(names: readonly string[]) {
  const visible = new Set(names)
  return { get: (name: string) => (visible.has(name) ? { name } : undefined) }
}

describe('tasks-flow announcement visibility', () => {
  it('user on a registry without the board tools reads no board announcement', () => {
    // Given a deployment whose tool surface does not carry the board tools
    const text = visibleToolText(registryWith([]), TASKS_FLOW_TOOL_NAMES, TASKS_FLOW_GUIDANCE)

    // When the announcement renders for a scope
    // Then it is empty rather than naming tools the session cannot call
    expect(text({ scope: {} })).toBe('')
  })

  it('user whose board tools are reachable reads the announcement', () => {
    // Given the board's tools are on the wire
    const text = visibleToolText(registryWith(['tasks_flow_list']), TASKS_FLOW_TOOL_NAMES, TASKS_FLOW_GUIDANCE)

    // When it renders
    // Then the guidance is present
    expect(text({ scope: {} })).toBe(TASKS_FLOW_GUIDANCE)
  })

  it('operator sees the announcement cover every registered board tool name', () => {
    // Given the registered surface
    // When the gate is asked about each name in turn
    // Then each one renders the guidance, so none is silently ungated
    expect(TASKS_FLOW_TOOL_NAMES.length).toBe(10)
    for (const name of TASKS_FLOW_TOOL_NAMES) {
      expect(visibleToolText(registryWith([name]), TASKS_FLOW_TOOL_NAMES, 'G')({})).toBe('G')
    }
  })
})
