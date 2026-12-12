/**
 * The card that takes its interrupted run back.
 *
 * The operator stopped the turn a card's run was in and went on with the same
 * conversation. The run was closed as a failure at that moment — the board
 * settles a run on the turn that ended, and the turn ended — but the work was
 * not lost: the conversation went on, and the conversation IS the work of the
 * card. A card that keeps the error state of such a run shows a failure while
 * the session is busy with it, which is the one thing the operator sees as a
 * lie.
 *
 * The board learns about the continuation from the session stream, so no poll
 * of the session roster is needed: the moment the conversation moves on is the
 * moment the card takes its run back. The card goes back to the running
 * column, the badge counts the new step, and the run settles on the turn that
 * follows.
 *
 * Only a run the OPERATOR interrupted is taken back this way. A run that broke
 * on its own (a provider error, a missing credential) is a failure the
 * operator has to answer: the card keeps it, waits for a person, and says so.
 *
 * @module dsh-tasks-flow/host-resume
 */
import { interruptedRunSince } from './core/card-phase.ts'
import type { HostTaskLedger } from './host-ledger.ts'

/**
 * The session events that show the conversation is at work.
 *
 * A turn that starts, a message the model writes and a tool the model calls
 * are what a working conversation looks like from the outside. Everything else
 * (a job that settled, a session that says nothing) says nothing about the
 * work, and a card may not take its run back on it.
 */
const WORKING_EVENT_TYPES: ReadonlySet<string> = new Set<string>(['turn/start', 'assistant/message', 'tool/call'])

/**
 * Whether a session event shows that the conversation is at work.
 *
 * @param type - the type of the session event.
 * @returns whether the event shows the conversation working.
 */
export function sessionEventIsWork(type: string): boolean {
  return WORKING_EVENT_TYPES.has(type)
}

/**
 * Give a card back the run its conversation took.
 *
 * The card that waits for the session of its interrupted run takes a new step
 * as soon as that session moves on: the run is recorded as a new step of the
 * card, the card returns to the running column, and the error state of the
 * interrupted run is gone.
 *
 * Nothing happens when the card may not take the step: an archived card is
 * read-only, a card that already runs may not open a second step, and a card
 * whose failure was not interrupted keeps its failure.
 *
 * @param ledger - the board's ledger.
 * @param sessionId - the session that moved on.
 * @param at - the instant the conversation moved on, in ms epoch.
 * @returns the id of the opened execution, or undefined when no card took
 * its run back.
 */
export function resumeInterruptedRun(ledger: HostTaskLedger, sessionId: string, at: number): string | undefined {
  for (const task of ledger.allTasks()) {
    if (task.executions.at(-1)?.sessionId !== sessionId) continue
    const since = interruptedRunSince(task)
    if (since === undefined) continue
    // Nothing that happened before the run ended belongs to the conversation
    // that follows it.
    if (at <= since) continue
    return ledger.continueSession(task.id, sessionId, at)
  }
  return undefined
}
