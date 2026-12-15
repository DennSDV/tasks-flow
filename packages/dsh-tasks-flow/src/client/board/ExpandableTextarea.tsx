/**
 * The editable text field of a card (card #292): it keeps the given collapsed
 * rows, opens smoothly to at most 15 rendered lines (or its real content
 * height when the text is shorter) when the user puts the focus into it, and
 * closes back when the focus leaves. The height is written straight to the
 * element (the component owns it only while a focus cycle runs; after the
 * close leg finishes animating the rows attribute governs the resting layout
 * again), so the open starts from the height the browser just rendered and the
 * transition never races a batched render. Every multi-line field of every
 * card kind routes through this one component, which is what makes the
 * board's expand behaviour uniform.
 */
import { useEffect, useRef, type TextareaHTMLAttributes } from 'react'
import css from '../board.module.css'
import { EXPANDED_LINES, EXPAND_TRANSITION_MS, grownHeightPx, heightForLines } from './field-expand.ts'

export function ExpandableTextarea({
  rows = 2,
  className,
  onFocus,
  onBlur,
  onInput,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const timerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  const frameRef = useRef(0)

  // Neither a pending frame nor a pending unpin may survive the component.
  useEffect(() => () => {
    cancelAnimationFrame(frameRef.current)
    if (timerRef.current !== null) globalThis.clearTimeout(timerRef.current)
  }, [])

  return (
    <textarea
      {...rest}
      rows={rows}
      className={`${className ?? ''} ${css.expandableField}`.trim()}
      onFocus={event => {
        const el = event.currentTarget
        if (timerRef.current !== null) {
          globalThis.clearTimeout(timerRef.current)
          timerRef.current = null
        }
        cancelAnimationFrame(frameRef.current)
        // Pin the resting height first and force a reflow, then open on the
        // next frame — the browser starts the transition from a real rendered
        // number, so the leg is smooth whatever the rows attribute gave to.
        const resting = el.offsetHeight > 0 ? el.offsetHeight : heightForLines(el, rows)
        el.style.height = `${resting}px`
        void el.offsetHeight
        frameRef.current = requestAnimationFrame(() => {
          el.style.height = `${grownHeightPx(el, EXPANDED_LINES)}px`
        })
        onFocus?.(event)
      }}
      onInput={event => {
        // Follow the text while it is being written, up to the same cap; the
        // height is pinned only during a focus cycle, so null means idle.
        const el = event.currentTarget
        if (el.style.height !== '') el.style.height = `${grownHeightPx(el, EXPANDED_LINES)}px`
        onInput?.(event)
      }}
      onBlur={event => {
        const el = event.currentTarget
        cancelAnimationFrame(frameRef.current)
        el.style.height = `${heightForLines(el, rows)}px`
        // Let the closing leg animate, then hand the height back to the rows
        // attribute so later restyles keep their effect.
        if (timerRef.current !== null) globalThis.clearTimeout(timerRef.current)
        timerRef.current = globalThis.setTimeout(() => {
          timerRef.current = null
          el.style.height = ''
        }, EXPAND_TRANSITION_MS + 40)
        onBlur?.(event)
      }}
    />
  )
}
