/**
 * The board's global auto-review output settings: the three keys of the
 * `tasks-flow` configuration namespace and the pure record they resolve into.
 *
 * These settings belong to the BOARD and not to a card: the language, the
 * detail level and the expression level reach every review session the board
 * opens after the edit. The defaults are exactly the behaviour of a board
 * that never configured anything, and the schema accepts only the closed
 * choice sets so a hand-edited document cannot store a value no review can
 * use.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField, type ConfigInput } from '../src/index.ts'
import {
  DEFAULT_REVIEW_DETAIL_LEVEL,
  DEFAULT_REVIEW_EXPRESSION_LEVEL,
  DEFAULT_REVIEW_OUTPUT_LANGUAGE,
  DEFAULT_REVIEW_OUTPUT_SETTINGS,
  REVIEW_DETAIL_LEVELS,
  REVIEW_EXPRESSION_LEVELS,
  REVIEW_OUTPUT_LANGUAGES,
  normalizeReviewOutputSettings,
  reviewOutputSettingsAreDefault,
} from '../src/core/review-settings.ts'

/** The three keys the settings card edits. */
const REVIEW_OUTPUT_FIELDS = ['reviewOutputLanguage', 'reviewDetailLevel', 'reviewExpressionLevel'] as const

/** The schema node one Config field declares, as the Host reads it for its settings page. */
function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
  const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
  return dict[field]
}

describe('the review-output settings in the configuration document', () => {
  it('operator reading a board with no review configured finds today\'s behaviour', () => {
    // Given a row the Host hands without any review output configured
    const value = Config({})

    // When the three keys are read the way the plugin reads them
    // Then each one carries the default that keeps the reviewer brief unchanged
    expect(readConfigField(value.reviewOutputLanguage, DEFAULT_REVIEW_OUTPUT_LANGUAGE)).toBe(DEFAULT_REVIEW_OUTPUT_LANGUAGE)
    expect(readConfigField(value.reviewDetailLevel, DEFAULT_REVIEW_DETAIL_LEVEL)).toBe(DEFAULT_REVIEW_DETAIL_LEVEL)
    expect(readConfigField(value.reviewExpressionLevel, DEFAULT_REVIEW_EXPRESSION_LEVEL)).toBe(DEFAULT_REVIEW_EXPRESSION_LEVEL)
    // And the resolved record says nothing beyond the defaults
    expect(normalizeReviewOutputSettings({
      language: readConfigField(value.reviewOutputLanguage, DEFAULT_REVIEW_OUTPUT_LANGUAGE),
      detail: readConfigField(value.reviewDetailLevel, DEFAULT_REVIEW_DETAIL_LEVEL),
      expression: readConfigField(value.reviewExpressionLevel, DEFAULT_REVIEW_EXPRESSION_LEVEL),
    })).toEqual(DEFAULT_REVIEW_OUTPUT_SETTINGS)
  })

  it('operator reading a configured board sees exactly what they set', () => {
    // Given a row that names all three choices
    const value = Config({
      reviewOutputLanguage: 'ru',
      reviewDetailLevel: 'no-minor',
      reviewExpressionLevel: 'plain',
    })

    // When the three keys are read back
    // Then each one carries what was configured
    expect(readConfigField(value.reviewOutputLanguage, DEFAULT_REVIEW_OUTPUT_LANGUAGE)).toBe('ru')
    expect(readConfigField(value.reviewDetailLevel, DEFAULT_REVIEW_DETAIL_LEVEL)).toBe('no-minor')
    expect(readConfigField(value.reviewExpressionLevel, DEFAULT_REVIEW_EXPRESSION_LEVEL)).toBe('plain')
  })

  it('operator storing the three choices reads them back whole from the configuration document', () => {
    // Given the values a profile document stores for the three keys, passed
    // through a JSON round trip the way the document is read from disk
    const stored = JSON.parse(JSON.stringify({
      reviewOutputLanguage: 'de',
      reviewDetailLevel: 'critical-only',
      reviewExpressionLevel: 'technical',
    })) as ConfigInput

    // When the Host resolves the restored document through the schema
    const value = Config(stored)

    // Then every group survived the serialization
    expect(normalizeReviewOutputSettings({
      language: readConfigField(value.reviewOutputLanguage, DEFAULT_REVIEW_OUTPUT_LANGUAGE),
      detail: readConfigField(value.reviewDetailLevel, DEFAULT_REVIEW_DETAIL_LEVEL),
      expression: readConfigField(value.reviewExpressionLevel, DEFAULT_REVIEW_EXPRESSION_LEVEL),
    })).toEqual({ language: 'de', detail: 'critical-only', expression: 'technical' })
  })

  it('admin sees all three keys served as live-editable settings', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When each review-output key's schema node is read
    // Then every one of them is volatile, which is what a settings write is fenced on
    for (const field of REVIEW_OUTPUT_FIELDS) {
      expect(configField(field)?.meta?.volatile, field).toBe(true)
    }
  })

  it('operator naming a stranger value is refused by the schema', () => {
    // Given rows whose choices are not on the supported rosters
    // When the schema resolves them
    // Then the values are refused instead of reaching a review as a choice no brief knows
    expect(() => Config({ reviewOutputLanguage: 'qq' } as unknown as ConfigInput)).toThrow()
    expect(() => Config({ reviewDetailLevel: 'medium' } as unknown as ConfigInput)).toThrow()
    expect(() => Config({ reviewExpressionLevel: 'simple' } as unknown as ConfigInput)).toThrow()
  })

  it('operator choosing any supported value sees the schema accept it', () => {
    // Given each language, detail level and expression level on the rosters
    // When the schema resolves a row naming just that one
    // Then the value is accepted
    for (const language of REVIEW_OUTPUT_LANGUAGES) {
      expect(() => Config({ reviewOutputLanguage: language }), language).not.toThrow()
    }
    for (const detail of REVIEW_DETAIL_LEVELS) {
      expect(() => Config({ reviewDetailLevel: detail }), detail).not.toThrow()
    }
    for (const expression of REVIEW_EXPRESSION_LEVELS) {
      expect(() => Config({ reviewExpressionLevel: expression }), expression).not.toThrow()
    }
  })
})

