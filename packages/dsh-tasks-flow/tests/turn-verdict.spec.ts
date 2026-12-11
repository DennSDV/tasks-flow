import { describe, expect, it } from 'vitest'
import {
  CONTINUABLE_FAILURE_CODES,
  TURN_FAILURE_GRACE_MS,
  turnFailureText,
  turnVerdictOf,
  type TurnEvent,
} from '../src/core/turn-verdict.ts'

/**
 * One session event of the log the runner reads.
 * @param type - the event type.
 * @param seq - the sequence number.
 * @param time - when the event was written.
 * @param data - the event payload.
 * @returns the event.
 */
function event(type: string, seq: number, time: number, data: unknown = {}): TurnEvent {
  return { type, seq, time, data }
}

/**
 * A provider failure the harness recorded with its own cause.
 * @param seq - the sequence number of the turn end.
 * @param time - when the turn ended.
 * @param code - the provider's error code.
 * @returns the turn end event.
 */
function providerFailure(seq: number, time: number, code = 'RATE_LIMIT'): TurnEvent {
  return event('turn/end', seq, time, {
    reason: { kind: 'error', error: { message: 'provider is busy', code, status: 429 } },
  })
}

describe('turn verdict', () => {
  it('operator sees the run survive a provider failure the host re-queued', () => {
    // Given a session whose turn failed on a provider limit and whose prompt
    // the host re-queued, so the work ran again in the next turn
    const events = [
      event('turn/start', 5, 1_000),
      providerFailure(18, 2_000),
      event('user/message', 25, 3_000, { content: [], source: { kind: 'retry' } }),
      event('turn/start', 21, 3_010),
      event('turn/end', 40, 9_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 10_000 })

    // Then the run succeeded: the work the re-queued turn did is the work the
    // run did
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees the run wait while the re-queued turn is still running', () => {
    // Given a session whose prompt the host re-queued after a provider failure
    // and whose next turn has not ended yet
    const events = [
      providerFailure(18, 2_000),
      event('agent/inbox/spliced', 20, 3_000, { inserted: [{ source: { kind: 'retry' } }] }),
      event('turn/start', 21, 3_010),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 10_000 })

    // Then the board has no verdict and waits for the session to say more
    expect(verdict).toEqual({ verdict: 'pending', reason: 'session-continued' })
  })

  it('operator sees a recoverable failure held while the host may still re-queue it', () => {
    // Given a session whose turn failed on a provider limit and whose prompt
    // nothing has re-queued yet
    const events = [providerFailure(18, 2_000)]

    // When the board reads the verdict of that run inside the grace
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_000 + TURN_FAILURE_GRACE_MS - 1 })

    // Then the failure is held until the grace passes: the host re-queues such
    // a prompt on its own, and the run must not close before it could
    expect(verdict).toEqual({
      verdict: 'held',
      until: 2_000 + TURN_FAILURE_GRACE_MS,
      error: 'agent turn ended with an error: RATE_LIMIT (429): provider is busy',
    })
  })

  it('operator sees a recoverable failure become the verdict after the grace', () => {
    // Given a session whose turn failed on a provider limit and stayed silent
    const events = [providerFailure(18, 2_000)]

    // When the board reads the verdict of that run after the grace
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_000 + TURN_FAILURE_GRACE_MS })

    // Then the failure is the verdict, and it names the provider's cause
    expect(verdict).toEqual({
      verdict: 'failed',
      error: 'agent turn ended with an error: RATE_LIMIT (429): provider is busy',
    })
  })

  it('operator sees an unnamed failure settle the run at once', () => {
    // Given a session whose turn ended with an error the harness did not name
    const events = [event('turn/end', 18, 2_000, { reason: { kind: 'error' } })]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500 })

    // Then the failure is the verdict at once, in the board's historical wording
    expect(verdict).toEqual({ verdict: 'failed', error: 'agent turn ended with an error' })
  })

  it('operator sees a turn that ended without completing report its reason', () => {
    // Given a session whose turn was interrupted
    const events = [event('turn/end', 18, 2_000, { reason: { kind: 'interrupted' } })]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500 })

    // Then the verdict names the reason the turn ended for
    expect(verdict).toEqual({ verdict: 'failed', error: 'agent turn ended without completing: interrupted' })
  })

  it('operator sees the completed turn settle the run even when the session went on', () => {
    // Given a session whose run completed and whose operator typed afterwards
    const events = [
      event('turn/end', 100, 1_100, { reason: { kind: 'completed' } }),
      event('user/message', 200, 2_000, { content: [{ type: 'text', text: 'more' }], source: { kind: 'user' } }),
      event('turn/end', 300, 3_000, { reason: { kind: 'error' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 1_000, now: 4_000 })

    // Then the run succeeded: the later turn belongs to the operator
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees no verdict while the session has not ended a turn', () => {
    // Given a session that has not ended a turn of the run yet
    const events = [event('turn/start', 5, 1_000)]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 4_000 })

    // Then the board waits for the session to say more
    expect(verdict).toEqual({ verdict: 'pending', reason: 'no-turn-end' })
  })

  it('operator sees a teammate settle from the turn it completed', () => {
    // Given a durable teammate whose session stays alive after its turn ended
    const events = [event('turn/end', 100, 1_100, { reason: { kind: 'completed' } })]

    // When the board reads the verdict of that teammate
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 4_000, teammate: true })

    // Then the turn it completed is the verdict
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees the failure text carry the provider cause', () => {
    // Given a provider failure that named its code, its status and its message
    const data = { reason: { kind: 'error', error: { message: 'quota exhausted', code: 'RATE_LIMIT', status: 429 } } }

    // When the board writes the failure down
    const text = turnFailureText(data)

    // Then the text names the cause after the board's own sentence
    expect(text).toBe('agent turn ended with an error: RATE_LIMIT (429): quota exhausted')
  })

  it('operator sees every provider cause the host retries held instead of settled', () => {
    // Given one provider failure per cause the host itself retries
    const causes = ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE', 'STREAM_CLOSED', 'INVALID_TOOL_ARGUMENTS']

    // When the board reads the verdict of each of them
    const verdicts = causes.map(code => turnVerdictOf(
      [event('turn/end', 100, 1_100, { reason: { kind: 'error', error: { code } } })],
      { startedAt: 0, now: 2_000 },
    ))

    // Then every one of them waits for the grace the host's own policy gives it
    expect(verdicts.map(verdict => verdict.verdict)).toEqual(causes.map(() => 'held'))
    expect(CONTINUABLE_FAILURE_CODES).toEqual(causes)
  })
})

