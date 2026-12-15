/**
 * Sending a card back to work with a comment.
 *
 * The comment is not a note on the card: it is the work order of the run that
 * opens, and the run that opens has to answer it in the very conversation the
 * card worked in before — the model that did the work still holds it.
 *
 * These cases run over the real ledger and the real Host service with a
 * scripted gateway, so what is asserted is the board's own behaviour: the
 * column the card lands in, the session the comment reaches, and the refusals
 * the board gives when there is nothing to send back.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { startExecution, type TaskRecord } from '../src/core/tasks.ts'
import { fixtureWorkspaces } from './workspace-fixture.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-return-'))
  roots.push(dir)
  return dir
}

type GatewayRequest = { namespace: string; method: string; args: Record<string, unknown> }

/** One message the board queued into a session. */
interface DeliveredPrompt {
  sessionId: string
  text: string
}

/**
 * The gateway a launch needs: the preset registry, the session roster, session
 * creation and prompts. It records every prompt and every created session so a
 * test can read which conversation the comment reached.
 */
function scriptedGateway(script: { roster?: Array<{ sessionId: string, running: boolean }> } = {}) {
  const prompts: DeliveredPrompt[] = []
  const creates: string[] = []
  let created = 0
  async function invoke(request: GatewayRequest): Promise<unknown> {
    const body = (request.args.request ?? {}) as Record<string, unknown>
    if (request.namespace === 'agentPresets' && request.method === 'list') return { presets: [] }
    if (request.namespace !== 'session') throw new Error('unexpected namespace: ' + request.namespace)
    if (request.method === 'modelCatalog') return {}
    if (request.method === 'list') return { items: script.roster ?? [] }
    if (request.method === 'create') {
      created += 1
      const sessionId = 'session-new-' + String(created)
      creates.push(sessionId)
      return { sessionId }
    }
    if (request.method === 'rename') return { title: 'x', seq: 1 }
    if (request.method === 'projections') return { values: {} }
    if (request.method === 'prompt') {
      const content = body.content as Array<{ text: string }>
      prompts.push({ sessionId: String(body.sessionId), text: content[0].text })
      return { accepted: true }
    }
    throw new Error('unexpected gateway call: ' + request.method)
  }
  return { gateway: { invoke } as unknown as TypertGateway, prompts, creates }
}

/** A board over the scripted gateway. */
function makeBoard(gateway: TypertGateway, clock: () => number = () => NOW): { ledger: HostTaskLedger; service: TasksFlowHostService } {
  const ledger = new HostTaskLedger(tempDir(), clock)
  const service = new TasksFlowHostService(gateway, {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: clock,
    workspaceRegistry: fixtureWorkspaces(['workspace-fixture']),
  })
  return { ledger, service }
}

/** Drain the fire-and-forget launch chain. */
async function flushLaunchChain(): Promise<void> {
  for (let turn = 0; turn < 80; turn += 1) await Promise.resolve()
}

/** A card of the board that already ran and settled in a session. */
function seedRanCard(ledger: HostTaskLedger, sessionId: string): TaskRecord {
  ledger.applyRequest('seed-create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Widget rework', description: '', prompt: 'do the work', type: 'bug' } })
  const task = ledger.getTask('card') as TaskRecord
  ledger.saveTaskRecord(startExecution(task, NOW - 10_000, 'exec-1').task)
  ledger.attachSession('card', 'exec-1', sessionId)
  ledger.settle('card', 'exec-1', 'succeeded')
  return ledger.getTask('card') as TaskRecord
}

