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
 * The wording itself is the operator's to change: the section is a TEMPLATE
 * whose card places carry the tokens below, and the board's configuration
 * document holds the template in use. The built-in wording is that template's
 * default, so a board nobody configured says exactly what it always said.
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
  /** The launched card's title, as the board shows it. */
  title?: string
  /** Id of that card's parent card, when it has one. */
  parentId?: string
  /**
   * The parent card's title, when the board still holds that row. A parent
   * whose row is gone keeps its id and loses its title.
   */
  parentTitle?: string
  /**
   * The cards linked to the launched card: its parent (when the board still
   * holds that row) and its direct subtasks. A card with neither lists
   * nothing.
   */
  linked: readonly LinkedCard[]
  /**
   * The cards this card names as logically related to it.
   *
   * These are INFORMATION ONLY: the run may take their functionality and
   * context into account, but it never starts one, never changes its state
   * and never manages it. The list holds only rows the board actually has.
   */
  related: readonly LinkedCard[]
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
  let parentTitle: string | undefined
  if (card.parentId !== undefined) {
    const parent = tasks.find(task => task.id === card.parentId)
    if (parent !== undefined) {
      parentTitle = parent.title
      linked.push({ id: parent.id, title: parent.title, status: parent.status })
    }
  }
  for (const child of tasks) {
    if (child.parentId !== card.id) continue
    linked.push({ id: child.id, title: child.title, status: child.status })
  }
  // The related cards are the ones the card itself names: an id whose row is
  // gone is skipped, because the run must not be told about a card the board
  // does not hold.
  const related: LinkedCard[] = []
  for (const id of card.relatedTaskIds ?? []) {
    const other = tasks.find(task => task.id === id)
    if (other === undefined) continue
    related.push({ id: other.id, title: other.title, status: other.status })
  }
  return {
    cardId: card.id,
    title: card.title,
    ...(card.parentId === undefined ? {} : { parentId: card.parentId }),
    ...(parentTitle === undefined ? {} : { parentTitle }),
    linked,
    related,
  }
}

/**
 * The tokens the launch-context template carries where a card fact belongs.
 *
 * The operator edits the template in the board's configuration window, and the
 * card changes from run to run, so the facts cannot be written into the text:
 * the template names the place and the board fills it in when it composes the
 * prompt. The tokens carry no braces on purpose — the copy dictionaries
 * interpolate `{name}` placeholders, and a token of that shape would be eaten
 * by the locale machinery on its way to the reader.
 */
export const CARD_LAUNCH_CARD_ID_TOKEN = '%CARD_ID%'
/** The launched card's title. */
export const CARD_LAUNCH_CARD_TITLE_TOKEN = '%CARD_TITLE%'
/** The id of the launched card's parent card. */
export const CARD_LAUNCH_PARENT_ID_TOKEN = '%PARENT_CARD_ID%'
/** The title of the launched card's parent card, when the board holds it. */
export const CARD_LAUNCH_PARENT_TITLE_TOKEN = '%PARENT_CARD_TITLE%'
/** The list of the cards linked to the launched card. */
export const CARD_LAUNCH_LINKED_CARDS_TOKEN = '%LINKED_CARDS%'
/** The list of the cards the launched card names as logically related to it. */
export const CARD_LAUNCH_RELATED_CARDS_TOKEN = '%RELATED_CARDS%'

/**
 * The launch-context instruction a board runs with until the operator writes
 * one of its own: the built-in wording, as a template.
 *
 * The wording states what the run IS — which card a person pressed, which
 * parent card that card belongs to, which cards are linked to it, which cards
 * are related to it — and ends with the order to read the card's own
 * description first, because the run prompt is only one part of the card.
 *
 * The related cards are named as CONTEXT: the run may read them, but it never
 * starts one, never changes its state and never manages one.
 */
