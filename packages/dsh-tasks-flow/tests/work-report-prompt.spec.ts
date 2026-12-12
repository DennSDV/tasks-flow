/**
 * The work report of a card run: what the prompt asks the run to write down,
 * where the report lands, and that the board asks for it only when it can
 * store one.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Workspace } from '@deepseek-ai/dsh-workspace/types'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { DEFAULT_WORK_REPORT_INSTRUCTION, WORK_REPORT_CARD_ID_TOKEN, workReportSection } from '../src/core/work-report.ts'
import { HostExecutionRunner, promptText } from '../src/host-runner.ts'

const NOW = new Date(2026, 7, 16, 10, 0, 30).getTime()

type GatewayRequest = {
  namespace: string
  method: string
  args: Record<string, unknown>
}

/** One prompt the runner queued, with its content parts. */
interface PromptCall {
  content: Array<Record<string, unknown>>
}

/**
 * A gateway that records the prompts the runner queues. It answers the calls a
 * launch makes and nothing else.
 */
function recordingGateway() {
  const prompts: PromptCall[] = []
  const gateway = {
    invoke: vi.fn(async (request: GatewayRequest) => {
      if (request.namespace === 'agentPresets') return { presets: [] }
      if (request.method === 'create') return { sessionId: 'session-a' }
      if (request.method === 'rename') return { title: 'Run me', seq: 1 }
      if (request.method === 'selectModel') return { ok: true }
      if (request.method === 'prompt') {
        const payload = request.args.request as { content: Array<Record<string, unknown>> }
        prompts.push({ content: payload.content })
        return { accepted: true }
      }
      if (request.method === 'list') return { items: [] }
      return {}
    }),
  }
  return { gateway, prompts }
}

/** The workspace registry the runner resolves a pinned workspace against. */
function workspaceRegistry() {
  return { list: vi.fn(() => [{ id: 'workspace-a' } as unknown as Workspace]) }
}

/** A card that runs in the workspace the fake registry serves. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Run me', description: '', prompt: 'do the work' }, NOW, 'task-a'),
    workspaceId: 'workspace-a',
    ...overrides,
  }
}

/** How many times the given text occurs in the given text. */
function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

