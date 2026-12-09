/**
 * The number of a card inside its project.
 *
 * Every card carries a number that is assigned once, at creation, and never
 * changes afterwards. The number is scoped to the project (the workspace the
 * board counts in), so two projects both hold a card number 1 and every project
 * numbers its own cards continuously from 1.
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
 * The short marker the board paints in front of a title. The hash keeps the
 * number readable as a number rather than as part of the title text.
 * @param number - the card number.
 * @returns the label, such as `#12`.
 */
export function cardNumberLabel(number: number): string {
  return `#${String(number)}`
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
