/**
 * Task card: the board's column item. The stretched open control opens the
 * task detail — it never executes anything directly (detail holds the Run
 * button).
 *
 * The card is an `article` with one stretched `button` rather than a button
 * itself: interactive content inside a button is invalid HTML, and the card
 * carries its own quick actions (open the execution session, a provider's
 * link such as the tracker issue). The article owns the pointer click and
 * ignores clicks that land on a quick action; the stretched open button is the
 * keyboard and accessibility target, and its click bubbles into the same
 * handler, so the detail opens exactly once either way.
 *
 * Memoized: the card re-renders only when its own task record changes, so a
 * status/filter update on one card (or scrolling) never re-renders every
 * card on the board. The per-card callbacks are built with a stable task
 * reference by the board, so the memo boundary is effective.
 */
import { memo, useCallback, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import type { TaskRecord } from '../../core/tasks.ts'
import { executionLabel, hasOpenExecution, tagTone } from '../../core/tasks.ts'
import { questionBreakdown } from '../../core/card-results.ts'
import { reviewVerdictOf } from '../../core/card-phase.ts'
import { reviewIsLive } from '../../core/review-verdict.ts'
import { taskTypeOf, typeKeyOf } from '../../core/task-type.ts'
import { isolationRequired } from '../../core/card-kind.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import { useTasksFlowSeats } from '../seats.tsx'
import { cardLabels, cardOutcome, cardNumberTitle, cardTimeline, MERGE_STATUS_KEY, RESULT_KEY, splitTitleKind } from './card-view.ts'
import { settledMarkCount } from './question-summary.ts'
import { CardNumber } from './CardNumber.tsx'
import { dropEdgeOf, type DropEdge } from './column-order.ts'
import { IconBranch, IconCardType, IconClock, IconSession } from './icons.tsx'
import css from '../board.module.css'
import { markdownExcerpt, markdownToPlainText } from './task-markdown.tsx'
import { useSessionLiveSource, useSessionLiveState, type SessionLiveState } from './session-live.tsx'
import {
  SessionWindow,
  useSessionWindow,
  type SessionWindowContent,
  type SessionWindowEntry,
  type SessionToolCall,
} from './session-window.tsx'
import { TaskHint, useTaskHint, type TaskHintContent } from './task-hint.tsx'

/**
 * Built formatters, keyed by time zone ('' = the browser's own). Constructing
 * an Intl.DateTimeFormat is orders of magnitude more expensive than formatting
 * with one, and the board renders dozens of timestamps per SSE frame; the
 * cached formatter keeps that cost off the render path.
 */
const HOST_TIMESTAMP_FORMATS = new Map<string, Intl.DateTimeFormat>()

/**
 * The content of a window that has nothing to show. A card whose session is
 * not watched (or whose card does not wait in the working column) hands this
 * content to the window, and an empty content opens no window at all.
 */
const EMPTY_WINDOW_CONTENT: SessionWindowContent = { header: '', status: '', tools: [], notes: [] }

function hostTimestampFormat(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? ''
  const cached = HOST_TIMESTAMP_FORMATS.get(key)
  if (cached !== undefined) return cached
  const format = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    ...(timeZone === undefined ? {} : { timeZone }),
  })
  HOST_TIMESTAMP_FORMATS.set(key, format)
  return format
}

/** Compact relative/absolute time label. */
export function formatHostTimestamp(ms: number, timeZone?: string): string {
  try {
    return hostTimestampFormat(timeZone).format(new Date(ms))
  } catch {
    // An unsupported time-zone id throws on construction: never cache it, and
    // fall back to the ISO instant for this call.
    return new Date(ms).toISOString()
  }
}

