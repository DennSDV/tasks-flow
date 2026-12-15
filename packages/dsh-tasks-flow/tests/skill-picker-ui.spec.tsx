// @vitest-environment jsdom
/**
 * The card's skill picker in the operator's own surface: the opened card
 * offers the deployment's skills in a dropdown, and the skills the operator
 * marks are saved on the card right away.
 *
 * The list is the roster the Host serves — the browser never invents a skill —
 * so the test answers the board's own skill-catalog route.
 *
 * The picker is a dialog and not a menu: it carries a filter field, every row
 * shows the skill's own short instruction, and the trigger shows the names
 * the card carries instead of a bare count.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'

const globalWithFaces = globalThis as { fetch?: unknown }

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

beforeEach(() => {
  globalWithFaces.fetch = async (url: string): Promise<unknown> => {
    if (url.includes('skill-catalog')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          skills: [
            { name: 'brainstorming', description: 'Think before you build', modelInvocable: true },
            { name: 'dsh-doc', description: 'Facts about DSH', modelInvocable: true },
          ],
        }),
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
})

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function card(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Task A', description: 'desc', prompt: 'do it' }, 0, 't1'),
    type: 'task',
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
    executionOptions: { workspaces: [{ workspaceId: 'w1', title: 'Alpha' }], presets: [], models: [] },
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

/** The trigger of the skill dropdown, found by its accessible name. */
function skillTrigger(container: HTMLElement): HTMLElement {
  const trigger = container.querySelector<HTMLElement>(`button[aria-haspopup="dialog"][aria-label="${t('exec.skills')}"]`)
  if (trigger === null) throw new Error('no skill picker')
  return trigger
}

/** Let the roster read settle: the picker offers what the Host answered. */
async function settleRoster(): Promise<void> {
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

/** Open the skill dropdown and return its rows. */
async function openSkills(container: HTMLElement): Promise<HTMLElement[]> {
  await settleRoster()
  await act(async () => { skillTrigger(container).click() })
  return [...document.body.querySelectorAll<HTMLElement>('[data-dsh-part="skill-row"]')]
}

/** The filter field of the open picker. */
function skillFilter(): HTMLInputElement {
  const field = document.body.querySelector<HTMLInputElement>(`[role="dialog"] input[aria-label="${t('exec.skills.filter')}"]`)
  if (field === null) throw new Error('no skill filter')
  return field
}

/** Write a value into the filter field the way a user would. */
function setFilter(value: string): void {
  const field = skillFilter()
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setter?.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('the skill picker of a card', () => {
  it('user opening a card finds the deployment skills in a dropdown', async () => {
    // Given a card with no skill named
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user opens the dropdown
    const choices = await openSkills(container)

    // Then the roster of the deployment is offered
    expect(choices.map(choice => choice.getAttribute('data-skill-name'))).toEqual(['brainstorming', 'dsh-doc'])
  })

  it('user reading the open picker sees the short instruction of every skill', async () => {
    // Given a card with no skill named
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user opens the dropdown
    const choices = await openSkills(container)

    // Then every row states what the skill is about
    expect(choices[0]?.textContent).toContain('Think before you build')
    expect(choices[1]?.textContent).toContain('Facts about DSH')
  })

  it('user typing in the filter narrows the roster by the name of the skill', async () => {
    // Given a card with no skill named
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)
    await openSkills(container)

    // When the user types a piece of a skill's name
    await act(async () => { setFilter('doc') })

    // Then only the matching skill is left
    const rows = [...document.body.querySelectorAll<HTMLElement>('[data-dsh-part="skill-row"]')]
    expect(rows.map(row => row.getAttribute('data-skill-name'))).toEqual(['dsh-doc'])
  })

  it('user opening a card sees the names of the skills the card carries', async () => {
    // Given a card that names two skills
    const container = render(
      <TaskDetail controller={controllerFake()} task={card({ skills: ['brainstorming', 'dsh-doc'] })} />,
    )
    await settleRoster()

    // When the user reads the closed picker
    // Then the trigger names them instead of counting them
    expect(skillTrigger(container).textContent).toContain('brainstorming')
    expect(skillTrigger(container).textContent).toContain('dsh-doc')
  })

  it('user marking a skill saves it on the card right away', async () => {
    // Given a controller that records the patches
    const updateTask = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake(updateTask)} task={card()} />)

    // When the user marks the first skill
    const choices = await openSkills(container)
    await act(async () => { choices[0]?.querySelector('input')?.click() })

    // Then the card carries the skill
    expect(updateTask).toHaveBeenCalledWith('t1', { skills: ['brainstorming'] })
  })

  it('user marking a skill on a card that already names one replaces the set', async () => {
    // Given a card that already names a skill
    const updateTask = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(updateTask)} task={card({ skills: ['dsh-doc'] })} />,
    )

    // When the user marks another skill
    const choices = await openSkills(container)
    await act(async () => { choices[0]?.querySelector('input')?.click() })

    // Then the card carries both
    expect(updateTask).toHaveBeenCalledWith('t1', { skills: ['dsh-doc', 'brainstorming'] })
  })

  it('user unmarking the last skill clears the set on the card', async () => {
    // Given a card that names one skill
    const updateTask = vi.fn(async () => true)
    const container = render(
      <TaskDetail controller={controllerFake(updateTask)} task={card({ skills: ['dsh-doc'] })} />,
    )

    // When the user unmarks it
    const choices = await openSkills(container)
    await act(async () => { choices[1]?.querySelector('input')?.click() })

    // Then the card names no skill
    expect(updateTask).toHaveBeenCalledWith('t1', { skills: null })
  })
})

describe('the skill picker of the new-card form', () => {
  it('user creating a card names the skills its runs must load', async () => {
    // Given an open new-task modal whose controller records the create payload.
    // The board shows one project, so the dialog opens with it preselected: a
    // root card must name its project before the create goes through.
    const createTaskConfirmed = vi.fn(async (_input: NewTaskInput) => ({ id: 'created' } as TaskRecord))
    const controller = { ...controllerFake(), createTaskConfirmed } as unknown as BoardController
    const container = render(<NewTaskModal controller={controller} defaultWorkspaceId="w1" onClose={vi.fn()} />)
    await settleRoster()

    // A feature is a container and is not run on its own, so the operator
    // names the kind of the card first: a bug is run on its own.
    const kind = container.querySelector<HTMLElement>('[data-dsh-part="new-card-type-choice"][data-type="bug"]')
    if (kind === null) throw new Error('no kind choice in the new-card form')
    await act(async () => { kind.click() })

    // When the user marks a skill in the form's own picker
    const trigger = container.querySelector<HTMLElement>(`button[aria-haspopup="dialog"][aria-label="${t('exec.skills')}"]`)
    if (trigger === null) throw new Error('no skill picker in the new-card form')
    await act(async () => { trigger.click() })
    const row = document.body.querySelector<HTMLElement>('[data-skill-name="brainstorming"]')
    if (row === null) throw new Error('no skill row')
    await act(async () => { row.querySelector('input')?.click() })

    // Then the trigger names the chosen skill
    expect(trigger.textContent).toContain('brainstorming')

    // And the created card carries it
    const form = container.querySelector('form')
    if (form === null) throw new Error('no modal form')
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    const payload = createTaskConfirmed.mock.calls[0]![0]
    expect(payload.skills).toEqual(['brainstorming'])
  })
})
