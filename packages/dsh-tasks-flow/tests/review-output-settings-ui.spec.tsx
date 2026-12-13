// @vitest-environment jsdom
/**
 * The auto-review output settings as an operator meets them: one topic of the
 * settings card with the three groups — language, detail, expression.
 *
 * These choices are the BOARD's, not a card's: the operator sets them once,
 * and every review the board opens afterwards follows them. The defaults keep
 * the behaviour of a board that never configured anything.
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import {
  cardProps,
  header,
  render,
  setupCardEnvironment,
  teardownCardEnvironment,
  titles,
} from './settings-card-harness.tsx'

beforeEach(setupCardEnvironment)
afterEach(teardownCardEnvironment)

/** Open the settings card and its auto-review output topic, as an operator does. */
function openReviewOutputTopic(container: HTMLElement): void {
  act(() => { header(container, en['settings.title']).click() })
  act(() => { header(container, en['settings.reviewOutputTopic']).click() })
}

/** The option rows one choice field's popup offers, after opening it. */
function optionLabels(container: HTMLElement, id: string): string[] {
  const trigger = container.querySelector<HTMLButtonElement>(`button#${id}`)
  if (trigger === null) throw new Error(`no choice field ${id}`)
  act(() => { trigger.click() })
  // Scope to this field's own wrapper: every field renders its popup in the
  // same card, and a closing popup lingers in the DOM.
  const wrap = trigger.parentElement
  if (wrap === null) throw new Error(`the choice field ${id} renders no wrapper`)
  return [...wrap.querySelectorAll('[role="option"]')].map(node => node.textContent ?? '')
}

describe('the auto-review output topic', () => {
  it('operator opening the topic reaches the three choice fields', () => {
    // Given the expanded settings card with the review-output topic still closed
    const container = render(cardProps())
    act(() => { header(container, en['settings.title']).click() })
    expect(container.querySelector('#settings-tasks-flow-review-output-language')).toBeNull()

    // When the operator opens the auto-review output topic
    openReviewOutputTopic(container)

    // Then all three fields are there, each resting on the inherit choice
    // (today's behaviour), with their labels and brief hints
    expect(container.querySelector('#settings-tasks-flow-review-output-language')?.textContent)
      .toBe(en['settings.reviewOutputLanguageInherit'])
    expect(container.querySelector('#settings-tasks-flow-review-detail-level')?.textContent)
      .toBe(en['settings.reviewDetailLevelInherit'])
    expect(container.querySelector('#settings-tasks-flow-review-expression-level')?.textContent)
      .toBe(en['settings.reviewExpressionLevelInherit'])
    expect(container.textContent).toContain(en['settings.reviewOutputLanguage'])
    expect(container.textContent).toContain(en['settings.reviewDetailLevel'])
    expect(container.textContent).toContain(en['settings.reviewExpressionLevel'])
    expect(container.textContent).toContain(en['settings.reviewDetailLevelHintBrief'])
    expect(titles(container)).toContain(en['settings.reviewOutputLanguageHint'])
  })

  it('operator opening a field picks among the supported choices, inherit first', () => {
    // Given the opened auto-review output topic
    const container = render(cardProps())
    openReviewOutputTopic(container)

    // When the operator opens the language field and the detail field
    const languages = optionLabels(container, 'settings-tasks-flow-review-output-language')
    const details = optionLabels(container, 'settings-tasks-flow-review-detail-level')
    const expressions = optionLabels(container, 'settings-tasks-flow-review-expression-level')

    // Then each offers the inherit choice (today's behaviour) first, then the
    // full closed roster of its group under the copy of the language
    expect(languages).toEqual([
      en['settings.reviewOutputLanguageInherit'],
      en['settings.reviewOutputLanguage.en'],
      en['settings.reviewOutputLanguage.ru'],
      en['settings.reviewOutputLanguage.uk'],
      en['settings.reviewOutputLanguage.de'],
      en['settings.reviewOutputLanguage.fr'],
      en['settings.reviewOutputLanguage.es'],
      en['settings.reviewOutputLanguage.it'],
      en['settings.reviewOutputLanguage.pt'],
      en['settings.reviewOutputLanguage.zh'],
      en['settings.reviewOutputLanguage.ja'],
      en['settings.reviewOutputLanguage.ko'],
    ])
    expect(details).toEqual([
      en['settings.reviewDetailLevelInherit'],
      en['settings.reviewDetailLevelOption.all'],
      en['settings.reviewDetailLevelOption.no-minor'],
      en['settings.reviewDetailLevelOption.critical-only'],
    ])
    expect(expressions).toEqual([
      en['settings.reviewExpressionLevelInherit'],
      en['settings.reviewExpressionLevelOption.as-is'],
      en['settings.reviewExpressionLevelOption.technical'],
      en['settings.reviewExpressionLevelOption.plain'],
    ])
  })
})
