// @vitest-environment jsdom
/**
 * The board's configuration window: the button that opens it, the document it
 * edits, and the two surfaces' shared source of truth.
 *
 * The window is a SECOND VIEW of the board's configuration, never a second
 * copy: it reads and writes the Host's own configuration document for this
 * plugin (the `tasks-flow` settings namespace), the very document the
 * settings page's plugin card edits. These specs pin that promise: the window
 * renders the same topics the card renders, an edit in the window goes into
 * the configuration document (not into browser-local state), and the board
 * offers the button only when a configuration document exists.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { ConfigurationModal } from '../src/client/board/ConfigurationModal.tsx'
import { TasksFlowSettingsCardController } from '../src/client/TasksFlowSettingsCard.tsx'
import type { TasksFlowConfigurationFace } from '../src/client/TasksFlowSettingsCard.tsx'
import { DEFAULT_WORK_REPORT_INSTRUCTION } from '../src/core/work-report.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { zh } from '../src/client/locales.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  // The window reads the model catalog over the network; a deployment that
  // serves none must leave the model picker empty rather than fail the mount.
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  document.documentElement.lang = 'zh'
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => { root.unmount() })
  }
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

/** A board controller that carries no cards, so the board renders only its chrome. */
function fakeController(): BoardController {
  const state: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
  }
  return {
    getSnapshot: () => state,
    subscribe: () => () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    retryHostSync: async () => {},
    openTask: () => {},
    moveTask: () => {},
    reorderTask: () => {},
  } as unknown as BoardController
}

/**
 * A configuration document double: the form the Host serves, recording every
 * write the window performs.
 */
function configurationDocument(initial: Record<string, unknown> = {}) {
  const user: Record<string, unknown> = { ...initial }
  const writes: Array<{ op: 'set' | 'unset'; path: string[]; value?: unknown }> = []
  const form = {
    entryId: 'tasks-flow',
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { ...user },
      base: undefined,
      user: { ...user },
      revision: 1,
      writable: true as const,
    }),
    subscribe: () => () => {},
    set: async () => true,
    unset: async () => true,
    mutate: async (batch: Array<{ op: 'set' | 'unset'; path: string[]; value?: unknown }>) => {
      writes.push(...batch)
      for (const op of batch) {
        if (op.op === 'set') user[op.path[0]] = op.value
        else delete user[op.path[0]]
      }
      return true
    },
  }
  const controller = new TasksFlowSettingsCardController(form as never, async () => false)
  return { controller, writes, user, form }
}

/** Mount one element into a fresh container and return the container. */
function mount(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(node) })
  return container
}

/** The board's configuration button, when the board renders one. */
function configurationButton(container: HTMLElement): HTMLButtonElement | null {
  return container.querySelector('button[data-dsh-part="configuration"]')
}

/** The topic row that opens one settings topic, by its title. */
function topicRow(container: ParentNode, title: string): HTMLButtonElement {
  const row = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find(
    button => (button.textContent ?? '').includes(title),
  )
  if (row === undefined) throw new Error(`no topic row named ${title}`)
  return row
}

