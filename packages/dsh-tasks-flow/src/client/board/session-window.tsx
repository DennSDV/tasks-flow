/**
 * The session window: the wide surface that opens beside the card's session
 * mark and shows what the session is doing right now.
 *
 * The small bubble the mark used to open was a glance: a narrow strip of text
 * under the icon, cut to the newest words. The operator asked for a window
 * instead — a large, carefully dressed surface that stands to the right of the
 * mark and spans two board columns, so the session's text can be read without
 * the board's own column being covered.
 *
 * The window opens and closes exactly like the bubble did: the pointer has to
 * rest on the mark for half a second, the window takes the pointer (its text
 * is scrollable), and the pointer's leave closes it only after it had the
 * chance to cross the gap into the window. That life is not written twice:
 * the window takes it from the board's shared hint mechanism
 * (`useHintSurface` in `src/client/board/task-hint.tsx`).
 *
 * The window lives in the document body, because the board's own columns
 * scroll and clip their content.
 */
import type { JSX } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useHintSurface, type HintSurface, type TaskHintAnchor } from './task-hint.tsx'
import css from '../board.module.css'

/** One block of the session's text: what it is and what it says. */
export interface SessionWindowEntry {
  /** What the block stands for. */
  readonly kind: 'reasoning' | 'tool' | 'answer'
  /** The block's label (the reasoning, the tool, the answer). */
  readonly label: string
  /** The block's text (empty for a tool, whose label already names it). */
  readonly text: string
}

/** What the window shows: a header, the session's present and its text. */
export interface SessionWindowContent {
  /** The pinned header above the text (the session's name). */
  readonly header: string
  /** The line under the header: what the session does right now. */
  readonly status: string
  /** The session's text, oldest block first. */
  readonly entries: readonly SessionWindowEntry[]
}

/** The window's own state: where it stands and what it shows. */
export interface SessionWindowState {
  /** The session mark's box on the screen. */
  readonly anchor: TaskHintAnchor
  /** The content the window shows. */
  readonly content: SessionWindowContent
  /** The width of the window: the span of two board columns. */
  readonly spanWidth: number
}

/** The window's trigger: what opens it and how it opens. */
export interface SessionWindowTrigger {
  /** The open window (undefined while it is closed). */
  readonly window: SessionWindowState | undefined
  /** The pointer reached the mark: the window opens after the delay. */
  readonly hover: (node: Element | null) => void
  /** The keyboard reached the mark: the window opens at once. */
  readonly focus: (node: Element | null) => void
  /** The pointer or the focus left the mark: the window closes. */
  readonly leave: () => void
  /** The pointer reached the window itself: a pending close is dropped. */
  readonly keepOpen: () => void
  /** The pointer left the window itself: the window closes at once. */
  readonly close: () => void
}

/** The gap between the session mark and the window that opens beside it. */
export const SESSION_WINDOW_GAP = 12

/** How many board columns the window spans. */
export const SESSION_WINDOW_COLUMNS = 2

/**
 * The width of the window when the board's columns cannot be measured: the
 * window still opens, and it still reads as a wide surface.
 */
export const SESSION_WINDOW_FALLBACK_WIDTH = 640

/** The board's own gap between two columns. */
const COLUMN_GAP = 12

/**
 * The gap between a column and the next one.
 *
 * The board's columns are a grid, so the gap is the distance between the two
 * boxes; a column that is the last one on the board has no next column, and
 * the grid's own gap answers for it.
 * @param column - the column the session mark sits in.
 * @param rect - the column's box on the screen.
 * @returns the gap in pixels.
 */
function gapAfterColumn(column: Element, rect: DOMRect): number {
  const rail = column.parentElement
  if (rail === null) return COLUMN_GAP
  for (const child of rail.children) {
    if (child === column) continue
    if (child.getAttribute('data-dsh-part') !== 'column') continue
    const childRect = child.getBoundingClientRect()
    if (childRect.left <= rect.left + 1) continue
    return Math.max(0, childRect.left - rect.right)
  }
  const declared = Number.parseFloat(getComputedStyle(rail).columnGap)
  return Number.isFinite(declared) ? declared : COLUMN_GAP
}

/**
 * The width of the window: the span of two adjacent board columns.
 *
 * The width is measured from the board itself, so the window covers exactly
 * as much as the columns it stands over; a board whose columns cannot be
 * measured (a hidden layout, a test) falls back to a fixed wide surface.
 * @param node - the session mark the window opens from.
 * @returns the width of the window in pixels.
 */
export function sessionWindowWidth(node: Element): number {
  const column = node.closest('[data-dsh-part="column"]')
  if (column === null) return SESSION_WINDOW_FALLBACK_WIDTH
  const rect = column.getBoundingClientRect()
  if (rect.width <= 0) return SESSION_WINDOW_FALLBACK_WIDTH
  return SESSION_WINDOW_COLUMNS * rect.width + gapAfterColumn(column, rect)
}

/**
 * Whether two window contents say the same thing. The content of a live
 * window is rebuilt on every frame, and an unchanged window must not repaint.
 * @param a - one content.
 * @param b - another content.
 * @returns whether both contents are the same.
 */
