/**
 * The stand itself: what it leaves behind.
 *
 * The stand runs against a throwaway repository and a throwaway board
 * environment, and it takes the ledger's lock while it lives. A case that
 * ends must leave nothing of that behind: no directory in the temp tree, no
 * lock file, no session of the scenario still running.
 *
 * This file holds no case about the board's behaviour: it guards the stand.
 */
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, scenario, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

describe('the stand of a scenario', () => {
  it('operator sees the temporary directories and the lock gone after the scenario', async () => {
    // Given a scenario with its own repository and its own board environment
    const live = scenario({ isolationMode: 'worktree' })
    open.push(live)
    const repositoryRoot = live.repository.root
    const sandboxRoot = live.sandbox.root
    const lockFile = live.ledger.lockFile
    expect(existsSync(repositoryRoot)).toBe(true)
    expect(existsSync(lockFile)).toBe(true)

    // When the scenario is closed
    cleanup(live)
    open.splice(open.indexOf(live), 1)

    // Then nothing of it is left: no directory, no lock
    expect(existsSync(repositoryRoot)).toBe(false)
    expect(existsSync(sandboxRoot)).toBe(false)
    expect(existsSync(lockFile)).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the clock of the scenario stand still', async () => {
    // Given a scenario whose clock is fixed
    const live = scenario({ isolationMode: 'worktree' })
    open.push(live)
    const first = live.clock.now()

    // When the scenario lives on without touching the clock
    await new Promise(resolve => setImmediate(resolve))

    // Then the clock did not move on its own
    expect(live.clock.now()).toBe(first)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
