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
 * spent it, and it also names what the cards inside the feature spent
 * themselves: the operator asks "how much did the finished work inside this
 * feature cost?" as often as "how much did the feature cost?".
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
import type { TaskRecord, TaskStatus } from './tasks.ts'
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
  /**
   * The route that served the model, when the call named one.
   *
   * Two providers may serve the same model name, so the provider is part of
   * the model's identity and is shown beside its name.
   */
  provider?: string
  /** Tokens that model spent inside the feature. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
}

/**
 * Split one route key into the provider that served it and the model.
 *
 * A key names the provider first and the model after it, the way the sibling
 * cost plugin files its routes: the provider is a route id and never carries
 * a slash, while the model name may carry one (`nvidia/nemotron-…`), so the
 * split happens at the FIRST slash. A key without a slash is a bare model
 * name, as a file written before the provider became part of the key holds.
 * @param key - the route key.
 * @returns the provider and the model it names.
 */
export function splitRouteKey(key: string): { model: string; provider?: string } {
  const cut = key.indexOf('/')
  if (cut < 0) return { model: key }
  const provider = key.slice(0, cut)
  const model = key.slice(cut + 1)
  if (provider === 'unknown') return { model }
  return { model, provider }
}

/**
 * One model's share of a spend, read from the route key it was filed under.
 * @param key - the route key.
 * @param tokens - the tokens that route spent.
 * @param kinds - how those tokens split.
 * @returns the model's share, with its provider named apart.
 */
export function routeKeyToModel(key: string, tokens: number, kinds: SpendKinds): FeatureSpendModel {
  const { model, provider } = splitRouteKey(key)
  return {
    model,
    ...(provider === undefined ? {} : { provider }),
    tokens,
    kinds,
  }
}

/**
 * What one card inside a feature spent.
 *
 * A card is charged the sessions it ran: the card that opened a session pays
 * for it, and for the subagent sessions it delegated into. A session two
 * cards share is charged to the first card that claims it, so the rows of a
 * feature add up to its total and never count the same tokens twice.
 */
export interface FeatureSpendCard {
  /** The card's id. */
  cardId: string
  /** The card's title, as the ledger holds it. */
  title: string
  /** The card's status, as the ledger holds it. */
  status: TaskStatus
  /** Tokens the card's own runs spent. */
  tokens: number
  /** How those tokens split by input, output and cache. */
  kinds: SpendKinds
  /** The models those tokens came from, the biggest share first. */
  models: FeatureSpendModel[]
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
  /**
   * What each card inside the feature spent.
   *
   * The rows are the cards that ran: a card that never opened a session has
   * nothing to show and is left out. The finished work comes first, because
   * that is what the operator asks about after a feature is done.
   */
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
 * inside it, as one total split by the model that spent it.
 *
 * A session belongs to the card that ran it. A session two cards share (a
 * reused session) is counted once, on the first card that claims it, so the
 * feature's total is the sum of its cards' totals and never a double count.
 *
 * The same walk also answers what each card inside the feature spent: the
 * card that claimed the session is charged for it, so the rows of the report
 * add up to the feature's total.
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
  const cards: FeatureSpendCard[] = []
  let tokens = 0
  let kinds = emptySpendKinds()
  for (const card of featureCards(tasks, featureId)) {
    const sessions = new Set<string>()
    const cardModels = new Map<string, FeatureSpendModel>()
    let cardTokens = 0
    let cardKinds = emptySpendKinds()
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
      cardTokens += spend.tokens
      cardKinds = addSpendKinds(cardKinds, spend.kinds)
      for (const [model, modelSpend] of Object.entries(spend.models)) {
        const entry = perModel.get(model)
        if (entry === undefined) {
          perModel.set(model, routeKeyToModel(model, modelSpend.tokens, { ...modelSpend.kinds }))
        } else {
          entry.tokens += modelSpend.tokens
          entry.kinds = addSpendKinds(entry.kinds, modelSpend.kinds)
        }
        const cardEntry = cardModels.get(model)
        if (cardEntry === undefined) {
          cardModels.set(model, routeKeyToModel(model, modelSpend.tokens, { ...modelSpend.kinds }))
        } else {
          cardEntry.tokens += modelSpend.tokens
          cardEntry.kinds = addSpendKinds(cardEntry.kinds, modelSpend.kinds)
        }
      }
    }
    // A card that never ran has nothing to show: it is left out of the rows
    // rather than listed with a zero that reads like a measurement.
    if (sessions.size > 0) {
      cards.push({
        cardId: card.id,
        title: card.title,
        status: card.status,
        tokens: cardTokens,
        kinds: cardKinds,
        models: [...cardModels.values()]
          .sort((left, right) => right.tokens - left.tokens || left.model.localeCompare(right.model)),
      })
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
    // The finished work first: after a feature is done, the operator asks
    // what the finished cards cost. The bigger share comes before the smaller
    // one, and the title breaks a tie, so the order never wobbles.
    cards: cards.sort((left, right) => {
      const leftDone = left.status === 'done' ? 0 : 1
      const rightDone = right.status === 'done' ? 0 : 1
      return leftDone - rightDone || right.tokens - left.tokens || left.title.localeCompare(right.title)
    }),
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
