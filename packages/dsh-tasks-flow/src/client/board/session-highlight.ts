/**
 * The words of the session's own text that deserve to be seen first.
 *
 * The window of a running session shows the model's reasoning as a wall of
 * prose: the operator wants to know what the session is doing right now, not
 * to read every word of it. Two kinds of words carry that answer — the words
 * the reasoning turns on (a decision, a doubt, a consequence) and the names of
 * the tools the session calls — and this module marks exactly those, so the
 * window can paint them in colour while the rest of the text stays quiet.
 *
 * The marking is a pure function of the text: the same words in the same order
 * always give the same segments, so the window can repaint without a diff.
 */

/** What one segment of a marked text stands for. */
export type HighlightKind =
  /** Ordinary text: the prose itself. */
  | 'plain'
  /** A word the reasoning turns on. */
  | 'keyword'
  /** The name of a tool the session calls. */
  | 'tool'

/** One piece of a marked text: the words and what they are. */
export interface HighlightSegment {
  /** The words of the piece. */
  readonly text: string
  /** What the piece stands for. */
  readonly kind: HighlightKind
}

/**
 * The words the reasoning turns on: the decision it makes, the doubt it has,
 * the consequence it draws. They are the words an operator scans for, so they
 * are the words the window paints in colour.
 *
 * The list is deliberately short. A word that appears in every other sentence
 * marks nothing, and a marked text in which everything is coloured says
 * nothing either.
 */
export const REASONING_KEYWORDS: readonly string[] = [
  // Russian.
  'потому что',
  'следовательно',
  'значит',
  'ошибка',
  'ошибку',
  'проблема',
  'решение',
  'риск',
  'важно',
  'нужно',
  'надо',
  'проверю',
  'проверим',
  'сначала',
  'затем',
  'наконец',
  'итог',
  'вывод',
  // English.
  'because',
  'therefore',
  'instead',
  'actually',
  'should',
  'must',
  'error',
  'plan',
  'risk',
  'note',
  'important',
  'first',
  'then',
  'finally',
]

/**
 * The shortest tool name worth marking in the prose. A name of one or two
 * letters is a part of some other word, and marking it would paint half of
 * the text.
 */
const MIN_TOOL_NAME_CHARS = 3

/**
 * The regular expression metacharacters of a name, escaped so the name can be
 * looked for as it is.
 * @param value - the name.
 * @returns the name as a pattern of its own.
 */
function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The marks one text carries: the words of the reasoning and the names of the
 * tools the session calls.
 * @param toolNames - the names of the tools the session called.
 * @returns the marks, the longer word first (a word wins over its own tail).
 */
function marksOf(toolNames: readonly string[]): { readonly word: string; readonly kind: HighlightKind }[] {
  const marks: { readonly word: string; readonly kind: HighlightKind }[] = REASONING_KEYWORDS.map(word => ({ word, kind: 'keyword' as const }))
  for (const name of toolNames) {
    const word = name.trim()
    if (word.length < MIN_TOOL_NAME_CHARS) continue
    if (REASONING_KEYWORDS.includes(word.toLowerCase())) continue
    marks.push({ word, kind: 'tool' })
  }
  return marks.sort((a, b) => b.word.length - a.word.length)
}

/**
 * The pattern that finds the marks in a text.
 *
 * The lookarounds are the word boundary of a text in any alphabet: the plain
 * `\b` of the regular expressions knows the Latin letters only, and a Russian
 * word would be cut in half by it.
 * @param marks - the marks to look for.
 * @returns the pattern, or undefined when there is nothing to look for.
 */
function patternOf(marks: readonly { readonly word: string }[]): RegExp | undefined {
  if (marks.length === 0) return undefined
  const words = marks.map(mark => escapePattern(mark.word)).join('|')
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words})(?![\\p{L}\\p{N}_])`, 'giu')
}

/**
 * Mark the words of a text that deserve to be seen first.
 *
 * The text comes back in pieces: the prose between the marks, the marked words
 * themselves, and nothing else. A text without a mark is one plain piece.
 * @param text - the text to mark.
 * @param toolNames - the names of the tools the session called.
 * @returns the pieces of the marked text, in the order they stand in the text.
 */
export function highlightText(text: string, toolNames: readonly string[] = []): HighlightSegment[] {
  if (text === '') return []
  const marks = marksOf(toolNames)
  const pattern = patternOf(marks)
  if (pattern === undefined) return [{ text, kind: 'plain' }]
  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index
    const word = match[0]
    if (at > cursor) segments.push({ text: text.slice(cursor, at), kind: 'plain' })
    const mark = marks.find(candidate => candidate.word.toLowerCase() === word.toLowerCase())
    segments.push({ text: word, kind: mark?.kind ?? 'keyword' })
    cursor = at + word.length
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), kind: 'plain' })
  return segments
}
