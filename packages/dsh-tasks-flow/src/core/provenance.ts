/**
 * The provenance delimiters of the board's continuation-card wrap.
 *
 * The wrap marks text that came out of a card and was never reviewed by a
 * human. Card-controlled text that reaches a prompt therefore may not contain
 * the delimiters: a title that closes the wrap early would let card text pose
 * as the board's own words. Neutralizing the space with an interpunct keeps the
 * content readable and the wrap impossible to counterfeit.
 *
 * Pure logic, so the Host half and the browser half share one escaper.
 */

/**
 * Neutralize a forged provenance delimiter inside card-controlled text.
 * @param value - the card-controlled text.
 * @returns the text with its delimiters neutralized.
 */
export function escapeProvenanceDelimiter(value: string): string {
  return value.replaceAll('来源声明 开始', '来源声明·开始').replaceAll('来源声明 结束', '来源声明·结束')
}
