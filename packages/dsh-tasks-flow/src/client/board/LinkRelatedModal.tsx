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
 * may be linked — and the Host re-checks the action at submit time. The
 * operator narrows the list with a text needle and with a status and a kind
 * filter; those filters are a view of the list, not a rule about the
 * relation: a filtered-out card is still linkable, and the Host decides.
 *
 * The kind filter opens with a task and a bug ticked. A FEATURE IS NOT TICKED
 * BY DEFAULT, and the operator ticks it when a feature is exactly what the
 * link points at.
 */
import { useMemo, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import {
  DEFAULT_LINK_CANDIDATE_TYPES,
  LINK_CANDIDATE_STATUSES,
  LINK_CANDIDATE_TYPES,
  filterLinkCandidates,
  linkCandidatePool,
} from '../../core/link-candidates.ts'
import { taskTypeOf } from '../../core/task-type.ts'
import type { TaskRecord, TaskStatus, TaskType } from '../../core/tasks.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import css from '../board.module.css'
import { CardNumber } from './CardNumber.tsx'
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
  // The operator's own narrowing of the list: a text needle, the statuses
  // that are on and the kinds that are on. The choice lives in the dialog and
  // dies with it: it is a view of the board, not a board setting.
  const [query, setQuery] = useState('')
  const [statuses, setStatuses] = useState<readonly TaskStatus[]>(() => [...LINK_CANDIDATE_STATUSES])
  const [types, setTypes] = useState<readonly TaskType[]>(() => [...DEFAULT_LINK_CANDIDATE_TYPES])
  const snapshot = controller.getSnapshot()
  const tasks = snapshot.tasks
  // Every other on-board card may be linked: the relation carries information,
  // not power, so the POOL is not narrowed by a kind or by a position in the
  // tree. The filters below narrow the view of that pool, not the relation.
  const pool = useMemo(() => linkCandidatePool(tasks, card), [tasks, card])
  const candidates = useMemo(
    () => filterLinkCandidates(pool, { query, statuses, types }),
    [pool, query, statuses, types],
  )
  /** Turn one status on or off, keeping the board's own order. */
  const toggleStatus = (status: TaskStatus): void => {
    setStatuses(current => LINK_CANDIDATE_STATUSES.filter(entry =>
      entry === status ? !current.includes(entry) : current.includes(entry)))
  }
  /** Turn one kind on or off, keeping the board's own order. */
  const toggleType = (type: TaskType): void => {
    setTypes(current => LINK_CANDIDATE_TYPES.filter(entry =>
      entry === type ? !current.includes(entry) : current.includes(entry)))
  }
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
        {/* The narrowing of the list: a text needle, the statuses and the kinds
            that are on. The filters hide cards from the list; they never
            decide whether a link may be written. The anchors are local
            attributes, not `data-dsh-part` values: the part enum belongs to
            the cross-repository semantic-attribute contract. */}
        <div className={css.pickFilters} data-related-filters="picker">
          <input
            className={`${css.search} ${css.pickSearch}`}
            type="search"
            data-related-filter="search"
            placeholder={t('link.related.search')}
            aria-label={t('link.related.search')}
            value={query}
            onChange={event => { setQuery(event.target.value) }}
          />
          <div className={css.pickFilterRow} data-related-filter="status">
            <span className={css.pickFilterLabel}>{t('link.related.statusFilter')}</span>
            {LINK_CANDIDATE_STATUSES.map(status => {
              const active = statuses.includes(status)
              return (
                <button
                  key={status}
                  type="button"
                  className={css.pickChip}
                  data-related-filter="status-chip"
                  data-status={status}
                  data-active={active ? 'true' : undefined}
                  aria-pressed={active}
                  onClick={() => { toggleStatus(status) }}
                >
                  {t(STATUS_KEY[status])}
                </button>
              )
            })}
          </div>
          <div className={css.pickFilterRow} data-related-filter="type">
            <span className={css.pickFilterLabel}>{t('link.related.typeFilter')}</span>
            {LINK_CANDIDATE_TYPES.map(type => {
              const active = types.includes(type)
              return (
                <button
                  key={type}
                  type="button"
                  className={css.pickChip}
                  data-related-filter="type-chip"
                  data-type={type}
                  data-active={active ? 'true' : undefined}
                  aria-pressed={active}
                  onClick={() => { toggleType(type) }}
                >
                  {t(`type.${type}` as TasksFlowKey)}
                </button>
              )
            })}
          </div>
        </div>
        {pool.length === 0
          ? <p className={css.detailText}>{t('link.related.empty')}</p>
          : candidates.length === 0
            ? <p className={css.detailText}>{t('link.related.noMatch')}</p>
            : (
              <ul className={css.pickList}>
                {candidates.map(task => (
                  <li key={task.id} className={css.pickRow} data-related-candidate={task.id}>
                    <span className={css.pickTitle} data-related-title><CardNumber task={task} />{task.title}</span>
                    <span className={css.pickType}>{t(`type.${taskTypeOf(task)}` as TasksFlowKey)}</span>
                    <span className={css.statusBadge} data-status={task.status}>{t(STATUS_KEY[task.status])}</span>
                    {/* The archived marker: an archived card stays linkable —
                        the Host records a link that points at it — but the
                        operator must see that the card is out of the columns. */}
                    {task.archivedAt !== undefined && (
                      <span className={css.pickArchived} data-related-archived>{t('link.related.archived')}</span>
                    )}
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
