/**
 * The task hint: what a control says about itself in a real floating bubble.
 *
 * The hint is not the native `title` attribute: a native title is a slow
 * browser-owned popup that the desktop client does not paint at all, so a
 * title-only hint stays invisible there. The bubble is portalled to the
 * document body, because the detail panel scrolls and clips its own content.
 *
 * A bubble has a pinned header and a body. The header names what the bubble
 * is about and never moves; the body carries the content. A body that is
 * longer than the bubble scrolls, and a bubble that scrolls takes the
 * pointer: the operator has to be able to reach the scrollbar and to read
 * the whole history. A plain hint (a task description) is a single line, so
 * it stays click-through and closes at once.
 */
import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { markdownToPlainText } from './task-markdown.tsx'
import css from '../board.module.css'

/** The longest description the hint shows. */
export const DESCRIPTION_HINT_MAX_CHARS = 300

/**
 * How long the pointer must rest on the hint's trigger before the bubble
 * opens. A hint that appears under a passing pointer is noise: the delay
 * tells a resting pointer from a moving one.
 */
export const HINT_OPEN_DELAY_MS = 500

/**
 * How long an interactive bubble waits before it closes once the pointer left
 * its trigger. The pointer has to cross the gap between the trigger and the
 * bubble to reach a scrolling body, and a bubble that vanished under the
 * pointer could never be scrolled.
 */
export const HINT_CLOSE_DELAY_MS = 300

/**
 * The description for the hint: plain text, so Markdown markup never reaches
 * the bubble, and cut with an ellipsis when it would run past the hint's
 * length — the full description stays in the detail view.
 * @param description - the task description (Markdown).
 * @returns the text the hint shows, or an empty string when there is none.
 */
export function descriptionHintText(description: string): string {
  const text = markdownToPlainText(description)
  return text.length > DESCRIPTION_HINT_MAX_CHARS ? `${text.slice(0, DESCRIPTION_HINT_MAX_CHARS)}…` : text
}

/** What the bubble shows: a pinned header and a body of lines. */
export interface TaskHintContent {
  /** The pinned header above the body (empty when the hint has none). */
  readonly header: string
  /** The body's lines, oldest first. */
  readonly lines: readonly string[]
}

/**
 * The content of a hint that is one plain line.
 * @param text - the line the hint shows.
 * @returns the hint's content.
 */
export function plainHintContent(text: string): TaskHintContent {
  return { header: '', lines: text === '' ? [] : [text] }
}

/** The hinted element's box on the screen; the hint opens next to it. */
export interface TaskHintAnchor {
  /** The element's left edge in viewport coordinates. */
  left: number
  /** The element's right edge in viewport coordinates. */
  right: number
  /** The element's top edge in viewport coordinates. */
  top: number
  /** The element's bottom edge in viewport coordinates. */
  bottom: number
}

/** Where the hint opens and what it says. */
export interface TaskHintState {
  /** The hinted element's box on the screen. */
  anchor: TaskHintAnchor
  /** The bubble's content. */
  content: TaskHintContent
  /**
   * Whether the bubble takes the pointer. A scrolling body has to be
   * reachable, so such a bubble catches the pointer; a plain one stays
   * click-through and never steals a click from the card under it.
   */
  readonly interactive: boolean
}

/** The bubble's width and the room it keeps from the window's edges. */
const HINT_WIDTH = 320
const HINT_GAP = 8
const HINT_MAX_HEIGHT = 240
/** The height an interactive bubble may take: it shows a history, not a line. */
const INTERACTIVE_HINT_MAX_HEIGHT = 420

/**
 * The hinted element's box in viewport coordinates.
 * @param node - the element the pointer is on.
 * @returns the element's box, ready for the hint's placement.
 */
export function taskAnchorOf(node: Element): TaskHintAnchor {
  const rect = node.getBoundingClientRect()
  return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
}

/**
 * The floating hint bubble. It lives in the document body so the detail
 * panel's scrolling content cannot clip it, and it paints only while it is
 * open.
 * @param props - the hint's state and the handlers of an interactive bubble.
 * @returns the portalled bubble, or nothing while the hint is closed.
 */
