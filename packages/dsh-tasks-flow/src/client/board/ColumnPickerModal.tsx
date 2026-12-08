/**
 * Column picker: the board's way to choose which kanban columns it paints.
 *
 * The board always owns seven columns, but a workflow does not always use them
 * all. The picker is the single place that says which of them are on screen:
 * every column is listed with the number of cards it currently holds, and a
 * checkbox takes it off the board or puts it back. A hidden column is a view
 * choice only — its cards stay in the ledger and are counted here, so nothing
 * can be lost by hiding a column.
 *
 * The choice is written to the browser, not to the Host: it is the same kind
 * of per-browser view state as the per-column density and the source-group
 * folds, and it answers only the browser that made it.
 */
import { useCallback } from 'react'
import { COLUMNS, type TaskStatus } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { IconClose } from './icons.tsx'
import { useDialog, type OverlayPhase } from './overlay.tsx'
import { STATUS_KEY } from './status-key.ts'

/** Column-picker overlay props. */
export interface ColumnPickerModalProps {
  /** The columns currently hidden. */
  hidden: readonly TaskStatus[]
  /** How many cards each column holds right now (the visible board's count). */
  counts: Readonly<Record<TaskStatus, number>>
  /** Show or hide one column. */
  onToggle: (status: TaskStatus) => void
  /** Show every column again. */
  onShowAll: () => void
  /** Close the picker. */
  onClose: () => void
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
}

/**
 * The column picker.
 * @param props - the hidden columns, their card counts, and the two actions.
 * @returns the picker.
 */
export function ColumnPickerModal({ hidden, counts, onToggle, onShowAll, onClose, phase = 'open' }: ColumnPickerModalProps) {
  const dialog = useDialog<HTMLDivElement>(onClose, phase)
  const toggle = useCallback((status: TaskStatus) => { onToggle(status) }, [onToggle])
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={css.modal}
        role="dialog"
        aria-modal="true"
        aria-label={t('board.columnsTitle')}
        tabIndex={-1}
        data-dsh-part="column-picker-dialog"
      >
        <header className={css.modalHeader}>
          <h2 className={css.modalTitle}>{t('board.columnsTitle')}</h2>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('detail.close')}
            title={t('detail.close')}
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className={css.modalBody}>
          <p className={css.fieldHint}>{t('board.columnsHint')}</p>
          <ul className={css.columnPickerList}>
            {COLUMNS.map(column => {
              const shown = !hidden.includes(column.status)
              const count = counts[column.status] ?? 0
              return (
                <li key={column.status} className={css.columnPickerRow}>
                  <label className={css.columnPickerLabel}>
                    <input
                      type="checkbox"
                      checked={shown}
                      data-dsh-part="column-toggle"
                      data-status={column.status}
                      aria-label={t(STATUS_KEY[column.status])}
                      onChange={() => { toggle(column.status) }}
                    />
                    <span className={css.columnPickerName}>{t(STATUS_KEY[column.status])}</span>
                  </label>
                  <span className={css.columnPickerCount}>{t('board.columnsCount', { count: String(count) })}</span>
                </li>
              )
            })}
          </ul>
        </div>

        <footer className={css.modalFooter}>
          <button
            type="button"
            className={css.ghostButton}
            disabled={hidden.length === 0}
            onClick={onShowAll}
          >
            {t('board.columnsShowAll')}
          </button>
          <button type="button" className={css.primaryButton} onClick={onClose}>
            {t('board.columnsDone')}
          </button>
        </footer>
      </div>
    </div>
  )
}