export function formatTime(ms: number, timeZone?: string): string {
  const date = new Date(ms)
  const now = Date.now()
  const minutes = Math.floor((now - ms) / 60000)
  if (minutes < 1) return t('time.justNow')
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  if (timeZone !== undefined) return formatHostTimestamp(ms, timeZone)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Cached YYYY-MM-DD formatters, keyed by time zone ('' = the browser's own). */
const CARD_DATE_FORMATS = new Map<string, Intl.DateTimeFormat>()

/**
 * Card time label: relative within a day, otherwise the calendar date read in
 * the Host time zone (the same zone the tooltip and the detail view use), so a
 * card never shows a browser-local date beside a Host-zone tooltip.
 * @param ms - the instant.
 * @param timeZone - Host IANA zone; absent uses the browser zone.
 * @param now - the current instant.
 */
export function formatCardTime(ms: number, timeZone?: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - ms) / 60000)
  if (minutes < 1) return t('time.justNow')
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  const key = timeZone ?? ''
  try {
    let format = CARD_DATE_FORMATS.get(key)
    if (format === undefined) {
      format = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) })
      CARD_DATE_FORMATS.set(key, format)
    }
    return format.format(new Date(ms))
  } catch {
    // An unsupported zone id: never cached; fall back to the UTC calendar date.
    return new Date(ms).toISOString().slice(0, 10)
  }
}

/**
 * What the session does right now, in one line.
 *
 * The line is read from the live state alone, so the same words say the same
 * thing in the window of a running card and in the plain hint of a card that
 * waits somewhere else.
 * @param state - the session's live state.
 * @param timeZone - Host IANA zone; absent uses the browser zone.
 * @returns the status line.
 */
export function sessionStatusText(state: SessionLiveState, timeZone?: string): string {
  let status: string
  if (state.status === 'connecting') status = t('card.sessionHint.connecting')
  else if (state.status === 'writing') status = t('card.sessionHint.writing')
  else if (state.status === 'tool') status = t('card.sessionHint.tool', { name: state.tool })
  else if (state.status === 'offline') status = t('card.sessionHint.offline')
  else if (state.updatedAt > 0) status = t('card.sessionHint.idle', { time: formatHostTimestamp(state.updatedAt, timeZone) })
  else status = t('card.sessionHint.quiet')
  return status
}

/**
 * The content of the session window: the session's name in the pinned header,
 * what the session does right now under it, and the session's own text.
 *
 * The text is split in two: the tool calls stand above, one line each (the
 * tool and what it called), and the model's own text — the reasoning and the
 * answer — stands below them.
 *
 * The window has room for the whole text, so nothing is cut here: the answer
 * the session writes right now is taken from the live text, which carries
 * every word of it, and the older blocks come from the session's history.
 * @param state - the session's live state.
 * @param sessionId - the watched session.
 * @param timeZone - Host IANA zone; absent uses the browser zone.
 * @returns the window's content.
 */
export function sessionWindowContent(state: SessionLiveState, sessionId: string, timeZone?: string): SessionWindowContent {
  const header = t('card.sessionHint.title', { id: sessionId })
  const status = sessionStatusText(state, timeZone)
  // The session's text: what it reasoned about, which tools it called and
  // what it answered. A window that showed only the current status forgot
  // everything the session did a moment ago.
  const tools: SessionToolCall[] = []
  const notes: SessionWindowEntry[] = []
  let newestAnswer = -1
  for (const line of state.history) {
    const text = line.text.trim()
    if (text === '') continue
    if (line.kind === 'tool') {
      // A tool line names the tool in its label, so it does not repeat the
      // name as its own text; it shows instead what the call was about — the
      // file that was read, the pattern that was searched, the command that
      // ran.
      tools.push({
        label: t('card.sessionHint.toolLine', { name: text }),
        name: text,
        detail: line.detail ?? '',
      })
      continue
    }
    const label = line.kind === 'reasoning' ? t('card.sessionHint.reasoning') : t('card.sessionHint.answer')
    if (line.kind === 'answer') newestAnswer = notes.length
    notes.push({ kind: line.kind, label, text })
  }
  // The newest answer is shown whole: the live text carries every word of the
  // answer the session writes now, while the history keeps a bounded copy of
  // the older blocks.
  if (newestAnswer >= 0 && state.text.trim() !== '') {
    notes[newestAnswer] = { ...notes[newestAnswer], text: state.text.trim() }
  }
  return { header, status, tools, notes }
}

