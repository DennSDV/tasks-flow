/**
 * The reviewer brief under the board's global review-output settings.
 *
 * `reviewPromptSection` composes the output rules conditionally: an
 * unconfigured board (no settings on the brief, or all three defaults) gets
 * the brief it has always got, with no output line at all, while every
 * non-default choice adds its own instruction. The settings decide only HOW
 * the reviewer words its verdict and findings - the outcome keyword, the tool
 * call and the verdict rules stay put at every setting, and a blocking defect
 * stays reportable at every detail level.
 */
import { describe, expect, it } from 'vitest'
import { reviewPromptSection, type ReviewBrief } from '../src/core/review-verdict.ts'
import { DEFAULT_REVIEW_OUTPUT_SETTINGS, type ReviewOutputSettings } from '../src/core/review-settings.ts'

/** One reviewer brief with only the parts every level's text needs. */
function brief(overrides: Partial<ReviewBrief> = {}): ReviewBrief {
  return {
    taskId: 'card-1',
    title: 'Add the widget',
    round: 1,
    level: 'full',
    ...overrides,
  }
}

/** The brief with one set of output settings applied. */
function prompted(output: ReviewOutputSettings | undefined): string {
  return reviewPromptSection(brief({ output }))
}

describe('the reviewer brief without output settings', () => {
  it('operator opening a review on a board nobody configured sends the brief it always sent', () => {
    // Given a brief that carries no output settings at all, and one that
    // carries exactly the defaults
    const unconfigured = prompted(undefined)
    const asDefaults = prompted(DEFAULT_REVIEW_OUTPUT_SETTINGS)

    // When the two briefs are read
    // Then neither carries an output instruction
    expect(unconfigured).not.toContain('Output language:')
    expect(unconfigured).not.toContain('Detail level:')
    expect(unconfigured).not.toContain('Expression level:')
    expect(asDefaults).not.toContain('Output language:')
    expect(asDefaults).not.toContain('Detail level:')
    expect(asDefaults).not.toContain('Expression level:')
  })

  it('operator sees every brief tell the reviewer to check the card open questions strictly', () => {
    // Given the brief of an unconfigured board
    const text = prompted(undefined)

    // When the reviewer rules of that brief are read
    // Then the plain rule and the stricter check are both there
    expect(text).toContain('Never repeat the open questions this card already carries.')
    expect(text).toContain('Watch those questions strictly')
    expect(text).toContain('drop any remark that duplicates a question the card already carries')
  })
})

describe('the reviewer brief with output settings', () => {
  it('operator choosing Russian is told to write the verdict text in Russian only', () => {
    // Given a review under the Russian output language, everything else default
    const text = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, language: 'ru' })

    // When the reviewer reads the brief
    // Then only the language line was added, it names the language in words,
    // and the tool-call rule stays untouched
    expect(text).toContain('Output language: write your verdict reason and every finding in Russian')
    expect(text).toContain('The outcome keyword and the tool call itself stay exactly as specified')
    expect(text).not.toContain('Detail level:')
    expect(text).not.toContain('Expression level:')
    expect(text).toContain('call the tool tasks_flow_review ONCE')
  })

  it('operator choosing "skip minor" filters remarks and never the verdict', () => {
    // Given a review at the no-minor detail level
    const text = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, detail: 'no-minor' })

    // When the reviewer reads the brief
    // Then the filter is stated, and it says a blocking defect survives it
    expect(text).toContain('Detail level: report only the remarks that matter')
    expect(text).toContain('A blocking defect is never a minor remark')
    expect(text).not.toContain('Output language:')
    expect(text).not.toContain('Expression level:')
  })

  it('operator choosing "serious only" keeps findings for real defects', () => {
    // Given a review at the critical-only detail level
    const text = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, detail: 'critical-only' })

    // When the reviewer reads the brief
    // Then the strictest filter is stated, and the verdict rule stays
    expect(text).toContain('Detail level: serious remarks only')
    expect(text).toContain('A blocking defect still belongs in the verdict itself')
    expect(text).toContain('A non-critical remark is not a verdict')
  })

  it('operator choosing technical or plain expression rewords without rejudging', () => {
    // Given a review at the technical expression level
    const technical = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, expression: 'technical' })
    // And a review at the plain expression level
    const plain = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, expression: 'plain' })

    // When both briefs are read
    // Then each states its wording rule alone
    expect(technical).toContain('Expression level: technical language')
    expect(technical).not.toContain('Expression level: plain')
    expect(plain).toContain('Expression level: plain everyday language')
    expect(plain).not.toContain('Expression level: technical')
  })

  it('operator combining plain language with serious-only gets both lines at once', () => {
    // Given the combination the card asks to test: simple wording, strict filter
    const text = prompted({ language: 'ru', detail: 'critical-only', expression: 'plain' })

    // When the reviewer reads the brief
    // Then all three groups speak in the brief, and the shared rules stay
    expect(text).toContain('Output language: write your verdict reason and every finding in Russian')
    expect(text).toContain('Detail level: serious remarks only')
    expect(text).toContain('Expression level: plain everyday language')
    expect(text).toContain('Never repeat the open questions this card already carries.')
  })

  it('operator combining technical wording with every remark gets only the wording line', () => {
    // Given the other asked combination: technical style, no filtering
    const text = prompted({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, expression: 'technical', detail: 'all' })

    // When the reviewer reads the brief
    // Then the detail level adds nothing (it is the default), and the style line is there
    expect(text).toContain('Expression level: technical language')
    expect(text).not.toContain('Detail level:')
    expect(text).not.toContain('Output language:')
  })
})
