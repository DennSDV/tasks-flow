/**
 * Related-card modal: pick an existing on-board card and link it to the open
 * card as a LOGICALLY RELATED card.
 *
 * The link is INFORMATION ONLY. It says that the two cards belong to the same
 * piece of work (they implement the same functionality, or one is the
 * neighbour of the other), so that a run of the open card may take the other
 * card's functionality and context into account. It grants no power: the
 * linked card is never started, never moved, never re-parented and never
 * given a task of its own because of this link.
 *
 * Therefore the candidate list is wide on purpose — any other on-board card
 * may be linked — and the Host re-checks the action at submit time.
 */
import { useMemo, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import { isRelated } from '../../core/related.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { useDialog, type OverlayPhase } from './overlay.tsx'
import { STATUS_KEY } from './status-key.ts'

/** Related-card overlay props. */
export interface LinkRelatedModalProps {
  controller: BoardController
  /** The card the picked card becomes related to. */
  card: TaskRecord
  onClose: () => void
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
}

/** Related-card overlay. */
export function LinkRelatedModal({ controller, card, onClose, phase = 'open' }: LinkRelatedModalProps) {
  const dialog = useDialog<HTMLDivElement>(onClose, phase)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const snapshot = controller.getSnapshot()
  const tasks = snapshot.tasks
  // Every other on-board card may be linked: the relation carries information,
  // not power, so it is not narrowed by a kind or by a position in the tree.
  const candidates = useMemo(() => tasks.filter(task =>
    task.archivedAt === undefined
    && task.id !== card.id
    && !isRelated(card, task.id)
  ), [tasks, card])
  const link = async (taskId: string): Promise<void> => {
    setPending(true)
    setError(undefined)
    if (await controller.setRelated(card.id, taskId, true)) {
      onClose()
      return
    }
    setPending(false)
    setError(controller.getSnapshot().transportError ?? t('new.required'))
  }
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div ref={dialog.attach} className={css.modal} role="dialog" aria-modal="true" aria-label={t('link.related.title')} tabIndex={-1}>
        <h2 className={css.modalTitle}>{t('link.related.title')}</h2>
        <p className={css.fieldHint}>{t('link.related.hint')}</p>
        {candidates.length === 0
          ? <p className={css.detailText}>{t('link.related.empty')}</p>
          : (
            <ul className={css.pickList}>
              {candidates.map(task => (
                <li key={task.id} className={css.pickRow}>
                  <span className={css.pickTitle}>{task.title}</span>
                  <span className={css.statusBadge} data-status={task.status}>{t(STATUS_KEY[task.status])}</span>
                  <button
                    type="button"
                    className={css.ghostButton}
                    disabled={pending}
                    onClick={() => { void link(task.id) }}
                  >
                    {t('link.related.confirm')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        {error !== undefined && <p className={css.formError}>{error}</p>}
        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>{t('new.cancel')}</button>
        </footer>
      </div>
    </div>
  )
}
