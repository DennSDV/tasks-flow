/**
 * Apply guard tests: the tasks-flow client bundle must mount exactly once per
 * page lifetime, even when the module factory runs more than once (duplicated
 * client injection). The full apply() is not exercised here because it wires
 * DOM mounting, React portals, and the runtime context; the guard itself is
 * the unit under test, and apply() early-returns on a losing claim.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { claimTasksFlowApply, releaseTasksFlowApply } from '../src/client/apply-guard.ts'

describe('claimTasksFlowApply', () => {
  beforeEach(() => {
    globalThis.__dshTasksFlowApplied = undefined
  })

  it('grants the first claim', () => {
    expect(claimTasksFlowApply()).toBe(true)
  })

  it('rejects later claims in the same page lifetime', () => {
    expect(claimTasksFlowApply()).toBe(true)
    expect(claimTasksFlowApply()).toBe(false)
    expect(claimTasksFlowApply()).toBe(false)
  })

  it('keeps rejecting across independent module instances', () => {
    // Simulates two factory runs: each run is a separate module instance,
    // but they share one globalThis flag.
    expect(claimTasksFlowApply()).toBe(true)
    expect(claimTasksFlowApply()).toBe(false)
    expect(globalThis.__dshTasksFlowApplied).toBe(true)
  })

  it('grants again after the claim is released (fiber unload / hot-reload)', () => {
    expect(claimTasksFlowApply()).toBe(true)
    releaseTasksFlowApply()
    expect(claimTasksFlowApply()).toBe(true)
  })

  it('grants again after a full page reload (flag cleared)', () => {
    expect(claimTasksFlowApply()).toBe(true)
    globalThis.__dshTasksFlowApplied = undefined
    expect(claimTasksFlowApply()).toBe(true)
  })
})
