/**
 * Bug card: the board's own card for a bug.
 *
 * A bug is a standalone card with a workflow of its own, so it does not wear
 * the task card's clothes: it names the stage of the bug workflow it is in
 * (reported, triaged, fixing, verifying, resolved, rejected) instead of the
 * task board's column, and it never shows a lineage badge — a bug hangs under
 * nothing and owns nothing.
 *
 * The card is an `article` with one stretched `button`, exactly like the task
 * card: the stretched control is the keyboard and accessibility target, and a
 * click on the card opens the detail view (the card never executes anything).
 */
import { memo, useMemo } from 'react'
import type { TaskRecord } from '../../core/tasks.ts'
import { hasOpenExecution } from '../../core/tasks.ts'
import { bugStageOf } from '../../core/bug-workflow.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import { cardOutcome, cardTimeline, RESULT_KEY, splitTitleKind } from './card-view.ts'
import { formatCardTime, formatHostTimestamp } from './TaskCard.tsx'
import { markdownExcerpt, markdownToPlainText } from './task-markdown.tsx'
import css from '../board.module.css'

function BugCardInner({
  task,
  pending,
  timeZone,
  onClick,
  compact = false,
}: {
  task: TaskRecord
  pending: boolean
  timeZone?: string
  onClick: () => void
  /** Single-line density used by long settled columns. */
  compact?: boolean
}) {
  const runs = task.executions.length
  const summary = useMemo(() => markdownToPlainText(task.title) || task.title, [task.title])
  const title = useMemo(() => splitTitleKind(summary), [summary])
  const excerpt = useMemo(() => (compact ? '' : markdownExcerpt(task.description)), [task.description, compact])
  const archived = task.archivedAt !== undefined
  const busy = hasOpenExecution(task)
  const outcome = cardOutcome(task, archived)
  const latest = outcome.latest
  const timeline = cardTimeline(task, archived)
  const resultText = latest?.result !== undefined ? t(RESULT_KEY[latest.result]) : ''
  const stage = bugStageOf(task.status)

  const ariaLabel = [
    t('type.bug'),
    title.kind === undefined ? title.text : `${title.kind}: ${title.text}`,
    !archived && pending ? t('board.pending') : '',
    !archived && busy ? t('detail.result.running') : '',
    !archived && !busy && resultText !== '' ? resultText : '',
  ].filter(Boolean).join(' · ')
  const tooltip = [
    summary,
    t(timeline.key, { time: formatHostTimestamp(timeline.at, timeZone) }),
  ].filter(Boolean).join('\n')

  return (
    <article
      className={css.bugCard}
      data-status={archived ? 'archived' : task.status}
      data-tone={outcome.tone}
      data-compact={compact || undefined}
      data-dsh-part="bug-card"
      data-pending={pending || undefined}
      title={tooltip}
      onClick={event => {
        const target = event.target as Element
        if (target.closest('a, button:not([data-dsh-part="card-open"])') !== null) return
        onClick()
      }}
    >
      <button type="button" className={css.cardOpen} data-dsh-part="card-open" aria-label={ariaLabel} />
      <span className={css.cardTitleRow}>
        <span className={css.bugBadge} data-dsh-part="bug-badge">{t('type.bug')}</span>
        <span className={css.bugStage} data-dsh-part="bug-stage" data-stage={stage}>
          {t(`bug.stage.${stage}` as TasksFlowKey)}
        </span>
      </span>
      <span className={css.cardTitle} data-dsh-part="card-title">{title.text}</span>
      {!compact && excerpt !== '' && (
        <span className={css.cardExcerpt} data-dsh-part="card-excerpt">{excerpt}</span>
      )}
      <span className={css.cardMeta}>
        <span className={css.cardTime} data-dsh-part="card-time">
          {t(timeline.key, { time: formatCardTime(timeline.at, timeZone) })}
        </span>
      </span>
      {!compact && (
        <span className={css.cardStatus}>
          <span className={css.cardStatusText}>
            {!archived && pending && <span className={css.cardRunningLabel}>{t('board.pending')}…</span>}
            {!archived && busy && (
              <span className={css.cardRunningLabel}>{t('detail.result.running')}…</span>
            )}
            {latest !== undefined && (
              <span className={css.cardRun} data-dsh-part="card-run" data-result={archived ? undefined : latest.result}>
                {resultText !== '' && <span className={css.cardResult} data-result={latest.result}>{resultText}</span>}
                <span className={css.cardRuns}>{runs} {t('board.runs')}</span>
              </span>
            )}
          </span>
        </span>
      )}
    </article>
  )
}

/** Memoized bug card: re-renders only when the card's own task record changes. */
export const BugCard = memo(BugCardInner)
