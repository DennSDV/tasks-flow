/**
 * The run results of a card that outlive the run that wrote them.
 *
 * A card keeps what its runs produced (`runResults`), and that history is
 * evidence: it says what the card has already done, and the next reader of the
 * card — a person, a reviewer, a browser that mirrors the board — is entitled
 * to it. The history therefore has to survive everything that happens to the
 * card afterwards: the settlement of the run, the merge of its branch, the
 * review phase, and the import of a browser document.
 *
 * The paths that write a WHOLE card are the danger: each of them holds a
 * snapshot of the card, and a snapshot that was taken before the result was
 * written does not carry it. A write that REPLACES the card with such a
 * snapshot throws the history away, so every whole-card write merges instead.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host, so every rule these tests certify is
 * the rule the board actually applies.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import type { TaskRecord } from '../src/core/tasks.ts'
import { card, cleanup, endTheReview, review, scenario, workOnTheCard, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * The card as the ledger file on disk holds it.
 *
 * @param live - the scenario.
 * @returns the card of the ledger file.
 */
function cardOnDisk(live: WorkflowScenario): TaskRecord {
  const document = JSON.parse(readFileSync(live.sandbox.ledgerFile, 'utf8')) as { tasks: TaskRecord[] }
  const stored = document.tasks.find(task => task.id === live.cardId)
  if (stored === undefined) throw new Error('the ledger file holds no card ' + live.cardId)
  return stored
}

/**
 * The summaries of the run results a card holds.
 *
 * @param record - the card to read.
 * @returns the summary of every result, in the order the card holds them.
 */
function summariesOf(record: TaskRecord): string[] {
  return (record.runResults ?? []).map(result => result.summary ?? '')
}

describe('the run results of a card', () => {
  it('operator sees the result on the card after the run settled and the branch merged', async () => {
    // Given a card whose work is reviewed by the board and a run that reported what it produced
    const live = scenario({ needReview: true, reviewLevel: 'full' })
    open.push(live)

    // When the run settled and the reviewer was started
    await workOnTheCard(live)

    // Then the result is on the card the board holds
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
    // And it is in the ledger file on disk
    expect(summariesOf(cardOnDisk(live))).toEqual(['the widget is added'])
    // And the reviewer is told to read the card itself, where that result lives:
    // the brief carries the id of the card, never the text of what it produced
    const reviewer = live.host.creates.at(-1)
    const brief = live.host.prompts.find(prompt => prompt.sessionId === reviewer?.sessionId)
    expect(brief?.text ?? '').toContain('Card: ' + live.cardId + '.')
    expect(brief?.text ?? '').toContain('what the run reported')
    expect(brief?.text ?? '').not.toContain('the widget is added')
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the result survive the review phase and the merge it approved', async () => {
    // Given a card whose work is reviewed by the board and a run that reported what it produced
    const live = scenario({ needReview: true, reviewLevel: 'full' })
    open.push(live)
    await workOnTheCard(live)

    // When the reviewer approves the work
    const answer = await review(live, true, 'the work is good')

    // Then the verdict is only recorded while the reviewer is still running, and
    // the result of the run survives that phase of the card
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(card(live).status).toBe('review')
    expect(summariesOf(card(live))).toEqual(['the widget is added'])

    // And when that session ends, the branch is merged back and the card is done,
    // with its result still on it
    await endTheReview(live)
    expect(card(live).status).toBe('done')
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
    // And it is in the ledger file on disk
    expect(summariesOf(cardOnDisk(live))).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the result read back in the answer of the report tool', async () => {
    // Given a card on the board
    const live = scenario()
    open.push(live)

    // When the model records what its run produced
    const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_report')
    if (tool === undefined) throw new Error('the board declares no report tool')
    const answer = await tool.execute({
      taskId: live.cardId,
      action: 'record',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
    }, {} as never) as { ok?: boolean; resultId?: string; results?: Array<{ summary: string }> }

    // Then the answer names the result and reads the whole history back
    expect(answer.ok).toBe(true)
    expect(answer.resultId ?? '').not.toBe('')
    expect((answer.results ?? []).map(result => result.summary)).toEqual(['the widget is added'])
    // And the card holds it
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a browser import keep the history of the card', async () => {
    // Given a card whose run reported what it produced
    const live = scenario()
    open.push(live)
    await workOnTheCard(live)
    const branch = card(live).isolation?.branch ?? ''

    // When a browser document arrives that knows the card but carries no result
    const browserCard = { ...card(live), runResults: undefined, updatedAt: card(live).updatedAt + 1_000 }
    const envelope = parseActionEnvelope({
      requestId: 'browser-import',
      action: { kind: 'import', sourceId: 'browser-1', tasks: [browserCard] },
    })
    if (envelope === undefined) throw new Error('the board refuses the browser document')
    live.ledger.applyRequest('browser-import', envelope.action)

    // Then the result is still on the card
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
    // And it is in the ledger file on disk
    expect(summariesOf(cardOnDisk(live))).toEqual(['the widget is added'])
    // And the card still knows where its work happened
    expect(card(live).isolation?.branch ?? '').toBe(branch)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a browser import keep the result the browser itself carries', async () => {
    // Given a card whose run reported what it produced
    const live = scenario()
    open.push(live)
    await workOnTheCard(live)

    // When a browser document arrives that carries the result of the card
    const browserCard = { ...card(live), updatedAt: card(live).updatedAt + 1_000 }
    const envelope = parseActionEnvelope({
      requestId: 'browser-import',
      action: { kind: 'import', sourceId: 'browser-1', tasks: [browserCard] },
    })
    if (envelope === undefined) throw new Error('the board refuses the browser document')
    live.ledger.applyRequest('browser-import', envelope.action)

    // Then the result is on the card once, not twice
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees a whole-card write merge the history instead of replacing the card', async () => {
    // Given a card whose run reported what it produced and a snapshot taken before it
    const live = scenario()
    open.push(live)
    const stale = { ...card(live) }
    await workOnTheCard(live)

    // When a whole-card write carries that stale snapshot back to the ledger
    live.ledger.saveTaskRecord({ ...stale, status: 'review', updatedAt: stale.updatedAt + 1_000 })

    // Then the card keeps the result the snapshot did not carry
    expect(summariesOf(card(live))).toEqual(['the widget is added'])
    // And the write itself was applied
    expect(card(live).status).toBe('review')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
