/**
 * The number of a card inside its project.
 *
 * Every card carries a number that is assigned once, at creation, and never
 * changes afterwards. The number is scoped to the project the card is counted
 * in, so every project numbers its own cards continuously from 1.
 *
 * The project of a card is not only what the card says about itself: a card
 * that names no project is counted in the project of the card it hangs under.
 * A subtask of a feature of a project belongs to that project even when the
 * subtask never stored a project of its own, and that is the rule that keeps
 * the numbering whole: without it, a subtask lands outside the project it
 * belongs to, takes a number of its own, and the project shows two cards under
 * one number.
 *
 * The number is unique INSIDE its project: a project never shows two cards
 * under one number, and two different projects may both hold number 13. The
 * rule is a property of the stored document, so the ledger enforces it on every
 * write (see `assignMissingNumbers` and `cardNumberConflicts`), and a card that
 * moves into a project that already uses its number is re-numbered there.
 *
 * A card that names NO project - neither itself nor anywhere above it - is the
 * one exception, and it is the exception that made the operator see two cards
 * under one number: such a card floats on the board next to every project (the
 * board shows them all side by side), so its number may not repeat a number any
 * other card carries. The projects keep their numbers; a card without a project
 * yields to them.
 *
 * The rules are pure and live apart from the ledger and the board so both
 * halves agree on them: the Host mints the number and back-fills the documents
 * written before the field existed, and the browser only paints the label.
 *
 * @module @local/dsh-tasks-flow/core/card-number
 */
import type { TaskRecord } from './tasks.ts'

/** The scope of the cards that name no project. */
export const LOOSE_SCOPE = ''

/** The fields of a card the numbering rules read. */
export type ScopedCard = Pick<TaskRecord, 'id' | 'parentId' | 'workspaceId' | 'number'>

/**
 * The project a card names itself: its workspace, or none.
 *
 * Absent and blank both mean "no project", so a card whose workspace was
 * cleared counts with the cards that name none - unless the card it hangs
 * under names one (see {@link cardScopeOf}).
 * @param task - the card, or just its workspace id.
 * @returns the scope key the card names; the empty string is the bucket of the
 * cards without a project.
 */
export function numberScopeOf(task: Pick<TaskRecord, 'workspaceId'>): string {
  return task.workspaceId ?? ''
}

/**
 * The project a card is counted in: the one it names itself, or the one the
 * nearest card above it names.
 *
 * The walk up the parents is the rule that keeps a project whole: a card that
 * hangs under a card of a project is counted in that project, so the project
 * numbers its features, its tasks and its bugs in one sequence. A card that
 * names no project anywhere above it counts with the cards that name none.
 * @param tasks - every card of the board.
 * @param card - the card whose project is read.
 * @param index - the id lookup of the board, when the caller already has one.
 * @returns the scope key the card is counted in; the empty string is the
 * bucket of the cards without a project.
 */
export function cardScopeOf(
  tasks: readonly ScopedCard[],
  card: ScopedCard,
  index?: ReadonlyMap<string, ScopedCard>,
): string {
  const own = numberScopeOf(card)
  if (own !== '') return own
  const byId = index ?? new Map(tasks.map(task => [task.id, task]))
  const seen = new Set<string>([card.id])
  let current = card.parentId === undefined ? undefined : byId.get(card.parentId)
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id)
    const scope = numberScopeOf(current)
    if (scope !== '') return scope
    current = current.parentId === undefined ? undefined : byId.get(current.parentId)
  }
  return LOOSE_SCOPE
}

/**
 * The project every card of the board is counted in.
 * @param tasks - every card of the board.
 * @returns the scope key per card id.
 */
export function scopesOf(tasks: readonly ScopedCard[]): Map<string, string> {
  const index = new Map(tasks.map(task => [task.id, task]))
  const scopes = new Map<string, string>()
  for (const task of tasks) scopes.set(task.id, cardScopeOf(tasks, task, index))
  return scopes
}

/** Whether a stored value is a number this build can keep as a card number. */
export function isCardNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

/**
 * The numbers a project already hands out: the set every card of that project
 * occupies.
 * @param tasks - every card of the board.
 * @param scope - the project to read; the empty string reads the bucket of the
 * cards that name no project.
 * @returns the numbers taken inside that project.
 */
