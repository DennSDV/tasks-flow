/**
 * Recover what the board's own sessions spent from their durable history.
 *
 * The spend ledger counts the events this Host process saw. A session that ran
 * before the ledger existed produced no such event, so the ledger has no
 * reading for it and every feature that was built before the ledger's first
 * version reads as free. The session's own log is the record that does not
 * depend on which process was watching, so the board reads the sessions it
 * owns once and keeps what it read.
 *
 * What is recovered: the tokens of the session's own model calls, the models
 * those calls came from, and the sequence the reading covers — the ledger
 * uses that cut so a live event that arrives afterwards is added once and
 * only once.
 *
 * What is not recovered: anything the log cannot prove. A session whose log
 * is missing or unreadable stays uncounted rather than being guessed at, and
 * the caller reports how many sessions that was.
 * @module @local/dsh-tasks-flow/host-spend-recovery
 */

import { childSessionsOf, readSessionSpend, sessionStoreIndex, sessionsRoot } from './host-spend-history.ts'
import type { HostSpendLedger } from './host-spend.ts'

/**
 * What one recovery pass settled.
 */
export interface SpendRecoveryOutcome {
  /** Sessions whose spend was recovered from their own history. */
  recovered: number
  /** Sessions whose history could not be read. */
  unreadable: number
}

/**
 * Recover the spend of the sessions the board owns.
 *
 * Only the sessions the ledger has no reading for are read: a session the
 * ledger already knows costs nothing, so a board that restarts does not read
 * its whole history again. A delegated child is recovered with the session
 * that delegated it, because the child's tokens are that session's work.
 * @param ledger - the board's spend ledger.
 * @param sessionIds - the sessions the board's cards ran in.
 * @param options.root - the session store root (test seam).
 * @returns what the pass settled.
 */
export async function recoverBoardSpend(
  ledger: HostSpendLedger,
  sessionIds: readonly string[],
  options: { root?: string } = {},
): Promise<SpendRecoveryOutcome> {
  const root = options.root ?? sessionsRoot()
  const pending = ledger.pendingSessions(sessionIds)
  const index = await sessionStoreIndex(root)
  // A delegated child is the work of the session that delegated it, so the
  // child's own log is read too: the board's card paid for it.
  const wanted = new Set<string>(pending)
  const frontier = [...pending]
  while (frontier.length > 0) {
    const current = frontier.shift() as string
    for (const child of childSessionsOf(current, index)) {
      if (wanted.has(child)) continue
      wanted.add(child)
      frontier.push(child)
    }
  }
  let recovered = 0
  let unreadable = 0
  for (const sessionId of wanted) {
    const reading = await readSessionSpend(sessionId, root)
    if (reading === undefined) {
      unreadable += 1
      continue
    }
    ledger.recoverSession(
      sessionId,
      { tokens: reading.tokens, kinds: reading.kinds, models: reading.models, seq: reading.seq, timeMs: reading.timeMs },
      reading.parentSession,
    )
    recovered += 1
  }
  return { recovered, unreadable }
}

/**
 * The sessions the board's cards ran in.
 *
 * A card's executions name the sessions it opened, and those sessions are the
 * ones the board's spend is measured on.
 * @param tasks - the ledger's cards.
 * @returns the distinct session ids the cards ran in.
 */
export function cardSessionIds(tasks: readonly { executions: readonly { sessionId: string | undefined }[] }[]): string[] {
  const ids = new Set<string>()
  for (const task of tasks) {
    for (const execution of task.executions) {
      const sessionId = execution.sessionId
      if (sessionId === undefined || sessionId === '') continue
      ids.add(sessionId)
    }
  }
  return [...ids]
}
