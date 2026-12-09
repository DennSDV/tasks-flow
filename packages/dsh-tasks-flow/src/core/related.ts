/**
 * Informational links between cards: the list of cards one card names as
 * logically related to it.
 *
 * A link is INFORMATION ONLY. It says that two cards belong to the same piece
 * of work (they implement the same functionality, or one is the neighbour of
 * the other), so that a run of one card may take the other's functionality and
 * context into account. It grants no power: a run never starts a linked card,
 * never changes its state, never manages it, and never creates a subtask under
 * it. The tree of the board (a feature owning its tasks) is a different
 * relation and lives in `core/subtask.ts`.
 *
 * Framework-free (no cordis, no runtime imports) so every rule is
 * unit-testable in isolation. The Host ledger is the only authority; the
 * browser mirrors these predicates to enable or disable controls, never to
 * decide them.
 */
import type { TaskRecord } from './tasks.ts'

/**
 * Repair a persisted list of related card ids.
 *
 * A malformed entry is dropped instead of failing the row: the list is a set
 * of pointers, and one bad pointer costs that pointer, not the card. The
 * result keeps the stored order and carries no duplicates.
 *
 * @param value - the raw persisted value.
 * @returns the repaired list, or undefined when nothing usable is left.
 */
export function normalizeRelatedTaskIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const ids: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (id === '' || ids.includes(id)) continue
    ids.push(id)
  }
  return ids.length === 0 ? undefined : ids
}

/**
 * The ids one card names as related to it.
 * @param card - the card to read.
 * @returns the related ids, empty when the card names none.
 */
export function relatedIdsOf(card: TaskRecord): readonly string[] {
  return card.relatedTaskIds ?? []
}

/**
 * The cards one card names as related to it, in the board's own order.
 *
 * An id whose card is gone (deleted, or imported from another board) is
 * skipped: the board only shows cards it actually holds.
 *
 * @param tasks - every card the board holds.
 * @param card - the card whose links are read.
 * @returns the linked cards, in board order.
 */
export function relatedCardsOf(tasks: readonly TaskRecord[], card: TaskRecord): TaskRecord[] {
  const ids = relatedIdsOf(card)
  if (ids.length === 0) return []
  const wanted = new Set(ids)
  return tasks.filter(candidate => wanted.has(candidate.id))
}

/**
 * Whether two cards may be linked to each other.
 *
 * A card cannot be linked to itself: the relation says "this card belongs to
 * the same work as that one", and a card is trivially the same work as itself.
 *
 * @param card - the card that holds the link.
 * @param other - the card the link points at.
 * @returns whether the link may be written.
 */
export function canLinkRelated(card: TaskRecord, other: TaskRecord): boolean {
  return card.id !== other.id
}

/**
 * Whether one card already names another as related.
 *
 * @param card - the card that holds the link.
 * @param otherId - the id the link points at.
 * @returns whether the link is already there.
 */
export function isRelated(card: TaskRecord, otherId: string): boolean {
  return relatedIdsOf(card).includes(otherId)
}
