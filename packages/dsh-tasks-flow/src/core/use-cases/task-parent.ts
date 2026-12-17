/**
 * Parent-link use case: attach an existing on-board task under another as a
 * subtask, or detach it back to the root. The lineage gate is the same one
 * creation uses (unknown or archived parent, self, cycle, depth), so the two
 * ways into the tree cannot disagree. Pure ledger transition.
 */
import { DEFAULT_SUBTASK_DEPTH, SUBTASK_DEPTH_MAX, checkParentLink, normalizeSubtaskDepth, type ParentLinkRejection } from '../subtask.ts'
import { cardScopeOf, freeCardNumber } from '../card-number.ts'
import { applyTagInheritance } from '../tag-inheritance.ts'
import { canOwnChildren, childTaskTypes, isStandaloneType, taskTypeOf } from '../task-type.ts'
import type { TaskRecord, TaskType } from '../tasks.ts'

/** Result of a parent-link transition. */
export interface SetParentResult {
  /** The next ledger; the input reference when refused. */
  tasks: readonly TaskRecord[]
  /** Whether the link (or the detachment) was stored. */
  applied: boolean
  /** User-facing refusal reason; absent when applied. */
  error?: string
}

/** Host error text per refusal reason (the wire carries the same strings). */
const REJECTION_TEXT: Record<ParentLinkRejection, string> = {
  'unknown-task': 'task not found',
  'unknown-parent': 'parent task not found',
  'archived-parent': 'parent task is archived',
  'self-parent': 'a task cannot be its own parent',
  'cycle': 'a task cannot be attached under its own subtask',
  'depth-exceeded': 'subtask depth limit exceeded',
}

/**
 * The refusal a standalone card gets when it is moved.
 *
 * A standalone kind stands on its own: the move would rewrite the kind of the
 * card, and the kind is what the card IS. The experiment card is the only one:
 * its work is tried out and thrown away, so it belongs to no feature.
 * @returns the refusal text.
 */
function standaloneRefusal(): string {
  return 'an experiment card is standalone'
}

/**
 * Attach or detach one task. A null (or blank) parent detaches, which is always
 * allowed for a known on-board task; attaching validates the whole chain so a
 * cyclic or too-deep ledger can never be stored.
 * @param tasks - current ledger.
 * @param id - the task being moved.
 * @param parentId - the new parent, or null to detach.
 * @param now - clock instant (ms epoch).
 * @param maxSubtaskDepth - deployment subtask depth limit.
 */
