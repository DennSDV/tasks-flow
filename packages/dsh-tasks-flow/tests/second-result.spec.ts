/**
 * The second result of a card: a card that ran twice holds both reports.
 *
 * A card keeps the history of what its runs produced, and every run of that
 * card appends its own result to that history. These cases pin that promise
 * along the whole write path the report tool uses: the model writes a result
 * with `tasks_flow_report`, the board stores it on the card, the answer of the
 * tool reads the whole history back, and the history is still there after the
 * board is restarted and reads its ledger from disk.
 *
 * The card that is run twice is the case the board's own history is about: the
 * second report must land NEXT TO the first one, never replace it and never
 * disappear.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { fixtureWorkspaces } from './workspace-fixture.ts'

const roots: string[] = []
const NOW = 1_700_000_000_000

/**
 * The service resolves its ledger from DSH_HOME, so the live home of the
 * developer must never be the one these cases touch.
 */
let previousHome: string | undefined
let scratchHome: string | undefined

beforeEach(() => {
  previousHome = process.env.DSH_HOME
  scratchHome = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-second-home-'))
  process.env.DSH_HOME = scratchHome
})

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  if (scratchHome !== undefined) rmSync(scratchHome, { recursive: true, force: true })
  scratchHome = undefined
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
})

/** A gateway double: these cases drive the ledger directly and open no session. */
function gateway(): TypertGateway {
  return {
    invoke: async () => { throw new Error('these cases open no session') },
    stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
  } as unknown as TypertGateway
}

interface Board {
  ledger: HostTaskLedger
  tools: ToolDefinition[]
  root: string
}

/** A live board service over a scratch ledger, holding one card. */
async function boardWithCard(): Promise<Board & { taskId: string }> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-second-'))
  roots.push(root)
  const ledger = new HostTaskLedger(root, () => NOW)
  const host = new TasksFlowHostService(gateway(), {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: () => NOW,
    workspaceRegistry: fixtureWorkspaces(),
  })
  const board: Board = { ledger, tools: buildTasksFlowTools(host), root }
  await call(board, 'tasks_flow_create', { workspaceId: 'workspace-fixture', title: 'root', prompt: 'do root' })
  const list = await call(board, 'tasks_flow_list')
  const taskId = (list.tasks as Array<{ id: string }>)[0]!.id
  return { ...board, taskId }
}

/** Run one board tool by name. */
async function call(board: Board, name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const tool = board.tools.find(candidate => candidate.name === name)
  if (tool === undefined) throw new Error('unknown tool ' + name)
  return await tool.execute(args, {} as never) as Record<string, unknown>
}

/** The summaries of the results a card holds, in the order it holds them. */
function summariesOf(card: { runResults?: Array<{ summary?: string }> } | undefined): string[] {
  return (card?.runResults ?? []).map(record => record.summary ?? '')
}

/**
 * Run a card once and let the model write down what that run produced.
 * @param board - the live board.
 * @param taskId - the card that runs.
 * @param summary - what the run produced.
 * @returns the execution that run opened.
 */
async function runAndReport(board: Board, taskId: string, summary: string): Promise<string> {
  const known = board.ledger.state().tasks.find(task => task.id === taskId)?.executions.map(entry => entry.id) ?? []
  const opened = board.ledger.applyRequest('run-' + summary, { kind: 'run', taskId })
  const execution = opened.state.tasks.find(task => task.id === taskId)!
    .executions.find(entry => !known.includes(entry.id))!
  await call(board, 'tasks_flow_report', { taskId, action: 'record', summary })
  board.ledger.settle(taskId, execution.id, 'succeeded')
  return execution.id
}

describe('the second result of a card', () => {
  it('user running a card a second time sees the second report land next to the first one', async () => {
    // Given a card that ran once and wrote down what that run produced
    const board = await boardWithCard()
    await runAndReport(board, board.taskId, 'the first run')

    // When the card runs again and the model writes down what that run produced
    const recorded = await call(board, 'tasks_flow_report', { taskId: board.taskId, action: 'record', summary: 'the second run' })

    // Then the card holds both reports, the first one first
    expect(recorded.ok).toBe(true)
    const card = board.ledger.state().tasks.find(task => task.id === board.taskId)
    expect(summariesOf(card)).toEqual(['the first run', 'the second run'])
  })

  it('user reading the card back after the second run finds both reports on it', async () => {
    // Given a card that ran twice and reported both times
    const board = await boardWithCard()
    await runAndReport(board, board.taskId, 'the first run')
    await runAndReport(board, board.taskId, 'the second run')

    // When the model reads the card back
    const read = await call(board, 'tasks_flow_get', { taskId: board.taskId })

    // Then the card reads back both reports in the order they were written
    const card = read.task as { runResults?: Array<{ summary: string }> }
    expect(summariesOf(card)).toEqual(['the first run', 'the second run'])
  })

  it('user restarting the board after the second run finds both reports on the card', async () => {
    // Given a card that ran twice and reported both times
    const board = await boardWithCard()
    await runAndReport(board, board.taskId, 'the first run')
    await runAndReport(board, board.taskId, 'the second run')

    // When the board is restarted and reads its ledger from disk
    board.ledger.dispose()
    const restarted = new HostTaskLedger(board.root, () => NOW)
    const card = restarted.state().tasks.find(task => task.id === board.taskId)

    // Then the card still holds both reports
    expect(summariesOf(card)).toEqual(['the first run', 'the second run'])
  })
})
