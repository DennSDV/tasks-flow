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
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useHintSurface, type HintSurface, type TaskHintAnchor } from './task-hint.tsx'
import { highlightText } from './session-highlight.ts'
import { IconPin } from './icons.tsx'
import { t } from '../locales.ts'
import css from '../board.module.css'

/** One block of the session's own text: what it reasoned and what it answered. */
export interface SessionWindowEntry {
  /** What the block stands for. */
  readonly kind: 'reasoning' | 'answer'
  /** The block's label (the reasoning, the answer). */
  readonly label: string
  /** The block's text. */
  readonly text: string
}

/** One tool the session called: the call itself and what the call was about. */
export interface SessionToolCall {
  /** The line the strip shows: the tool's name in the board's own words. */
  readonly label: string
  /** The tool's own name, as the session carries it. */
  readonly name: string
  /** What the call was about (the file, the pattern, the command). */
  readonly detail: string
}

/** What the window shows: a header, the session's present and its text. */
export interface SessionWindowContent {
  /** The pinned header above the text (the session's name). */
  readonly header: string
  /** The line under the header: what the session does right now. */
  readonly status: string
  /** The tool calls the session made, oldest first. */
  readonly tools: readonly SessionToolCall[]
  /** The session's own text: the reasoning and the answer. */
  readonly notes: readonly SessionWindowEntry[]
}

/** The window's own state: where it stands and what it shows. */
export interface SessionWindowState {
  /** The session mark's box on the screen. */
  readonly anchor: TaskHintAnchor
  /** The content the window shows. */
  readonly content: SessionWindowContent
  /**
   * The place the window takes: the box of the board's columns to the right
   * of the card's own column. Absent when the board cannot be measured.
   */
  readonly area: SessionWindowArea | undefined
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
  /** The pointer left the window itself: the window closes. */
  readonly close: () => void
}

/** The gap between the session mark and the window that opens beside it. */
export const SESSION_WINDOW_GAP = 12

/**
 * The width of the window when the board's columns cannot be measured: the
 * window still opens, and it still reads as a wide surface.
 */
export const SESSION_WINDOW_FALLBACK_WIDTH = 640

/**
 * The place a session window takes: the box of the board's columns to the
 * right of the column the card stands in.
 *
 * The window is not a bubble that floats over the board: it takes the place
 * of the columns to the right of the card's own column, so it covers them
 * exactly and the board's grid keeps its own rhythm under it. The card's own
 * column stays visible — the operator still sees the card the session
 * belongs to.
 */
export interface SessionWindowArea {
  /** The left edge of the area, in viewport coordinates. */
  readonly left: number
  /** The top edge of the area, in viewport coordinates. */
  readonly top: number
  /** The width of the area. */
  readonly width: number
  /** The height of the area. */
  readonly height: number
}

/**
 * The place the session window takes on the board.
 *
 * The area is measured from the board itself, so the window covers exactly
 * the columns it stands over; a board whose columns cannot be measured (a
 * hidden layout, a test) leaves the window without an area, and it falls back
 * to a fixed wide surface.
 * @param node - the session mark the window opens from.
 * @returns the area the window takes, or undefined when the board cannot be
 * measured.
 */
