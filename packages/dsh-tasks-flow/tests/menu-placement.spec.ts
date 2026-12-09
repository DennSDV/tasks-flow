/**
 * Where an open menu panel sits on the screen.
 *
 * A menu that hangs inside a scrolling surface is cut off by that surface's
 * edges, so the panel floats on the window and is placed by hand: below its
 * trigger while the window has room for it there, above it while the room is
 * only there, and never past the edges of the window.
 */
import { describe, expect, it } from 'vitest'
import { MENU_EDGE, MENU_GAP, menuBox } from '../src/client/board/menu-placement.ts'

/** A trigger standing somewhere in the window. */
function anchor(left: number, top: number, width = 20, height = 20): {
  left: number
  right: number
  top: number
  bottom: number
} {
  return { left, right: left + width, top, bottom: top + height }
}

/** The window the panel has to fit into. */
function viewport(width = 1000, height = 800): { width: number; height: number } {
  return { width, height }
}

describe('the place of an open menu panel', () => {
  it('operator pressing a trigger high on the page gets the menu below it', () => {
    // Given a trigger with room under it
    const trigger = anchor(100, 100)

    // When the panel is placed
    const box = menuBox(trigger, { width: 180, height: 200 }, viewport())

    // Then it hangs from the trigger's leading edge, below it
    expect(box.side).toBe('below')
    expect(box.left).toBe(100)
    expect(box.top).toBe(124)
  })

  it('operator pressing a trigger at the bottom of the page gets the menu above it', () => {
    // Given a trigger that stands low in the window, with no room under it
    const trigger = anchor(100, 760)

    // When the panel is placed
    const box = menuBox(trigger, { width: 180, height: 200 }, viewport())

    // Then it opens above the trigger instead of being cut off below it
    expect(box.side).toBe('above')
    expect(box.top).toBe(760 - MENU_GAP - 200)
  })

  it('operator pressing a trigger near the edge of the window gets the whole menu', () => {
    // Given a trigger that stands close to the right edge
    const trigger = anchor(960, 100)

    // When the panel is placed
    const box = menuBox(trigger, { width: 180, height: 200 }, viewport())

    // Then the panel is pushed back into the window and stays whole
    expect(box.left + 180).toBeLessThanOrEqual(1000 - MENU_EDGE)
  })

  it('operator pressing a trigger that hangs from its trailing edge gets the menu on that side', () => {
    // Given a trigger near the right edge of the window
    const trigger = anchor(900, 100)

    // When the panel is placed from the trailing edge
    const box = menuBox(trigger, { width: 180, height: 200 }, viewport(), 'end')

    // Then the panel's right edge sits on the trigger's right edge
    expect(box.left + 180).toBe(920)
  })

  it('operator pressing a trigger with no room on either side gets a menu that fits', () => {
    // Given a trigger in a window that is too short for the panel either way
    const trigger = anchor(100, 140)
    const short = viewport(1000, 300)

    // When the panel is placed
    const box = menuBox(trigger, { width: 180, height: 400 }, short)

    // Then it takes the room of the roomier side and no more
    expect(box.maxHeight).toBeLessThanOrEqual(300 - 2 * MENU_EDGE)
    expect(box.top).toBeGreaterThanOrEqual(MENU_EDGE)
  })
})
