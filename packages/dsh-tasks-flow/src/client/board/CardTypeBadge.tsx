/**
 * The badge that names the kind of a card.
 *
 * One badge for every kind and every place a card is shown: the board tile,
 * the list of the cards a feature owns, and the list of the cards that may be
 * linked under it. The badge says the kind three ways at once — the glyph, the
 * localized word and the shape of the pill — so the kind of a card is read even
 * where the colour cannot be told apart.
 *
 * A card of a kind this build does not know wears the badge of an unknown
 * kind: it is not read as a feature, because it is not one.
 */
import { taskTypeOf, typeKeyOf } from '../../core/task-type.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import css from '../board.module.css'
import { IconCardType } from './icons.tsx'

/** The badge of the kind of a card. */
export function CardTypeBadge({ task, compact = false }: {
  /** The card the badge names. */
  task: TaskRecord
  /** A compact badge carries the glyph alone, without the word. */
  compact?: boolean
}) {
  const kind = taskTypeOf(task)
  return (
    <span className={css.cardTypeBadge} data-dsh-part="card-type" data-type={kind ?? 'unknown'}>
      <IconCardType kind={kind ?? 'unknown'} size={12} />
      {compact ? null : <span className={css.cardTypeLabel}>{t(typeKeyOf(task) as TasksFlowKey)}</span>}
    </span>
  )
}
