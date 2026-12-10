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
import { ALL_TASK_PRIORITIES, type TaskPriority, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'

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
 * The order the status groups of a task list are drawn in: the work in flight
 * first (In Progress, Review, Test), then the queue (To Do), then the settled
 * one (Done). The Backlog parking column, where a card waits before it is
 * even planned, keeps the tail of the list: it never pushes the groups the
 * reader works with down.
 *
 * The order of the groups is a presentation decision; the order of the cards
 * inside a group is a fact of the ledger and does not depend on it.
 */
export const SUBTASK_GROUP_ORDER: readonly TaskStatus[] = [
  'running', 'review', 'test', 'todo', 'done', 'backlog',
]

/**
 * Group subtasks by status, in the order the task list draws them: the work
 * in flight first, the queue next, the settled one last. Empty groups are
 * omitted.
 *
 * The `done` group is ordered by completion time, newest first, so the
 * subtask that finished last is the one the reader sees at the top. Every
 * other group keeps the ledger order, which is the order the operator built
 * the list in — except the `todo` group, the queue the operator works from:
 * it is ordered by the cards' triage priority, so the urgent card reads
 * first.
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
  return SUBTASK_GROUP_ORDER
    .filter(status => byStatus.has(status))
    .map(status => {
      const items = byStatus.get(status) ?? []
      return {
        status,
        items: status === 'done'
          ? [...items].sort((left, right) => subtaskCompletionTime(right) - subtaskCompletionTime(left))
          : status === 'todo'
            ? sortByPriority(items)
          : items,
      }
    })
}

/**
 * The place of a card's triage priority in the urgency order: zero is the
 * most urgent rank, and a card nobody ranked has no place at all.
 *
 * "No rank" is not a low rank: an unranked card is simply not ranked, so it
 * reads as such here too.
 * @param priority - the card's triage priority.
 * @returns the rank's place in the urgency order, or undefined when the card
 * carries no rank this build knows.
 */
export function priorityRank(priority: TaskPriority | undefined): number | undefined {
  if (priority === undefined) return undefined
  const rank = ALL_TASK_PRIORITIES.indexOf(priority)
  return rank < 0 ? undefined : rank
}

/**
 * Order cards by their triage priority: the most urgent rank first, the cards
 * nobody ranked last, and cards of one rank keep the order they came in.
 *
 * The order is a reading aid, not a fact of the ledger: the cards keep their
 * place in the registry, so the operator's own ordering survives the sort and
 * a card that changes its rank only changes what the list shows.
 * @param items - the cards to order.
 * @returns the same cards, ordered by rank.
 */
export function sortByPriority(items: readonly TaskRecord[]): TaskRecord[] {
  return items
    .map((item, index) => ({ item, index, rank: priorityRank(item.priority) }))
    .sort((left, right) => {
      if (left.rank === right.rank) return left.index - right.index
      if (left.rank === undefined) return 1
      if (right.rank === undefined) return -1
      return left.rank - right.rank
    })
    .map(entry => entry.item)
}

/**
 * Browser storage key of the subtask group fold preference.
 *
 * The second version: the first one stored the choices made under the old
 * scheme, where every group but the queue started folded. Those entries were
 * mostly the old default rather than a choice of the operator, and they would
 * keep the lists collapsed against the new scheme, so they are left behind.
 */
export const SUBTASK_GROUP_FOLDS_KEY = 'dsh.tasksFlow.subtaskGroupFolds.v2'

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
 * defaults (every list open but the settled one).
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
 * Whether a group is folded.
 *
 * A group nobody touched shows its members: the task list opens on the work
 * in flight and on the queue, so the reader sees the state of the feature
 * without a click. The settled group (`done`) is the one exception: it starts
 * folded, because the finished work is history and the list of it is long.
 * An explicit choice in the browser always wins over this default.
 */
export function isSubtaskGroupFolded(folds: SubtaskGroupFolds, cardId: string, status: TaskStatus): boolean {
  return folds[subtaskGroupFoldKey(cardId, status)] ?? status === 'done'
}