describe('the card that goes back to work with a comment', () => {
  it('operator sees the card at work and the comment answered in the conversation it worked in', async () => {
    // Given a card that worked in session-1 and settled there, with that
    // conversation still present and idle
    const { gateway, prompts, creates } = scriptedGateway({ roster: [{ sessionId: 'session-1', running: false }] })
    const { ledger, service } = makeBoard(gateway)
    seedRanCard(ledger, 'session-1')

    // When the operator writes a comment and sends the card back to work
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'the widget still has no test' })
    await flushLaunchChain()

    // Then the card is at work, the comment reached the very conversation the
    // work happened in, and no second conversation was opened
    const card = ledger.getTask('card') as TaskRecord
    expect(card.status).toBe('running')
    expect(prompts).toHaveLength(1)
    expect(prompts[0].sessionId).toBe('session-1')
    expect(prompts[0].text).toContain('the widget still has no test')
    expect(creates).toEqual([])
    service.dispose()
  })

  it('operator sees the run of the comment recorded on the card', async () => {
    // Given a card that worked in session-1 and settled there
    const { gateway } = scriptedGateway({ roster: [{ sessionId: 'session-1', running: false }] })
    const { ledger, service } = makeBoard(gateway)
    seedRanCard(ledger, 'session-1')

    // When the operator sends the card back to work
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'the widget still has no test' })
    await flushLaunchChain()

    // Then the card carries the comment and the run that answers it
    const card = ledger.getTask('card') as TaskRecord
    expect(card.comments?.map(entry => entry.text)).toEqual(['the widget still has no test'])
    const run = card.executions.at(-1)
    expect(run?.endedAt).toBeUndefined()
    expect(run?.rework).toEqual({ instructions: 'the widget still has no test', origin: 'return' })
    service.dispose()
  })

  it('operator sees the comment reach the work conversation without the card body again', async () => {
    // Given a card that worked in session-1 and settled there, with that
    // conversation still present and idle
    const { gateway, prompts } = scriptedGateway({ roster: [{ sessionId: 'session-1', running: false }] })
    const { ledger, service } = makeBoard(gateway)
    seedRanCard(ledger, 'session-1')

    // When the operator writes a comment and sends the card back to work
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'the widget still has no test' })
    await flushLaunchChain()

    // Then the prompt is the comment alone: the conversation above already
    // holds the card's own instruction, so it is not repeated and the comment
    // is not dressed up in a preamble
    expect(prompts).toHaveLength(1)
    expect(prompts[0].text).toBe('the widget still has no test')
    service.dispose()
  })

  it('operator sees a card that never ran wait in the queue with the comment on it', async () => {
    // Given a card that never ran
    const { gateway, prompts } = scriptedGateway()
    const { ledger, service } = makeBoard(gateway)
    ledger.applyRequest('seed-create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'do the work' } })

    // When the operator sends it back to work with a comment
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'start with the schema' })
    await flushLaunchChain()

    // Then the card waits in the queue, no run was opened and nothing was said
    const card = ledger.getTask('card') as TaskRecord
    expect(card.status).toBe('todo')
    expect(card.executions).toEqual([])
    expect(card.comments?.map(entry => entry.text)).toEqual(['start with the schema'])
    expect(prompts).toEqual([])
    service.dispose()
  })

  it('operator gets a refusal for a card that is already running', () => {
    // Given a card whose run is still going
    const { gateway } = scriptedGateway()
    const { ledger, service } = makeBoard(gateway)
    ledger.applyRequest('seed-create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Card', description: '', prompt: 'do the work' } })
    const task = ledger.getTask('card') as TaskRecord
    ledger.saveTaskRecord(startExecution(task, NOW - 10_000, 'exec-1').task)

    // When the operator tries to send it back to work
    const attempt = () => service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'again' })

    // Then the board refuses it
    expect(attempt).toThrow()
    service.dispose()
  })

  it('operator gets a refusal for a comment that says nothing', () => {
    // Given a card that worked and settled
    const { gateway } = scriptedGateway()
    const { ledger, service } = makeBoard(gateway)
    seedRanCard(ledger, 'session-1')

    // When the operator sends it back with an empty comment
    const attempt = () => service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: '   ' })

    // Then the board refuses it and the card does not move
    expect(attempt).toThrow()
    expect((ledger.getTask('card') as TaskRecord).status).not.toBe('running')
    service.dispose()
  })

  it('operator sees a card whose checkout is gone answer the comment in a fresh conversation', async () => {
    // Given a card that worked in session-1, settled, and whose work already
    // reached the base branch, so its checkout is gone
    const { gateway, prompts, creates } = scriptedGateway({ roster: [{ sessionId: 'session-1', running: false }] })
    const { ledger, service } = makeBoard(gateway)
    const card = seedRanCard(ledger, 'session-1')
    ledger.saveTaskRecord({
      ...card,
      isolation: {
        branch: 'card/card',
        worktreePath: join(tempDir(), 'worktree'),
        repositoryRoot: tempDir(),
        baseBranch: 'main',
        baseCommit: 'abc',
        merge: { status: 'merged', commit: 'abc' },
      },
    } as TaskRecord)

    // When the operator sends the card back to work
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'one more thing' })
    await flushLaunchChain()

    // Then the comment is answered in a fresh conversation, because the old one
    // has no directory to work in any more, and that fresh conversation is
    // told what the card is, because it has never seen the card
    expect(creates).toHaveLength(1)
    expect(prompts).toHaveLength(1)
    expect(prompts[0].sessionId).toBe(creates[0])
    expect(prompts[0].text).toContain('one more thing')
    expect(prompts[0].text).toContain('do the work')
    service.dispose()
  })

  it('operator sees the run of the comment keep its success when the account was rewritten', async () => {
    // Given a card that asks for a report, that worked in session-1 and that
    // carries the account of that work
    let clock = NOW
    const { gateway } = scriptedGateway({ roster: [{ sessionId: 'session-1', running: false }] })
    const { ledger, service } = makeBoard(gateway, () => clock)
    ledger.applyRequest('seed-create', { kind: 'create', id: 'card', input: { workspaceId: 'workspace-fixture', title: 'Widget rework', description: '', prompt: 'do the work', type: 'bug', reportResults: true } })
    const task = ledger.getTask('card') as TaskRecord
    ledger.saveTaskRecord(startExecution(task, clock - 10_000, 'exec-1').task)
    ledger.attachSession('card', 'exec-1', 'session-1')
    ledger.applyRequest('seed-report', { kind: 'report-result', taskId: 'card', operation: 'record', record: { resultId: 'result-1', result: 'the account of the first work' } })
    ledger.settle('card', 'exec-1', 'succeeded')

    // When the operator sends the card back to work
    clock = NOW + 60_000
    service.apply('return-1', { kind: 'return-to-work', taskId: 'card', comment: 'one more thing' })
    await flushLaunchChain()

    // And the work answers the comment by rewriting the account it left before
    clock = NOW + 90_000
    ledger.applyRequest('seed-rewrite', { kind: 'report-result', taskId: 'card', operation: 'update', resultId: 'result-1', patch: { result: 'the account with the comment answered' } })
    const run = (ledger.getTask('card') as TaskRecord).executions.at(-1)
    ledger.settle('card', run?.id ?? 'exec-2', 'succeeded')

    // Then the run keeps its success: the rewritten account answers the
    // comment, and the card does not wear a failure it never had
    const settled = (ledger.getTask('card') as TaskRecord).executions.at(-1)
    expect(settled?.result).toBe('succeeded')
    expect(settled?.errorCode).toBeUndefined()
    service.dispose()
  })
})