export function TaskHint({ hint, onKeepOpen, onClose }: {
  hint: TaskHintState | undefined
  /** The pointer reached the bubble itself: a pending close is dropped. */
  onKeepOpen?: () => void
  /** The pointer left the bubble itself: the bubble closes. */
  onClose?: () => void
}): JSX.Element | null {
  const body = useRef<HTMLDivElement | null>(null)
  const content = hint?.content
  // A live bubble follows its content: the newest lines are the ones the
  // operator is missing, so the body stays scrolled to its end.
  useEffect(() => {
    const node = body.current
    if (node === null) return
    node.scrollTop = node.scrollHeight
  }, [content])
  if (hint === undefined) return null
  if (typeof document === 'undefined') return null
  const viewportWidth = typeof window === 'undefined' ? HINT_WIDTH : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? HINT_MAX_HEIGHT : window.innerHeight
  const left = Math.max(8, Math.min(hint.anchor.left, viewportWidth - HINT_WIDTH - 8))
  const room = hint.interactive ? INTERACTIVE_HINT_MAX_HEIGHT : HINT_MAX_HEIGHT
  const below = hint.anchor.bottom + HINT_GAP + room <= viewportHeight
  // The bubble opens under the element; an element low on the screen opens it
  // above instead, so it never runs past the window.
  const style = below
    ? { left: `${left}px`, top: `${hint.anchor.bottom + HINT_GAP}px` }
    : { left: `${left}px`, bottom: `${Math.max(viewportHeight - hint.anchor.top, 0) + HINT_GAP}px` }
  return createPortal(
    <div
      className={hint.interactive ? `${css.taskHint} ${css.taskHintInteractive}` : css.taskHint}
      role="tooltip"
      style={style}
      onMouseEnter={hint.interactive ? onKeepOpen : undefined}
      onMouseLeave={hint.interactive ? onClose : undefined}
    >
      {hint.content.header !== '' && <div className={css.taskHintHeader}>{hint.content.header}</div>}
      <div className={hint.interactive ? css.taskHintScroll : css.taskHintBody} ref={body}>
        {hint.content.lines.join('\n')}
      </div>
    </div>,
    document.body,
  )
}

/** The hint's trigger: what opens the bubble and how it opens. */
export interface TaskHintTrigger {
  /** The hint's state; hand it to `<TaskHint>`. */
  hint: TaskHintState | undefined
  /** The pointer reached the trigger: the bubble opens after the delay. */
  hover: (node: Element | null) => void
  /** The keyboard reached the trigger: the bubble opens at once. */
  focus: (node: Element | null) => void
  /** The pointer or the focus left the trigger: the bubble closes. */
  leave: () => void
  /** The pointer reached the bubble itself: a pending close is dropped. */
  keepOpen: () => void
  /** The pointer left the bubble itself: the bubble closes at once. */
  close: () => void
}

/** A floating surface of the board: what opens it and how it opens. */
export interface HintSurface<S> {
  /** The open surface (undefined while it is closed). */
  readonly surface: S | undefined
  /** The pointer reached the trigger: the surface opens after the delay. */
  readonly hover: (node: Element | null) => void
  /** The keyboard reached the trigger: the surface opens at once. */
  readonly focus: (node: Element | null) => void
  /** The pointer or the focus left the trigger: the surface closes. */
  readonly leave: () => void
  /** The pointer reached the surface itself: a pending close is dropped. */
  readonly keepOpen: () => void
  /** The pointer left the surface itself: the surface closes at once. */
  readonly close: () => void
}

/** The open surface's own state: where it opened and what it shows. */
interface HintSurfaceState<C, S> {
  /** The trigger's box on the screen. */
  readonly anchor: TaskHintAnchor
  /** The element the surface opened from. */
  readonly node: Element
  /** The content the surface shows at this moment. */
  readonly content: C
  /** The surface's own state, built from the content. */
  readonly value: S
}

