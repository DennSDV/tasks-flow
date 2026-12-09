/**
 * Subtask list view model: the status groups the detail panel shows and the
 * fold preference that keeps a group open or closed.
 *
 * The grouping is a presentation decision, so it lives in the browser half
 * next to the other board view models (`card-view.ts`, `source-group.ts`) and
 * writes nothing: the ledger keeps one flat array of cards and the Host never
 * learns which group a card was drawn in. The rules are pure functions of the
 * card records, so they are unit-testable without mounting React.
 *
 * @module @local/dsh-tasks-flow/client/board/subtask-groups
 */
import { ALL_STATUSES, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'

/** One group of subtasks that share a status. */
export interface SubtaskGroup {
  /** The status every card in the group carries. */
  status: TaskStatus
  /** The group's cards, already in the order the group shows them. */
  items: TaskRecord[]
}

/**
 * The instant a card was completed: the settlement of its latest finished
 * run, or the moment the card last changed when it never ran.
 *
 * A card moved to `done` by hand has no run to settle, so its own last change
 * is the moment it was finished. Reading the newest settlement rather than
 * the newest execution keeps an open run from hiding the run that finished
 * before it.
 * @param task - the card.
 * @returns the completion instant (ms epoch).
 */
export function subtaskCompletionTime(task: TaskRecord): number {
  let latest = Number.NEGATIVE_INFINITY
  for (const execution of task.executions) {
    if (execution.endedAt !== undefined && execution.endedAt > latest) latest = execution.endedAt
  }
  return latest === Number.NEGATIVE_INFINITY ? task.updatedAt : latest
}

/**
 * Group subtasks by status, in the board's own column order: planning and
 * running first, the settled columns last. Empty groups are omitted.
 *
 * The `done` group is ordered by completion time, newest first, so the
 * subtask that finished last is the one the reader sees at the top. Every
 * other group keeps the ledger order, which is the order the operator built
 * the list in.
 * @param children - the direct subtasks of a card.
 * @returns one group per status that has members.
 */
export function groupSubtasks(children: readonly TaskRecord[]): SubtaskGroup[] {
  const byStatus = new Map<TaskStatus, TaskRecord[]>()
  for (const child of children) {
    const list = byStatus.get(child.status)
    if (list === undefined) byStatus.set(child.status, [child])
    else list.push(child)
  }
  return ALL_STATUSES
    .filter(status => byStatus.has(status))
    .map(status => {
      const items = byStatus.get(status) ?? []
      return {
        status,
        items: status === 'done'
          ? [...items].sort((left, right) => subtaskCompletionTime(right) - subtaskCompletionTime(left))
          : items,
      }
    })
}

/** Browser storage key of the subtask group fold preference. */
export const SUBTASK_GROUP_FOLDS_KEY = 'dsh.tasksFlow.subtaskGroupFolds.v1'

/** Fold overrides, keyed by card and status. */
export type SubtaskGroupFolds = Readonly<Record<string, boolean>>

/**
 * Compound key keeps a fold choice scoped to one card and one status: two
 * cards fold their own groups independently.
 */
export function subtaskGroupFoldKey(cardId: string, status: TaskStatus): string {
  return `${cardId}:${status}`
}

/**
 * Read explicit overrides; malformed or unavailable storage falls back to the
 * defaults (every group open).
 */
export function readSubtaskGroupFolds(storage: Pick<Storage, 'getItem'> | undefined): SubtaskGroupFolds {
  try {
    const raw = storage?.getItem(SUBTASK_GROUP_FOLDS_KEY)
    if (raw === null || raw === undefined) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const result: Record<string, boolean> = Object.create(null) as Record<string, boolean>
    for (const [key, value] of Object.entries(parsed)) {
      if (key !== '' && typeof value === 'boolean') result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

/** Persist overrides; a storage failure only loses the preference. */
export function writeSubtaskGroupFolds(storage: Pick<Storage, 'setItem'> | undefined, folds: SubtaskGroupFolds): void {
  try {
    storage?.setItem(SUBTASK_GROUP_FOLDS_KEY, JSON.stringify(folds))
  } catch {
    // Preference only: the in-memory choice still works.
  }
}

/**
 * Whether a group is folded. A group nobody touched is open: the list shows
 * its members until the reader folds the group away.
 */
export function isSubtaskGroupFolded(folds: SubtaskGroupFolds, cardId: string, status: TaskStatus): boolean {
  return folds[subtaskGroupFoldKey(cardId, status)] ?? false
}
