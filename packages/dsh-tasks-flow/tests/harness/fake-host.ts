/**
 * A scripted stand-in for the DSH host the board talks to.
 *
 * The board never runs a model itself: it asks the host for a session, prompts
 * it, and reads the session's history back to learn whether the turn
 * completed. A scenario test therefore needs a host that answers exactly
 * those calls — and that answers them the way the REAL host answers them,
 * because the board's verdict rules read the shape of the answer (a
 * `turn/end` whose reason is `completed` is the only positive evidence of a
 * finished run).
 *
 * This double is therefore a fake, not a stub: it keeps state (sessions,
 * their history, whether they are running) and lets a scenario write the
 * answer it wants the board to read.
 */
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import type { SessionCommandDispatcher } from '../../src/host-runner.ts'

/** How a scripted turn ended. */
export type FakeTurnOutcome = 'completed' | 'error' | 'aborted'

/** One event of a fake session's history. */
export interface FakeRecord {
  event: { type: string; seq: number; time: number; data: unknown }
}

/** One fake session: its id, whether it is running, and its history. */
export interface FakeSession {
  /** The session id the board will know the run by. */
  readonly id: string
  /** Whether the host currently reports the session as running. */
  running: boolean
  /** The session's history, oldest first. */
  readonly records: FakeRecord[]
}

/** How the fake host is set up. */
export interface FakeHostOptions {
  /** Agent presets the fake registry serves; absent serves none. */
  presets?: string[]
  /** The clock the fake stamps its events with. */
  now?: () => number
  /** The model catalog the fake serves. */
  catalog?: unknown
}

/**
 * The scripted DSH host.
 *
 * Every call the board makes is recorded, so a scenario can assert what the
 * board really asked the host for (which preset, which workspace, which
 * prompt) instead of asserting on the board's internals.
 */
export class FakeHost {
  /** The sessions the fake knows, by id. */
  readonly sessions = new Map<string, FakeSession>()
  /** Every prompt the board queued, with the session it went to. */
  readonly prompts: Array<{ sessionId: string; text: string }> = []
  /** Every session the board created, with the composition it asked for. */
  readonly creates: Array<{ sessionId: string; workspaceId?: string; agentPreset?: string; cwd?: string }> = []
  /** Every rename the board asked for. */
  readonly renames: Array<{ sessionId: string; title: string }> = []
  /** Every model selection the board asked for. */
  readonly modelSelections: Array<{ sessionId: string; provider?: string; model: string; reasoningEffort?: string }> = []
  /** Every cancellation the board asked for, in the order it asked. */
  readonly cancels: string[] = []
  /** Every tool call a session made, in the order the sessions made them. */
  readonly toolCalls: Array<{ sessionId: string; name: string; callId: string; args: unknown }> = []
  /** The gateway the board is given; it answers every call the board makes. */
  readonly gateway: TypertGateway

  private readonly presets: string[]
  private readonly now: () => number
  private readonly catalog: unknown
  private seq = 0
  private created = 0

  constructor(options: FakeHostOptions = {}) {
    this.presets = options.presets ?? []
    this.now = options.now ?? Date.now
    this.catalog = options.catalog ?? {}
    this.gateway = {
      invoke: async (request: { namespace: string; method: string; args: Record<string, unknown> }) => this.invoke(request),
      stream: async (request: { namespace: string; method: string; args: Record<string, unknown> }) => this.follow(request),
    } as unknown as TypertGateway
  }

  /**
   * Write the answer a scenario wants the board to read.
   *
   * The answer is what the real host leaves in the session's history: the
   * assistant's own words (which the board records as the run's summary) and
   * the `turn/end` that carries the reason. The session stops running, so the
   * board's next roster poll reads the verdict.
   * @param sessionId - the session that answers.
   * @param outcome - how the turn ended.
   * @param options.text - the assistant's closing words; absent writes none.
   */
  respond(sessionId: string, outcome: FakeTurnOutcome, options: { text?: string } = {}): void {
    const session = this.sessions.get(sessionId)
    if (session === undefined) throw new Error('no such fake session: ' + sessionId)
    const time = this.now()
    if (options.text !== undefined) {
      session.records.push({
        event: {
          type: 'assistant/message',
          seq: this.nextSeq(),
          time,
          data: { message: { content: [{ type: 'text', text: options.text }] } },
        },
      })
    }
    session.records.push({
      event: { type: 'turn/end', seq: this.nextSeq(), time, data: { reason: { kind: outcome } } },
    })
    session.running = false
  }

