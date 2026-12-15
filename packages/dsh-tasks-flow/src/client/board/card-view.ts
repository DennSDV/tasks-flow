/**
 * Card view model: the pure derivations a task card renders from its record.
 *
 * Everything here is a function of the task record (plus the clock and the
 * Host time zone for the recency groups), so the card stays a thin renderer and
 * every rule is unit-testable without mounting React. Nothing here writes the
 * record: the type prefix, the tone and the time label are presentation only.
 *
 * @module @local/dsh-tasks-flow/client/board/card-view
 */
import { ALL_STATUSES, hasOpenExecution, type ExecutionOutcome, type ExecutionRecord, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'
import { cardNumberLabel } from '../../core/card-number.ts'
import { lastRunUnfinished, reportMissing, REPORT_MISSING_ERROR_CODE, reviewReturnsExhausted, reviewVerdictOf, testIsRunning } from '../../core/card-phase.ts'
import type { ReviewVerdictStatus } from '../../core/review-verdict.ts'
import { cardRunOf } from '../../core/card-results.ts'
import type { BranchMergeStatus } from '../../core/branch-isolation.ts'
import { isTestInfraBootstrapCard, isWaitingForTestInfra } from '../../core/test-infra-queue.ts'
import { isTestDoctorCard } from '../../core/test-doctor.ts'
import type { TasksFlowKey } from '../locales.ts'

/** A title split into its bracketed type prefix and the remaining text. */
export interface TitleParts {
  /** Bracketed type prefix such as `Bug` from `[Bug]: ...`; absent when none. */
  kind?: string
  /** Title text without the prefix (the whole title when there is no prefix). */
  text: string
}

/** `[Bug]:` / `[Issue]` / a bracketed CJK word, at most 24 characters, optional colon. */
const KIND_PREFIX = /^\[([^[\]\n]{1,24})\]\s*[:\uFF1A]?\s*/

/**
 * Split an issue-form style type prefix off a title. The prefix becomes a
 * badge, so the clamped title lines carry the text the reader scans for. A
 * title that is only a prefix keeps its full text.
 * @param summary - the plain-text title.
 * @returns the prefix (when present) and the remaining title text.
 */
/**
 * The title as the board paints it: the project number first, then the title
 * text. A card the ledger never numbered keeps its bare title, so the surfaces
 * that build a plain string (tooltip, aria name, confirmation copy) and the
 * surfaces that paint the chip agree on exactly this text.
 * @param task - the card whose number fronts the title.
 * @param title - the title text to front.
 * @returns `#12 title`, or the title alone when the card carries no number.
 */
export function cardNumberTitle(task: Pick<TaskRecord, 'number'>, title: string): string {
  return typeof task.number === 'number' ? `${cardNumberLabel(task.number)} ${title}` : title
}

/** The number chip content, or undefined for a card no ledger numbered. */
export function cardNumberMark(task: Pick<TaskRecord, 'number'>): string | undefined {
  return typeof task.number === 'number' ? cardNumberLabel(task.number) : undefined
}

/** The longest title a link that names a card shows on its own. */
export const SHORT_CARD_TITLE_MAX_LENGTH = 32

/**
 * The short label of a link that names a card.
 *
 * A link that names a card has to stay inside the surface it sits in: a title
 * is as long as its author made it, so the label is the card's number plus a
 * head of its title cut with an ellipsis. The whole title stays on the link
 * itself (its tooltip and its accessible name), so nothing is lost — the
 * label only has to say WHICH card it is.
 * @param task - the card the link names.
 * @param title - the title of that card.
 * @returns the short label of the link.
 */
export function shortCardTitle(
  task: Pick<TaskRecord, 'number'>,
  title: string,
  maxLength: number = SHORT_CARD_TITLE_MAX_LENGTH,
): string {
  const flat = title.replace(/\s+/g, ' ').trim()
  const head = flat.length <= maxLength ? flat : `${flat.slice(0, maxLength - 1).trimEnd()}…`
  return cardNumberTitle(task, head)
}

export function splitTitleKind(summary: string): TitleParts {
  const match = KIND_PREFIX.exec(summary)
  if (match === null) return { text: summary }
  const kind = (match[1] ?? '').trim()
  const text = summary.slice(match[0].length).trim()
  if (kind === '' || text === '') return { text: summary }
  return { kind, text }
}

/** Stripe tone of a card: the state of its latest execution. */
export type CardTone = 'running' | ExecutionOutcome

/** What the card reports about its latest execution. */
export interface CardOutcome {
  /** Stripe tone; absent on an archived card or a card that never ran. */
  tone?: CardTone
  /** The latest execution record, when the card ran at least once. */
  latest?: ExecutionRecord
  /**
   * The column disagrees with the latest settled run: a card in Done whose last
   * run did not succeed. The column was then set by hand or by a provider (a
   * closed issue), and the card says so instead of letting a red run count read
   * as a contradiction.
   */
  declared: boolean
}

/**
 * Derive the card's execution outcome.
 *
 * The run the card reports is its own work: an answer to an open question is a
 * run of its own kind and never becomes the card's result, so an explanation
 * that could not be delivered leaves the tile exactly as it was.
 * @param task - the task record.
 * @param archived - whether the card renders in the archive view.
 */
export function cardOutcome(task: TaskRecord, archived: boolean): CardOutcome {
  const latest = cardRunOf(task.executions)
  if (latest === undefined) return { declared: false }
  if (hasOpenExecution(task)) return archived ? { latest, declared: false } : { tone: 'running', latest, declared: false }
  const result = latest.result
  if (archived || result === undefined) return { latest, declared: false }
  const declared = task.status === 'done' && result !== 'succeeded'
  return { tone: result, latest, declared }
}

/** Locale key of the latest settled result shown before the run count. */
export const RESULT_KEY: Record<ExecutionOutcome, TasksFlowKey> = {
  succeeded: 'card.result.succeeded',
  failed: 'card.result.failed',
  cancelled: 'card.result.cancelled',
}

/**
 * The locale key that names each outcome of a merge.
 *
 * The outcome of a merge is a fact about the branch of a card, and both the
 * card itself and the detail panel say it in the same words.
 */
export const MERGE_STATUS_KEY: Record<BranchMergeStatus, TasksFlowKey> = {
  pending: 'detail.merge.status.pending',
  merged: 'detail.merge.status.merged',
  'no-changes': 'detail.merge.status.noChanges',
  conflict: 'detail.merge.status.conflict',
  skipped: 'detail.merge.status.skipped',
  failed: 'detail.merge.status.failed',
  discarded: 'detail.merge.status.discarded',
}

/**
 * The locale key that names each state of a review verdict.
 *
 * The review report of the card and the word for a reviewer's decision are the
 * same vocabulary: one verdict reads as one word wherever the board says it.
 */
export const REVIEW_OUTCOME_KEY: Record<ReviewVerdictStatus, TasksFlowKey> = {
  pending: 'detail.review.status.pending',
  recorded: 'detail.review.status.recorded',
  approved: 'detail.review.status.approved',
  rejected: 'detail.review.status.rejected',
  reformat: 'detail.review.status.reformat',
  evidence: 'detail.review.status.evidence',
  silent: 'detail.review.status.silent',
  crashed: 'detail.review.status.crashed',
  stopped: 'detail.review.status.stopped',
  unisolated: 'detail.review.status.unisolated',
}

/**
 * The colour a concluded review round wears on its folded row.
 *
 * `approved` passed the work and `rejected` sent it back, so those two are the
 * green and the red of the review column. Every other concluded state is
 * neutral: `reformat` and `evidence` return the REPORT, not the work, and
 * `silent`, `crashed`, `stopped` and `unisolated` judged nothing at all — a
 * round that decided nothing is not a red review, exactly like the waiting
 * outcomes of the test column.
 */
export const REVIEW_TONE: Partial<Record<ReviewVerdictStatus, 'success' | 'error'>> = {
  approved: 'success',
  rejected: 'error',
}

/**
 * A state mark of a card.
 *
 * A mark is computed from what the record already holds: it is not a tag and
 * not a stored field, so it cannot drift away from the state it names.
 */
export interface CardLabel {
  /** Locale key of the mark itself. */
  key: TasksFlowKey
  /** Locale key of what the mark means (the tooltip). */
  hint: TasksFlowKey
}

/**
 * The state marks a card carries right now.
 *
 * A card that waits in the review column because its merge conflicted and the
 * model could not resolve it says so: the work is not in the base branch and
 * a human decides what happens next.
 *
 * @param task - the task record.
 * @returns the marks of the card (empty when the card carries none).
 */
export function cardLabels(task: TaskRecord): CardLabel[] {
  const labels: CardLabel[] = []
  // A run that did not come through leaves the card in the running column:
  // the work is not finished, it is being fixed, and a person decides what
  // happens next. The card says so instead of waiting to be asked.
  if (task.status === 'running' && lastRunUnfinished(task)) {
    labels.push({ key: 'card.label.runFailed', hint: 'card.label.runFailedHint' })
  }
  // A run that was asked to write its result down and wrote none did not
  // finish the card's work: the card keeps its column and says what is missing,
  // so nobody reads the run as a success nobody can check. The mark follows
  // the card's own history: a report that arrived afterwards is on the card,
  // and there is nothing missing any more.
  const latest = task.executions.at(-1)
  if (latest !== undefined && latest.errorCode === REPORT_MISSING_ERROR_CODE && reportMissing(task, latest)) {
    labels.push({ key: 'card.label.reportMissing', hint: 'card.label.reportMissingHint' })
  }
  if (task.status === 'test' && task.isolation?.merge.status === 'conflict') {
    labels.push({ key: 'card.label.mergeConflict', hint: 'card.label.mergeConflictHint' })
  }
  // The base branch and the card's branch meet in a collision nobody settled:
  // the card waits in the test column with the collision named on it.
  if (task.status === 'test' && (task.isolation?.sync?.status === 'conflict' || task.isolation?.sync?.status === 'failed')) {
    labels.push({ key: 'card.label.baseConflict', hint: 'card.label.baseConflictHint' })
  }
  // The verdict of the automatic review is the card's own history, so the
  // card says what the reviewer decided: a review that is still running, a
  // work that was sent back, a reviewer that said nothing, and a work that
  // was approved.
  const review = reviewVerdictOf(task)
  if (review !== undefined) {
    if (review.status === 'pending') {
      labels.push({ key: 'card.label.reviewRunning', hint: 'card.label.reviewRunningHint' })
    } else if (review.status === 'recorded') {
      // The reviewer spoke and its session is still open: the card does not
      // claim the verdict is carried out yet, it says that the decision waits
      // for the review to end.
      labels.push({ key: 'card.label.reviewRecorded', hint: 'card.label.reviewRecordedHint' })
    } else if (review.status === 'rejected' && task.status === 'review') {
      labels.push({ key: 'card.label.reviewRejected', hint: 'card.label.reviewRejectedHint' })
    } else if (review.status === 'reformat') {
      // The review sent the REPORT back: the work itself was not returned, and
      // the report is being rewritten in the very session the work happened in.
      labels.push({ key: 'card.label.reviewReformat', hint: 'card.label.reviewReformatHint' })
    } else if (review.status === 'evidence') {
      // The review asked for PROOF that the report is true: the claim is what
      // was returned, and the work session has to answer it.
      labels.push({ key: 'card.label.reviewEvidence', hint: 'card.label.reviewEvidenceHint' })
    } else if (review.status === 'silent') {
      labels.push({ key: 'card.label.reviewSilent', hint: 'card.label.reviewSilentHint' })
    } else if (review.status === 'crashed') {
      // A reviewer that died is not a reviewer that said nothing: the card
      // names what actually happened to the session.
      labels.push({ key: 'card.label.reviewCrashed', hint: 'card.label.reviewCrashedHint' })
    } else if (review.status === 'stopped') {
      // A review a person interrupted is not a review that crashed: the round
      // was stopped on purpose, and the card waits for that person.
      labels.push({ key: 'card.label.reviewStopped', hint: 'card.label.reviewStoppedHint' })
    } else if (review.status === 'unisolated') {
      // A light review that could not be isolated never opened at all: the
      // board refuses to open a reviewer it cannot hold to the review tool
      // alone, so the card waits for a person.
      labels.push({ key: 'card.label.reviewUnisolated', hint: 'card.label.reviewUnisolatedHint' })
    } else if (review.status === 'approved') {
      labels.push({ key: 'card.label.reviewApproved', hint: 'card.label.reviewApprovedHint' })
    }
  }
  // The returns of one review cycle are limited: when they are used up, the
  // board and the work session did not agree on the report, and a person
  // decides what happens next. The mark is computed from the card's own
  // counter, so it stores nothing of its own.
  if (reviewReturnsExhausted(task)) {
    labels.push({ key: 'card.label.reviewReturnsExhausted', hint: 'card.label.reviewReturnsExhaustedHint' })
  }
  // The board's test is a script run over the card's synchronized branch: the
  // card says what that run produced. A red run says so plainly — the base
  // branch is untouched and a person decides. The states the script can end in
  // are told apart: a run that is still at work, a red run, a report that never
  // arrived, a board with no test command and a script that ran out of time.
  const test = task.testResult
  if (testIsRunning(task)) {
    labels.push({ key: 'card.label.testRunning', hint: 'card.label.testRunningHint' })
  } else if (test !== undefined) {
    if (test.outcome === 'failed') {
      labels.push({ key: 'card.label.testFailed', hint: 'card.label.testFailedHint' })
    } else if (test.outcome === 'passed') {
      labels.push({ key: 'card.label.testPassed', hint: 'card.label.testPassedHint' })
    } else if (test.outcome === 'no-report') {
      labels.push({ key: 'card.label.reportNotReceived', hint: 'card.label.reportNotReceivedHint' })
    } else if (test.outcome === 'not-configured') {
      labels.push({ key: 'card.label.testNotConfigured', hint: 'card.label.testNotConfiguredHint' })
    } else if (test.outcome === 'timeout') {
      labels.push({ key: 'card.label.testTimedOut', hint: 'card.label.testTimedOutHint' })
    }
  }
  // The test-infrastructure queue (design 2026-12-13 §4.4): a card held back
  // because its project cannot be tested yet says so, and the one bootstrap card
  // that builds that infrastructure is marked. Both are read off the card's own
  // record — the waiting field and the board tags — never stored as a label.
  if (isWaitingForTestInfra(task)) {
    labels.push({ key: 'card.label.waitingTestInfra', hint: 'card.label.waitingTestInfraHint' })
  }
  if (isTestInfraBootstrapCard(task)) {
    labels.push({ key: 'card.label.testInfraBootstrap', hint: 'card.label.testInfraBootstrapHint' })
  }
  // The doctor's own bug card: the base branch failed its scheduled check, and
  // this card is the board's single open marker for that workspace's repair.
  if (isTestDoctorCard(task)) {
    labels.push({ key: 'card.label.testDoctor', hint: 'card.label.testDoctorHint' })
  }
  return labels
}

/** The one time a card shows, and what that time means. */
export interface CardTimeline {
  /**
   * Locale key with a `{time}` placeholder. Absent when the card wears no
   * time stamp at all: the board never shows when a card was created.
   */
  key?: TasksFlowKey
  /** The instant (ms epoch). */
  at: number
}

/**
 * Pick the time that tells cards in the same column apart. `updatedAt` moves
 * on every provider sync, so a column of synced cards would all read
 * "updated 4m"; each column instead shows the instant its cards differ by:
 * an executing card its start, settled columns the latest run's settlement,
 * the archive the archive time.
 *
 * A planning card (Backlog, To Do) is dated by its creation, and the board
 * never shows that date: the creation instant says nothing the reader scans
 * for on the main screen, and it took space on every card of the column. The
 * instant still orders the column, so the cards stay grouped as before — only
 * the stamp is gone, and the card carries no time label at all.
 * @param task - the task record.
 * @param archived - whether the card renders in the archive view.
 */
export function cardTimeline(task: TaskRecord, archived: boolean): CardTimeline {
  if (archived && task.archivedAt !== undefined) return { key: 'card.time.archived', at: task.archivedAt }
  const open = task.executions.find(execution => execution.endedAt === undefined)
  if (open !== undefined) return { key: 'card.time.started', at: open.startedAt }
  if (task.status === 'done') {
    const latest = task.executions[task.executions.length - 1]
    if (latest?.endedAt !== undefined) return { key: 'card.time.settled', at: latest.endedAt }
    return { key: 'card.time.updated', at: task.updatedAt }
  }
  if (task.status === 'backlog' || task.status === 'todo') return { at: task.createdAt }
  return { key: 'card.time.updated', at: task.updatedAt }
}

/** Recency bucket of a settled card. */
export type RecencyGroup = 'today' | 'week' | 'earlier'

/** Group order, newest first. */
export const RECENCY_GROUPS: readonly RecencyGroup[] = ['today', 'week', 'earlier']

/** Locale key of each recency group header. */
export const RECENCY_KEY: Record<RecencyGroup, TasksFlowKey> = {
  today: 'board.group.today',
  week: 'board.group.week',
  earlier: 'board.group.earlier',
}

const DAY_FORMATS = new Map<string, Intl.DateTimeFormat>()

/** Calendar day of an instant in a time zone (the browser zone when absent). */
function dayKey(ms: number, timeZone: string | undefined): string {
  const key = timeZone ?? ''
  let format = DAY_FORMATS.get(key)
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) })
    } catch {
      // An unknown zone id: bucket by the browser zone rather than failing the board.
      format = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' })
    }
    DAY_FORMATS.set(key, format)
  }
  return format.format(new Date(ms))
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Bucket an instant: the same Host calendar day as now, the last seven days, or
 * earlier.
 * @param at - the instant to bucket.
 * @param now - the current instant.
 * @param timeZone - Host IANA zone the calendar day is read in.
 */
