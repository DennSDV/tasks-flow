/**
 * The column a card waits in: the phase rule of the card's workflow.
 *
 * A column is the place the card waits for its current phase, and the phases
 * happen in a fixed order: review, then the synchronization of the card branch
 * with the base branch, then the test ON that branch, and only then the merge.
 * The base branch only ever receives a tree whose test came out green. The
 * rule reads the card's own gates, its test result and the state of its
 * merge, and it is the same rule on every surface that has to name the column
 * of a card.
 */
import { describe, expect, it } from 'vitest'
import type { BranchMergeStatus } from '../src/core/branch-isolation.ts'
import { isReturnRework, mergeIsThrough, phaseColumn, reportMissing, reviewReturnsExhausted, reviewReturnsUsed, reviewVerdictOf, stageIsManual } from '../src/core/card-phase.ts'
import { nextReviewRound, reviewReturnKindOf, type ReviewVerdict } from '../src/core/review-verdict.ts'
import { createTask, settledStatus, type ExecutionRecord, type ReworkOrigin, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Fix the login page', description: 'desc', prompt: 'do it' }, NOW, 'task-phase'),
    ...overrides,
  }
}

/** A card that ran isolated, with the given state of its merge. */
function isolated(merge: BranchMergeStatus, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return card({
    ...overrides,
    isolation: {
      branch: 'tasks-flow/login-task-phase',
      worktreePath: '/tmp/dsh-tasks-flow/task-phase',
      repositoryRoot: '/tmp/dsh-tasks-flow/repo',
      baseBranch: 'main',
      baseCommit: '0123456789abcdef',
      merge: { status: merge },
    },
  })
}

