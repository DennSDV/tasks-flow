/**
 * The rules the KIND of a card decides: the merge ban and the isolation demand.
 *
 * These rules are pure: they read the kind of a card and answer a question
 * about it. The Host asks them when it closes a run (`settleIsolation`), and
 * the phase rule asks them when it derives the column of a card
 * (`phaseColumn`), so both surfaces answer the same way.
 */
import { describe, expect, it } from 'vitest'
import { isolationRequired, mergeForbidden } from '../src/core/card-kind.ts'
import { phaseColumn } from '../src/core/card-phase.ts'
import { typeDefaultsOf, resolveCardTargets } from '../src/core/card-defaults.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

/**
 * A card of the given kind.
 *
 * @param type - the kind of the card.
 * @param overrides - what else the card carries.
 * @returns the card.
 */
function cardOfKind(type: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Try the idea out', description: 'desc', prompt: 'do it' }, NOW, 'card-kind'),
    type,
    ...overrides,
  }
}

describe('the kinds whose work never reaches the base branch', () => {
  it('operator with a research card learns that its work is never merged', () => {
    // Given a card of the kind `research`
    // When the board asks whether the work of such a card may be merged back
    // Then the answer is no: the result of a research card is what it says
    expect(mergeForbidden('research')).toBe(true)
  })

  it('operator with an experiment card learns that its work is never merged', () => {
    // Given a card of the kind `experiment`
    // When the board asks whether the work of such a card may be merged back
    // Then the answer is no: the code an experiment writes is the means, not
    // the result
    expect(mergeForbidden('experiment')).toBe(true)
  })

  it('operator with an ordinary card learns that its work is merged as before', () => {
    // Given cards of the ordinary kinds
    // When the board asks whether their work may be merged back
    // Then the answer is yes: those kinds keep the ordinary way
    expect(mergeForbidden('feature')).toBe(false)
    expect(mergeForbidden('task')).toBe(false)
    expect(mergeForbidden('bug')).toBe(false)
  })

  it('operator with a card of a kind this build does not know learns nothing', () => {
    // Given a kind this build does not know
    // When the board asks whether the work of such a card may be merged back
    // Then the answer is no such thing: the rule covers the kinds it knows
    expect(mergeForbidden('something-else')).toBe(false)
    expect(mergeForbidden(undefined)).toBe(false)
  })

  it('operator with an experiment card learns that it always works in a checkout of its own', () => {
    // Given a card of the kind `experiment`
    // When the board asks whether the card runs isolated
    // Then the answer is yes: the code it writes must not touch the project
    expect(isolationRequired('experiment')).toBe(true)
  })

  it('operator with a research card learns that it reads the project as it is', () => {
    // Given cards of the kinds that read the project as it is
    // When the board asks whether they run isolated
    // Then the answer is no: a research card writes no code at all
    expect(isolationRequired('research')).toBe(false)
    expect(isolationRequired('feature')).toBe(false)
  })
})

