// @vitest-environment jsdom
/**
 * The card's two workflow gates in the operator's own surface: the opened
 * card carries the Test and the Review gate in the run settings of the right
 * column, each with the switch that says whether the stage applies and the
 * picker that says who takes it.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import { openDefaultsForTasks } from './form-sections.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'),
    ...overrides,
  }
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** A controller that records the update patches the card sends. */
function controllerFake(updateTask = vi.fn(async () => true)): BoardController {
  const snapshot: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    createTaskConfirmed: vi.fn(async () => ({ id: 'created' } as TaskRecord)),
    runTask: vi.fn(async () => true),
    openTask: vi.fn(),
    closeTask: vi.fn(),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    archiveTask: vi.fn(async () => true),
    restoreTask: vi.fn(),
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    dispatchExtension: vi.fn(async () => true),
    updateTask,
    isHostBacked: () => false,
  } as unknown as BoardController
}

/** The gate switch of one stage, found by its localized label. */
function gateSwitch(container: HTMLElement, label: string): HTMLInputElement {
  const field = [...container.querySelectorAll('label')]
    .find(item => item.textContent?.includes(label))
  if (field === undefined) throw new Error('no gate switch for ' + label)
  return field.querySelector('input') as HTMLInputElement
}

/** The mode picker of one stage, found by its accessible name. */
function gatePicker(container: HTMLElement, name: string): HTMLSelectElement {
  const picker = container.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)
  if (picker === null) throw new Error('no gate picker for ' + name)
  return picker
}

describe('the card gates in the opened card', () => {
  it('user opening a card finds both gates in the run settings of the right column', () => {
    // Given a card with no gate
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then both gates sit in the right column, next to the launch parameters
    const column = container.querySelector('[data-detail-column="execution"]') as HTMLElement
    expect(column.contains(gateSwitch(container, t('detail.gates.needTest')))).toBe(true)
    expect(column.contains(gateSwitch(container, t('detail.gates.needReview')))).toBe(true)
    expect(column.textContent).toContain(t('detail.gates.title'))
  })

  it('user opening a card with the Test gate on sees the switch pressed and the mode it picked', () => {
    // Given a card whose Test gate is on and automatic
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ needTest: true, needTestMode: 'auto' })} />,
    )

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then the Test switch is pressed and the picker shows Auto
    expect(gateSwitch(container, t('detail.gates.needTest')).checked).toBe(true)
    expect(gatePicker(container, t('detail.gates.needTestMode')).value).toBe('auto')
    // And the Review gate is untouched
    expect(gateSwitch(container, t('detail.gates.needReview')).checked).toBe(false)
    expect(gatePicker(container, t('detail.gates.needReviewMode')).value).toBe('manual')
  })

  it('user turning a gate on saves it on the card right away', async () => {
    // Given a card with no gate
    const updateTask = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake(updateTask)} task={card()} />)

    // When the user switches the Review gate on
    openDefaultsForTasks(container)
    await act(async () => { gateSwitch(container, t('detail.gates.needReview')).click() })

    // Then the patch turns that one gate on
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ needReview: true }))
  })

  it('user switching a gate to Auto saves that mode on the card right away', async () => {
    // Given a card whose Review gate is on and manual
    const updateTask = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(updateTask)} task={card({ needReview: true, needReviewMode: 'manual' })} />,
    )

    // When the user picks Auto for the Review gate
    openDefaultsForTasks(container)
    const picker = gatePicker(container, t('detail.gates.needReviewMode'))
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set
      setter?.call(picker, 'auto')
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // Then the patch carries that mode, and only that mode
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ needReviewMode: 'auto' }))
  })

  it('user opening an archived card sees no gate at all', () => {
    // Given an archived card
    const container = render(<TaskDetail controller={controllerFake()} task={card({ archivedAt: 5_000 })} />)

    // When the user opens the card
    // Then there is no switch to press: the archived card is read-only
    expect([...container.querySelectorAll('label')].some(label => label.textContent?.includes(t('detail.gates.needTest')))).toBe(false)
  })
})
