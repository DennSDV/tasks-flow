/**
 * The window that shows one run's prompt in full.
 *
 * A run result keeps a snapshot of the prompt it was given, and the detail
 * panel only ever shows its first lines: the snapshot can be tens of
 * kilobytes, so the panel shows a preview and the window shows the text.
 *
 * This surface is the seam between the run-results section and the separate
 * card that owns the prompt window: the call site only asks for a prompt and
 * a close, so that card can replace this component with its own window
 * without touching the run-result block.
 */
import { t } from '../locales.ts'
import css from '../board.module.css'
import { useDialog, type OverlayPhase } from './overlay.tsx'

/** Prompt window props. */
export interface PromptWindowProps {
  /** The prompt snapshot to show, verbatim. */
  prompt: string
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  onClose: () => void
}

/** Modal window with the full text of one run's prompt. */
export function PromptWindow({ prompt, phase = 'open', onClose }: PromptWindowProps) {
  const dialog = useDialog<HTMLDivElement>(onClose, phase)
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={`${css.modal} ${css.promptWindow}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('detail.runResults.prompt')}
        tabIndex={-1}
      >
        <h2 className={css.modalTitle}>{t('detail.runResults.prompt')}</h2>
        <pre className={css.promptWindowBody}>{prompt}</pre>
        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {t('config.close')}
          </button>
        </footer>
      </div>
    </div>
  )
}
