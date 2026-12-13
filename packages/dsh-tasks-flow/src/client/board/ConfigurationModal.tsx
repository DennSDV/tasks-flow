/**
 * The board's configuration window: a modal over the board that shows the
 * board's own configuration and lets the operator change it.
 *
 * The window is a SECOND VIEW of the board's configuration, never a second
 * copy of it: it reads and writes the Host's own configuration document for
 * this plugin (the `tasks-flow` settings namespace), the very document the
 * settings page's plugin card edits. The two surfaces therefore share one
 * source of truth, and a value changed in one is the value the other shows.
 *
 * Why the document and not the browser: the board's configuration decides what
 * the HOST does (whether the board announces itself, how many launches may
 * start at once, the daily token cap, the new-card defaults). A browser-local
 * store would answer only the browser that wrote it — a second tab, another
 * machine, a fresh profile would all run the board differently. The Host's
 * configuration document is the one place that is shared by every client of
 * this plugin and that survives a restart.
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { TasksFlowConfigurationFace, TasksFlowSettingsCardState } from '../TasksFlowSettingsCard.tsx'
import { TasksFlowSettingsBody } from '../TasksFlowSettingsBody.tsx'
import { useTasksFlowModelCatalog } from '../settings-model-catalog.ts'
import { t } from '../locales.ts'
import { useDialog } from './overlay.tsx'
import type { OverlayPhase } from './overlay.tsx'
import css from '../board.module.css'

/**
 * Props of the board's configuration window.
 */
export interface ConfigurationModalProps {
  /** The board's configuration surface (the Host's configuration document). */
  configuration: TasksFlowConfigurationFace
  /** Close the window. */
  onClose: () => void
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
}

/**
 * Read the configuration document's live state.
 *
 * The document's store is the single publisher of the state, so the window
 * re-renders exactly when the document changes — a value the Host accepted, a
 * draft that was written, a write the Host refused.
 * @param configuration - the configuration surface.
 * @returns the live state.
 */
export function useConfigurationState(configuration: TasksFlowConfigurationFace): TasksFlowSettingsCardState {
  return useSyncExternalStore(
    configuration.subscribe.bind(configuration),
    configuration.getSnapshot.bind(configuration),
    configuration.getSnapshot.bind(configuration),
  )
}

/**
 * The board's configuration window.
 *
 * The window is a modal surface like the board's other dialogs: it closes on
 * a backdrop press, on Escape, and on its own close button, and it keeps the
 * focus inside itself while it is open. The configuration itself is the
 * shared body (the same topic list the settings page shows), so a value
 * changed here is written to the Host's configuration document the moment it
 * is picked and after a pause of typing — the same rule the settings card
 * follows, because it is the same document.
 * @param props - the configuration surface, the close action, and the motion phase.
 * @returns the window.
 */
export function ConfigurationModal({ configuration, onClose, phase = 'open' }: ConfigurationModalProps) {
  const state = useConfigurationState(configuration)
  const modelCatalog = useTasksFlowModelCatalog()
  /**
   * Close the window, writing the drafts that are still waiting.
   *
   * A typed value waits for typing to rest before it is written. Closing the
   * window must not drop that draft, so the pending writes are flushed first:
   * the operator's change is stored, not lost with the window. Every closing
   * route (the button, the backdrop, Escape) goes through here, so none of
   * them can lose a draft the others keep.
   */
  const close = useCallback(() => {
    configuration.actions.save()
    onClose()
  }, [configuration, onClose])
  const dialog = useDialog<HTMLDivElement>(close, phase)
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={`${css.modal} ${css.configModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('config.title')}
        tabIndex={-1}
        data-dsh-part="configuration"
      >
        <h2 className={css.modalTitle}>{t('config.title')}</h2>
        <p className={css.configHint}>{t('config.hint')}</p>
        <div className={css.modalBody}>
          <TasksFlowSettingsBody
            t={t}
            state={state}
            actions={configuration.actions}
            modelCatalog={modelCatalog}
            setTestInfraConfig={configuration.setTestInfraConfig}
          />
        </div>
        {!state.writable && (
          <p className={css.formError} role="status">{t('settings.readOnly')}</p>
        )}
        {state.failed && (
          <p className={css.formError} role="status">
            {t('settings.saveFailed')}{state.failedReason ? ` - ${state.failedReason}` : ''}
          </p>
        )}
        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={close}>
            {t('config.close')}
          </button>
        </footer>
      </div>
    </div>
  )
}
