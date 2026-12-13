/**
 * The board's global auto-review output settings.
 *
 * Three groups decide HOW a reviewer speaks, never WHAT it judges: the
 * language the verdict reason and findings are written in, the detail level
 * that filters which remarks the reviewer keeps, and the expression level
 * that decides the wording of the remarks it does keep. They are board
 * configuration (volatile keys of the `tasks-flow` namespace), read fresh
 * when a review starts, so every future review session of the board follows
 * the operator's choice without a card carrying anything itself.
 *
 * The defaults are today's behaviour: English, every found remark, and the
 * reviewer's own wording. A board nobody configured composes a reviewer
 * brief that carries no extra output instruction at all (the prompt rule
 * about the card's open questions is the single exception, and it applies
 * at every setting).
 */

/**
 * The languages the reviewer may write its output in.
 *
 * The board UI ships English and Russian copy, and the reviewer is a model
 * session, so any language on this roster is one the reviewer can answer
 * in; the roster is deliberately closed so the settings page offers a
 * choice instead of a free-text field a mistyped value would silently
 * break.
 */
export const REVIEW_OUTPUT_LANGUAGES = [
  'en',
  'ru',
  'uk',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'zh',
  'ja',
  'ko',
] as const

export type ReviewOutputLanguage = typeof REVIEW_OUTPUT_LANGUAGES[number]

/** Today's behaviour: the reviewer writes its verdict in English. */
export const DEFAULT_REVIEW_OUTPUT_LANGUAGE: ReviewOutputLanguage = 'en'

/**
 * The English names the prompt speaks the languages by.
 *
 * A prompt instruction must name the language in words the model reads
 * unambiguously; a bare locale code is a coin flip.
 */
export const REVIEW_LANGUAGE_NAMES: Record<ReviewOutputLanguage, string> = {
  en: 'English',
  ru: 'Russian',
  uk: 'Ukrainian',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  zh: 'Chinese (Simplified)',
  ja: 'Japanese',
  ko: 'Korean',
}

/**
 * How many remarks the reviewer keeps.
 *
 * - `all` — every remark the review finds (today's behaviour);
 * - `no-minor` — skip nitpicks: style, naming and taste-level remarks are
 *   dropped, the ones that matter are kept;
 * - `critical-only` — serious remarks only: non-critical findings stay
 *   unspoken unless the verdict itself is where they belong.
 */
export const REVIEW_DETAIL_LEVELS = ['all', 'no-minor', 'critical-only'] as const

export type ReviewDetailLevel = typeof REVIEW_DETAIL_LEVELS[number]

/** Today's behaviour: the reviewer reports everything it found. */
export const DEFAULT_REVIEW_DETAIL_LEVEL: ReviewDetailLevel = 'all'

/**
 * How the reviewer words its remarks.
 *
 * - `as-is` — the reviewer's own wording (today's behaviour);
 * - `technical` — precise technical language: exact symbols, contracts and
 *   mechanisms named;
 * - `plain` — plain everyday language a non-specialist can act on.
 */
export const REVIEW_EXPRESSION_LEVELS = ['as-is', 'technical', 'plain'] as const

export type ReviewExpressionLevel = typeof REVIEW_EXPRESSION_LEVELS[number]

/** Today's behaviour: the reviewer phrases its findings as it likes. */
export const DEFAULT_REVIEW_EXPRESSION_LEVEL: ReviewExpressionLevel = 'as-is'

/**
 * The three output settings one review reads at once.
 *
 * The brief carries this record so prompt composition stays a pure function
 * of the card and the settings: the board reads the live configuration when
 * a review starts, and the composer decides which lines the values add.
 */
export interface ReviewOutputSettings {
  /** Language the verdict reason and findings are written in. */
  language: ReviewOutputLanguage
  /** Which remarks the reviewer keeps. */
  detail: ReviewDetailLevel
  /** How the reviewer words the remarks it keeps. */
  expression: ReviewExpressionLevel
}

/** The settings of a board nobody configured: exactly today's behaviour. */
export const DEFAULT_REVIEW_OUTPUT_SETTINGS: ReviewOutputSettings = {
  language: DEFAULT_REVIEW_OUTPUT_LANGUAGE,
  detail: DEFAULT_REVIEW_DETAIL_LEVEL,
  expression: DEFAULT_REVIEW_EXPRESSION_LEVEL,
}

/** Whether a value is one of the supported output languages. */
export function isReviewOutputLanguage(value: unknown): value is ReviewOutputLanguage {
  return typeof value === 'string' && (REVIEW_OUTPUT_LANGUAGES as readonly string[]).includes(value)
}

/** Whether a value is one of the supported detail levels. */
export function isReviewDetailLevel(value: unknown): value is ReviewDetailLevel {
  return typeof value === 'string' && (REVIEW_DETAIL_LEVELS as readonly string[]).includes(value)
}

/** Whether a value is one of the supported expression levels. */
export function isReviewExpressionLevel(value: unknown): value is ReviewExpressionLevel {
  return typeof value === 'string' && (REVIEW_EXPRESSION_LEVELS as readonly string[]).includes(value)
}

/**
 * Resolve the stored configuration into the settings one review uses.
 *
 * Every group falls back to its default on its own: a hand-edited document
 * with a stranger value in one group keeps the operator's choice in the
 * other two, and a review never dies on a value this build does not know.
 *
 * @param raw - the three volatile config values, as the document carries them.
 * @returns the settings the reviewer brief composes from.
 */
export function normalizeReviewOutputSettings(raw?: Partial<ReviewOutputSettings> | undefined): ReviewOutputSettings {
  return {
    language: isReviewOutputLanguage(raw?.language) ? raw.language : DEFAULT_REVIEW_OUTPUT_LANGUAGE,
    detail: isReviewDetailLevel(raw?.detail) ? raw.detail : DEFAULT_REVIEW_DETAIL_LEVEL,
    expression: isReviewExpressionLevel(raw?.expression) ? raw.expression : DEFAULT_REVIEW_EXPRESSION_LEVEL,
  }
}

/**
 * Whether a settings record says nothing beyond today's behaviour.
 *
 * `appendOutputRules` in `review-verdict.ts` compares group by group, so a
 * record that is default in every group adds no line at all; this predicate
 * states that same fact for a caller that wants to ask it directly.
 *
 * @param settings - the settings a review reads.
 * @returns true when the brief carries no output instruction.
 */
export function reviewOutputSettingsAreDefault(settings: ReviewOutputSettings): boolean {
  return settings.language === DEFAULT_REVIEW_OUTPUT_LANGUAGE
    && settings.detail === DEFAULT_REVIEW_DETAIL_LEVEL
    && settings.expression === DEFAULT_REVIEW_EXPRESSION_LEVEL
}
