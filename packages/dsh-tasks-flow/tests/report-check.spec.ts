/**
 * The board's own check of a run report, before a reviewer is opened.
 */
import { describe, expect, it } from 'vitest'
import {
  checkRunReport,
  reportCheckInstructions,
  reportConclusion,
  type ReportUnderCheck,
} from '../src/core/report-check.ts'
import {
  DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH,
  DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH,
  DEFAULT_TEXT_LIMITS,
  DROPPED_TEXT_LENGTH,
  type TasksFlowTextLimits,
} from '../src/core/text-limits.ts'

/**
 * The limits of a board whose operator configured the length of the short
 * outcome of a run result.
 * @param outcomeLength - the configured length of the short outcome.
 * @returns the limits of that board.
 */
function limitsWithOutcome(outcomeLength: number): TasksFlowTextLimits {
  return { ...DEFAULT_TEXT_LIMITS, runResultResultMaxLength: outcomeLength }
}

/** A report that passes every rule. */
function goodReport(overrides: Partial<ReportUnderCheck> = {}): ReportUnderCheck {
  return {
    result: 'the widget is added and its test passes',
    steps: ['wrote widget.txt'],
    files: ['widget.txt'],
    commits: ['the work of the card'],
    ...overrides,
  }
}

/** The facts of an isolated card whose change touched one file and one commit. */
function isolatedFacts(overrides: { changedFiles?: string[]; commits?: { hash: string; subject?: string }[] } = {}) {
  return {
    isolated: true,
    changedFiles: overrides.changedFiles ?? ['widget.txt'],
    commits: overrides.commits ?? [{ hash: 'abc1234def5678', subject: 'the work of the card' }],
  }
}