export function recencyGroup(at: number, now: number, timeZone?: string): RecencyGroup {
  if (dayKey(at, timeZone) === dayKey(now, timeZone)) return 'today'
  if (now - at < WEEK_MS) return 'week'
  return 'earlier'
}

/** One recency group and its items, newest first. */
export interface RecencyBucket<T> {
  group: RecencyGroup
  items: T[]
}

/**
 * Sort items newest first and split them into recency groups; empty groups are
 * omitted.
 * @param items - the items to group.
 * @param at - the instant each item is ordered and bucketed by.
 * @param now - the current instant.
 * @param timeZone - Host IANA zone.
 */
export function groupByRecency<T>(items: readonly T[], at: (item: T) => number, now: number, timeZone?: string): RecencyBucket<T>[] {
  const sorted = [...items].sort((left, right) => at(right) - at(left))
  const buckets = new Map<RecencyGroup, T[]>()
  for (const item of sorted) {
    const group = recencyGroup(at(item), now, timeZone)
    const list = buckets.get(group) ?? []
    list.push(item)
    buckets.set(group, list)
  }
  return RECENCY_GROUPS.filter(group => buckets.has(group)).map(group => ({ group, items: buckets.get(group)! }))
}

/** Columns that render compact by default: the long settled column. */
export const DEFAULT_COMPACT_COLUMNS: readonly TaskStatus[] = ['done']

