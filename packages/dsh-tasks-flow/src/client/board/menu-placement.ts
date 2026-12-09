/**
 * Where an open menu panel sits on the screen.
 *
 * A menu panel floats above the surface that opened it, so it has to be placed
 * by hand: the trigger's box says where the panel hangs from, the panel's own
 * size says how much room it needs, and the viewport says how much room there
 * is. The panel opens below its trigger while there is room for it there, above
 * it while there is not, and it never reaches past the edges of the window: a
 * panel that does not fit either way takes the room of the roomier side and
 * scrolls inside it.
 *
 * The math lives here, apart from the menu, because it is a rule about boxes
 * and not about the board: it can be read, tested and reused on its own.
 */

/** The trigger's box in viewport coordinates. */
export interface MenuAnchor {
  /** The trigger's left edge. */
  left: number
  /** The trigger's right edge. */
  right: number
  /** The trigger's top edge. */
  top: number
  /** The trigger's bottom edge. */
  bottom: number
}

/** The panel's own size in pixels. */
export interface MenuSize {
  /** The panel's width. */
  width: number
  /** The panel's height, without any clamp. */
  height: number
}

/** The window the panel has to fit into. */
export interface MenuViewport {
  /** The window's width. */
  width: number
  /** The window's height. */
  height: number
}

/** Which side of the trigger the panel opened on. */
export type MenuSide = 'above' | 'below'

/** Which edge of the trigger the panel hangs from. */
export type MenuAlign = 'start' | 'end'

/** The panel's box on the screen. */
export interface MenuBox {
  /** The panel's left edge, in viewport coordinates. */
  left: number
  /** The panel's top edge, in viewport coordinates. */
  top: number
  /** The height the panel may take; a longer panel scrolls inside it. */
  maxHeight: number
  /** Which side of the trigger the panel opened on. */
  side: MenuSide
}

/** The gap between the trigger and the panel. */
export const MENU_GAP = 4

/** The room the panel keeps from the edges of the window. */
export const MENU_EDGE = 8

/**
 * Clamp a value into a range.
 * @param value - the value to clamp.
 * @param min - the lower bound.
 * @param max - the upper bound.
 * @returns the value inside the range.
 */
function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

/**
 * The place of an open menu panel.
 *
 * The panel hangs from the trigger's leading edge (`start`) or from its
 * trailing edge (`end`), and it is pushed back into the window when the
 * trigger stands close to an edge. It opens below the trigger while the window
 * has room for it there, above the trigger while the room is only there, and
 * on the roomier side — with a height that leaves it a scroll of its own — when
 * it fits neither.
 * @param anchor - the trigger's box, in viewport coordinates.
 * @param size - the panel's own size.
 * @param viewport - the window the panel has to fit into.
 * @param align - which edge of the trigger the panel hangs from.
 * @returns the panel's box on the screen.
 */
export function menuBox(
  anchor: MenuAnchor,
  size: MenuSize,
  viewport: MenuViewport,
  align: MenuAlign = 'start',
): MenuBox {
  const width = Math.min(size.width, Math.max(viewport.width - 2 * MENU_EDGE, 0))
  const left = clamp(
    align === 'end' ? anchor.right - width : anchor.left,
    MENU_EDGE,
    viewport.width - width - MENU_EDGE,
  )
  const roomBelow = viewport.height - MENU_EDGE - anchor.bottom - MENU_GAP
  const roomAbove = anchor.top - MENU_GAP - MENU_EDGE
  if (size.height <= roomBelow) {
    return { left, top: anchor.bottom + MENU_GAP, maxHeight: roomBelow, side: 'below' }
  }
  if (size.height <= roomAbove) {
    return { left, top: anchor.top - MENU_GAP - size.height, maxHeight: roomAbove, side: 'above' }
  }
  if (roomAbove >= roomBelow) {
    return { left, top: anchor.top - MENU_GAP - roomAbove, maxHeight: roomAbove, side: 'above' }
  }
  return { left, top: anchor.bottom + MENU_GAP, maxHeight: roomBelow, side: 'below' }
}
