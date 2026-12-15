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
import { SELECTED_PROJECTS_KEY } from '../src/client/board/project-selection.ts'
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

describe('the board project picker', () => {
  it('operator sees every known project as a box in the picker', () => {
    // Given a board that knows two projects
    const container = render(fakeController({
      tasks: [task({ workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
    }))

    // When the operator opens the picker
    const dialog = openPicker(container)

    // Then both projects are listed as ticked boxes with their names
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('[data-dsh-part="project-toggle"]')]
    expect(boxes.map(box => box.getAttribute('data-project'))).toEqual(['w1', 'w2'])
    expect(boxes.filter(box => box.checked)).toHaveLength(2)
    expect(dialog.textContent).toContain('Alpha')
    expect(dialog.textContent).toContain('Beta')
  })

  it('operator watches the cards of several projects on one board', () => {
    // Given a board with a card of each of two projects
    const container = render(fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    }))

    // When the operator unticks one project and applies the choice
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })

    // Then the board shows the cards of the remaining project only
    expect(cards(container)).toHaveLength(1)
    expect(cards(container)[0]!.textContent).toContain('Beta task')

    // And when the operator ticks the first project back, both are on the board
    const dialog2 = openPicker(container)
    toggleProject(dialog2, 'w1')
    act(() => { buttonWith(dialog2, t('board.projectsApply')).click() })
    expect(cards(container)).toHaveLength(2)
  })

  it('operator cannot untick the last ticked project', () => {
    // Given a board that shows one project after a choice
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

    // When the operator opens the picker again and unticks the only project
    const dialog2 = openPicker(container)
    toggleProject(dialog2, 'w2')

    // Then the project stays ticked: a board without a project shows no cards
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
    expect(cards(container)).toHaveLength(1)
  })

  it('operator keeps the board as it was when the picker is cancelled', () => {
    // Given a board with a card of each of two projects
    const container = render(fakeController({
      tasks: [
        task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' }),
        task({ id: 'b', title: 'Beta task', workspaceId: 'w2' }),
      ],
      executionOptions: { workspaces: projects, presets: [] },
    }))

    // When the operator ticks one project and cancels the picker
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    expect(cards(container)).toHaveLength(2)
    act(() => { buttonWith(dialog, t('board.projectsCancel')).click() })

    // Then the board and the browser keep the choice they had
    expect(cards(container)).toHaveLength(2)
    expect(globalThis.localStorage.getItem(SELECTED_PROJECTS_KEY)).toBeNull()
    const dialog2 = openPicker(container)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w1"]')!.checked).toBe(true)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
  })

  it('operator finds the same projects on the board after it is opened again', () => {
    // Given a board on which the operator chose one of two projects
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

    // When the board is opened again
    const reopened = render(controller)

    // Then the same project is on screen and the choice was kept in the browser
    expect(globalThis.localStorage.getItem(SELECTED_PROJECTS_KEY)).toBe('["w2"]')
    expect(cards(reopened)).toHaveLength(1)
    expect(cards(reopened)[0]!.textContent).toContain('Beta task')
    const dialog2 = openPicker(reopened)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w2"]')!.checked).toBe(true)
    expect(dialog2.querySelector<HTMLInputElement>('[data-project="w1"]')!.checked).toBe(false)
  })

  it('operator meets the only shown project in the new-task form', () => {
    // Given a board that shows exactly one project
    const container = render(fakeController({
      tasks: [task({ workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
    }))
    const dialog = openPicker(container)
    toggleProject(dialog, 'w1')
    act(() => { buttonWith(dialog, t('board.projectsApply')).click() })

    // When the operator opens the new-task form
    act(() => { buttonWith(container, t('board.new')).click() })
    openFormSection(container, t('new.section.execution'))

    // Then the project field is prefilled with the one shown project: a card
    // must name a project for the create to go through (core/card-project.ts),
    // and a board showing exactly one project offers it as that naming. The
    // picker is read by its keys, not by any literal copy.
    const workspaceSelect = [...container.querySelectorAll('select')]
      .find(select => [...select.options].some(option => option.textContent === t('new.workspacePick')))
    expect(workspaceSelect?.value).toBe('w2')
  })

  it('operator registers a new project and sees it on the board', async () => {
    // Given a board that may register a project
    const createWorkspace = vi.fn(async () => ({ workspaceId: 'w-new' }))
    const container = render(fakeController({
      tasks: [task({ id: 'a', title: 'Alpha task', workspaceId: 'w1' })],
      executionOptions: { workspaces: projects, presets: [] },
      canCreateWorkspace: true,
    }, { createWorkspace }))

    // When the operator asks for a new project and names a directory
    const dialog = openPicker(container)
    act(() => { buttonWith(dialog, t('board.projectNew')).click() })
    const form = container.querySelector<HTMLElement>('[data-dsh-part="project-dialog"]')
    if (form === null) throw new Error('the new-project form did not open')
    expect(buttonWith(form, t('board.projectCreate')).disabled).toBe(true)
    typeInto(form.querySelector('input')!, 'C:/work/new-project')
    await act(async () => { buttonWith(form, t('board.projectCreate')).click() })

    // Then the Host registered it and the project joined the shown ones
    expect(createWorkspace).toHaveBeenCalledWith('C:/work/new-project')
    expect(container.querySelector('[data-dsh-part="project-dialog"]')).toBeNull()
    expect(JSON.parse(globalThis.localStorage.getItem(SELECTED_PROJECTS_KEY) ?? '[]'))
      .toContain('w-new')
  })

  it('operator reads the reason when the registration fails', async () => {
    // Given a Host that refuses to register the directory
    const createWorkspace = vi.fn(async () => { throw new Error('directory does not exist') })
    const container = render(fakeController({
      tasks: [],
      executionOptions: { workspaces: projects, presets: [] },
      canCreateWorkspace: true,
    }, { createWorkspace }))

    // When the operator names a directory and asks for a project
    const dialog = openPicker(container)
    act(() => { buttonWith(dialog, t('board.projectNew')).click() })
    const form = container.querySelector<HTMLElement>('[data-dsh-part="project-dialog"]')!
    typeInto(form.querySelector('input')!, 'C:/missing')
    await act(async () => { buttonWith(form, t('board.projectCreate')).click() })

    // Then the form stays open and states the reason
    expect(form.textContent).toContain('directory does not exist')
  })

  it('operator meets no project row on a deployment that knows no project', () => {
    // Given a deployment that knows no project and may not create one
    const container = render(fakeController({ tasks: [task()] }))

    // When the operator looks at the board header
    // Then the board offers no project control at all
    expect(container.querySelector('[data-dsh-part="project-filter"]')).toBeNull()
  })
})
