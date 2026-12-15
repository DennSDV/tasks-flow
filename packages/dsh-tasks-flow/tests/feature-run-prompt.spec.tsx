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
function cardOf(type: 'feature' | 'bug' | 'task' | 'research', overrides: Partial<TaskRecord> = {}): TaskRecord {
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
    // The deployment shows exactly one project, so the board prefills it into
    // the create dialog: a card has to name its project (core/card-project.ts).
    executionOptions: { workspaces: [{ workspaceId: 'ws-1', title: 'Project one' }], presets: [], models: [] },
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
function chooseCardType(container: HTMLElement, type: 'feature' | 'bug' | 'research'): void {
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
  it('operator opening the create form sees no run-prompt field for a feature and one for a bug', () => {
    // Given an open new-task dialog
    const { controller } = controllerFor([])
    const container = render(<NewTaskModal controller={controller} defaultWorkspaceId="ws-1" onClose={() => undefined} />)

    // Then the default kind (a feature) has no run-prompt field
    expect(promptField(container)).toBeNull()

    // When the operator picks a bug, the field appears
    chooseCardType(container, 'bug')
    expect(promptField(container)?.tagName).toBe('TEXTAREA')
  })

  it('operator opening the create form of a subtask sees the run-prompt field', () => {
    // Given an open new-task dialog for a card under a feature. The feature
    // names the project its tasks work in, and it sits on the board the dialog
    // reads (core/card-project.ts).
    const parent = cardOf('feature', { workspaceId: 'ws-1' })
    const { controller } = controllerFor([parent])
    const container = render(
      <NewTaskModal controller={controller} onClose={() => undefined} parentTask={parent} />,
    )

    // When the dialog is rendered
    // Then the run-prompt field is there, because a task runs on its own
    expect(promptField(container)?.tagName).toBe('TEXTAREA')
  })

  it('operator submitting the create form of a feature sends no run prompt', async () => {
    // Given an open new-task dialog whose card is a feature
    const { controller } = controllerFor([])
    const createTaskConfirmed = vi.fn(async (_input: Record<string, unknown>) => cardOf('feature'))
    const withCreate = { ...(controller as unknown as Record<string, unknown>), createTaskConfirmed } as unknown as BoardController
    const container = render(<NewTaskModal controller={withCreate} defaultWorkspaceId="ws-1" onClose={() => undefined} />)

    // When the operator submits the form
    const form = container.querySelector('form')!
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the payload names the kind and carries no prompt
    const payload = createTaskConfirmed.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.type).toBe('feature')
    expect(payload.prompt).toBe('')
  })

  it('operator editing a feature sees no run-prompt field and saves no prompt', async () => {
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

  it('operator editing a bug sees the run-prompt field and saves the prompt', async () => {
    // Given a bug card
    const task = cardOf('bug')
    const { controller, updateTask } = controllerFor([task])

    // When the operator opens the edit form and saves it
    const container = render(<EditTaskModal controller={controller} task={task} onClose={() => undefined} />)
    expect(promptField(container)?.tagName).toBe('TEXTAREA')
    const form = container.querySelector('form')!
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

    // Then the patch carries the prompt
    const patch = updateTask.mock.calls[0]![1] as TaskUpdatePatch
    expect(patch.prompt).toBe('do the thing')
  })

  it('operator opening a feature sees no run-prompt block', () => {
    // Given a feature card
    const { controller } = controllerFor([cardOf('feature')])

    // When the detail panel renders
    const container = render(<TaskDetail controller={controller} task={cardOf('feature')} />)

    // Then the panel states no run prompt
    expect(container.textContent).not.toContain(t('detail.prompt'))
    expect(container.textContent).not.toContain('do the thing')
  })

  it('operator opening a bug sees the run-prompt block', () => {
    // Given a bug card
    const task = cardOf('bug')
    const { controller } = controllerFor([task])

    // When the detail panel renders
    const container = render(<TaskDetail controller={controller} task={task} />)

    // Then the panel states the card's run prompt
    expect(container.textContent).toContain(t('detail.prompt'))
    expect(container.textContent).toContain('do the thing')
  })

  it('operator opening the create form sees the run-prompt field for a research card', () => {
    // Given an open new-task dialog
    const { controller } = controllerFor([])
    const container = render(<NewTaskModal controller={controller} defaultWorkspaceId="ws-1" onClose={() => undefined} />)

    // When the operator picks a research card
    chooseCardType(container, 'research')

    // Then the field is there: a research card is a question to the project,
    // and the question is what the run reads
    expect(promptField(container)?.tagName).toBe('TEXTAREA')
  })

  it('operator opening a research card sees the run-prompt block', () => {
    // Given a research card
    const task = cardOf('research')
    const { controller } = controllerFor([task])

    // When the detail panel renders
    const container = render(<TaskDetail controller={controller} task={task} />)

    // Then the panel states the card's run prompt
    expect(container.textContent).toContain(t('detail.prompt'))
    expect(container.textContent).toContain('do the thing')
  })
})

describe('the Host paths of the run prompt', () => {
  it('operator creating a feature and a bug sees only the bug keep its prompt', () => {
    // Given a caller that creates a feature and a bug with the same prompt
    // When the two cards are created
    const feature = applyCreateTask([], { workspaceId: 'ws-1', title: 'f', description: '', prompt: 'do it', type: 'feature' }, NOW, 'id-f')
    const bug = applyCreateTask([], { workspaceId: 'ws-1', title: 'b', description: '', prompt: 'do it', type: 'bug' }, NOW, 'id-b')

    // Then only the bug keeps it
    expect(feature.task?.prompt).toBe('')
    expect(bug.task?.prompt).toBe('do it')
  })

  it('operator creating a research card sees it keep its prompt', () => {
    // Given a caller that creates a research card with a prompt
    // When the card is created
    const research = applyCreateTask(
      [],
      { workspaceId: 'ws-1', title: 'r', description: '', prompt: 'do it', type: 'research', expectedResult: 'the answer names the file' },
      NOW,
      'id-r',
    )

    // Then the card keeps its prompt: it runs on its own, like a bug
    expect(research.task?.prompt).toBe('do it')
  })

  it('operator editing the prompt of a feature and a bug sees only the bug keep it', () => {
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

  it('operator editing the other content of a feature sees the edit kept', () => {
    // Given a feature
    const feature = cardOf('feature')

    // When a caller edits its title and description
    const edited = applyUpdateTask([feature], feature.id, { title: 'New title', description: 'New body' }, NOW + 1)

    // Then the card keeps the edit
    expect(edited[0].title).toBe('New title')
    expect(edited[0].description).toBe('New body')
  })

  it('operator importing a root card sees its stored run prompt dropped', () => {
    // Given a ledger and an imported root card that carries a run prompt
    const dir = ledgerDir()
    const ledger = new HostTaskLedger(dir, () => NOW)

    // When the card is imported
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'browser',
      tasks: [{ ...cardOf('feature', { id: 'imported-feature' }), parentId: undefined }],
    })

    // Then the imported feature carries no run prompt
    expect(ledger.state().tasks.find(task => task.id === 'imported-feature')?.prompt).toBe('')
    ledger.dispose()
  })

  it('operator importing a card that names itself a bug sees its run prompt kept', () => {
    // Given a ledger and an imported root card of the bug kind
    const dir = ledgerDir()
    const ledger = new HostTaskLedger(dir, () => NOW)

    // When the card is imported
    ledger.applyRequest('import', {
      kind: 'import',
      sourceId: 'browser',
      tasks: [{ ...cardOf('bug', { id: 'imported-bug' }), parentId: undefined }],
    })

    // Then the bug keeps its run prompt
    expect(ledger.state().tasks.find(task => task.id === 'imported-bug')?.prompt).toBe('do the thing')
    ledger.dispose()
  })

  it('operator reopening the ledger sees a stored feature run prompt cleared', () => {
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
