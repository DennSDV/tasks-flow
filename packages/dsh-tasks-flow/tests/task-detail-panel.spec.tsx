// @vitest-environment jsdom
/**
 * The detail panel's information hierarchy: what the card says reads on one
 * track and what the board does with it on another, the execution history
 * folds after five rows, the acceptance report folds to a verdict, and the
 * card's nine same-weight buttons became one move menu plus a footer with one
 * primary action and a separated destructive one. Menu behavior here is the
 * keyboard contract: Escape and an outside press close it, focus returns to the
 * trigger, and Escape never reaches the panel's own close handler.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { en, t } from '../src/client/locales.ts'
import { openFormSection, openDefaultsForTasks } from './form-sections.ts'
import css from '../src/client/board.module.css'
import { VISIBLE_EXECUTIONS } from '../src/client/board/ExecutionLog.tsx'
import { OVERLAY_EXIT_MS } from '../src/client/board/overlay.tsx'
import { MISSING_WORKSPACE_REASON } from '../src/core/workspace-target.ts'
import type { ReviewVerdict } from '../src/core/review-verdict.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type ExecutionRecord, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** One card with the fields the detail view reads. */
function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    // A bug is a root card that runs on its own, so it is the kind that
    // carries a run prompt (a feature never does).
    ...createTask({ title: 'Panel card', description: 'body', prompt: 'do the thing', type: 'bug' }, 0, 'card-1'),
    ...overrides,
  }
}

/**
 * One feature card: the kind that is not run on its own, so its settings are
 * the defaults the tasks inside it start from.
 */
function featureCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Panel feature', description: 'body', prompt: '', type: 'feature' }, 0, 'card-1'),
    ...overrides,
  }
}

/**
 * One task card: the leaf that hangs under a feature and runs on its own, so
 * the same fields are its own current settings.
 */
function taskCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Panel task', description: 'body', prompt: 'do the thing', type: 'task', parentId: 'feature-1' }, 0, 'card-1'),
    ...overrides,
  }
}

/** One settled execution record. */
function run(id: string, startedAt: number): ExecutionRecord {
  return { id, sessionId: `session-${id}`, startedAt, endedAt: startedAt + 1000, result: 'succeeded', error: undefined }
}

/** The host face of one board snapshot. */
function hostState(overrides: Record<string, unknown> = {}): ControllerSnapshot['host'] {
  return {
    revision: 1,
    scheduler: { timeZone: 'UTC' },
    power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
    sessionDefaultPermission: 'read-only',
    ...overrides,
  } as ControllerSnapshot['host']
}

/** A controller whose snapshot is the one board state the test needs. */
function controller(task: TaskRecord, hostOverrides: Record<string, unknown> = {}): BoardController {
  const state: ControllerSnapshot = {
    tasks: [task],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: task.id,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
    host: hostState(hostOverrides),
  }
  return {
    getSnapshot: () => state,
    isHostBacked: () => false,
    subscribe: () => () => {},
    closeTask: vi.fn(),
    retryHostSync: vi.fn(async () => true),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    updateTask: vi.fn(async () => true),
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    archiveTask: vi.fn(),
    restoreTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    openTask: vi.fn(),
    stopReview: vi.fn(async () => true),
    dispatchExtension: vi.fn(async () => true),
  } as unknown as BoardController
}

/** Render the detail panel over one card. */
function renderDetail(task: TaskRecord, hostOverrides: Record<string, unknown> = {}): { container: HTMLElement; controller: BoardController } {
  const board = controller(task, hostOverrides)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TaskDetail controller={board} task={task} />) })
  return { container, controller: board }
}

/** The first button whose text is exactly one label. */
function buttonOf(container: ParentNode, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === label)
  if (found === undefined) throw new Error('no button labelled ' + label)
  return found
}

/** The execution column of the panel. */
function rightColumn(container: HTMLElement): HTMLElement {
  const column = container.querySelector('[data-detail-column="execution"]')
  if (column === null) throw new Error('no execution column')
  return column as HTMLElement
}

/** The fold header whose title is one label. */
function foldHeader(container: HTMLElement, title: string): HTMLButtonElement {
  const header = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
    .find(button => (button.textContent ?? '').startsWith(title))
  if (header === undefined) throw new Error('no folded region titled ' + title)
  return header
}

/** Dispatch one keydown the way the browser reports it: from the focused node up. */
function pressKey(node: EventTarget, key: string): void {
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}

