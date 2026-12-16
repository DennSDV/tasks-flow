/**
 * The card's report request: whether the run of this card is asked to write
 * down what it produced.
 *
 * The field is additive and optional. A card written before it existed keeps
 * running exactly as it did, so the prompt of such a run stays byte-for-byte
 * the prompt it always had; a card that states the request gets one more
 * section, and the request is a request: an instruction in the card's own
 * prompt that forbids writing a report wins over it.
 */
import { describe, expect, it } from 'vitest'
import { createTask } from '../src/core/tasks.ts'
import { applyUpdateTask, hasContentPatch } from '../src/core/use-cases/task-update.ts'
import { promptText } from '../src/host-runner.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

/** How many times the given text occurs in the given text. */
function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

function card(overrides: { expectedResult?: string; reportResults?: boolean } = {}) {
  return createTask(
    {
      title: 'Fix the login page',
      description: 'The button color is wrong',
      prompt: 'Fix the login button styles',
      ...(overrides.expectedResult === undefined ? {} : { expectedResult: overrides.expectedResult }),
      ...(overrides.reportResults === undefined ? {} : { reportResults: overrides.reportResults }),
    },
    NOW,
    'task-expected',
  )
}

/**
 * A card that refuses the report.
 *
 * `createTask` stores the request only when the card asks for one, so the
 * refusal is the stored `false` an update wrote on the card.
 */
function refusingCard(overrides: { expectedResult?: string } = {}) {
  return { ...card(overrides), reportResults: false }
}

describe('the card report request on the wire', () => {
  it('operator creating a card that asks for a report gets it carried, an unusable value refused', () => {
    // Given a create action carrying the report request
    const accepted = parseActionEnvelope({
      requestId: 'create-report',
      action: {
        kind: 'create',
        id: 'task-expected',
        input: { title: 'T', description: '', prompt: 'p', reportResults: true },
      },
    })

    // When the wire gate reads the action
    // Then the action is accepted with the request intact
    expect(accepted?.action.kind).toBe('create')
    const createInput = accepted === undefined
      ? undefined
      : (accepted.action as { input: { reportResults?: boolean } }).input
    expect(createInput?.reportResults).toBe(true)

    // And a non-boolean value is refused rather than repaired on the way in
    expect(parseActionEnvelope({
      requestId: 'create-report-bad',
      action: { kind: 'create', id: 'task-expected', input: { title: 'T', description: '', prompt: 'p', reportResults: 'yes' } },
    })).toBeUndefined()
  })

  it('operator editing the report request gets it carried, a malformed value refused', () => {
    // Given an update patch carrying the report request
    const accepted = parseActionEnvelope({
      requestId: 'update-report',
      action: { kind: 'update', taskId: 'task-expected', patch: { reportResults: false } },
    })

    // When the wire gate reads the patch
    // Then the patch is accepted with the request intact
    expect(accepted?.action.kind).toBe('update')
    const updatePatch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { reportResults?: boolean } }).patch
    expect(updatePatch?.reportResults).toBe(false)

    // And a non-boolean value is refused
    expect(parseActionEnvelope({
      requestId: 'update-report-bad',
      action: { kind: 'update', taskId: 'task-expected', patch: { reportResults: { text: 'nope' } } },
    })).toBeUndefined()
  })
})

describe('the card report request in the ledger', () => {
  it('operator creating a card that asks for a report keeps the request, a card that asks for none carries none', () => {
    // Given a card created with the request and one created without it
    const stored = card({ reportResults: true })
    const silent = card()

    // When the card is created
    // Then the request is stored on the first card and absent on the second
    expect(stored.reportResults).toBe(true)
    expect(silent.reportResults).toBeUndefined()
  })

  it('operator editing the report request turns it on and off and keeps an untouched one', () => {
    // Given a card that asks for a report
    const before = [card({ reportResults: true })]

    // When the request is taken back, left alone and asked for again
    const taken = applyUpdateTask(before, 'task-expected', { reportResults: false }, NOW + 1)
    const untouched = applyUpdateTask(before, 'task-expected', { title: 'Another title' }, NOW + 1)
    const undefinedValue = applyUpdateTask(before, 'task-expected', { reportResults: undefined }, NOW + 1)
    const asked = applyUpdateTask([card()], 'task-expected', { reportResults: true }, NOW + 1)

    // Then the request is off, kept, kept and on respectively
    expect(taken[0].reportResults).toBe(false)
    expect(untouched[0].reportResults).toBe(true)
    expect(undefinedValue[0].reportResults).toBe(true)
    expect(asked[0].reportResults).toBe(true)
  })

  it('operator editing a running card cannot change the report request', () => {
    // Given a card whose report request is card content
    // When the patch is inspected
    // Then it counts as a content patch and inherits the content gate
    expect(hasContentPatch({ reportResults: true })).toBe(true)
  })
})

