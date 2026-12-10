/**
 * The guards that keep a board test out of the operator's board.
 *
 * The scenarios in `board-scenarios.spec.ts` are worthless without them: a
 * board test that wrote into a live board would damage the operator's work,
 * and the damage would be silent. These guards are therefore tested on their
 * own, and they are the reason the suite is safe to run on a working machine.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assertIsolatedTarget,
  cleanupAllSandboxes,
  createTestSandbox,
  liveBoardLocations,
  liveTestHome,
  removeStaleSandboxes,
  sandboxExists,
  sandboxOwnerFile,
  testContour,
} from './harness/sandbox.ts'

afterEach(() => {
  cleanupAllSandboxes()
})

describe('the board test guard', () => {
  it('operator refuses to point a board test at the live board directory', () => {
    // Given the board directory of the running host
    const live = liveBoardLocations()

    // When a board test is pointed at it
    // Then the guard refuses the live board directory by name
    expect(() => assertIsolatedTarget(live.ledgerDir)).toThrow(/live board directory/)
    expect(() => assertIsolatedTarget(join(live.home, 'tasks-flow', 'ledger-v2.json'))).toThrow(/live board directory/)
    expect(() => assertIsolatedTarget(join(live.home, 'sessions'))).toThrow(/live DSH home/)
  })

  it('operator refuses to point a board test at the isolated instance home', () => {
    // Given the home of the plugin's own isolated instance
    const live = liveBoardLocations()

    // When a board test is pointed at it
    // Then the guard refuses it, because that instance holds real work
    expect(() => assertIsolatedTarget(live.isolatedHome)).toThrow(/isolated instance home/)
  })

  it('operator refuses to point a board test outside the temp directory', () => {
    // Given a directory outside the temp directory
    const target = join(liveTestHome(), 'board')

    // When a board test is pointed at it in the default contour
    // Then the guard refuses it, because the default contour is the temp directory only
    expect(testContour()).toBe('isolated')
    expect(() => assertIsolatedTarget(target)).toThrow(/temp directory/)
  })

  it('operator lets a board test run inside the temp directory', () => {
    // Given a sandbox in the temp directory
    const sandbox = createTestSandbox({ label: 'guard' })

    // When the guard judges the sandbox
    // Then it accepts the sandbox
    expect(() => assertIsolatedTarget(sandbox.root)).not.toThrow()
  })

  it('operator finds the sandbox removed when the suite cleans up', () => {
    // Given a sandbox with board data in it
    const sandbox = createTestSandbox({ label: 'cleanup' })

    // When the suite cleans up
    cleanupAllSandboxes()

    // Then nothing of the test data is left on the machine
    expect(sandboxExists(sandbox)).toBe(false)
    expect(existsSync(sandbox.root)).toBe(false)
  })

  it('operator finds the leftovers of a crashed run removed', () => {
    // Given a sandbox left behind by a crashed run
    const sandbox = createTestSandbox({ label: 'stale' })
    // And the process that owned it is gone
    writeFileSync(sandboxOwnerFile(sandbox), '999999999', 'utf8')

    // When the suite removes the stale sandboxes
    removeStaleSandboxes()

    // Then the leftover is gone
    expect(existsSync(sandbox.root)).toBe(false)
  })

  it('operator finds the sandbox of a living test spared by the stale cleanup', () => {
    // Given a sandbox a running test is working in
    const sandbox = createTestSandbox({ label: 'alive' })

    // When the suite removes the stale sandboxes
    removeStaleSandboxes()

    // Then the sandbox of the living test is still there
    expect(existsSync(sandbox.root)).toBe(true)
  })
})
