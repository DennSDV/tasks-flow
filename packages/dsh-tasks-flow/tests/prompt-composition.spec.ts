/**
 * The composition of a card run's prompt (card #255).
 *
 * The board used to inject its instruction sections on both sides of the card's
 * own text: preambles ahead of it, the expected result, the launch context and
 * the report instruction after it. The operator's task therefore sat in the
 * middle of the message, and every section repeated its own framing. This spec
 * pins the single-block composition: the card's task comes first, then ONE
 * contiguous block of board instructions with one header, and the board-owned
 * sections drop the framing the header already says.
 */
import { describe, expect, it } from 'vitest'
import { promptText, RUN_INSTRUCTION_BLOCK_HEADER } from '../src/host-runner.ts'
import { createTask } from '../src/core/tasks.ts'
import type { TaskRecord, TaskType } from '../src/core/tasks.ts'

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0)

/**
 * What a test hands to the card helper.
 *
 * The stored card carries the kind of a card as it was written down, which
 * may be a kind this build does not know; the create input takes the closed
 * set of kinds only. The helper therefore narrows the kind back to the known
 * ones and leaves every other field of the card as it is.
 */
type CardOverrides = Omit<Partial<TaskRecord>, 'type'> & { type?: TaskType }

function card(overrides: CardOverrides = {}): TaskRecord {
  return createTask(
    { title: 'The button', description: '', prompt: 'Fix the red button', ...overrides },
    NOW,
    'task-1',
  )
}