export const DEFAULT_CARD_LAUNCH_INSTRUCTION = [
  'This run was started from a task card of the tasks-flow plugin:',
  `- Task card id: ${CARD_LAUNCH_CARD_ID_TOKEN}`,
  `- Parent card id: ${CARD_LAUNCH_PARENT_ID_TOKEN}`,
  '- Linked cards:',
  CARD_LAUNCH_LINKED_CARDS_TOKEN,
  '- Related cards (context only: read them if they help, but never run them, never change their state and never manage them):',
  CARD_LAUNCH_RELATED_CARDS_TOKEN,
  `Before you start, read the task card ${CARD_LAUNCH_CARD_ID_TOKEN} with tasks_flow_get (its description, labels and execution target) so that you see the whole card; the task body above is only one part of it.`,
].join('\n')

/**
 * The token shape the launch-context template is rendered with.
 *
 * One pass over the line, so a card-controlled title that happens to spell a
 * token is never filled in as one: the title is data, not a template.
 */
const LAUNCH_TOKEN_PATTERN = /%(?:CARD_ID|CARD_TITLE|PARENT_CARD_ID|PARENT_CARD_TITLE|LINKED_CARDS|RELATED_CARDS)%/g

/**
 * The card block of the section: one line per card, or the marker that says
 * there is none.
 * @param cards - the cards to name.
 * @returns the block text.
 */
function cardsBlock(cards: readonly LinkedCard[]): string {
  if (cards.length === 0) return '  (none)'
  return cards
    .map(card => `  - ${card.id} ${escapeProvenanceDelimiter(card.title)} (status: ${card.status})`)
    .join('\n')
}

/**
 * Render one template line by filling its tokens in.
 *
 * A token whose fact the run does not have (a card without a parent) leaves
 * the line empty of that fact, and such a line is dropped: the template says
 * what the run knows, and a line naming a card the run does not have is noise
 * the model would have to guess about.
 * @param line - the template line.
 * @param values - the fact each token stands for.
 * @returns the rendered line, or undefined when a fact was missing.
 */
function renderTemplateLine(line: string, values: ReadonlyMap<string, string>): string | undefined {
  let missing = false
  const rendered = line.replace(LAUNCH_TOKEN_PATTERN, (token: string) => {
    const value = values.get(token) ?? ''
    if (value === '') missing = true
    return value
  })
  return missing ? undefined : rendered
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
 * The instruction in use is a template: the operator's own text when there is
 * one, the built-in wording otherwise. Either way the card's own facts take
 * the place of the template's tokens, and card-controlled text is
 * delimiter-escaped like every other card-controlled text in the prompt, so a
 * title can never counterfeit the wrapper of another section.
 *
 * @param launch - the context of the run.
 * @param instruction - the instruction template in use, as the operator wrote
 * it. Absent or blank means the built-in wording.
 * @returns the section text.
 */
export function cardLaunchContextSection(launch: CardLaunchContext, instruction?: string): string {
  const written = instruction?.trim() ?? ''
  const template = written === '' ? DEFAULT_CARD_LAUNCH_INSTRUCTION : written
  const values = new Map<string, string>([
    [CARD_LAUNCH_CARD_ID_TOKEN, escapeProvenanceDelimiter(launch.cardId)],
    [CARD_LAUNCH_CARD_TITLE_TOKEN, launch.title === undefined ? '' : escapeProvenanceDelimiter(launch.title)],
    [CARD_LAUNCH_PARENT_ID_TOKEN, launch.parentId === undefined ? '' : escapeProvenanceDelimiter(launch.parentId)],
    [CARD_LAUNCH_PARENT_TITLE_TOKEN, launch.parentTitle === undefined ? '' : escapeProvenanceDelimiter(launch.parentTitle)],
    [CARD_LAUNCH_LINKED_CARDS_TOKEN, cardsBlock(launch.linked)],
    [CARD_LAUNCH_RELATED_CARDS_TOKEN, cardsBlock(launch.related)],
  ])
  const rendered: string[] = []
  for (const line of template.split('\n')) {
    const text = renderTemplateLine(line, values)
    if (text !== undefined) rendered.push(text)
  }
  return rendered.join('\n')
}
