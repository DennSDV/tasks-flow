/**
 * The project's test passport: `.dsh-tasks-flow/test.json` in the repository
 * root, naming the command, the report path, the timeout and the runner file.
 *
 * The parser owns the strictness: a passport that does not parse to a valid
 * shape is NOT a passport (the probe then reads the stack markers to tell
 * `missing` from `broken`), and it never throws — the board calls it on text
 * the repository wrote, which may be anything. The timeout range is the
 * board's own (`core/test-gate.ts`), so a passport can never ask the board to
 * wait longer than its own settings page would allow.
 */
import { describe, expect, it } from 'vitest'
import { parseTestPassport } from '../src/core/test-passport.ts'
import { TEST_TIMEOUT_MAX_MINUTES, TEST_TIMEOUT_MIN_MINUTES } from '../src/core/test-gate.ts'

describe('the test passport parser', () => {
  it('operator reads a full passport sees all four fields with surrounding blanks trimmed', () => {
    // Given the passport the design shows, padded with blanks
    const raw = JSON.stringify({
      command: '  node scripts/board-test.mjs  ',
      reportPath: ' .dsh-tasks-flow/test-report.json ',
      timeoutMinutes: 60,
      runner: ' scripts/board-test.mjs ',
    })

    // When the parser reads it
    const passport = parseTestPassport(raw)

    // Then every field answers trimmed
    expect(passport).toEqual({
      command: 'node scripts/board-test.mjs',
      reportPath: '.dsh-tasks-flow/test-report.json',
      timeoutMinutes: 60,
      runner: 'scripts/board-test.mjs',
    })
  })

  it('operator reads a minimal passport sees the two required fields and nothing else', () => {
    // Given a passport that names only the command and the report path
    const raw = JSON.stringify({ command: 'pnpm test', reportPath: 'report.json' })

    // When the parser reads it
    const passport = parseTestPassport(raw)

    // Then the optional fields stay absent rather than invented
    expect(passport).toEqual({ command: 'pnpm test', reportPath: 'report.json' })
  })

  it('operator reads the timeout boundaries sees the shortest and the longest accepted', () => {
    // Given two passports asking for exactly the bounds the board allows
    const shortest = parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: TEST_TIMEOUT_MIN_MINUTES }))
    const longest = parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: TEST_TIMEOUT_MAX_MINUTES }))

    // When the parser reads them
    // Then both keep their timeout
    expect(shortest?.timeoutMinutes).toBe(TEST_TIMEOUT_MIN_MINUTES)
    expect(longest?.timeoutMinutes).toBe(TEST_TIMEOUT_MAX_MINUTES)
  })

  it('operator reads a passport with unknown extra keys sees them ignored', () => {
    // Given a passport carrying a field this build does not know
    const raw = JSON.stringify({ command: 't', reportPath: 'r', doctorCron: 'daily' })

    // When the parser reads it
    const passport = parseTestPassport(raw)

    // Then the known fields parse and the unknown one is not kept
    expect(passport).toEqual({ command: 't', reportPath: 'r' })
  })

  it('operator reads text that is not JSON sees no passport and no exception', () => {
    // Given a file whose bytes are not JSON at all
    // When the parser reads it
    // Then the answer is null, not a throw
    expect(parseTestPassport('this is not json {{{')).toBeNull()
  })

  it('operator reads JSON that is not an object sees no passport', () => {
    // Given passports shaped as an array, a string, a number and null
    // When each is parsed
    // Then none of them is a passport
    expect(parseTestPassport('[]')).toBeNull()
    expect(parseTestPassport('"pnpm test"')).toBeNull()
    expect(parseTestPassport('42')).toBeNull()
    expect(parseTestPassport('null')).toBeNull()
  })

  it('operator reads a passport without a command sees no passport', () => {
    // Given passports whose command is absent, blank or not a string
    // When each is parsed
    // Then a command the board could not run is refused in every form
    expect(parseTestPassport(JSON.stringify({ reportPath: 'r' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: '   ', reportPath: 'r' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 7, reportPath: 'r' }))).toBeNull()
  })

  it('operator reads a passport without a report path sees no passport', () => {
    // Given passports whose report path is absent, blank or not a string
    // When each is parsed
    // Then a report the board could not read is refused in every form
    expect(parseTestPassport(JSON.stringify({ command: 't' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: '' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: ['r'] }))).toBeNull()
  })

  it('operator reads a passport with an unusable timeout sees no passport', () => {
    // Given timeouts outside the board's range and timeouts that are not
    // whole numbers of minutes, null included: strict means strict
    // When each passport is parsed
    // Then none of them is a passport
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: 0 }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: TEST_TIMEOUT_MAX_MINUTES + 1 }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: 60.5 }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: '60' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', timeoutMinutes: null }))).toBeNull()
  })

  it('operator reads a passport with an unusable runner name sees no passport', () => {
    // Given a runner declared blank or not a string
    // When each passport is parsed
    // Then a runner the probe could not look up is refused
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', runner: '  ' }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', runner: 12 }))).toBeNull()
    expect(parseTestPassport(JSON.stringify({ command: 't', reportPath: 'r', runner: null }))).toBeNull()
  })

  it('operator reads an empty passport object sees no passport', () => {
    // Given the smallest possible JSON object
    // When it is parsed
    // Then the missing required fields refuse it
    expect(parseTestPassport('{}')).toBeNull()
  })
})