function sameWindowContent(a: SessionWindowContent, b: SessionWindowContent): boolean {
  if (a.header !== b.header || a.status !== b.status) return false
  if (a.entries.length !== b.entries.length) return false
  return a.entries.every((entry, index) => {
    const other = b.entries[index]
    return entry.kind === other.kind && entry.label === other.label && entry.text === other.text
  })
}

/**
 * The session window of one card, driven by its own trigger element.
 *
 * The window takes its life from the board's shared hint mechanism: it opens
 * after the pointer has rested on the mark, it stays open while the pointer
 * reads it, and it closes when the pointer leaves. The only thing this hook
 * adds is the window's own placement: it stands to the right of the mark and
 * spans two columns.
 * @param content - the content the window shows; empty means no window at all.
 * @param options - how the window opens and whether it takes the pointer.
 * @returns the window's state and the handlers the mark calls.
 */
export function useSessionWindow(content: SessionWindowContent, options: {
  /** How long the pointer must rest before the window opens. */
  readonly delayMs?: number
  /** Whether the window takes the pointer and keeps itself open under it. */
  readonly interactive?: boolean
  /** The window closed: the owner may stop what it did for the window. */
  readonly onClose?: () => void
} = {}): SessionWindowTrigger {
  const surface: HintSurface<SessionWindowState> = useHintSurface(content, (anchor, node, value) => (
    value.header === '' && value.entries.length === 0
      ? undefined
      : { anchor, content: value, spanWidth: sessionWindowWidth(node) }
  ), { ...options, isEqual: sameWindowContent })
  return {
    window: surface.surface,
    hover: surface.hover,
    focus: surface.focus,
    leave: surface.leave,
    keepOpen: surface.keepOpen,
    close: surface.close,
  }
}

/**
 * The session window: the wide surface that stands beside the session mark.
 *
 * The window is portalled to the document body, so the board's own columns
 * cannot clip it, and it is measured after it is painted: a window that would
 * run past the bottom of the window is lifted, so its whole text stays
 * reachable.
 * @param props - the window's state and the handlers of an open window.
 * @returns the portalled window, or nothing while it is closed.
 */
export function SessionWindow({ state, onKeepOpen, onClose }: {
  /** The open window (undefined while it is closed). */
  state: SessionWindowState | undefined
  /** The pointer reached the window itself: a pending close is dropped. */
  onKeepOpen?: () => void
  /** The pointer left the window itself: the window closes. */
  onClose?: () => void
}): JSX.Element | null {
  const frame = useRef<HTMLDivElement | null>(null)
  const body = useRef<HTMLDivElement | null>(null)
  // Whether the window follows the newest text: it does until the operator
  // scrolls up to read an older block, and then it stays where it was read.
  const follows = useRef(true)
  const [top, setTop] = useState<number | undefined>(undefined)
  const content = state?.content

  // A window that would run past the bottom of the window is lifted, so its
  // whole text stays reachable.
  useLayoutEffect(() => {
    const element = frame.current
    if (element === null) return
    const viewport = typeof window === 'undefined' ? 0 : window.innerHeight
    const height = element.getBoundingClientRect().height
    const wanted = (state?.anchor.top ?? 0) - SESSION_WINDOW_GAP
    const limit = Math.max(SESSION_WINDOW_GAP, viewport - height - SESSION_WINDOW_GAP)
    setTop(current => {
      const next = Math.max(SESSION_WINDOW_GAP, Math.min(wanted, limit))
      return current === next ? current : next
    })
  }, [state])

  // The window follows the newest text while the operator reads its end.
  useEffect(() => {
    const element = body.current
    if (element === null) return
    if (!follows.current) return
    element.scrollTop = element.scrollHeight
  }, [content])

  if (state === undefined) return null
  if (typeof document === 'undefined') return null
  const viewportWidth = typeof window === 'undefined' ? SESSION_WINDOW_FALLBACK_WIDTH : window.innerWidth
  const width = Math.min(state.spanWidth, Math.max(240, viewportWidth - 16))
  const left = Math.max(8, Math.min(state.anchor.right + SESSION_WINDOW_GAP, viewportWidth - width - 8))
  const place = top ?? Math.max(SESSION_WINDOW_GAP, state.anchor.top - SESSION_WINDOW_GAP)
  return createPortal(
    <div
      className={css.sessionWindow}
      role="tooltip"
      ref={frame}
      style={{ left: `${left}px`, top: `${place}px`, width: `${width}px` }}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onClose}
    >
      <div className={css.sessionWindowHeader}>{state.content.header}</div>
      <div className={css.sessionWindowStatus}>{state.content.status}</div>
      <div
        className={css.sessionWindowBody}
        ref={body}
        onScroll={event => {
          const element = event.currentTarget
          follows.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
        }}
      >
        {state.content.entries.map((entry, index) => (
          <div
            key={index}
            className={entry.kind === 'tool'
              ? css.sessionWindowEntryTool
              : entry.kind === 'reasoning' ? css.sessionWindowEntryReasoning : css.sessionWindowEntryAnswer}
          >
            <span className={css.sessionWindowEntryLabel}>{entry.label}</span>
            {entry.text !== '' && <span className={css.sessionWindowEntryText}>{entry.text}</span>}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
