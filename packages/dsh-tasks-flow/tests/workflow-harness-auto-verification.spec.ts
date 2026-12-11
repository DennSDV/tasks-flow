/**
 * The project test that follows a merge.
 *
 * A card whose gate says "this work needs a test" and whose test the BOARD
 * takes gets a SEPARATE session that runs in the PROJECT itself — not in the
 * card's checkout — after the branch was merged back. The verdict is
 * structural: it arrives through the board's own test tool.
 *
 * The cases here fix the contract of that phase: the tester runs in the
 * project, and a green verdict closes the card once the tester session ends.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { card, cleanup, endTheTest, scenario, verify, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * A scenario with one card that owes an automatic test of the project.
 * @returns the scenario.
 */
function testedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree', needTest: true, needTestMode: 'auto' })
  open.push(live)
  return live
}

describe('the automatic project test of a card', () => {
  it('operator sees the tester run in the project, not in the card checkout', async () => {
    // Given a card that owes an automatic test
    const live = testedCard()

    // When its run did the work and ended
    const work = await workOnTheCard(live)

    // Then the tester got a session of its own, in a checkout of the project
    const tester = live.host.creates[1]
    expect(tester?.sessionId).not.toBe(work.sessionId)
    expect(tester?.cwd).not.toBe(work.checkout)
    expect(tester?.cwd).not.toBe(live.repository.repo)
    // And that checkout holds the merged work, so the tester reads the project
    // as it is after the merge
    expect(readFileSync(resolve(tester?.cwd as string, 'widget.txt'), 'utf8')).toBe('the work of the card\n')
    // And the card waits in the test column
    expect(card(live).status).toBe('test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card closed on a green verdict', async () => {
    // Given a card that owes an automatic test and a tester that is running
    const live = testedCard()
    await workOnTheCard(live)

    // When the tester reports that every gate passed and its session ends
    const answer = await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then the card is done: the verdict was applied when the session ended
    expect(answer.ok).toBe(true)
    expect(card(live).isolation?.verification?.status).toBe('passed')
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
