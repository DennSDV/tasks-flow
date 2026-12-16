/**
 * The card's expected result: a human-written statement of what a correct
 * outcome looks like, handed to the running model so the run can judge its own
 * work and check that every requirement of the card is met.
 *
 * The field is additive and optional. A card written before it existed keeps
 * running exactly as it did, so the prompt of such a run stays byte-for-byte
 * the prompt it always had.
 */
import { describe, expect, it } from 'vitest'
import { createTask } from '../src/core/tasks.ts'
import { applyUpdateTask, hasContentPatch } from '../src/core/use-cases/task-update.ts'
import { promptText } from '../src/host-runner.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = 1_700_000_000_000

function card(expectedResult?: string) {
  return createTask(
    { title: 'Fix the login page', description: 'The button color is wrong', prompt: 'Fix the login button styles', ...(expectedResult === undefined ? {} : { expectedResult }) },
    NOW,
    'task-expected',
  )
}

describe('the card expected result on the wire', () => {
  it('operator creating a card with an expectation gets it carried, an unusable value refused', () => {
    // Given a create action carrying the expected result
    const accepted = parseActionEnvelope({
      requestId: 'create-expected',
      action: {
        kind: 'create',
        id: 'task-expected',
        input: { title: 'T', description: '', prompt: 'p', expectedResult: 'The page renders the accent color' },
      },
    })

    // When the wire gate reads the action
    // Then the action is accepted with the field intact
    expect(accepted?.action.kind).toBe('create')
    const createInput = accepted === undefined
      ? undefined
      : (accepted.action as { input: { expectedResult?: string } }).input
    expect(createInput?.expectedResult).toBe('The page renders the accent color')

    // And a non-string value is refused rather than repaired on the way in
    expect(parseActionEnvelope({
      requestId: 'create-expected-bad',
      action: { kind: 'create', id: 'task-expected', input: { title: 'T', description: '', prompt: 'p', expectedResult: 42 } },
    })).toBeUndefined()
  })

  it('operator editing the expectation gets it carried, a malformed value refused', () => {
    // Given an update patch carrying the expected result
    const accepted = parseActionEnvelope({
      requestId: 'update-expected',
      action: { kind: 'update', taskId: 'task-expected', patch: { expectedResult: 'A green button' } },
    })

    // When the wire gate reads the patch
    // Then the patch is accepted with the field intact
    expect(accepted?.action.kind).toBe('update')
    const updatePatch = accepted === undefined
      ? undefined
      : (accepted.action as { patch: { expectedResult?: string } }).patch
    expect(updatePatch?.expectedResult).toBe('A green button')

    // And a non-string value is refused
    expect(parseActionEnvelope({
      requestId: 'update-expected-bad',
      action: { kind: 'update', taskId: 'task-expected', patch: { expectedResult: { text: 'nope' } } },
    })).toBeUndefined()
  })
})

describe('the card expected result in the ledger', () => {
  it('operator creating a card keeps a trimmed expectation and drops a blank one', () => {
    // Given a card created with a padded expectation and one created with a blank
    const stored = card('  The button turns green  ')
    const blank = card('   ')

    // When the card is created
    // Then the stored expectation is trimmed and the blank one is absent
    expect(stored.expectedResult).toBe('The button turns green')
    expect(blank.expectedResult).toBeUndefined()
  })

  it('operator editing the expectation replaces it, keeps an untouched one and clears a blank', () => {
    // Given a card carrying an expectation
    const before = [card('The button turns green')]

    // When the expectation is replaced, left alone and blanked
    const replaced = applyUpdateTask(before, 'task-expected', { expectedResult: '  The button turns blue  ' }, NOW + 1)
    const untouched = applyUpdateTask(before, 'task-expected', { title: 'Another title' }, NOW + 1)
    const cleared = applyUpdateTask(before, 'task-expected', { expectedResult: '  ' }, NOW + 1)

    // Then the replacement is trimmed, the untouched card keeps its value, and
    // the blank one loses the expectation altogether
    expect(replaced[0].expectedResult).toBe('The button turns blue')
    expect(untouched[0].expectedResult).toBe('The button turns green')
    expect(cleared[0].expectedResult).toBeUndefined()
  })

  it('operator editing a running card cannot change the expectation', () => {
    // Given a card whose expectation is card content
    // When the patch is inspected
    // Then it counts as a content patch and inherits the content gate
    expect(hasContentPatch({ expectedResult: 'anything' })).toBe(true)
  })
})

describe('the expected result in the execution prompt', () => {
  it('operator running a card with an expectation gets no separate yardstick block', () => {
    // Given a card stating what a correct outcome looks like
    const composed = promptText(card('The login page renders the accent color and the button submits'))

    // When the run prompt is composed
    // Then the prompt carries no separate expectation block: the card itself is
    // where the model reads the expectation, so the prompt does not repeat it
    expect(composed).not.toContain('Expected result')
    expect(composed).not.toContain('The login page renders the accent color and the button submits')
    expect(composed).not.toContain('check your work against this expectation')
    expect(composed).toBe('Fix the login button styles')
  })

  it('operator running a card with an expectation and other sections gets no yardstick block either', () => {
    // Given a card with an expectation, a launch context and a report duty
    const composed = promptText(card('The login page renders the accent color'), {
      cardContext: { cardId: 'task-expected', linked: [] },
      workReport: { cardId: 'task-expected' },
    })

    // When the run prompt is composed
    // Then the other sections are there and the expectation is not injected
    expect(composed).toContain('Report this run on card task-expected')
    expect(composed).not.toContain('Expected result')
    expect(composed).not.toContain('The login page renders the accent color')
  })

  it('operator running a card without an expectation gets the prompt it always had', () => {
    // Given a card written before the field existed
    const composed = promptText(card())

    // When the run prompt is composed
    // Then no section appears and the prompt is the bare instruction
    expect(composed).toBe('Fix the login button styles')
    expect(composed).not.toContain('Expected result')
  })
})
