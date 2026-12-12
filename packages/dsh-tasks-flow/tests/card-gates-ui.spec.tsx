// @vitest-environment jsdom
/**
 * The card's gates in the operator's own surface: the opened card carries the
 * test mode and the review gate in the run settings of the right column.
 *
 * The test gate is ONE mode — no test, a manual confirmation or the board's
 * own test — and the automatic mode carries a budget of automatic fixes the
 * board may spend by itself.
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

/** The budget of automatic fixes, found by its accessible name. */
function autoFixField(container: HTMLElement): HTMLInputElement {
  const field = container.querySelector<HTMLInputElement>(`input[aria-label="${t('detail.gates.testAutoFix')}"]`)
  if (field === null) throw new Error('no automatic fix field')
  return field
}

/** Change a select the way the browser does. */
async function pick(container: HTMLElement, picker: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set
    setter?.call(picker, value)
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

describe('the card gates in the opened card', () => {
  it('user opening a card finds the test mode and the review gate in the run settings of the right column', () => {
    // Given a card with no gate
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then both gates sit in the right column, next to the launch parameters
    const column = container.querySelector('[data-detail-column="execution"]') as HTMLElement
    expect(column.contains(gatePicker(container, t('detail.gates.testMode')))).toBe(true)
    expect(column.contains(gateSwitch(container, t('detail.gates.needReview')))).toBe(true)
    expect(column.textContent).toContain(t('detail.gates.title'))
  })

  it('user opening a card finds the test mode it named and the budget of automatic fixes it allows', () => {
    // Given a card whose test is automatic and may spend two fixes
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ testMode: 'auto', testAutoFix: 2 })} />,
    )

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then the picker shows the mode and the budget field shows the number
    expect(gatePicker(container, t('detail.gates.testMode')).value).toBe('auto')
    expect(autoFixField(container).value).toBe('2')
    // And the Review gate is untouched
    expect(gateSwitch(container, t('detail.gates.needReview')).checked).toBe(false)
    expect(gatePicker(container, t('detail.gates.reviewLevel')).value).toBe('light')
  })

  it('user opening a card whose test is off sees no budget of automatic fixes', () => {
    // Given a card whose test is off
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ testMode: 'off' })} />,
    )

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)

    // Then the mode reads "off" and the budget is not on the surface
    expect(gatePicker(container, t('detail.gates.testMode')).value).toBe('off')
    expect(container.querySelector(`input[aria-label="${t('detail.gates.testAutoFix')}"]`)).toBeNull()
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

  it('user switching a gate to the full level saves that level on the card right away', async () => {
    // Given a card whose Review gate is on and manual
    const updateTask = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(updateTask)} task={card({ needReview: true, reviewLevel: 'manual' })} />,
    )

    // When the user picks Full for the Review gate
    openDefaultsForTasks(container)
    await pick(container, gatePicker(container, t('detail.gates.reviewLevel')), 'full')

    // Then the patch carries that level, and only that level
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ reviewLevel: 'full' }))
  })

  it('user opening a card whose review he lands at the full level sees the four levels offered', async () => {
    // Given a card at the full level
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ needReview: true, reviewLevel: 'full' })} />,
    )

    // When the user opens the card and the defaults region
    openDefaultsForTasks(container)
    const picker = gatePicker(container, t('detail.gates.reviewLevel'))

    // Then the picker offers the four levels and shows the card's own
    expect([...picker.options].map(option => option.value)).toEqual(['manual', 'light', 'standard', 'full'])
    expect(picker.value).toBe('full')
  })

  it('user picking the automatic test mode saves it on the card right away', async () => {
    // Given a card whose test is off
    const updateTask = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(updateTask)} task={card({ testMode: 'off' })} />,
    )

    // When the user picks the automatic mode
    openDefaultsForTasks(container)
    await pick(container, gatePicker(container, t('detail.gates.testMode')), 'auto')

    // Then the patch carries that mode
    expect(updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ testMode: 'auto' }))
  })

  it('user opening an archived card sees no gate at all', () => {
    // Given an archived card
    const container = render(<TaskDetail controller={controllerFake()} task={card({ archivedAt: 5_000 })} />)

    // When the user opens the card
    // Then there is no switch to press: the archived card is read-only
    expect(container.querySelector(`select[aria-label="${t('detail.gates.testMode')}"]`)).toBeNull()
  })
})
