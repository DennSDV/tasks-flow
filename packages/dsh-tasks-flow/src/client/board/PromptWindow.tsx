/**
 * The window that shows one run's prompt in full.
 *
 * A run result keeps a snapshot of the prompt it was given, and the detail
 * panel only ever shows its first lines: the snapshot can be tens of
 * kilobytes, so the panel shows a preview and the window shows the text.
 *
 * The window is the board's own modal surface (the same backdrop, the same
 * keyboard and focus contract), so it stacks above the detail panel instead
 * of competing with it: an Escape press closes the window first and the
 * detail panel second.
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
  /** The session the run happened in; when it is known the window offers a way into it. */
  sessionId?: string
  /** Called when the operator asks for the session the run happened in. */
  onOpenSession?: (sessionId: string) => void
  onClose: () => void
}

/** Modal window with the full text of one run's prompt. */
export function PromptWindow({ prompt, phase = 'open', sessionId, onOpenSession, onClose }: PromptWindowProps) {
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
          {sessionId !== undefined && onOpenSession !== undefined && (
            <button
              type="button"
              className={css.ghostButton}
              onClick={() => { onOpenSession(sessionId) }}
            >
              {t('detail.runResults.prompt.openSession')}
            </button>
          )}
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {t('config.close')}
          </button>
        </footer>
      </div>
    </div>
  )
}
