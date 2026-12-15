/**
 * One folded region of the detail panel.
 *
 * It reuses the task form's region contract verbatim — `.formSection`, the
 * chevron drawn from borders, the one-line summary, `data-open`, the
 * `data-dsh-part="form-section"` part the semantic-attribute contract already
 * owns — and adds the two things a panel fold needs that a dialog region does
 * not: an `aria-controls` target and a paired exit leg (`usePresence` keeps the
 * body mounted until the close has run). The panel cannot reach into the form
 * module to extend its copy, so the shape is mirrored here rather than forked
 * into a third disclosure style.
 *
 * The fold lives in its own module because the panel's regions and the run
 * results section are two independent callers: a shared component keeps one
 * disclosure style on the board instead of one per surface.
 *
 * The open state lives inside this component, so folding a region re-renders
 * the region row only: the card around it and the folded body keep their
 * element identity, and React bails out of both subtrees.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import css from '../board.module.css'
import { usePresence } from './overlay.tsx'

/** The status a fold row may wear: the verdict of what it folds. */
export type FoldTone = 'success' | 'error'

export function FoldSection({ title, summary, hint, tone, part = 'form-section', children }: {
  title: string
  /** One-line echo of what the folded region holds, shown while it is closed. */
  summary: string
  /**
   * The whole line, tooltip only. The row drops whatever does not fit, so what
   * the summary had to give up — a rule's cron expression, a one-shot's instant
   * — stays one hover away instead of being lost with the ellipsis.
   */
  hint?: string
  /**
   * Paints the row with the verdict it folds: green for a pass, red for a
   * failure. A fold with no verdict of its own keeps the neutral row, so a
   * waiting state never borrows a color it did not earn.
   */
  tone?: FoldTone
  /**
   * The `data-dsh-part` anchor of the region. It defaults to `form-section`,
   * and a caller whose section already has an anchor in the skins contract
   * passes that one, so folding never moves or drops the anchor.
   */
  part?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const presence = usePresence(open)
  const panelId = useId()
  const headerRef = useRef<HTMLButtonElement | null>(null)
  const fullLine = hint ?? summary
  // Collapsing a region whose body holds the focus hands the focus back to the
  // region row instead of dropping it on the document body.
  const toggle = (): void => {
    if (open) {
      const body = panelId === '' ? null : document.getElementById(panelId)
      if (body !== null && body.contains(document.activeElement)) headerRef.current?.focus()
    }
    setOpen(!open)
  }
  return (
    <section className={css.formSection} data-dsh-part={part} data-open={open ? 'true' : undefined} data-tone={tone}>
      <button
        ref={headerRef}
        type="button"
        className={css.formSectionHeader}
        aria-expanded={open}
        aria-controls={panelId}
        title={fullLine === '' ? undefined : fullLine}
        onClick={toggle}
      >
        <span className={css.formSectionChevron} aria-hidden="true" />
        <span className={css.formSectionTitle}>{title}</span>
        {!open && summary !== '' && <span className={css.formSectionSummary}>{summary}</span>}
      </button>
      {presence.mounted && (
        <div className={css.formSectionBody} id={panelId} data-state={presence.phase}>
          {children}
        </div>
      )}
    </section>
  )
}
