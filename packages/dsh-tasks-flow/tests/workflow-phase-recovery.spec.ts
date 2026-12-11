/**
 * The phases of a card that the board has to finish, whatever happened to them.
 *
 * Two things can leave a card standing in the Test column with nothing behind
 * it:
 *
 * - the work of the card brought NO changes, so the merge had nothing to
 *   bring — the card is in the Test column, but the tester was never started,
 *   because the board asked the merge for a commit that a merge with nothing
 *   to bring does not have;
 * - the Host RESTARTED while a phase session was running: the phase lives on
 *   the card, the session lives in the board's memory, and a board that came
 *   back empty knew neither of them — the card waited for a verdict that
 *   nobody was going to deliver.
 *
 * The contract these cases fix:
 *
 * - a merge with nothing to bring is a merge all the same, so the project is
 *   tested exactly as it is after any other merge;
 * - a phase whose session is gone ends in a state the card NAMES: the tester
 *   said nothing (a silence), the reviewer did not finish (a crash);
 * - a phase whose session SURVIVED the restart keeps waiting: the board does
 *   not conclude a phase on the strength of its own lost memory.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { reviewVerdictOf, verificationVerdictOf } from '../src/core/card-phase.ts'
import {
  apply,
  card,
  cleanup,
  endTheTest,
  poll,
  respond,
  restart,
  reviewSession,
  scenario,
  settle,
  verificationSession,
  verify,
  workOnTheCard,
  type WorkflowScenario,
} from './harness/workflow.ts'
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

/**
 * A scenario with one card that owes an automatic review of its own work.
 * @returns the scenario.
 */
function reviewedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree', needReview: true, needReviewMode: 'auto' })
  open.push(live)
  return live
}

/**
 * Run a card and change nothing at all.
 *
 * The work of the card is a run that wrote no file, so the branch it works on
 * has no commit the base branch does not have — the merge has nothing to
 * bring.
 *
 * @param live - the scenario.
 */
async function changeNothing(live: WorkflowScenario): Promise<void> {
  apply(live, { kind: 'run', taskId: live.cardId })
  await settle()
  const sessionId = card(live).executions.at(-1)?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  await respond(live, sessionId, 'completed', { text: 'there was nothing to change' })
}

describe('when a card reaches the test phase', () => {
  it('operator sees the tester started even when the merge had nothing to bring', async () => {
    // Given a card whose work changed nothing
    const live = testedCard()

    // When that work ended
    await changeNothing(live)

    // Then the merge is a merge with nothing to bring, and the card waits in the
    // test column
    expect(card(live).isolation?.merge.status).toBe('no-changes')
    expect(card(live).status).toBe('test')
    // And the tester got a session of its own: a card that reached the test
    // phase always gets a tester
    expect(live.host.creates).toHaveLength(2)
    expect(verificationVerdictOf(card(live))?.status).toBe('pending')
    expect(verificationVerdictOf(card(live))?.sessionId).toBe(verificationSession(live))
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a tester that reports a green verdict close a card whose work changed nothing', async () => {
    // Given a card whose work changed nothing and whose tester is running
    const live = testedCard()
    await changeNothing(live)

    // When the tester reports that every gate of the project passed and its
    // session ends
    const answer = await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then the card is done: the project works, and the work of the card was
    // never in it
    expect(answer.ok).toBe(true)
    expect(verificationVerdictOf(card(live))?.status).toBe('passed')
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('when a Host restart loses the session of a phase', () => {
  it('operator sees the test phase end in a silence the card names', async () => {
    // Given a card whose tester session the host lost
    const live = testedCard()
    await workOnTheCard(live)
    const tester = verificationSession(live)
    live.host.sessions.delete(tester)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the phase ends in a silence instead of waiting for ever: the card
    // stays in the test column for a person, and it says that the test said
    // nothing
    expect(verificationVerdictOf(card(live))?.status).toBe('silent')
    expect(card(live).status).toBe('test')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.testSilent')
    // And the silence is recorded against the very session that was lost
    expect(verificationVerdictOf(card(live))?.sessionId).toBe(tester)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the review phase end in a crash the card names', async () => {
    // Given a card whose reviewer session the host lost
    const live = reviewedCard()
    await workOnTheCard(live)
    const reviewer = reviewSession(live)
    live.host.sessions.delete(reviewer)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the round is recorded as a crash: the work is neither merged nor
    // sent back, and the card waits in the review column for a person
    expect(reviewVerdictOf(card(live))?.status).toBe('crashed')
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.reviewCrashed')
    // And the crash is recorded against the very session that was lost
    expect(reviewVerdictOf(card(live))?.sessionId).toBe(reviewer)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a phase whose session survived the restart keep waiting', async () => {
    // Given a card whose tester session is still alive
    const live = testedCard()
    await workOnTheCard(live)
    const tester = verificationSession(live)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the phase is still open: the board watches the session again instead
    // of concluding the phase on the strength of its own lost memory
    expect(verificationVerdictOf(card(live))?.status).toBe('pending')
    expect(verificationVerdictOf(card(live))?.sessionId).toBe(tester)
    expect(card(live).status).toBe('test')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.testRunning')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a recorded verdict survive the restart and be applied when the tester session ends', async () => {
    // Given a card whose tester delivered its verdict and is still alive
    const live = testedCard()
    await workOnTheCard(live)
    const tester = verificationSession(live)
    await verify(live, true, 'every gate of the project passed')

    // When the board restarts and the tester session then ends
    restart(live)
    await poll(live)
    await respond(live, tester, 'completed', { text: 'the test is over' })

    // Then the verdict the board read back off the card is applied: the card is
    // done and its branch is gone
    expect(verificationVerdictOf(card(live))?.status).toBe('passed')
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
