/**
 * The shell of the dialogs the open questions of a card open.
 *
 * The question row of the card offers several actions, and each of them that
 * needs words opens a dialog of its own: the explanation, the session
 * escalation, the comment. They differ in what they ask for, but they are the
 * same kind of surface — a titled dialog above the card that takes the
 * keyboard and closes on Escape — so the shell lives here instead of being
 * written three times.
 *
 * The shell is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { useDialog, type OverlayPhase } from './overlay.tsx'

/** The shell of one question dialog. */
export interface QuestionModalShellProps {
  /** The accessible name of the dialog. */
  ariaLabel: string
  /** The heading of the dialog. */
  title: string
  /** The message of the refusal, when the board refused the write. */
  error?: string
  /** Whether the write is in flight. */
  pending?: boolean
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the dialog; the write is already confirmed when it is called. */
  onClose: () => void
  /** The body of the dialog. */
  children: ReactNode
  /** The actions of the footer; the cancel button is added by the shell. */
  actions: ReactNode
  /**
   * The label of the cancel button; the dialogs that only read and close name
   * it after what the button really does (see `Close window`).
   */
  cancelLabel?: string
}

/**
 * One question dialog.
 * @param props - the title, the body and the actions of the dialog.
 * @returns the portalled dialog.
 */
export function QuestionModalShell({
  ariaLabel,
  title,
  error,
  pending = false,
  phase = 'open',
  onClose,
  children,
  actions,
  cancelLabel,
}: QuestionModalShellProps) {
  const dialog = useDialog<HTMLDivElement>(onClose, phase)
  const body = (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={css.modal}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
      >
        <h2 className={css.modalTitle}>{title}</h2>
        <div className={css.modalBody}>{children}</div>
        {error !== undefined && <p className={css.formError}>{error}</p>}
        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {cancelLabel ?? t('new.cancel')}
          </button>
          {actions}
        </footer>
      </div>
    </div>
  )
  if (typeof document === 'undefined') return body
  return createPortal(body, document.body)
}
