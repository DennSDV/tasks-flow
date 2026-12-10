/**
 * What the operator has already seen of the settled column.
 *
 * A card that finishes while nobody looks at it is a card whose result nobody
 * read yet: the board marks it, so the reader knows there is something new to
 * look at, and the mark goes away the moment the card is opened.
 *
 * The state is a view state of the browser, like the folds and the visible
 * columns: the ledger knows nothing about who looked at what, and the Host
 * never learns it. Two rules keep the marks honest:
 *
 *   - a settlement the operator has already seen stays seen, and a card that
 *     finishes again after it was opened becomes new again;
 *   - the history that predates the operator's first look at the board is
 *     never marked, so the column does not greet the reader with a hundred
 *     green dots on the first morning.
 *
 * @module @local/dsh-tasks-flow/client/board/seen-cards
 */
import type { TaskRecord } from '../../core/tasks.ts'
import { latestSettledRunAt, settledAt } from './settled-cards.ts'

/** Browser storage key of the seen cards. */
export const SEEN_CARDS_KEY = 'dsh.tasksFlow.seenCards.v1'

/**
 * What the operator has seen.
 *
 * The baseline is the settlement below which a card counts as seen: it is
 * written once, when the board first looks at the column, and it never moves
 * afterwards — a card that finishes later is newer than the baseline and is
 * therefore new to the reader.
 */
export interface SeenCards {
  /** The settlement of the newest card the board saw on its first look. */
  baseline?: number
  /** The settlement the operator has seen, per card. */
  seen: Readonly<Record<string, number>>
}

/** The state of a browser that has never looked at the column. */
export const EMPTY_SEEN_CARDS: SeenCards = { seen: {} }

/**
 * Read the seen cards; a missing, unreadable or malformed value yields the
 * empty state rather than failing the board.
 * @param storage - browser storage (absent outside a browser).
 */
export function readSeenCards(storage: Pick<Storage, 'getItem'> | undefined): SeenCards {
  try {
    const raw = storage?.getItem(SEEN_CARDS_KEY)
    if (raw === null || raw === undefined) return { seen: {} }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { seen: {} }
    const record = parsed as { baseline?: unknown; seen?: unknown }
    const baseline = typeof record.baseline === 'number' && Number.isFinite(record.baseline)
      ? record.baseline
      : undefined
    const seen: Record<string, number> = Object.create(null) as Record<string, number>
    if (typeof record.seen === 'object' && record.seen !== null && !Array.isArray(record.seen)) {
      for (const [cardId, at] of Object.entries(record.seen as Record<string, unknown>)) {
        if (cardId !== '' && typeof at === 'number' && Number.isFinite(at)) seen[cardId] = at
      }
    }
    return baseline === undefined ? { seen } : { baseline, seen }
  } catch {
    return { seen: {} }
  }
}

/**
 * Persist the seen cards; a storage failure (quota, privacy mode) only loses
 * the marks, never the board.
 * @param storage - browser storage (absent outside a browser).
 * @param state - the state to persist.
 */
export function writeSeenCards(storage: Pick<Storage, 'setItem'> | undefined, state: SeenCards): void {
  try {
    storage?.setItem(SEEN_CARDS_KEY, JSON.stringify(state))
  } catch {
    // Marks only: the board keeps working with the in-memory state.
  }
}

/**
 * The newest settlement the board can see: the instant of the card that
 * finished last.
 *
 * @param tasks - every card of the board.
 * @returns the newest settlement (ms epoch), or zero when nothing finished.
 */
export function newestSettlement(tasks: readonly TaskRecord[]): number {
  let newest = 0
  for (const task of tasks) {
    if (task.status !== 'done') continue
    const at = settledAt(task)
    if (at > newest) newest = at
  }
  return newest
}

/**
 * The baseline the first look at the column writes down.
 *
 * Everything that finished before the operator's first look at the board is
 * history the operator has not been shown yet, and history is not marked: the
 * baseline is the newest settlement of that first look, and a card is new only
 * when it settles above it.
 *
 * An empty board has no first look yet: the Host may not have published
 * anything, and a baseline of zero written into an empty board would mark the
 * whole history as new the moment it arrived. So the baseline waits for the
 * first board that holds cards.
 * @param tasks - every card of the board.
 * @returns the baseline (ms epoch), or undefined while the board is empty.
 */
export function firstLookBaseline(tasks: readonly TaskRecord[]): number | undefined {
  if (tasks.length === 0) return undefined
  return newestSettlement(tasks)
}

/**
 * Whether a settled card is new to the operator.
 *
 * A card that finished by a run is new while the operator has not opened it
 * since that run finished. A card that was moved to the settled column by
 * hand never finished a run, so it is new until the operator opens it once —
 * its own last change moves on every sync, so the mark cannot be tied to an
 * instant of it.
 *
 * An archived card is not part of the settled column the mark belongs to, so
 * it never wears the mark.
 * @param task - the card.
 * @param state - what the operator has seen.
 * @returns whether the card wears the mark.
 */
export function isUnreadCard(task: TaskRecord, state: SeenCards): boolean {
  if (task.status !== 'done') return false
  if (task.archivedAt !== undefined) return false
  if (state.baseline === undefined) return false
  const run = latestSettledRunAt(task)
  if (run === undefined) {
    return state.seen[task.id] === undefined && settledAt(task) > state.baseline
  }
  return run > state.baseline && (state.seen[task.id] ?? 0) < run
}

/**
 * The state after the operator has opened a card.
 *
 * The card's own settlement is what the operator has seen: a card that
 * finishes again later settles at a later instant and becomes new again. Only
 * a settled card is recorded — a card of another column has nothing to read
 * yet, and it wears the mark once it settles.
 * @param state - the state before the card was opened.
 * @param task - the opened card.
 * @returns the new state (the same object when nothing changed).
 */
export function markCardSeen(state: SeenCards, task: TaskRecord): SeenCards {
  if (task.status !== 'done') return state
  const at = latestSettledRunAt(task) ?? settledAt(task)
  if (!(at > 0)) return state
  if ((state.seen[task.id] ?? 0) >= at) return state
  return { ...state, seen: { ...state.seen, [task.id]: at } }
}
