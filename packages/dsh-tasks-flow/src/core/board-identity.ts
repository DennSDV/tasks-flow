/**
 * The board's own identity, in the words a model must read it in.
 *
 * Two task boards can be mounted in ONE DSH profile at the same time: this
 * plugin's Tasks Flow board and the upstream Task Board. Both register a
 * model-visible tool family, so a session can see sixteen task tools at once.
 * Until this module existed the two families carried byte-identical tool
 * descriptions, so nothing in the prompt told the model which board it was
 * holding. An agent that could not find its card on the board it asked about
 * re-created it on the other one, and the copy became a second, unlinked card
 * nobody could find again.
 *
 * The identity is therefore stated three times over - by name, by package and
 * by ledger path - because the model has to be able to tell the boards apart
 * from the tool description alone. The upstream board owns `task_board_*`,
 * `dsh.taskBoard.v1` and `$DSH_HOME/task-board`; those identifiers belong to
 * another product and are named here only to draw the boundary.
 */
import { TASKS_FLOW_PACKAGE } from './package-name.ts'

/** The board's product name, as a model and a user both read it. */
export const TASKS_FLOW_BOARD_NAME = 'Tasks Flow'

/** The board's own on-disk ledger, by its path under the deployment home. */
export const TASKS_FLOW_BOARD_LEDGER = '$DSH_HOME/tasks-flow/ledger-v2.json'

/** The board's own npm package, the one the loader row mounts. */
export const TASKS_FLOW_BOARD_PACKAGE = TASKS_FLOW_PACKAGE

/**
 * One clause naming this board exactly, used wherever the model must be told
 * which board it is holding.
 */
export const TASKS_FLOW_BOARD_IDENTITY =
  `the ${TASKS_FLOW_BOARD_NAME} board (plugin ${TASKS_FLOW_BOARD_PACKAGE}, ledger ${TASKS_FLOW_BOARD_LEDGER})`

/**
 * The scope of the `tasks_flow_*` family: it reaches one board, and a card on
 * another board is not reachable through it.
 */
export const TASKS_FLOW_BOARD_SCOPE =
  `These tools reach ONE board: ${TASKS_FLOW_BOARD_IDENTITY}. Another board may be mounted in the same DSH profile under its own tool family (the upstream board serves its cards with the task_board_* tools and keeps its own ledger); that board's cards are not reachable here, and this board's cards are not reachable there.`

/**
 * The rule that stops the leak: a foreign card is reported through the board
 * that owns it, never copied onto this one.
 */
export const TASKS_FLOW_FOREIGN_CARD_RULE =
  'Never re-create a card that belongs to another board on this board: a copy is a second, unlinked card that no other tool can find and that the owning board never learns about. Read, edit and report a foreign card through that board\'s own tools.'

/**
 * The refusal a card id this board does not own gets.
 *
 * The id space of the two boards is disjoint and each board refuses the
 * other's ids, but a bare "no task with id X" reads as "this card does not
 * exist", and a model that believes that will create one. The refusal names
 * the board instead, and says what to do with the card.
 * @param taskId - the id the caller asked for.
 * @returns the model-facing refusal message.
 */
export function unknownCardMessage(taskId: string): string {
  return `no card with id ${taskId} on ${TASKS_FLOW_BOARD_IDENTITY}. This board only knows the cards it owns, so that id either does not exist or belongs to another board mounted in this profile. Work with such a card through the board that owns it - do not create a copy of it here.`
}

/**
 * The refusal a parent id this board does not own gets.
 * @param parentId - the id the caller offered as the parent.
 * @returns the model-facing refusal message.
 */
export function unknownParentMessage(parentId: string): string {
  return `no card with id ${parentId} on ${TASKS_FLOW_BOARD_IDENTITY}, so it cannot be a parent here. The parent card may live on another board mounted in this profile; create the card on the board that owns that card instead of attaching a copy of it here.`
}

/**
 * The board identity a tool result carries, so a model reading a result (not
 * a description) also learns which board answered.
 * @returns the identity fields.
 */
export function boardIdentityView(): Record<string, unknown> {
  return {
    board: TASKS_FLOW_BOARD_NAME,
    boardPackage: TASKS_FLOW_BOARD_PACKAGE,
    boardLedger: TASKS_FLOW_BOARD_LEDGER,
  }
}