function TaskCardInner({
  task,
  pending,
  timeZone,
  onClick,
  onOpenSession,
  compact = false,
  subtaskCount = 0,
  subtasksTodo = 0,
  subtasksDone = 0,
  subtasksRunning = 0,
  unread = false,
  onDragStartCard,
  onDragEndCard,
  onDragOverCard,
  onDropCard,
}: {
  task: TaskRecord
  pending: boolean
  timeZone?: string
  onClick: () => void
  /** Open an execution session; absent renders the session mark inert. */
  onOpenSession?: (sessionId: string) => void
  /** Single-line density used by long settled columns. */
  compact?: boolean
  /** Direct subtasks of this card, shown as a badge (0 hides it). */
  subtaskCount?: number
  /** Direct subtasks still waiting, for the roll-up badge. */
  subtasksTodo?: number
  /** Direct subtasks already settled as done, for the roll-up badge. */
  subtasksDone?: number
  /** Direct subtasks currently running, for the roll-up badge. */
  subtasksRunning?: number
  /**
   * The card settled and the operator has not opened it yet: the card wears
   * the mark of a result nobody read.
   */
  unread?: boolean
  /** The drag started on this card; the board remembers which card is dragged. */
  onDragStartCard?: (taskId: string) => void
  /** The drag ended; the board forgets the dragged card. */
  onDragEndCard?: () => void
  /**
   * A drag hovers this card: the board answers whether the drop may land
   * here (the card it drags may not share this card's list).
   */
  onDragOverCard?: (taskId: string) => boolean
  /** The drag was released on this card: the board performs the drop. */
  onDropCard?: (taskId: string, edge: DropEdge) => boolean
}) {
  const { cardDecoration } = useTasksFlowSeats()
  // Where a dropped card would land relative to this one. The board owns the
  // decision (it knows which cards share this card's list), so the card only
  // paints the answer it is given.
  const [dropEdge, setDropEdge] = useState<DropEdge | undefined>(undefined)
  const runs = task.executions.length
  const summary = useMemo(() => markdownToPlainText(task.title) || task.title, [task.title])
  const title = useMemo(() => splitTitleKind(summary), [summary])
  const excerpt = useMemo(() => (compact ? '' : markdownExcerpt(task.description)), [task.description, compact])
  const archived = task.archivedAt !== undefined
  // The lock is an open execution, not the column: a card parked in 'running'
  // by hand stays draggable, and an executing card never is.
  const busy = hasOpenExecution(task)
  const isDraggable = !archived && !busy && !pending
  const outcome = cardOutcome(task, archived)
  const latest = outcome.latest
  const timeline = cardTimeline(task, archived)
  const resultText = latest?.result !== undefined ? t(RESULT_KEY[latest.result]) : ''
  // A card under a LIVE automatic review has a session at work on it too: the
  // reviewer. Its verdict names the session, and while that round is open the
  // reviewer — not the old work run — is the session the card is about.
  const review = reviewVerdictOf(task)
  const liveReview = review !== undefined && reviewIsLive(review.status) ? review.sessionId : undefined
  const sessionId = liveReview ?? latest?.sessionId
  // The session mark says nothing about what its session does right now, so a
  // pointer resting on it opens a hint that follows that session live. The
  // session is watched only while the pointer rests there: an unwatched card
  // holds no channel.
  const sessionSource = useSessionLiveSource()
  const [sessionWatched, setSessionWatched] = useState(false)
  const sessionLive = useSessionLiveState(sessionSource, sessionId, sessionWatched)
  // The big window is the surface of a card that is AT WORK: it is the only
  // place where the session's text can be read while it is being written. A
  // card under a live review is at work in exactly this sense — the reviewer's
  // session is writing, tool by tool, and the window is what proves it is
  // alive and not going in circles. A card that waits somewhere else — the
  // queue, a settled column — gets the plain hint instead: a glance at what
  // its session is doing, and a click that opens the session itself.
  const inProgress = task.status === 'running' || liveReview !== undefined
  // The window of the session: a pinned header with the session's name, a
  // status line and the session's own text. The text makes the window long,
  // so the window takes the pointer — and the session stays watched while the
  // window is open, so the text is still there when the operator scrolls it.
  const sessionText = useMemo(
    () => sessionId === undefined
      ? EMPTY_WINDOW_CONTENT
      : sessionWindowContent(sessionLive, sessionId, timeZone),
    [sessionLive, sessionId, timeZone],
  )
  // Whether the window is pinned: a pinned window stays where it is until the
  // operator unpins it, so a transcript worth reading can be read while the
  // pointer goes elsewhere.
  const [sessionPinned, setSessionPinned] = useState(false)
  const releaseWindow = useCallback((): void => {
    setSessionPinned(false)
    if (inProgress) setSessionWatched(false)
  }, [inProgress])
  const releaseHint = useCallback((): void => {
    if (!inProgress) setSessionWatched(false)
  }, [inProgress])
  const sessionWindow = useSessionWindow(inProgress ? sessionText : EMPTY_WINDOW_CONTENT, {
    interactive: true,
    pinned: sessionPinned,
    onClose: releaseWindow,
  })
  // The plain hint of a card that waits somewhere else: one line about what
  // its session is doing right now.
  const hintText = useMemo(
    () => inProgress ? '' : sessionStatusText(sessionLive, timeZone),
    [inProgress, sessionLive, timeZone],
  )
  const hintContent = useMemo((): TaskHintContent => (
    hintText === '' ? { header: '', lines: [] } : {
      header: sessionId === undefined ? '' : t('card.sessionHint.title', { id: sessionId }),
      lines: [hintText],
    }
  ), [hintText, sessionId])
  const sessionHint = useTaskHint(hintContent, {
    onClose: releaseHint,
  })
  const tagNames = (task.tags ?? []).map(tag => tag.name)
  // Computed marks: the card says what it waits for, without storing a field
  // that could drift away from the state it names.
  const labels = cardLabels(task)
  // The questions the card's runs left for a person, split by the state each
  // one stands in. Read off the card's own list, so the tile can never disagree
  // with the list the detail view shows.
  const questions = questionBreakdown(task)
  // The stamp of the settled questions counts only the ones a person took a
  // position on: a card that closed its questions as trivia, or handed them to a
  // session with an instruction alone, carries no stamp — nothing of a human is
  // on those questions, and the tile does not claim it is.
  const settledMark = settledMarkCount(task)

  // The kind of the card, stated on the card itself: a feature owns a list of
  // tasks, a task is its leaf, a defect stands on its own, a research card
  // answers a question and an experiment tries something out. Every kind wears
  // the same badge, and the badge says the kind three ways at once: the glyph,
  // the word and the shape of the pill.
  //
  // A card of a kind this build does not know is badged as such: it is not
  // read as a feature, because it is not one.
  const cardKind = taskTypeOf(task)
  const typeWord = t(typeKeyOf(task) as TasksFlowKey)
  // The isolation the card runs in. The request field of the card decides it,
  // not the record of a past run: a card whose box is ticked runs isolated
  // from now on, whether or not a run has happened yet. A card of a kind that
  // demands isolation always runs isolated.
  const isolated = task.isolationMode === 'worktree' || isolationRequired(cardKind)
  const typeBadge = (
    <span className={css.cardTypeBadge} data-dsh-part="card-type" data-type={cardKind ?? 'unknown'}>
      <IconCardType kind={cardKind ?? 'unknown'} size={12} />
      {compact ? null : <span className={css.cardTypeLabel}>{typeWord}</span>}
    </span>
  )
  // The mark of an isolated card. It carries no colour of the kind: the kind
  // is already spoken for by the badge, and two colours on one card would
  // mix. It differs by its shape instead — the branch — and the dashed frame
  // of the card says the same thing.
  //
  // The tooltip names the branch and the outcome of the last merge when a
  // run has already happened: the mark is drawn from the request of the card,
  // but the record of the last run is a fact worth reading too.
  const isolationTip = [
    t('card.isolationHint'),
    task.isolation === undefined
      ? ''
      : `${t('detail.merge.branch')}: ${task.isolation.branch} · ${t('detail.merge.status')}: ${t(MERGE_STATUS_KEY[task.isolation.merge.status])}`,
  ].filter(part => part !== '').join(' · ')
  const isolationMark = isolated && (
    <span className={css.cardIsolation} data-dsh-part="card-isolation" title={isolationTip}>
      <IconBranch size={12} />
      {compact ? null : <span className={css.cardIsolationLabel}>{t('card.isolation')}</span>}
    </span>
  )

  // The project number fronts every title the card exposes: the chip in the
  // title row, the accessibility name and the tooltip all lead with it.
  const ariaLabel = [
    cardNumberTitle(task, title.kind === undefined ? summary : `${title.kind}: ${title.text}`),
    typeWord,
    isolated ? t('card.isolationLabel') : '',
    !archived && pending ? t('board.pending') : '',
    !archived && busy ? t('detail.result.running') : '',
    !archived && !busy && resultText !== '' ? resultText : '',
    outcome.declared ? t('card.declared') : '',
    unread ? t('card.unread') : '',
    subtasksRunning > 0 ? t('card.subtasksRunning', { count: String(subtasksRunning) }) : '',
    questions.open > 0
      ? t('card.questions', { count: String(questions.open) })
      : settledMark > 0 ? t('card.questions.settled', { count: String(settledMark) }) : '',
    ...labels.map(label => t(label.hint)),
    tagNames.length > 0 ? t('card.tagsLabel', { tags: tagNames.join(', ') }) : '',
  ].filter(Boolean).join(' · ')
  // The tooltip names what the clamped surface cannot show — the full title and
  // the absolute instant. The description is not part of it: a native title
  // paints one block of text, so a long description would swallow the lines
  // above it, and the description has its own surface — the hover bubble of
  // the task row in the card's own list.
  const tooltip = [
    cardNumberTitle(task, summary),
    timeline.key === undefined ? '' : t(timeline.key, { time: formatHostTimestamp(timeline.at, timeZone) }),
    outcome.declared ? t('card.declaredHint') : '',
    unread ? t('card.unreadHint') : '',
  ].filter(Boolean).join('\n')

  // The status rail is one reserved row in every state: a label while a run is
  // in flight, the settled result badge beside the run count, and the spinner
  // box that is the same size whether or not it holds a spinner. Nothing here
  // can add or remove a row, so a state change cannot resize the card.
  const runningLabel = !archived && latest !== undefined && executionLabel(latest) === 'running'
    ? (latest.ownResult === undefined ? t('detail.result.running') : t('detail.subtasks.waiting'))
    : ''
  // Archived cards settle outside the board's judgement, so they keep the plain
  // text result instead of a badge that would paint a tone they do not own.
  const settledResult = archived ? undefined : latest?.result
  const resultPrefix = settledResult === undefined && !busy && resultText !== '' ? `${resultText} · ` : ''
  const runLine = latest === undefined ? undefined : (
    <span
      className={css.cardRun}
      data-dsh-part="card-run"
      data-result={settledResult}
      data-declared={outcome.declared || undefined}
      title={outcome.declared ? t('card.declaredHint') : undefined}
    >
      {settledResult !== undefined && (
        <span className={css.cardResult} data-result={settledResult}>{resultText}</span>
      )}
      <span className={css.cardRuns}>
        {resultPrefix}{runs} {t('board.runs')}
        {outcome.declared ? ` · ${t('card.declared')}` : ''}
      </span>
    </span>
  )
  // The session mark says nothing about what its session does right now, so a
  // pointer resting on it opens a window that follows that session live (a
  // card at work) or the plain hint of that session's present (a card that
  // waits somewhere else). The session is watched only while the pointer
  // rests there or while its window is open: an unwatched card holds no
  // channel.
  const watchSession = (node: Element): void => {
    setSessionWatched(true)
    sessionWindow.hover(node)
    sessionHint.hover(node)
  }
  const focusSession = (node: Element): void => {
    setSessionWatched(true)
    sessionWindow.focus(node)
    sessionHint.focus(node)
  }
  const releaseSession = (): void => {
    sessionWindow.leave()
    sessionHint.leave()
  }
  const sessionMark = sessionId !== undefined && (onOpenSession !== undefined ? (
    <button
      type="button"
      className={`${css.cardSession} ${css.cardAction}`}
      data-dsh-part="card-session"
      {...(liveReview === undefined ? {} : { 'data-live': 'review' })}
      aria-label={t('card.openSession')}
      onClick={() => { onOpenSession(sessionId) }}
      onMouseEnter={event => { watchSession(event.currentTarget) }}
      onMouseLeave={() => { releaseSession() }}
      onFocus={event => { focusSession(event.currentTarget) }}
      onBlur={() => { releaseSession() }}
    >
      <IconSession size={14} />
    </button>
  ) : (
    <span
      className={css.cardSession}
      aria-label={t('card.openSession')}
      {...(liveReview === undefined ? {} : { 'data-live': 'review' })}
      onMouseEnter={event => { watchSession(event.currentTarget) }}
      onMouseLeave={() => { releaseSession() }}
    >
      <IconSession size={12} />
    </span>
  ))
  const decoration = <span className={css.cardDecoration}>{cardDecoration({ task })}</span>
  // The board wears no creation stamp: a card whose column shows no time at
  // all (a planning card) carries no time label, in either density, and the
  // tooltip names no creation date either.
  const timeLabel = timeline.key === undefined
    ? undefined
    : <span className={css.cardTime} data-dsh-part="card-time">{t(timeline.key, { time: formatCardTime(timeline.at, timeZone) })}</span>
  const kindBadge = title.kind !== undefined && (
    <span className={css.cardKind} data-dsh-part="card-kind">{title.kind}</span>
  )
  // The roll-up of the direct children: the row reads "tasks 9/1/12" — to do,
  // in progress, done — each number in the colour of its own state. It is the
  // same element in both densities: the compact card shows it instead of the
  // time stamp, because the counter of the tree says more about a feature
  // card than the instant it was created does.
  const hasSubtasks = subtaskCount > 0
  const subtaskRollup = hasSubtasks && (
    <span
      className={css.cardSubtask}
      data-dsh-part="subtask-count"
      title={t('card.subtasksBreakdown', {
        total: String(subtaskCount),
        todo: String(subtasksTodo),
        done: String(subtasksDone),
        running: String(subtasksRunning),
      })}
    >
      {t('card.subtasks')}{' '}
      <span className={css.cardSubtaskGroup} data-status="todo">{subtasksTodo}</span>
      {'/'}
      <span className={css.cardSubtaskGroup} data-status="running">{subtasksRunning}</span>
      {'/'}
      <span className={css.cardSubtaskGroup} data-status="done">{subtasksDone}</span>
    </span>
  )

  // The questions the card's runs left for a person: the counter is computed
  // on the spot from the card's own questions, so the number on the tile can
  // never disagree with the list the detail view shows.
  //
  // A card whose questions are all closed keeps a badge too: the counter would
  // vanish and a settled card would read exactly like one that never asked
  // anything. The stamp names the questions a person actually took a position
  // on — a comment or an architectural decision — in a neutral tone, and it is
  // what the Done column shows when the last question is answered. A card whose
  // questions the work settled by itself wears no stamp: nothing human was said
  // about them.
  const openQuestions = questions.open
  const questionBadge = openQuestions > 0
    ? (
      <span
        className={css.cardQuestions}
        data-open-questions={String(openQuestions)}
        title={t('card.questions.hint', { count: String(openQuestions) })}
      >
        {t('card.questions', { count: String(openQuestions) })}
      </span>
    )
    : settledMark > 0 && (
      <span
        className={css.cardQuestions}
        data-settled-questions={String(settledMark)}
        title={t('card.questions.settled.hint')}
      >
        {t('card.questions.settled', { count: String(settledMark) })}
      </span>
    )

  /**
   * The edge a drop on this card lands on: the pointer's half of the card
   * decides whether the dropped card comes before or after it.
   */
  const edgeOf = (event: DragEvent<HTMLElement>): DropEdge =>
    dropEdgeOf(event.clientY, event.currentTarget.getBoundingClientRect())

  /**
   * A drag hovers this card. The board answers whether the drop may land here;
   * only then does the card accept the drop and paint the edge it would take.
   */
  const handleDragOver = (event: DragEvent<HTMLElement>): void => {
    if (onDragOverCard === undefined) return
    if (!onDragOverCard(task.id)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const edge = edgeOf(event)
    setDropEdge(current => current === edge ? current : edge)
  }

  /** The pointer left this card: the edge it offered is gone with it. */
  const handleDragLeave = (event: DragEvent<HTMLElement>): void => {
    const next = event.relatedTarget as Node | null
    if (next !== null && event.currentTarget.contains(next)) return
    setDropEdge(undefined)
  }

  /**
   * The drag was released on this card. A drop the board handled stops here:
   * the column's own drop handler moves a card into the column, while this one
   * places the card inside the column. A drop the board refused travels on, so
   * the column still answers it.
   */
  const handleDrop = (event: DragEvent<HTMLElement>): void => {
    if (onDropCard === undefined) return
    event.preventDefault()
    const edge = edgeOf(event)
    setDropEdge(undefined)
    if (!onDropCard(task.id, edge)) return
    event.stopPropagation()
  }

  return (
    <article
      className={css.card}
      data-status={archived ? 'archived' : task.status}
      data-tone={outcome.tone}
      data-type={cardKind ?? 'unknown'}
      data-isolation={isolated ? 'worktree' : undefined}
      data-compact={compact || undefined}
      data-dsh-part="card"
      data-pending={pending || undefined}
      data-drop={dropEdge}
      draggable={isDraggable}
      onDragStart={isDraggable ? (event) => {
        event.dataTransfer.setData('text/plain', task.id)
        event.dataTransfer.effectAllowed = 'move'
        onDragStartCard?.(task.id)
      } : undefined}
      onDragEnd={isDraggable ? () => {
        setDropEdge(undefined)
        onDragEndCard?.()
      } : undefined}
      onDragOver={onDragOverCard === undefined ? undefined : handleDragOver}
      onDragLeave={onDragOverCard === undefined ? undefined : handleDragLeave}
      onDrop={onDropCard === undefined ? undefined : handleDrop}
      title={tooltip}
      onClick={(event) => {
        // A quick action (session, provider link) handles its own click.
        const target = event.target as Element
        if (target.closest('a, button:not([data-dsh-part="card-open"])') !== null) return
        onClick()
      }}
    >
      <button type="button" className={css.cardOpen} data-dsh-part="card-open" aria-label={ariaLabel} />
      <span className={css.cardTitleRow}>
        {kindBadge}
        <span className={css.cardTitle} data-dsh-part="card-title"><CardNumber task={task} />{title.text}</span>
      </span>
      {compact ? (
        <span className={css.cardMeta}>
          {decoration}
          {typeBadge}
          {isolationMark}
          {subtaskRollup}
          {questionBadge}
          {/* A card with a tree of its own shows the counter; a card without
              one keeps whatever stamp its column wears — a planning card
              wears none. */}
          {hasSubtasks ? undefined : timeLabel}
          <span className={css.cardSpinnerSlot} aria-hidden="true">
            {!archived && (busy || pending) && <span className={css.cardSpinner} />}
          </span>
        </span>
      ) : (
        <>
          {task.tags !== undefined && task.tags.length > 0 && (
            <span className={css.cardTags}>
              {task.tags.map(tag => (
                <span
                  key={tag.name}
                  className={css.cardTag}
                  data-tag-tone={tagTone(tag.name)}
                  data-dsh-part="tag-badge"
                  data-tag-hint={tag.promptPrefix === undefined ? undefined : tag.promptPrefix}
                  title={tag.promptPrefix === undefined ? tag.name : tag.promptPrefix}
                >
                  {tag.name}
                </span>
              ))}
            </span>
          )}
          {excerpt !== '' && <span className={css.cardExcerpt} data-dsh-part="card-excerpt">{excerpt}</span>}
          <span className={css.cardMeta}>
            {decoration}
            {typeBadge}
            {isolationMark}
            {labels.map(label => (
              <span
                key={label.key}
                className={css.cardLabel}
                data-dsh-part="card-label"
                title={t(label.hint)}
              >
                {t(label.key)}
              </span>
            ))}
            {questionBadge}
            {/* A board that hides subtask cards still has to report them: the badge
                rolls up the direct children and splits them by state, so the row
                reads "tasks 9/1/12" — to do, in progress, done — each number in
                the colour of its state. A child whose run failed stays in the
                running column, so it counts as in progress: a hidden failing
                tree cannot look green. */}
            {subtaskRollup}
            {timeLabel}
            {task.freeze !== undefined && (
              <span className={css.cardSchedule} title={task.freeze.goal}>{t('card.frozen')}</span>
            )}
            {!archived && task.schedule?.enabled === true && (
              <span
                className={css.cardSchedule}
                title={task.schedule.nextRunAt !== undefined
                  ? `${t(task.schedule.mode === 'once' ? 'card.scheduledOnce' : 'card.scheduled')} · ${formatHostTimestamp(task.schedule.nextRunAt, timeZone)}`
                  : t(task.schedule.mode === 'once' ? 'card.scheduledOnce' : 'card.scheduled')}
              >
                <IconClock size={12} />
                {t(task.schedule.mode === 'once' ? 'card.scheduledOnce' : 'card.scheduled')}
              </span>
            )}
          </span>
          <span className={css.cardStatus}>
            <span className={css.cardStatusText}>
              {!archived && pending && <span className={css.cardRunningLabel}>{t('board.pending')}…</span>}
              {runningLabel !== '' && <span className={css.cardRunningLabel}>{runningLabel}…</span>}
              {runLine}
            </span>
            <span className={css.cardStatusTrail}>
              <span className={css.cardSpinnerSlot} aria-hidden="true">
                {!archived && (busy || pending) && <span className={css.cardSpinner} />}
              </span>
              {sessionMark}
            </span>
          </span>
        </>
      )}
      <SessionWindow
        state={sessionWindow.window}
        pinned={sessionPinned}
        onPin={() => { setSessionPinned(pinned => !pinned) }}
        onKeepOpen={sessionWindow.keepOpen}
        onClose={sessionWindow.close}
      />
      <TaskHint hint={sessionHint.hint} onKeepOpen={sessionHint.keepOpen} onClose={sessionHint.close} />
      {/* The mark of a result nobody read yet: a dot in the card's top right
          corner, in the card's own padding so it never covers the title. It
          takes no pointer, so the click that opens the card still opens it. */}
      {unread && <span className={css.cardUnread} data-dsh-part="card-unread" aria-hidden="true" />}
    </article>
  )
}

/** Memoized card: re-renders only when the card's own task record changes. */
export const TaskCard = memo(TaskCardInner)
