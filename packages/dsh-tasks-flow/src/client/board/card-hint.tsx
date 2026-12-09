/**
 * The card's hover hint: the task description in a real floating bubble.
 *
 * The hint is not the native `title` attribute: a native title is a slow
 * browser-owned popup that the desktop client does not paint at all, so a
 * title-only hint stays invisible there — the tag manager's own rule rides on
 * a CSS bubble for the same reason. The bubble is portalled to the document
 * body, because the board's columns scroll and clip their own content.
 */
import type { JSX } from 'react'
import { createPortal } from 'react-dom'
import { markdownToPlainText } from './task-markdown.tsx'
import css from '../board.module.css'

/** The longest description the card's hover hint shows. */
export const DESCRIPTION_HINT_MAX_CHARS = 300

/**
 * The description for the card's hover hint: plain text, so Markdown markup
 * never reaches the bubble, and cut with an ellipsis when it would run past
 * the hint's length — the full description stays in the detail view.
 * @param description - the task description (Markdown).
 * @returns the text the hint shows, or an empty string when there is none.
 */
export function descriptionHintText(description: string): string {
  const text = markdownToPlainText(description)
  return text.length > DESCRIPTION_HINT_MAX_CHARS ? `${text.slice(0, DESCRIPTION_HINT_MAX_CHARS)}…` : text
}

/** The card's box on the screen; the hint opens next to it. */
export interface CardHintAnchor {
  /** The card's left edge in viewport coordinates. */
  left: number
  /** The card's top edge in viewport coordinates. */
  top: number
  /** The card's bottom edge in viewport coordinates. */
  bottom: number
}

/** Where the hint opens and what it says. */
export interface CardHintState {
  /** The card's box on the screen. */
  anchor: CardHintAnchor
  /** The hint's plain-text content. */
  text: string
}

/** The bubble's width and the room it keeps from the window's edges. */
const HINT_WIDTH = 320
const HINT_GAP = 8
const HINT_MAX_HEIGHT = 240

/**
 * The card's box in viewport coordinates.
 * @param node - the card element.
 * @returns the card's box, ready for the hint's placement.
 */
export function cardAnchorOf(node: Element): CardHintAnchor {
  const rect = node.getBoundingClientRect()
  return { left: rect.left, top: rect.top, bottom: rect.bottom }
}

/**
 * The floating hint bubble. It lives in the document body so the board's
 * scrolling columns cannot clip it, and it paints only while it is open.
 * @param props - the hint's state; without it the bubble stays closed.
 * @returns the portalled bubble, or nothing while the hint is closed.
 */
export function CardHint({ hint }: { hint: CardHintState | undefined }): JSX.Element | null {
  if (hint === undefined) return null
  if (typeof document === 'undefined') return null
  const viewportWidth = typeof window === 'undefined' ? HINT_WIDTH : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? HINT_MAX_HEIGHT : window.innerHeight
  const left = Math.max(8, Math.min(hint.anchor.left, viewportWidth - HINT_WIDTH - 8))
  const below = hint.anchor.bottom + HINT_GAP + HINT_MAX_HEIGHT <= viewportHeight
  // The bubble opens under the card; a card low on the screen opens it above
  // instead, so it never runs past the window.
  const style = below
    ? { left: `${left}px`, top: `${hint.anchor.bottom + HINT_GAP}px` }
    : { left: `${left}px`, bottom: `${Math.max(viewportHeight - hint.anchor.top, 0) + HINT_GAP}px` }
  return createPortal(
    <div
      className={css.cardHint}
      role="tooltip"
      style={style}
    >
      {hint.text}
    </div>,
    document.body,
  )
}
