/**
 * The geometry of the board's windows: a window opened ABOVE the card window
 * (a new-task form, the prompt window, the result editor) is measured against
 * the viewport, never against the card window's own box.
 *
 * The contract is a CSS one, so the stylesheet is the thing under test: an
 * overlay is `position: fixed`, and a fixed box is laid out against the
 * viewport — unless one of its ancestors carries a transform, because a
 * transformed ancestor becomes the containing block of every fixed descendant
 * it holds. The card window's enter animation travels (8px down, 98% scale),
 * so the card window kept a transform for as long as that travel was filled;
 * an overlay opened inside it was then laid out inside the card window's box
 * and clipped by it — a window opened over a short card window came out
 * cropped to that window's size, and its own scroll could not reach the rest
 * of its content.
 *
 * The fix is the fill mode of the enter leg: `backwards` holds the travel only
 * until the animation starts and releases it once the surface rests, so the
 * resting card window carries no transform and stays no containing block.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** The board stylesheet the windows are painted from. */
const css = readFileSync(new URL('../src/client/board.module.css', import.meta.url), 'utf8')

/** The body of every rule one selector opens, in the order the sheet declares them. */
const ruleBodies = (source: string, selector: string): string[] => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp('(?:^|\\n)[ \\t]*' + escaped + '\\s*\\{([^}]*)\\}', 'gm')
  return [...source.matchAll(pattern)].map(match => match[1])
}

/** The body of the one rule a selector opens that also carries the needle. */
const ruleWith = (source: string, selector: string, needle: string): string =>
  ruleBodies(source, selector).find(body => body.includes(needle)) ?? ''

/** The animation shorthand one rule declares. */
const animationOf = (body: string): string => body.match(/animation:\s*([^;]+);/)?.[1]?.trim() ?? ''

describe('the geometry of the windows opened above the card window', () => {
  it('operator opening a window above the card window gets a window of its own size', () => {
    // Given the stylesheet of the board
    // When the card window's surface motion is declared
    const surfaceIn = ruleWith(css, '.modal,\n.detail', 'animation:')

    // Then the enter leg fills backwards only: the travel is held until the
    // animation starts and released once the surface rests, so the resting
    // surface carries no transform and is no containing block for the fixed
    // overlays opened inside it
    expect(animationOf(surfaceIn)).toBe('dshTbSurfaceIn var(--dsh-tb-motion-enter) var(--dsh-tb-ease) backwards')

    // And the card window's own rule declares no transform
    expect(ruleWith(css, '.detail', 'max-height: calc(100vh - 80px)')).not.toMatch(/transform:/)
  })

  it('operator closing a window sees its travel held until the surface leaves', () => {
    // Given the stylesheet of the board
    // When a surface goes on its exit leg
    const surfaceOut = ruleWith(css, ".modalBackdrop[data-state='closing'] .modal,\n.modalBackdrop[data-state='closing'] .detail", 'animation:')

    // Then the travel stays filled for the whole leg, so the surface never
    // flashes back to its resting look before it unmounts
    expect(animationOf(surfaceOut)).toBe('dshTbSurfaceOut var(--dsh-tb-motion-close) var(--dsh-tb-ease) both')
  })

  it('operator reading a window above the card window reads it whole, not cropped', () => {
    // Given the stylesheet of the board
    // When an overlay opens above the card window
    const backdrop = ruleWith(css, '.modalBackdrop', 'position: fixed')

    // Then the overlay is fixed against the viewport
    expect(backdrop).toMatch(/inset: 0;/)

    // And the card window's own scrollport is not the overlay's containing
    // block, so the window's overflow never clips it
    expect(ruleWith(css, '.detail', 'max-height: calc(100vh - 80px)')).toMatch(/overflow-y: auto;/)
  })

  it('operator watching the card window open sees it rest on its resting look', () => {
    // Given the stylesheet of the board
    // When the surface travel is declared
    // Then the enter leg ends on the resting transform, so releasing the
    // fill changes nothing on screen
    expect(css).toMatch(/@keyframes dshTbSurfaceIn \{\s*from \{ opacity: 0; transform: translateY\(8px\) scale\(0\.98\); \}\s*to \{ opacity: 1; transform: none; \}/)
  })
})
