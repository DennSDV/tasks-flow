/**
 * The number of a card inside its project.
 *
 * Every card carries a number that is assigned once, at creation, and never
 * changes afterwards. The number is scoped to the project (the workspace the
 * board counts in), so two projects both hold a card number 1 and every project
 * numbers its own cards continuously from 1.
 *
 * The number is unique INSIDE its project: a project never shows two cards
 * under one number, and two different projects may both hold number 13. The
 * rule is a property of the stored document, so the ledger enforces it on every
 * write (see `assignMissingNumbers` and `cardNumberConflicts`), and a card that
 * moves into a project that already uses its number is re-numbered there.
 *
 * The rules are pure and live apart from the ledger and the board so both
 * halves agree on them: the Host mints the number and back-fills the documents
 * written before the field existed, and the browser only paints the label.
 *
 * @module @local/dsh-tasks-flow/core/card-number
 */
import type { TaskRecord } from './tasks.ts'

/**
 * The project a card is counted in: its workspace, or one shared bucket for the
 * cards that name no workspace. Absent and blank both mean "no project", so a
 * card whose workspace was cleared keeps counting with the loose cards.
 * @param task - the card, or just its workspace id.
 * @returns the scope key the card is numbered in.
 */
export function numberScopeOf(task: Pick<TaskRecord, 'workspaceId'>): string {
  return task.workspaceId ?? ''
}

/** Whether a stored value is a number this build can keep as a card number. */
export function isCardNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

/**
 * The number a new card of this project gets: one past the highest number the
 * project already carries, or 1 when it carries none.
 *
 * Numbers below the highest one are never handed out again, so deleting a card
 * leaves a gap instead of renumbering the cards around it: a number that ever
 * appeared on screen keeps pointing at the same card.
 * @param tasks - every card of the board.
 * @param workspaceId - the project of the card being created.
 * @returns the next free number of that project.
 */
export function nextCardNumber(tasks: readonly Pick<TaskRecord, 'workspaceId' | 'number'>[], workspaceId: string | undefined): number {
  const scope = workspaceId ?? ''
  let highest = 0
  for (const task of tasks) {
    if (numberScopeOf(task) !== scope) continue
    if (!isCardNumber(task.number)) continue
    if (task.number > highest) highest = task.number
  }
  return highest + 1
}

/**
 * The numbers a project already hands out: the set every card of that project
 * occupies.
 * @param tasks - every card of the board.
 * @param workspaceId - the project to read.
 * @returns the numbers taken inside that project.
 */
export function scopeNumbers(
  tasks: readonly Pick<TaskRecord, 'workspaceId' | 'number'>[],
  workspaceId: string | undefined,
): Set<number> {
  const scope = workspaceId ?? ''
  const taken = new Set<number>()
  for (const task of tasks) {
    if (numberScopeOf(task) !== scope) continue
    if (!isCardNumber(task.number)) continue
    taken.add(task.number)
  }
  return taken
}

/**
 * The number a card may carry in a project: the one it already has while that
 * number is still free in the project it moves into, or a fresh free number of
 * that project.
 *
 * This is the rule that keeps the number unique inside a project without
 * renumbering the cards that already live there: a card that changes its
 * project keeps its number when the new project does not use it yet, and is
 * re-numbered inside the new project when it does.
 * @param tasks - every card of the board.
 * @param workspaceId - the project the card counts in from now on.
 * @param preferred - the number the card carries today, if any.
 * @param exceptId - the card being moved; its own number does not block it.
 * @returns the number the card carries in that project.
 */
export function freeCardNumber(
  tasks: readonly Pick<TaskRecord, 'id' | 'workspaceId' | 'number'>[],
  workspaceId: string | undefined,
  preferred: number | undefined,
  exceptId?: string,
): number {
  const taken = scopeNumbers(
    tasks.filter(task => task.id !== exceptId),
    workspaceId,
  )
  if (preferred !== undefined && isCardNumber(preferred) && !taken.has(preferred)) return preferred
  // The next number is one past the highest one the project carries, so a
  // number that was handed out is never handed out again; the loop only
  // matters for a document that carries a gap the maximum does not describe.
  let number = nextCardNumber(tasks, workspaceId)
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
 * more than one card carries.
 *
 * The ledger calls this on the document it is about to store, so a document
 * that breaks the uniqueness rule is repaired (or refused) instead of reaching
 * the board with two cards under one number.
 * @param tasks - every card of the board.
 * @returns the clashes, empty when the document numbers every project well.
 */
export function cardNumberConflicts(
  tasks: readonly Pick<TaskRecord, 'id' | 'workspaceId' | 'number'>[],
): CardNumberConflict[] {
  const seen = new Map<string, Map<number, string[]>>()
  for (const task of tasks) {
    if (!isCardNumber(task.number)) continue
    const scope = numberScopeOf(task)
    const byNumber = seen.get(scope) ?? new Map<number, string[]>()
    seen.set(scope, byNumber)
    const ids = byNumber.get(task.number) ?? []
    ids.push(task.id)
    byNumber.set(task.number, ids)
  }
  const conflicts: CardNumberConflict[] = []
  for (const [scope, byNumber] of seen) {
    for (const [number, ids] of byNumber) {
      if (ids.length > 1) conflicts.push({ scope, number, ids })
    }
  }
  return conflicts
}

/**
 * Whether every project of the document numbers its cards distinctly.
 * @param tasks - every card of the board.
 * @returns true when no two cards of one project share a number.
 */
export function hasUniqueCardNumbers(
  tasks: readonly Pick<TaskRecord, 'workspaceId' | 'number'>[],
): boolean {
  const seen = new Map<string, Set<number>>()
  for (const task of tasks) {
    if (!isCardNumber(task.number)) continue
    const scope = numberScopeOf(task)
    const taken = seen.get(scope) ?? new Set<number>()
    seen.set(scope, taken)
    if (taken.has(task.number)) return false
    taken.add(task.number)
  }
  return true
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
 * Number the cards of a document written before the field existed, and repair
 * the numbering the board can no longer trust.
 *
 * A card keeps the number it carries when that number is still free inside its
 * project; a card without one, or one whose number repeats an earlier card of
 * the same project, is numbered after the highest number the project carries at
 * that point. Cards are visited in ledger order, so the same document always
 * back-fills to the same numbers.
 *
 * The result is the document the ledger stores: every card carries a number and
 * no two cards of one project share one. The repair touches nothing but the
 * `number` field, so links between cards (which name ids, not numbers) keep
 * pointing at the same cards.
 *
 * The board only ever back-fills, it never renumbers: a card that already shows
 * a number keeps it, which is what makes the number immutable in practice.
 * @param tasks - the cards of the board, in ledger order.
 * @returns the cards with a number on every one of them.
 */
export function assignMissingNumbers(tasks: readonly TaskRecord[]): TaskRecord[] {
  const used = new Map<string, Set<number>>()
  const highest = new Map<string, number>()
  const result: TaskRecord[] = []
  for (const task of tasks) {
    const scope = numberScopeOf(task)
    const taken = used.get(scope) ?? new Set<number>()
    used.set(scope, taken)
    let number = task.number
    if (!isCardNumber(number) || taken.has(number)) {
      number = Math.max(highest.get(scope) ?? 0, 0) + 1
      // A hand-edited document can state a number far above the ones in use, so
      // a fresh number has to skip the numbers the project already handed out.
      while (taken.has(number)) number += 1
    }
    taken.add(number)
    if (number > (highest.get(scope) ?? 0)) highest.set(scope, number)
    result.push(task.number === number ? task : { ...task, number })
  }
  return result
}
