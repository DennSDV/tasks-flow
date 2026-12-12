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
import { mergeIsThrough, phaseColumn, stageIsManual } from '../src/core/card-phase.ts'
import { createTask, settledStatus, type TaskRecord } from '../src/core/tasks.ts'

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
