/**
 * The number chip: the project number painted in front of a card's title.
 *
 * The number is the ledger's, assigned once at creation — nothing here can
 * edit it. The chip is a plain inline element so every surface it joins keeps
 * its current row height and grid, and it carries `data-card-number` so a
 * skin or a test can anchor on the value itself. A card the ledger never
 * numbered renders nothing: its title stands alone.
 */
import { cardNumberMark } from './card-view.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import css from '../board.module.css'

/** Number chip for one card, rendered inside the title element in front of its text. */
export function CardNumber({ task }: { task: Pick<TaskRecord, 'number'> }) {
  const mark = cardNumberMark(task)
  if (mark === undefined) return null
  return (
    <>
      <span className={css.cardNumber} data-card-number={task.number}>{mark}</span>
      {' '}
    </>
  )
}
