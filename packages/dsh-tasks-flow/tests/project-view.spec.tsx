// @vitest-environment jsdom
/**
 * Board project partition: the board shows a *set* of projects, the picker
 * holds a pending selection until it is applied, and the choice survives the
 * next opening of the board because it lives in the browser.
 *
 * The live DSH Web GUI cannot be driven from this process (its per-process
 * token is not available here), so real React rendering against jsdom is the
 * strongest user-visible evidence this environment supports.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TasksFlow } from '../src/client/board/TasksFlow.tsx'
import { t } from '../src/client/locales.ts'
import { openFormSection } from './form-sections.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  globalThis.localStorage.clear()
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Task A',
    description: '',
    prompt: 'do it',
    status: 'todo',
    createdAt: 0,
    updatedAt: 1,
    executions: [],
    ...overrides,
  }
}

function fakeController(
  snapshot: Partial<ControllerSnapshot>,
  overrides: Partial<BoardController> = {},
): BoardController {
  const state: ControllerSnapshot = {
    tasks: [],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [] },
    pendingTaskIds: [],
    ...snapshot,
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
    ...overrides,
  } as unknown as BoardController
}

function render(controller: BoardController): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(<TasksFlow controller={controller} />) })
  return container
}

/** React's value tracker swallows a direct assignment, so use the native setter. */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function buttonWith(root: HTMLElement, label: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(candidate => candidate.textContent?.includes(label))
  if (button === undefined) throw new Error(`no button labelled ${label}`)
  return button as HTMLButtonElement
}

function cards(container: HTMLElement): Element[] {
  return [...container.querySelectorAll('article[data-dsh-part="card"]')]
}

/** The project button of the board header. */
function projectButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('[data-dsh-part="project-filter"]')
  if (button === null) throw new Error('no project button')
  return button
}

/** Open the project picker and return its dialog. */
function openPicker(container: HTMLElement): HTMLElement {
  act(() => { projectButton(container).click() })
  const dialog = container.querySelector<HTMLElement>('[data-dsh-part="project-picker-dialog"]')
  if (dialog === null) throw new Error('the project picker did not open')
  return dialog
}

/** Tick or untick the box of one project in the open picker. */
function toggleProject(dialog: HTMLElement, projectId: string): void {
  const box = dialog.querySelector<HTMLInputElement>(`[data-dsh-part="project-toggle"][data-project="${projectId}"]`)
  if (box === null) throw new Error(`no project box for ${projectId}`)
  act(() => { box.click() })
}

const projects = [
  { workspaceId: 'w1', title: 'Alpha' },
  { workspaceId: 'w2', title: 'Beta' },
]

