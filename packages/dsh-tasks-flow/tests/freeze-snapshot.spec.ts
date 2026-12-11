/**
 * Freeze-snapshot parser + redaction/taint security gate specs.
 * Pure-function tests only: no session, network, or filesystem access.
 */
import { describe, expect, it } from 'vitest'
import { FREEZE_FIELD_BYTE_LIMIT, parseFreezeRequest } from '../src/core/freeze-snapshot.ts'

function freeze(goal: string, progress: string, next: string): string {
  return [
    '<<<FREEZE',
    'Goal:',
    goal,
    'Progress:',
    progress,
    'Next:',
    next,
    '>>>FREEZE',
    '',
  ].join('\n')
}

const VALID = freeze('Fix the login button style', 'The red button is done', 'Handle the dark theme')

describe('parseFreezeRequest happy path', () => {
  it('parses a well-formed request into goal/progress/next', () => {
    const result = parseFreezeRequest(VALID)
    expect(result).toMatchObject({
      ok: true,
      snapshot: { goal: 'Fix the login button style', progress: 'The red button is done', next: 'Handle the dark theme' },
    })
  })

  it('is a pure function: same input gives same output, input untouched', () => {
    const input = freeze('a', 'b', 'c')
    const first = parseFreezeRequest(input)
    const second = parseFreezeRequest(input)
    expect(second).toEqual(first)
    expect(input).toBe(freeze('a', 'b', 'c'))
  })

  it('ignores text outside the freeze block', () => {
    const text = 'Preface\n' + VALID + 'Trailing note'
    const result = parseFreezeRequest(text)
    expect(result).toMatchObject({ ok: true, snapshot: { goal: 'Fix the login button style' } })
  })

  it('supports multi-line section bodies', () => {
    const text = freeze('Goal one\nGoal two', 'Step 1\nStep 2', 'Next A')
    const result = parseFreezeRequest(text)
    expect(result).toMatchObject({
      ok: true,
      snapshot: { goal: 'Goal one\nGoal two', progress: 'Step 1\nStep 2', next: 'Next A' },
    })
  })
})

describe('parseFreezeRequest structure errors', () => {
  it('rejects text without any freeze block', () => {
    const result = parseFreezeRequest('no freeze block')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('missing-block')
  })

  it('rejects an unterminated freeze block', () => {
    const result = parseFreezeRequest('<<<FREEZE\nGoal:\nx')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('unterminated-block')
  })

  it('rejects a block missing a required section', () => {
    const result = parseFreezeRequest(['<<<FREEZE', 'Goal:', 'x', 'Progress:', 'y', '>>>FREEZE'].join('\n'))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('missing-section')
      expect(result.error.message).toContain('Next')
    }
  })

  it('rejects duplicated sections', () => {
    const result = parseFreezeRequest(['<<<FREEZE', 'Goal:', 'x', 'Goal:', 'y', 'Progress:', 'z', 'Next:', 'w', '>>>FREEZE'].join('\n'))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('duplicate-section')
  })
})

describe('redaction gate', () => {
  it('redacts Bearer credentials into a marker, keeping the rest', () => {
    const text = freeze('Call the API', 'with Authorization: Bearer abc123XYZdef456 the request succeeded', 'Retry')
    const result = parseFreezeRequest(text)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.snapshot.progress).not.toContain('abc123XYZdef456')
      expect(result.snapshot.progress).toContain('[REDACTED]')
      expect(result.snapshot.progress).toContain('the request succeeded')
      expect(result.warnings).toEqual(['redacted'])
    }
  })

  it('redacts common token shapes (sk-, ghp_, glpat-, xoxb-, AKIA)', () => {
    const secrets = [
      'sk-proj-AbCdEf1234567890',
      'ghp_AbCdEf1234567890abcdefGHIJ',
      'glpat-AbCdEf1234567890',
      'xoxb-123456789012-AbCdEf',
      'AKIAIOSFODNN7EXAMPLE',
    ]
    for (const secret of secrets) {
      const result = parseFreezeRequest(freeze('g', 'token: ' + secret, 'n'))
      expect(result.ok, secret).toBe(true)
      if (result.ok) {
        expect(result.snapshot.progress, secret).not.toContain(secret)
        expect(result.snapshot.progress, secret).toContain('[REDACTED]')
      }
    }
  })

  it('redacts PEM private key blocks entirely', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----'
    const result = parseFreezeRequest(freeze('g', 'the key follows ' + pem, 'n'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.snapshot.progress).not.toContain('MIIEowIBAAKCAQEA')
      expect(result.snapshot.progress).not.toContain('BEGIN RSA PRIVATE KEY')
      expect(result.snapshot.progress).toContain('[REDACTED]')
    }
  })

  it('does not redact ordinary prose without secrets', () => {
    const result = parseFreezeRequest(VALID)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.warnings).toEqual([])
  })
})

describe('taint gate: slash-prefixed DSH command lines', () => {
  it('rejects the whole snapshot when any line starts with /', () => {
    for (const field of ['Goal', 'Progress', 'Next']) {
      const text = freeze(field === 'Goal' ? '/implement start' : 'g', field === 'Progress' ? '/kill 123' : 'p', field === 'Next' ? '/stop' : 'n')
      const result = parseFreezeRequest(text)
      expect(result.ok, field).toBe(false)
      if (!result.ok) expect(result.error.code).toBe('dsh-command-line')
    }
  })

  it('allows slashes that are not at line start', () => {
    const result = parseFreezeRequest(freeze('read the /etc/hosts file', 'path a/b/c', 'n'))
    expect(result.ok).toBe(true)
  })

  it('rejects slash lines with leading whitespace', () => {
    const result = parseFreezeRequest(freeze('g', '  /kill 123', 'n'))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('dsh-command-line')
  })

  it('keeps body lines named like Object prototype keys as content', () => {
    const result = parseFreezeRequest(freeze('constructor', 'toString', 'valueOf'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.snapshot.goal).toBe('constructor')
      expect(result.snapshot.progress).toBe('toString')
      expect(result.snapshot.next).toBe('valueOf')
    }
  })
})

describe('size gate: 8 KiB per field', () => {
  it('rejects a field larger than the byte limit with a clear error', () => {
    const big = '\u20ac'.repeat(Math.ceil(FREEZE_FIELD_BYTE_LIMIT / 3) + 10)
    const result = parseFreezeRequest(freeze(big, 'p', 'n'))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('field-too-large')
      expect(result.error.message).toContain('8 KiB')
    }
  })

  it('accepts a field exactly at the byte limit', () => {
    // 'a' is 1 byte; build goal to exactly the limit in bytes.
    const goal = 'a'.repeat(FREEZE_FIELD_BYTE_LIMIT)
    const result = parseFreezeRequest(freeze(goal, 'p', 'n'))
    expect(result.ok).toBe(true)
  })

  it('measures UTF-8 bytes, not UTF-16 code units', () => {
    const bytes = (s: string) => new TextEncoder().encode(s).length
    const goal = '\u20ac'
    expect(bytes(goal)).toBe(3)
    const result = parseFreezeRequest(freeze(goal.repeat(2731), 'p', 'n')) // 8193 bytes
    expect(result.ok).toBe(false)
  })
})