describe('the single instruction block of a card run prompt', () => {
  it('operator running a bare card gets its own text byte for byte', () => {
    // Given a card whose board adds nothing to the run: no tags, no sections
    // When the board composes the prompt of the card
    // Then the prompt is the card's own text, byte for byte, with no header
    expect(promptText(card())).toBe('Fix the red button')
    expect(promptText(card(), {})).toBe('Fix the red button')
  })

  it('operator sees the task first and the whole board block after it', () => {
    // Given a card with tags, skills and an expectation, run with a report duty
    // When the board composes the prompt of the run
    const composed = promptText(card({
      expectedResult: 'The button renders in the primary color',
      tags: [{ name: 'qa', promptPrefix: 'run the gate' }],
      skills: ['systematic-debugging'],
    }), {
      cardContext: { cardId: 'task-1', linked: [] },
      workReport: { cardId: 'task-1' },
      artifacts: { path: 'C:\\repo\\.dsh-tasks-flow\\artifacts\\task-1' },
    })

    // Then the operator's task is the first block of the message.
    expect(composed.startsWith('Fix the red button\n\n')).toBe(true)
    // And the board block opens with its one header right after the task.
    expect(composed.indexOf(RUN_INSTRUCTION_BLOCK_HEADER)).toBe(composed.indexOf('\n\n') + 2)
    // And nothing of the task comes after the header: no sandwich.
    expect(composed.indexOf('Fix the red button', composed.indexOf(RUN_INSTRUCTION_BLOCK_HEADER))).toBe(-1)
  })

  it('operator reading a run with every section sees the fixed order in the block', () => {
    // Given a card that pulls in every section of the board at once
    // When the board composes the prompt of the run
    const composed = promptText(card({
      expectedResult: 'The button turns green',
      tags: [{ name: 'qa', promptPrefix: 'run the gate' }],
      skills: ['systematic-debugging'],
    }), {
      descendants: [{ id: 'a', title: 'sub', status: 'todo' }],
      schedule: { triggeredAt: NOW, timeZone: 'Europe/Minsk', mode: 'cron', cron: '0 9 * * *' },
      // A rework of the board's own check of the report: it keeps the full
      // block, so every section of the board stands in it. A rework a REVIEWER
      // ordered does not: it carries only the review comments.
      rework: { origin: 'report', instructions: 'add the proof' },
      cardContext: { cardId: 'task-1', linked: [] },
      workReport: { cardId: 'task-1' },
      artifacts: { path: 'C:\\artifacts\\task-1' },
      isolation: { repositoryRoot: 'C:\\repo', worktreePath: 'C:\\wt', branch: 'tasks-flow/1', baseBranch: 'dev', baseCommit: 'abc', merge: { status: 'pending' } },
      launchPreamble: 'The gate says what this run is.',
      files: [{ name: 'shot.png', path: 'C:\\store\\shot.png', bytes: 10, mediaType: 'image/png' }],
    })

    // Then the sections stand in their fixed relative order, each before the next
    const at = (needle: string) => composed.indexOf(needle)
    expect(at('isolated checkout')).toBeLessThan(at('The gate says what this run is.'))
    expect(at('The gate says what this run is.')).toBeLessThan(at('Tag hints'))
    expect(at('Tag hints')).toBeLessThan(at('systematic-debugging'))
    expect(at('systematic-debugging')).toBeLessThan(at('one directory for its artifacts'))
    expect(at('one directory for its artifacts')).toBeLessThan(at('Attachments'))
    expect(at('Attachments')).toBeLessThan(at('Scheduled run'))
    expect(at('Scheduled run')).toBeLessThan(at('unfinished subtask'))
    expect(at('unfinished subtask')).toBeLessThan(at('REWORK INSTRUCTIONS BEGIN'))
    expect(at('REWORK INSTRUCTIONS BEGIN')).toBeLessThan(at('This run was started from a task card'))
    expect(at('This run was started from a task card')).toBeLessThan(at('Report this run on card'))
    // The card's expected result is not a section of the prompt: the model
    // reads it in the card itself, so the prompt does not repeat it.
    expect(at('Expected result')).toBe(-1)
    expect(at('The button turns green')).toBe(-1)
  })

  it('operator sees the board framing said once, in the block header', () => {
    // Given a card with tags, skills, artifacts, attachments and a schedule
    // When the board writes its sections, the framing the header already
    // says is not repeated inside any of them
    // (Then every board-owned heading reads short and self-explanatory)
    const composed = promptText(card({
      tags: [{ name: 'qa', promptPrefix: 'run the gate' }],
      skills: ['systematic-debugging'],
    }), {
      artifacts: { path: 'C:\\artifacts\\task-1' },
      files: [{ name: 'shot.png', path: 'C:\\store\\shot.png', bytes: 10, mediaType: 'image/png' }],
      schedule: { triggeredAt: NOW, timeZone: 'Europe/Minsk', mode: 'cron', cron: '0 9 * * *' },
    })

    expect(composed).toContain('Tag hints:')
    expect(composed).not.toContain('injected before every run')
    expect(composed).toContain('skill` tool')
    expect(composed).not.toContain('chosen on the task board')
    expect(composed).toContain('Attachments (read-only paths')
    expect(composed).not.toContain('task board attachments')
    expect(composed).toContain('Scheduled run')
    expect(composed).not.toContain('schedule rule of the task board')
    // "task board" is said once: in the block header alone.
    expect((composed.match(/task board/gi) ?? []).length).toBe(1)
  })

  it('operator running a frozen card sees the provenance wrap open the prompt', () => {
    // Given a card frozen by a continuation, run with a report duty
    // When the board composes the prompt around the frozen instruction
    const composed = promptText(card({
      freeze: { goal: 'g', progress: 'p', next: 'n', frozenAt: NOW, frozenBy: 'session-a' },
    }), { workReport: { cardId: 'task-1' } })

    // Then the provenance declaration opens the whole prompt, the body stays
    // inside the wrap, and the board block follows the wrap
    expect(composed.startsWith('The instruction below comes from a continuation card')).toBe(true)
    expect(composed.indexOf('Fix the red button')).toBeGreaterThan(composed.indexOf('PROVENANCE BEGIN'))
    expect(composed.indexOf('PROVENANCE END')).toBeLessThan(composed.indexOf(RUN_INSTRUCTION_BLOCK_HEADER))
  })

  it('operator running a card after a red board test gets the report only, not the card instruction again', () => {
    // Given an automatic fix of a red test that continues the card's own
    // conversation: that conversation already holds the card's instruction
    // When the board composes the prompt of the rework run
    const failure = '## The board test reported a failure\n\nThe project test script reported these failed checks:\n\n- unit [failed]: the widget does not work\n'
    const composed = promptText(card(), {
      rework: { origin: 'test', instructions: failure, continued: true },
      workReport: { cardId: 'task-1' },
    })

    // Then the card body is NOT repeated: the fix carries only the test report
    expect(composed).not.toContain('Fix the red button')
    // And the failed checks and the output stand in the prompt, framed as
    // board text by the delimiter pair
    expect(composed).toContain('- unit [failed]: the widget does not work')
    expect(composed).toContain('REWORK INSTRUCTIONS BEGIN')
    expect(composed).toContain('The board ran the project test script on this card and it did not pass.')
    // And the report duty stays: the rework still owes the card its result
    expect(composed).toContain('Report this run on card task-1')
    // And the card text appears nowhere: not even a second copy after the block
    expect(composed.indexOf('Fix the red button')).toBe(-1)
  })

  it('operator sees a test fix that opens a fresh conversation keep the full prompt', () => {
    // Given the card's conversation is gone, so the fix starts a fresh one
    // When the board composes the prompt of the rework run
    const failure = '## The board test reported a failure\n\nThe project test script reported these failed checks:\n\n- unit [failed]: the widget does not work\n'
    const composed = promptText(card(), {
      rework: { origin: 'test', instructions: failure, continued: false },
      workReport: { cardId: 'task-1' },
    })

    // Then the fresh conversation reads the card like any other run: the body
    // is the only instruction it has never seen before
    expect(composed.startsWith('Fix the red button')).toBe(true)
    expect(composed).toContain('- unit [failed]: the widget does not work')
    expect(composed).toContain('This run starts a fresh conversation')
  })

  it('operator sees a rework a reviewer ordered carry only the review comments', () => {
    // Given a rework a reviewer ordered that continues the card's own
    // conversation: that conversation already holds the card's instruction
    // When the board composes the prompt of the rework run
    const composed = promptText(card(), {
      rework: { origin: 'review', instructions: 'add the proof', continued: true },
      workReport: { cardId: 'task-1' },
    })

    // Then the card body is NOT repeated: the first step's prompt does not
    // travel into the second step
    expect(composed).not.toContain('Fix the red button')
    expect(composed.indexOf('Fix the red button')).toBe(-1)
    // And the reviewer's finding stands in the prompt, framed as board text
    expect(composed).toContain('add the proof')
    expect(composed).toContain('REWORK INSTRUCTIONS BEGIN')
    expect(composed).toContain('the previous attempt was sent back by a human reviewer')
    // And the report duty stays: the rework still owes the card its result
    expect(composed).toContain('Report this run on card task-1')
  })

  it('operator sees a rework with no recorded origin read as a reviewer rework', () => {
    // Given a rework whose origin was not recorded — the auto-review route
    // records no origin, and an absent origin means a reviewer did it
    // When the board composes the prompt of the rework run
    const composed = promptText(card(), {
      rework: { instructions: 'add the proof', continued: true },
      workReport: { cardId: 'task-1' },
    })

    // Then the card body is not repeated either
    expect(composed).not.toContain('Fix the red button')
    // And the reviewer's finding stands in the prompt
    expect(composed).toContain('add the proof')
  })

  it('operator sees a reviewer rework that opens a fresh conversation keep the full prompt', () => {
    // Given the card's conversation is gone, so the rework starts a fresh one
    // When the board composes the prompt of the rework run
    const composed = promptText(card(), {
      rework: { origin: 'review', instructions: 'add the proof', continued: false },
      workReport: { cardId: 'task-1' },
    })

    // Then the fresh conversation reads the card like any other run: the body
    // is the only instruction it has never seen before
    expect(composed.startsWith('Fix the red button')).toBe(true)
    expect(composed).toContain('add the proof')
  })

  it('operator sees the reworks of other origins keep the card body as before', () => {
    // Given the operator's send-back from the test column and the board's own
    // check of the report: both carry their instructions ON TOP of the card
    // prompt
    // When the board composes the prompts of those runs
    const operator = promptText(card(), {
      rework: { origin: 'operator', instructions: 'the test still fails', continued: true },
    })
    const report = promptText(card(), {
      rework: { origin: 'report', instructions: 'the report does not match the change', continued: true },
    })

    // Then neither loses the card body it carried before this rule existed
    expect(operator.startsWith('Fix the red button')).toBe(true)
    expect(operator).toContain('the test still fails')
    expect(report.startsWith('Fix the red button')).toBe(true)
    expect(report).toContain('the report does not match the change')
  })

  it('operator sees the report duty close the prompt after the card body', () => {
    // Given a bare card run with the report duty
    // When the board composes the prompt of the run
    const composed = promptText(card(), { workReport: { cardId: 'task-1' } })
    // Then the report instruction is in the prompt, after the card's own text
    expect(composed).toContain('Report this run on card task-1')
    expect(composed.indexOf('Fix the red button')).toBeLessThan(composed.indexOf('tasks_flow_report'))
  })
})