describe('the board\'s configuration window', () => {
  it('operator finds the configuration button in the board header', () => {
    // Given a board whose configuration document exists
    const { controller } = configurationDocument()
    const container = mount(<TasksFlow controller={fakeController()} configuration={controller.configuration()} />)

    // When the header is read
    const button = configurationButton(container)

    // Then it carries the button that opens the configuration window
    expect(button?.textContent).toContain(zh['board.configuration'])
  })

  it('operator of a deployment with no configuration document sees no configuration button', () => {
    // Given a board with no configuration surface at all
    const container = mount(<TasksFlow controller={fakeController()} />)

    // When the header is read
    const button = configurationButton(container)

    // Then no button opens nothing
    expect(button).toBeNull()
  })

  it('operator pressing the configuration button sees the configuration window with the board\'s topics', () => {
    // Given a board whose configuration document exists
    const { controller } = configurationDocument()
    const container = mount(<TasksFlow controller={fakeController()} configuration={controller.configuration()} />)

    // When the operator opens the configuration window
    act(() => { configurationButton(container)?.click() })

    // Then the window is a modal over the board and carries the same topic
    // list the settings page's plugin card shows
    const dialog = container.querySelector('[role="dialog"][data-dsh-part="configuration"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const topics = Array.from(dialog?.querySelectorAll('button[aria-expanded]') ?? []).map(
      button => button.textContent ?? '',
    )
    expect(topics.some(text => text.includes(zh['settings.enabledTopic']))).toBe(true)
    expect(topics.some(text => text.includes(zh['settings.cardDefaultsTitle']))).toBe(true)
    expect(topics.some(text => text.includes(zh['settings.privacyTopic']))).toBe(true)
  })

  it('operator finds the work-report instruction in the window and edits it there', async () => {
    // Given a board whose configuration document the Host serves
    const { controller, writes, user } = configurationDocument()
    const container = mount(<TasksFlow controller={fakeController()} configuration={controller.configuration()} />)
    act(() => { configurationButton(container)?.click() })

    // When the operator opens the work-report topic and reads the instruction
    const dialog = container.querySelector('[role="dialog"][data-dsh-part="configuration"]')!
    await act(async () => { topicRow(dialog, zh['settings.workReportTopic']).click() })
    const area = dialog.querySelector('#settings-tasks-flow-work-report-instruction') as HTMLTextAreaElement | null
    expect(area?.value).toBe(DEFAULT_WORK_REPORT_INSTRUCTION)

    // And edits it
    await act(async () => {
      area!.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(area!, 'Say what you did, in one line.')
      area!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Leaving the field writes the draft at once, as the shared card's typed
    // fields do.
    await act(async () => { area!.blur() })
    await act(async () => { await Promise.resolve() })

    // Then the window's edit goes into the Host's document, not into browser state
    expect(writes.some(write => write.op === 'set' && write.path[0] === 'workReportInstruction')).toBe(true)
    expect(user['workReportInstruction']).toBe('Say what you did, in one line.')
  })

  it('operator changing a switch in the window writes it into the Host configuration document', async () => {
    // Given a board whose configuration document the Host serves
    const { controller, writes, user } = configurationDocument({ enabled: false })
    const container = mount(<TasksFlow controller={fakeController()} configuration={controller.configuration()} />)
    act(() => { configurationButton(container)?.click() })

    // When the operator opens the first topic and flips the master switch on
    const dialog = container.querySelector('[role="dialog"][data-dsh-part="configuration"]')!
    await act(async () => { topicRow(dialog, zh['settings.enabledTopic']).click() })
    const group = dialog.querySelector('#settings-tasks-flow-enabled')
    expect(group?.getAttribute('role')).toBe('group')
    const on = Array.from(group?.querySelectorAll('button') ?? []).find(
      button => (button.textContent ?? '').trim() === zh['settings.on'],
    ) as HTMLButtonElement | undefined
    expect(on?.textContent?.trim()).toBe(zh['settings.on'])
    await act(async () => { on?.click() })

    // Then the change went into the Host's document, not into browser state
    expect(writes.some(write => write.op === 'set' && write.path[0] === 'enabled')).toBe(true)
    expect(user['enabled']).toBe(true)
  })

  it('operator reads the same configuration from the window and from the settings card', () => {
    // Given one configuration document behind both surfaces
    const { controller } = configurationDocument({ enabled: true })

    // When the board's configuration surface is read
    const face: TasksFlowConfigurationFace = controller.configuration()

    // Then it reads the same state the card's own snapshot publishes
    expect(face.getSnapshot().enabled.text).toBe('true')
    expect(face.getSnapshot().writable).toBe(true)
  })
})

describe('the configuration window surface', () => {
  it('operator closing the window writes the draft that was still waiting', async () => {
    // Given a configuration document and a window over it
    const { controller, writes, user } = configurationDocument({ spendBudgetTokens: 0 })
    const closed: number[] = []
    const container = mount(
      <ConfigurationModal
        configuration={controller.configuration()}
        onClose={() => { closed.push(1) }}
      />,
    )

    // When the operator types a daily token cap and closes the window before
    // typing has rested
    await act(async () => { topicRow(container, zh['settings.enabledTopic']).click() })
    const input = container.querySelector('#settings-tasks-flow-spend-budget') as HTMLInputElement | null
    expect(input?.id).toBe('settings-tasks-flow-spend-budget')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input!, '500')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const close = Array.from(container.querySelectorAll('button')).find(
      button => (button.textContent ?? '').includes(zh['config.close']),
    )
    await act(async () => { close?.click() })
    await act(async () => { await Promise.resolve() })

    // Then the window closes and the pending write is flushed rather than
    // dropped with it
    expect(closed).toHaveLength(1)
    expect(writes.some(write => write.op === 'set' && write.path[0] === 'spendBudgetTokens')).toBe(true)
    expect(user['spendBudgetTokens']).toBe(500)
  })

  it('operator of a read-only document is told the configuration cannot be changed', () => {
    // Given a configuration document the Host serves read-only
    const { form } = configurationDocument()
    const readOnly = {
      ...form,
      getSnapshot: () => ({
        status: 'ready' as const,
        value: {},
        base: undefined,
        user: undefined,
        revision: 1,
        writable: false as const,
      }),
    }
    const readOnlyController = new TasksFlowSettingsCardController(readOnly as never, async () => false)
    const container = mount(
      <ConfigurationModal configuration={readOnlyController.configuration()} onClose={() => {}} />,
    )

    // When the window is read
    const text = container.textContent ?? ''

    // Then it says so instead of pretending the change would land
    expect(text).toContain(zh['settings.readOnly'])
  })
})
