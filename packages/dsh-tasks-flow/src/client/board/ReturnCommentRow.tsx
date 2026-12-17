/**
 * One return of a card to work, folded.
 *
 * The comment the operator wrote is the work order of the run that opens, and
 * the card keeps every one of them. Shown in full they take the card away
 * from the operator: a card that was returned three times pushes everything
 * else off the panel, and the reader cannot tell which return a line belongs
 * to.
 *
 * So a return is a ROW: the label of the return ("Return to work 1", "Return to
 * work 2", ...) and the moment it happened. The comment itself stays folded
 * away until the operator asks for it by clicking the row.
 *
 * The row owns its own open state, so every return opens on its own: pressing
 * the return move again adds a row, never a second block under the row that is
 * already open.
 */
import { useState } from 'react'
import type { TaskComment } from '../../core/tasks.ts'
import css from '../board.module.css'
import { t } from '../locales.ts'
import { formatHostTimestamp } from './TaskCard.tsx'

export function ReturnCommentRow({ number, comment, timeZone }: {
  /** The number of this return: the first return of the card is 1. */
  number: number
  /** The comment the operator wrote. */
  comment: TaskComment
  /** The Host time zone the moment of the return is read in. */
  timeZone: string | undefined
}) {
  const [open, setOpen] = useState(false)
  return (
    <li className={css.commentRow} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className={css.commentFold}
        aria-expanded={open}
        onClick={() => { setOpen(!open) }}
      >
        <span className={css.commentFoldChevron} aria-hidden="true" />
        <span className={css.commentFoldTitle}>{t('detail.phase.returnNumber', { n: number })}</span>
        <span className={css.commentMeta}>{formatHostTimestamp(comment.createdAt, timeZone)}</span>
      </button>
      {open && <span className={css.commentText}>{comment.text}</span>}
    </li>
  )
}
