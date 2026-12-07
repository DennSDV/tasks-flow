import { describe, expect, it } from 'vitest'
import { TASKS_FLOW_GUIDANCE } from '../src/index.ts'

describe('tasks-flow model guidance', () => {
  it('tells agents to close visible todo_write plans before the final answer', () => {
    expect(TASKS_FLOW_GUIDANCE).toContain('todo_write')
    expect(TASKS_FLOW_GUIDANCE).toContain('before your final reply')
    expect(TASKS_FLOW_GUIDANCE).toContain('completed')
  })
})