export function sessionWindowArea(node: Element): SessionWindowArea | undefined {
  const column = node.closest('[data-dsh-part="column"]')
  if (column === null) return undefined
  const rail = column.parentElement
  if (rail === null) return undefined
  const columns = [...rail.children].filter(child => child.getAttribute('data-dsh-part') === 'column')
  const index = columns.indexOf(column)
  if (index < 0) return undefined
  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = Number.NEGATIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY
  for (const neighbour of columns.slice(index + 1)) {
    const rect = neighbour.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }
  if (!Number.isFinite(left)) return undefined
  return { left, top, width: right - left, height: bottom - top }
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
  if (a.tools.length !== b.tools.length) return false
  if (!a.tools.every((tool, index) => {
    const other = b.tools[index]
    return tool.label === other.label && tool.name === other.name && tool.detail === other.detail
  })) return false
  if (a.notes.length !== b.notes.length) return false
  return a.notes.every((entry, index) => {
    const other = b.notes[index]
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
 *
 * A PINNED window is the one exception to that life: it stays where it is
 * until the operator unpins it, so a window whose text is worth reading can
 * be read while the pointer goes elsewhere.
 * @param content - the content the window shows; empty means no window at all.
 * @param options - how the window opens, whether it takes the pointer and
 * whether it is pinned.
 * @returns the window's state and the handlers the mark calls.
 */
export function useSessionWindow(content: SessionWindowContent, options: {
  /** How long the pointer must rest before the window opens. */
  readonly delayMs?: number
  /** Whether the window takes the pointer and keeps itself open under it. */
  readonly interactive?: boolean
  /** Whether the window is pinned: it then stays open on its own. */
  readonly pinned?: boolean
  /** The window closed: the owner may stop what it did for the window. */
  readonly onClose?: () => void
} = {}): SessionWindowTrigger {
  const surface: HintSurface<SessionWindowState> = useHintSurface(content, (anchor, node, value) => (
    value.header === '' && value.tools.length === 0 && value.notes.length === 0
      ? undefined
      : { anchor, content: value, area: sessionWindowArea(node) }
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
 * cannot clip it. It stands where the board's columns to the right of the
 * card's own column stand, and it covers them exactly, so it reads as a part
 * of the board rather than as a bubble floating over it.
 *
 * The window is dressed in three parts: the header, which names the session
 * and carries the pin; the status line, which says what the session does
 * right now; and the text, which is split in two — a short strip of the tool
 * calls (one line each, the tool and what it called) above the reasoning and
 * the answer.
 * @param props - the window's state and the handlers of an open window.
 * @returns the portalled window, or nothing while it is closed.
 */
export function SessionWindow({ state, pinned, onPin, onKeepOpen, onClose }: {
  /** The open window (undefined while it is closed). */
  state: SessionWindowState | undefined
  /** Whether the window is pinned: it then does not close on its own. */
  pinned?: boolean
  /** The operator pinned or unpinned the window. */
  onPin?: () => void
  /** The pointer reached the window itself: a pending close is dropped. */
  onKeepOpen?: () => void
  /** The pointer left the window itself: the window closes. */
  onClose?: () => void
}): JSX.Element | null {
  const frame = useRef<HTMLDivElement | null>(null)
  const body = useRef<HTMLDivElement | null>(null)
  const tools = useRef<HTMLDivElement | null>(null)
  // Whether the window follows the newest text: it does until the operator
  // scrolls up to read an older block, and then it stays where it was read.
  const follows = useRef(true)
  // The same for the strip of the tool calls: it stands at its end, where
  // the newest calls come in, until the operator scrolls up to read an older
  // call — and then it stays where it was read.
  const toolsFollow = useRef(true)
  const content = state?.content

  // The window follows the newest text while the operator reads its end.
  useEffect(() => {
    const element = body.current
    if (element === null) return
    if (!follows.current) return
    element.scrollTop = element.scrollHeight
  }, [content])

  // The strip of the tool calls shows the newest calls at its end, so it
  // stands there: a new call appears where the operator already looks. The
  // strip follows the count of the calls, not the whole content, so a change
  // in the text below does not move the calls the operator reads.
  useEffect(() => {
    const element = tools.current
    if (element === null) return
    if (!toolsFollow.current) return
    element.scrollTop = element.scrollHeight
  }, [content?.tools.length])

  if (state === undefined) return null
  if (typeof document === 'undefined') return null
  const viewportWidth = typeof window === 'undefined' ? SESSION_WINDOW_FALLBACK_WIDTH : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight
  const area = state.area
  // The window stands where the columns to the right of the card's own
  // column stand. A board scrolled to the right shows only part of those
  // columns, so the window keeps itself inside the browser's window.
  const fallbackWidth = Math.min(SESSION_WINDOW_FALLBACK_WIDTH, Math.max(240, viewportWidth - 16))
  const place = area === undefined
    ? {
      left: Math.max(8, Math.min(state.anchor.right + SESSION_WINDOW_GAP, viewportWidth - fallbackWidth - 8)),
      top: Math.max(SESSION_WINDOW_GAP, state.anchor.top - SESSION_WINDOW_GAP),
      width: fallbackWidth,
      height: undefined,
    }
    : (() => {
      const width = Math.max(240, Math.min(area.width, viewportWidth - Math.max(area.left, 8) - 8))
      const left = Math.max(8, Math.min(area.left, viewportWidth - width - 8))
      const height = Math.max(200, Math.min(area.height, Math.max(200, viewportHeight - 16)))
      const top = Math.max(8, Math.min(area.top, viewportHeight - height - 8))
      return { left, top, width, height }
    })()
  // The names of the tools the session called: the prose below mentions them,
  // and a mentioned tool is worth seeing in colour.
  const toolNames = state.content.tools.map(tool => tool.name)
  return createPortal(
    <div
      className={css.sessionWindow}
      role="tooltip"
      ref={frame}
      style={{
        left: `${place.left}px`,
        top: `${place.top}px`,
        width: `${place.width}px`,
        height: place.height === undefined ? undefined : `${place.height}px`,
        maxHeight: place.height === undefined ? undefined : 'none',
      }}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onClose}
    >
      <div className={css.sessionWindowHeader}>
        <span className={css.sessionWindowTitle}>{state.content.header}</span>
        <button
          type="button"
          className={css.sessionWindowPin}
          data-dsh-part="session-window-pin"
          data-pinned={pinned === true ? 'true' : 'false'}
          aria-pressed={pinned === true}
          title={t(pinned === true ? 'card.sessionHint.unpin' : 'card.sessionHint.pin')}
          onClick={event => {
            event.stopPropagation()
            onPin?.()
          }}
        >
          <IconPin size={14} />
        </button>
      </div>
      <div className={css.sessionWindowStatus}>{state.content.status}</div>
      {state.content.tools.length > 0 && (
        <div
          className={css.sessionWindowTools}
          data-dsh-part="session-window-tools"
          aria-label={t('card.sessionHint.tools')}
          ref={tools}
          onScroll={event => {
            const element = event.currentTarget
            toolsFollow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 4
          }}
        >
          {state.content.tools.map((tool, index) => (
            <span className={css.sessionWindowToolLine} key={index}>
              <span className={css.sessionWindowToolName}>{tool.label}</span>
              {tool.detail !== '' && <span className={css.sessionWindowToolDetail}>{tool.detail}</span>}
            </span>
          ))}
        </div>
      )}
      <div
        className={css.sessionWindowBody}
        data-dsh-part="session-window-body"
        ref={body}
        onScroll={event => {
          const element = event.currentTarget
          follows.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
        }}
      >
        {state.content.notes.map((entry, index) => (
          <div
            key={index}
            className={entry.kind === 'reasoning' ? css.sessionWindowEntryReasoning : css.sessionWindowEntryAnswer}
          >
            <span className={css.sessionWindowEntryLabel}>{entry.label}</span>
            {entry.text !== '' && (
              <span className={css.sessionWindowEntryText}>
                {highlightText(entry.text, toolNames).map((segment, part) => (
                  segment.kind === 'plain'
                    ? <span key={part}>{segment.text}</span>
                    : (
                      <span
                        key={part}
                        className={segment.kind === 'tool' ? css.sessionWindowToolName : css.sessionWindowKeyword}
                      >
                        {segment.text}
                      </span>
                    )
                ))}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