describe('the column of a card whose work is never merged', () => {
  it('operator with an experiment card that owes no stage finds the card waiting in review', () => {
    // Given a card whose kind forbids the merge
    const task = cardOfKind('experiment')

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits in review: the result of such a card is the text it
    // says, and a person has to read it before the card is done
    expect(column).toBe('review')
  })

  it('operator with an experiment card that owes a review finds the card waiting in review', () => {
    // Given a card whose kind forbids the merge and that asks for a review
    const task = cardOfKind('experiment', { needReview: true })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits in review just the same: a reviewer's verdict about
    // a discarded diff does not read the answer in the operator's place
    expect(column).toBe('review')
  })

  it('operator with a research card whose discarded work left no branch finds the card waiting in review', () => {
    // Given a card whose kind forbids the merge and whose work was thrown away
    const task = cardOfKind('research', {
      isolation: {
        branch: 'tasks-flow/how-does-it-work-card-kind',
        worktreePath: '/tmp/dsh-tasks-flow/card-kind',
        repositoryRoot: '/tmp/dsh-tasks-flow/repo',
        baseBranch: 'main',
        baseCommit: '0123456789abcdef',
        merge: { status: 'discarded' },
      },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card waits in review: the automatic part of the workflow is
    // over, and what is left is a person reading the answer
    expect(column).toBe('review')
  })

  it('operator with a research card approved by a verdict but not yet read finds the card waiting in review', () => {
    // Given a card whose kind forbids the merge that carries an approved review
    const task = cardOfKind('research', {
      needReview: true,
      phaseReview: { status: 'approved', reason: 'the answer holds up', round: 1, reviewedAt: NOW },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card still waits in review: an approval of the work is not a
    // person having read the answer
    expect(column).toBe('review')
  })

  it('operator with a research card confirmed as read finds the card done', () => {
    // Given a card whose kind forbids the merge and that a person confirmed
    const task = cardOfKind('research', { reviewConfirmed: true })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is done: the reading was the last stage of such a card
    expect(column).toBe('done')
  })

  it('operator with an experiment card confirmed as read finds the card done', () => {
    // Given a card whose kind forbids the merge and that a person confirmed
    const task = cardOfKind('experiment', { reviewConfirmed: true })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is done
    expect(column).toBe('done')
  })

  it('operator with an experiment card whose run failed finds the card at work', () => {
    // Given a card whose kind forbids the merge and whose merge was skipped
    const task = cardOfKind('experiment', {
      isolation: {
        branch: 'tasks-flow/try-the-idea-out-card-kind',
        worktreePath: '/tmp/dsh-tasks-flow/card-kind',
        repositoryRoot: '/tmp/dsh-tasks-flow/repo',
        baseBranch: 'main',
        baseCommit: '0123456789abcdef',
        merge: { status: 'skipped' },
      },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is still at work: the work is unfinished and it still sits
    // on the branch of the card
    expect(column).toBe('running')
  })

  it('operator with a card whose work was discarded finds the card done', () => {
    // Given an ordinary card whose work was thrown away
    const task = cardOfKind('feature', {
      isolation: {
        branch: 'tasks-flow/try-the-idea-out-card-kind',
        worktreePath: '/tmp/dsh-tasks-flow/card-kind',
        repositoryRoot: '/tmp/dsh-tasks-flow/repo',
        baseBranch: 'main',
        baseCommit: '0123456789abcdef',
        merge: { status: 'discarded' },
      },
    })

    // When the column of the card is derived
    const column = phaseColumn(task, task.isolation?.merge.status)

    // Then the card is done: the work never reached the base branch and never
    // will, so there is nothing to review and nothing to test
    expect(column).toBe('done')
  })
})

describe('the defaults a kind brings with it', () => {
  it('operator with a research card learns that it works read-only and reports', () => {
    // Given a card of the kind `research`
    // When the board asks for the defaults of that kind
    // Then the card works read-only and owes the board an account
    expect(typeDefaultsOf('research')).toEqual({ permission: 'read-only', reportResults: true })
  })

  it('operator with an experiment card learns that it writes in a checkout of its own and reports', () => {
    // Given a card of the kind `experiment`
    // When the board asks for the defaults of that kind
    // Then the card writes in a checkout of its own and owes the board an
    // account
    expect(typeDefaultsOf('experiment')).toEqual({
      permission: 'workspace-write',
      reportResults: true,
      isolationMode: 'worktree',
    })
  })

  it('operator with an ordinary card learns that it brings no defaults of its own', () => {
    // Given cards of the ordinary kinds
    // When the board asks for the defaults of those kinds
    // Then there are none: those kinds keep the ordinary way
    expect(typeDefaultsOf('feature')).toEqual({})
    expect(typeDefaultsOf('task')).toEqual({})
    expect(typeDefaultsOf('bug')).toEqual({})
  })

  it('operator with a research card finds the permission the kind brings', () => {
    // Given a board whose own default says something else
    const defaults = { permission: 'danger-full-access' }

    // When the targets of a research card are resolved
    const targets = resolveCardTargets(defaults, undefined, undefined, 'research')

    // Then the kind of the card wins over the default of the board
    expect(targets.permission).toBe('read-only')
  })

  it('operator with a research card who picked a permission keeps the picked one', () => {
    // Given a board whose own default says something else
    const defaults = { permission: 'danger-full-access' }

    // When the targets of a research card are resolved from an explicit pick
    const targets = resolveCardTargets(defaults, undefined, { permission: 'workspace-write' }, 'research')

    // Then the explicit choice wins over the kind and over the board
    expect(targets.permission).toBe('workspace-write')
  })
})
