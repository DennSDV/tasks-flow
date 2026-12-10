/**
 * The automatic review of a card's own work.
 *
 * A card whose gate says "this work needs a review" and whose review the
 * BOARD takes gets a SEPARATE session that judges the change before the
 * branch is merged back. The verdict is structural: it arrives through the
 * board's own review tool, never as prose in the conversation.
 *
 * The cases here fix the contract of that phase: the merge waits for the
 * verdict, the reviewer is a separate read-only session in the card's own
 * checkout, and an approval merges the branch back and moves the card on — at
 * the END of the reviewer session, not at the moment the reviewer speaks (see
 * `workflow-auto-review.spec.ts` for when a verdict becomes real).
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { card, cleanup, endTheReview, review, scenario, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * A scenario with one card that owes an automatic review of its own work.
 * @returns the scenario.
 */
function reviewedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree', needReview: true, needReviewMode: 'auto' })
  open.push(live)
  return live
}

describe('the automatic review of a card', () => {
  it('operator sees the merge deferred until the review verdict arrives', async () => {
    // Given a card that owes an automatic review
    const live = reviewedCard()

    // When its run did the work and ended
    await workOnTheCard(live)

    // Then the work waits on the card's branch, and the card waits in review
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the reviewer run as a separate read-only session in the card checkout', async () => {
    // Given a card that owes an automatic review
    const live = reviewedCard()

    // When its run did the work and ended
    const work = await workOnTheCard(live)

    // Then the reviewer got a session of its own, opened in the card's checkout
    const reviewer = live.host.creates[1]
    expect(reviewer?.sessionId).not.toBe(work.sessionId)
    expect(reviewer?.cwd).toBe(work.checkout)
    // And it may not change anything
    expect(live.commands.commands).toEqual([
      { sessionId: reviewer?.sessionId, line: '/permission read-only' },
    ])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the branch merged and the card done after the approving reviewer ends', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = reviewedCard()
    await workOnTheCard(live)

    // When the reviewer approves the work through the board's review tool
    const answer = await review(live, true, 'the widget does what the card asked')

    // Then the verdict is recorded, and nothing else has happened yet
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')

    // And when the reviewer session ends, the branch is merged back into the
    // base branch and the card is done
    await endTheReview(live)
    expect(card(live).isolation?.review?.status).toBe('approved')
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
