/**
 * The card that takes its conversation back.
 *
 * The operator writes into the session in which the work of a card happened:
 * that conversation IS the work of the card, so the card takes another step of
 * it. The card leaves the column it waits in — a card that was finished goes
 * back to work — the badge counts the step, and the error state of a run the
 * conversation took back is gone.
 *
 * The board learns about the continuation from the session stream: the moment
 * the operator's own words reach the session is the moment the card takes its
 * next step. Nothing else counts as a continuation:
 *
 * - the prompt the board sends for a run of its own arrives while that run is
 *   open, and a card that runs holds no step to take;
 * - a message the harness injected (a reminder, a catalog, a checkpoint) is
 *   not the operator's word;
 * - a turn the model opened by itself says nothing about the operator.
 *
 * @module dsh-tasks-flow/host-continuation
 */
import { conversationSince } from './core/card-phase.ts'
import type { HostTaskLedger } from './host-ledger.ts'

/**
 * The source of a message the operator wrote himself.
 *
 * The harness names the source of every message it puts into a session: the
 * operator's own words carry `user`, while the reminders, the catalogs and the
 * checkpoints the harness injects carry their own kinds. Only the first one is
 * the operator.
 */
const OPERATOR_SOURCE = 'user'

/**
 * Whether a session event carries the operator's own words.
 *
 * The operator's own words arrive as a `user/message` whose source is `user`,
 * and — when they reach a session that is not the one they were typed in — as
 * an `agent/inbox/spliced` carrying an item of the same source. Everything the
 * harness puts into a session by itself (a reminder, a catalog, a checkpoint)
 * carries its own source kind and is not the operator.
 *
 * @param type - the type of the session event.
 * @param data - the payload of the session event.
 * @returns whether the operator wrote this message himself.
 */
export function sessionEventIsOperatorMessage(type: string, data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  if (type === 'user/message') return sourceKindOf(data) === OPERATOR_SOURCE
  if (type !== 'agent/inbox/spliced') return false
  const inserted = (data as { inserted?: unknown }).inserted
  if (!Array.isArray(inserted)) return false
  return inserted.some(item => sourceKindOf(item) === OPERATOR_SOURCE)
}

/**
 * The source kind a piece of a session event carries.
 *
 * @param data - the payload to read.
 * @returns the source kind, or undefined when the payload names none.
 */
function sourceKindOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const source = (data as { source?: unknown }).source
  if (typeof source !== 'object' || source === null) return undefined
  const kind = (source as { kind?: unknown }).kind
  return typeof kind === 'string' ? kind : undefined
}

/**
 * Give a card back the conversation it was working in.
 *
 * The card that waits for its conversation takes a new step as soon as the
 * operator writes into that conversation: the run is recorded as a new step of
 * the card, the card returns to the running column, and the error state of the
 * run the conversation took back is gone.
 *
 * Nothing happens when the card may not take the step: an archived card is
 * read-only, a card that already runs may not open a second step, and a card
 * whose work is already in the base branch has no checkout left to work in.
 *
 * @param ledger - the board's ledger.
 * @param sessionId - the session the operator wrote into.
 * @param at - the instant the operator wrote, in ms epoch.
 * @returns the ids of the opened executions, empty when no card took a step.
 */
export function continueCardOnOperatorMessage(
  ledger: HostTaskLedger,
  sessionId: string,
  at: number,
): string[] {
  const opened: string[] = []
  for (const task of ledger.allTasks()) {
    if (task.executions.at(-1)?.sessionId !== sessionId) continue
    const since = conversationSince(task)
    if (since === undefined) continue
    // Nothing that happened before the run ended belongs to the conversation
    // that follows it.
    if (at <= since) continue
    const executionId = ledger.continueSession(task.id, sessionId, at)
    if (executionId !== undefined) opened.push(executionId)
  }
  return opened
}
