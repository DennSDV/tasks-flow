/**
 * The verdict a session's turn history gives a run.
 *
 * A run is a session the board opened, and the board learns how the run ended
 * from that session's own log. The log is not one turn: a provider failure
 * ends a turn, and the session may go on — the host re-queues the same prompt
 * (the log records it as a `retry` input), the operator switches the model,
 * and the conversation continues. A board that reads the FIRST `turn/end` it
 * finds therefore closes a run that is still working: the card says the run
 * failed while the session keeps producing the work, the card stays in the
 * running column, and the reason it "failed" is a sentence the board wrote
 * about itself — the operator sees a failed card and no error anywhere.
 *
 * The rules, in order:
 *
 * - **The run's own first turn completed** → the run succeeded. A later turn
 *   belongs to whoever wrote it (the operator taking the session over), not to
 *   the run.
 * - **The run's own first turn completed by asking the operator something, and
 *   the caller lets the run wait for the answer** → the run is not over. The
 *   model stopped to ask a question and the answer is the next thing the work
 *   needs, so the board records neither a success nor a failure while it waits
 *   (`awaiting-user`); the turn the answer opens is the run's own work, and
 *   what THAT turn earns is what the run earns. A question that is not
 *   answered yet never turns a card red. A session whose contract is to settle
 *   whatever it says (a reviewer, a tester, a conflict resolution) does not
 *   wait: its silence is not an approval, and a question is not a verdict.
 * - **The run's turn failed and the host re-queued the prompt** → the turn
 *   that followed the re-queue is the run's real outcome: the same prompt ran
 *   again, and what it earned is what the run earned.
 * - **The run's turn failed and the host re-queued nothing yet** → the
 *   failure is HELD for a grace period before it becomes the verdict: the
 *   re-queue is what the host does after a recoverable provider failure, and
 *   it arrives a little later (the provider's own backoff decides when). The
 *   board must not close the run before the recovery had a chance to arrive.
 * - **The run's turn failed with a cause the host does not retry** → the
 *   failure is the verdict at once: nothing in the log says the session could
 *   pick the work up again.
 * - **The failure names its cause** → the verdict says what it was (the
 *   provider's own code and status and message), so the card shows the reason
 *   instead of a sentence about the board.
 *
 * @module dsh-tasks-flow/core/turn-verdict
 */

/** One session event, as the runner reads it out of the session history. */
export interface TurnEvent {
  /** The event type, e.g. `turn/start` or `turn/end`. */
  type: string
  /** The event's sequence number in the session log. */
  seq: number
  /** When the event was written, in epoch milliseconds. */
  time: number
  /** The event payload. */
  data: unknown
}

/**
 * How long a recoverable failure is held before it becomes the verdict.
 *
 * The hold is long enough for the recovery the log cannot promise: the host
 * re-queues the prompt after a recoverable provider failure and the retry
 * opens its turn a little later. Short enough that a run that really died
 * still reports its failure without making the operator wait for minutes.
 */
export const TURN_FAILURE_GRACE_MS = 120_000

/**
 * The provider failures the host itself retries.
 *
 * The same set the host's own continuation policy uses, so the board waits
 * exactly as long as the host would: a failure outside this set never grows
 * into a new turn on its own, and the board settles it at once.
 */
export const CONTINUABLE_FAILURE_CODES: readonly string[] = [
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'EMPTY_RESPONSE',
  'STREAM_CLOSED',
  'INVALID_TOOL_ARGUMENTS',
]

/** Why the board has no verdict yet. */
export type TurnVerdictPendingReason =
  /** The session has not ended a turn of this run yet. */
  | 'no-turn-end'
  /** The session went on after the turn that failed: the run is still working. */
  | 'session-continued'
  /** The run stopped to ask the operator something and waits for the answer. */
  | 'awaiting-user'

/** What the session's history says about the run. */
export type TurnVerdict =
  | { verdict: 'pending'; reason: TurnVerdictPendingReason }
  | { verdict: 'held'; until: number; error: string }
  | { verdict: 'succeeded' }
  | { verdict: 'failed'; error: string }

