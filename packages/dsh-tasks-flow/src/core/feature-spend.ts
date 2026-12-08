/**
 * What one feature cost, and which models spent it.
 *
 * A feature card is a container: the work it holds is done by the cards
 * inside it. The board therefore counts the tokens of the feature's own runs
 * together with the tokens of every card below it, and remembers which model
 * those tokens came from — the two questions an operator asks after a feature
 * is done ("what did this cost?" and "which model solved it?").
 *
 * Only features are counted. A task is a leaf and a bug stands alone: neither
 * owns a list of work, so neither has an inside to add up, and both keep the
 * behaviour they always had.
 *
 * Pure (no cordis, no runtime imports) so the aggregation is unit-testable
 * without a session and so the Host and the browser can share one rule.
 */
import type { TaskRecord } from './tasks.ts'
import { taskTypeOf } from './task-type.ts'

/** What one session spent. */
export interface SessionSpend {
  /** Tokens the session spent. */
  tokens: number
  /** Model names the session's calls came from. */
  models: readonly string[]
}

/** One card's own share of a feature's spend. */
export interface FeatureSpendCard {
  /** Card id. */
  id: string
  /** Card title, as the board shows it. */
  title: string
  /** Tokens this card's own runs spent. */
  tokens: number
  /** Model names this card's own runs came from. */
  models: string[]
}

/** The spend of one feature and of every card inside it. */
export interface FeatureSpendReport {
  /** Tokens the feature and the cards inside it spent together. */
  tokens: number
  /** Model names those tokens came from. */
  models: string[]
  /** One row per card: the feature first, then the cards inside it. */
  cards: FeatureSpendCard[]
}

/**
 * The cards inside one feature: the feature itself, then every card below it
 * in ledger order.
 *
 * The walk follows the parent links, so it holds for any depth — the depth
 * limit is a creation rule, not a description of the tree that exists.
 * @param tasks - the ledger's cards.
 * @param featureId - the feature to walk into.
 * @returns the feature and its descendants.
 */
export function featureCards(tasks: readonly TaskRecord[], featureId: string): TaskRecord[] {
  const feature = tasks.find(task => task.id === featureId)
  if (feature === undefined) return []
  const children = new Map<string, TaskRecord[]>()
  for (const task of tasks) {
    const parentId = task.parentId
    if (parentId === undefined) continue
    const siblings = children.get(parentId)
    if (siblings === undefined) children.set(parentId, [task])
    else siblings.push(task)
  }
  const found: TaskRecord[] = [feature]
  const visited = new Set<string>([featureId])
  const frontier = [featureId]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const parentId of frontier) {
      for (const child of children.get(parentId) ?? []) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        found.push(child)
        next.push(child.id)
      }
    }
    frontier.length = 0
    frontier.push(...next)
  }
  return found
}

/**
 * The spend of one feature: its own runs together with the runs of every card
 * inside it.
 *
 * A session belongs to the card that ran it. A session two cards share (a
 * reused session) is counted once, on the first card that claims it, so the
 * feature's total is the sum of its cards' totals and never a double count.
 * @param tasks - the ledger's cards.
 * @param sessionSpend - what each session spent, keyed by session id.
 * @param featureId - the feature to report on.
 * @returns the report, or undefined when the card is not a feature.
 */
export function aggregateFeatureSpend(
  tasks: readonly TaskRecord[],
  sessionSpend: ReadonlyMap<string, SessionSpend>,
  featureId: string,
): FeatureSpendReport | undefined {
  const feature = tasks.find(task => task.id === featureId)
  if (feature === undefined || taskTypeOf(feature) !== 'feature') return undefined
  const claimed = new Set<string>()
  const cards: FeatureSpendCard[] = []
  const allModels = new Set<string>()
  let tokens = 0
  for (const card of featureCards(tasks, featureId)) {
    let cardTokens = 0
    const cardModels = new Set<string>()
    const sessions = new Set<string>()
    for (const execution of card.executions) {
      const sessionId = execution.sessionId
      if (sessionId === undefined || sessionId === '') continue
      sessions.add(sessionId)
    }
    for (const sessionId of sessions) {
      if (claimed.has(sessionId)) continue
      claimed.add(sessionId)
      const spend = sessionSpend.get(sessionId)
      if (spend === undefined) continue
      cardTokens += spend.tokens
      for (const model of spend.models) cardModels.add(model)
    }
    for (const model of cardModels) allModels.add(model)
    tokens += cardTokens
    cards.push({
      id: card.id,
      title: card.title,
      tokens: cardTokens,
      models: [...cardModels].sort(),
    })
  }
  return {
    tokens,
    models: [...allModels].sort(),
    cards,
  }
}

/**
 * The spend of every feature on the board.
 *
 * A card that is not a feature is never counted, so a task and a bug keep the
 * behaviour they always had.
 * @param tasks - the ledger's cards.
 * @param sessionSpend - what each session spent, keyed by session id.
 * @returns one report per feature card, keyed by card id.
 */
export function aggregateFeatureSpends(
  tasks: readonly TaskRecord[],
  sessionSpend: ReadonlyMap<string, SessionSpend>,
): Record<string, FeatureSpendReport> {
  const reports: Record<string, FeatureSpendReport> = {}
  for (const task of tasks) {
    if (taskTypeOf(task) !== 'feature') continue
    const report = aggregateFeatureSpend(tasks, sessionSpend, task.id)
    if (report !== undefined) reports[task.id] = report
  }
  return reports
}
