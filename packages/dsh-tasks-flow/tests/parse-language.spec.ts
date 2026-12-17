import { describe, expect, it } from 'vitest'
import { normalizeLanguageCode, parseLanguageName, readParseLanguageCode } from '../src/core/parse-language.ts'

describe('parse language', () => {
  it('operator on a browser that reports a region gets the plain language code', () => {
    // Given the tags a browser reports
    // When the code is normalized
    // Then the language itself is what the parse carries
    expect(normalizeLanguageCode('ru-RU')).toBe('ru')
    expect(normalizeLanguageCode('en')).toBe('en')
    expect(normalizeLanguageCode('zh-Hans-CN')).toBe('zh')
    expect(normalizeLanguageCode(' EN ')).toBe('en')
  })

  it('operator on a browser that reports no usable language gets no language at all', () => {
    // Given tags that name no language
    // When the code is normalized
    // Then nothing is sent to the Host
    expect(normalizeLanguageCode('')).toBe('')
    expect(normalizeLanguageCode('x')).toBe('')
    expect(normalizeLanguageCode('123')).toBe('')
  })

  it('operator parsing a note gets the language named to the model by its name', () => {
    // Given a language code
    // When the prompt names it
    // Then the model reads a name it knows
    expect(parseLanguageName('ru')).toBe('Russian')
    expect(parseLanguageName('en-US')).toBe('English')
    expect(parseLanguageName('zh')).toBe('Chinese')
  })

  it('operator parsing a note in an unknown language gets that language named by its code', () => {
    // Given a code the name table does not carry
    // When the prompt names it
    // Then the code itself is the name
    expect(parseLanguageName('be')).toBe('be')
    expect(parseLanguageName(undefined)).toBeUndefined()
    expect(parseLanguageName('')).toBeUndefined()
  })

  it('operator parsing a reply that names its language gets the plain code', () => {
    // Given a reply that names the language it wrote in
    // When the code is read
    // Then the board has a code it can label the wording with
    expect(readParseLanguageCode('ru')).toBe('ru')
    expect(readParseLanguageCode('ru-RU')).toBe('ru')
    expect(readParseLanguageCode('RU')).toBe('ru')
  })

  it('operator parsing a reply that names no usable language gets no code', () => {
    // Given replies that name no language the board could label
    // When the code is read
    // Then the report carries no badge at all
    expect(readParseLanguageCode(undefined)).toBeUndefined()
    expect(readParseLanguageCode('')).toBeUndefined()
    expect(readParseLanguageCode('not a language')).toBeUndefined()
    expect(readParseLanguageCode(42)).toBeUndefined()
  })
})
