// @vitest-environment jsdom
/**
 * The card's skill picker in the operator's own surface: the opened card
 * offers the deployment's skills in a dropdown, and the skills the operator
 * marks are saved on the card right away.
 *
 * The list is the roster the Host serves — the browser never invents a skill —
 * so the test answers the board's own skill-catalog route.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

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

/** The trigger of the skill dropdown, found by its accessible name. */
function skillTrigger(container: HTMLElement): HTMLElement {
  const trigger = container.querySelector<HTMLElement>(`button[aria-haspopup="menu"][aria-label="${t('exec.skills')}"]`)
  if (trigger === null) throw new Error('no skill picker')
  return trigger
}

/** Let the roster read settle: the picker offers what the Host answered. */
async function settleRoster(): Promise<void> {
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

/** Open the skill dropdown and return its choices. */
async function openSkills(container: HTMLElement): Promise<HTMLElement[]> {
  await settleRoster()
  await act(async () => { skillTrigger(container).click() })
  return [...document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')]
}

describe('the skill picker of a card', () => {
  it('user opening a card finds the deployment skills in a dropdown', async () => {
    // Given a card with no skill named
    const container = render(<TaskDetail controller={controllerFake()} task={card()} />)

    // When the user opens the dropdown
    const choices = await openSkills(container)

    // Then the roster of the deployment is offered
    expect(choices.map(choice => choice.textContent)).toEqual(['brainstorming', 'dsh-doc'])
  })

  it('user marking a skill saves it on the card right away', async () => {
    // Given a controller that records the patches
    const updateTask = vi.fn(async () => true)
    const container = render(<TaskDetail controller={controllerFake(updateTask)} task={card()} />)

    // When the user marks the first skill
    const choices = await openSkills(container)
    await act(async () => { choices[0]?.click() })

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
    await act(async () => { choices[0]?.click() })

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
    await act(async () => { choices[1]?.click() })

    // Then the card names no skill
    expect(updateTask).toHaveBeenCalledWith('t1', { skills: null })
  })
})
