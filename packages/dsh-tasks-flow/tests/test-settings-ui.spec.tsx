// @vitest-environment jsdom
/**
 * The board's own test settings as an operator meets them: one topic of the
 * settings card with the command, the report path and the timeout.
 *
 * These three values are the BOARD's, not a card's: the operator sets them
 * once, and every card the board tests afterwards runs under them.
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

describe('the board test settings topic', () => {
  it('operator opening the topic reaches the three fields of the board test', () => {
    // Given the expanded settings card with the board-test topic still closed
    const container = render(cardProps())
    act(() => { header(container, en['settings.title']).click() })
    expect(container.querySelector('#settings-tasks-flow-test-command')).toBeNull()

    // When the operator opens the board-test topic
    act(() => { header(container, en['settings.testTopic']).click() })

    // Then the command, the report path and the timeout are all there, each
    // with its own label and its own one-line hint: the two free-text fields
    // start empty and the timeout carries the default of an hour
    expect(container.querySelector<HTMLInputElement>('#settings-tasks-flow-test-command')?.value).toBe('')
    expect(container.querySelector<HTMLInputElement>('#settings-tasks-flow-test-report-path')?.value).toBe('')
    expect(container.querySelector<HTMLInputElement>('#settings-tasks-flow-test-timeout-minutes')?.value).toBe('60')
    expect(container.textContent).toContain(en['settings.testCommand'])
    expect(container.textContent).toContain(en['settings.testReportPath'])
    expect(container.textContent).toContain(en['settings.testTimeoutMinutes'])
    expect(container.textContent).toContain(en['settings.testCommandHintBrief'])
    expect(titles(container)).toContain(en['settings.testCommandHint'])
  })

  it('operator reading the topic sees the timeout the board waits with', () => {
    // Given the expanded settings card
    const container = render(cardProps())
    act(() => { header(container, en['settings.title']).click() })
    act(() => { header(container, en['settings.testTopic']).click() })

    // When the operator reads the timeout field
    const timeout = container.querySelector<HTMLInputElement>('#settings-tasks-flow-test-timeout-minutes')

    // Then it shows the stored value, which is the default of an hour
    expect(timeout?.value).toBe('60')
  })
})
