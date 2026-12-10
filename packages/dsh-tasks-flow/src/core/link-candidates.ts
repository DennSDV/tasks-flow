/**
 * The candidate list of the related-card picker: which cards it may offer at
 * all, and how the operator narrows that list down.
 *
 * The rules live here, framework-free (no cordis, no runtime imports), so they
 * are unit-testable in isolation and the browser half and the Host half ask
 * the same predicates.
 *
 * Two layers live here, and they answer different questions:
 *
 * - the POOL is the set of cards that may be linked at all: every card of the
 *   board except the card itself and the ones already linked. The relation is
 *   informational, so the pool is wide on purpose: two cards that implement
 *   the same functionality may sit on opposite ends of the board, and they may
 *   sit on opposite sides of the archive too. An ARCHIVED CARD STAYS IN THE
 *   POOL: the Host records a link that points at it (the target only lends
 *   context), and it refuses only a link HELD by an archived card (an archived
 *   card is read-only). The picker marks the archived candidates so that the
 *   operator sees what it is picking;
 * - the FILTER is the operator's own narrowing of that pool: a text needle, a
 *   set of statuses and a set of card kinds. It is a *view* choice, not a
 *   rule: it hides cards from the list and it never decides whether a link may
 *   be written — the Host re-checks that when the action arrives.
 *
 * The default of the kind filter is the one fact worth stating out loud: a
 * FEATURE IS NOT TICKED BY DEFAULT. A feature owns a list of tasks and is
 * usually the coarse container rather than the neighbour of the card that
 * holds the link, so the picker opens on the kinds a leaf is linked to — a
 * task, a bug, a research card and an experiment card — and the operator ticks the feature kind
 * when a feature is exactly what the link points at.
 */
import { isRelated } from './related.ts'
import { taskTypeOf } from './task-type.ts'
import { COLUMNS, type TaskRecord, type TaskStatus, type TaskType } from './tasks.ts'

/** Every status a card may sit in, in board order. */
export const LINK_CANDIDATE_STATUSES: readonly TaskStatus[] = COLUMNS.map(column => column.status)

/** Every card kind the picker can offer, in the order the kinds are taught. */
export const LINK_CANDIDATE_TYPES: readonly TaskType[] = ['feature', 'task', 'bug', 'research', 'experiment']

/**
 * The kinds the picker shows when it opens: a task, a bug, a research card and
 * an experiment card.
 *
 * A feature is deliberately left out: it is not ticked by default. The kind
 * stays reachable — the operator ticks it — so nothing about the relation
 * itself is narrowed by a kind. A research card IS ticked by default: a
 * finding of a research card is exactly the neighbour a feature is linked to
 * ("a feature made out of what the research found"), so the card that holds
 * the answer has to be reachable without a hunt for the filter. An experiment
 * card is ticked by default for the same reason: what it found out is the
 * neighbour a feature is linked to ("a feature made out of what the
 * experiment showed").
 */
export const DEFAULT_LINK_CANDIDATE_TYPES: readonly TaskType[] = ['task', 'bug', 'research', 'experiment']

/** The operator's narrowing of the candidate list. */
export interface LinkCandidateFilter {
  /** The text needle; an empty needle means no text filter at all. */
  query: string
  /** The statuses that are on; an empty set shows no card. */
  statuses: readonly TaskStatus[]
  /** The kinds that are on; an empty set shows no card. */
  types: readonly TaskType[]
}

/**
 * The cards that may be linked to the given card.
 *
 * The card itself and the cards the card already names are left out: the
 * first one cannot be its own neighbour, the second are already linked. The
 * archived cards stay: a link to an archived card is still only context, the
 * Host accepts it, and the archived twin of a card is exactly the kind of
 * neighbour an operator looks for when the same work was recorded twice.
 *
 * @param tasks - every card the board holds.
 * @param card - the card the picked card becomes related to.
 * @returns the linkable cards, in board order.
 */
export function linkCandidatePool(tasks: readonly TaskRecord[], card: TaskRecord): TaskRecord[] {
  return tasks.filter(candidate =>
    candidate.id !== card.id
    && !isRelated(card, candidate.id)
  )
}

/**
 * Whether a card matches the text needle.
 *
 * The needle is a plain occurrence: it is trimmed, lowercased and looked for
 * in the card's own project number (`#12` and the bare digits), the title, the
 * description and the label names of the card, so the operator can find a card
 * by any word it carries — including the number printed in front of its title.
 *
 * @param task - the card to read.
 * @param query - the needle the operator typed.
 * @returns whether the card carries the needle.
 */
export function matchesLinkQuery(task: TaskRecord, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  const haystacks = [task.title, task.description, ...(task.tags ?? []).map(tag => tag.name)]
  if (typeof task.number === 'number') haystacks.push(`#${task.number}`, String(task.number))
  return haystacks.some(text => text.toLowerCase().includes(needle))
}

/**
 * Narrow the candidate pool down to what the operator asked for.
 *
 * The three filters are independent and each of them narrows: a card is shown
 * when it matches the needle (or the needle is empty), when its status is on
 * and when its kind is on.
 *
 * @param pool - the cards that may be linked at all.
 * @param filter - the operator's narrowing.
 * @returns the cards the list shows, in board order.
 */
export function filterLinkCandidates(
  pool: readonly TaskRecord[],
  filter: LinkCandidateFilter,
): TaskRecord[] {
  return pool.filter(task => {
    // A card of a kind this build does not know belongs to no kind filter, so
    // it is not offered as a link target: this build cannot say what it is.
    const kind = taskTypeOf(task)
    return matchesLinkQuery(task, filter.query)
      && filter.statuses.includes(task.status)
      && kind !== undefined
      && filter.types.includes(kind)
  })
}
