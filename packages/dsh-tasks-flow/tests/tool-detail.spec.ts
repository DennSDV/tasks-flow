/**
 * The line that says what a tool call was about: the file it read, the
 * pattern it searched, the command it ran.
 */
import { describe, expect, it } from 'vitest'
import { TOOL_DETAIL_MAX_CHARS, toolCallDetail } from '../src/client/board/tool-detail.ts'

describe('Given a tool call with whole arguments', () => {
  it('operator sees the file a read touched', () => {
    // Given a read that carries the path of the file.
    const args = JSON.stringify({ file_path: 'src/client/board/TaskCard.tsx' })
    // When the line for the call is built.
    const detail = toolCallDetail('read', args)
    // Then the line names the file.
    expect(detail).toBe('file_path: src/client/board/TaskCard.tsx')
  })

  it('operator sees the pattern a grep searched for', () => {
    // Given a grep that carries the pattern and the path.
    const args = JSON.stringify({ pattern: 'sessionWindow', path: 'src' })
    // When the line for the call is built.
    const detail = toolCallDetail('grep', args)
    // Then the line names the pattern and not the path.
    expect(detail).toBe('pattern: sessionWindow')
  })

  it('operator sees the command a shell ran', () => {
    // Given a shell that carries the command.
    const args = JSON.stringify({ command: 'pnpm test' })
    // When the line for the call is built.
    const detail = toolCallDetail('bash', args)
    // Then the line names the command.
    expect(detail).toBe('command: pnpm test')
  })

  it('operator sees the first string of an unknown tool', () => {
    // Given a call of an unknown tool with two string arguments.
    const args = JSON.stringify({ colour: 'blue', size: 3 })
    // When the line for the call is built.
    const detail = toolCallDetail('mystery', args)
    // Then the line names the first string it finds.
    expect(detail).toBe('colour: blue')
  })

  it('operator sees a plain argument as it is', () => {
    // Given a call whose whole argument is a string.
    const args = JSON.stringify('just a word')
    // When the line for the call is built.
    const detail = toolCallDetail('mystery', args)
    // Then the line says the word.
    expect(detail).toBe('just a word')
  })

  it('operator sees nothing when the call says nothing', () => {
    // Given a call without arguments.
    const empty = JSON.stringify({})
    // When the line for the call is built.
    const detail = toolCallDetail('bash', empty)
    // Then there is no line at all.
    expect(detail).toBe('')
    expect(toolCallDetail('bash', '')).toBe('')
  })
})

describe('Given a tool call whose arguments are still streaming', () => {
  it('operator sees the fragment the session streamed so far', () => {
    // Given a call whose arguments are a half-written JSON.
    const fragment = '{"file_path":"src/client/bo'
    // When the line for the call is built.
    const detail = toolCallDetail('read', fragment)
    // Then the line carries the fragment it can already read.
    expect(detail).toBe('file_path: src/client/bo')
  })

  it('operator sees nothing while the fragment says nothing yet', () => {
    // Given a call whose arguments hold no string yet.
    const fragment = '{"file_path'
    // When the line for the call is built.
    const detail = toolCallDetail('read', fragment)
    // Then there is no line at all.
    expect(detail).toBe('')
  })
})

describe('Given a tool call with a long argument', () => {
  it('operator sees a line that fits the window', () => {
    // Given a call whose argument is longer than the line may be.
    const args = JSON.stringify({ command: 'x'.repeat(500) })
    // When the line for the call is built.
    const detail = toolCallDetail('bash', args)
    // Then the line is cut.
    expect(detail.length).toBeLessThanOrEqual(TOOL_DETAIL_MAX_CHARS + 1)
    expect(detail.endsWith('…')).toBe(true)
  })
})
