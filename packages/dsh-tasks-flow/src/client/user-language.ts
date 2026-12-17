/**
 * The language of the user, read from the browser.
 *
 * The board's own interface follows the language the DSH locale service
 * shows, and the locale service writes that language into the document
 * element. The parse asks the model to write in that language, so the
 * report the operator reviews comes back in the language they read.
 */

/**
 * The language tag the document carries right now.
 *
 * @returns the language tag, or an empty string when there is none.
 */
export function readDocumentLanguage(): string {
  if (typeof document === 'undefined') return ''
  return document.documentElement.lang ?? ''
}
