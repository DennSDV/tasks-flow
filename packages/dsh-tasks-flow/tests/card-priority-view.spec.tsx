// @vitest-environment jsdom
/**
 * The detail caption's priority picker (schema v17): the status badge left the
 * header and the triage rank took its place next to the More actions button.
 *
 * One element carries both jobs: the value pill is itself the picker —
 * pressing it opens the five ranks, each painted with its own color; picking
 * one writes through the ordinary update patch; and the card title takes the
 * rank's ink as well. An archived card has no picker — the ledger refuses the
 * write — but still shows the rank it was given as plain text. The status
 * itself remains manageable in the panel body, which these cases also confirm
 * the header no longer duplicates.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import css from '../src/client/board.module.css'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** One card with the fields the detail view reads. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Triage the queue', description: 'body', prompt: 'do the thing', type: 'bug' }, 0, 'card-1'),
    ...overrides,
  }
}

/** The host face of one board snapshot. */
function hostState(): ControllerSnapshot['host'] {
  return {
    revision: 1,
    scheduler: { timeZone: 'UTC' },
    power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    sessionDefaultPermission: 'read-only',
  } as ControllerSnapshot['host']
}

/** A controller double; updateTask is the write every case observes. */
function controller(task: TaskRecord): BoardController & { updateTask: ReturnType<typeof vi.fn> } {
  const state: ControllerSnapshot = {
    tasks: [task],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: task.id,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
    host: hostState(),
  }
  const updateTask = vi.fn(async () => true)
  return {
    getSnapshot: () => state,
    isHostBacked: () => false,
    subscribe: () => () => {},
    closeTask: vi.fn(),
    retryHostSync: vi.fn(async () => true),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    updateTask,
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    archiveTask: vi.fn(),
    restoreTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    openTask: vi.fn(),
  } as unknown as BoardController & { updateTask: ReturnType<typeof vi.fn> }
}

/** Render one detail panel and return its DOM plus its controller. */
function renderDetail(task: TaskRecord) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const instance = controller(task)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TaskDetail controller={instance} task={task} />) })
  return { container, instance }
}

/** Find a button in the header by its exact visible label. */
function buttonOf(scope: Element, label: string): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll('button')].find(button => (button.textContent ?? '').trim() === label)
}

/** The header element of the rendered panel. */
function header(container: Element): HTMLElement {
  return container.querySelector(`.${css.detailHeader}`) as HTMLElement
}

/**
 * The open priority menu's visible rank items, in board order.
 *
 * The menu floats on the document body, so it is looked up there and not in
 * the panel that opened it.
 */
function menuRanks(): string[] {
  return [...document.querySelectorAll(`[role="menuitemradio"]`)].map(item => (item.textContent ?? '').trim())
}

/** The caption's pill: on a live card it is the picker trigger button. */
function pillOf(container: Element): HTMLButtonElement {
  return header(container).querySelector(`button.${css.priorityValue}`) as HTMLButtonElement
}

describe('the priority in the detail caption', () => {
  it('operator opening a ranked card reads the rank pill where the status badge used to sit', () => {
    // Given a card ranked high
    const { container } = renderDetail(card({ priority: 'high' }))

    // When the panel paints its caption
    // Then the caption carries the value pill in the rank's own slot
    const pill = pillOf(container)
    expect(pill?.getAttribute('data-priority')).toBe('high')
    expect(pill?.textContent).toBe(t('priority.high'))
    // And the pill names the priority parameter for assistive technology
    expect(pill?.getAttribute('aria-label')).toBe(t('detail.priority'))

    // And the card title carries the rank attribute for its ink
    const title = header(container).querySelector(`.${css.detailTitle}`)
    expect(title?.getAttribute('data-priority')).toBe('high')

    // And no status badge remains in the header
    expect(header(container).querySelector(`.${css.statusBadge}`)).toBeNull()
  })

  it('operator opening an unranked card reads the neutral not-set pill', () => {
    // Given a card nobody has ranked yet
    const { container } = renderDetail(card())

    // When the panel paints its caption
    // Then the pill reads not set in the neutral slot
    const pill = pillOf(container)
    expect(pill?.getAttribute('data-priority')).toBe('none')
    expect(pill?.textContent).toBe(t('priority.none'))

    // And the title stays unranked
    expect(header(container).querySelector(`.${css.detailTitle}`)?.getAttribute('data-priority')).toBeNull()
  })

  it('operator pressing the pill opens the five ranks, each with its own color', () => {
    // Given an unranked card with its pill in the caption
    const { container } = renderDetail(card())

    // When the operator presses the pill
    act(() => { pillOf(container).click() })

    // Then the menu holds exactly the five ranks, most urgent first
    expect(menuRanks()).toEqual([
      t('priority.critical'), t('priority.high'), t('priority.medium'), t('priority.low'), t('priority.background'),
    ])
    // And every rank carries its own color dot
    const swatches = [...document.querySelectorAll(`[role="menu"] .${css.menuSwatch}`)]
    expect(swatches.map(swatch => swatch.getAttribute('data-priority'))).toEqual(['critical', 'high', 'medium', 'low', 'background'])
    // And no clear entry exists for a card that was never ranked
    expect(menuRanks()).not.toContain(t('priority.none'))
  })

  it('operator picking a rank writes the priority through the update patch', () => {
    // Given an unranked card and its open picker
    const { container, instance } = renderDetail(card())
    act(() => { pillOf(container).click() })

    // When the operator chooses the most urgent rank
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
      .find(button => (button.textContent ?? '').trim() === t('priority.critical'))
    act(() => { item?.click() })

    // Then the write goes through the ordinary update action with the rank
    expect(instance.updateTask).toHaveBeenCalledWith('card-1', { priority: 'critical' })
    // And the menu closed behind the choice
    expect(document.querySelector('[role="menuitemradio"]')).toBeNull()
  })

  it('operator opening a ranked card sees the value marked and a way to un-rank', () => {
    // Given a card ranked high and its open picker
    const { container, instance } = renderDetail(card({ priority: 'high' }))
    act(() => { pillOf(container).click() })

    // Then the rank in effect is marked as the checked choice
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    const marked = items.find(button => (button.textContent ?? '').trim() === t('priority.high'))
    expect(marked?.getAttribute('aria-checked')).toBe('true')
    expect(marked?.getAttribute('data-selected')).toBe('true')

    // And the menu also offers the way back to not ranked
    expect(items).toHaveLength(6)

    // When the operator clears the rank
    const clear = items.find(button => (button.textContent ?? '').trim() === t('priority.none'))
    act(() => { clear?.click() })

    // Then the write carries the explicit clear
    expect(instance.updateTask).toHaveBeenCalledWith('card-1', { priority: null })
  })

  it('operator opening an archived card reads its rank but finds no picker', () => {
    // Given an archived card that was ranked background
    const { container } = renderDetail(card({ priority: 'background', archivedAt: 1 }))

    // When the panel paints its caption
    // Then the pill still shows the rank the card had, as plain text
    const pill = header(container).querySelector(`span.${css.priorityValue}`)
    expect(pill?.getAttribute('data-priority')).toBe('background')
    expect(pill?.textContent).toBe(t('priority.background'))

    // And the parameter has no trigger the operator can press
    expect(header(container).querySelector(`button.${css.priorityValue}`)).toBeNull()
    expect(buttonOf(header(container), t('detail.priority'))).toBeUndefined()
  })
})