/** The longest provider message the verdict keeps. */
const DETAIL_MAX_LENGTH = 300

/**
 * How the turn ended, or `unknown` when the log does not say.
 * @param data - the `turn/end` payload.
 * @returns the reason kind, e.g. `completed` or `error`.
 */
function turnEndKind(data: unknown): string {
  if (typeof data !== 'object' || data === null) return 'unknown'
  const reason = (data as { reason?: unknown }).reason
  if (typeof reason !== 'object' || reason === null) return 'unknown'
  const kind = (reason as { kind?: unknown }).kind
  return typeof kind === 'string' ? kind : 'unknown'
}

/**
 * The provider's own code for a failure, when it named one.
 * @param data - the `turn/end` payload.
 * @returns the code, or undefined.
 */
function turnFailureCode(data: unknown): string | undefined {
  const error = (data as { reason?: { error?: { code?: unknown } } }).reason?.error
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? code : undefined
}

/**
 * Cut a provider message to the length the verdict keeps.
 * @param text - the provider's message.
 * @returns the message, shortened.
 */
function shorten(text: string): string {
  return text.length <= DETAIL_MAX_LENGTH ? text : text.slice(0, DETAIL_MAX_LENGTH - 3) + '...'
}

/**
 * The cause the provider left for a failure, in the reader's own words.
 *
 * Only a failure that ends with `error` carries one: the harness records the
 * provider's message, its code and its HTTP status there. A failure of any
 * other kind names no cause, and neither does an `error` the harness wrote
 * without a payload.
 * @param data - the `turn/end` payload.
 * @returns the cause, or undefined when the log names none.
 */
export function turnFailureDetail(data: unknown): string | undefined {
  if (turnEndKind(data) !== 'error') return undefined
  if (typeof data !== 'object' || data === null) return undefined
  const error = (data as { reason?: { error?: unknown } }).reason?.error
  if (typeof error === 'string') return error.trim() === '' ? undefined : shorten(error.trim())
  if (typeof error !== 'object' || error === null) return undefined
  const raw = error as { code?: unknown; status?: unknown; message?: unknown }
  const code = typeof raw.code === 'string' && raw.code !== '' ? raw.code : undefined
  const status = typeof raw.status === 'number' && Number.isFinite(raw.status) ? String(raw.status) : undefined
  const message = typeof raw.message === 'string' && raw.message.trim() !== '' ? raw.message.trim() : undefined
  if (code === undefined && status === undefined && message === undefined) return undefined
  const head = code === undefined ? undefined : status === undefined ? code : code + ' (' + status + ')'
  const body = message === undefined ? '' : shorten(message)
  if (head === undefined) return body
  return body === '' ? head : head + ': ' + body
}

/**
 * The sentence the board records as the run's failure.
 *
 * The wording of the two failures the board itself names is kept, so the
 * history of a card stays readable; a failure that names its cause carries the
 * cause after the sentence, because that is the part the operator needs.
 * @param data - the `turn/end` payload.
 * @returns the failure text.
 */
export function turnFailureText(data: unknown): string {
  const kind = turnEndKind(data)
  if (kind !== 'error') return 'agent turn ended without completing: ' + kind
  const detail = turnFailureDetail(data)
  return detail === undefined ? 'agent turn ended with an error' : 'agent turn ended with an error: ' + detail
}

/**
 * The source of an input, wherever the log records it.
 *
 * The host re-queues a prompt after a recoverable failure as an input whose
 * source says `retry`; the operator's own words arrive as an input whose
 * source says `user`. The board tells them apart, because only the first one
 * continues the run.
 * @param event - the event that carries an input.
 * @returns the source kind, or undefined.
 */
function inputSourceKind(event: TurnEvent): string | undefined {
  if (event.type === 'user/message') {
    const source = (event.data as { source?: { kind?: unknown } } | undefined)?.source
    return typeof source?.kind === 'string' ? source.kind : undefined
  }
  if (event.type === 'agent/inbox/spliced') {
    const inserted = (event.data as { inserted?: unknown } | undefined)?.inserted
    if (!Array.isArray(inserted)) return undefined
    for (const item of inserted) {
      const source = (item as { source?: { kind?: unknown } } | undefined)?.source
      if (typeof source?.kind === 'string') return source.kind
    }
    return undefined
  }
  return undefined
}

