/**
 * The launch context of a card-originated run.
 *
 * A person who presses Run on a card in the board launches work whose card the
 * session cannot see: the prompt carries the card's run-prompt text and
 * nothing else. This module is the single place where the board says what such
 * a run IS — which card was launched, which parent card it belongs to, and
 * which cards are linked to it — so every launch entry (the card's own Run
 * button, a run started from the parent's element, a re-run) hands the model
 * the same facts in the same words.
 *
 * Pure logic: no cordis, no runtime imports, so the Host and the tests share
 * exactly one collector.
 */
import type { TasksFlowLaunchTrigger } from './extension.ts'
import { escapeProvenanceDelimiter } from './provenance.ts'
import type { TaskRecord, TaskStatus } from './tasks.ts'

/** One card linked to the launched card. */
export interface LinkedCard {
  /** Id of the linked card. */
  id: string
  /** Its title, as the board shows it. */
  title: string
  /** Its column, so the model can tell a fresh card from a settled one. */
  status: TaskStatus
}

/**
 * The context one card-originated run carries into its prompt.
 *
 * It is a value, not a card: the card's own content may still change while the
 * run is in flight, and the prompt has to state what the run was launched
 * from, not what the board holds later.
 */
export interface CardLaunchContext {
  /** Id of the card the run was launched from. */
  cardId: string
  /** Id of that card's parent card, when it has one. */
  parentId?: string
  /**
   * The cards linked to the launched card: its parent (when the board still
   * holds that row) and its direct subtasks. A card with neither lists
   * nothing.
   */
  linked: readonly LinkedCard[]
}

/**
 * Whether a launch was pressed on a card in the board.
 *
 * The board's own run and re-run buttons arrive without a trigger (the browser
 * action route) and are therefore the card surface; a rework arrives the same
 * way but is a provider's own request, not a person's press on a card. The
 * model-visible run tool says `tool`, and a due schedule says `schedule`:
 * neither was pressed on a card, so neither carries the launch context — their
 * prompts stay exactly what they were before this context existed.
 *
 * @param trigger - the trigger the launch arrived with, if the caller named one.
 * @returns whether the launch came from the board's own card surface.
 */
export function isCardLaunchTrigger(trigger: TasksFlowLaunchTrigger | undefined): boolean {
  return trigger === undefined || trigger === 'manual' || trigger === 'rerun'
}

/**
 * Collect the launch context of one card out of the board's cards.
 *
 * The parent id is the one the card itself records, even when the board no
 * longer holds that row: the model needs the id the card points at. The linked
 * list holds only rows the board actually has.
 *
 * @param tasks - every card the board holds.
 * @param cardId - the card the run was launched from.
 * @returns the context, or undefined when the card is not on the board.
 */
export function collectCardLaunchContext(tasks: readonly TaskRecord[], cardId: string): CardLaunchContext | undefined {
  const card = tasks.find(task => task.id === cardId)
  if (card === undefined) return undefined
  const linked: LinkedCard[] = []
  if (card.parentId !== undefined) {
    const parent = tasks.find(task => task.id === card.parentId)
    if (parent !== undefined) linked.push({ id: parent.id, title: parent.title, status: parent.status })
  }
  for (const child of tasks) {
    if (child.parentId !== card.id) continue
    linked.push({ id: child.id, title: child.title, status: child.status })
  }
  return {
    cardId: card.id,
    ...(card.parentId === undefined ? {} : { parentId: card.parentId }),
    linked,
  }
}

/**
 * Render the launch-context section of a card-originated run's prompt.
 *
 * The section states what the run IS: which card a person pressed, which
 * parent card that card belongs to, and which cards are linked to it. It ends
 * with the instruction to read the card's description first, because the run
 * prompt is only one part of the card — the model must see the whole card
 * before it acts on it.
 *
 * Card titles are card-controlled text, so they are delimiter-escaped like
 * every other card-controlled text in the prompt.
 *
 * @param launch - the context of the run.
 * @returns the section text.
 */
export function cardLaunchContextSection(launch: CardLaunchContext): string {
  const lines = [
    'This run was started from a task card of the tasks-flow plugin:',
    `- Task card id: ${launch.cardId}`,
  ]
  if (launch.parentId !== undefined) lines.push(`- Parent card id: ${launch.parentId}`)
  lines.push('- Linked cards:')
  if (launch.linked.length === 0) {
    lines.push('  (none)')
  } else {
    for (const card of launch.linked) {
      lines.push(`  - ${card.id} ${escapeProvenanceDelimiter(card.title)} (status: ${card.status})`)
    }
  }
  lines.push(`Before you start, read the task card ${launch.cardId} with tasks_flow_get (its description, labels and execution target) so that you see the whole card; the task body above is only one part of it.`)
  return lines.join('\n')
}
