/**
 * When the verdict of an automatic review becomes real.
 *
 * A review is a session of the board's own, and it reads the work in the CARD's
 * checkout: the directory the branch was made in. An approval merges that branch
 * back and removes the checkout, so a verdict applied at the moment the reviewer
 * calls the tool takes the ground from under a session that is still standing on
 * it — the card claims a passed review while its reviewer is still running, and
 * the board forgets a session that dies on the way.
 *
 * The contract these cases fix is therefore about TIME, not about content:
 *
 * - a verdict is RECORDED at the tool call and APPLIED at the end of the session
 *   that delivered it;
 * - the card's checkout lives as long as the reviewer does;
 * - a reviewer session that ends in an error is a named state on the card, and it
 *   is not an approval;
 * - silence is still not an approval, and exactly one rework is still the whole
 *   of what a rejection buys.
 *
 * The scenario runs against the REAL board (real ledger, real host service, real
 * git) with a scripted DSH host.
 */
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  card,
  cardCheckout,
  cleanup,
  endTheReview,
  operatorCheckout,
  poll,
  review,
  reviewSession,
  scenario,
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
 * A scenario with one card that owes an automatic review of its own work.
 * @returns the scenario.
 */
function reviewedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree', needReview: true, needReviewMode: 'auto' })
  open.push(live)
  return live
}

/** The card's review verdict, or nothing when the card was never reviewed. */
function verdict(live: WorkflowScenario): { status: string; round: number; decision?: string; reason?: string } {
  const review = card(live).isolation?.review ?? card(live).phaseReview
  if (review === undefined) throw new Error('the card carries no review verdict')
  return review
}