describe('the board check of a run report', () => {
  it('operator running a card sees a report that matches the change pass the check', () => {
    // Given a report that names the file and the commit of the change
    const report = goodReport()

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then nothing did not pass
    expect(failures).toEqual([])
  })

  it('operator running a card sees a report without a result sent back', () => {
    // Given a report that states no conclusion
    const report = goodReport({ result: undefined })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the missing conclusion is named
    expect(failures.join(' ')).toContain('states no result')
  })

  it('operator running a card sees a long conclusion pass the check', () => {
    // Given a report whose conclusion is much longer than the length the board states
    const report = goodReport({ result: 'x'.repeat(1000) })

    // When the board checks it under a board that states a hundred characters
    const failures = checkRunReport(report, isolatedFacts(), limitsWithOutcome(100))

    // Then nothing did not pass: the check judges the meaning and the shape of
    // the report, never the length of its text
    expect(failures).toEqual([])
  })

  it('operator who configured nothing sees a long conclusion pass the check', () => {
    // Given a report whose conclusion is longer than the default outcome length
    const report = goodReport({ result: 'x'.repeat(DEFAULT_RUN_RESULT_RESULT_MAX_LENGTH + 1) })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then nothing did not pass: there is no length rule at all
    expect(failures).toEqual([])
  })

  it('operator running a card sees a conclusion the board cut sent back with the limit named', () => {
    // Given a report whose conclusion the board cut at its limit
    const report = goodReport({ resultTruncated: true })

    // When the board checks it under a board that states a hundred characters
    const failures = checkRunReport(report, isolatedFacts(), limitsWithOutcome(100))

    // Then the cut is named, with the limit the configuration states, and the
    // work is asked to say it again within that limit
    expect(failures.join(' ')).toContain('cut')
    expect(failures.join(' ')).toContain('100 characters')
    expect(failures.join(' ')).toContain('rephrase')
  })

  it('operator running a card sees a report text the board cut sent back', () => {
    // Given a report whose full text the board cut at its limit
    const report = goodReport({ summaryTruncated: true })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the cut is named, with the default limit the board ships
    expect(failures.join(' ')).toContain('cut')
    expect(failures.join(' ')).toContain(DEFAULT_RUN_RESULT_SUMMARY_MAX_LENGTH + ' characters')
  })

  it('operator whose board stores no short outcome sees no number of characters named', () => {
    // Given a report whose conclusion the board cut under another configuration
    const report = goodReport({ resultTruncated: true })

    // When the board checks it under a board that stores no short outcome
    const failures = checkRunReport(report, isolatedFacts(), limitsWithOutcome(DROPPED_TEXT_LENGTH))

    // Then the cut is still named, but the board states no number of characters
    expect(failures.join(' ')).toContain('cut')
    expect(failures.join(' ')).not.toContain('0 characters')
  })

  it('operator running a card sees a report without steps sent back', () => {
    // Given a report that names no step
    const report = goodReport({ steps: [] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the missing steps are named
    expect(failures.join(' ')).toContain('names no step')
  })

  it('operator running a card sees a report that names a file the change did not touch sent back', () => {
    // Given a report that names a file the change never touched
    const report = goodReport({ files: ['widget.txt', 'other.txt'] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the file the change did not touch is named
    expect(failures.join(' ')).toContain('names a file the change did not touch: other.txt')
  })

  it('operator running a card sees a report that leaves out a file of the change sent back', () => {
    // Given a change that touched two files and a report that names one
    const report = goodReport({ files: ['widget.txt'] })

    // When the board checks it against the facts of the change
    const failures = checkRunReport(report, isolatedFacts({ changedFiles: ['widget.txt', 'gadget.txt'] }))

    // Then the file the report does not name is named
    expect(failures.join(' ')).toContain('the change touched a file the report does not name: gadget.txt')
  })

  it('operator running a card sees a report that names no file of a real change sent back', () => {
    // Given a change that touched a file and a report that names none
    const report = goodReport({ files: [] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the files of the change are named
    expect(failures.join(' ')).toContain('the report names none')
    expect(failures.join(' ')).toContain('widget.txt')
  })

  it('operator running a card sees a report that names no commit of a branch with commits sent back', () => {
    // Given a branch that carries a commit and a report that names none
    const report = goodReport({ commits: [] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the missing commits are named
    expect(failures.join(' ')).toContain('names none')
  })

  it('operator running a card sees a report that names a commit the branch does not carry sent back', () => {
    // Given a report that names a commit of another branch
    const report = goodReport({ commits: ['a commit of another branch'] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then the foreign commit is named
    expect(failures.join(' ')).toContain('names a commit that is not on the card branch: a commit of another branch')
  })

  it('operator running a card sees a report that names a commit by its short hash pass the check', () => {
    // Given a report that names the commit by the beginning of its hash
    const report = goodReport({ commits: ['abc1234'] })

    // When the board checks it
    const failures = checkRunReport(report, isolatedFacts())

    // Then nothing did not pass
    expect(failures).toEqual([])
  })

  it('operator running a card without isolation sees a report checked against itself alone', () => {
    // Given a report that names a file nobody can confirm and a card without
    // isolation, so the board has no facts of its own
    const report = goodReport({ files: ['a file nobody can confirm'] })

    // When the board checks it
    const failures = checkRunReport(report, { isolated: false })

    // Then the file is not judged, and only the report's own consistency is
    expect(failures).toEqual([])
  })

  it('operator running a card without isolation sees a report without steps sent back', () => {
    // Given a report without steps on a card without isolation
    const report = goodReport({ steps: [] })

    // When the board checks it
    const failures = checkRunReport(report, { isolated: false })

    // Then the missing steps are named
    expect(failures.join(' ')).toContain('names no step')
  })

  it('operator running a card sees the conclusion of a report that wrote a summary', () => {
    // Given a report that wrote a summary instead of a result
    const report = goodReport({ result: undefined, summary: 'the widget is added\nand nothing else' })

    // When the board reads the conclusion of that report
    // Then the conclusion is the first line of the summary
    expect(reportConclusion(report)).toBe('the widget is added')
    // And the check judges it as the conclusion
    expect(checkRunReport(report, { isolated: false })).toEqual([])
  })

  it('operator whose report was sent back sees what did not pass, in the instructions', () => {
    // Given the list of what did not pass
    const failures = ['the report names no step: list the steps the work took, one line each']

    // When the instructions are composed
    const instructions = reportCheckInstructions(failures)

    // Then every item is named, and the report is asked for again
    expect(instructions).toContain(failures[0]!)
    expect(instructions).toContain('tasks_flow_report')
    expect(instructions).toContain('NOT done')
  })
})
