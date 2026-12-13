// @vitest-environment jsdom
/**
 * This product's own telemetry switch in the settings card.
 *
 * The board is a standalone product, so it carries its own anonymous install
 * statistics channel: its own visitor id, its own daily marker and its own
 * opt-out key. The switch in the card writes that key alone, so the owner can
 * stop this product's reporting without touching the dsh-web family's switch,
 * and the family's switch keeps its own meaning.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksFlowSettingsCard, type TasksFlowSettingsCardProps } from '../src/client/TasksFlowSettingsCard.tsx'
import { en } from '../src/client/locales.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

/**
 * The host event channel the mounted card subscribes to for power frames.
 * Neither Node nor jsdom serves an EventSource, so a seat that records its own
 * close is enough here.
 */
class StubEventSource {
  onmessage: ((message: MessageEvent<string>) => void) | null = null
  closed = false
  close(): void { this.closed = true }
}

const globalWithEventSource = globalThis as { EventSource?: unknown }

beforeEach(() => {
  document.documentElement.lang = 'en'
  globalWithEventSource.EventSource = StubEventSource
  localStorage.clear()
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  delete globalWithEventSource.EventSource
  localStorage.clear()
})

/** Render-ready props for the card: a fixed snapshot and an inert form. */
function cardProps(): TasksFlowSettingsCardProps {
  const field = { text: '', overridden: false, invalid: false }
  const state = {
    available: true,
    exposed: true,
    writable: true,
    dirty: false,
    invalid: false,
    saving: false,
    failed: false,
    enabled: { ...field, text: 'true' },
    announceToAgent: field,
    preventIdleSleep: field,
    trustForwardedProxy: field,
    maxSubtaskDepth: field,
    sessionPollSeconds: field,
    runLaunchWidth: field,
    spendBudgetTokens: { ...field, text: '0' },
    cardDefaultMode: field,
    cardDefaultPermission: field,
    cardDefaultModel: field,
    cardDefaultReasoningEffort: field,
    reviewOutputLanguage: field,
    reviewDetailLevel: field,
    reviewExpressionLevel: field,
  }
  return {
    t: (key: string) => (en as Record<string, string>)[key] ?? key,
    renderSlot: () => undefined,
    dispatch: async () => false,
    useTasksFlowSettingsCard: (select: (snapshot: unknown) => unknown) => select(state),
    edit: () => {},
    resetField: () => {},
    save: () => {},
    discard: () => {},
  } as unknown as TasksFlowSettingsCardProps
}

/**
 * Render the card into a fresh container.
 * @param props - the card props.
 * @returns the container holding the rendered card.
 */
function render(props: TasksFlowSettingsCardProps): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TasksFlowSettingsCard {...props} />) })
  return container
}

/**
 * The disclosure header whose text starts with this copy line.
 * @param container - the rendered card.
 * @param label - the card or topic title it must start with.
 * @returns the disclosure button.
 */
function header(container: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button[aria-expanded]'))
    .find(button => button.textContent?.startsWith(label) === true)
  if (found === undefined) throw new Error(`the "${label}" disclosure header did not render`)
  return found as HTMLButtonElement
}

/** Open the card and its privacy topic, as the operator does. */
function openPrivacyTopic(container: HTMLElement): void {
  act(() => { header(container, en['settings.title']).click() })
  act(() => { header(container, en['settings.privacyTopic']).click() })
}

describe('tasks-flow settings: the telemetry switch', () => {
  it('operator expanding the privacy topic finds the telemetry row with its own switch', () => {
    // Given the settings card of a board on a browser that never opted out
    const container = render(cardProps())

    // When the operator opens the privacy topic
    openPrivacyTopic(container)

    // Then the row names what it sends and carries a switch that rests on the
    // reporting state, which is the default
    expect(container.textContent).toContain(en['settings.telemetryTitle'])
    expect(container.textContent).toContain(en['settings.telemetryDescription'])
    const control = container.querySelector('[role="switch"]')
    expect(control?.getAttribute('aria-checked')).toBe('true')
  })

  it('operator turning the switch off writes this product key alone', () => {
    // Given the settings card on a browser that never opted out
    const container = render(cardProps())
    openPrivacyTopic(container)

    // When the operator turns the switch off
    const control = container.querySelector('[role="switch"]') as HTMLButtonElement
    act(() => { control.click() })

    // Then this product's own opt-out key is written and the family's is not
    expect(localStorage.getItem('dsh-tasks-flow-telemetry-opt-out')).toBe('1')
    expect(localStorage.getItem('dsh-web-ui-telemetry-opt-out')).toBeNull()
    expect(container.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false')
  })

  it('operator turning the switch back on removes this product key alone', () => {
    // Given a browser that opted this product out
    localStorage.setItem('dsh-tasks-flow-telemetry-opt-out', '1')
    const container = render(cardProps())
    openPrivacyTopic(container)

    // When the operator turns the switch back on
    const control = container.querySelector('[role="switch"]') as HTMLButtonElement
    expect(control.getAttribute('aria-checked')).toBe('false')
    act(() => { control.click() })

    // Then this product's key is gone and the family's is untouched
    expect(localStorage.getItem('dsh-tasks-flow-telemetry-opt-out')).toBeNull()
    expect(localStorage.getItem('dsh-web-ui-telemetry-opt-out')).toBeNull()
  })

  it('operator sees the note while the family switch silences this product too', () => {
    // Given a browser where the family-wide switch is on
    localStorage.setItem('dsh-web-ui-telemetry-opt-out', '1')
    const container = render(cardProps())

    // When the operator opens the privacy topic
    openPrivacyTopic(container)

    // Then the row says that another signal stops this product's heartbeat
    expect(container.textContent).toContain(en['settings.telemetrySuppressedElsewhere'])
  })
})
