// @vitest-environment jsdom
/**
 * The run-prompt rule of a card kind: a feature carries no run prompt.
 *
 * A feature is a container: it is not run on its own, it only runs the tasks
 * inside it. So the create form does not offer the field for it, the edit form
 * neither shows nor saves it, the detail view has no run-prompt block for it,
 * and the Host drops a prompt a caller sent for one.
 *
 * A bug and a task are run on their own, so they keep the field everywhere.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewTaskModal } from '../src/client/board/NewTaskModal.tsx'
import { EditTaskModal } from '../src/client/board/EditTaskModal.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import type { TaskUpdatePatch } from '../src/core/use-cases/task-update.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const ledgerRoots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
  for (const dir of ledgerRoots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const NOW = 1_700_000_000_000

/** The run-prompt field of a form, or null when the form does not offer one. */
function promptField(container: HTMLElement): HTMLTextAreaElement | null {
  return container.querySelector(`textarea[placeholder="${t('new.promptPlaceholder')}"]`)
}

/** A card of the given kind. */
function cardOf(type: 'feature' | 'bug' | 'task', overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({ title: 'Card', description: 'body', prompt: 'do the thing', type }, NOW, 'card-1'),
    ...overrides,
  }
}

/** The controller face the forms and the detail view read. */
function controllerFor(tasks: readonly TaskRecord[]): { controller: BoardController; updateTask: ReturnType<typeof vi.fn> } {
  const updateTask = vi.fn(async () => true)
  const snapshot: ControllerSnapshot = {
    tasks: [...tasks],
    boardOpen: true,
    archiveView: false,
    selectedTaskId: tasks[0]?.id,
    executionOptions: { workspaces: [], presets: [], models: [] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    closeTask: vi.fn(),
    retryHostSync: vi.fn(async () => true),
    openSession: vi.fn(),
    confirmPermission: vi.fn(async () => true),
    createTaskConfirmed: vi.fn(),
    updateTask,
    moveTask: vi.fn(),
    deleteTask: vi.fn(),
    archiveTask: vi.fn(),
    restoreTask: vi.fn(),
    rerunTask: vi.fn(async () => {}),
    setSchedule: vi.fn(() => true),
    setParent: vi.fn(async () => true),
    openTask: vi.fn(),
    dispatchExtension: vi.fn(async () => true),
    isHostBacked: () => false,
  } as unknown as BoardController
  return { controller, updateTask }
}

/** Render one surface into a fresh container. */
function render(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(node) })
  return container
}

