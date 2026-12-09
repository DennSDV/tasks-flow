// @vitest-environment jsdom
/**
 * The related-cards block in the Web GUI: a task card and a bug card carry
 * the block instead of a subtask block, the picker links an existing card, and
 * the block itself only ever reads and unlinks.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkRelatedModal } from '../src/client/board/LinkRelatedModal.tsx'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { t } from '../src/client/locales.ts'
import type { BoardController, ControllerSnapshot } from '../src/core/controller.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW, id), ...overrides }
}

interface FakeController {
  controller: BoardController
  /** Every related-link write the surface performed, in order. */
  related: Array<{ id: string; relatedTaskId: string; linked: boolean }>
}

function fakeController(tasks: TaskRecord[]): FakeController {
  const state: ControllerSnapshot = {
    tasks,
    boardOpen: true,
    archiveView: false,
    selectedTaskId: undefined,
    executionOptions: { workspaces: [], presets: [], models: [{ id: 'p/m', name: 'p/m' }] },
    pendingTaskIds: [],
    host: {
      revision: 1,
      scheduler: { timeZone: 'UTC' },
      power: { platform: 'linux', phase: 'unsupported', enabled: false, holder: 'tasks-flow', runningTasks: 0, pendingLaunches: 0, armedSchedules: 0, sessionStateKnown: true },
      sessionDefaultPermission: 'read-only',
    },
  }
  const related: FakeController['related'] = []
  const controller = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    isHostBacked: () => true,
    openTask: () => {},
    closeTask: () => {},
    closeBoard: () => {},
    toggleArchiveView: () => {},
    moveTask: () => {},
    reorderTask: () => {},
    rerunTask: async () => {},
    archiveTask: () => false,
    restoreTask: () => false,
    deleteTask: () => {},
    updateTask: async () => true,
    setSchedule: () => true,
    retryHostSync: async () => true,
    confirmPermission: async () => true,
    setParent: async () => true,
    setRelated: async (id: string, relatedTaskId: string, linked: boolean) => { related.push({ id, relatedTaskId, linked }); return true },
    createTaskConfirmed: async () => ({ id: 'created' }) as TaskRecord,
  } as unknown as BoardController
  return { controller, related }
}

function render(element: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(candidate => candidate.textContent === label)
  if (found === undefined) throw new Error('no button labelled ' + label)
  return found as HTMLButtonElement
}

function click(container: HTMLElement, label: string): void {
  act(() => { button(container, label).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('the related-cards block of a leaf card', () => {
  it('operator opening a task card sees the related block and no subtask block', () => {
    // Given a task card on the board
    const leaf = task('leaf', { type: 'task', parentId: 'feature' })
    const { controller } = fakeController([leaf])

    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={leaf} />)

    // Then the related block is there and the subtask block is not
    expect(container.querySelector('[data-dsh-part="related"]')?.textContent).toContain(t('detail.related'))
    expect(container.querySelector('[data-dsh-part="subtasks"]')).toBeNull()
  })

  it('operator opening a bug card sees the related block too', () => {
    // Given a bug card on the board
    const bug = task('bug', { type: 'bug' })
    const { controller } = fakeController([bug])

    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={bug} />)

    // Then the related block is there and no subtask block is
    expect(container.querySelector('[data-dsh-part="related"]')?.textContent).toContain(t('detail.related'))
    expect(container.querySelector('[data-dsh-part="subtasks"]')).toBeNull()
  })

  it('operator reading the related block sees that the link is informational only', () => {
    // Given a task card on the board
    const leaf = task('leaf', { type: 'task' })
    const { controller } = fakeController([leaf])

    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={leaf} />)

    // Then the block says the link carries context and grants no power
    const section = container.querySelector('[data-dsh-part="related"]')
    expect(section?.textContent).toContain(t('detail.related.note'))
  })

  it('operator reading a card with no related card sees that there is none', () => {
    // Given a task card that names no other card
    const leaf = task('leaf', { type: 'task' })
    const { controller } = fakeController([leaf])

    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={leaf} />)

    // Then the block says there is none
    const section = container.querySelector('[data-dsh-part="related"]')
    expect(section?.textContent).toContain(t('detail.related.empty'))
  })

  it('operator reading the linked cards sees them listed with their column', () => {
    // Given a task card that names another card
    const leaf = task('leaf', { type: 'task', relatedTaskIds: ['other'] })
    const other = task('other', { status: 'done' })
    const { controller } = fakeController([leaf, other])

    // When the operator opens the card
    const container = render(<TaskDetail controller={controller} task={leaf} />)

    // Then the linked card is named with its column
    const section = container.querySelector('[data-dsh-part="related"]')
    expect(section?.textContent).toContain('other')
    expect(section?.querySelector('[data-status="done"]')?.textContent).toBe(t('board.status.done'))
  })

  it('operator taking a link back sees the controller asked to drop exactly that link', () => {
    // Given a task card that names another card
    const leaf = task('leaf', { type: 'task', relatedTaskIds: ['other'] })
    const other = task('other')
    const { controller, related } = fakeController([leaf, other])

    // When the operator takes the link back
    const container = render(<TaskDetail controller={controller} task={leaf} />)
    click(container, t('detail.related.unlink'))

    // Then the controller is asked to unlink that exact pair
    expect(related).toEqual([{ id: 'leaf', relatedTaskId: 'other', linked: false }])
  })
})

describe('the related-card picker', () => {
  it('operator opening the picker sees every other card of the ticked kinds', () => {
    // Given a task card and two other task cards
    const leaf = task('leaf', { type: 'task' })
    const first = task('first', { type: 'task' })
    const second = task('second', { type: 'task' })
    const { controller } = fakeController([leaf, first, second])

    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)

    // Then both other task cards are offered and the card itself is not
    expect(container.textContent).toContain('first')
    expect(container.textContent).toContain('second')
    expect(container.textContent).not.toContain('leaf')
  })

  it('operator opening the picker sees no card that is already linked', () => {
    // Given a task card that already names one other card
    const leaf = task('leaf', { type: 'task', relatedTaskIds: ['first'] })
    const first = task('first', { type: 'task' })
    const second = task('second', { type: 'task' })
    const { controller } = fakeController([leaf, first, second])

    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)

    // Then the linked card is not offered again and the other one is
    expect(container.textContent).not.toContain('first')
    expect(container.textContent).toContain('second')
  })

  it('operator picking a card sees the link written through the controller', () => {
    // Given a task card and another card
    const leaf = task('leaf', { type: 'task' })
    const other = task('other', { type: 'task' })
    const { controller, related } = fakeController([leaf, other])

    // When the operator picks the other card
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)
    click(container, t('link.related.confirm'))

    // Then the controller is asked to link that exact pair
    expect(related).toEqual([{ id: 'leaf', relatedTaskId: 'other', linked: true }])
  })

  it('operator reading the picker sees that the link is informational', () => {
    // Given a task card
    const leaf = task('leaf', { type: 'task' })
    const { controller } = fakeController([leaf])

    // When the operator opens the picker
    const container = render(<LinkRelatedModal controller={controller} card={leaf} onClose={() => {}} />)

    // Then the hint says the linked card is context only
    expect(container.textContent).toContain(t('link.related.hint'))
  })
})
