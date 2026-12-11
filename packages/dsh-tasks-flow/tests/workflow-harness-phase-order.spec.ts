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
import { cardLabels } from '../src/client/board/card-view.ts'
import { card, cleanup, endTheReview, endTheTest, operatorCheckout, review, scenario, verificationSession, verify, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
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

  it('operator sees a card without isolation reach done on its own with automatic review and test', async () => {
    // Given a card that runs in the project's own checkout and owes an
    // automatic review and an automatic project test
    const live = scenario({
      isolationMode: 'off',
      needReview: true,
      needReviewMode: 'auto',
      needTest: true,
      needTestMode: 'auto',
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

    // Then the approval is the card's own verdict, and the automatic tester
    // opened in the card's workspace: the card waits in the test column
    expect(card(live).phaseReview?.status).toBe('approved')
    expect(card(live).status).toBe('test')
    expect(card(live).phaseVerification?.status).toBe('pending')
    expect(cardLabels(card(live)).map(mark => mark.key)).toContain('card.label.testRunning')
    // And the tester works in a checkout of its own, not in the copy the
    // operator looks at: the gates of a project write their artifacts
    const testerLaunch = live.host.creates.find(create => create.sessionId === verificationSession(live))
    expect(testerLaunch?.cwd).toContain('test-' + live.cardId)
    expect(testerLaunch?.cwd).not.toBe(operatorCheckout(live))

    // When the tester passes the project and its session ends
    await verify(live, true, 'every gate passed')
    await endTheTest(live)

    // Then the card reached done on its own, with both phase verdicts on it
    expect(card(live).status).toBe('done')
    expect(card(live).phaseReview?.status).toBe('approved')
    expect(card(live).phaseVerification?.status).toBe('passed')
    expect(card(live).isolation).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