describe('the review-output settings record', () => {
  it('operator with a partial or stranger record sees it resolve to the defaults group by group', () => {
    // Given nothing configured, and a hand-edited document with one stranger
    const empty = normalizeReviewOutputSettings()
    const partial = normalizeReviewOutputSettings({ language: 'ru', detail: 'nope' as never })

    // When both records are read
    // Then the absent record is all defaults, and the stranger group falls back
    // while the configured one survives
    expect(empty).toEqual(DEFAULT_REVIEW_OUTPUT_SETTINGS)
    expect(partial).toEqual({
      language: 'ru',
      detail: DEFAULT_REVIEW_DETAIL_LEVEL,
      expression: DEFAULT_REVIEW_EXPRESSION_LEVEL,
    })
  })

  it('operator touching no group sees the record read as no output instruction at all', () => {
    // Given the default record, and records with one group moved off it
    const untouched = reviewOutputSettingsAreDefault(DEFAULT_REVIEW_OUTPUT_SETTINGS)
    const moved = [
      reviewOutputSettingsAreDefault({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, language: 'ru' }),
      reviewOutputSettingsAreDefault({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, detail: 'no-minor' }),
      reviewOutputSettingsAreDefault({ ...DEFAULT_REVIEW_OUTPUT_SETTINGS, expression: 'plain' }),
    ]

    // When the two are compared
    // Then only the untouched record is default, and each moved group breaks it
    expect(untouched).toBe(true)
    expect(moved).toEqual([false, false, false])
  })
})
