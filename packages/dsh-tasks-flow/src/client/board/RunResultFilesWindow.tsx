/**
 * The window that shows what one run changed.
 *
 * A run result carries the files it touched and the commits it made. Both
 * lists can be long and both are read rarely, so the record in the detail
 * panel shows only their counters and this window carries the lists
 * themselves: the changed paths in one column, the commit ids in the other.
 *
 * The window is the board's own modal surface, so it stacks above the detail
 * panel and takes the keyboard with it (see `overlay.tsx`).
 */
import { t } from '../locales.ts'
import css from '../board.module.css'
import { useDialog, type OverlayPhase } from './overlay.tsx'

/** Files-and-commits window props. */
export interface RunResultFilesWindowProps {
  /** The paths the run changed. */
  files: readonly string[]
  /** The commits the run produced. */
  commits: readonly string[]
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  onClose: () => void
}

/**
 * One list of the window: a titled column of monospaced entries, or a line
 * saying the run left nothing there.
 */
function RunResultFileColumn({
  title,
  empty,
  entries,
  mono,
}: {
  title: string
  empty: string
  entries: readonly string[]
  /** Whether the entries are shown in a monospaced face (paths, commit ids). */
  mono: boolean
}) {
  return (
    <section className={css.runResultFilesColumn}>
      <h3 className={css.runResultFilesTitle}>{title}</h3>
      {entries.length === 0
        ? <p className={css.detailMeta}>{empty}</p>
        : (
          <ul className={css.runResultFilesList}>
            {entries.map((entry, index) => (
              <li key={`${index}-${entry}`} className={mono ? css.runResultFileEntry : undefined}>
                {entry}
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

/** Modal window with the changed files and the commits of one run result. */
export function RunResultFilesWindow({ files, commits, phase = 'open', onClose }: RunResultFilesWindowProps) {
  const dialog = useDialog<HTMLDivElement>(onClose, phase)
  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div
        ref={dialog.attach}
        className={`${css.modal} ${css.runResultFilesWindow}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('detail.runResults.filesWindow')}
        tabIndex={-1}
      >
        <h2 className={css.modalTitle}>{t('detail.runResults.filesWindow')}</h2>
        <div className={css.runResultFilesColumns}>
          <RunResultFileColumn
            title={t('detail.runResults.files')}
            empty={t('detail.runResults.files.empty')}
            entries={files}
            mono
          />
          <RunResultFileColumn
            title={t('detail.runResults.commits')}
            empty={t('detail.runResults.commits.empty')}
            entries={commits}
            mono
          />
        </div>
        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {t('config.close')}
          </button>
        </footer>
      </div>
    </div>
  )
}
