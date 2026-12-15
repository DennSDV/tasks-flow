/**
 * Clamped markdown body for the detail overlay: a long description or prompt
 * renders behind a few-line clamp with a fade into the dialog surface and an
 * expand toggle, so it no longer pushes the execution settings and the
 * execution history out of view. Content that fits the clamp renders
 * untouched — no toggle, no fade, no extra markup behaviour.
 *
 * Card #292 adds the read-only half of the board's field behaviour: a pointer
 * that rests on the body for a second opens it smoothly to at most 15 rendered
 * lines (or to the real content height when the text is shorter), and taking
 * the pointer away closes it again. The manual toggle keeps its full reveal —
 * the hover open is a preview, not a replacement: content past the cap stays
 * reachable through it, which is what the owning clamp contract settled on
 * (no nested scroll port stealing the wheel).
 */
import { useEffect, useRef, useState } from 'react'
import css from '../board.module.css'
import { t } from '../locales.ts'
import { EXPANDED_LINES, grownHeightPx, HOVER_EXPAND_DELAY_MS } from './field-expand.ts'
import { TaskMarkdown } from './task-markdown.tsx'

/**
 * Clamp height used when the stylesheet is unavailable to the runtime (unit
 * tests). The rendered value lives on `.clampBody[data-clamped='true']` in
 * board.module.css and is read back through getComputedStyle, so the CSS
 * stays the single source of the geometry.
 */
const CLAMP_FALLBACK_PX = 64

/** Read the stylesheet's clamp height for the body, with the test fallback. */
function clampPx(node: HTMLElement): number {
  const declared = Number.parseFloat(getComputedStyle(node).maxHeight)
  return Number.isFinite(declared) ? declared : CLAMP_FALLBACK_PX
}

/** The hover open: the height it reached and whether the text runs past it. */
type HoverOpen = { px: number; truncated: boolean }

export function ClampedMarkdown({ source }: { source: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  // The hover open carries the pixel height it reached (min of content and
  // 15 rendered lines), so the close leg transitions from the same number.
  const [hover, setHover] = useState<HoverOpen | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)

  const stopTimer = (): void => {
    if (timerRef.current !== null) {
      globalThis.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  // A different text starts clamped again; the measure effect re-decides
  // whether the toggle is needed at all, and the hover intent starts over.
  useEffect(() => {
    setExpanded(false)
    setHover(null)
    stopTimer()
  }, [source])

  // A pending hover timer must not outlive the body (a card switch unmounts
  // it while the pointer is still inside).
  useEffect(() => stopTimer, [])

  useEffect(() => {
    const node = bodyRef.current
    if (node === null) return
    const measure = (): void => {
      // While clamped the computed max-height is the clamp; while expanded it
      // is 'none' and the fallback keeps the toggle stable. scrollHeight is
      // the full content height in both states (overflow:hidden does not
      // truncate it), so one comparison covers both.
      setOverflowing(node.scrollHeight > clampPx(node) + 1)
    }
    measure()
    // The overlay width follows the viewport, so a resize can cross the clamp
    // threshold without the text itself changing.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [source, expanded, hover])

  const clamped = overflowing && !expanded && hover === null
  return (
    <>
      <div
        ref={bodyRef}
        className={css.clampBody}
        data-clamped={clamped}
        data-hover={hover === null || expanded ? 'false' : hover.truncated ? 'truncated' : 'full'}
        style={hover === null || expanded ? undefined : { maxHeight: `${hover.px}px` }}
        onPointerEnter={() => {
          // Only an overflowing, not manually opened body takes the hover
          // intent; the manual full reveal is already the taller answer.
          if (!overflowing || expanded || hover !== null || timerRef.current !== null) return
          const node = bodyRef.current
          if (node === null) return
          timerRef.current = globalThis.setTimeout(() => {
            timerRef.current = null
            const current = bodyRef.current
            if (current === null) return
            const target = grownHeightPx(current, EXPANDED_LINES)
            setHover({ px: target, truncated: current.scrollHeight > target })
          }, HOVER_EXPAND_DELAY_MS)
        }}
        onPointerLeave={() => {
          stopTimer()
          setHover(null)
        }}
      >
        <TaskMarkdown source={source} />
      </div>
      {overflowing && (
        <button
          type="button"
          className={`${css.linkButton} ${css.clampToggle}`}
          aria-expanded={expanded}
          onClick={() => {
            setHover(null)
            stopTimer()
            setExpanded(!expanded)
          }}
        >
          {expanded ? t('detail.collapse') : t('detail.expand')}
        </button>
      )}
    </>
  )
}
