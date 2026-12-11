/**
 * What one card of a kind that spends tokens on its own cost.
 *
 * A feature counts the work it holds: the board adds up the runs of the
 * feature and of every card inside it into ONE total. A research card and an
 * experiment card own nothing, so there is no inside to add up — but their own
 * runs spend tokens like any other card, and until they were counted those
 * tokens were invisible: a board could spend a whole model's quota on a
 * question and show nothing for it.
 *
 * Their spend is therefore counted IN the card: the report holds the card's
 * own runs, split by the model that spent them, exactly as the feature report
 * is. The summary across the board is a different question and is not
 * answered here — that summary is assembled at the level of the project.
 *
 * The feature summary is untouched by this: a feature still counts its own
 * runs and the runs of the cards inside it, and no other card appears in it.
 *
 * Pure (no cordis, no runtime imports), so the aggregation is unit-testable
 * without a session and so the Host and the browser can share one rule.
 */
import { taskTypeOf } from './task-type.ts'
import { addSpendKinds, emptySpendKinds, routeKeyToModel, type FeatureSpendReport, type SessionSpend } from './feature-spend.ts'
import type { TaskRecord, TaskType } from './tasks.ts'

/** The report of one card's own spend; the same shape the feature report has. */
export type CardSpendReport = FeatureSpendReport

/**
 * The kinds whose spend is counted in the card itself.
 *
 * A research card and an experiment card stand alone and run on their own, so
 * their runs are the card's whole work. A task is already counted inside the
 * feature that owns it, and a feature counts itself: neither of them is
 * counted twice.
 */
export const CARD_SPEND_TYPES: readonly TaskType[] = ['research', 'experiment']

/**
 * Whether a card of this kind counts its spend in itself.
 * @param type - the kind to ask about.
 * @returns whether the card's own runs are counted for that card.
 */
export function countsOwnSpend(type: TaskType | undefined): boolean {
  return type !== undefined && CARD_SPEND_TYPES.includes(type)
}

/**
 * The spend of one card's own runs, split by the model that spent them.
 *
 * A session belongs to the card that ran it. A session two cards share (a
 * reused session) is counted once, on the first card that claims it, so a
 * card's total is never a double count.
 *
 * @param tasks - the ledger's cards.
 * @param sessionSpend - what each session spent, keyed by session id.
 * @param cardId - the card to report on.
 * @returns the report, or undefined when the card is not one that counts its
 *   own spend.
 */
export function aggregateCardSpend(
  tasks: readonly TaskRecord[],
  sessionSpend: ReadonlyMap<string, SessionSpend>,
  cardId: string,
): CardSpendReport | undefined {
  const card = tasks.find(task => task.id === cardId)
  if (card === undefined || !countsOwnSpend(taskTypeOf(card))) return undefined
  const perModel = new Map<string, ReturnType<typeof routeKeyToModel>>()
  let tokens = 0
  let timeMs = 0
  let kinds = emptySpendKinds()
  for (const execution of card.executions) {
    const sessionId = execution.sessionId
    if (sessionId === undefined || sessionId === '') continue
    const spend = sessionSpend.get(sessionId)
    if (spend === undefined) continue
    tokens += spend.tokens
    timeMs += spend.timeMs
    kinds = addSpendKinds(kinds, spend.kinds)
    for (const [model, modelSpend] of Object.entries(spend.models)) {
      const entry = perModel.get(model)
      if (entry === undefined) {
        perModel.set(model, routeKeyToModel(model, modelSpend.tokens, { ...modelSpend.kinds }, modelSpend.timeMs))
      } else {
        entry.tokens += modelSpend.tokens
        entry.kinds = addSpendKinds(entry.kinds, modelSpend.kinds)
        entry.timeMs += modelSpend.timeMs
      }
    }
  }
  const models = [...perModel.values()]
    // The biggest share first, so the model that carried the card reads first;
    // the name breaks a tie, so the order never wobbles.
    .sort((left, right) => right.tokens - left.tokens || left.model.localeCompare(right.model))
  const attributed = models.reduce((sum, entry) => sum + entry.tokens, 0)
  const attributedTime = models.reduce((sum, entry) => sum + entry.timeMs, 0)
  const attributedKinds = models.reduce((sum, entry) => addSpendKinds(sum, entry.kinds), emptySpendKinds())
  return {
    tokens,
    kinds,
    models,
    timeMs,
    unattributedTokens: Math.max(0, tokens - attributed),
    unattributedKinds: {
      input: Math.max(0, kinds.input - attributedKinds.input),
      cache: Math.max(0, kinds.cache - attributedKinds.cache),
      output: Math.max(0, kinds.output - attributedKinds.output),
    },
    unattributedTimeMs: Math.max(0, timeMs - attributedTime),
  }
}

/**
 * The spend of every card that counts its own.
 *
 * A card of any other kind is never counted here: a feature counts itself
 * and the cards inside it, and a task is counted inside its feature.
 * @param tasks - the ledger's cards.
 * @param sessionSpend - what each session spent, keyed by session id.
 * @returns one report per card, keyed by card id.
 */
export function aggregateCardSpends(
  tasks: readonly TaskRecord[],
  sessionSpend: ReadonlyMap<string, SessionSpend>,
): Record<string, CardSpendReport> {
  const reports: Record<string, CardSpendReport> = {}
  for (const task of tasks) {
    if (!countsOwnSpend(taskTypeOf(task))) continue
    const report = aggregateCardSpend(tasks, sessionSpend, task.id)
    if (report !== undefined) reports[task.id] = report
  }
  return reports
}
