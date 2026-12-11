/**
 * The phases of a card that the board has to finish, whatever happened to them.
 *
 * Three things can leave a card standing with a phase nobody is carrying:
 *
 * - the work of the card brought NO changes, so the synchronization had
 *   nothing to bring and the final merge has nothing to carry — the card is in
 *   the Test column all the same, because a card that owes a test is tested
 *   whatever the merge will one day say;
 * - the Host RESTARTED while a phase session was running: the phase lives on
 *   the card, the session lives in the board's memory, and a board that came
 *   back empty knew neither of them — the card waited for a reviewer, or for a
 *   conflict resolution that nobody was going to deliver;
 * - the Host RESTARTED while the board's own TEST SCRIPT was running: the mark
 *   that says "the board is testing this card" lives on the card, but the
 *   handle to the process lives in the board's memory, so a board that came
 *   back empty knew that a test was running and not which process it was.
 *
 * The contract these cases fix:
 *
 * - a card whose work changed nothing is still synchronized and tested: a
 *   green board test closes it exactly like any other;
 * - a review whose session is gone ends in a state the card NAMES: the
 *   reviewer did not finish (a crash);
 * - a phase whose session SURVIVED the restart keeps waiting: the board does
 *   not conclude a phase on the strength of its own lost memory;
 * - a conflict resolution the restart lost leaves the card waiting with the
 *   conflict it carries: the board never guesses a resolution, and the base
 *   branch is untouched;
 * - a board test the restart interrupted leaves no phase without a process: the
 *   board concludes the test as one that wrote no report and hands the card to
 *   a person, and the base branch stays untouched.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host. The board's test is a real child
 * process, so cases wait for it with `waitForCard`.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cardLabels } from '../src/client/board/card-view.ts'
import { confirmPhaseOf, humanPhaseOf, reviewVerdictOf } from '../src/core/card-phase.ts'
import {
  apply,
  card,
  cardCheckout,
  cleanup,
  lastOpenedSession,
  poll,
  readOn,
  releaseTheTest,
  respond,
  restart,
  reviewSession,
  scenario,
  settle,
  startTheCardRun,
  testCheckout,
  waitForCard,
  waitForFile,
  waitForHost,
  waitForPathToGo,
  workOnTheCard,
  type WorkflowScenario,
} from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/** The board's test script that reports green. */
const GREEN_COMMAND = 'node -e "require(\'fs\').writeFileSync(process.env.TASKS_FLOW_TEST_REPORT, JSON.stringify({ checks: [{ name: \'board\', status: \'passed\' }] }))"'

/**
 * The board's test script that waits for the case to let it go.
 *
 * The script leaves a mark in its own checkout and waits for a file the case
 * writes when it is ready: the test then lasts exactly as long as the case
 * needs it to, and no second of real time passes in the test itself.
 */
const HELD_COMMAND = 'node -e "const fs=require(\'fs\');fs.writeFileSync(\'started.txt\',\'started\');while(!fs.existsSync(\'release.txt\')){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)};fs.writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'board\',status:\'passed\'}]}))"'

/**
 * A scenario with one card that owes an automatic test the board runs itself.
 * @param command - the script the board runs.
 * @returns the scenario.
 */