describe('when an automatic review verdict becomes real', () => {
  it('operator sees the verdict recorded and nothing else moved while the reviewer is still running', async () => {
    // Given a card whose work a reviewer is looking at
    const live = reviewedCard()
    await workOnTheCard(live)

    // When the reviewer approves the work through the board's review tool
    const answer = await review(live, true, 'the widget does what the card asked')

    // Then the board records the decision and answers that it is recorded
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(verdict(live).status).toBe('recorded')
    expect(verdict(live).decision).toBe('approved')
    // And the card does not claim an approval: it still waits in the review
    // column and its branch is still off the base branch
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(live.repository.git(live.repository.repo, ['show', 'refs/heads/main:widget.txt']).code).not.toBe(0)
    // And the round it belongs to is the one the board opened
    expect(verdict(live).round).toBe(1)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card checkout stay alive until the reviewer session ends', async () => {
    // Given a card whose reviewer has already approved the work
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')
    const checkout = cardCheckout(live)
    if (checkout === undefined) throw new Error('the isolated card has no checkout')

    // Then the checkout of the card is still there while its reviewer runs: that
    // is the directory the review is reading
    expect(existsSync(checkout)).toBe(true)

    // When the reviewer session ends
    await endTheReview(live)

    // Then the approval is applied — the branch is merged and the checkout of the
    // card, no longer anyone's workbench, is removed
    expect(existsSync(checkout)).toBe(false)
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(live.repository.git(live.repository.repo, ['show', 'refs/heads/main:widget.txt']).stdout).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the approval carried out when the reviewer session ends', async () => {
    // Given a card whose reviewer approved the work
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When the reviewer session ends
    await endTheReview(live)

    // Then the verdict became the card's own: approved, merged, and the card moved on
    expect(verdict(live).status).toBe('approved')
    expect(verdict(live).decision).toBeUndefined()
    expect(card(live).status).toBe('done')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the rework sent only when the rejecting reviewer session ends', async () => {
    // Given a card whose work the first reviewer rejects
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')

    // Then nothing has been sent back yet: the rejection waits for its session,
    // and the work session has received no rework instruction
    expect(verdict(live).status).toBe('recorded')
    expect(verdict(live).decision).toBe('rejected')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(live.host.prompts.filter(prompt => prompt.sessionId === work.sessionId)).toHaveLength(1)

    // When the reviewer session ends
    await endTheReview(live)

    // Then exactly one rework is sent, in the very session the work happened in
    expect(verdict(live).status).toBe('rejected')
    expect(card(live).executions).toHaveLength(2)
    const rework = live.host.prompts.filter(prompt => prompt.sessionId === work.sessionId)
    expect(rework).toHaveLength(2)
    expect(rework[1].text).toContain('the widget has no test')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a reviewer session that crashed as a named state on the card', async () => {
    // Given a card whose reviewer dies without saying anything
    const live = reviewedCard()
    const work = await workOnTheCard(live)
    const reviewer = reviewSession(live)

    // When that session ends in an error
    await endTheReview(live, 'error')

    // Then the board says what happened instead of forgetting the session: the
    // round is recorded as a crash, the work is neither merged nor sent back, and
    // the card waits in the review column for a person
    expect(verdict(live).status).toBe('crashed')
    expect(verdict(live).reason).toContain('the reviewer session ended without finishing')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')
    expect(card(live).executions).toHaveLength(1)
    expect(live.host.prompts.filter(prompt => prompt.sessionId === work.sessionId)).toHaveLength(1)
    // And the checkout is still there: nobody removed a directory under a crash
    expect(existsSync(cardCheckout(live) ?? '')).toBe(true)
    // And the board watched the session it named: the crash is recorded against
    // the very session that died
    expect(card(live).isolation?.review?.sessionId).toBe(reviewer)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a verdict delivered before a crash applied with the crash noted', async () => {
    // Given a card whose reviewer approved the work and then died
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When that session ends in an error
    await endTheReview(live, 'error')

    // Then the decision the reviewer managed to deliver is applied, and the card
    // says that the session did not finish after delivering it
    expect(verdict(live).status).toBe('approved')
    expect(verdict(live).reason).toContain('the widget does what the card asked')
    expect(verdict(live).reason).toContain('the reviewer session did not finish after it delivered this verdict')
    expect(card(live).isolation?.merge.status).toBe('merged')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a second verdict from the same review refused', async () => {
    // Given a card whose reviewer already delivered a verdict
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // When the same session tries to deliver another one
    const second = await review(live, false, 'on second thought the widget has no test')

    // Then the board refuses it and keeps the first decision
    expect(second.ok).toBe(false)
    expect(String(second.code)).toBe('review-refused')
    expect(String(second.message ?? '')).toContain('already delivered')
    expect(verdict(live).decision).toBe('approved')

    // And when the session ends, the verdict that stands is the one it said first
    await endTheReview(live)
    expect(verdict(live).status).toBe('approved')
    expect(card(live).isolation?.merge.status).toBe('merged')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait for nobody while a recorded verdict waits for its session', async () => {
    // Given a card whose reviewer has approved and is still running
    const live = reviewedCard()
    await workOnTheCard(live)
    await review(live, true, 'the widget does what the card asked')

    // Then the card is still the board's own business: the board applies the
    // verdict at the end of the session, so there is nothing for a person to
    // confirm and no branch was merged under the live reviewer
    expect(card(live).isolation?.review?.status).toBe('recorded')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')

    // And when the board polls the card while that reviewer session still runs
    const before = JSON.stringify(card(live).isolation)
    await poll(live)

    // Then nothing about the card moved: the verdict waits for its session, not for a person
    expect(JSON.stringify(card(live).isolation)).toBe(before)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees an automatic review run on a card without isolation', async () => {
    // Given a card that runs in the project's own checkout and owes a review
    const live = scenario({ isolationMode: 'off', needReview: true, needReviewMode: 'auto' })
    open.push(live)
    await workOnTheCard(live)

    // Then a reviewer was opened in the card's own workspace, and the verdict
    // has somewhere to live despite the card carrying no isolation record
    expect(card(live).isolation).toBeUndefined()
    expect(card(live).status).toBe('review')
    expect(verdict(live).status).toBe('pending')
    const reviewerPrompt = live.host.prompts.filter(prompt => prompt.sessionId === reviewSession(live))
    expect(reviewerPrompt).toHaveLength(1)
    expect(reviewerPrompt[0].text).toContain('the widget is added')
    // And the reviewer is given the work itself: the file the run wrote and
    // the diff of the work against the commit it started from
    expect(reviewerPrompt[0].text).toContain('widget.txt')
    expect(reviewerPrompt[0].text).toContain('the work of the card')
    // And the reviewer works in the card's own workspace, read-only
    const reviewerLaunch = live.host.creates.find(create => create.sessionId === reviewSession(live))
    expect(reviewerLaunch?.cwd).toBe(operatorCheckout(live))

    // When the reviewer approves the work and its session ends
    await review(live, true, 'the widget does what the card asked')
    // Then the verdict is recorded first, and only applied at the session end
    expect(verdict(live).status).toBe('recorded')
    expect(card(live).status).toBe('review')
    await endTheReview(live)

    // Then the approval stands on the card and the card is done on its own:
    // no merge was owed, so nothing parks it in the review column
    expect(verdict(live).status).toBe('approved')
    expect(card(live).status).toBe('done')
    expect(card(live).isolation).toBeUndefined()
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