export function scopeNumbers(tasks: readonly ScopedCard[], scope: string): Set<number> {
  const scopes = scopesOf(tasks)
  const taken = new Set<number>()
  for (const task of tasks) {
    if ((scopes.get(task.id) ?? LOOSE_SCOPE) !== scope) continue
    if (!isCardNumber(task.number)) continue
    taken.add(task.number)
  }
  return taken
}

/**
 * Every number the board carries: the numbers of all projects and of the cards
 * without a project.
 * @param tasks - every card of the board.
 * @returns the numbers taken on the whole board.
 */
export function boardNumbers(tasks: readonly ScopedCard[]): Set<number> {
  const taken = new Set<number>()
  for (const task of tasks) {
    if (!isCardNumber(task.number)) continue
    taken.add(task.number)
  }
  return taken
}

/**
 * The numbers a card may not carry in the scope it is counted in.
 *
 * A card of a project may not repeat a number of that project, and it may not
 * repeat a number of the cards without a project either: those cards float on
 * the board next to every project, so the two stand side by side. A card
 * without a project may not repeat a number any card carries.
 * @param tasks - every card of the board.
 * @param scope - the scope the card is counted in; the empty string is the
 * bucket of the cards without a project.
 * @returns the numbers the card may not use there.
 */
export function forbiddenNumbers(tasks: readonly ScopedCard[], scope: string): Set<number> {
  if (scope === LOOSE_SCOPE) return boardNumbers(tasks)
  const taken = scopeNumbers(tasks, scope)
  for (const number of scopeNumbers(tasks, LOOSE_SCOPE)) taken.add(number)
  return taken
}

/**
 * The number a new card of this project gets: one past the highest number the
 * project already carries, or 1 when it carries none.
 *
 * Numbers below the highest one are never handed out again, so deleting a card
 * leaves a gap instead of renumbering the cards around it: a number that ever
 * appeared on screen keeps pointing at the same card.
 *
 * A card without a project is numbered above every number the board carries:
 * it floats next to every project, so it takes a number no card holds.
 * @param tasks - every card of the board.
 * @param scope - the scope the card is counted in.
 * @returns the next free number of that scope.
 */
export function nextCardNumber(tasks: readonly ScopedCard[], scope: string): number {
  const taken = scopeNumbers(tasks, scope)
  let highest = 0
  for (const number of taken) {
    if (number > highest) highest = number
  }
  if (scope === LOOSE_SCOPE) {
    // The cards without a project share the space of the whole board: their
    // number must not repeat a number any project already shows.
    for (const number of boardNumbers(tasks)) {
      if (number > highest) highest = number
    }
    return highest + 1
  }
  return highest + 1
}

/**
 * The number a card may carry in a scope: the one it already has while that
 * number is still free in the scope it moves into, or a fresh free number of
 * that scope.
 *
 * This is the rule that keeps the number unique inside a project without
 * renumbering the cards that already live there: a card that changes its
 * project keeps its number when the new project does not use it yet, and is
 * re-numbered inside the new project when it does.
 * @param tasks - every card of the board.
 * @param scope - the scope the card is counted in from now on.
 * @param preferred - the number the card carries today, if any.
 * @param exceptId - the card being moved; its own number does not block it.
 * @returns the number the card carries in that scope.
 */
export function freeCardNumber(
  tasks: readonly ScopedCard[],
  scope: string,
  preferred: number | undefined,
  exceptId?: string,
): number {
  const others = tasks.filter(task => task.id !== exceptId)
  const taken = forbiddenNumbers(others, scope)
  if (preferred !== undefined && isCardNumber(preferred) && !taken.has(preferred)) return preferred
  // The next number is one past the highest one the scope carries, so a
  // number that was handed out is never handed out again; the loop only
  // matters for a document that carries a gap the maximum does not describe.
  let number = nextCardNumber(others, scope)
  while (taken.has(number)) number += 1
  return number
}

/**
 * A project and a number that more than one card carries.
 */
export interface CardNumberConflict {
  /** The project the clash happens in (the empty string is the loose bucket). */
  scope: string
  /** The number both cards claim. */
  number: number
  /** The ids of the cards that claim it, in ledger order. */
  ids: string[]
}

