// @vitest-environment jsdom
/**
 * The priority in the create form: the operator picks the card's triage rank
 * where the card is created, and the chosen rank rides with the new card into
 * the ledger - so ranking a card is no longer a second trip to the board.
 *
 * The picker sits outside the collapsible regions (it is offered for every
 * kind of card), a blank pick keeps the card unranked, and a copy keeps the
 * rank of its source. The old way of ranking a card after its creation - the
 * pill in the detail caption, the mark in a feature's task list - is untouched.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  window.localStorage.clear()
})

/** The Host-confirmed card; the modal only reads its id back. */
const created = { id: 'task-new' } as TaskRecord

function renderModal(initialTask?: TaskRecord): {
  container: HTMLElement
  createTaskConfirmed: ReturnType<typeof vi.fn>
} {
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [{ workspaceId: 'w1', title: 'Alpha' }], presets: [], models: [] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    },
  }
  const createTaskConfirmed = vi.fn(async () => created)
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed,
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    archiveTask: vi.fn(async () => true),
  } as unknown as BoardController
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  // A card must name its project, so the dialog opens with the one project the
  // deployment shows preselected; the rank under test rides alongside it.
  act(() => {
    root.render(
      initialTask === undefined
        ? <NewTaskModal controller={controller} defaultWorkspaceId="w1" onClose={() => {}} />
        : <NewTaskModal controller={controller} initialTask={initialTask} defaultWorkspaceId="w1" onClose={() => {}} />,
    )
  })
  return { container, createTaskConfirmed }
}

/** The priority picker of the create form. */
function prioritySelect(container: HTMLElement): HTMLSelectElement {
  const field = container.querySelector('[data-dsh-part="new-card-priority"]')
  const select = field?.querySelector('select')
  if (select === undefined) throw new Error('no priority picker in the create form')
  return select as HTMLSelectElement
}

/** Pick a rank the way a user does: the native setter, then a change event. */
function pickPriority(container: HTMLElement, value: string): void {
  const select = prioritySelect(container)
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set
  act(() => {
    setter?.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

/** Submit the dialog through its own primary action. */
async function submit(container: HTMLElement): Promise<void> {
  const button = [...container.querySelectorAll('button')]
    .find(candidate => candidate.textContent === t('new.submit'))
  if (button === undefined) throw new Error('no submit button in the create form')
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** The input the modal handed to the Host. */
function sentInput(createTaskConfirmed: ReturnType<typeof vi.fn>): Record<string, unknown> {
  return createTaskConfirmed.mock.calls[0]?.[0] as Record<string, unknown>
}

describe('the priority in the create form', () => {
  it('user opening the create form finds the rank picker offered with every card kind', () => {
    // Given an empty board
    // When the user opens the create form
    const { container } = renderModal()

    // Then the picker is on the surface, outside the collapsible regions
    const select = prioritySelect(container)
    expect(select.closest('[data-dsh-part="form-section"]')).toBeNull()

    // And it offers the five ranks plus the "not set" choice
    expect([...select.options].map(option => option.value)).toEqual([
      '', 'critical', 'high', 'medium', 'low', 'background',
    ])
    // And it starts on "not set": a card is created exactly as it was before
    // the picker existed
    expect(select.value).toBe('')
  })

  it('user picking a rank creates the card with that rank', async () => {
    // Given an open create form
    const { container, createTaskConfirmed } = renderModal()

    // When the user picks a rank and creates the card
    pickPriority(container, 'critical')
    await submit(container)

    // Then the rank rides with the card into the Host request
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(sentInput(createTaskConfirmed).priority).toBe('critical')
  })

  it('user leaving the rank blank creates an unranked card', async () => {
    // Given an open create form
    const { container, createTaskConfirmed } = renderModal()

    // When the user creates the card without touching the picker
    await submit(container)

    // Then the request carries no rank at all: absence is "not ranked"
    expect(createTaskConfirmed).toHaveBeenCalledOnce()
    expect(Object.hasOwn(sentInput(createTaskConfirmed), 'priority')).toBe(false)
  })

  it('user copying a ranked card keeps the rank of its source', async () => {
    // Given a copy of a ranked card
    const source = createTask({ title: 'Triage', description: 'd', prompt: 'p', type: 'bug', priority: 'high' }, 1, 'task-source')

    // When the user opens the copy form and creates the copy
    const { container, createTaskConfirmed } = renderModal(source)

    // Then the form opens on the rank of the source
    expect(prioritySelect(container).value).toBe('high')

    // And the copy is created with that rank
    await submit(container)
    expect(sentInput(createTaskConfirmed).priority).toBe('high')
  })
})