describe('detail panel hierarchy', () => {
  it('user opening a card reads its content and its execution on two tracks', () => {
    // Given a card with a prompt and a settled run
    const { container } = renderDetail(card({ executions: [run('e1', 1_000)] }))

    // When the panel renders
    const columns = container.querySelectorAll('[data-detail-layout] > [data-detail-column]')

    // Then the two tracks exist, in reading order, and each owns its half
    expect([...columns].map(column => column.getAttribute('data-detail-column'))).toEqual(['content', 'execution'])
    expect(columns[0]!.textContent).toContain('do the thing')
    expect(columns[1]!.textContent).toContain('Execution History')

    // And the settings of a card that runs on its own are its own current
    // settings, so they are on the surface right away: no defaults region
    // folds them away, and they stay out of the reading track
    expect(columns[1]!.textContent).toContain('Execution Settings')
    expect(columns[1]!.textContent).not.toContain('Defaults for tasks')
    expect(columns[0]!.textContent).not.toContain('Execution Settings')
  })

  it('user opening a task under a feature finds its own settings on the surface', () => {
    // Given a task, the leaf that runs on its own
    const { container } = renderDetail(taskCard())

    // When the panel renders
    const right = rightColumn(container)

    // Then the settings are the card's own current settings, so they are on the
    // surface and no defaults region folds them away
    expect(right.textContent).toContain(t('detail.executionSettings'))
    expect(right.textContent).not.toContain(t('detail.defaultsForTasks'))
  })

  it('user opening a card sets its status without opening any region', () => {
    // Given a bug, the kind that runs on its own, and a feature, whose settings
    // wait in the closed defaults region
    const { container: bug } = renderDetail(card())
    const { container: feature } = renderDetail(featureCard())

    // When both panels render
    const statusBlock = (container: HTMLElement): string => {
      const section = [...container.querySelectorAll('section')]
        .find(node => node.querySelector('h4')?.textContent === t('board.status'))
      return section?.textContent ?? ''
    }

    // Then the status block is on the surface in both: it is the card's own
    // state, so it waits in no folded region — and the status of a feature is
    // set right here
    expect(statusBlock(bug)).toContain(t('detail.moveTo'))
    expect(statusBlock(feature)).toContain(t('detail.moveTo'))
  })

  it('user scanning a long history sees the five latest runs until they ask for all of them', () => {
    // Given a card with eight settled runs
    const executions = Array.from({ length: 8 }, (_, index) => run(`e${index}`, 1_000 + index))
    const { container } = renderDetail(card({ executions }))

    // Then the closed region echoes the ledger in one line and renders no row
    const foldHeader = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
      .find(button => (button.textContent ?? '').startsWith(t('detail.execution')))!
    expect(foldHeader.textContent).toContain('8 runs')
    expect(foldHeader.textContent).toContain(t('detail.result.succeeded'))
    expect(container.querySelectorAll('[data-execution-id]')).toHaveLength(0)

    // When the reader opens the history region
    openFormSection(container, t('detail.execution'))
    const rows = (): number => container.querySelectorAll('[data-execution-id]').length
    const disclosure = buttonOf(container, 'Show all 8')

    // Then only the five latest rows are on screen, behind one disclosure
    expect(VISIBLE_EXECUTIONS).toBe(5)
    expect(rows()).toBe(5)
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    const controlled = disclosure.getAttribute('aria-controls') ?? ''
    expect(document.getElementById(controlled)?.id).toBe(controlled)

    // When the reader opens it
    act(() => { disclosure.click() })

    // Then every run is listed
    expect(rows()).toBe(8)

    // When they close it again the extra rows play their exit leg first
    vi.useFakeTimers()
    try {
      act(() => { buttonOf(container, 'Show less').click() })
      expect(rows()).toBe(8)
      expect(container.querySelectorAll('[data-execution-fold="closing"]')).toHaveLength(1)
      act(() => { vi.advanceTimersByTime(OVERLAY_EXIT_MS + 1) })
      expect(rows()).toBe(5)
      expect(buttonOf(container, 'Show all 8').getAttribute('aria-expanded')).toBe('false')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('status moves behind one menu', () => {
  it('user moving a card opens one menu instead of seven same-weight buttons and picks a column', () => {
    // Given a card in the to-do column
    const task = card()
    const { container, controller: board } = renderDetail(task)

    // When the panel renders: the status block waits in no folded region
    const trigger = buttonOf(container, 'Move to…')

    // Then the six moves are no longer six buttons on the panel
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    // When the reader opens the menu
    act(() => { trigger.click() })

    // Then it lists exactly the manual columns
    const items = [...document.querySelectorAll('[role="menuitem"]')]
    expect(items.map(item => item.textContent)).toEqual(['Move to Backlog', 'Move to To Do', 'Move to Running', 'Move to Test', 'Move to Review', 'Move to Done'])
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    // And picking one moves the card through the controller and closes the menu
    act(() => { buttonOf(document.querySelector('[role="menu"]') as HTMLElement, 'Move to Done').click() })
    expect(board.moveTask).toHaveBeenCalledWith(task.id, 'done')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('user pressing Escape closes the menu without closing the whole detail panel', () => {
    // Given an open move menu
    const { container, controller: board } = renderDetail(card())
    const trigger = buttonOf(container, 'Move to…')
    act(() => { trigger.click() })
    const item = document.querySelector('[role="menuitem"]') as HTMLButtonElement

    // When Escape is pressed from inside the menu
    pressKey(item, 'Escape')

    // Then the menu closes, focus returns to the trigger, and the panel's own
    // Escape handler never ran
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(board.closeTask).not.toHaveBeenCalled()
  })

  it('user pressing anywhere outside the menu closes it', () => {
    // Given an open move menu
    const { container } = renderDetail(card())
    const trigger = buttonOf(container, 'Move to…')
    act(() => { trigger.click() })
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1)

    // When the reader presses outside it
    act(() => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })

    // Then it closes
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })
})

describe('detail footer actions', () => {
  it('user gets three footer actions in primary order with delete away from the primary action', () => {
    // Given a card that has settled
    const { container } = renderDetail(card({ executions: [run('e1', 1_000)], status: 'done' }))

    // When the footer renders
    const footer = container.querySelector('footer')
    const labels = [...footer!.querySelectorAll('button')].map(button => button.textContent?.trim())

    // Then it holds exactly the three actions, in the order primary actions read
    // (a card that already ran keeps only its labels editable)
    expect(labels).toEqual(['Edit', 'Run Again', 'Delete'])

    // And the creation stamp sits between the primary action and delete, so the
    // destructive control is never adjacent to the main action
    //
    // The primary action is the run selector of a card that has already run,
    // so its button lives inside the selector's own root: the footer's
    // children hold that root, and the order is read from the buttons the
    // footer carries.
    const children = [...footer!.children]
    const carries = (node: Element, label: string): boolean => {
      const button = node.tagName === 'BUTTON' ? node : node.querySelector('button')
      return button?.textContent?.trim() === label
    }
    const primaryAt = children.findIndex(node => carries(node, 'Run Again'))
    expect(children.filter(node => node.tagName === 'BUTTON')).toHaveLength(2)
    expect(footer!.querySelectorAll('button')).toHaveLength(3)
    const stampAt = children.findIndex(node => node.textContent?.includes('Created'))
    const deleteAt = children.findIndex(node => carries(node, 'Delete'))
    expect(primaryAt).toBeGreaterThan(-1)
    expect(stampAt).toBeGreaterThan(primaryAt)
    expect(deleteAt).toBeGreaterThan(stampAt)
  })

  it('user finding the secondary actions uses the header menu instead of extra footer buttons', () => {
    // Given a settled card that can still be duplicated and archived
    const task = card({ executions: [run('e1', 1_000)], status: 'done' })
    const { container, controller: board } = renderDetail(task)

    // When the header renders
    const trigger = buttonOf(container.querySelector('header') as HTMLElement, 'More actions')

    // Then duplicate and archive are one press away, and out of the footer
    expect(container.querySelector('footer')!.textContent).not.toContain('Archive')
    act(() => { trigger.click() })
    expect([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual(['Edit as New Copy', 'Edit tags', 'Archive'])

    // And archiving goes through the same controller call as before
    act(() => { buttonOf(document.querySelector('[role="menu"]') as HTMLElement, 'Archive').click() })
    expect(board.archiveTask).toHaveBeenCalledWith(task.id)
  })

  it('user scrolling a long card to its end reads the last block clear of the action bar', () => {
    // Given a card with a settled run, opened in the panel
    const { container } = renderDetail(card({ executions: [run('e1', 1_000)] }))

    // When the drawer renders its three rows
    const drawer = container.querySelector('[role="dialog"]') as HTMLElement
    const body = drawer.querySelector<HTMLElement>('.' + css.detailBody) as HTMLElement
    const bar = drawer.querySelector<HTMLElement>('.' + css.detailFooter) as HTMLElement

    // Then the bar is no part of the scrollport: it is the row after it, so the
    // scroll ends at the bar's top edge and no content can sit behind the bar
    expect(drawer.className).toBe(css.detail)
    expect([...drawer.children].map(node => (node as HTMLElement).className))
      .toEqual([css.detailHeader, css.detailBody, css.detailFooter])
    expect(body.contains(bar)).toBe(false)
    expect(body.nextElementSibling).toBe(bar)

    // And the block that closes the reading column lives inside that scrollport,
    // so the last thing a reader reaches there scrolls above the bar, not under it
    const content = drawer.querySelector('[data-detail-column="content"]') as HTMLElement
    expect(body.contains(content)).toBe(true)
    expect(body.contains(content.lastElementChild as HTMLElement)).toBe(true)
  })
})

describe('folded execution column', () => {
  it('user opening a card sees no long explanation paragraph in the execution column', () => {
    // Given a card with the advanced switch already on
    const { container } = renderDetail(card({ reuseSession: true }))

    // When the panel renders in its default state
    const right = rightColumn(container)

    // Then the settings of a card that runs on its own are on the surface, and
    // no long explanation reaches the reader with them
    expect(right.querySelectorAll('select').length).toBeGreaterThanOrEqual(4)
    expect(right.textContent).not.toContain(t('exec.hint'))
    expect(right.textContent).not.toContain(t('exec.reuseSessionHint'))
    expect(right.textContent).not.toContain(t('new.reportResultsHint'))

    // And the run-mode switches stay folded, so none of the long explanations
    // is on the surface
    // The switches on the surface are the report request (it says what the run
    // is asked to write down, so it rides with the launch parameters) and the
    // two workflow gates (they say which stage the card waits for after the
    // run), so the run-mode switch stays folded.
    const boxes = [...right.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(boxes).toHaveLength(2)
    expect(boxes[0]!.closest('label')?.textContent).toContain(t('new.reportResults'))
    expect(right.textContent).toContain(t('detail.gates.testMode'))
    expect(right.textContent).toContain(t('detail.gates.needReview'))
    expect(right.textContent).not.toContain(t('exec.hint'))
    expect(right.textContent).not.toContain(t('exec.reuseSessionHint'))
    expect(right.textContent).not.toContain(t('new.reportResultsHint'))
  })

  it('user opening a feature finds the defaults region closed, with the targets it pins', () => {
    // Given a feature that pins a workspace and a model
    const { container } = renderDetail(featureCard({ workspaceId: 'ws-1', model: 'acme/reasoner' }))

    // When the panel renders
    const header = foldHeader(container, t('detail.defaultsForTasks'))
    const summary = header.textContent ?? ''

    // Then the region is closed, so the card's own text is what the reader meets
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-detail-column="execution"] select')).toBeNull()

    // And the closed row names the pinned targets, so the reader knows what the
    // block holds before opening it
    expect(summary).toContain('ws-1')
    expect(summary).toContain('acme/reasoner')
  })

  it('user reading a closed fold sees which switches are on, in the short form the view allows', () => {
    // Given: the advanced switch on, on a card whose switches read in one line
    const { container } = renderDetail(card({ reuseSession: true }))

    // When the reader reads the closed run-mode row
    const header = foldHeader(container, t('detail.settings.run'))
    const summary = header.textContent ?? ''

    // Then the row is named exactly as the create dialog names the same section
    expect(header.textContent).toContain(t('new.section.run'))

    // And it echoes the switches that are on, and never one that is off
    expect(summary).toContain(t('detail.settings.summary.reuseSession'))

    // And every short explanation the panel shows stays inside one meta line
    // (the budget is the English meta line, not the retired Chinese copy)
    for (const key of ['exec.hint.short', 'exec.reuseSessionHint.short'] as const) {
      expect([...en[key]].length).toBeLessThanOrEqual(70)
    }
  })

  it('user opening the advanced fold reaches the session-reuse switch and it still save immediately', () => {
    // Given a card with nothing switched on
    const { container, controller: board } = renderDetail(card())

    // When the reader opens the run-mode region
    const header = openFormSection(container, t('detail.settings.run'))

    // Then the switch and its one-line explanation are there, and the
    // retired team-run option is not one of them
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(header.getAttribute('aria-controls') ?? '')?.id).toBe(header.getAttribute('aria-controls'))
    // The column carries the report request and the two workflow gates on the
    // surface, the session-reuse switch and the isolation request inside this
    // fold; the retired team-run option is not one of them.
    const boxes = [...rightColumn(container).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(boxes).toHaveLength(4)
    const foldBody = document.getElementById(header.getAttribute('aria-controls') ?? '') as HTMLElement
    const reuse = foldBody.querySelector<HTMLInputElement>('input[type="checkbox"]')
    expect(reuse?.closest('label')?.textContent).toContain(t('exec.reuseSession'))
    expect(container.textContent).toContain(t('exec.reuseSessionHint.short'))

    // And toggling one writes through the controller exactly as before
    act(() => { reuse?.click() })
    expect(board.updateTask).toHaveBeenCalledWith('card-1', { reuseSession: true })
  })

  it('user opening the run-mode fold finds the isolation request and it saves immediately', () => {
    // Given a card that asks for no isolation
    const { container, controller: board } = renderDetail(card())

    // When the reader opens the run-mode region
    const header = openFormSection(container, t('detail.settings.run'))
    const foldBody = document.getElementById(header.getAttribute('aria-controls') ?? '') as HTMLElement

    // Then the isolation switch is there, unchecked, and it says what it does
    const boxes = [...foldBody.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    const isolation = boxes.find(box => box.closest('label')?.textContent?.includes(t('detail.isolation')))
    expect(isolation?.checked).toBe(false)
    expect(container.textContent).toContain(t('detail.isolationHintShort'))

    // And switching it on writes through the controller right away
    act(() => { isolation?.click() })
    expect(board.updateTask).toHaveBeenCalledWith('card-1', { isolationMode: 'worktree' })
  })

  it('user reading a card that asks for an isolated run sees the switch on', () => {
    // Given a card that asks for an isolated run
    const { container } = renderDetail(card({ isolationMode: 'worktree' }))

    // When the reader opens the run-mode region
    const header = openFormSection(container, t('detail.settings.run'))
    const foldBody = document.getElementById(header.getAttribute('aria-controls') ?? '') as HTMLElement

    // Then the isolation switch is on
    const boxes = [...foldBody.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    const isolation = boxes.find(box => box.closest('label')?.textContent?.includes(t('detail.isolation')))
    expect(isolation?.checked).toBe(true)
  })

  it('user reading the closed schedule fold sees whether it is armed and what it will do', () => {
    // Given an armed recurring rule with a future run
    const now = Date.now()
    const { container } = renderDetail(card({
      schedule: {
        enabled: true,
        mode: 'cron',
        cron: '0 9 * * *',
        nextRunAt: now + 60 * 60 * 1000,
        lastTriggeredAt: undefined,
        runCount: 2,
      },
    }))

    // When the reader reads the closed schedule row
    const summary = foldHeader(container, t('detail.schedule')).textContent ?? ''

    // Then the row says it is armed and when it fires next, and the rule that
    // produced that instant is not on the row at all
    expect(summary).toContain('On ·')
    expect(summary).not.toContain('0 9 * * *')
    expect(container.querySelector('input[aria-label="' + t('detail.schedule.cron') + '"]')).toBeNull()

    // And the rule rides the row's tooltip instead, so hovering the row still
    // reads the whole line the folded summary had to drop
    const hint = foldHeader(container, t('detail.schedule')).getAttribute('title') ?? ''
    expect(hint).toContain(t('detail.schedule.summary.planCron', { cron: '0 9 * * *' }))
    expect(hint).toContain('On ·')

    // And a card without a rule says so in one line
    const { container: idle } = renderDetail(card())
    expect(foldHeader(idle, t('detail.schedule')).textContent).toContain(t('detail.schedule.summary.off'))
  })

  it('user reading the closed folds sees one group with one tooltip each', () => {
    // Given a feature whose execution column renders its folds closed
    const { container } = renderDetail(featureCard())
    const defaults = foldHeader(container, t('detail.defaultsForTasks'))
    const history = foldHeader(container, t('detail.execution'))

    // When the panel paints them
    // Then the two hang off one group element, which is what spaces them as a
    // list instead of two separate sections
    const group = history.parentElement?.parentElement
    expect(group).toBe(defaults.parentElement?.parentElement)
    expect(group?.parentElement).toBe(rightColumn(container))

    // And each of the two carries the whole line as its tooltip
    for (const header of [defaults, history]) {
      expect(header.getAttribute('title') ?? '').not.toBe('')
    }

    // And the folds that live inside the defaults region come with it
    openDefaultsForTasks(container)
    const advanced = foldHeader(container, t('detail.settings.run'))
    const schedule = foldHeader(container, t('detail.schedule'))
    expect(defaults.parentElement?.parentElement?.contains(advanced)).toBe(true)
    expect(defaults.parentElement?.parentElement?.contains(schedule)).toBe(true)
  })

  it('user opening the schedule fold gets the editor with every field it always had', () => {
    // Given an armed recurring rule
    const { container } = renderDetail(card({
      schedule: { enabled: true, mode: 'cron', cron: '0 9 * * *', nextRunAt: Date.now() + 60_000, lastTriggeredAt: undefined, runCount: 1, maxRuns: 2 },
    }))

    // When the reader opens the schedule region
    openFormSection(container, t('detail.schedule'))

    // Then the cron field, the plan kind, the cap, the zone and the cancel
    // action are all reachable again
    expect((container.querySelector('input[aria-label="' + t('detail.schedule.cron') + '"]') as HTMLInputElement).value).toBe('0 9 * * *')
    const labels = [...container.querySelectorAll('select')].map(select => select.getAttribute('aria-label'))
    expect(labels).toContain(t('detail.schedule.mode'))
    expect(labels).toContain(t('detail.schedule.maxRuns'))
    expect(labels).toContain(t('detail.schedule.timeZone'))
    expect(buttonOf(container, t('detail.schedule.cancel')).textContent?.trim()).toBe(t('detail.schedule.cancel'))
    expect(container.textContent).toContain(t('detail.schedule.runs', { done: '1', total: '2' }))
  })

  it('user collapsing a fold from inside its body gets the focus back on the region row', () => {
    // Given an open advanced region with one of its switches focused
    const { container } = renderDetail(card())
    const header = openFormSection(container, t('detail.settings.run'))
    const body = document.getElementById(header.getAttribute('aria-controls') ?? '') as HTMLElement
    const box = body.querySelector('input[type="checkbox"]') as HTMLInputElement
    act(() => { box.focus() })
    expect(document.activeElement).toBe(box)

    // When the reader closes the region from its row
    act(() => { header.click() })

    // Then the focus is on the row that owns the folded body, not on the body
    expect(document.activeElement).toBe(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
  })

  it('user reading a run refused for pinning no workspace sees the fix, not the Host wording', () => {
    // Given a card whose latest run was refused because it pins no workspace
    const refused: ExecutionRecord = { ...run('e1', 1_000), result: 'failed', error: MISSING_WORKSPACE_REASON }
    const { container } = renderDetail(card({ executions: [refused] }))

    // When the reader opens the history region
    openFormSection(container, t('detail.execution'))

    // Then the row states what to do in the reader's language, never the raw
    // Host text that the ledger stored
    const row = container.querySelector('[data-execution-id="e1"]')
    expect(row?.textContent).toContain(t('exec.error.noWorkspace'))
    expect(row?.textContent).not.toContain(MISSING_WORKSPACE_REASON)
  })

  it('user reading a run an outside agent completed sees its conclusion, not an error', () => {
    // Given an external execution that succeeded, carrying the conclusion its
    // outside agent recorded when it closed the card
    const external: ExecutionRecord = {
      ...run('e1', 1_000),
      sessionId: undefined,
      result: 'succeeded',
      external: true,
      initiatedBy: 'remote-agent',
      error: 'pong',
    }
    const { container } = renderDetail(card({ executions: [external] }))

    // When the reader opens the history region
    openFormSection(container, t('detail.execution'))

    // Then the conclusion reads on the row's neutral track instead of in the
    // error style a failure would use
    const row = container.querySelector('[data-execution-id="e1"]')
    const conclusion = [...(row?.querySelectorAll('span') ?? [])].find(node => node.textContent === 'pong')
    expect(conclusion?.className).toBe(css.executionTimes)
    expect(conclusion?.className).not.toBe(css.executionError)
  })

  it('user reading a succeeded conclusion that matches a Host refusal sees it verbatim', () => {
    // Given an external run that succeeded with text equal to a refusal the
    // board translates when it is a FAILURE
    const external: ExecutionRecord = {
      ...run('e1', 1_000),
      sessionId: undefined,
      result: 'succeeded',
      external: true,
      initiatedBy: 'remote-agent',
      error: MISSING_WORKSPACE_REASON,
    }
    const { container } = renderDetail(card({ executions: [external] }))

    // When the reader opens the history region
    openFormSection(container, t('detail.execution'))

    // Then a success is never rewritten into the failure sentence, because only
    // a failure text is translated
    const row = container.querySelector('[data-execution-id="e1"]')
    expect(row?.textContent).toContain(MISSING_WORKSPACE_REASON)
    expect(row?.textContent).not.toContain(t('exec.error.noWorkspace'))
  })

  it('user reading a run an outside agent reported failed still sees it as an error', () => {
    // Given an external execution the outside agent reported as failed
    const external: ExecutionRecord = {
      ...run('e1', 1_000),
      sessionId: undefined,
      result: 'failed',
      external: true,
      initiatedBy: 'remote-agent',
      error: MISSING_WORKSPACE_REASON,
    }
    const { container } = renderDetail(card({ executions: [external] }))

    // When the reader opens the history region
    openFormSection(container, t('detail.execution'))

    // Then it keeps the error style and the board's own translated refusal
    const row = container.querySelector('[data-execution-id="e1"]')
    const failure = [...(row?.querySelectorAll('span') ?? [])].find(node => node.textContent === t('exec.error.noWorkspace'))
    expect(failure?.className).toBe(css.executionError)
    expect(failure?.textContent).not.toContain(MISSING_WORKSPACE_REASON)
  })

  it('user reaching a fold from the keyboard toggles it from the region row itself', () => {
    // Given a card whose history is folded
    const { container } = renderDetail(card({ executions: [run('e1', 1_000)] }))

    // When the reader focuses the region row and opens it
    const header = foldHeader(container, t('detail.execution'))
    act(() => { header.focus() })
    expect(document.activeElement).toBe(header)
    expect(header.tagName).toBe('BUTTON')
    act(() => { header.click() })

    // Then the region expanded, the row kept the focus (Esc and Tab land on the
    // panel, never inside a hidden body), and the body exists for the controls
    const bodyId = header.getAttribute('aria-controls') ?? ''
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(header)
    expect(document.getElementById(bodyId)?.id).toBe(bodyId)
  })
})

describe('the review report of the card', () => {
  /** The isolation record of a card under review, with the given verdict. */
  function reviewIsolation(review: ReviewVerdict | undefined) {
    return {
      branch: 'tasks-flow/review',
      worktreePath: '/tmp/dsh-tasks-flow/review',
      repositoryRoot: '/tmp/repo',
      baseBranch: 'main',
      baseCommit: 'abc',
      merge: { status: 'pending' as const },
      ...(review === undefined ? {} : { review }),
    }
  }

  /** A card in the review column with the given verdict and history. */
  function reviewed(review: ReviewVerdict | undefined, history?: ReviewVerdict[]): TaskRecord {
    return card({
      status: 'review',
      needReview: true,
      reviewLevel: 'full',
      executions: [run('e1', 1_000)],
      isolation: reviewIsolation(review),
      ...(history === undefined ? {} : { reviewHistory: history }),
    })
  }

  /** The rows the concluded rounds fold into, newest first. */
  function reviewRows(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>('[data-dsh-part="review-history"] > [data-review-status]')]
  }

  /** One concluded round of the review. */
  function reviewRow(container: HTMLElement, index = 0): HTMLElement {
    const row = reviewRows(container)[index]
    if (row === undefined) throw new Error(`no review row at ${index}`)
    return row
  }

  /** The fold of one concluded round. */
  function reviewRowSection(container: HTMLElement, index = 0): Element {
    const section = reviewRow(container, index).querySelector('section')
    if (section === null) throw new Error(`no fold on review row ${index}`)
    return section
  }

  /** The clickable line of one concluded round. */
  function reviewRowHeader(container: HTMLElement, index = 0): HTMLButtonElement {
    const header = reviewRowSection(container, index).querySelector<HTMLButtonElement>('button[aria-expanded]')
    if (header === null) throw new Error(`no header on review row ${index}`)
    return header
  }

  /** Close one folded round and play its exit leg to the end on deterministic timers. */
  function closeReviewRow(header: HTMLButtonElement): void {
    vi.useFakeTimers()
    try {
      act(() => { header.click() })
      act(() => { vi.advanceTimersByTime(OVERLAY_EXIT_MS + 1) })
    } finally {
      vi.useRealTimers()
    }
  }

  it('user of a card under review sees the live round and can stop it and watch it', async () => {
    // Given a card whose reviewer is reading the work right now
    const { container, controller: board } = renderDetail(reviewed(
      { status: 'pending', reason: '', round: 1, reviewedAt: 1_700_000_000_000, sessionId: 'rev-1' },
    ))

    // When the user reads the report and reaches for its buttons
    // Then the panel carries a review report naming the live round
    const report = container.querySelector('[data-dsh-part="review-report"]')
    expect(report?.textContent).toContain('Round 1 has been reviewing the work')
    // And the operator may open the reviewer session and stop the round
    const session = container.querySelectorAll('[data-dsh-part="review-session"]')
    expect(session).toHaveLength(1)
    act(() => { (session[0] as HTMLButtonElement).click() })
    expect(board.openSession).toHaveBeenCalledWith('rev-1')
    const stop = container.querySelectorAll('[data-dsh-part="stop-review"]')
    expect(stop).toHaveLength(1)
    await act(async () => { (stop[0] as HTMLButtonElement).click() })
    expect(board.stopReview).toHaveBeenCalledWith('card-1')
    // And with no concluded round yet there is no history list
    expect(container.querySelector('[data-dsh-part="review-history"]')).toBeNull()
  })

  it('user sees the recorded verdict of a live round named with its decision', () => {
    // Given a card whose reviewer already spoke while its session lives
    const { container } = renderDetail(reviewed(
      { status: 'recorded', reason: 'the work is fine', round: 2, reviewedAt: 1_700_000_000_000, sessionId: 'rev-1', decision: 'approved' },
    ))
    // When the user opens the card
    // Then the live block names the decision the board will apply at the end
    expect(container.querySelector('[data-dsh-part="review-report"]')?.textContent)
      .toContain('Round 2 said "approved"')
  })

  it('user sees every concluded round the card remembers, newest first', () => {
    // Given a card whose two review rounds concluded and whose history carries them
    const { container } = renderDetail(reviewed(
      { status: 'approved', reason: 'ok', round: 2, reviewedAt: 3_000 },
      [
        { status: 'rejected', reason: 'the widget has no test', round: 1, reviewedAt: 2_000 },
        { status: 'approved', reason: 'the test is there', round: 2, reviewedAt: 3_000 },
      ],
    ))

    // When the user opens the card
    // Then the live round is over: no stop, no live block
    expect(container.querySelector('[data-dsh-part="review-live"]')).toBeNull()
    // And the history lists both verdicts, the newest first, with their rounds
    const rows = [...container.querySelectorAll('[data-dsh-part="review-history"] li')]
    expect(rows.map(row => row.getAttribute('data-review-status'))).toEqual(['approved', 'rejected'])
    expect(rows[0]?.textContent).toContain('round 2')
    expect(rows[1]?.textContent).toContain('round 1')

    // When the user opens the newest round
    act(() => { reviewRowHeader(container, 0).click() })

    // Then the reviewer's own reason is inside it
    expect(container.textContent).toContain('the test is there')
  })

  it('user of a passed review finds its round folded to one green row', () => {
    // Given a card whose review approved the work
    const { container } = renderDetail(reviewed(
      { status: 'approved', reason: 'the test is there', round: 1, reviewedAt: 2_000 },
    ))

    // When the user looks at the review report
    // Then the round is one folded row wearing the passed verdict
    const header = reviewRowHeader(container)
    expect(reviewRowSection(container).getAttribute('data-tone')).toBe('success')
    expect(header.getAttribute('aria-expanded')).toBe('false')
    // And the row names the verdict while the reviewer's reason stays folded
    expect(header.textContent).toContain(t('detail.review.status.approved'))
    expect(header.textContent).toContain(t('detail.review.round', { round: '1' }))
    expect(container.textContent).not.toContain('the test is there')
  })

  it('user of a review returned to work finds its round folded to one red row', () => {
    // Given a card whose review sent the work back
    const { container } = renderDetail(reviewed(
      { status: 'rejected', reason: 'the widget has no test', round: 1, reviewedAt: 2_000 },
    ))

    // When the user looks at the review report
    // Then the round is one folded row wearing the returned verdict
    const header = reviewRowHeader(container)
    expect(reviewRowSection(container).getAttribute('data-tone')).toBe('error')
    expect(header.textContent).toContain(t('detail.review.status.rejected'))
    expect(container.textContent).not.toContain('the widget has no test')
  })

  it('user of a card reviewed twice finds one folded row per round, each with its own colour', () => {
    // Given a card the reviewer sent back once and then approved
    const { container } = renderDetail(reviewed(
      { status: 'approved', reason: 'the test is there', round: 2, reviewedAt: 3_000 },
      [
        { status: 'rejected', reason: 'the widget has no test', round: 1, reviewedAt: 2_000 },
        { status: 'approved', reason: 'the test is there', round: 2, reviewedAt: 3_000 },
      ],
    ))

    // When the user looks at the review report
    // Then each round is its own folded row, the newest first
    const rows = reviewRows(container)
    expect(rows).toHaveLength(2)
    expect(rows.map(row => row.getAttribute('data-review-status'))).toEqual(['approved', 'rejected'])
    // And each row wears the verdict of its own round
    expect(reviewRowSection(container, 0).getAttribute('data-tone')).toBe('success')
    expect(reviewRowSection(container, 1).getAttribute('data-tone')).toBe('error')
    // And both rows are folded, each naming its own verdict
    expect(reviewRowHeader(container, 0).getAttribute('aria-expanded')).toBe('false')
    expect(reviewRowHeader(container, 1).getAttribute('aria-expanded')).toBe('false')
    expect(reviewRowHeader(container, 0).textContent).toContain(t('detail.review.status.approved'))
    expect(reviewRowHeader(container, 1).textContent).toContain(t('detail.review.status.rejected'))
  })

  it('user clicking a review row finds its reason, and clicking it again folds it back', () => {
    // Given a card whose review left a reason on the round
    const { container } = renderDetail(reviewed(
      { status: 'rejected', reason: 'the widget has no test', round: 1, reviewedAt: 2_000 },
    ))
    const header = reviewRowHeader(container)

    // When the user clicks the row
    act(() => { header.click() })

    // Then the round opens and the reviewer's reason is readable
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(container.textContent).toContain('the widget has no test')

    // When the user clicks the row again and the exit leg plays out
    closeReviewRow(header)

    // Then the card is back to one folded row
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(container.textContent).not.toContain('the widget has no test')
  })

  it('user of a review that ended without a verdict finds its row without a colour', () => {
    // Given a card whose review a person stopped, and one whose session crashed
    const stopped = renderDetail(reviewed(
      { status: 'stopped', reason: 'the review was stopped by the operator', round: 1, reviewedAt: 2_000 },
    ))
    const crashed = renderDetail(reviewed(
      { status: 'crashed', reason: '', round: 2, reviewedAt: 3_000 },
    ))

    // When the user looks at the folded rows
    // Then neither row wears a verdict colour: a review that judged nothing is not red
    expect(reviewRowSection(stopped.container).hasAttribute('data-tone')).toBe(false)
    expect(reviewRowSection(crashed.container).hasAttribute('data-tone')).toBe(false)
  })

  it('user of a card reviewed before the history existed still sees its verdict', () => {
    // Given a card that carries one concluded verdict and no history
    const { container } = renderDetail(reviewed(
      { status: 'stopped', reason: 'the review was stopped by the operator', round: 1, reviewedAt: 2_000 },
    ))

    // When the user opens the card
    // Then the report shows that single round as one folded row
    const rows = reviewRows(container)
    expect(rows).toHaveLength(1)
    expect(reviewRowHeader(container).textContent).toContain('stopped by the operator')
  })

  it('user of a card nobody reviewed sees no review report at all', () => {
    // Given a plain queue card
    const { container } = renderDetail(card({ status: 'todo' }))
    // When the user opens the card
    // Then the panel says nothing about reviews
    expect(container.querySelector('[data-dsh-part="review-report"]')).toBeNull()
  })
})
