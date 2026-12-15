/**
 * Shared geometry of the expandable card fields (card #292): every text field
 * of a card sits collapsed at 2-3 rendered lines and opens to at most 15
 * rendered lines (or to its real content height when the text is shorter).
 * An editable field opens on focus and closes on blur; a read-only field
 * opens when the pointer rests on it for a second and closes when it leaves.
 * The line count is a contract, the pixels come from the element itself
 * (computed line-height, padding and border), so one constant cannot drift
 * from a restyled field; the fallback constant covers runtimes without a
 * stylesheet (unit tests), the same pattern as the clamp in ClampedMarkdown.
 */

/** Rendered lines an opened field shows at most. */
export const EXPANDED_LINES = 15

/** How long the pointer must rest on a read-only field before it opens. */
export const HOVER_EXPAND_DELAY_MS = 1000

/** The open/close transition milliseconds; keep it in step with `.expandableField` and `.clampBody`. */
export const EXPAND_TRANSITION_MS = 260

/** Line height used when the computed style reports none (unit tests). */
const LINE_FALLBACK_PX = 20

/** The vertical chrome of a box-sizing: border-box element: padding plus border. */
function chromePx(style: CSSStyleDeclaration): number {
  let chrome = 0
  for (const key of ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'] as const) {
    const px = Number.parseFloat(style[key])
    if (Number.isFinite(px)) chrome += px
  }
  return chrome
}

/** One rendered line in the element's own metrics, padding and border included. */
export function lineHeightPx(style: CSSStyleDeclaration): number {
  const line = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(line)) return line
  const size = Number.parseFloat(style.fontSize)
  if (Number.isFinite(size)) return size * 1.5
  return LINE_FALLBACK_PX
}

/**
 * The full border-box height that shows `lines` rendered lines of the
 * element's text: `lines` line boxes plus the element's vertical chrome.
 */
export function heightForLines(el: HTMLElement, lines: number): number {
  const style = getComputedStyle(el)
  return Math.round(lines * lineHeightPx(style) + chromePx(style))
}

/**
 * The border-box height the element's content needs: its scroll height (the
 * full content plus padding, never truncated by overflow: hidden) plus the
 * borders, capped at `lines` rendered lines. A textarea scrolls past the cap;
 * a read-only body clips it and keeps its fade, so a long text never pushes
 * the neighbour cards and never outruns the viewport unasked.
 */
export function grownHeightPx(el: HTMLElement, lines: number): number {
  const style = getComputedStyle(el)
  const border = (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0)
  const cap = heightForLines(el, lines)
  // In a runtime without layout (jsdom) scrollHeight is 0: the cap itself is
  // the honest signal there, so the caller sees the opened height it asked for.
  const content = el.scrollHeight > 0 ? el.scrollHeight + border : cap
  return Math.min(content, cap)
}
