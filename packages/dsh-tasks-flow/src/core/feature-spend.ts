/**
 * What one feature cost, and which models spent it.
 *
 * A feature card is a container: the work it holds is done by the cards
 * inside it. The board therefore counts the tokens of the feature's own runs
 * together with the tokens of every card below it, and remembers which model
 * those tokens came from — the two questions an operator asks after a feature
 * is done ("what did this cost?" and "which model solved it?").
 *
 * The report is ONE total for the whole feature, split by the model that
 * spent it. There is no per-card breakdown: the feature is the unit the
 * operator asks about, and a breakdown per card would answer a question the
 * feature card does not ask.
 *
 * Every number is also split by what the tokens were spent on: the input a
 * model read, the output it wrote, and the cache it read and wrote. A token
 * count on its own says how much was spent; the split says on what.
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

/**
 * How tokens split by what they were spent on.
 *
 * The three buckets are the ones the provider's usage report names: the input
 * the model read, the output it wrote (reasoning included), and the cache it
 * read and wrote. The cache's read and write halves are added together: they
 * are the same kind of spend, and the operator asks whether the cache was
 * used, not which half of it.
 */
export interface SpendKinds {
  /** Tokens read as input by the model. */
  input: number
  /** Tokens written as output by the model (reasoning included). */
  output: number
  /** Tokens read from and written to the cache. */
  cache: number
}

/** Spend of nothing. */
export function emptySpendKinds(): SpendKinds {
  return { input: 0, output: 0, cache: 0 }
}

/**
 * Add one set of kinds into another.
 * @param left - the kinds to add into.
 * @param right - the kinds to add.
 * @returns the sum, as a new object.
 */
export function addSpendKinds(left: SpendKinds, right: SpendKinds): SpendKinds {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    cache: left.cache + right.cache,
  }
}

/** What one session spent. */
export interface SessionSpend {
  /** Tokens the session spent. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
  /** Tokens per model the session's calls came from. */
  models: Readonly<Record<string, SessionModelSpend>>
}

/** What one model spent inside one session. */
export interface SessionModelSpend {
  /** Tokens that model spent. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
}

/** One model's share of a feature's spend. */
export interface FeatureSpendModel {
  /** Model name, as the assistant message named it. */
  model: string
  /** Tokens that model spent inside the feature. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
}

/** The spend of one feature and of every card inside it. */
export interface FeatureSpendReport {
  /** Tokens the feature and the cards inside it spent together. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
  /** The models those tokens came from, the biggest share first. */
  models: FeatureSpendModel[]
  /**
   * Tokens no model could be named for.
   *
   * A call that reported its usage without naming its route lands here: the
   * tokens are real, but the model that spent them is unknown, so they are
   * never folded into a model's row.
   */
  unattributedTokens: number
  /** How the unattributed tokens split by input, output and cache. */
  unattributedKinds: SpendKinds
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
 * inside it, as one total split by the model that spent it.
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
  const perModel = new Map<string, FeatureSpendModel>()
  let tokens = 0
  let kinds = emptySpendKinds()
  for (const card of featureCards(tasks, featureId)) {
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
      tokens += spend.tokens
      kinds = addSpendKinds(kinds, spend.kinds)
      for (const [model, modelSpend] of Object.entries(spend.models)) {
        const entry = perModel.get(model)
        if (entry === undefined) {
          perModel.set(model, { model, tokens: modelSpend.tokens, kinds: { ...modelSpend.kinds } })
          continue
        }
        entry.tokens += modelSpend.tokens
        entry.kinds = addSpendKinds(entry.kinds, modelSpend.kinds)
      }
    }
  }
  const models: FeatureSpendModel[] = [...perModel.values()]
    // The biggest share first, so the model that carried the feature reads
    // first; the name breaks a tie, so the order never wobbles.
    .sort((left, right) => right.tokens - left.tokens || left.model.localeCompare(right.model))
  const attributed = models.reduce((sum, entry) => sum + entry.tokens, 0)
  const attributedKinds = models.reduce((sum, entry) => addSpendKinds(sum, entry.kinds), emptySpendKinds())
  return {
    tokens,
    kinds,
    models,
    unattributedTokens: Math.max(0, tokens - attributed),
    unattributedKinds: {
      input: Math.max(0, kinds.input - attributedKinds.input),
      output: Math.max(0, kinds.output - attributedKinds.output),
      cache: Math.max(0, kinds.cache - attributedKinds.cache),
    },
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
