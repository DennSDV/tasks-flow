/**
 * Related-link use case: link one card to another as a logically related
 * card, or unlink it again. The link is INFORMATION ONLY — it never starts
 * the linked card, never changes its state, never manages it and never
 * creates a subtask under it — so the gate here is deliberately thin: the two
 * cards must exist on this board and must not be the same card.
 *
 * Pure ledger transition (no persistence or notify — the controller
 * orchestrates those), so it is unit-testable without any runtime face.
 */
import { canLinkRelated, isRelated, normalizeRelatedTaskIds, relatedIdsOf } from '../related.ts'
import type { TaskRecord } from '../tasks.ts'

/** Result of a related-link transition. */
export interface SetRelatedResult {
  /** The next ledger; the input reference when refused. */
  tasks: readonly TaskRecord[]
  /** Whether the link (or the unlink) was stored. */
  applied: boolean
  /** User-facing refusal reason; absent when applied. */
  error?: string
}

/**
 * Link or unlink one card.
 *
 * The link is stored on the card that holds it and is one-directional: the
 * card that names a related card is the one that carries the relation. The
 * list keeps its stored order, and a link that is already there (or a link
 * that is already gone) is a no-op that still reports success.
 *
 * @param tasks - current ledger.
 * @param id - the card that holds the link.
 * @param relatedId - the card the link points at.
 * @param linked - true to add the link, false to remove it.
 * @param now - clock instant (ms epoch).
 */
export function applySetRelated(
  tasks: readonly TaskRecord[],
  id: string,
  relatedId: string,
  linked: boolean,
  now: number,
): SetRelatedResult {
  const card = tasks.find(candidate => candidate.id === id)
  if (card === undefined) return { tasks, applied: false, error: 'task not found' }
  if (card.archivedAt !== undefined) return { tasks, applied: false, error: 'archived task is read-only' }
  const other = tasks.find(candidate => candidate.id === relatedId)
  if (other === undefined) return { tasks, applied: false, error: 'related task not found' }
  if (!canLinkRelated(card, other)) return { tasks, applied: false, error: 'a task cannot be related to itself' }
  // The link is already there (or already gone): the state the caller asked
  // for is the state the card is in, so the transition succeeds without a write.
  if (isRelated(card, relatedId) === linked) return { tasks: [...tasks], applied: true }
  const ids = linked
    ? [...relatedIdsOf(card), relatedId]
    : relatedIdsOf(card).filter(candidate => candidate !== relatedId)
  const next = tasks.map(candidate => candidate.id === id
    ? { ...candidate, relatedTaskIds: normalizeRelatedTaskIds(ids), updatedAt: now }
    : candidate)
  return { tasks: next, applied: true }
}
