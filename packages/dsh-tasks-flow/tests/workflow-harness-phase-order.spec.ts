/**
 * The column a card waits in.
 *
 * A column is not a journal of what happened to a card: it is the place the
 * card waits for the phase it is in right now. The phase is read from the
 * card's own gates, from its test result and from the state of its merge, and
 * the order of the phases is fixed: review, then the test of the synchronized
 * branch, then the merge.
 *
 * The case here fixes the simplest end of that order: a card that owes no
 * phase at all finishes on its own, and a card that owes an automatic review
 * and an automatic test walks them without a tester session — the board runs
 * the test script itself.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { card, cleanup, endTheReview, operatorCheckout, review, scenario, waitForCard, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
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

  it('operator sees a card without isolation reach done on its own with automatic review and a green board test', async () => {
    // Given a card that runs in the project's own checkout and owes an
    // automatic review and an automatic test, with a board test script that
    // reports green
    const live = scenario({
      isolationMode: 'off',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
      boardTest: { command: 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'board\', status: \'passed\' }] }))"' },
    })
    open.push(live)

    // When the card runs and its work is done
    await workOnTheCard(live)

    // Then the board opened a reviewer for the card in its own workspace, and
    // the card waits in the review column with the phase carrying the verdict
    expect(card(live).isolation).toBeUndefined()
    expect(card(live).status).toBe('review')
    expect(card(live).phaseReview?.status).toBe('pending')
    expect(cardLabels(card(live)).map(mark => mark.key)).toContain('card.label.reviewRunning')

    // When the reviewer approves the work and its session ends
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then the board runs its own test script — no tester session is opened:
    // the only sessions of the scenario are the work and the review. The
    // green test lands while the card still shows the review column, and the
    // card then goes straight to done.
    const sessions = live.host.creates.map(create => create.sessionId)
    expect(sessions).toHaveLength(2)
    expect(sessions).toContain(card(live).executions.at(-1)?.sessionId)
    expect(sessions).toContain(card(live).phaseReview?.sessionId)
    // The reviewer's verdict survives as the card's own verdict
    expect(card(live).phaseReview?.status).toBe('approved')

    // When the board's test script reports green
    const settled = await waitForCard(live, task => task.status === 'done')

    // Then the card reached done on its own, with the test result on it and
    // the operator's checkout left alone
    expect(settled.status).toBe('done')
    expect(settled.phaseReview?.status).toBe('approved')
    expect(settled.testResult?.outcome).toBe('passed')
    expect(settled.isolation).toBeUndefined()
    expect(operatorCheckout(live)).toBe(live.repository.repo)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
