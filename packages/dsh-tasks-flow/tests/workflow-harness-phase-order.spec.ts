/**
 * The column a card waits in.
 *
 * A column is not a journal of what happened to a card: it is the place the
 * card waits for the phase it is in right now. The phase is read from the
 * card's own gates and from the state of its merge, and the order of the
 * phases is fixed: review, then merge, then test.
 *
 * The case here fixes the simplest end of that order: a card that owes no
 * phase at all finishes on its own.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { card, cleanup, scenario, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * A scenario with one card that runs in the project's own checkout.
 * @returns the scenario.
 */
function plainCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'off' })
  open.push(live)
  return live
}

describe('the column a card waits in', () => {
  it('operator sees a card without isolation finish on its own', async () => {
    // Given a card that runs in the project's own checkout and owes no phase
    const live = plainCard()

    // When the card runs and its work is done
    await workOnTheCard(live)

    // Then the card is done, with nothing left to wait for
    expect(card(live).status).toBe('done')
    expect(card(live).isolation).toBeUndefined()
    expect(card(live).executions.at(-1)?.result).toBe('succeeded')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
