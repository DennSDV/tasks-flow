/**
 * The priority colors of the feature's own list: the rank of a task card is
 * painted from the shared priority palette, and the region the list owns
 * carries no literal color of its own.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** The board stylesheet the feature list paints from. */
const sheet = readFileSync(new URL('../src/client/board.module.css', import.meta.url), 'utf8')

describe('the priority colors of the feature list', () => {
  it('operator reading a ranked task card sees the number in the ink of its rank', () => {
    // Given the stylesheet of the board
    // When the feature list paints a ranked row
    // Then the number takes the rank's ink, and the mark takes the rank's dot
    expect(sheet).toMatch(/\.subtaskRow\[data-priority\] \.cardNumber \{[^}]*color: var\(--dsh-priority-ink/s)
    expect(sheet).toMatch(/\.subtaskRow \.priorityMark \{[^}]*background: var\(--dsh-priority-dot/s)

    // And every rank the board knows paints the row as well as the caption
    for (const rank of ['critical', 'high', 'medium', 'low', 'background']) {
      expect(sheet, rank).toMatch(new RegExp(`\\.subtaskRow\\[data-priority='${rank}'\\]`))
      expect(sheet, rank).toMatch(new RegExp(`\\.priorityMark\\[data-priority='${rank}'\\]`))
    }
  })

  it('operator reading the feature list meets no literal colour of its own', () => {
    // Given the region of the stylesheet the feature list owns
    const region = sheet.slice(
      sheet.indexOf('/* --- subtask tree (parent link, cascade runs) ---'),
      sheet.indexOf('/* --- related-card picker filters ---'),
    )

    // Then the region reads the palette's custom properties only
    expect(region).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(region).not.toMatch(/\b(rgba?|hsla?|oklch|lab)\(/)
  })

  it('operator reading a task card nobody ranked sees no rank claimed', () => {
    // Given the stylesheet of the board
    // When the feature list paints the mark of an unranked card
    // Then the mark is an empty ring, not a colored dot
    expect(sheet).toMatch(/\.priorityMark\[data-priority='none'\] \{[^}]*background: transparent/s)
  })
})