/**
 * The life every floating surface of the board shares.
 *
 * A surface opens when the pointer has rested on its trigger, it closes when
 * the pointer leaves it, and an open surface keeps the newest content: a live
 * surface (the session behind the card's session mark) changes under the
 * pointer, and the operator reads it while it changes.
 *
 * The board's small bubble and the wide session window differ in what they
 * look like and where they open — not in when they open. Both take their
 * timing from here, so there is one implementation of "the pointer rests, the
 * surface opens, the pointer leaves, the surface closes".
 *
 * A PINNED surface is the one exception: a pinned surface stays where it is
 * until it is unpinned, so the pointer may go elsewhere while its text is
 * being read.
 * @param content - the content the surface would show.
 * @param build - how the content becomes the surface's own state; undefined
 * means there is nothing to show, so no surface opens.
 * @param options - the delay, the pointer behavior, the pin, the release and
 * the comparison that tells whether the content changed.
 * @returns the surface's state and the handlers its trigger calls.
 */
export function useHintSurface<C, S>(
  content: C,
  build: (anchor: TaskHintAnchor, node: Element, content: C) => S | undefined,
  options: {
    /** How long the pointer must rest before the surface opens. */
    readonly delayMs?: number
    /** Whether the surface takes the pointer and keeps itself open under it. */
    readonly interactive?: boolean
    /** Whether the surface is pinned: it then stays open on its own. */
    readonly pinned?: boolean
    /** The surface closed: the owner may stop what it did for the surface. */
    readonly onClose?: () => void
    /** Whether two contents are the same content (the default: identity). */
    readonly isEqual?: (a: C, b: C) => boolean
  } = {},
): HintSurface<S> {
  const delayMs = options.delayMs ?? HINT_OPEN_DELAY_MS
  const interactive = options.interactive ?? false
  const onClose = options.onClose
  const isEqual = options.isEqual ?? ((a: C, b: C) => Object.is(a, b))
  const [state, setState] = useState<HintSurfaceState<C, S> | undefined>(undefined)
  // The same state in a ref: the effect that follows the content reads it
  // without listing the state in its own dependencies, so a new state does
  // not start the effect over.
  const stateRef = useRef<HintSurfaceState<C, S> | undefined>(undefined)
  stateRef.current = state
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const open = useRef(false)
  // Whether the surface is pinned right now. The pin is read through a ref:
  // the handlers of the trigger keep their identity, and the pin may change
  // while the surface is open.
  const pinned = useRef(options.pinned ?? false)
  pinned.current = options.pinned ?? false
  // The newest content this surface would show. A live surface changes while
  // the pointer rests on the trigger, so it opens with the content of the
  // moment it opens and keeps up with it afterwards.
  const newest = useRef(content)
  newest.current = content
  const buildRef = useRef(build)
  buildRef.current = build

  /** Drop the pending opening, if any. */
  const cancel = useCallback((): void => {
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
  }, [])

  /** Drop the pending closing, if any. */
  const cancelClose = useCallback((): void => {
    if (closer.current === undefined) return
    clearTimeout(closer.current)
    closer.current = undefined
  }, [])

  /**
   * Tell the owner that the surface is gone. The owner may hold something open
   * for the surface's sake (the live session channel), so the release happens
   * even when the surface never opened: a pointer that left the trigger
   * before the delay elapsed still ends the watch.
   */
  const release = useCallback((): void => {
    open.current = false
    setState(undefined)
    onClose?.()
  }, [onClose])

  /** Close the surface and drop the pending opening. */
  const close = useCallback((): void => {
    // A pinned surface stays where it is: the pin is what holds it.
    if (pinned.current) return
    cancel()
    cancelClose()
    release()
  }, [cancel, cancelClose, release])

  /** Close the surface once the pointer had its chance to reach it. */
  const closeSoon = useCallback((): void => {
    cancel()
    // A pinned surface stays where it is, whatever the pointer does.
    if (pinned.current) {
      cancelClose()
      return
    }
    if (!interactive) {
      close()
      return
    }
    if (!open.current) {
      release()
      return
    }
    cancelClose()
    closer.current = setTimeout(() => {
      closer.current = undefined
      release()
    }, HINT_CLOSE_DELAY_MS)
  }, [cancel, cancelClose, close, interactive, release])

  /** Open the surface on the trigger, with the content of this moment. */
  const openOn = useCallback((node: Element): void => {
    const anchor = taskAnchorOf(node)
    const value = buildRef.current(anchor, node, newest.current)
    if (value === undefined) return
    open.current = true
    setState({ anchor, node, content: newest.current, value })
  }, [])

  /** Open the surface on the trigger right away. */
  const focus = useCallback((node: Element | null): void => {
    if (node === null) return
    cancel()
    cancelClose()
    openOn(node)
  }, [cancel, cancelClose, openOn])

  /** Open the surface once the pointer has rested on the trigger. */
  const hover = useCallback((node: Element | null): void => {
    if (node === null) return
    cancel()
    cancelClose()
    timer.current = setTimeout(() => {
      timer.current = undefined
      openOn(node)
    }, delayMs)
  }, [cancel, cancelClose, delayMs, openOn])

  // An open surface follows the content it shows: a live surface changes
  // under the pointer, and the surface is the only place that carries it.
  useEffect(() => {
    const current = stateRef.current
    if (current === undefined) return
    if (isEqual(current.content, content)) return
    const value = buildRef.current(current.anchor, current.node, content)
    // The content says nothing to show any more: the surface has nothing
    // left to say, so it goes away instead of standing empty.
    if (value === undefined) {
      release()
      return
    }
    const next = { ...current, content, value }
    stateRef.current = next
    setState(next)
  }, [content, isEqual, release])

  // A pending opening must not survive the trigger's own unmount.
  useEffect(() => cancel, [cancel])

  return { surface: state?.value, hover, focus, leave: closeSoon, keepOpen: cancelClose, close }
}