describe('the column a card waits in', () => {
  it('operator with a card that owes no stage and no merge finds the card done', () => {
    // Given a card that declares no gate at all
    const task = card()

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits nowhere: nothing is owed to it
    expect(column).toBe('done')
  })

  it('operator with a card that owes no stage finds the card done after the merge', () => {
    // Given a card that declares no gate and whose branch was merged back
    const task = isolated('merged')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits nowhere: the work is merged and nothing is owed
    expect(column).toBe('done')
  })

  it('operator with a card that owes no stage finds the card in the test column while the merge is still to come', () => {
    // Given a card that declares no gate and whose branch is not merged yet
    const task = isolated('pending')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card stands under the test column's name until the board has
    // carried the branch home: a test-less card is synchronized and merged
    // straight away, and only a card that got there is done
    expect(column).toBe('test')
  })

  it('operator with a card that owes a review finds the card in the review column', () => {
    // Given a card that owes a review and whose branch is not merged yet
    const task = isolated('pending', { needReview: true })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for the review, because the review comes before the merge
    expect(column).toBe('review')
  })

  it('operator with a card that owes a review and whose branch is merged finds the card done', () => {
    // Given a card that owes a review and whose branch was merged back
    const task = isolated('merged', { needReview: true })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the review is behind the card and the card waits nowhere
    expect(column).toBe('done')
  })

  it('operator with a card that owes a test finds the card in the test column', () => {
    // Given a card that owes a test and whose branch is not merged yet
    const task = isolated('pending', { testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits under the test column's name: past the review the
    // branch is synchronized with the base and tested there, and only a green
    // test lets the merge carry it home
    expect(column).toBe('test')
  })

  it('operator with a card that owes a test and whose branch is merged finds the card done', () => {
    // Given a card that owes a test and whose branch was merged back
    const task = isolated('merged', { testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits nowhere: the merge only happens after the test of
    // the branch came out green, so a merged branch is a tested one
    expect(column).toBe('done')
  })

  it('operator with a card that owes both stages finds the card in the review column', () => {
    // Given a card that owes a review and a test and whose branch is not merged yet
    const task = isolated('pending', { needReview: true, testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for the review first: the stages happen one after another
    expect(column).toBe('review')
  })

  it('operator with a card that owes both stages and whose branch is merged finds the card done', () => {
    // Given a card that owes a review and a test and whose branch was merged back
    const task = isolated('merged', { needReview: true, testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then every stage is behind the card: the merge only carries a branch the
    // review approved and the test found green
    expect(column).toBe('done')
  })

  it('operator with a card whose board test came out red finds the card in the test column', () => {
    // Given a card whose test failed on the synchronized branch, before any merge
    const task = isolated('pending', {
      testMode: 'manual',
      status: 'test',
      testResult: { outcome: 'failed', checks: [{ name: 'build', status: 'failed' }], attempt: 1 },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for a person: a red test is not the end of the card,
    // and the base branch never saw the work
    expect(column).toBe('test')
  })

  it('operator with a card whose board test passed and whose branch is merged finds the card done', () => {
    // Given a card whose test passed and whose tested branch was merged back
    const task = isolated('merged', {
      testMode: 'manual',
      status: 'done',
      testResult: { outcome: 'passed', checks: [{ name: 'build', status: 'passed' }], attempt: 1 },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the test stage is over and the card waits nowhere
    expect(column).toBe('done')
  })

  it('operator with a card that is worked on again finds the card in the test column', () => {
    // Given a card whose test passed before and that is worked on again
    const task = isolated('pending', {
      testMode: 'manual',
      status: 'running',
      testResult: { outcome: 'passed', checks: [{ name: 'build', status: 'passed' }], attempt: 1 },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card stands under the test column again: the old green verdict
    // closed the old branch tip, and the new work waits to be tested before
    // anything goes into the base branch
    expect(column).toBe('test')
  })

  it('operator with a card whose review the operator takes finds the card in the review column', () => {
    // Given a card whose review is taken by hand and whose branch is not merged yet
    const task = isolated('pending', { needReview: true, reviewLevel: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits in the review column for the operator
    expect(column).toBe('review')
  })

  it('operator with a card whose review the operator takes finds the card done once the branch is merged', () => {
    // Given a card whose review is taken by hand and whose branch was merged back
    const task = isolated('merged', { needReview: true, reviewLevel: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the review is behind the card and the card waits nowhere
    expect(column).toBe('done')
  })

  it('operator with a card whose test the operator takes finds the card done once the branch is merged', () => {
    // Given a card whose test is taken by hand and whose branch was merged back
    const task = isolated('merged', { testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the operator's confirmation is what carried the branch home, and
    // the card waits nowhere
    expect(column).toBe('done')
  })

  it('operator with a card whose test the operator takes finds the card in the test column before the merge', () => {
    // Given a card whose test is taken by hand and whose branch is not merged yet
    const task = isolated('pending', { testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the branch waits for the person's judgment before anything goes
    // into the base branch
    expect(column).toBe('test')
  })

  it('operator with a card whose two stages the operator takes finds the card in the review column first', () => {
    // Given a card whose two stages are taken by hand and whose branch is not merged yet
    const task = isolated('pending', {
      needReview: true,
      reviewLevel: 'manual',
      testMode: 'manual',
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for the review, which comes before the test
    expect(column).toBe('review')
  })

  it('operator with a card whose two stages the operator takes finds the card done once the branch is merged', () => {
    // Given a card whose two stages are taken by hand and whose branch was merged back
    const task = isolated('merged', {
      needReview: true,
      reviewLevel: 'manual',
      testMode: 'manual',
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then both confirmations are behind the card: the review approval led to
    // the test, and the test confirmation led to the merge
    expect(column).toBe('done')
  })

  it('operator with a card whose merge collided finds the card in the test column', () => {
    // Given a card whose branch collided with the base branch
    const task = isolated('conflict')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for a human, and it waits under the test column's
    // name: the collision belongs to the stages that come after the review
    expect(column).toBe('test')
  })

  it('operator with a card whose merge failed finds the card in the test column', () => {
    // Given a card whose branch could not be merged back
    const task = isolated('failed')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits for a human under the test column's name: the work
    // is not in the base branch, and the collision is part of the stages that
    // come after the review
    expect(column).toBe('test')
  })

  it('operator with a card without isolation whose review is approved finds the card done', () => {
    // Given a card that owes a review, runs without isolation, and whose reviewer approved the work
    const task = card({
      needReview: true,
      reviewLevel: 'full',
      status: 'review',
      phaseReview: { status: 'approved', reason: 'the work does what the card asked', round: 1, reviewedAt: NOW },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the review is behind the card: with no merge of its own the work is
    // final, and the card waits nowhere — it never parks in the review column
    expect(column).toBe('done')
  })

  it('operator with a card without isolation whose review and test passed finds the card done', () => {
    // Given a card that owes both stages, runs without isolation, and whose
    // reviewer approved the work and whose board test came out green
    const task = card({
      needReview: true,
      reviewLevel: 'full',
      testMode: 'auto',
      status: 'done',
      phaseReview: { status: 'approved', reason: 'the work does what the card asked', round: 1, reviewedAt: NOW },
      testResult: { outcome: 'passed', checks: [{ name: 'build', status: 'passed' }], attempt: 1 },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then both phases are over and the card waits nowhere
    expect(column).toBe('done')
  })

  it('operator with a card without isolation whose board test came out red finds the card in the test column', () => {
    // Given a card that owes a test, runs without isolation, and whose board
    // test reported a failed check
    const task = card({
      testMode: 'auto',
      status: 'test',
      testResult: { outcome: 'failed', checks: [{ name: 'build', status: 'failed' }], attempt: 1 },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then the card waits for a person: a red test on the working copy is not
    // the end of the card
    expect(column).toBe('test')
  })

  it('operator with a card without isolation whose test a person takes finds the card in the test column', () => {
    // Given a card whose test stage is taken by hand and that runs without isolation
    const task = card({ testMode: 'manual', status: 'test' })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then the card waits in the test column: the board ran the script and
    // showed what it found, and only a person may close the stage
    expect(column).toBe('test')
  })

  it('operator with a card whose test a person confirmed finds the card done', () => {
    // Given a card without isolation whose test stage a person took and confirmed
    const task = card({ testMode: 'manual', status: 'test', testConfirmed: true })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then the stage is behind the card: the confirmation is what closed it
    expect(column).toBe('done')
  })

  it('operator with a card without isolation whose test is off finds the card done', () => {
    // Given a card whose test stage is switched off
    const task = card({ testMode: 'off', status: 'review' })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then nothing is owed after the work: the card is done
    expect(column).toBe('done')
  })

  it('operator with a card that owes a review but was never reviewed finds the card in review', () => {
    // Given a card that owes a review and whose reviewer has not spoken yet
    const task = card({ needReview: true, reviewLevel: 'full', status: 'review' })

    // When the column of the card is derived
    const column = phaseColumn(task, undefined)

    // Then the card waits for the review, whoever takes it
    expect(column).toBe('review')
  })

  it('operator with a card whose merge was not attempted finds the card at work', () => {
    // Given a card whose branch was not merged back at all
    const task = isolated('skipped')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is still at work: the work sits on the card's own branch
    expect(column).toBe('running')
  })
})

describe('the column a settled run leaves behind', () => {
  it('operator with a card that owes both stages sees the card wait for the review first', () => {
    // Given a card that owes a review and a test
    const task = isolated('pending', { needReview: true, testMode: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits for the review and does not step over it
    expect(status).toBe('review')
  })

  it('operator with a card whose branch is merged and that owes a test sees the card done', () => {
    // Given a card that owes a test and whose branch was merged back
    const task = isolated('merged', { testMode: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card is done: the merge only follows a green test of the branch
    expect(status).toBe('done')
  })

  it('operator with a card that is worked on again after a merge finds the card back in the test column', () => {
    // Given a card whose merged work is being redone: the run settled a fresh
    // branch state whose merge is owed again
    const task = isolated('pending', { testMode: 'manual', status: 'running' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits under the test column: the branch is synchronized and
    // tested before the base branch sees it
    expect(status).toBe('test')
  })

  it('operator with a card whose test the operator takes sees the card wait for the operator', () => {
    // Given a card whose test is taken by hand
    const task = card({ testMode: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the test column instead of skipping the stage
    expect(status).toBe('test')
  })

  it('operator with a card whose review the operator takes sees the card wait for the operator', () => {
    // Given a card whose review is taken by hand
    const task = card({ needReview: true, reviewLevel: 'manual' })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card waits in the review column instead of skipping the stage
    expect(status).toBe('review')
  })

  it('operator with a card at any automatic review level sees the board take the stage', () => {
    // Given a card that owes a review at each of the automatic levels
    const levels = ['light', 'standard', 'full'] as const

    // When the phase rules are asked who takes the review
    // Then the board takes it at every one of them: only the manual level
    // waits for a person
    for (const level of levels) {
      const task = card({ needReview: true, reviewLevel: level })
      expect(stageIsManual(task, 'review')).toBe(false)
    }
  })

  it('operator with a card that owes a review but states no level sees the board take the stage', () => {
    // Given a card that owes a review and states no level
    const task = card({ needReview: true })

    // When the phase rules are asked who takes the review
    // Then the board takes it: the unset level reads as the light one
    expect(stageIsManual(task, 'review')).toBe(false)
  })

  it('operator with a card at the manual review level sees the card wait for the operator', () => {
    // Given a card that owes a review at the manual level
    const task = card({ needReview: true, reviewLevel: 'manual' })

    // When the phase rules are asked who takes the review
    // Then the operator takes it
    expect(stageIsManual(task, 'review')).toBe(true)
  })

  it('operator with a card that carries an armed schedule sees the card back in the queue', () => {
    // Given a card that owes nothing and carries an armed schedule
    const task = card({
      schedule: {
        enabled: true,
        mode: 'cron',
        nextRunAt: NOW + 60_000,
        lastTriggeredAt: NOW,
        runCount: 0,
      },
    })

    // When the run succeeds
    const status = settledStatus(task, 'succeeded')

    // Then the card goes back to the queue instead of closing
    expect(status).toBe('todo')
  })

  it('operator whose card fails sees the card stay in the running column', () => {
    // Given a card that owes a test and is running
    const task = card({ testMode: 'auto', status: 'running' })

    // When the run fails
    const status = settledStatus(task, 'failed')

    // Then the card stays where the failure found it: a stage waits for work
    // that succeeded, and a failed run moves the card nowhere.
    expect(status).toBe('running')
  })
})

describe('the rule that says a merge went through', () => {
  it('operator with a card whose merge had nothing to bring sees the work as merged', () => {
    // Given every state a card's merge can be in
    const states: Array<BranchMergeStatus | undefined> = ['pending', 'merged', 'no-changes', 'conflict', 'skipped', 'failed', 'discarded', undefined]

    // When the rule is asked which merges went through
    const through = states.map(state => mergeIsThrough(state))

    // Then a merge that brought a commit and a merge that had nothing to bring
    // are both merges, and nothing else is
    expect(through).toEqual([false, true, true, false, false, false, false, false])
  })

  it('operator with a card whose merge had nothing to bring finds the card done', () => {
    // Given a card that owes a test and whose merge had nothing to bring
    const task = isolated('no-changes', { testMode: 'manual' })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is done: a merge only happens once the branch came out
    // green, and a branch with nothing to bring passed as much as any other
    expect(column).toBe('done')
  })
})

describe('the returns a review cycle may spend', () => {
  /** The origin of a run that continues the work session after a verdict. */
  const origins: Array<ReworkOrigin | undefined> = ['review', 'test', 'operator', 'report', 'reformat', 'evidence', undefined]

  it('operator sees only the two kinds of return recognized as returns', () => {
    // Given every origin a rework of a card can carry
    // When the rule is asked which rework origins are returns
    const returned = origins.map(origin => isReturnRework(origin))

    // Then a rejection, a red test, a human comment and the board's own report
    // check are not returns: only reformat and evidence send the work back
    // without spending a round
    expect(returned).toEqual([false, false, false, false, true, true, false])
  })

  it('operator with a card that spent two of three returns sees the cycle not used up', () => {
    // Given a card whose review cycle spent two returns
    const task = card({ reviewReturns: 2 })

    // When the board reads the counter
    // Then two are used and the cycle still has one left
    expect(reviewReturnsUsed(task)).toBe(2)
    expect(reviewReturnsExhausted(task)).toBe(false)
  })

  it('operator with a card that spent every return sees the cycle used up', () => {
    // Given a card whose counter reached the cap and a card that spent nothing
    const spent = card({ reviewReturns: 3 })
    const fresh = card()

    // When the board reads the counters
    // Then the first cycle is over and the second has all of its returns ahead
    expect(reviewReturnsUsed(spent)).toBe(3)
    expect(reviewReturnsExhausted(spent)).toBe(true)
    expect(reviewReturnsUsed(fresh)).toBe(0)
    expect(reviewReturnsExhausted(fresh)).toBe(false)
  })

  it('operator with a card whose counter says nothing sane sees no returns spent', () => {
    // Given cards whose stored counter is zero, a count past the cap, and a
    // hand-edited value that is not a number of returns at all
    const zero = card({ reviewReturns: 0 })
    const past = card({ reviewReturns: 4 })
    const broken = card({ reviewReturns: Number.NaN })

    // When the board reads the counters
    // Then zero spends nothing, the past-cap value still says the cycle is over,
    // and the unreadable one counts as a cycle that spent nothing
    expect(reviewReturnsUsed(zero)).toBe(0)
    expect(reviewReturnsUsed(past)).toBe(4)
    expect(reviewReturnsExhausted(past)).toBe(true)
    expect(reviewReturnsUsed(broken)).toBe(0)
    expect(reviewReturnsExhausted(broken)).toBe(false)
  })
})

describe('the round the review takes after a verdict', () => {
  /** A verdict of one status delivered in the given round. */
  function verdict(status: ReviewVerdict['status'], round: number): ReviewVerdict {
    return { status, reason: 'the reviewer said', round, reviewedAt: NOW }
  }

  it('operator sees a rejection spend the round it was delivered in', () => {
    // Given the rounds a card may go through: a rejection in round one and a
    // silent review in the last one
    // When the board asks what round the next review takes
    // Then both spent their round, and the round after a silent second review
    // is the third the card no longer gets
    expect(nextReviewRound(verdict('rejected', 1))).toBe(2)
    expect(nextReviewRound(verdict('silent', 2))).toBe(3)
  })

  it('operator sees a return keep the round for the review that follows it', () => {
    // Given the two kinds of return delivered in the first round
    // When the board asks what round the next review takes
    // Then a return spends no round: the review that follows is still round one
    expect(nextReviewRound(verdict('reformat', 1))).toBe(1)
    expect(nextReviewRound(verdict('evidence', 1))).toBe(1)
  })

  it('operator sees an approval start the next cycle of the card again', () => {
    // Given an approval of the second round
    // When the board asks what round the next review takes
    // Then the cycle of a fresh run starts over at one
    expect(nextReviewRound(verdict('approved', 2))).toBe(1)
  })

  it('operator sees the kind of a return read off the verdict that carries it', () => {
    // Given a decided verdict of each kind and a verdict that is not a return
    const returned: ReviewVerdict[] = [verdict('reformat', 1), verdict('evidence', 1)]
    const not: ReviewVerdict[] = [verdict('approved', 1), verdict('rejected', 1), verdict('silent', 1)]

    // When the board asks which verdicts are returns
    // Then only the two kinds answer, and a verdict before its decision does not
    expect(returned.map(reviewReturnKindOf)).toEqual(['reformat', 'evidence'])
    expect(not.every(verdict => reviewReturnKindOf(verdict) === undefined)).toBe(true)
    expect(reviewReturnKindOf(verdict('recorded', 1))).toBeUndefined()
  })

  it('operator sees a recorded return counted as the return it will become', () => {
    // Given a reviewer that recorded its return but is still reading the work
    const recorded: ReviewVerdict = { status: 'recorded', decision: 'evidence', reason: 'prove it', round: 1, reviewedAt: NOW }

    // When the board asks what this verdict is
    // Then it is the return the session end will apply, and the round stays
    expect(reviewReturnKindOf(recorded)).toBe('evidence')
    expect(nextReviewRound(recorded)).toBe(1)
  })

  it('operator sees a card without isolation read its verdict from the card itself', () => {
    // Given a card that carries its verdict directly, and one that carries it
    // in its isolation as well
    const plain = card({ phaseReview: verdict('reformat', 1) })
    const both = card({
      phaseReview: verdict('rejected', 1),
      isolation: {
        branch: 'tasks-flow/login-task-phase',
        worktreePath: '/tmp/dsh-tasks-flow/task-phase',
        repositoryRoot: '/tmp/dsh-tasks-flow/repo',
        baseBranch: 'main',
        baseCommit: '0123456789abcdef',
        merge: { status: 'pending' },
        review: verdict('reformat', 1),
      },
    })

    // When the board reads the verdict that decides what happens next
    // Then a bare card answers with its own verdict, and an isolated card with
    // the copy its checkout carries
    expect(reviewVerdictOf(plain)?.status).toBe('reformat')
    expect(reviewVerdictOf(both)?.status).toBe('reformat')
  })
})

describe('the report a returned run owes', () => {
  /** A run the given rework origin opened, started after the old report. */
  function run(origin: ReworkOrigin | undefined): ExecutionRecord {
    return {
      id: 'exec-return',
      sessionId: 'session-work',
      startedAt: NOW + 60_000,
      endedAt: undefined,
      result: undefined,
      error: undefined,
      ...(origin === undefined ? {} : { rework: { instructions: 'rewrite it', origin } }),
    }
  }

  /** A card that asks for its report and carries one record written before the run. */
  function reported(overrides: Partial<TaskRecord> = {}): TaskRecord {
    return card({
      reportResults: true,
      runResults: [{ id: 'result-1', createdAt: NOW, result: 'the first account', steps: [], files: [], commits: [] }],
      ...overrides,
    })
  }

  it('operator sees a return answered by a rewritten report counted as answered', () => {
    // Given a card whose only record was rewritten after the return started
    const task = reported({ runResults: [{ id: 'result-1', createdAt: NOW, editedAt: NOW + 120_000, result: 'the account rewritten', steps: [], files: [], commits: [] }] })

    // When the board settles the run the return opened
    // Then the card owes no second result: the rewritten record answers the return
    expect(reportMissing(task, run('reformat'))).toBe(false)
  })

  it('operator sees a return answered by a fresh record counted as answered', () => {
    // Given a card that got a new record while the return ran
    const task = reported({ runResults: [
      { id: 'result-1', createdAt: NOW, result: 'the first account', steps: [], files: [], commits: [] },
      { id: 'result-2', createdAt: NOW + 120_000, result: 'the record the return wrote', steps: [], files: [], commits: [] },
    ] })

    // When the board settles the return's run
    // Then the report is there, whichever way the work chose to answer
    expect(reportMissing(task, run('evidence'))).toBe(false)
  })

  it('operator sees a return nobody answered still owed its report', () => {
    // Given a card whose record predates the return and was never touched
    const task = reported()

    // When the board settles the return's run
    // Then the return was never answered and the run fails for want of a report
    expect(reportMissing(task, run('reformat'))).toBe(true)
  })

  it('operator sees an ordinary rework not excused from its own report', () => {
    // Given a card whose only record was written before the rework started, and
    // the same record rewritten afterwards
    const untouched = reported()
    const rewritten = reported({ runResults: [{ id: 'result-1', createdAt: NOW, editedAt: NOW + 120_000, result: 'the account rewritten', steps: [], files: [], commits: [] }] })

    // When the board settles a run the reviewer opened as a rejection
    // Then a rejection still owes its own account: rewriting the old record is
    // what a return accepts, not what a rework of the work accepts
    expect(reportMissing(untouched, run('review'))).toBe(true)
    expect(reportMissing(rewritten, run('review'))).toBe(true)
  })

  it('operator sees the return of a card to work answered by a rewritten report counted as answered', () => {
    // Given a card whose only record was rewritten after the operator sent the
    // card back to work
    const task = reported({ runResults: [{ id: 'result-1', createdAt: NOW, editedAt: NOW + 120_000, result: 'the account rewritten', steps: [], files: [], commits: [] }] })

    // When the board settles the run the return opened
    // Then the card owes no second result: the rewritten record answers the
    // return, exactly as it answers the return of a reviewer
    expect(reportMissing(task, run('return'))).toBe(false)
  })

  it('operator sees the return of a card to work answered by a fresh record counted as answered', () => {
    // Given a card that got a new record while the return ran
    const task = reported({ runResults: [
      { id: 'result-1', createdAt: NOW, result: 'the first account', steps: [], files: [], commits: [] },
      { id: 'result-2', createdAt: NOW + 120_000, result: 'the record the return wrote', steps: [], files: [], commits: [] },
    ] })

    // When the board settles the run the return opened
    // Then the report is there, whichever way the work chose to answer
    expect(reportMissing(task, run('return'))).toBe(false)
  })

  it('operator sees the return of a card to work nobody answered still owed its report', () => {
    // Given a card whose record predates the return and was never touched
    const task = reported()

    // When the board settles the run the return opened
    // Then the return was never answered and the run fails for want of a report
    expect(reportMissing(task, run('return'))).toBe(true)
  })

  it('operator sees the return of a report that does not match the change answered by a rewritten report counted as answered', () => {
    // Given a card whose only record was rewritten after the board sent the
    // report back into the session the work happened in
    const task = reported({ runResults: [{ id: 'result-1', createdAt: NOW, editedAt: NOW + 120_000, result: 'the account rewritten', steps: [], files: [], commits: [] }] })

    // When the board settles the run that return opened
    // Then the card owes no second result: the rewritten record answers it
    expect(reportMissing(task, run('report'))).toBe(false)
  })

  it('operator sees the run of a rework of the work still owed its own account', () => {
    // Given a card whose only record was written before the rework started, and
    // the same record rewritten afterwards
    const untouched = reported()
    const rewritten = reported({ runResults: [{ id: 'result-1', createdAt: NOW, editedAt: NOW + 120_000, result: 'the account rewritten', steps: [], files: [], commits: [] }] })

    // When the board settles a run that redid the work
    // Then the account on the card talks about the work before it, so the run
    // owes an account of its own
    expect(reportMissing(untouched, run('test'))).toBe(true)
    expect(reportMissing(rewritten, run('test'))).toBe(true)
    expect(reportMissing(untouched, run('operator'))).toBe(true)
    expect(reportMissing(rewritten, run('operator'))).toBe(true)
  })
})
