/**
 * The styles of the task row in the feature's own list: a long name is cut
 * inside its own line, the row never wraps, and the controls of the row keep
 * their own size.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** The board stylesheet the feature list paints from. */
const sheet = readFileSync(new URL('../src/client/board.module.css', import.meta.url), 'utf8')

describe('the styles of a task row in the feature list', () => {
  it('operator reading a task with a long name sees one line for the name', () => {
    // Given the stylesheet of the board
    // When the feature list paints a row whose name does not fit
    // Then the row never wraps, and the name is cut inside its own line
    expect(sheet).toMatch(/\.subtaskRow \{[^}]*flex-wrap: nowrap/s)
    expect(sheet).toMatch(/\.subtaskRow span\.subtaskTitle \.subtaskTitleButton \{[^}]*white-space: nowrap/s)
    expect(sheet).toMatch(/\.subtaskRow span\.subtaskTitle \.subtaskTitleButton \{[^}]*text-overflow: ellipsis/s)

    // And the name is not broken across lines by a soft wrap
    expect(sheet).not.toMatch(/\.subtaskRow span\.subtaskTitle \.subtaskTitleButton \{[^}]*overflow-wrap/s)
  })

  it('operator reading a task with a long name keeps the run button and the menu on that line', () => {
    // Given the stylesheet of the board
    // When the feature list paints a row whose name does not fit
    // Then the controls of the row keep their own size and never give way
    const controls = /\.subtaskRow > \.linkButton,[\s\S]*?\.subtaskRow > \.bugButton \{([^}]*)\}/.exec(sheet)
    expect(controls?.[1]).toContain('flex: none')
  })
})