describe('the report request in the execution prompt', () => {
  it('operator running a card that asks for a report gives the model the report instruction', () => {
    // Given a card asking for a report and a board that can store one
    const composed = promptText(card({ reportResults: true }), { workReport: { cardId: 'task-expected' } })

    // When the run prompt is composed
    // Then the prompt names the report tool, the card it lands on and the
    // things the report carries
    expect(composed).toContain('Report this run on card')
    expect(composed).toContain('tasks_flow_report')
    expect(composed).toContain("taskId:'task-expected'")
    expect(composed).toContain('result')
    expect(composed).toContain('openQuestions')
    expect(composed).toContain('steps')
    expect(composed).toContain('files')
    expect(composed).toContain('commits')
  })

  it('operator running a card that asks for a report never gets the report instruction twice', () => {
    // Given a card asking for a report and a board that can store one
    const composed = promptText(card({ reportResults: true }), { workReport: { cardId: 'task-expected' } })

    // When the run prompt is composed
    // Then the prompt carries exactly one report instruction, the board's own
    expect(countOf(composed, "tasks_flow_report({ action:'record', taskId:'task-expected'")).toBe(1)
    expect(composed).not.toContain('Result report (this card asks for one)')
  })

  it('operator running a card that forbids reporting gets no report instruction at all', () => {
    // Given a card whose own answer says no report, and a board that asks for one
    const composed = promptText(refusingCard(), { workReport: { cardId: 'task-expected' } })

    // When the run prompt is composed
    // Then the prompt carries no report instruction: the card's answer wins
    expect(composed).toBe('Fix the login button styles')
    expect(composed).not.toContain('tasks_flow_report')
  })

  it('operator running a card without the request still gets the board\'s own report instruction', () => {
    // Given a card that says nothing about reporting and a board that can store one
    const composed = promptText(card(), { workReport: { cardId: 'task-expected' } })

    // When the run prompt is composed
    // Then the prompt carries the board's one report instruction
    expect(countOf(composed, "tasks_flow_report({ action:'record', taskId:'task-expected'")).toBe(1)
  })

  it('operator running a card without the request gets the prompt it always had', () => {
    // Given a card written before the field existed
    const composed = promptText(card())

    // When the run prompt is composed
    // Then no section appears and the prompt is the bare instruction
    expect(composed).toBe('Fix the login button styles')
    expect(composed).not.toContain('tasks_flow_report')
  })

  it('operator running a card that refuses the request gets the prompt it always had', () => {
    // Given a card that states it asks for no report
    const composed = promptText(refusingCard())

    // When the run prompt is composed
    // Then no section appears and the prompt is the bare instruction
    expect(composed).toBe('Fix the login button styles')
    expect(composed).not.toContain('tasks_flow_report')
  })

  it('operator running a card reads the report last, after the launch context', () => {
    // Given a card with an expectation, a report request and a launch context
    const composed = promptText(card({ expectedResult: 'The button turns green', reportResults: true }), {
      cardContext: { cardId: 'task-expected', linked: [] },
      workReport: { cardId: 'task-expected' },
    })

    // When the run prompt is composed
    // Then the sections follow each other in that order, and the expectation
    // is not injected: the model reads it in the card itself
    const body = composed.indexOf('Fix the login button styles')
    const launch = composed.indexOf('This run was started from a task card')
    const report = composed.indexOf('Report this run on card')
    expect(body).toBeLessThan(launch)
    expect(launch).toBeLessThan(report)
    expect(composed).not.toContain('Expected result')
    expect(composed).not.toContain('The button turns green')
  })
})

describe('the report request in the dispatch section', () => {
  it('operator dispatching a subtask that asks for a report is told to write it', () => {
    // Given a card whose unfinished subtask asks for a report
    const composed = promptText(card(), {
      descendants: [{ id: 'sub-1', title: 'Fix the button', status: 'todo', reportResults: true }],
    })

    // When the run prompt is composed
    // Then the dispatch section names the report tool for that subtask
    expect(composed).toContain('tasks_flow_report')
    expect(composed).toContain('reports its result')
  })

  it('operator dispatching a subtask that asks for no report gets the dispatch section it always had', () => {
    // Given a card whose unfinished subtask asks for no report
    const composed = promptText(card(), {
      descendants: [{ id: 'sub-1', title: 'Fix the button', status: 'todo' }],
    })

    // When the run prompt is composed
    // Then the dispatch section names no report tool
    expect(composed).not.toContain('tasks_flow_report')
    expect(composed).not.toContain('reports its result')
  })
})