  /**
   * The session a run of the board is bound to.
   * @param sessionId - the session id.
   * @returns the session, or undefined when the fake never served it.
   */
  session(sessionId: string): FakeSession | undefined {
    return this.sessions.get(sessionId)
  }

  /**
   * Record that the session called a tool.
   *
   * The call rides into the session's history the way the real host records
   * it, so a scenario can assert both on the record and on the live view the
   * board paints from that history.
   *
   * @param sessionId - the session that called the tool.
   * @param name - the tool's name.
   * @param args - the arguments the tool was called with.
   * @returns the id of the call, to hand back as its result.
   */
  callTool(sessionId: string, name: string, args: unknown = {}): string {
    const session = this.sessions.get(sessionId)
    if (session === undefined) throw new Error('no such fake session: ' + sessionId)
    this.seq += 1
    const callId = 'fake-call-' + this.seq
    this.toolCalls.push({ sessionId, name, callId, args })
    session.records.push({
      event: { type: 'tool/call', seq: this.seq, time: this.now(), data: { name, callId, args } },
    })
    return callId
  }

  /**
   * Hand the result of a tool call back to the session.
   *
   * @param sessionId - the session that called the tool.
   * @param callId - the id the call was answered under.
   * @param result - what the tool returned.
   */
  toolResult(sessionId: string, callId: string, result: unknown): void {
    const session = this.sessions.get(sessionId)
    if (session === undefined) throw new Error('no such fake session: ' + sessionId)
    this.seq += 1
    session.records.push({
      event: { type: 'tool/result', seq: this.seq, time: this.now(), data: { callId, result } },
    })
  }

  /**
   * The tool calls of one session, in the order the session made them.
   * @param sessionId - the session to read.
   * @returns the calls, oldest first.
   */
  toolCallsOf(sessionId: string): Array<{ name: string; callId: string; args: unknown }> {
    return this.toolCalls.filter(call => call.sessionId === sessionId).map(call => ({
      name: call.name,
      callId: call.callId,
      args: call.args,
    }))
  }