/**
 * The number clashes inside the document: every (project, number) pair that
 * more than one card carries, and every number a card without a project
 * repeats.
 *
 * The ledger calls this on the document it is about to store, so a document
 * that breaks the uniqueness rule is repaired (or refused) instead of reaching
 * the board with two cards under one number.
 * @param tasks - every card of the board.
 * @returns the clashes, empty when the document numbers every project well.
 */
export function cardNumberConflicts(tasks: readonly ScopedCard[]): CardNumberConflict[] {
  const scopes = scopesOf(tasks)
  const byNumber = new Map<number, { scope: string; id: string }[]>()
  for (const task of tasks) {
    if (!isCardNumber(task.number)) continue
    const holders = byNumber.get(task.number) ?? []
    holders.push({ scope: scopes.get(task.id) ?? LOOSE_SCOPE, id: task.id })
    byNumber.set(task.number, holders)
  }
  const conflicts: CardNumberConflict[] = []
  for (const [number, holders] of byNumber) {
    if (holders.length < 2) continue
    const byScope = new Map<string, string[]>()
    for (const holder of holders) {
      const ids = byScope.get(holder.scope) ?? []
      ids.push(holder.id)
      byScope.set(holder.scope, ids)
    }
    // Two cards of one project claim one number: the clash stays inside that
    // project.
    for (const [scope, ids] of byScope) {
      if (ids.length > 1) conflicts.push({ scope, number, ids })
    }
    // A card without a project floats on the board next to every project, so
    // its number clashes with every other card that carries it - including a
    // card of a project.
    const loose = byScope.get(LOOSE_SCOPE) ?? []
    if (loose.length > 0 && holders.length > loose.length) {
      conflicts.push({ scope: LOOSE_SCOPE, number, ids: holders.map(holder => holder.id) })
    }
  }
  return conflicts
}

/**
 * Whether every project of the document numbers its cards distinctly, and the
 * cards without a project repeat no number at all.
 * @param tasks - every card of the board.
 * @returns true when no two cards that the board shows side by side share a
 * number.
 */
export function hasUniqueCardNumbers(tasks: readonly ScopedCard[]): boolean {
  return cardNumberConflicts(tasks).length === 0
}

/**
 * The short marker the board paints in front of a title. The hash keeps the
 * number readable as a number rather than as part of the title text.
 * @param number - the card number.
 * @returns the label, such as `#12`.
 */
export function cardNumberLabel(number: number): string {
  return `#${String(number)}`
}

/**
 * The card number a filter query names.
 *
 * A hash followed by digits is how the board writes a number on screen, so a
 * query of that shape names ONE card: the reader typed the label they see in
 * front of a title and asks for that card. The number therefore stands for the
 * card that carries it, not for the characters `#35` that a title or a
 * description may happen to hold.
 *
 * A query of any other shape names no number: a bare `35` is a text needle
 * like any other, and so is a hash followed by something that is not a number.
 * @param query - the operator's filter text.
 * @returns the number the query names, or undefined when it names none.
 */
