/**
 * Project picker: the board's way to choose which projects the columns show.
 *
 * The picker replaces the old single-project dropdown: every project the Host
 * published is listed with a checkbox and the number of cards it holds, and
 * several of them can be ticked at once, so a board can carry the work of
 * several projects at the same time. The choice is written to the browser, not
 * to the Host: it is the same kind of per-browser view state as the visible
 * columns next to it, and it answers only the browser that made it.
 *
 * The picker owns a *pending* selection: ticking a box changes what will be
 * shown, and only "Apply" commits it. "Cancel" — and Escape — drops the
 * pending selection and leaves the board exactly as it was.
 */
import { useCallback, useState } from 'react'
import { toggleProject, type BoardProject } from './project-selection.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { IconClose } from './icons.tsx'
import { useDialog, type OverlayPhase } from './overlay.tsx'

/** Project-picker overlay props. */
export interface ProjectPickerModalProps {
  /** The projects the Host published. */
  projects: readonly BoardProject[]
  /** The projects currently on screen. */
  selected: readonly string[]
  /** How many cards each project holds right now. */
  counts: Readonly<Record<string, number>>
  /** Commit the pending selection. */
  onApply: (projects: readonly string[]) => void
  /** Drop the pending selection and close. */
  onCancel: () => void
  /** Open the "register a new project" form. */
  onCreateProject?: () => void
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
}

/**
 * The project picker.
 * @param props - the known projects, the shown ones, and the three actions.
 * @returns the picker.
 */
export function ProjectPickerModal({ projects, selected, counts, onApply, onCancel, onCreateProject, phase = 'open' }: ProjectPickerModalProps) {
  const dialog = useDialog<HTMLDivElement>(onCancel, phase)
  // The pending selection: what the board will show once the operator applies
  // it. It starts from the current selection, so reopening the picker shows
  // what is on screen now.
  const [pending, setPending] = useState<string[]>(() => [...selected])
  const toggle = useCallback((projectId: string): void => {
    setPending(current => toggleProject(current, projectId))
  }, [])
  const selectAll = useCallback((): void => {
    setPending(projects.map(project => project.workspaceId))
  }, [projects])
  const apply = useCallback((): void => { onApply(pending) }, [onApply, pending])
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={css.modal}
        role="dialog"
        aria-modal="true"
        aria-label={t('board.projectsTitle')}
        tabIndex={-1}
        data-dsh-part="project-picker-dialog"
      >
        <header className={css.modalHeader}>
          <h2 className={css.modalTitle}>{t('board.projectsTitle')}</h2>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('detail.close')}
            title={t('detail.close')}
            onClick={onCancel}
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className={css.modalBody}>
          <p className={css.fieldHint}>{t('board.projectsHint')}</p>
          {projects.length === 0 ? (
            <p className={css.fieldHint}>{t('board.projectsEmpty')}</p>
          ) : (
            <ul className={css.projectPickerList}>
              {projects.map(project => {
                const ticked = pending.includes(project.workspaceId)
                const count = counts[project.workspaceId] ?? 0
                return (
                  <li key={project.workspaceId} className={css.projectPickerRow}>
                    <label className={css.projectPickerLabel}>
                      <input
                        type="checkbox"
                        checked={ticked}
                        data-dsh-part="project-toggle"
                        data-project={project.workspaceId}
                        aria-label={project.title}
                        onChange={() => { toggle(project.workspaceId) }}
                      />
                      <span className={css.projectPickerName}>{project.title}</span>
                    </label>
                    <span className={css.projectPickerCount}>{t('board.projectsCount', { count: String(count) })}</span>
                  </li>
                )
              })}
            </ul>
          )}
          {projects.length > 1 && (
            <p className={css.fieldHint}>{t('board.projectsLastOne')}</p>
          )}
        </div>

        <footer className={css.modalFooter}>
          {onCreateProject !== undefined && (
            <button type="button" className={css.ghostButton} onClick={onCreateProject}>
              {t('board.projectNew')}
            </button>
          )}
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending.length === projects.length}
            onClick={selectAll}
          >
            {t('board.projectsSelectAll')}
          </button>
          <button type="button" className={css.ghostButton} onClick={onCancel}>
            {t('board.projectsCancel')}
          </button>
          <button type="button" className={css.primaryButton} onClick={apply}>
            {t('board.projectsApply')}
          </button>
        </footer>
      </div>
    </div>
  )
}