describe('TasksFlow project partition', () => {
  it('opens a picker that lists every known project as a checkbox', () => {
    const container = render(fakeController({
      tasks: [task({ workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    const dialog = openPicker(container)
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('[data-dsh-part="project-toggle"]')]
    expect(boxes.map(box => box.getAttribute('data-project'))).toEqual(['w1', 'w2'])
    expect(boxes.every(box => box.checked)).toBe(true)
    expect(dialog.textContent).toContain('Alpha')
    expect(dialog.textContent).toContain('Beta')
  })

  it('shows the cards of every ticked project at the same time', () => {
    const container = render(fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    expect(cards(container)).toHaveLength(2)
    // Unticking one project narrows the board to the other one.
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })
    expect(cards(container)).toHaveLength(1)
    expect(cards(container)[0]!.textContent).toContain('Beta task')
    // Ticking it again puts both projects back on the board.
    const dialog2 = openPicker(container)
    toggleProject(dialog2, 'w1')
    act(() => { buttonWith(dialog2, t('board.projectsApply')).click() })
    expect(cards(container)).toHaveLength(2)
  })

  it('keeps the last ticked project on the board', () => {
    const container = render(fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })
    expect(cards(container)).toHaveLength(1)
    // The only ticked project cannot be unticked: a board that shows no
    // project at all would show no cards either.
    const dialog2 = openPicker(container)
    toggleProject(dialog2, 'w2')
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
    expect(cards(container)).toHaveLength(1)
  })

  it('drops the pending selection when the picker is cancelled', () => {
    const container = render(fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    // Nothing changed on the board yet: the tick is pending.
    expect(cards(container)).toHaveLength(2)
    act(() => { buttonWith(dialog, t('board.projectsCancel')).click() })
    expect(cards(container)).toHaveLength(2)
    expect(globalThis.localStorage.getItem('dsh.tasksFlow.selectedProjects.v1')).toBeNull()
    // The picker came back with the selection the board still has.
    const dialog2 = openPicker(container)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w1"]')!.checked).toBe(true)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
  })

  it('restores the applied selection when the board opens again', () => {
    const controller = fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    })
    const container = render(controller)
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })
    expect(cards(container)).toHaveLength(1)
    expect(globalThis.localStorage.getItem('dsh.tasksFlow.selectedProjects.v1')).toBe('["w2"]')
    // The next opening of the board reads the choice back.
    const reopened = render(controller)
    expect(cards(reopened)).toHaveLength(1)
    expect(cards(reopened)[0]!.textContent).toContain('Beta task')
    const dialog2 = openPicker(reopened)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w1"]')!.checked).toBe(false)
  })

  it('seeds the new-task form with the only shown project', () => {
    const container = render(fakeController({
      tasks: [task({ workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })
    act(() => { buttonWith(container, t('board.new')).click() })
    openFormSection(container, t('new.section.execution'))
    const workspaceSelect = [...container.querySelectorAll('select')]
      .find(select => [...select.options].some(option => option.textContent === t('exec.workspace.recent')))
    expect(workspaceSelect).toBeDefined()
    expect(workspaceSelect!.value).toBe('w2')
  })

  it('registers a new project through the runtime and shows it on the board', async () => {
    const createWorkspace = vi.fn(async () => ({ workspaceId: 'w-new' }))
    const container = render(fakeController({
      tasks: [task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
      canCreateWorkspace: true,
    }, { createWorkspace }))
    const dialog = openPicker(container)
    act(() => { buttonWith(dialog, t('board.projectNew')).click() })
    const form = container.querySelector<HTMLElement>('[data-dsh-part="project-dialog"]')
    expect(form).not.toBeNull()
    // The create button stays inert until a path is typed.
    expect(buttonWith(form!, t('board.projectCreate')).disabled).toBe(true)
    typeInto(form!.querySelector('input')!, 'C:/work/new-project')
    await act(async () => { buttonWith(form!, t('board.projectCreate')).click() })
    expect(createWorkspace).toHaveBeenCalledWith('C:/work/new-project')
    expect(container.querySelector('[data-dsh-part="project-dialog"]')).toBeNull()
    // The new project joined the ones on screen.
    expect(JSON.parse(globalThis.localStorage.getItem('dsh.tasksFlow.selectedProjects.v1') ?? '[]'))
      .toContain('w-new')
  })

  it('keeps the dialog open and shows the reason when registration fails', async () => {
    const createWorkspace = vi.fn(async () => { throw new Error('directory does not exist') })
    const container = render(fakeController({
      tasks: [],
      executionOptions: { workspaces: projects, presets: [] },
      canCreateWorkspace: true,
    }, { createWorkspace }))
    const dialog = openPicker(container)
    act(() => { buttonWith(dialog, t('board.projectNew')).click() })
    const form = container.querySelector<HTMLElement>('[data-dsh-part="project-dialog"]')!
    typeInto(form.querySelector('input')!, 'C:/missing')
    await act(async () => { buttonWith(form, t('board.projectCreate')).click() })
    expect(form.textContent).toContain('directory does not exist')
  })

  it('hides the project row when the deployment knows no project and cannot create one', () => {
    const container = render(fakeController({ tasks: [task()] }))
    expect(container.querySelector('[data-dsh-part="project-filter"]')).toBeNull()
  })
})