/** Pick the kind of the card the create dialog is about to make. */
function chooseCardType(container: HTMLElement, type: 'feature' | 'bug'): void {
  const choice = container.querySelector(`[data-dsh-part="new-card-type-choice"][data-type="${type}"]`)
  if (choice === null) throw new Error(`no card type choice for ${type}`)
  act(() => { choice.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** A fresh ledger directory. */
function ledgerDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-run-prompt-'))
  ledgerRoots.push(dir)
  return dir
}

describe('the run prompt of a feature', () => {
  it('the create form does not offer the field for a feature and offers it for a bug', () => {
    // Given an open new-task dialog
    const { controller } = controllerFor([])
    const container = render(<NewTaskModal controller={controller} onClose={() => undefined} />)

    // Then the default kind (a feature) has no run-prompt field
    expect(promptField(container)).toBeNull()

    // And when the operator picks a bug, the field appears
    chooseCardType(container, 'bug')
    expect(promptField(container)).not.toBeNull()
  })

  it('the create form of a subtask offers the field, because a task runs on its own', () => {
    // Given an open new-task dialog for a card under a feature
    const { controller } = controllerFor([])
    const container = render(
      <NewTaskModal controller={controller} onClose={() => undefined} parentTask={cardOf('feature')} />,
    )

    // Then the run-prompt field is there
    expect(promptField(container)).not.toBeNull()
  })

  it('the create payload of a feature carries no run prompt', async () => {
    // Given an open new-task dialog whose card is a feature
    const { controller } = controllerFor([])
    const createTaskConfirmed = vi.fn(async (_input: Record<string, unknown>) => cardOf('feature'))
    const withCreate = { ...(controller as unknown as Record<string, unknown>), createTaskConfirmed } as unknown as BoardController
    const container = render(<NewTaskModal controller={withCreate} onClose={() => undefined} />)

    // When the operator submits the form
    const form = container.querySelector('form')!
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the payload names the kind and carries no prompt
    const payload = createTaskConfirmed.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.type).toBe('feature')
    expect(payload.prompt).toBe('')
  })

  it('the edit form of a feature shows no run-prompt field and saves no prompt', async () => {
    // Given a feature card
    const task = cardOf('feature')
    const { controller, updateTask } = controllerFor([task])

    // When the operator opens the edit form and saves a title
    const container = render(<EditTaskModal controller={controller} task={task} onClose={() => undefined} />)
    expect(promptField(container)).toBeNull()
    const form = container.querySelector('form')!
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the patch names no run prompt
    expect(updateTask).toHaveBeenCalledOnce()
    const patch = updateTask.mock.calls[0]![1] as TaskUpdatePatch
    expect(patch).not.toHaveProperty('prompt')
  })

  it('the edit form of a bug shows the run-prompt field and saves the prompt', async () => {
    // Given a bug card
    const task = cardOf('bug')
    const { controller, updateTask } = controllerFor([task])

    // When the operator opens the edit form and saves it
    const container = render(<EditTaskModal controller={controller} task={task} onClose={() => undefined} />)
    expect(promptField(container)).not.toBeNull()
    const form = container.querySelector('form')!
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the patch carries the prompt
    const patch = updateTask.mock.calls[0]![1] as TaskUpdatePatch
    expect(patch.prompt).toBe('do the thing')
  })

  it('the detail view of a feature has no run-prompt block', () => {
    // Given a feature card
    const { controller } = controllerFor([cardOf('feature')])

    // When the detail panel renders
    const container = render(<TaskDetail controller={controller} task={cardOf('feature')} />)

    // Then the panel states no run prompt
    expect(container.textContent).not.toContain(t('detail.prompt'))
    expect(container.textContent).not.toContain('do the thing')
  })

  it('the detail view of a bug shows the run-prompt block', () => {
    // Given a bug card
    const task = cardOf('bug')
    const { controller } = controllerFor([task])

    // When the detail panel renders
    const container = render(<TaskDetail controller={controller} task={task} />)

    // Then the panel states the card's run prompt
    expect(container.textContent).toContain(t('detail.prompt'))
    expect(container.textContent).toContain('do the thing')
  })
})

describe('the Host paths of the run prompt', () => {
  it('the create path drops the prompt of a feature and keeps the one of a bug', () => {
    // When a caller creates a feature and a bug with the same prompt
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'do it', type: 'feature' }, NOW, 'id-f')
    const bug = applyCreateTask([], { title: 'b', description: '', prompt: 'do it', type: 'bug' }, NOW, 'id-b')

    // Then only the bug keeps it
    expect(feature.task?.prompt).toBe('')
    expect(bug.task?.prompt).toBe('do it')
  })

  it('the update path drops the prompt of a feature and keeps the one of a bug', () => {
    // Given a feature and a bug
    const feature = cardOf('feature')
    const bug = cardOf('bug')

    // When a caller edits the prompt of each
    const editedFeature = applyUpdateTask([feature], feature.id, { prompt: 'new text' }, NOW + 1)
    const editedBug = applyUpdateTask([bug], bug.id, { prompt: 'new text' }, NOW + 1)

    // Then only the bug keeps it
    expect(editedFeature[0].prompt).toBe('')
    expect(editedBug[0].prompt).toBe('new text')
  })

  it('the update path of a feature accepts the other content fields', () => {
    // Given a feature
    const feature = cardOf('feature')

    // When a caller edits its title and description
    const edited = applyUpdateTask([feature], feature.id, { title: 'New title', description: 'New body' }, NOW + 1)

    // Then the card keeps the edit
    expect(edited[0].title).toBe('New title')
    expect(edited[0].description).toBe('New body')
  })

  it('an imported root card loses its stored run prompt, because it is a feature', () => {
    // Given a ledger and an imported root card that carries a run prompt
    const dir = ledgerDir()
    const ledger = new HostTaskLedger(dir, () => NOW)
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'browser',
      tasks: [{ ...cardOf('feature', { id: 'imported-feature' }), parentId: undefined }],
    })

    // Then the imported feature carries no run prompt
    expect(ledger.state().tasks.find(task => task.id === 'imported-feature')?.prompt).toBe('')
    ledger.dispose()
  })

  it('an imported card that names itself a bug keeps its run prompt', () => {
    // Given a ledger and an imported root card of the bug kind
    const dir = ledgerDir()
    const ledger = new HostTaskLedger(dir, () => NOW)
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'browser',
      tasks: [{ ...cardOf('bug', { id: 'imported-bug' }), parentId: undefined }],
    })

    // Then the bug keeps its run prompt
    expect(ledger.state().tasks.find(task => task.id === 'imported-bug')?.prompt).toBe('do the thing')
    ledger.dispose()
  })

  it('a stored feature run prompt is cleared when the ledger is loaded again', () => {
    // Given a ledger that holds a feature with a run prompt written into it
    const dir = ledgerDir()
    const ledger = new HostTaskLedger(dir, () => NOW)
    ledger.saveTaskRecord({ ...cardOf('feature', { id: 'stored-feature' }), prompt: 'written by an older version' })
    ledger.dispose()

    // When the ledger is opened again
    const reloaded = new HostTaskLedger(dir, () => NOW + 1_000)

    // Then the feature carries no run prompt
    expect(reloaded.state().tasks.find(task => task.id === 'stored-feature')?.prompt).toBe('')
    reloaded.dispose()
  })
})
