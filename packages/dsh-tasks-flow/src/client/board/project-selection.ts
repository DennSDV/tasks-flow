/**
 * Project partition of the board: which projects the columns show.
 *
 * The board used to offer one project at a time through a dropdown, and the
 * choice died with the window: every new visit started from "all projects"
 * again, and an operator who works in two projects had to switch back and
 * forth to see both. The partition is therefore a *set* of projects, and it is
 * a per-browser view choice, exactly like the visible columns, the per-column
 * density and the source-group folds next to it: it belongs to the browser
 * that made it, not to the Host ledger, and no card is moved, deleted or
 * hidden by it.
 *
 * The choice is written to the browser under {@link SELECTED_PROJECTS_KEY} and
 * read back when the board opens again, so the same projects are on screen
 * after every reload.
 *
 * @module @local/dsh-tasks-flow/client/board/project-selection
 */

/** Browser storage key of the project selection. */
export const SELECTED_PROJECTS_KEY = 'dsh.tasksFlow.selectedProjects.v1'

/** One project the board can show. */
export interface BoardProject {
  /** The workspace id the cards of this project carry. */
  workspaceId: string
  /** The project's display name. */
  title: string
}

/**
 * Read the projects the operator chose.
 *
 * A missing, unreadable or malformed value yields `undefined`, which means
 * "no choice was made yet" and resolves to every known project. A stored list
 * that names no known project at all resolves the same way: a stale choice
 * (a project that was removed meanwhile) never leaves the board empty.
 * @param storage - browser storage (absent outside a browser).
 * @returns the chosen workspace ids, or `undefined` when nothing was chosen.
 */
export function readSelectedProjects(storage: Pick<Storage, 'getItem'> | undefined): string[] | undefined {
  try {
    const raw = storage?.getItem(SELECTED_PROJECTS_KEY)
    if (raw === null || raw === undefined) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return undefined
    return parsed.filter((entry): entry is string => typeof entry === 'string')
  } catch {
    return undefined
  }
}

/**
 * Persist the chosen projects; a storage failure (quota, privacy mode) only
 * loses the choice, never the board.
 * @param storage - browser storage (absent outside a browser).
 * @param projects - the chosen workspace ids.
 */
export function writeSelectedProjects(storage: Pick<Storage, 'setItem'> | undefined, projects: readonly string[]): void {
  try {
    storage?.setItem(SELECTED_PROJECTS_KEY, JSON.stringify([...projects]))
  } catch {
    // View preference only: the board keeps working with the in-memory choice.
  }
}

/**
 * The projects the board actually shows.
 *
 * A board that knows no project yet shows nothing to partition (the Host has
 * not published its workspace list), and a choice that names no known project
 * falls back to all of them: a partition that matches nothing is a dead end,
 * not a view.
 * @param stored - the chosen workspace ids, or `undefined` when nothing was chosen.
 * @param known - the workspace ids the Host published.
 * @returns the workspace ids on screen, in the Host's order.
 */
export function resolveSelectedProjects(stored: readonly string[] | undefined, known: readonly string[]): string[] {
  if (known.length === 0) return []
  if (stored === undefined) return [...known]
  const chosen = known.filter(id => stored.includes(id))
  return chosen.length === 0 ? [...known] : chosen
}

/**
 * Tick or untick one project.
 *
 * The last ticked project stays ticked: a board that shows no project at all
 * shows no cards either, and the operator would have to guess how to get the
 * board back.
 * @param selected - the currently ticked projects.
 * @param projectId - the project to toggle.
 * @returns the new ticked set, in the order it was ticked.
 */
export function toggleProject(selected: readonly string[], projectId: string): string[] {
  if (selected.includes(projectId)) {
    if (selected.length === 1) return [...selected]
    return selected.filter(id => id !== projectId)
  }
  return [...selected, projectId]
}

/**
 * Whether a card belongs to one of the shown projects.
 *
 * A card of a project the Host never published cannot be partitioned, and a
 * card without a project at all belongs to none of them: both stay on the
 * board, so choosing projects never loses a card.
 * @param workspaceId - the card's workspace id, if it has one.
 * @param selected - the projects on screen.
 * @param known - the workspace ids the Host published.
 * @returns whether the card belongs to a shown project.
 */
export function matchesProjectSelection(
  workspaceId: string | undefined,
  selected: ReadonlySet<string>,
  known: ReadonlySet<string>,
): boolean {
  if (selected.size === 0) return true
  if (workspaceId === undefined) return true
  if (!known.has(workspaceId)) return true
  return selected.has(workspaceId)
}
