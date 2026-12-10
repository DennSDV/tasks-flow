/**
 * Board view: the multi-column kanban that replaces the middle column while
 * active. Cards open the task detail (never execute directly); the header
 * offers filter, new-task, and a back-to-chat escape.
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { selectedTaskOf, type BoardController } from '../../core/controller.ts'
import { cardNumberLabel, cardNumberQuery } from '../../core/card-number.ts'
import { MANUAL_STATUSES, canMoveTask, canReorderTask, collectKnownTags, hasOpenExecution, tagTone, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { IconChevronLeft, IconCompactRows, IconExpandRows, IconPlus, IconSliders } from './icons.tsx'
import { NewTaskModal } from './NewTaskModal.tsx'
import { usePresence } from './overlay.tsx'
import { STATUS_KEY } from './status-key.ts'
import { TagManagerModal } from './TagManagerModal.tsx'
import { ConfigurationModal } from './ConfigurationModal.tsx'
import { ColumnPickerModal } from './ColumnPickerModal.tsx'
import { ProjectPickerModal } from './ProjectPickerModal.tsx'
import type { TasksFlowConfigurationFace } from '../TasksFlowSettingsCard.tsx'
import { cardTimeline, groupByRecency, readCompactColumns, RECENCY_KEY, writeCompactColumns, type RecencyGroup } from './card-view.ts'
import { readHiddenColumns, toggleHiddenColumn, visibleColumns, writeHiddenColumns } from './column-visibility.ts'
import { matchesProjectSelection, readSelectedProjects, resolveSelectedProjects, writeSelectedProjects } from './project-selection.ts'
import { GROUPED_COLUMNS, reorderableTogether, type DropEdge } from './column-order.ts'
import { settledAt } from './settled-cards.ts'
import { isUnreadCard, firstLookBaseline, markCardSeen, readSeenCards, writeSeenCards, type SeenCards } from './seen-cards.ts'
import { TaskCard } from './TaskCard.tsx'
import { TaskDetail } from './TaskDetail.tsx'
import { groupTasksBySource, isSourceGroupFolded, readSourceGroupFolds, sourceGroupFoldKey, writeSourceGroupFolds, type SourceGroupView } from './source-group.ts'
import { splitColumnBands } from './bug-band.ts'

/**
 * The columns whose cards the hide-tasks switch never folds away.
 *
 * A card that already moves through the workflow is the card the operator has
 * to watch: it is being worked on (`running`), or it waits in a stage a person
 * takes by hand (`test`, `review`). Those cards stay on the board while the
 * switch is on, in their own column. The other columns keep the hiding
 * behaviour: a card that was never started, or that already finished, is
 * exactly what the switch is there to fold away.
 *
 * The check reads the card's column and not its gates: a manual test or review
 * stage parks the card in that very column, while an automatic stage moves the
 * card on by itself, so one column test covers both modes.
 */
export const WORKING_STATUSES: readonly TaskStatus[] = ['running', 'test', 'review']

/**
 * Collect every string leaf of an opaque extension payload. The board does not
 * interpret provider data, but a provider's identifiers and labels should stay
 * searchable from the board's own filter, so the leaf strings join the haystack.
 */
function collectSearchLeaves(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push(String(value))
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSearchLeaves(item, out)
    return
  }
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value)) collectSearchLeaves(nested, out)
  }
}

/**
 * Case-insensitive number/title/description/tag/freeze-snapshot/provider-payload match.
 *
 * The card's own project number is searchable: the label (`#12`) and the bare
 * digits both sit in the haystack, so a reader who sees `#12` on a card finds
 * it by typing exactly that.
 *
 * A `#`-prefixed number is a request for the card that carries that number, not
 * a text needle: `#35` selects the card numbered 35 and no card whose text
 * happens to hold the characters `#35`. The bare digits stay a text needle, so
 * every other query keeps the matching it had.
 *
 * A leading `#` is dropped from the needle. Providers render their own
 * identifiers with that prefix (`#1758`) and the board attaches no meaning to
 * it: stripping it keeps the identifier searchable exactly as it is written on
 * screen, without the board learning any provider's vocabulary.
 */
export function matchesFilter(task: TaskRecord, filter: string): boolean {
  const query = filter.trim().toLowerCase()
  if (query === '') return true
  const numbered = cardNumberQuery(query)
  if (numbered !== undefined) return task.number === numbered
  const needle = query.startsWith('#') ? query.slice(1) : query
  const haystacks = [task.title, task.description, ...(task.tags ?? []).map(tag => tag.name)]
  if (typeof task.number === 'number') haystacks.push(cardNumberLabel(task.number), String(task.number))
  if (task.freeze !== undefined) haystacks.push(task.freeze.goal, task.freeze.progress, task.freeze.next)
  if (task.integrations !== undefined) {
    const leaves: string[] = []
    collectSearchLeaves(task.integrations, leaves)
    haystacks.push(...leaves)
  }
  return haystacks.some(text => text.toLowerCase().includes(needle))
}

