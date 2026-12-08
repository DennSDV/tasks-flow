// @vitest-environment jsdom
/**
 * The work-report instruction in the board's settings: the instruction every
 * card run ends with, shown as it is in use and editable in place.
 *
 * These cases drive the real card controller over a settings-form double and
 * render the shipped card component through the selector hook the plugin slot
 * synthesizes, so what they observe is the shipped field wiring and the
 * shipped staging rule rather than a re-implementation of them.
 */
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  TasksFlowSettingsCard,
  TasksFlowSettingsCardController,
  type TasksFlowSettingsCardProps,
  type TasksFlowSettingsCardState,
} from '../src/client/TasksFlowSettingsCard.tsx'
import { DEFAULT_WORK_REPORT_INSTRUCTION } from '../src/core/work-report.ts'
import { t } from '../src/client/locales.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

/** The host event channel the card subscribes to while mounted; no frame is pushed here. */
class StubEventSource {
  onmessage: ((message: MessageEvent<string>) => void) | null = null
  close(): void {}
}

/** The global faces this file replaces for the card's own reads. */
const globalWithFaces = globalThis as { EventSource?: unknown; fetch?: unknown }

beforeEach(() => {
  document.documentElement.lang = 'zh'
  globalWithFaces.EventSource = StubEventSource
  globalWithFaces.fetch = async () => ({ ok: true, json: async () => ({ catalog: { default: { provider: 'alpha', model: 'fast' }, groups: [] } }) })
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  delete globalWithFaces.EventSource
  delete globalWithFaces.fetch
})

type Op = { op: 'set' | 'unset'; path: string[]; value?: unknown }

/** A settings-form double that applies the batches the card commits. */
function settingsForm(initial: Record<string, unknown>) {
  const user: Record<string, unknown> = { ...initial }
  const ops: Op[] = []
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
    mutate: async (batch: Op[]) => {
      ops.push(...batch)
      for (const op of batch) {
        if (op.op === 'set') user[op.path[0]!] = op.value
        else delete user[op.path[0]!]
      }
      return true
    },
  }
  return { form, ops, user }
}

interface CardHarness {
  container: HTMLElement
  ops: Op[]
  user: Record<string, unknown>
  controller: TasksFlowSettingsCardController
}

/**
 * Mount the shipped card over a live controller: the slot's selector hook is
 * bound to the controller's own store, so a staged edit re-renders the card the
 * way it does in the GUI.
 * @param options - the stored settings the document holds.
 * @returns the rendered container and the committed batches.
 */
async function renderCard(options: { stored?: Record<string, unknown> } = {}): Promise<CardHarness> {
  const target = settingsForm(options.stored ?? { enabled: true })
  const controller = new TasksFlowSettingsCardController(target.form as never, async () => false)
  const face = controller.inject()
  const store = face.hooks.tasksFlowSettingsCard
  function Bound() {
    const [state, setState] = useState<TasksFlowSettingsCardState>(() => store.getSnapshot())
    useEffect(() => store.subscribe(() => { setState(store.getSnapshot()) }), [])
    const props = {
      t,
      renderSlot: () => undefined,
      dispatch: async () => false,
      useTasksFlowSettingsCard: (select: (snapshot: TasksFlowSettingsCardState) => unknown) => select(state),
      edit: face.edit,
      resetField: face.resetField,
      save: face.save,
      discard: face.discard,
    } as unknown as TasksFlowSettingsCardProps
    return <TasksFlowSettingsCard {...props} />
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(<Bound />)
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
  })
  return { container, ops: target.ops, user: target.user, controller }
}

/** The disclosure header carrying one localized title. */
function header(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
    .find(button => button.textContent?.startsWith(label) === true)
  if (found === undefined) throw new Error(`the "${label}" disclosure header did not render`)
  return found
}

/** Open the settings card and its work-report topic, as an operator does. */
function openInstructionTopic(container: HTMLElement): void {
  act(() => { header(container, t('settings.title')).click() })
  act(() => { header(container, t('settings.workReportTopic')).click() })
}

/** The instruction field as the card renders it. */
function instruction(container: HTMLElement): HTMLTextAreaElement {
  const area = container.querySelector<HTMLTextAreaElement>('textarea#settings-tasks-flow-work-report-instruction')
  if (area === null) throw new Error('the work-report instruction field did not render')
  return area
}

/**
 * Type into the instruction field the way an operator does: React listens for
 * the input event, so the value goes through the native setter first.
 * @param container - the rendered card.
 * @param value - the text the operator typed.
 */
function type(container: HTMLElement, value: string): void {
  const area = instruction(container)
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  if (setter === undefined) throw new Error('no textarea value setter')
  act(() => {
    setter.call(area, value)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Save through the card's own form, as its one footer button does. */
async function save(controller: TasksFlowSettingsCardController): Promise<void> {
  await act(async () => {
    await (controller as unknown as { form: { save(): Promise<void> } }).form.save()
  })
}

describe('the work-report instruction in the board settings', () => {
  it('operator opening the topic sees the instruction in use, prefilled', async () => {
    // Given a board whose configuration document carries no instruction
    const { container } = await renderCard()
    openInstructionTopic(container)

    // When the operator reads the field
    const area = instruction(container)

    // Then it shows the instruction the board runs with: the built-in wording,
    // not an empty box the operator has to reconstruct.
    expect(area.value).toBe(DEFAULT_WORK_REPORT_INSTRUCTION)
  })

  it('operator who configured an instruction sees their own text in the field', async () => {
    // Given a board whose configuration document carries an instruction
    const { container } = await renderCard({ stored: { enabled: true, workReportInstruction: 'Say what you did, in one line.' } })
    openInstructionTopic(container)

    // When the operator reads the field
    const area = instruction(container)

    // Then it shows that instruction, so the edit starts from what is in use
    expect(area.value).toBe('Say what you did, in one line.')
  })

  it('operator editing the instruction sees it written into the configuration document', async () => {
    // Given a board whose configuration document carries no instruction
    const { container, ops, user, controller } = await renderCard()
    openInstructionTopic(container)

    // When the operator writes an instruction of their own and saves
    type(container, 'Report the work on the card in three lines.')
    await save(controller)

    // Then the document carries exactly that text
    expect(ops).toEqual([{ op: 'set', path: ['workReportInstruction'], value: 'Report the work on the card in three lines.' }])
    expect(user.workReportInstruction).toBe('Report the work on the card in three lines.')
  })

  it('operator blanking the instruction sees it unset, so the board wording returns', async () => {
    // Given a board whose instruction is configured
    const { container, ops, user, controller } = await renderCard({
      stored: { enabled: true, workReportInstruction: 'Say what you did, in one line.' },
    })
    openInstructionTopic(container)

    // When the operator empties the field and saves
    type(container, '')
    await save(controller)

    // Then the entry is dropped rather than stored blank: an empty instruction
    // is the board's own wording, not a value of its own.
    expect(ops).toEqual([{ op: 'unset', path: ['workReportInstruction'] }])
    expect(user.workReportInstruction).toBeUndefined()
  })

  it('operator leaving the instruction untouched sees no write at all', async () => {
    // Given a board whose configuration document carries no instruction
    const { container, ops, controller } = await renderCard()
    openInstructionTopic(container)

    // When the operator reads the field and saves without touching it
    await save(controller)

    // Then nothing is written: the built-in wording is the board's own, not a
    // value the document has to carry.
    expect(ops).toEqual([])
  })
})
