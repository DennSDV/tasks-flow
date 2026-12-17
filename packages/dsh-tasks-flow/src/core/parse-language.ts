/**
 * The language of the user a parse writes its wording in.
 *
 * The browser reads the language its own interface shows and sends the code
 * with the parse request; the Host names that code to the model, so the
 * report comes back in the language the user reads and beside it in
 * English. The names live here because both halves have to agree on them:
 * the browser picks the code, the Host names it.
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
