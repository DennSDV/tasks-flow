/**
 * The launch-context instruction as the deployment configures it: the text a
 * card-pressed run ends its prompt with, its built-in default, and the way the
 * board fills the card's own facts into the operator's wording.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField } from '../src/index.ts'
import {
  CARD_LAUNCH_CARD_ID_TOKEN,
  CARD_LAUNCH_CARD_TITLE_TOKEN,
  CARD_LAUNCH_FEATURE_ID_TOKEN,
  CARD_LAUNCH_FEATURE_TITLE_TOKEN,
  CARD_LAUNCH_LINKED_CARDS_TOKEN,
  CARD_LAUNCH_PARENT_ID_TOKEN,
  CARD_LAUNCH_RELATED_CARDS_TOKEN,
  DEFAULT_CARD_LAUNCH_INSTRUCTION,
  cardLaunchContextSection,
  type CardLaunchContext,
} from '../src/core/launch-context.ts'

/** The schema node one Config field declares, as the Host reads it for its settings page. */
function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
  const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
  return dict[field]
}

/** A launch context with a feature and one linked card. */
function context(): CardLaunchContext {
  return {
    cardId: 'card-a',
    title: 'Card A',
    featureId: 'feature-a',
    featureTitle: 'Feature A',
    linked: [{ id: 'linked-a', title: 'Linked A', status: 'todo' }],
  }
}

describe('the launch-context instruction setting', () => {
  it('operator opening the settings sees the board wording until they write one', () => {
    // Given a row the Host hands without an instruction configured
    const value = Config({})

    // When the key is read the way the plugin reads it
    // Then it carries the built-in wording, so a board nobody configured says
    // exactly what it always said
    expect(readConfigField(value.cardLaunchInstruction, '')).toBe(DEFAULT_CARD_LAUNCH_INSTRUCTION)
  })

  it('operator writing an instruction sees it stored as configured', () => {
    // Given a row that configures an instruction
    const value = Config({ cardLaunchInstruction: 'You were started from card %CARD_ID%.' })

    // When the key is read back
    // Then it carries what was configured
    expect(readConfigField(value.cardLaunchInstruction, '')).toBe('You were started from card %CARD_ID%.')
  })

  it('admin sees the instruction served as a live-editable setting', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When the instruction key's schema node is read
    // Then it is volatile, which is what a settings write is fenced on: an
    // edit reaches the next run without a remount
    expect(configField('cardLaunchInstruction')?.meta?.volatile).toBe(true)
  })
})

describe('the section the instruction composes', () => {
  it('operator reading a board nobody configured sees the wording it always had', () => {
    // Given a launch context with a feature and one linked card
    // When the section is composed without an instruction of the operator's
    const section = cardLaunchContextSection(context())

    // Then it is the built-in wording, with the card's own facts in it
    expect(section).toBe([
      'This run was started from a task card of the tasks-flow plugin:',
      '- Task card id: card-a',
      '- Feature card id: feature-a',
      '- Linked cards:',
      '  - linked-a Linked A (status: todo)',
      'Before you start, read the task card card-a with tasks_flow_get (its description, labels and execution target) so that you see the whole card; the task body above is only one part of it.',
    ].join('\n'))
  })

  it('operator wording replaces the board wording entirely', () => {
    // Given an instruction of the operator's own
    const instruction = 'Read card %CARD_ID% ("%CARD_TITLE%") before you start.'

    // When the section is composed
    const section = cardLaunchContextSection(context(), instruction)

    // Then the operator's text is what the run reads, with the card's facts in it
    expect(section).toBe('Read card card-a ("Card A") before you start.')
  })

  it('operator naming every fact in the wording sees each fact filled in', () => {
    // Given an instruction that names every fact of the run
    const instruction = [
      `${CARD_LAUNCH_CARD_ID_TOKEN} | ${CARD_LAUNCH_CARD_TITLE_TOKEN}`,
      `${CARD_LAUNCH_FEATURE_ID_TOKEN} | ${CARD_LAUNCH_FEATURE_TITLE_TOKEN} | ${CARD_LAUNCH_LINKED_CARDS_TOKEN}`,
    ].join('\n')

    // When the section is composed
    const section = cardLaunchContextSection(context(), instruction)

    // Then each token became the fact it stands for
    expect(section).toBe([
      'card-a | Card A',
      'feature-a | Feature A |   - linked-a Linked A (status: todo)',
    ].join('\n'))
  })

  it('operator naming a fact the run does not have sees that line left out', () => {
    // Given an instruction that names the feature card, and a card without one
    const instruction = `Card: ${CARD_LAUNCH_CARD_ID_TOKEN}\nFeature: ${CARD_LAUNCH_FEATURE_ID_TOKEN}`

    // When the section is composed
    const section = cardLaunchContextSection({ cardId: 'card-a', title: 'Card A', linked: [] }, instruction)

    // Then the feature line is dropped rather than left half-empty
    expect(section).toBe('Card: card-a')
  })

  it('operator whose instruction still names the parent and the related cards loses those lines', () => {
    // Given an instruction written against the older wording
    const instruction = [
      `Card: ${CARD_LAUNCH_CARD_ID_TOKEN}`,
      `Parent: ${CARD_LAUNCH_PARENT_ID_TOKEN}`,
      '- Related cards (context only: read them if they help):',
      CARD_LAUNCH_RELATED_CARDS_TOKEN,
    ].join('\n')

    // When the section is composed
    const section = cardLaunchContextSection(context(), instruction)

    // Then only the card line is left: the board names no parent card and no
    // related cards any more
    expect(section).toBe('Card: card-a')
  })

  it('operator leaving the instruction blank gets the board wording', () => {
    // Given an instruction that carries nothing
    // When the section is composed
    const section = cardLaunchContextSection(context(), '   ')

    // Then the built-in wording stands
    expect(section).toContain('This run was started from a task card of the tasks-flow plugin')
  })

  it('operator whose card title spells a token sees it stay a title', () => {
    // Given a card whose title spells a token
    const launch: CardLaunchContext = { cardId: 'card-a', title: CARD_LAUNCH_CARD_ID_TOKEN, linked: [] }

    // When the section is composed
    const section = cardLaunchContextSection(launch, `Title: ${CARD_LAUNCH_CARD_TITLE_TOKEN}`)

    // Then the title is data, not a template: the token stays the title's text
    expect(section).toBe(`Title: ${CARD_LAUNCH_CARD_ID_TOKEN}`)
  })
})