describe('the work report of a card run', () => {
  it('operator running a card is asked to write a report of the work on that card', async () => {
    // Given a board whose report tool is registered
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt asks for one report, written with the board's report tool
    const text = String(prompts[0].content[0].text)
    expect(text).toContain('tasks_flow_report')
    expect(text).toContain("action:'record'")
    expect(text).toContain("taskId:'task-a'")
  })

  it('operator running a card sees a report instruction that asks for proof', () => {
    // Given the length of the instruction the board used before the report was
    // reshaped: 1198 characters of four-part report wording
    const previousLength = 1198

    // When the instruction in use is read
    const instruction = DEFAULT_WORK_REPORT_INSTRUCTION

    // Then the new one stays shorter than the old wording
    expect(instruction.length).toBeLessThan(previousLength)
    // And it says what a record must carry
    expect(instruction).toContain('result')
    expect(instruction).toContain('openQuestions')
    // And it asks for the support of every claim of the result
    expect(instruction).toContain('name its support')
    expect(instruction).toContain('the output of the command or test that shows it')
    expect(instruction).toContain('the commit hash')
    // And it names what was not done and not checked
    expect(instruction).toContain('what was NOT done and what was NOT checked')
    // And it asks for the real values of the trail, never empty lists
    expect(instruction).toContain('never empty lists')
    expect(instruction).toContain("steps:['")
    // And it no longer asks for the four-part report of the old wording
    expect(instruction).not.toContain('four parts')
    expect(instruction).not.toContain('name that place')
    expect(instruction).not.toContain('Write it once')
  })

  it('operator running a card is told what the report has to state', async () => {
    // Given a board whose report tool is registered
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt names the short outcome and the open questions
    const text = String(prompts[0].content[0].text)
    expect(text).toContain("result:'")
    expect(text).toContain("openQuestions:[")
  })

  it('operator running a card is told where the report lands', async () => {
    // Given a board whose report tool is registered
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt names the card the report is written on
    const text = String(prompts[0].content[0].text)
    expect(text).toContain("taskId:'task-a'")
  })

  it('operator running a card on a deployment without the report tool gets the prompt it had', async () => {
    // Given a deployment that serves no board tool registry
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => false,
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt asks for no report: the board could not store one
    const text = String(prompts[0].content[0].text)
    expect(text).toBe('do the work')
  })

  it('operator running a card that asks for a report gets one report instruction, not two', async () => {
    // Given a card that asks for a report and a board whose report tool is registered
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
    })
    // When the card runs
    await runner.launch(card({ reportResults: true }), {})
    // Then the prompt carries the board's one report instruction and no second one
    const text = String(prompts[0].content[0].text)
    expect(countOf(text, "tasks_flow_report({ action:'record', taskId:'task-a'")).toBe(1)
    expect(text).not.toContain('Result report (this card asks for one)')
  })

  it('operator running a card that refuses a report gets no report instruction', async () => {
    // Given a card that refuses a report and a board whose report tool is registered
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
    })
    // When the card runs
    await runner.launch(card({ reportResults: false }), {})
    // Then the prompt asks for no report: the card's own answer wins
    const text = String(prompts[0].content[0].text)
    expect(text).toBe('do the work')
    expect(text).not.toContain('tasks_flow_report')
  })

  it('operator running a card reads the work report as the last instruction of the prompt', () => {
    // Given a card whose board can store a report
    const target = { cardId: 'task-a' }
    // When the prompt is composed
    const text = promptText(card(), { workReport: target })
    // Then the report section closes the prompt, after the card body
    expect(text.endsWith(workReportSection(target))).toBe(true)
    expect(text.indexOf('do the work')).toBeLessThan(text.indexOf('tasks_flow_report'))
  })

  it('operator running a card on a board that cannot store a report reads no report section', () => {
    // Given a card whose board cannot store a report
    // When the prompt is composed
    const text = promptText(card())
    // Then the prompt is the card body alone, as it was before the report existed
    expect(text).toBe('do the work')
  })

  it('operator who wrote an instruction sees it in the prompt, with the card id filled in', async () => {
    // Given a board whose report tool is registered and whose operator wrote
    // an instruction of their own
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
      workReportInstruction: () => `Report the work on card ${WORK_REPORT_CARD_ID_TOKEN} in two lines.`,
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt carries the operator's own text, and the card's id takes
    // the place of the token the text names
    const text = String(prompts[0].content[0].text)
    expect(text).toContain('Report the work on card task-a in two lines.')
    expect(text).not.toContain(WORK_REPORT_CARD_ID_TOKEN)
  })

  it('operator who cleared the instruction sees the board wording in the prompt', async () => {
    // Given a board whose operator cleared the instruction
    const { gateway, prompts } = recordingGateway()
    const runner = new HostExecutionRunner(gateway, undefined, workspaceRegistry(), undefined, undefined, {
      reportTool: () => true,
      workReportInstruction: () => '   ',
    })
    // When the card runs
    await runner.launch(card(), {})
    // Then the prompt carries the board's own wording, which is what a board
    // nobody configured has always said
    const text = String(prompts[0].content[0].text)
    expect(text).toContain(DEFAULT_WORK_REPORT_INSTRUCTION.split('\n')[0]!.split(WORK_REPORT_CARD_ID_TOKEN).join('task-a'))
  })

  it('operator reading the report section sees the card id in every place the instruction names it', () => {
    // Given an instruction that names the card in two places
    const target = { cardId: 'task-a', instruction: `On ${WORK_REPORT_CARD_ID_TOKEN} and on ${WORK_REPORT_CARD_ID_TOKEN}.` }
    // When the section is composed
    const text = workReportSection(target)
    // Then both places carry the card's id
    expect(text).toBe('On task-a and on task-a.')
  })
})