/**
 * Whether two hint contents say the same thing. The comparison is by value,
 * not by identity: the content of a live hint is rebuilt on every frame, and
 * an unchanged hint must not repaint.
 * @param a - one content.
 * @param b - another content.
 * @returns whether both contents are the same.
 */
function sameHintContent(a: TaskHintContent, b: TaskHintContent): boolean {
  return a.header === b.header && a.lines.join('\n') === b.lines.join('\n')
}

/**
 * The hint of one task, driven by its own trigger element.
 *
 * The trigger is a small control of its own, not the row around it: a bubble
 * that opens under the whole row would swallow the pointer on the row's own
 * buttons (the run control, the menu). The pointer has to rest on the trigger
 * for half a second before the bubble opens, so a passing pointer leaves
 * nothing behind; the keyboard opens it at once, because a focus is already a
 * deliberate act.
 *
 * The content is read at the moment the bubble opens, not at the moment the
 * pointer arrives: a live hint (the state of the session behind the card's
 * session mark) changes under the pointer, and an open bubble keeps up with
 * it.
 * @param content - the content the bubble shows; empty means no bubble at all.
 * @param options - how the bubble opens and whether it takes the pointer.
 * @returns the hint's state and the handlers the trigger calls.
 */
export function useTaskHint(content: TaskHintContent, options: {
  /** How long the pointer must rest before the bubble opens. */
  readonly delayMs?: number
  /** Whether the bubble takes the pointer and keeps itself open under it. */
  readonly interactive?: boolean
  /** The bubble closed: the owner may stop what it did for the bubble. */
  readonly onClose?: () => void
} = {}): TaskHintTrigger {
  const interactive = options.interactive ?? false
  const surface = useHintSurface(content, (anchor, _node, value) => (
    value.header === '' && value.lines.length === 0
      ? undefined
      : { anchor, content: value, interactive }
  ), { ...options, isEqual: sameHintContent })
  return {
    hint: surface.surface,
    hover: surface.hover,
    focus: surface.focus,
    leave: surface.leave,
    keepOpen: surface.keepOpen,
    close: surface.close,
  }
}