  /** The next event sequence number of the fake history. */
  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }

  /**
   * The request payload of a gateway call, whatever wire key it arrived under.
   * @param args - the arguments the board sent.
   * @returns the request object, empty when the call carried none.
   */
  private payload(args: Record<string, unknown>): Record<string, unknown> {
    const raw = args.request ?? args._request
    return typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  }

  /**
   * Answer one gateway call.
   * @param request - the call the board made.
   * @returns the answer the real host would give.
   */
  private invoke(request: { namespace: string; method: string; args: Record<string, unknown> }): unknown {
    const payload = this.payload(request.args)
    if (request.namespace === 'agentPresets' && request.method === 'list') {
      return { presets: this.presets.map(id => ({ id })) }
    }
    if (request.namespace !== 'session') {
      throw new Error('unexpected gateway namespace: ' + request.namespace)
    }
    if (request.method === 'create') {
      this.created += 1
      const sessionId = 'fake-session-' + this.created
      this.sessions.set(sessionId, { id: sessionId, running: false, records: [] })
      this.creates.push({
        sessionId,
        ...(typeof payload.workspaceId === 'string' ? { workspaceId: payload.workspaceId } : {}),
        ...(typeof payload.agentPreset === 'string' ? { agentPreset: payload.agentPreset } : {}),
        ...(typeof payload.cwd === 'string' ? { cwd: payload.cwd } : {}),
      })
      return { sessionId }
    }
    if (request.method === 'rename') {
      const sessionId = String(payload.sessionId ?? '')
      const title = String(payload.title ?? '')
      this.renames.push({ sessionId, title })
      return { title, seq: 1 }
    }
    if (request.method === 'cancel') {
      const sessionId = String(payload.sessionId ?? '')
      this.cancels.push(sessionId)
      const session = this.sessions.get(sessionId)
      if (session !== undefined) session.running = false
      return {}
    }
    if (request.method === 'prompt') {
      const sessionId = String(payload.sessionId ?? '')
      const content = Array.isArray(payload.content) ? payload.content : []
      const text = content
        .map(part => (typeof part === 'object' && part !== null ? part as { text?: unknown } : {}))
        .map(part => typeof part.text === 'string' ? part.text : '')
        .join('\n')
      this.prompts.push({ sessionId, text })
      const session = this.sessions.get(sessionId)
      if (session !== undefined) session.running = true
      return { accepted: true }
    }
    if (request.method === 'list') {
      return {
        items: [...this.sessions.values()].map(session => ({ sessionId: session.id, running: session.running })),
      }
    }
    if (request.method === 'modelCatalog') return this.catalog
    if (request.method === 'selectModel') {
      this.modelSelections.push({
        sessionId: String(payload.sessionId ?? ''),
        ...(typeof payload.provider === 'string' ? { provider: payload.provider } : {}),
        model: String(payload.model ?? ''),
        ...(typeof payload.reasoningEffort === 'string' ? { reasoningEffort: payload.reasoningEffort } : {}),
      })
      return {}
    }
    if (request.method === 'projections') {
      return { values: { modelSelection: { lastUsed: { provider: 'fake-provider', model: 'fake-model' } } } }
    }
    if (request.method === 'page') return this.page(payload)
    throw new Error('unexpected gateway call: ' + request.namespace + '/' + request.method)
  }

  /**
   * The history page of one session.
   * @param payload - the request the board sent.
   * @returns the page the real host would serve.
   */
  private page(payload: Record<string, unknown>): unknown {
    const address = payload.address as { sessionId?: unknown } | undefined
    const session = this.sessions.get(String(address?.sessionId ?? ''))
    const records = session?.records ?? []
    return {
      type: 'snapshot',
      header: {},
      cursor: records.length,
      records,
      hasMore: false,
      projections: {},
    }
  }

  /**
   * The opening frame of the session's history stream.
   * @param request - the stream request the board made.
   * @returns an iterable serving one snapshot frame.
   */
  private follow(request: { args: Record<string, unknown> }): AsyncIterable<unknown> {
    const payload = this.payload(request.args)
    const address = payload.address as { sessionId?: unknown } | undefined
    const session = this.sessions.get(String(address?.sessionId ?? ''))
    const records = session?.records ?? []
    const frame = {
      type: 'snapshot',
      header: {},
      cursor: records.length,
      records,
      hasMore: false,
      projections: {},
    }
    return {
      async *[Symbol.asyncIterator]() {
        yield frame
      },
    }
  }
}

/**
 * The command dispatcher the board applies a card's pinned permission with.
 *
 * The board asks the host to run `/permission <level>` inside the run's
 * session; the real host answers with the command's result. The fake answers
 * with a success and records the command, so a scenario can see that the
 * board really pinned the permission it promised.
 */
export class FakeCommandDispatcher implements SessionCommandDispatcher {
  /** Every command the board dispatched, in order. */
  readonly commands: Array<{ sessionId: string; line: string }> = []

  /** The command lines the fake host refuses to acknowledge. */
  readonly refused = new Set<string>()

  /**
   * Answer one command.
   * @param sessionId - the session the command runs in.
   * @param line - the command line.
   * @returns the command's result, as the host would answer it.
   */
  async execute(sessionId: string, line: string): Promise<{ kind: 'success'; text: string } | { kind: 'error'; text: string }> {
    this.commands.push({ sessionId, line })
    if (this.refused.has(line)) return { kind: 'error', text: 'the fake host refused: ' + line }
    return { kind: 'success', text: 'ok' }
  }
}
