/**
 * The words of the session's own text that the window paints in colour.
 *
 * The marking is a pure function of the text: the same words always give the
 * same pieces, so the window can repaint its text without a diff.
 */
import { describe, expect, it } from 'vitest'
import { highlightText, REASONING_KEYWORDS } from '../src/client/board/session-highlight.ts'

describe('Given a text of the session', () => {
  it('operator sees the word the reasoning turns on marked', () => {
    // Given a reasoning that turns on a decision.
    const text = 'Прочитаю файл, потому что оттуда ответ.'
    // When the text is marked.
    const segments = highlightText(text)
    // Then the word the reasoning turns on stands out of the prose.
    const keyword = segments.find(segment => segment.kind === 'keyword')
    expect(keyword?.text).toBe('потому что')
    expect(segments.map(segment => segment.text).join('')).toBe(text)
  })

  it('operator sees the name of a called tool marked in the prose', () => {
    // Given a reasoning that mentions the tool the session called.
    const text = 'Вызову grep, чтобы найти нужную строку.'
    // When the text is marked with that tool.
    const segments = highlightText(text, ['grep'])
    // Then the name of the tool stands out of the prose.
    const tool = segments.find(segment => segment.kind === 'tool')
    expect(tool?.text).toBe('grep')
    expect(segments.map(segment => segment.text).join('')).toBe(text)
  })

  it('operator sees no word marked inside another word', () => {
    // Given a prose where the mark sits inside another word.
    const text = 'Это планирование работы.'
    // When the text is marked.
    const segments = highlightText(text)
    // Then nothing is marked: the word is a part of another one.
    expect(segments.every(segment => segment.kind === 'plain')).toBe(true)
  })

  it('operator sees a short tool name left alone', () => {
    // Given a prose that mentions a two-letter tool name.
    const text = 'Вызову ls и посмотрю.'
    // When the text is marked with that tool.
    const segments = highlightText(text, ['ls'])
    // Then nothing is marked: a short name is a part of other words.
    expect(segments.every(segment => segment.kind === 'plain')).toBe(true)
  })

  it('operator sees the whole text back when it holds nothing worth marking', () => {
    // Given a prose of ordinary words.
    const text = 'Ответ готов.'
    // When the text is marked.
    const segments = highlightText(text)
    // Then it comes back as it was.
    expect(segments).toEqual([{ text, kind: 'plain' }])
  })

  it('operator sees the list of the words the reasoning turns on stay short', () => {
    // Given the list of the marked words.
    // When the list is read.
    const words = REASONING_KEYWORDS
    // Then it names the words of a decision and not every word of a sentence.
    expect(words.length).toBeLessThan(40)
    expect(words).toContain('потому что')
    expect(words).toContain('because')
  })
})