/**
 * Whether a task carries every selected label (issue #1521). Multi-select is
 * conjunctive: adding a label narrows the board instead of widening it, which
 * is the only reading that keeps "工作" selected from dragging unrelated cards
 * back in when a second label is added.
 */
export function matchesTagFilter(task: TaskRecord, selected: readonly string[]): boolean {
  if (selected.length === 0) return true
  const names = new Set((task.tags ?? []).map(tag => tag.name))
  return selected.every(name => names.has(name))
}

/**
 * Memoized per-card adapter: with a stable `onOpen` from the board and an
 * immutable task record (only the changed card gets a new object ref), a card
 * re-renders only when its own task changes — not when a sibling card status,
 * the filter, or the selection moves.
 */
const MemoTaskCard = memo(function MemoTaskCard({ task, controller, pending, timeZone, onOpen, onOpenSession, compact, subtaskCount, isSubtask, subtasksTodo, subtasksDone, subtasksRunning, unread, onDragStartCard, onDragEndCard, onDragOverCard, onDropCard }: {
  task: TaskRecord
  controller: BoardController
  pending: boolean
  timeZone?: string
  onOpen: (id: string) => void
  onOpenSession: (sessionId: string) => void
  compact: boolean
  subtaskCount: number
  isSubtask: boolean
  subtasksTodo: number
  subtasksDone: number
  subtasksRunning: number
  /** The card settled and the operator has not opened it yet. */
  unread: boolean
  onDragStartCard: (taskId: string) => void
  onDragEndCard: () => void
  onDragOverCard: (taskId: string) => boolean
  onDropCard: (taskId: string, edge: DropEdge) => boolean
}) {
  const onClick = useCallback(() => { onOpen(task.id) }, [task.id, onOpen])
  return (
    <TaskCard
      task={task}
      controller={controller}
      pending={pending}
      timeZone={timeZone}
      onClick={onClick}
      onOpenSession={onOpenSession}
      compact={compact}
      subtaskCount={subtaskCount}
      isSubtask={isSubtask}
      subtasksTodo={subtasksTodo}
      subtasksDone={subtasksDone}
      subtasksRunning={subtasksRunning}
      unread={unread}
      onDragStartCard={onDragStartCard}
      onDragEndCard={onDragEndCard}
      onDragOverCard={onDragOverCard}
      onDropCard={onDropCard}
    />
  )
})

/**
 * Whether a drop landed on a card rather than on the column around it.
 *
 * The drop event bubbles from the card to the column, so the column can tell
 * the two cases apart only by the element the drop was released on.
 * @param event - the drop event the column received.
 * @returns whether the drop was released on a card.
 */
function droppedOnCard(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (target === null || typeof (target as Element).closest !== 'function') return false
  return (target as Element).closest('[data-dsh-part="card"]') !== null
}

/** Cards a grouped column renders before the oldest group folds. */
export const COLUMN_FOLD_THRESHOLD = 30

/** Column key of the archive view in the fold-open set. */
const ARCHIVE_COLUMN = 'archived'

/** Fold scope of the settled column: one list, one fold. */
const SETTLED_FOLD_SCOPE = 'done:settled'

/**
 * Board component; subscribes to the controller snapshot.
 *
 * The configuration surface is optional: a deployment that serves no
 * configuration document (no settings surface) mounts the board without the
 * configuration button, because a button that opens nothing is worse than no
 * button.
 * @param props - the board controller and the board's configuration surface.
 * @returns the board.
 */