export function applySetParent(
  tasks: readonly TaskRecord[],
  id: string,
  parentId: string | null,
  now: number,
  maxSubtaskDepth: number = DEFAULT_SUBTASK_DEPTH,
): SetParentResult {
  const task = tasks.find(candidate => candidate.id === id)
  if (task === undefined) return { tasks, applied: false, error: REJECTION_TEXT['unknown-task'] }
  if (task.archivedAt !== undefined) return { tasks, applied: false, error: 'archived task is read-only' }
  // A task with an open execution may be a participant of a running cascade.
  // Moving it would break that group's parent walk and leave the parent card
  // in the running column forever, so the link is frozen until it settles. The
  // lock is the open execution: a card parked in 'running' by hand links freely.
  if (task.executions.some(execution => execution.endedAt === undefined)) {
    return { tasks, applied: false, error: 'running task cannot be re-parented' }
  }
  // The shape of the tree is decided by the kinds, not by the link alone: a
  // feature owns a list of cards (a task, a research card or a bug card), a
  // task is a leaf, and the experiment card stands on its own.
  const kind = taskTypeOf(task)
  // A card of a kind this build does not know is never moved: the move would
  // rewrite a kind nobody can read, and the card waits for a human to say what
  // it is.
  if (kind === undefined) return { tasks, applied: false, error: 'the card kind is unknown' }
  // The lineage gate runs first: a cycle, a self-link, an unknown or archived
  // parent and the depth limit are about the shape of the tree itself, so
  // they are reported before the kind rules are even consulted.
  const structural = checkParentLink(tasks, id, parentId, SUBTASK_DEPTH_MAX)
  if (!structural.ok && structural.reason !== 'depth-exceeded') {
    return { tasks, applied: false, error: REJECTION_TEXT[structural.reason ?? 'unknown-task'] }
  }
  if (parentId === null || parentId === '') {
    // Detaching a standalone card is refused: it stands on its own and never
    // had a parent to begin with.
    if (isStandaloneType(kind)) return { tasks, applied: false, error: standaloneRefusal() }
  } else {
    // The experiment card stands on its own: it never hangs under anything.
    if (isStandaloneType(kind)) return { tasks, applied: false, error: standaloneRefusal() }
    if (tasks.some(candidate => candidate.parentId === id)) {
      return { tasks, applied: false, error: 'a card that owns tasks cannot hang under a feature' }
    }
    const parent = tasks.find(candidate => candidate.id === parentId)
    if (parent === undefined) return { tasks, applied: false, error: REJECTION_TEXT['unknown-parent'] }
    if (!canOwnChildren(taskTypeOf(parent))) {
      return { tasks, applied: false, error: 'a task cannot own subtasks; an experiment card is standalone' }
    }
    // The parent owns a SET of kinds: a task, a research card or a bug card. A
    // card that hangs under it keeps the kind it was born with, and a kind
    // outside the set is refused here rather than stored as a card of the
    // wrong kind. A card that was a container itself (a feature) becomes a
    // task of its new parent, exactly as it did before the set grew.
    if (kind !== 'feature' && !childTaskTypes(taskTypeOf(parent)).includes(kind)) {
      return { tasks, applied: false, error: 'a card under a feature must be a task, a research card or a bug' }
    }
  }
  // The depth limit is checked after the kind rules: a card that cannot hang
  // under this parent at all is refused for that reason, not for a depth the
  // operator never reached.
  const check = checkParentLink(tasks, id, parentId, normalizeSubtaskDepth(maxSubtaskDepth))
  if (!check.ok) return { tasks, applied: false, error: REJECTION_TEXT[check.reason ?? 'unknown-task'] }
  const nextParentId = parentId === null || parentId === '' ? undefined : parentId
  if (nextParentId === task.parentId) return { tasks: [...tasks], applied: true }
  // The feature the card joins: a card that hangs under a feature works in the
  // project of its feature.
  const newParent = nextParentId === undefined ? undefined : tasks.find(candidate => candidate.id === nextParentId)
  // The kind follows the position, and the position decides a SET: a card that
  // joins a feature keeps the kind it was born with (a task stays a task, a
  // research card stays a research card, a defect stays a defect), and a card
  // that returns to the root keeps that kind too — except for a task, which
  // becomes a feature at the root, because a root task is a container. The
  // create path follows the same rule, so the two paths cannot disagree. The
  // experiment card never reaches this point: it stands on its own and every
  // path that would move it was refused above — and a card of an unknown kind
  // was refused as well, so the rewrite never overwrites a kind it cannot
  // read.
  const nextType: TaskType = nextParentId === undefined
    ? (kind === 'task' ? 'feature' : kind)
    : (kind === 'feature' ? 'task' : kind)
  let linked = tasks.map(candidate => candidate.id === id
    ? {
        ...candidate,
        parentId: nextParentId,
        type: nextType,
        // The run prompt belongs to the kind: a card that becomes a feature is
        // a container, it is not run on its own, so it loses the prompt it
        // carried as a task. A card that keeps its kind keeps its prompt: a
        // research card or a defect that leaves a feature is still run on its
        // own.
        ...(nextType === 'feature' ? { prompt: '' } : {}),
        // The workspace follows the feature as well: a card that just became
        // a task works where its feature works, so the project it carried of
        // its own is dropped here and the card is counted in the project of
        // the feature it joined.
        ...(nextParentId === undefined ? {} : { workspaceId: newParent?.workspaceId }),
        updatedAt: now,
      }
    : candidate)
  // The move may carry the card into another project: a card that names no
  // project of its own is counted in the project of the card it hangs under,
  // so a card that joins a feature of another project is numbered there. The
  // number follows only while it is still free in that project; otherwise the
  // card is numbered again inside it.
  const moved = linked.find(candidate => candidate.id === id)
  if (moved !== undefined) {
    const scopeBefore = cardScopeOf(tasks, task)
    const scopeAfter = cardScopeOf(linked, moved)
    if (scopeBefore !== scopeAfter) {
      const number = freeCardNumber(linked, scopeAfter, moved.number, moved.id)
      if (number !== moved.number) {
        linked = linked.map(candidate => candidate.id === id ? { ...candidate, number } : candidate)
      }
    }
  }
  // The link is also a label link: a card that just became a subtask inherits
  // the labels of the parent it joined, and a card that just left its parent
  // keeps the labels it picked for itself. The labels are re-derived in the
  // same transition, so the tree and the labels never disagree.
  return { tasks: applyTagInheritance(linked, now), applied: true }
}