function testedCard(command: string = GREEN_COMMAND): WorkflowScenario {
  const live = scenario({
    isolationMode: 'worktree',
    testMode: 'auto',
    boardTest: { command },
  })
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
  it('operator sees a card whose work changed nothing synchronized, tested and closed by a green test', async () => {
    // Given a card whose work changed nothing
    const live = testedCard()

    // When that work ended
    await changeNothing(live)

    // Then the card waits in the test column with its merge still pending:
    // the stages come in order, and the merge speaks only after the test
    expect(card(live).isolation?.merge.status).toBe('pending')
    // And the board ran its own test in a checkout of the branch: no tester
    // session was ever opened
    const settled = await waitForCard(live, task => task.status === 'done')
    expect(settled.testResult?.outcome).toBe('passed')
    expect(live.host.creates).toHaveLength(1)
    // A merge with nothing to bring is a concluded merge all the same
    expect(settled.isolation?.merge.status === 'merged' || settled.isolation?.merge.status === 'no-changes').toBe(true)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('when a Host restart loses the session of a phase', () => {
  it('operator sees the review phase end in a crash the card names', async () => {
    // Given a card whose reviewer session the host lost
    const live = reviewedCard()
    await workOnTheCard(live)
    const reviewer = reviewSession(live)
    live.host.sessions.delete(reviewer)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the round is recorded as a crash: the work is neither synchronized
    // nor tested nor merged, and the card waits in the review column for a
    // person
    expect(reviewVerdictOf(card(live))?.status).toBe('crashed')
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.reviewCrashed')
    // And the crash is recorded against the very session that was lost
    expect(reviewVerdictOf(card(live))?.sessionId).toBe(reviewer)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a review whose session survived the restart keep waiting', async () => {
    // Given a card whose reviewer session is still alive
    const live = reviewedCard()
    await workOnTheCard(live)
    const reviewer = reviewSession(live)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the phase is still open: the board watches the session again instead
    // of concluding the phase on the strength of its own lost memory
    expect(reviewVerdictOf(card(live))?.status).toBe('pending')
    expect(reviewVerdictOf(card(live))?.sessionId).toBe(reviewer)
    expect(card(live).status).toBe('review')
    expect(cardLabels(card(live)).map(label => label.key)).toContain('card.label.reviewRunning')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a lost conflict resolution leave the card waiting with its conflict', async () => {
    // Given a card whose synchronization collided with a base branch that
    // moved, and whose resolution session the host then lost
    const live = testedCard()
    const work = await startTheCardRun(live, {
      file: 'base.txt',
      content: 'the card line\n',
      message: 'the card changes the shared file',
    })
    live.repository.writeFile(live.repository.repo, 'base.txt', 'the operator line\n')
    live.repository.commitAll(live.repository.repo, 'the operator changes the shared file')
    await respond(live, work.sessionId, 'completed', { text: 'the shared file is changed' })
    await waitForCard(live, task => task.isolation?.sync?.status === 'conflict')
    // The resolution session has to be truly up before it is lost
    await waitForHost(live, () =>
      live.host.creates.length === 2 && (live.host.sessions.get(lastOpenedSession(live) ?? '')?.running ?? false),
    { timeoutMs: 40_000 })
    await settle()
    const resolution = lastOpenedSession(live)
    live.host.sessions.delete(resolution)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the card still waits in the test column with the conflict it
    // carries: the board does not guess a resolution, and the base branch is
    // untouched
    const waiting = card(live)
    expect(waiting.status).toBe('test')
    expect(waiting.isolation?.sync?.status).toBe('conflict')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(readOn(live, 'main', 'base.txt')).toBe('the operator line\n')
    expect(cardLabels(waiting).map(label => label.key)).toContain('card.label.baseConflict')
    // And the card's own checkout is still on disk for a person to inspect
    expect(existsSync(cardCheckout(live) ?? '')).toBe(true)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})

describe('when a Host restart interrupts the board test', () => {
  it('operator sees the interrupted test leave no phase without a process', async () => {
    // Given a card whose board test is at work when the Host goes down
    const live = testedCard(HELD_COMMAND)
    await workOnTheCard(live)
    const checkout = testCheckout(live)
    await waitForFile(join(checkout, 'started.txt'))
    await waitForCard(live, task => task.testRunning === true)

    // When the board restarts
    restart(live)
    await poll(live)

    // Then the test is concluded as one that wrote no report: the board cannot
    // reattach to a process it lost and never guesses a verdict, so the card
    // waits in the test column for a person
    const waiting = card(live)
    expect(waiting.testRunning).toBe(false)
    expect(waiting.testResult?.outcome).toBe('no-report')
    expect(waiting.status).toBe('test')
    expect(waiting.isolation?.merge.status).toBe('pending')
    expect(cardLabels(waiting).map(label => label.key)).toContain('card.label.reportNotReceived')
    // And the base branch is untouched: nothing that was not tested got in
    expect(readOn(live, 'main', 'widget.txt')).toBeUndefined()

    // And the process the board started does not outlive the case
    releaseTheTest(live)
    await waitForPathToGo(checkout)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card wait for a person rather than for a test nobody runs', async () => {
    // Given a card whose board test was interrupted by a Host restart
    const live = testedCard(HELD_COMMAND)
    await workOnTheCard(live)
    const checkout = testCheckout(live)
    await waitForFile(join(checkout, 'started.txt'))
    await waitForCard(live, task => task.testRunning === true)
    restart(live)
    await poll(live)

    // When the card is read as it waits
    const waiting = card(live)

    // Then the card waits for a person in the test column: the confirm button
    // is the answer, and the board does not wait for a process that is gone
    expect(waiting.status).toBe('test')
    expect(humanPhaseOf(waiting)).toBe('test')
    expect(confirmPhaseOf(waiting)).toBe('test')
    expect(waiting.testResult?.outcome).toBe('no-report')

    // And the process the board started does not outlive the case
    releaseTheTest(live)
    await waitForPathToGo(checkout)
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