export function TasksFlow({ controller, configuration }: {
  controller: BoardController
  configuration?: TasksFlowConfigurationFace
}) {
  const [snapshot, setSnapshot] = useState(controller.getSnapshot())
  useEffect(
    () => controller.subscribe(() => setSnapshot(controller.getSnapshot())),
    [controller],
  )
  const [filter, setFilter] = useState('')
  const [tagFilter, setTagFilter] = useState<string[]>([])
  // Subtask cards are real board cards, but a tree with dozens of children
  // turns a column into a wall: the board starts from the parent cards only and
  // the header switch reveals the flat view. A text or label filter re-enables
  // them automatically, so searching a subtask title still finds it.
  const [hideSubtasks, setHideSubtasks] = useState(true)
  // Density is a per-column browser preference: the long settled column starts
  // compact, and each column header toggles its own density.
  const [compactColumns, setCompactColumns] = useState<TaskStatus[]>(() => readCompactColumns(globalThis.localStorage))
  // Which columns the board paints is a per-browser view choice too: a
  // workflow that never plans in a backlog column should not pay for it on
  // every screen. The cards of a hidden column stay in the ledger, and the
  // picker counts them, so a hidden column is never a lost column.
  const [hiddenColumns, setHiddenColumns] = useState<TaskStatus[]>(() => readHiddenColumns(globalThis.localStorage))
  // Source-group fold overrides persist per browser; done starts folded.
  const [sourceFolds, setSourceFolds] = useState(() => readSourceGroupFolds(globalThis.localStorage))
  // Grouped columns whose folded "earlier" group the user expanded this visit.
  const [unfolded, setUnfolded] = useState<string[]>([])
  // What the operator has already seen of the settled column: a card that
  // finished after the board's first look and was not opened yet wears a
  // mark. The state is the browser's own (like the folds and the visible
  // columns): the ledger knows nothing about who looked at what.
  const [seen, setSeen] = useState<SeenCards>(() => readSeenCards(globalThis.localStorage))
  const [showNew, setShowNew] = useState(false)
  const [showTagManager, setShowTagManager] = useState(false)
  // The column picker: a modal over the board that says which columns are on
  // screen.
  const [showColumnPicker, setShowColumnPicker] = useState(false)
  // The board's configuration window: a modal over the board that edits the
  // Host's configuration document for this plugin.
  const [showConfiguration, setShowConfiguration] = useState(false)
  // Project partition (#1536): the board shows the projects the operator
  // ticked. The choice is a per-browser view state — like the visible columns
  // next to it — so it survives every reopening of the board.
  const [selectedProjects, setSelectedProjects] = useState<string[] | undefined>(
    () => readSelectedProjects(globalThis.localStorage),
  )
  // The project picker: a modal over the board that says which projects the
  // columns show.
  const [showProjectPicker, setShowProjectPicker] = useState(false)
  // The picker's own instance: a new one starts with the selection the board
  // has, so a picker reopened before the previous one finished leaving starts
  // from the truth and not from the abandoned pending choice.
  const [projectPickerKey, setProjectPickerKey] = useState(0)
  const [showNewProject, setShowNewProject] = useState(false)
  const [newProjectPath, setNewProjectPath] = useState('')
  const [newProjectError, setNewProjectError] = useState<string | undefined>(undefined)
  const [newProjectPending, setNewProjectPending] = useState(false)
  const selected = selectedTaskOf(snapshot)
  const archiveView = snapshot.archiveView
  // Overlay lifecycle: both the detail view and the create dialog keep the
  // last thing they showed while their exit leg runs, so closing one is the
  // return trip of opening it instead of a node disappearing from under the
  // pointer. The detail view's task is remembered so the surface still has its
  // content to animate out after the selection is cleared.
  const detailPresence = usePresence(selected !== undefined)
  const lastDetail = useRef<TaskRecord | undefined>(undefined)
  useEffect(() => { if (selected !== undefined) lastDetail.current = selected }, [selected])
  /**
   * The first look at the board writes down the newest settlement: everything
   * that finished before it is history, and history is not marked. The
   * baseline never moves afterwards, so a card that finishes later is new to
   * the operator. An empty board has no first look yet, so the baseline waits
   * for the first board that holds cards.
   */
  useEffect(() => {
    setSeen(current => {
      if (current.baseline !== undefined) return current
      const baseline = firstLookBaseline(snapshot.tasks)
      if (baseline === undefined) return current
      const next: SeenCards = { ...current, baseline }
      writeSeenCards(globalThis.localStorage, next)
      return next
    })
  }, [snapshot.tasks])
  /**
   * Opening a card is what the operator does with it: the card's own
   * settlement becomes seen, and the mark goes away.
   */
  useEffect(() => {
    if (selected === undefined) return
    setSeen(current => {
      const next = markCardSeen(current, selected)
      if (next === current) return current
      writeSeenCards(globalThis.localStorage, next)
      return next
    })
  }, [selected])
  const detailTask = selected ?? lastDetail.current
  const newTaskPresence = usePresence(showNew)
  const tagManagerPresence = usePresence(showTagManager)
  const columnPickerPresence = usePresence(showColumnPicker)
  const projectPickerPresence = usePresence(showProjectPicker)
  const configurationPresence = usePresence(showConfiguration)
  // Every label in use across the ledger (board and archive alike), so the
  // filter never loses an option just because its task was archived.
  const knownTags = collectKnownTags(snapshot.tasks)
  // The family of cards this view owns: the board columns, or the archive. A
  // provider-hidden card (board hidden flag, or any registered visibility
  // predicate rejecting it) never appears here.
  const onBoard = snapshot.tasks.filter(task => {
    if (task.hidden === true) return false
    if (!(snapshot.visibility ?? []).every(predicate => predicate(task))) return false
    return archiveView ? task.archivedAt !== undefined : task.archivedAt === undefined
  })
  // Direct subtask count and state roll-up per task, for the card badge: a
  // hidden tree still has to report how many children run or finish.
  const subtaskCounts = new Map<string, number>()
  const subtaskRollup = new Map<string, { todo: number; running: number; done: number }>()
  for (const task of onBoard) {
    if (task.parentId === undefined) continue
    subtaskCounts.set(task.parentId, (subtaskCounts.get(task.parentId) ?? 0) + 1)
    const rollup = subtaskRollup.get(task.parentId) ?? { todo: 0, running: 0, done: 0 }
    // "Running" in the badge means the work of that subtask is under way: the
    // runner is executing it, or it sits in the running column because its
    // last run failed and the error is still being fixed there.
    if (hasOpenExecution(task) || task.status === 'running') rollup.running += 1
    else if (task.status === 'done') rollup.done += 1
    // Every other child is still waiting, whatever column it sits in.
    else rollup.todo += 1
    subtaskRollup.set(task.parentId, rollup)
  }
  const hasSubtasks = subtaskCounts.size > 0
  const searchActive = filter.trim() !== '' || tagFilter.length > 0
  const hidingSubtasks = hideSubtasks && !searchActive
  // A task that already moves through the workflow stays on the board even
  // while the board hides tasks: work in flight is exactly what the operator
  // has to watch, and its own column is where it stands. Every other task keeps
  // the hiding behaviour.
  const projects = snapshot.executionOptions.workspaces
  // The projects the board shows: the ones the operator ticked, resolved
  // against the projects the Host published.
  const knownProjectIds = projects.map(project => project.workspaceId)
  const shownProjectIds = resolveSelectedProjects(selectedProjects, knownProjectIds)
  const shownProjects = new Set(shownProjectIds)
  const knownProjects = new Set(knownProjectIds)
  const visible = onBoard.filter(task =>
    matchesProjectSelection(task.workspaceId, shownProjects, knownProjects)
    && (!hidingSubtasks || task.parentId === undefined || WORKING_STATUSES.includes(task.status))
    && matchesFilter(task, filter)
    && matchesTagFilter(task, tagFilter),
  )
  // How many cards each column holds in this view: the same number the
  // column header paints, so the picker never disagrees with the board.
  const columnCounts: Record<TaskStatus, number> = { backlog: 0, todo: 0, running: 0, test: 0, review: 0, done: 0 }
  for (const task of visible) columnCounts[task.status] += 1
  // How many cards each project holds: the same number the picker paints, so
  // the picker never disagrees with the board.
  const projectCounts: Record<string, number> = {}
  for (const task of onBoard) {
    if (task.workspaceId === undefined) continue
    projectCounts[task.workspaceId] = (projectCounts[task.workspaceId] ?? 0) + 1
  }
  const canCreateProject = snapshot.canCreateWorkspace === true
  const submitNewProject = async (): Promise<void> => {
    const path = newProjectPath.trim()
    if (path === '') return
    setNewProjectPending(true)
    setNewProjectError(undefined)
    try {
      const created = await controller.createWorkspace(path)
      // The new project joins the ones on screen: a project the operator just
      // registered is a project they mean to work in.
      setSelectedProjects(current => {
        const next = [...new Set([...resolveSelectedProjects(current, knownProjectIds), created.workspaceId])]
        writeSelectedProjects(globalThis.localStorage, next)
        return next
      })
      setShowNewProject(false)
      setNewProjectPath('')
    } catch (error) {
      setNewProjectError(error instanceof Error ? error.message : String(error))
    } finally {
      setNewProjectPending(false)
    }
  }
  const toggleTag = useCallback((name: string): void => {
    setTagFilter(current => current.includes(name)
      ? current.filter(entry => entry !== name)
      : [...current, name])
  }, [])
  const openTask = useCallback((id: string): void => { controller.openTask(id) }, [controller])
  const openSession = useCallback((sessionId: string): void => { controller.openSession(sessionId) }, [controller])
  const toggleCompact = useCallback((status: TaskStatus): void => {
    setCompactColumns(current => {
      const next = current.includes(status) ? current.filter(entry => entry !== status) : [...current, status]
      writeCompactColumns(globalThis.localStorage, next)
      return next
    })
  }, [])
  const toggleColumn = useCallback((status: TaskStatus): void => {
    setHiddenColumns(current => {
      const next = toggleHiddenColumn(current, status)
      writeHiddenColumns(globalThis.localStorage, next)
      return next
    })
  }, [])
  const showAllColumns = useCallback((): void => {
    setHiddenColumns(current => {
      if (current.length === 0) return current
      writeHiddenColumns(globalThis.localStorage, [])
      return []
    })
  }, [])
  // Commit the project selection the picker made: the choice is written to the
  // browser, so the next opening of the board shows the same projects.
  const applyProjects = useCallback((ids: readonly string[]): void => {
    writeSelectedProjects(globalThis.localStorage, ids)
    setSelectedProjects([...ids])
    setShowProjectPicker(false)
  }, [])
  const timeZone = snapshot.host?.scheduler.timeZone
  const now = Date.now()
  // The card being dragged. The board keeps it in memory only: the drag is a
  // gesture of this session, not a fact of the ledger. A ref (not state) keeps
  // the drag from re-rendering every card of the board when it starts.
  const draggedTaskId = useRef<string | undefined>(undefined)
  // The latest snapshot, read by the stable drag callbacks. The callbacks
  // keep their identity across renders, so a card re-renders only when its
  // own record changes — the memo boundary the board relies on.
  const snapshotRef = useRef(snapshot)
  useEffect(() => { snapshotRef.current = snapshot }, [snapshot])
  const onDragStartCard = useCallback((taskId: string): void => { draggedTaskId.current = taskId }, [])
  const onDragEndCard = useCallback((): void => { draggedTaskId.current = undefined }, [])
  /**
   * Whether a card may be dropped on the card under the pointer.
   *
   * The dragged card and the hovered card must be readable in the same list
   * (the same band, the same source group, a column whose order the operator
   * owns), so a drop that would change nothing visible is refused instead of
   * silently landing somewhere else.
   */
  const onDragOverCard = useCallback((taskId: string): boolean => {
    const draggedId = draggedTaskId.current
    if (draggedId === undefined) return false
    const current = snapshotRef.current
    const dragged = current.tasks.find(task => task.id === draggedId)
    const target = current.tasks.find(task => task.id === taskId)
    if (dragged === undefined || target === undefined) return false
    return reorderableTogether(dragged, target, current.grouping ?? [])
  }, [])
  /**
   * The drop on a card: the dragged card lands before or after it.
   *
   * The board answers whether the drop was handled, so the column's own drop
   * handler can still take over a drop the board refused.
   */
  const onDropCard = useCallback((taskId: string, edge: DropEdge): boolean => {
    const draggedId = draggedTaskId.current
    if (draggedId === undefined) return false
    const current = snapshotRef.current
    const dragged = current.tasks.find(task => task.id === draggedId)
    const target = current.tasks.find(task => task.id === taskId)
    if (dragged === undefined || target === undefined) return false
    if (!reorderableTogether(dragged, target, current.grouping ?? [])) return false
    draggedTaskId.current = undefined
    controller.reorderTask(draggedId, taskId, edge)
    return true
  }, [controller])
  // Every card wears the board's own card, whatever its kind: a bug shares the
  // workflow and the columns of every other card and only differs in the kind
  // badge it wears.
  const renderCard = (task: TaskRecord, compact: boolean) => (
    <MemoTaskCard
      key={task.id}
      task={task}
      controller={controller}
      pending={snapshot.pendingTaskIds.includes(task.id)}
      timeZone={timeZone}
      onOpen={openTask}
      onOpenSession={openSession}
      compact={compact}
      subtaskCount={subtaskCounts.get(task.id) ?? 0}
      isSubtask={task.parentId !== undefined}
      subtasksTodo={subtaskRollup.get(task.id)?.todo ?? 0}
      subtasksDone={subtaskRollup.get(task.id)?.done ?? 0}
      subtasksRunning={subtaskRollup.get(task.id)?.running ?? 0}
      unread={isUnreadCard(task, seen)}
      onDragStartCard={onDragStartCard}
      onDragEndCard={onDragEndCard}
      onDragOverCard={onDragOverCard}
      onDropCard={onDropCard}
    />
  )
  /**
   * Recency groups nested inside one source group. The fold key includes the
   * source, so expanding one repository's earlier cards opens no other group's.
   *
   * The instant a card is ordered and bucketed by is the column's own: a
   * settled column orders by the settlement, the archive by the archive time.
   */
  const renderRecencyGroups = (
    foldScope: string,
    tasks: TaskRecord[],
    compact: boolean,
    archived: boolean,
    at: (task: TaskRecord) => number,
  ) => {
    const buckets = groupByRecency(tasks, at, now, timeZone)
    const foldable = !searchActive && tasks.length > COLUMN_FOLD_THRESHOLD && buckets.length > 1
    const open = unfolded.includes(foldScope)
    return buckets.map(bucket => {
      const folded = foldable && bucket.group === buckets[buckets.length - 1]!.group && !open
      return (
        <div key={bucket.group} className={css.cardGroup} data-dsh-part="card-group" data-group={bucket.group}>
          <div className={css.cardGroupHeader}>
            <span>{t(RECENCY_KEY[bucket.group as RecencyGroup])}</span>
            <span className={css.cardGroupCount}>{bucket.items.length}</span>
            {foldable && bucket.group === buckets[buckets.length - 1]!.group && (
              <button
                type="button"
                className={css.linkButton}
                data-dsh-part="card-group-toggle"
                aria-expanded={!folded}
                onClick={() => {
                  setUnfolded(current => current.includes(foldScope) ? current.filter(entry => entry !== foldScope) : [...current, foldScope])
                }}
              >
                {folded ? t('board.group.expand', { count: String(bucket.items.length) }) : t('board.group.collapse')}
              </button>
            )}
          </div>
          {!folded && bucket.items.map(task => renderCard(task, compact))}
        </div>
      )
    })
  }

  /** Every column and the archive first split by provider-owned source. */
  const renderSourceGroups = (view: SourceGroupView, tasks: TaskRecord[], compact: boolean, archived: boolean) => {
    const recency = archived || GROUPED_COLUMNS.has(view as TaskStatus)
    return groupTasksBySource(tasks, snapshot.grouping ?? []).map(bucket => {
      const foldKey = sourceGroupFoldKey(view, bucket.id)
      const folded = isSourceGroupFolded(sourceFolds, view, bucket.id, searchActive)
      const label = bucket.local ? t('board.source.local') : bucket.label
      return (
        <div key={bucket.id} className={`${css.cardGroup} ${css.sourceGroup}`} data-dsh-part="card-group">
          <div className={`${css.cardGroupHeader} ${css.sourceGroupHeader}`}>
            <span className={css.sourceGroupLabel}>{label}</span>
            <span className={css.cardGroupCount}>{bucket.items.length}</span>
            <button
              type="button"
              className={css.linkButton}
              data-dsh-part="card-group-toggle"
              aria-expanded={!folded}
              disabled={searchActive}
              onClick={() => {
                setSourceFolds(current => {
                  const next = { ...current, [foldKey]: !isSourceGroupFolded(current, view, bucket.id, false) }
                  writeSourceGroupFolds(globalThis.localStorage, next)
                  return next
                })
              }}
            >
              {folded ? t('board.group.expand', { count: String(bucket.items.length) }) : t('board.group.collapse')}
            </button>
          </div>
          {!folded && (recency
            ? renderRecencyGroups(foldKey, bucket.items, compact, archived, task => cardTimeline(task, archived).at)
            : bucket.items.map(task => renderCard(task, compact)))}
        </div>
      )
    })
  }

  /**
   * A column drawn in two bands: the regular flow, and the block of bug cards
   * under a horizontal divider. The divider is drawn only where the column
   * really holds bug cards, and it sits above them, so a reader never sees a
   * defect card mixed into the cards of the other kinds.
   */
  const renderColumnBands = (view: SourceGroupView, tasks: TaskRecord[], compact: boolean, archived: boolean) => {
    // The settled column is one list, ordered by the settlement, newest
    // first: the history of what finished is one story, and the reader scans
    // it from the newest card down. Neither the provider's source groups nor
    // the bug band split it — a block of their own would put an older card
    // above a newer one, and the kind of a card is on the card itself.
    if (view === 'done') {
      return renderRecencyGroups(SETTLED_FOLD_SCOPE, tasks, compact, false, settledAt)
    }
    const bands = splitColumnBands(tasks)
    return (
      <>
        {renderSourceGroups(view, bands.regular, compact, archived)}
        {bands.bugs.length > 0 && (
          <>
            <div
              className={css.typeDivider}
              data-dsh-part="type-divider"
              data-type="bug"
              role="separator"
              aria-label={t('board.bugBandLabel', { count: String(bands.bugs.length) })}
            >
              <span className={css.typeDividerLabel}>{t('board.bugBand')}</span>
              <span className={css.typeDividerCount}>{bands.bugs.length}</span>
            </div>
            <div className={css.typeBand} data-dsh-part="type-band" data-type="bug">
              {bands.bugs.map(task => renderCard(task, compact))}
            </div>
          </>
        )}
      </>
    )
  }

  return (
    <div className={css.board} data-dsh-tasks-flow-board="" data-dsh-plugin="tasks-flow">
      <header className={css.boardHeader}>
        {/* Shared hook: dsh-web-all offsets center-view back controls beside the collapsed mobile sidebar. */}
        <button
          type="button"
          className={`${css.ghostButton} ${css.backButton}`}
          data-dsh-center-view-back=""
          aria-label={t('board.close')}
          onClick={() => { controller.closeBoard() }}
        >
          <IconChevronLeft size={15} />
          <span>{t('board.close')}</span>
        </button>
        <h2 className={css.boardTitle}>{t('board.title')}</h2>
        {snapshot.host !== undefined && (
          <span className={css.detailMeta}>
            {t('board.hostMeta', {
              revision: String(snapshot.host.revision),
              timeZone: snapshot.host.scheduler.timeZone,
            })}
          </span>
        )}
        {/* Filters, view toggles and the create action share one toolbar group so
            the header reads as identity + tools instead of one long strip. The
            toggles keep the outlined control and only change role colour when
            they are on, so pressing one never resizes the row. */}
        <div className={css.boardTools}>
          {(projects.length > 0 || canCreateProject) && (
            <div className={css.projectFilter}>
              <span className={css.projectFilterLabel}>{t('board.project')}</span>
              {/* The project partition is a set, not a single choice: the
                  button says what is on screen and opens the picker, where
                  several projects can be ticked at once. */}
              <button
                type="button"
                className={css.ghostButton}
                data-dsh-part="project-filter"
                aria-haspopup="dialog"
                aria-label={t('board.projectsTitle')}
                title={t('board.projectsHint')}
                onClick={() => {
                  setProjectPickerKey(current => current + 1)
                  setShowProjectPicker(true)
                }}
              >
                {knownProjectIds.length === 0 || shownProjectIds.length >= knownProjectIds.length
                  ? t('board.projectAll')
                  : t('board.projectsSelected', { count: String(shownProjectIds.length) })}
              </button>
            </div>
          )}
          <input
            className={css.search}
            type="search"
            placeholder={t('board.search')}
            value={filter}
            onChange={event => { setFilter(event.target.value) }}
            aria-label={t('board.search')}
          />
          {hasSubtasks && (
            <button
              type="button"
              className={css.ghostButton}
              data-dsh-part="subtask-filter"
              data-active={hidingSubtasks ? 'true' : undefined}
              aria-pressed={hidingSubtasks}
              title={t('board.subtaskFilterHint')}
              onClick={() => { setHideSubtasks(value => !value) }}
            >
              {hidingSubtasks ? t('board.showSubtasks') : t('board.hideSubtasks')}
            </button>
          )}
          {/* The column picker: it says which of the board's columns are on
              screen. It sits with the other view switches, and it is hidden in
              the archive view, where the archive column is the only column
              there is. */}
          {!archiveView && (
            <button
              type="button"
              className={css.ghostButton}
              data-dsh-part="column-picker"
              data-active={hiddenColumns.length > 0 ? 'true' : undefined}
              aria-pressed={hiddenColumns.length > 0}
              title={t('board.columnsHint')}
              aria-label={hiddenColumns.length > 0
                ? t('board.columnsHidden', { count: String(hiddenColumns.length) })
                : t('board.columns')}
              onClick={() => { setShowColumnPicker(true) }}
            >
              {hiddenColumns.length > 0
                ? t('board.columnsHidden', { count: String(hiddenColumns.length) })
                : t('board.columns')}
            </button>
          )}
          <button
            type="button"
            className={css.ghostButton}
            data-dsh-part="archive-view"
            data-active={archiveView ? 'true' : undefined}
            aria-pressed={archiveView}
            onClick={() => { controller.toggleArchiveView() }}
          >
            {archiveView
              ? t('board.backToBoard')
              : t('board.archiveView', { count: String(snapshot.tasks.filter(task => task.archivedAt !== undefined).length) })}
          </button>
          {/* The configuration window. It sits right before the primary
              action, so the board's own settings never read as another
              filter and the create action stays the loudest control in the
              row. */}
          {configuration !== undefined && (
            <button
              type="button"
              className={css.ghostButton}
              data-dsh-part="configuration"
              title={t('board.configurationHint')}
              aria-label={t('board.configuration')}
              onClick={() => { setShowConfiguration(true) }}
            >
              <IconSliders size={15} />
              <span>{t('board.configuration')}</span>
            </button>
          )}
          <button
            type="button"
            className={css.primaryButton}
            onClick={() => { setShowNew(true) }}
          >
            <IconPlus size={15} />
            {t('board.new')}
          </button>
        </div>
      </header>

      {showNewProject && (
        <div className={css.projectDialog} data-dsh-part="project-dialog">
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('board.projectNewPath')}</span>
            <input
              className={css.input}
              value={newProjectPath}
              placeholder={t('board.projectNewPathPlaceholder')}
              spellCheck={false}
              onChange={event => { setNewProjectPath(event.target.value); setNewProjectError(undefined) }}
            />
          </label>
          {newProjectError !== undefined && <p className={css.formError}>{t('board.projectCreateFailed', { error: newProjectError })}</p>}
          <div className={css.projectDialogActions}>
            <button
              type="button"
              className={css.ghostButton}
              onClick={() => { setShowNewProject(false); setNewProjectError(undefined) }}
            >
              {t('new.cancel')}
            </button>
            <button
              type="button"
              className={css.primaryButton}
              disabled={newProjectPending || newProjectPath.trim() === ''}
              onClick={() => { void submitNewProject() }}
            >
              {t('board.projectCreate')}
            </button>
          </div>
        </div>
      )}

      {!archiveView && knownTags.length > 0 && (
        <div className={css.tagFilter} data-dsh-part="tag-filter">
          <span className={css.tagFilterLabel}>{t('board.tagFilter')}</span>
          {knownTags.map(tag => {
            const active = tagFilter.includes(tag.name)
            return (
              <button
                key={tag.name}
                type="button"
                className={css.tagChip}
                data-dsh-part="tag-chip"
                data-tag-tone={tagTone(tag.name)}
                data-active={active ? 'true' : undefined}
                aria-pressed={active}
                title={tag.promptPrefix === undefined ? tag.name : tag.promptPrefix}
                onClick={() => { toggleTag(tag.name) }}
              >
                {tag.name}
              </button>
            )
          })}
          {/* The row can only shrink through the manager: without it a label
              created once stays on the board forever. */}
          <button
            type="button"
            className={css.linkButton}
            data-dsh-part="tag-manage"
            onClick={() => { setShowTagManager(true) }}
          >
            {t('board.tagManage')}
          </button>
          {tagFilter.length > 0 && (
            <button type="button" className={css.linkButton} onClick={() => { setTagFilter([]) }}>
              {t('board.tagFilterClear')}
            </button>
          )}
        </div>
      )}

      {snapshot.transportError !== undefined && (
        <div className={css.formError}>
          {t('board.hostError', { error: snapshot.transportError })}{' '}
          <button type="button" className={css.linkButton} onClick={() => { void controller.retryHostSync() }}>
            {t('board.retryHost')}
          </button>
        </div>
      )}

      <div className={css.columns}>
        {archiveView ? (
          <section className={css.column} data-status="archived" data-dsh-part="column">
            <header className={css.columnHeader}>
              <h3 className={css.columnTitle}>{t('board.archive')}</h3>
              <span className={css.columnCount}>{visible.length}</span>
            </header>
            <div className={css.cards}>
              {renderColumnBands(ARCHIVE_COLUMN, visible, false, true)}
              {visible.length === 0 && (
                <div className={css.columnEmpty}>{tagFilter.length > 0 ? t('board.tagEmpty') : t('archive.empty')}</div>
              )}
            </div>
          </section>
        ) : visibleColumns(hiddenColumns).length === 0 ? (
          // Every column is hidden: the board says so instead of showing an
          // empty strip, and offers the way back.
          <div className={css.columnEmpty} data-dsh-part="columns-hidden">
            <p>{t('board.columnsAllHidden')}</p>
            <button type="button" className={css.ghostButton} onClick={showAllColumns}>
              {t('board.columnsShowAll')}
            </button>
          </div>
        ) : (
          visibleColumns(hiddenColumns).map(column => {
            const tasks = visible.filter(task => task.status === column.status)
            // Every manually reachable column accepts a drop; `running`
            // never does, because only the runner opens an execution.
            const isManualDropTarget = MANUAL_STATUSES.includes(column.status)
            const compact = compactColumns.includes(column.status)
            return (
              <section
                key={column.status}
                className={css.column}
                data-status={column.status}
                data-dsh-part="column"
                onDragOver={isManualDropTarget ? (event) => {
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                } : undefined}
                onDrop={isManualDropTarget ? (event) => {
                  event.preventDefault()
                  const taskId = event.dataTransfer.getData('text/plain')
                  if (!taskId) return
                  const dropped = snapshot.tasks.find(t => t.id === taskId)
                  if (dropped === undefined) return
                  if (dropped.status !== column.status) {
                    // The card comes from another column: the drop moves it
                    // here, exactly as it always did.
                    if (canMoveTask(dropped, column.status)) {
                      controller.moveTask(taskId, column.status)
                    }
                    return
                  }
                  // The card already belongs to this column. A drop ON a card
                  // is that card's own decision (it places the dragged card
                  // beside it), so it is already done by the time the event
                  // reaches the column. A drop on the column's empty space
                  // says the end of the column. The settled columns are
                  // grouped by recency, so their order is the run history's,
                  // not the operator's.
                  if (droppedOnCard(event)) return
                  if (!GROUPED_COLUMNS.has(column.status) && canReorderTask(dropped)) {
                    controller.reorderTask(taskId, undefined)
                  }
                } : undefined}
              >
                <header className={css.columnHeader}>
                  <span className={css.statusDot} data-status={column.status} aria-hidden="true" />
                  <h3 className={css.columnTitle}>
                    {t(STATUS_KEY[column.status])}
                  </h3>
                  <span className={css.columnCount}>{tasks.length}</span>
                  <button
                    type="button"
                    className={css.densityToggle}
                    data-dsh-part="density-toggle"
                    data-active={compact ? 'true' : undefined}
                    aria-pressed={compact}
                    title={compact ? t('board.density.comfortable') : t('board.density.compact')}
                    aria-label={compact ? t('board.density.comfortable') : t('board.density.compact')}
                    onClick={() => { toggleCompact(column.status) }}
                  >
                    {compact ? <IconExpandRows size={13} /> : <IconCompactRows size={13} />}
                  </button>
                </header>
                <div className={css.cards}>
                  {renderColumnBands(column.status, tasks, compact, false)}
                  {tasks.length === 0 && (
                    <div className={css.columnEmpty}>
                      {tagFilter.length > 0
                        ? t('board.tagEmpty')
                        : t('board.empty')}
                    </div>
                  )}
                </div>
              </section>
            )
          })
        )}
      </div>

      {detailTask !== undefined && detailPresence.mounted && (
        <TaskDetail controller={controller} task={detailTask} phase={detailPresence.phase} />
      )}
      {newTaskPresence.mounted && (
        <NewTaskModal
          controller={controller}
          {...(shownProjectIds.length === 1 ? { defaultWorkspaceId: shownProjectIds[0] } : {})}
          onClose={() => { setShowNew(false) }}
          phase={newTaskPresence.phase}
        />
      )}
      {tagManagerPresence.mounted && (
        <TagManagerModal
          controller={controller}
          onClose={() => { setShowTagManager(false) }}
          phase={tagManagerPresence.phase}
        />
      )}
      {columnPickerPresence.mounted && (
        <ColumnPickerModal
          hidden={hiddenColumns}
          counts={columnCounts}
          onToggle={toggleColumn}
          onShowAll={showAllColumns}
          onClose={() => { setShowColumnPicker(false) }}
          phase={columnPickerPresence.phase}
        />
      )}
      {projectPickerPresence.mounted && (
        <ProjectPickerModal
          key={projectPickerKey}
          projects={projects}
          selected={shownProjectIds}
          counts={projectCounts}
          onApply={applyProjects}
          onCancel={() => { setShowProjectPicker(false) }}
          {...(canCreateProject
            ? {
              onCreateProject: () => {
                setShowProjectPicker(false)
                setNewProjectError(undefined)
                setShowNewProject(true)
              },
            }
            : {})}
          phase={projectPickerPresence.phase}
        />
      )}
      {configuration !== undefined && configurationPresence.mounted && (
        <ConfigurationModal
          configuration={configuration}
          onClose={() => { setShowConfiguration(false) }}
          phase={configurationPresence.phase}
        />
      )}
    </div>
  )
}
