/**
 * The project a card belongs to, and the repair of the cards that name none.
 *
 * A card is counted in a project, runs in a project, and is judged by that
 * project's test passport, so the board must always know which project a card
 * belongs to. Before this rule existed a card could be created without one: the
 * create dialog left the field at "most recent (default)", a root card written
 * through the agent tool inherited the workspace of the session that created it,
 * and a run of a card that named none landed in the workspace the deployment
 * touched last. The card then worked in a project nobody chose, which is what
 * made an escalated defect read the test passport of an unrelated repository.
 *
 * The rule is one refusal in the create use case (see
 * `core/use-cases/task-create.ts`) and one backfill of a stored document
 * ({@link assignMissingProjects}), so every writer shares it: the board's
 * dialog, the agent tool, an extension provider, the board's own bootstrap and
 * defect cards, and the import of an older document.
 *
 * Nothing here substitutes a project the caller did not name. The only two
 * sources of a card's project are the caller itself and the lineage the card
 * hangs under; the board's new-card defaults carry no project, and the project
 * of another card, of the running session, or of the last run never becomes the
 * project of a new card. Where a single project IS unambiguous it is offered as
 * a prefill, never as a fallback: the dialog fills in the one project the board
 * shows (`client/board/project-selection.ts`), and a card created out of another
 * structure inherits that card's project.
 *
 * @module @local/dsh-tasks-flow/core/card-project
 */
import { cardScopeOf } from './card-number.ts'
import { normalizeTargetId, type TaskRecord } from './tasks.ts'

/**
 * The refusal a create gets when no project is named for the new card.
 *
 * A finished sentence in the board's own vocabulary: the ledger throws it, the
 * HTTP layer answers it as a rejected action, the agent tools serve it to a
 * model, and the dialog shows its localized twin (`new.workspaceRequired`)
 * before the request is ever sent, so an operator rarely reads this text.
 */
export const CARD_PROJECT_REQUIRED = 'a card must name its project: choose a project for the new card'

/** What one backfill did: the repaired cards and the ids it moved. */
export interface ProjectBackfill {
  /** The cards of the document, every migrated one naming a project. */
  tasks: TaskRecord[]
  /** The ids of the cards that got a project they did not name, in board order. */
  moved: string[]
}

/**
 * Give every card that names no project the project it belongs to.
 *
 * A card already naming one is never touched — not by this rule, and not when
 * the project it names is one the Host no longer publishes: a card of a removed
 * project still belongs to that project, and moving it would silently recost
 * its number and its test passport.
 *
 * A card that names none is put into the project it is already counted in, which
 * is the one the nearest card above it names (`cardScopeOf`): a task under a
 * feature of a project belongs to that project whatever the migration target
 * happens to be, and the numbering rule has been counting it there all along.
 *
 * A card with no project anywhere above it — the root card written before the
 * create refused it — joins {@link ProjectBackfill.fallback}, the deployment's
 * current project. A deployment that names none leaves the card alone rather
 * than inventing a project for it, so the same document loaded twice lands in
 * the same state either way.
 *
 * The repair is idempotent: it writes only the cards that name no project, so a
 * second run moves nothing, and it is safe on a document of any generation.
 * Archived cards are migrated with the rest — they come back to the board when
 * restored, and a restored card without a project would run wherever the
 * deployment last touched.
 * @param tasks - the cards of the document, in board order.
 * @param fallback - the current project to move the projectless cards into.
 * @returns the repaired cards and the ids that were moved.
 */
export function assignMissingProjects(
  tasks: readonly TaskRecord[],
  fallback: string | undefined,
): ProjectBackfill {
  const index = new Map(tasks.map(task => [task.id, task]))
  const target = normalizeTargetId(fallback)
  const moved: string[] = []
  const repaired = tasks.map(task => {
    if (normalizeTargetId(task.workspaceId) !== undefined) return task
    const lineage = cardScopeOf(tasks, task, index)
    const project = lineage !== '' ? lineage : target
    if (project === undefined) return task
    moved.push(task.id)
    return { ...task, workspaceId: project }
  })
  return { tasks: repaired, moved }
}