/** Browser storage key of the per-column density choice. */
export const COMPACT_COLUMNS_KEY = 'dsh.tasksFlow.compactColumns.v1'

/**
 * Read the columns the user set to compact. A missing, unreadable or malformed
 * value falls back to the default rather than failing the board.
 * @param storage - browser storage (absent outside a browser).
 */
export function readCompactColumns(storage: Pick<Storage, 'getItem'> | undefined): TaskStatus[] {
  try {
    const raw = storage?.getItem(COMPACT_COLUMNS_KEY)
    if (raw === null || raw === undefined) return [...DEFAULT_COMPACT_COLUMNS]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_COMPACT_COLUMNS]
    return ALL_STATUSES.filter(status => parsed.includes(status))
  } catch {
    return [...DEFAULT_COMPACT_COLUMNS]
  }
}

/**
 * Persist the compact columns; a storage failure (quota, privacy mode) only
 * loses the preference.
 * @param storage - browser storage (absent outside a browser).
 * @param columns - the compact columns.
 */
export function writeCompactColumns(storage: Pick<Storage, 'setItem'> | undefined, columns: readonly TaskStatus[]): void {
  try {
    storage?.setItem(COMPACT_COLUMNS_KEY, JSON.stringify(ALL_STATUSES.filter(status => columns.includes(status))))
  } catch {
    // Preference only: the board keeps working with the in-memory choice.
  }
}