/**
 * The events of the run, in log order.
 * @param events - the session's events, in any order.
 * @returns the events, ordered by sequence number.
 */
function ordered(events: readonly TurnEvent[]): TurnEvent[] {
  return [...events].sort((a, b) => a.seq - b.seq)
}

/** The characters a question may trail: whitespace, quotes, brackets, emphasis. */
const QUESTION_TRAILER = /[\s"'«»“”‘’`*_)\]}]+$/

/**
 * Whether a text ends by asking the reader something.
 * @param text - what the model wrote.
 * @returns whether the last word of the text is a question.
 */
function endsWithQuestion(text: string): boolean {
  const trimmed = text.replace(QUESTION_TRAILER, '')
  return trimmed.endsWith('?') || trimmed.endsWith('\uFF1F')
}

/**
 * The last words the model wrote in the turn that ended at `end`.
 *
 * Only the prose of that turn counts: a message written before the previous
 * turn ended belongs to another turn, and a message written before the run
 * started belongs to another run.
 * @param log - the run's events, in log order.
 * @param end - the `turn/end` of the turn.
 * @param floorSeq - the sequence number of the previous `turn/end`, if any.
 * @param startedAt - when the run opened.
 * @returns the text of the last prose the turn wrote, or undefined.
 */
function turnClosingProse(log: readonly TurnEvent[], end: TurnEvent, floorSeq: number, startedAt: number): string | undefined {
  let closing: string | undefined
  for (const event of log) {
    if (event.type !== 'assistant/message') continue
    if (event.seq >= end.seq || event.seq <= floorSeq) continue
    if (startedAt > 0 && event.time < startedAt) continue
    const content = (event.data as { message?: { content?: unknown } } | undefined)?.message?.content
    if (!Array.isArray(content)) continue
    for (const part of content) {
      const text = (part as { type?: unknown; text?: unknown } | undefined)?.text
      if ((part as { type?: unknown } | undefined)?.type !== 'text') continue
      if (typeof text === 'string' && text.trim() !== '') closing = text
    }
  }
  return closing
}

/**
 * Whether the turn that ended at `end` stopped to ask the operator something.
 *
 * The session log has no event for "the model asked a question": the model
 * ends its turn with the question in its own words, and the answer arrives
 * later as an ordinary message. The last words of a completed turn are
 * therefore the only thing that tells a run which stopped to ask from a run
 * which finished. Only a completed turn can be such a question: a turn that
 * failed is a failure whatever its last words were.
 * @param log - the run's events, in log order.
 * @param end - the `turn/end` of the turn.
 * @param floorSeq - the sequence number of the previous `turn/end`, if any.
 * @param startedAt - when the run opened.
 * @returns whether the turn ended by asking the operator something.
 */
function turnEndAsksUser(log: readonly TurnEvent[], end: TurnEvent, floorSeq: number, startedAt: number): boolean {
  if (turnEndKind(end.data) !== 'completed') return false
  const prose = turnClosingProse(log, end, floorSeq, startedAt)
  return prose !== undefined && endsWithQuestion(prose)
}

/**
 * What the session's history says about the run.
 *
 * @param events - the session's events, in any order.
 * @param options.startedAt - when the run opened; earlier events are not its own.
 * @param options.now - the current instant, in epoch milliseconds.
 * @param options.graceMs - how long a recoverable failure is held; the default
 *   is {@link TURN_FAILURE_GRACE_MS}.
 * @param options.teammate - whether the run is a durable teammate, whose first
 *   completed turn is the only verdict it will ever expose.
 * @param options.awaitUserAnswer - whether a turn that ended by asking the
 *   operator something leaves the run waiting for the answer instead of
 *   settling it.
 * @returns the verdict, or the reason there is none yet.
 */
export function turnVerdictOf(events: readonly TurnEvent[], options: {
  startedAt: number
  now: number
  graceMs?: number
  teammate?: boolean
  awaitUserAnswer?: boolean
}): TurnVerdict {
  const graceMs = options.graceMs ?? TURN_FAILURE_GRACE_MS
  const log = ordered(events)
  const turnEnds = log.filter(event => event.type === 'turn/end'
    && (options.startedAt <= 0 || event.time >= options.startedAt))
  if (turnEnds.length === 0) return { verdict: 'pending', reason: 'no-turn-end' }
  const first = turnEnds[0]
  // A durable teammate keeps its session alive after its turn ends, so the
  // roster never reports it idle and the turn it completed is the only verdict
  // it will ever expose.
  if (options.teammate === true) {
    return turnEndKind(first.data) === 'completed'
      ? { verdict: 'succeeded' }
      : { verdict: 'failed', error: turnFailureText(first.data) }
  }
  // The run's own turn stopped to ask the operator something: the run is not
  // over, it waits for the answer. The answer opens a turn of the run's own
  // work, so what the LAST turn of this run earned is what the run earns —
  // unless that last turn asked again, or a turn is working right now.
  if (options.awaitUserAnswer === true && turnEndAsksUser(log, first, Number.NEGATIVE_INFINITY, options.startedAt)) {
    const last = turnEnds[turnEnds.length - 1]
    if (log.some(event => event.type === 'turn/start' && event.seq > last.seq)) {
      return { verdict: 'pending', reason: 'session-continued' }
    }
    const floorSeq = turnEnds.length > 1 ? turnEnds[turnEnds.length - 2].seq : Number.NEGATIVE_INFINITY
    if (turnEndAsksUser(log, last, floorSeq, options.startedAt)) {
      return { verdict: 'pending', reason: 'awaiting-user' }
    }
    if (turnEndKind(last.data) === 'completed') return { verdict: 'succeeded' }
    const askingCode = turnFailureCode(last.data)
    if (askingCode !== undefined && CONTINUABLE_FAILURE_CODES.includes(askingCode) && options.now - last.time < graceMs) {
      return { verdict: 'held', until: last.time + graceMs, error: turnFailureText(last.data) }
    }
    return { verdict: 'failed', error: turnFailureText(last.data) }
  }
  // The run's own turn completed: the work is done, and whatever came later
  // in that session belongs to whoever wrote it.
  if (turnEndKind(first.data) === 'completed') return { verdict: 'succeeded' }
  // The run's turn failed. The host may re-queue the same prompt after a
  // recoverable failure, and the turn that follows the re-queue is then the
  // run's own outcome.
  const requeued = log.some(event => event.seq > first.seq && inputSourceKind(event) === 'retry')
  const later = turnEnds.filter(event => event.seq > first.seq)
  if (requeued) {
    if (later.length === 0) return { verdict: 'pending', reason: 'session-continued' }
    const candidate = later[later.length - 1]
    // A turn that started after the candidate means the session is working
    // right now: the verdict is not in yet.
    if (log.some(event => event.type === 'turn/start' && event.seq > candidate.seq)) {
      return { verdict: 'pending', reason: 'session-continued' }
    }
    if (turnEndKind(candidate.data) === 'completed') return { verdict: 'succeeded' }
    const code = turnFailureCode(candidate.data)
    if (code !== undefined && CONTINUABLE_FAILURE_CODES.includes(code) && options.now - candidate.time < graceMs) {
      return { verdict: 'held', until: candidate.time + graceMs, error: turnFailureText(candidate.data) }
    }
    return { verdict: 'failed', error: turnFailureText(candidate.data) }
  }
  // Nothing was re-queued yet. A cause the host itself retries is one that
  // grows into a new turn on its own, so the failure waits for that chance.
  const code = turnFailureCode(first.data)
  if (code !== undefined && CONTINUABLE_FAILURE_CODES.includes(code) && options.now - first.time < graceMs) {
    return { verdict: 'held', until: first.time + graceMs, error: turnFailureText(first.data) }
  }
  return { verdict: 'failed', error: turnFailureText(first.data) }
}
