/**
 * The task hint: the description of a task in a real floating bubble.
 *
 * The hint is not the native `title` attribute: a native title is a slow
 * browser-owned popup that the desktop client does not paint at all, so a
 * title-only hint stays invisible there — the tag manager's own rule rides on
 * a CSS bubble for the same reason. The bubble is portalled to the document
 * body, because the detail panel scrolls and clips its own content.
 *
 * The bubble opens from its own trigger element and only after the pointer
 * has rested on it, so it never covers the row it belongs to.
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

/** The hinted element's box on the screen; the hint opens next to it. */
export interface TaskHintAnchor {
  /** The element's left edge in viewport coordinates. */
  left: number
  /** The element's top edge in viewport coordinates. */
  top: number
  /** The element's bottom edge in viewport coordinates. */
  bottom: number
}

/** Where the hint opens and what it says. */
export interface TaskHintState {
  /** The hinted element's box on the screen. */
  anchor: TaskHintAnchor
  /** The hint's plain-text content. */
  text: string
}

/** The bubble's width and the room it keeps from the window's edges. */
const HINT_WIDTH = 320
const HINT_GAP = 8
const HINT_MAX_HEIGHT = 240

/**
 * The hinted element's box in viewport coordinates.
 * @param node - the element the pointer is on.
 * @returns the element's box, ready for the hint's placement.
 */
export function taskAnchorOf(node: Element): TaskHintAnchor {
  const rect = node.getBoundingClientRect()
  return { left: rect.left, top: rect.top, bottom: rect.bottom }
}

/**
 * The floating hint bubble. It lives in the document body so the detail
 * panel's scrolling content cannot clip it, and it paints only while it is
 * open.
 * @param props - the hint's state; without it the bubble stays closed.
 * @returns the portalled bubble, or nothing while the hint is closed.
 */
export function TaskHint({ hint }: { hint: TaskHintState | undefined }): JSX.Element | null {
  if (hint === undefined) return null
  if (typeof document === 'undefined') return null
  const viewportWidth = typeof window === 'undefined' ? HINT_WIDTH : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? HINT_MAX_HEIGHT : window.innerHeight
  const left = Math.max(8, Math.min(hint.anchor.left, viewportWidth - HINT_WIDTH - 8))
  const below = hint.anchor.bottom + HINT_GAP + HINT_MAX_HEIGHT <= viewportHeight
  // The bubble opens under the element; an element low on the screen opens it
  // above instead, so it never runs past the window.
  const style = below
    ? { left: `${left}px`, top: `${hint.anchor.bottom + HINT_GAP}px` }
    : { left: `${left}px`, bottom: `${Math.max(viewportHeight - hint.anchor.top, 0) + HINT_GAP}px` }
  return createPortal(
    <div
      className={css.taskHint}
      role="tooltip"
      style={style}
    >
      {hint.text}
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
 * The text is read at the moment the bubble opens, not at the moment the
 * pointer arrives: a live hint (the state of the session behind the card's
 * session mark) changes under the pointer, and an open bubble keeps up with
 * it.
 * @param text - the description the bubble shows; empty means no bubble at all.
 * @param delayMs - how long the pointer must rest before the bubble opens.
 * @returns the hint's state and the handlers the trigger calls.
 */
export function useTaskHint(text: string, delayMs: number = HINT_OPEN_DELAY_MS): TaskHintTrigger {
  const [hint, setHint] = useState<TaskHintState | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The newest text this trigger would show. A live hint (the session state
  // behind the session mark) changes while the pointer rests on the trigger,
  // so the bubble opens with the text of the moment it opens and keeps up with
  // it afterwards.
  const newest = useRef(text)
  newest.current = text

  /** Drop the pending opening, if any. */
  const cancel = useCallback((): void => {
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
  }, [])

  /** Close the bubble and drop the pending opening. */
  const leave = useCallback((): void => {
    cancel()
    setHint(undefined)
  }, [cancel])

  /** Open the bubble on the trigger right away. */
  const focus = useCallback((node: Element | null): void => {
    if (node === null) return
    const value = newest.current
    if (value === '') return
    cancel()
    setHint({ anchor: taskAnchorOf(node), text: value })
  }, [cancel])

  /** Open the bubble once the pointer has rested on the trigger. */
  const hover = useCallback((node: Element | null): void => {
    if (node === null) return
    cancel()
    timer.current = setTimeout(() => {
      timer.current = undefined
      const value = newest.current
      if (value === '') return
      setHint({ anchor: taskAnchorOf(node), text: value })
    }, delayMs)
  }, [cancel, delayMs])

  // An open bubble follows the text it shows: a live hint changes under the
  // pointer, and the bubble is the only surface that carries that change.
  useEffect(() => {
    setHint(current => current === undefined || current.text === text ? current : { ...current, text })
  }, [text])

  // A pending opening must not survive the trigger's own unmount.
  useEffect(() => cancel, [cancel])

  return { hint, hover, focus, leave }
}
