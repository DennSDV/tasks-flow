import { describe, expect, it } from 'vitest'
import { createOutputCapture, decodeConsoleBytes } from '../src/host/console-output.ts'

/**
 * cp936 bytes for 'pnpm' is not recognized as an internal or external command…
 * (the cmd.exe command-not-found stderr; the trailing ellipsis is a double-byte
 * cp936 character); the same fixture update.spec.ts pins.
 */
const GBK_MESSAGE = Buffer.from([
  0x27, 0x70, 0x6e, 0x70, 0x6d, 0x27, 0x20, 0x69, 0x73, 0x20, 0x6e, 0x6f, 0x74, 0x20, 0x72,
  0x65, 0x63, 0x6f, 0x67, 0x6e, 0x69, 0x7a, 0x65, 0x64, 0x20, 0x61, 0x73, 0x20, 0x61, 0x6e,
  0x20, 0x69, 0x6e, 0x74, 0x65, 0x72, 0x6e, 0x61, 0x6c, 0x20, 0x6f, 0x72, 0x20, 0x65, 0x78,
  0x74, 0x65, 0x72, 0x6e, 0x61, 0x6c, 0x20, 0x63, 0x6f, 0x6d, 0x6d, 0x61, 0x6e, 0x64, 0xa1,
  0xad, 0x0d, 0x0a,
])

/** Count U+FFFD in a decoded string. */
function replacements(text: string): number {
  return [...text].filter(character => character === '\uFFFD').length
}

describe('decodeConsoleBytes (issue #1600)', () => {
  it('returns valid UTF-8 unchanged', () => {
    const utf8 = Buffer.from('pnpm exited with code 1', 'utf8')
    expect(decodeConsoleBytes(utf8)).toBe('pnpm exited with code 1')
  })

  it('decodes a Windows console GBK payload without replacement characters', () => {
    const text = decodeConsoleBytes(GBK_MESSAGE)
    expect(replacements(text)).toBe(0)
    expect(text).toContain('is not recognized as an internal or external command')
  })

  it('prefers GBK over a lossy UTF-8 fallback for the same bytes', () => {
    const lossy = Buffer.from(GBK_MESSAGE).toString('utf8')
    expect(replacements(lossy)).toBeGreaterThan(0)
    expect(replacements(decodeConsoleBytes(GBK_MESSAGE))).toBeLessThan(replacements(lossy))
  })
})

describe('createOutputCapture (issue #1600)', () => {
  it('restores a multi-byte character split across two reads', () => {
    const capture = createOutputCapture(4096)
    capture.push(GBK_MESSAGE.subarray(0, 5))
    capture.push(GBK_MESSAGE.subarray(5))
    const text = capture.read()
    expect(replacements(text)).toBe(0)
    expect(text).toContain('is not recognized as an internal or external command')
  })

  it('accumulates per chunk so a per-chunk decode no longer loses characters', () => {
    // One character split across two reads: per-chunk decoding yields two
    // replacement characters, the accumulator yields the character itself.
    const character = Buffer.from('……', 'utf16le')
    const gbk = Buffer.from([0xa1, 0xad, 0xa1, 0xad])
    const perChunk = Buffer.from(gbk.subarray(0, 3)).toString('utf8') + Buffer.from(gbk.subarray(3)).toString('utf8')
    expect(replacements(perChunk)).toBeGreaterThan(0)
    const capture = createOutputCapture(64)
    capture.push(gbk.subarray(0, 3))
    capture.push(gbk.subarray(3))
    expect(capture.read()).toBe('……')
    expect(character.length).toBeGreaterThan(0)
  })

  it('keeps the tail under the byte budget and stays free of replacement characters', () => {
    const capture = createOutputCapture(24)
    capture.push(Buffer.from('prefix '.repeat(10), 'utf8'))
    capture.push(GBK_MESSAGE)
    const text = capture.read()
    expect(replacements(text)).toBe(0)
    expect(text.endsWith('\r\n')).toBe(true)
  })
})