export function cardNumberQuery(query: string): number | undefined {
  const trimmed = query.trim()
  if (!/^#\d+$/.test(trimmed)) return undefined
  const number = Number(trimmed.slice(1))
  return isCardNumber(number) ? number : undefined
}

/**
 * The cards of one project, the ones that NAME that project first.
 *
 * The order is stable: a card that names the project keeps its place among
 * its own kind, and a card that only reaches the project through the card it
 * hangs under follows it.
 * @param cards - the cards of one project, in ledger order.
 * @returns the same cards, the ones naming the project first.
 */
function ownFirst(cards: readonly TaskRecord[]): TaskRecord[] {
  const own: TaskRecord[] = []
  const inherited: TaskRecord[] = []
  for (const card of cards) {
    if (numberScopeOf(card) === LOOSE_SCOPE) inherited.push(card)
    else own.push(card)
  }
  return [...own, ...inherited]
}

/**
 * Number the cards of a document written before the field existed, and repair
 * the numbering the board can no longer trust.
 *
 * A card of a project keeps the number it carries when that number is still
 * free inside its project; a card without one, or one whose number repeats an
 * earlier card of the same project, is numbered after the highest number the
 * project carries at that point. Cards are visited in ledger order, so the
 * same document always back-fills to the same numbers.
 *
 * A card that names no project is numbered after every number the board
 * carries, because it floats next to every project: it may not repeat a number
 * a project already shows, so the projects keep their numbers and the card
 * without a project is the one that yields.
 *
 * The result is the document the ledger stores: every card carries a number and
 * no two cards the board shows side by side share one. The repair touches
 * nothing but the `number` field, so links between cards (which name ids, not
 * numbers) keep pointing at the same cards.
 *
 * The board only ever back-fills, it never renumbers: a card that already shows
 * a number keeps it, which is what makes the number immutable in practice.
 * @param tasks - the cards of the board, in ledger order.
 * @returns the cards with a number on every one of them.
 */
export function assignMissingNumbers(tasks: readonly TaskRecord[]): TaskRecord[] {
  const scopes = scopesOf(tasks)
  const assigned = new Map<string, number>()
  const projectScopes = new Map<string, TaskRecord[]>()
  const looseCards: TaskRecord[] = []
  for (const task of tasks) {
    const scope = scopes.get(task.id) ?? LOOSE_SCOPE
    if (scope === LOOSE_SCOPE) {
      looseCards.push(task)
      continue
    }
    const cards = projectScopes.get(scope) ?? []
    cards.push(task)
    projectScopes.set(scope, cards)
  }
  // The numbers the whole board carries today. A card that needs a number it
  // cannot keep takes one above them all: a number that was ever shown keeps
  // pointing at the card it was shown on.
  let boardMax = 0
  for (const task of tasks) {
    if (isCardNumber(task.number) && task.number > boardMax) boardMax = task.number
  }
  // The numbers handed out to the cards that lost theirs come from one counter
  // for the whole board, so two of them never share one.
  let fresh = boardMax + 1
  const projectNumbers = new Set<number>()
  // The numbers the cards without a project carry today. A card of a project
  // never takes one of them: those cards float on the board next to every
  // project, so the two would stand side by side under one number.
  const looseHeld = new Set<number>()
  for (const card of looseCards) {
    if (isCardNumber(card.number)) looseHeld.add(card.number)
  }
  // The first pass numbers the cards that belong to a project: they own their
  // numbers, and a card of another project never holds one of theirs.
  for (const cards of projectScopes.values()) {
    const claimed = new Set<number>()
    let scopeMax = 0
    // Inside one project the cards that NAME it come first: a card that names
    // its project owns the number it shows, and a card that only reaches that
    // project through the card it hangs under yields to it. Both keep the
    // number they show as long as nobody else of the project claims it.
    for (const card of ownFirst(cards)) {
      const number = card.number
      if (isCardNumber(number) && !claimed.has(number)) {
        // The card keeps the number it shows: that is the number the operator
        // knows it by.
        claimed.add(number)
        projectNumbers.add(number)
        if (number > scopeMax) scopeMax = number
        assigned.set(card.id, number)
        continue
      }
      if (isCardNumber(number)) {
        // The card showed a number another card of the project shows as well:
        // it is numbered again, above every number the board carries, so the
        // card that shows that number keeps it.
        while (projectNumbers.has(fresh)) fresh += 1
        claimed.add(fresh)
        projectNumbers.add(fresh)
        assigned.set(card.id, fresh)
        if (fresh > scopeMax) scopeMax = fresh
        fresh += 1
        continue
      }
      // The card was written before the field existed: it takes the next free
      // number of its project, counting on from the one before it.
      let candidate = scopeMax + 1
      while (claimed.has(candidate) || looseHeld.has(candidate)) candidate += 1
      claimed.add(candidate)
      projectNumbers.add(candidate)
      assigned.set(card.id, candidate)
      scopeMax = candidate
    }
  }
  // The second pass numbers the cards without a project. They float on the
  // board next to every project, so their number is free on the whole board:
  // the projects keep the numbers they show, and a card without a project is
  // the one that is numbered again.
  const looseClaimed = new Set<number>()
  for (const card of looseCards) {
    const number = card.number
    if (isCardNumber(number) && !projectNumbers.has(number) && !looseClaimed.has(number)) {
      looseClaimed.add(number)
      assigned.set(card.id, number)
      continue
    }
    while (projectNumbers.has(fresh) || looseClaimed.has(fresh)) fresh += 1
    looseClaimed.add(fresh)
    assigned.set(card.id, fresh)
    fresh += 1
  }
  return tasks.map(task => {
    const number = assigned.get(task.id)
    if (number === undefined || number === task.number) return task
    return { ...task, number }
  })
}
