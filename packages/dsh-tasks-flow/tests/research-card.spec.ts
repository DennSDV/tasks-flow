/**
 * The `research` card: a QUESTION to the project whose result is an answer
 * and not a change to the code.
 *
 * The cases drive the real create path and the real dictionaries, so what they
 * observe is the card the board stores and the label the board paints — not a
 * re-implementation of the rule.
 */
import { describe, expect, it } from 'vitest'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { expectedResultRequired, mergeForbidden } from '../src/core/card-kind.ts'
import { ALL_TASK_TYPES, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'
import { en, zh } from '../src/client/locales.ts'

const NOW = 1_700_000_000_000

/**
 * Create one card through the create path, exactly as the Host does.
 *
 * @param input - what the caller says about the card.
 * @param id - the id of the new card.
 * @returns the created card, or undefined when the create was refused.
 */
function createCard(input: Partial<NewTaskInput>, id = 'research-card'): TaskRecord | undefined {
  const result = applyCreateTask(
    [],
    { title: 'How does the cache work?', description: 'Where is it filled', prompt: 'find out', ...input },
    NOW,
    id,
  )
  return result.task
}

/** The reason a create was refused, or undefined when it was accepted. */
function refusalOf(input: Partial<NewTaskInput>): string | undefined {
  const result = applyCreateTask(
    [],
    { title: 'How does the cache work?', description: 'Where is it filled', prompt: 'find out', ...input },
    NOW,
    'research-card',
  )
  return result.error
}

describe('the research card in the create path', () => {
  it('operator creating a research card without an expected result is refused', () => {
    // Given a card of the kind `research` that states no expected result
    // When the card is created
    const refusal = refusalOf({ type: 'research' })

    // Then the create is refused by name: without the expectation the card
    // has no question to answer
    expect(refusal).toContain('expected result')
  })

  it('operator creating a research card with an expected result gets a card of that kind', () => {
    // Given a card of the kind `research` with an expected result
    // When the card is created
    const card = createCard({ type: 'research', expectedResult: 'the answer names the file and the line' })

    // Then the card is a research card that carries its own run prompt
    expect(card?.type).toBe('research')
    expect(card?.prompt).toBe('find out')
    expect(card?.expectedResult).toBe('the answer names the file and the line')
  })

  it('operator creating a research card finds it reading the project as it is', () => {
    // Given a card of the kind `research`
    // When the card is created
    const card = createCard({ type: 'research', expectedResult: 'the answer names the file and the line' })

    // Then the card works read-only, owes the board an account and asks for no
    // checkout of its own
    expect({
      permission: card?.permission,
      reportResults: card?.reportResults,
      isolationMode: card?.isolationMode,
      needTest: card?.needTest,
      needReview: card?.needReview,
    }).toEqual({
      permission: 'read-only',
      reportResults: true,
      isolationMode: undefined,
      needTest: undefined,
      needReview: undefined,
    })
  })

  it('operator creating a card of another kind without an expected result is not refused', () => {
    // Given a card of an ordinary kind that states no expected result
    // When the card is created
    const card = createCard({ type: 'bug' })

    // Then the card is created as it always was: the expectation is a help,
    // not a condition, for every kind but the research card
    expect(card?.type).toBe('bug')
    expect(card?.expectedResult).toBeUndefined()
  })

  it('operator learns that only the research card must state an expected result', () => {
    // Given the kinds this build knows
    // When the board asks which of them must state an expected result
    // Then only the research card does: it is a question, and the question is
    // the expectation
    expect(expectedResultRequired('research')).toBe(true)
    expect(expectedResultRequired('feature')).toBe(false)
    expect(expectedResultRequired('task')).toBe(false)
    expect(expectedResultRequired('bug')).toBe(false)
  })

  it('operator learns that the work of a research card is never merged', () => {
    // Given a card of the kind `research`
    // When the board asks whether its work may reach the base branch
    // Then the answer is no: the result of the card is what it says
    expect(mergeForbidden('research')).toBe(true)
  })
})

describe('the label of every kind this build knows', () => {
  it('operator sees a label for every kind, in both dictionaries', () => {
    // Given the kinds this build knows
    // When the board asks for the label of each of them
    // Then every kind has a label of its own in the source dictionary and in
    // its mirror: a kind without one would be painted with an empty label,
    // and no type check would ever say so
    for (const kind of ALL_TASK_TYPES) {
      expect(typeof zh[`type.${kind}` as keyof typeof zh], `zh type.${kind}`).toBe('string')
      expect(typeof en[`type.${kind}` as keyof typeof en], `en type.${kind}`).toBe('string')
      expect((zh[`type.${kind}` as keyof typeof zh] as string).trim().length, `zh type.${kind}`).toBeGreaterThan(0)
      expect((en[`type.${kind}` as keyof typeof en] as string).trim().length, `en type.${kind}`).toBeGreaterThan(0)
    }
  })
})
