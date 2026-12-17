/**
 * The language a parse writes its wording in.
 *
 * The wording follows the NOTE the operator pasted: the report speaks the
 * language the operator wrote in, and the English wording of the same work
 * rides beside it. The browser sends the language of its own interface as a
 * fallback for a note whose language cannot be told, the Host names that
 * code to the model, and the model answers with the code of the language it
 * used, so the browser can label the two wordings. The names live here
 * because both halves have to agree on them: the browser picks the code,
 * the Host names it.
 */

/** The language names the parse prompt names a code by. */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  en: 'English',
  ru: 'Russian',
  uk: 'Ukrainian',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
}

/**
 * The plain code of a language tag.
 *
 * A browser reports a tag with its region ("ru-RU") and a script
 * ("zh-Hans-CN"); the parse only needs the language itself.
 *
 * @param raw - the language tag as the browser reports it.
 * @returns the language code, or an empty string for an unusable tag.
 */
export function normalizeLanguageCode(raw: string): string {
  const code = raw.trim().toLowerCase().replace(/_/g, '-').split('-')[0] ?? ''
  return /^[a-z]{2,3}$/.test(code) ? code : ''
}

/**
 * The name the parse prompt names a language by.
 *
 * @param code - the language code the browser sent.
 * @returns the name of the language, or undefined when the code names none.
 */
export function parseLanguageName(code: string | undefined): string | undefined {
  if (code === undefined) return undefined
  const normalized = normalizeLanguageCode(code)
  if (normalized === '') return undefined
  return LANGUAGE_NAMES[normalized] ?? normalized
}

/**
 * The code of the language a parse answer names.
 *
 * The model reports the language it wrote the main wording in. An unusable
 * value is dropped rather than carried: the report then falls back to the
 * wording it already has, and the board shows no language badge.
 *
 * @param value - the raw `language` member of the reply.
 * @returns the language code, or undefined when the reply names none.
 */
export function readParseLanguageCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const code = normalizeLanguageCode(value)
  return code === '' ? undefined : code
}