describe('the run that stopped to ask the operator something', () => {
  /**
   * One message the model wrote, in the shape the session log records it.
   * @param seq - the sequence number.
   * @param time - when the message was written.
   * @param text - what the model said.
   * @returns the event.
   */
  function assistantProse(seq: number, time: number, text: string): TurnEvent {
    return event('assistant/message', seq, time, { message: { content: [{ type: 'text', text }] } })
  }

  /**
   * The answer the operator typed into the same conversation.
   * @param seq - the sequence number.
   * @param time - when the answer arrived.
   * @returns the event.
   */
  function operatorAnswer(seq: number, time: number): TurnEvent {
    return event('user/message', seq, time, { content: [{ type: 'text', text: 'the second one' }], source: { kind: 'user' } })
  }

  it('operator sees the run wait while its turn ended by asking a question', () => {
    // Given a session whose turn completed with a question as its last words
    const events = [
      event('turn/start', 5, 1_000),
      assistantProse(40, 1_900, 'Both readings fit. Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, awaitUserAnswer: true })

    // Then the run is not over: it waits for the answer, and the board records
    // no success and no failure while it does
    expect(verdict).toEqual({ verdict: 'pending', reason: 'awaiting-user' })
  })

  it('operator sees the run wait again when the turn after the answer asks again', () => {
    // Given a session that asked, was answered, and asked once more
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
      operatorAnswer(50, 3_000),
      event('turn/start', 51, 3_010),
      assistantProse(60, 3_900, 'And which branch should I merge into?'),
      event('turn/end', 61, 4_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 4_500, awaitUserAnswer: true })

    // Then the new question keeps the run waiting, exactly like the first one
    expect(verdict).toEqual({ verdict: 'pending', reason: 'awaiting-user' })
  })

  it('operator sees the run at work while the turn after the answer is still running', () => {
    // Given a session that asked, was answered, and started the next turn
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
      operatorAnswer(50, 3_000),
      event('turn/start', 51, 3_010),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 3_500, awaitUserAnswer: true })

    // Then the board waits for the session to say more
    expect(verdict).toEqual({ verdict: 'pending', reason: 'session-continued' })
  })

  it('operator sees the run succeed on the turn that followed the answer', () => {
    // Given a session that asked, was answered, and finished the work in the
    // turn the answer opened
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
      operatorAnswer(50, 3_000),
      event('turn/start', 51, 3_010),
      assistantProse(60, 3_900, 'The second one is implemented and the suite is green.'),
      event('turn/end', 61, 4_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 4_500, awaitUserAnswer: true })

    // Then the run succeeded: the turn the answer opened is the run's own work
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees the failure of the turn that followed the answer', () => {
    // Given a session that asked, was answered, and whose next turn failed on
    // a cause the host does not retry
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
      operatorAnswer(50, 3_000),
      event('turn/start', 51, 3_010),
      event('turn/end', 61, 4_000, { reason: { kind: 'interrupted' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 4_500, awaitUserAnswer: true })

    // Then the failure of that turn is the run's failure
    expect(verdict).toEqual({ verdict: 'failed', error: 'agent turn ended without completing: interrupted' })
  })

  it('operator sees a turn whose last words are not a question settle as before', () => {
    // Given a session whose completed turn ended on a statement
    const events = [
      assistantProse(40, 1_900, 'Should I keep the old flag? I kept it, and the suite is green.'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, awaitUserAnswer: true })

    // Then the completed turn is the verdict
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees a failed turn whose last words were a question keep its failure', () => {
    // Given a session whose turn failed after asking something
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      providerFailure(41, 2_000),
    ]

    // When the board reads the verdict of that run inside the grace
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, awaitUserAnswer: true })

    // Then the failure is held like any other recoverable failure: only a
    // completed turn can be a question that waits for an answer
    expect(verdict).toEqual({
      verdict: 'held',
      until: 2_000 + TURN_FAILURE_GRACE_MS,
      error: 'agent turn ended with an error: RATE_LIMIT (429): provider is busy',
    })
  })

  it('operator sees a teammate settle from its first completed turn even when it asked', () => {
    // Given a durable teammate whose only turn ended by asking something
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that teammate
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, teammate: true, awaitUserAnswer: true })

    // Then the turn it completed is still the only verdict it will ever expose
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees a session the board does not let wait settle on its asking turn', () => {
    // Given a session whose turn completed with a question as its last words
    const events = [
      assistantProse(40, 1_900, 'Which one do you mean?'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of a session whose contract is to
    // settle whatever it says (a reviewer, a tester, a conflict resolution)
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500 })

    // Then the completed turn is the verdict: its silence is not an approval,
    // and a question is not a verdict
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })

  it('operator sees a question the model wrapped in emphasis or quotes still read as a question', () => {
    // Given a session whose turn ended on a question the model decorated
    const events = [
      assistantProse(40, 1_900, 'Which of the two do you mean?**'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, awaitUserAnswer: true })

    // Then the decoration does not hide the question
    expect(verdict).toEqual({ verdict: 'pending', reason: 'awaiting-user' })
  })

  it('operator sees a question the model wrote in full width still read as a question', () => {
    // Given a session whose turn ended on a question written with the
    // full-width mark a Chinese keyboard types
    const events = [
      assistantProse(40, 1_900, '\u4f60\u6307\u7684\u662f\u54ea\u4e00\u4e2a\uff1f'),
      event('turn/end', 41, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 0, now: 2_500, awaitUserAnswer: true })

    // Then the run waits for the answer
    expect(verdict).toEqual({ verdict: 'pending', reason: 'awaiting-user' })
  })

  it('operator sees a question the model wrote before the run started ignored', () => {
    // Given a session that asked something in a conversation that is older
    // than the run, and whose own turn ended on a statement
    const events = [
      assistantProse(40, 900, 'Which one do you mean?'),
      event('turn/end', 41, 950, { reason: { kind: 'completed' } }),
      event('turn/start', 50, 1_100),
      assistantProse(60, 1_900, 'The second one is implemented.'),
      event('turn/end', 61, 2_000, { reason: { kind: 'completed' } }),
    ]

    // When the board reads the verdict of that run
    const verdict = turnVerdictOf(events, { startedAt: 1_000, now: 2_500, awaitUserAnswer: true })

    // Then the run's own turn is the verdict: an older conversation is not
    // this run's question
    expect(verdict).toEqual({ verdict: 'succeeded' })
  })
})
