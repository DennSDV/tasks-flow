// @vitest-environment jsdom
/**
 * The returns of a card in the operator's own surface.
 *
 * Every return of a card is one folded row: the label of the return and the
 * moment it happened. The comment itself opens on a click, so a card that was
 * returned many times still reads as a short list of returns and not as a wall
 * of text, and pressing the return move again adds a row instead of a second
 * block under the row that is already open.
 */
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TaskDetail } from '../src/client/board/TaskDetail.tsx'
import { formatHostTimestamp } from '../src/client/board/TaskCard.tsx'
import { BoardController, type ControllerDeps } from '../src/core/controller.ts'
import { InMemoryTaskStore } from '../src/core/store.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => { root.unmount() })
  document.body.replaceChildren()
})

/** The clock of the controller: every return gets the next second. */
let clock = 1_700_000_000_000

/** The sessions face the controller reads. */
const sessions = {
  current: () => undefined as string | undefined,
  open: () => {},
  subscribe: () => () => {},
}

/**
 * A controller with one card that ran once: the card waits for nobody, and
 * the operator may still send it back to work with a comment.
 */
function controllerWithCard(): BoardController {
  clock = 1_700_000_000_000
  const store = new InMemoryTaskStore()
  const task = createTask({ title: 'Task A', description: 'body', prompt: 'do it' }, clock, 't1')
  store.save([{ ...task, status: 'done', executions: [{ id: 'e1', sessionId: 's1', startedAt: 1_000, endedAt: 2_000, result: 'succeeded', error: undefined }] }])
  let nextId = 0
  const deps: ControllerDeps = {
    store,
    sessions,
    now: () => { clock += 1_000; return clock },
    uuid: () => { nextId += 1; return `c${nextId}` },
  }
  const controller = new BoardController(deps)
  controller.start()
  return controller
}

/** The card of the board, painted in the panel the operator opens. */
function Panel({ controller }: { controller: BoardController }) {
  const [task, setTask] = useState<TaskRecord | undefined>(() => controller.getSnapshot().tasks[0])
  useEffect(() => controller.subscribe(() => {
    setTask(controller.getSnapshot().tasks.find(item => item.id === 't1'))
  }), [controller])
  if (task === undefined) return null
  return <TaskDetail controller={controller} task={task} />
}

function render(element: JSX.Element): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => { root.render(element) })
  return container
}

/** The folded row of the return with the given number (counted from zero). */
function returnRow(container: HTMLElement, index: number): HTMLButtonElement {
  const rows = container.querySelectorAll<HTMLButtonElement>('[data-dsh-part="card-comments"] li button')
  const row = rows[index]
  if (row === undefined) throw new Error(`no return row ${index}`)
  return row
}

/** The rows of the returns the card carries. */
function returnRows(container: HTMLElement): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-part="card-comments"] li button')]
}

/** Write a comment into the return field of the panel. */
async function writeComment(container: HTMLElement, text: string): Promise<void> {
  const field = container.querySelector<HTMLTextAreaElement>('[data-dsh-part="return-comment"]')
  if (field === null) throw new Error('no comment field')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Press the move that sends the card back to work. */
async function pressReturn(container: HTMLElement): Promise<void> {
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-dsh-part="return-to-work"]')?.click()
  })
}

describe('the returns of a card', () => {
  it('user sending a card back to work finds one folded row that names the return and its moment', async () => {
    // Given a card that ran once and waits for nobody
    const controller = controllerWithCard()
    const container = render(<Panel controller={controller} />)

    // When the user writes a comment and sends the card back to work
    await writeComment(container, 'the widget still has no test')
    await pressReturn(container)

    // Then the card carries the comment, and the panel shows one folded row
    const card = controller.getSnapshot().tasks[0]
    expect(card.comments).toHaveLength(1)
    expect(returnRows(container)).toHaveLength(1)
    expect(returnRow(container, 0).textContent).toContain('Return to work 1')
    expect(returnRow(container, 0).textContent).toContain(formatHostTimestamp(card.comments![0].createdAt))
    // And the comment itself is folded away
    expect(container.textContent).not.toContain('the widget still has no test')
  })

  it('user sending a card back to work again finds a second folded row, numbered in order', async () => {
    // Given a card that was returned to work once
    const controller = controllerWithCard()
    const container = render(<Panel controller={controller} />)
    await writeComment(container, 'the first thing')
    await pressReturn(container)

    // When the user sends it back to work again
    await writeComment(container, 'the second thing')
    await pressReturn(container)

    // Then the card carries both comments, and the panel shows two folded rows
    // numbered in the order the returns happened
    const card = controller.getSnapshot().tasks[0]
    expect(card.comments).toHaveLength(2)
    expect(returnRows(container)).toHaveLength(2)
    expect(returnRow(container, 0).textContent).toContain('Return to work 1')
    expect(returnRow(container, 0).textContent).toContain(formatHostTimestamp(card.comments![0].createdAt))
    expect(returnRow(container, 1).textContent).toContain('Return to work 2')
    expect(returnRow(container, 1).textContent).toContain(formatHostTimestamp(card.comments![1].createdAt))
    // And no comment is unfolded
    expect(container.textContent).not.toContain('the first thing')
    expect(container.textContent).not.toContain('the second thing')
  })

  it('user clicking a folded row opens the comment of that return only', async () => {
    // Given a card that was returned to work twice
    const controller = controllerWithCard()
    const container = render(<Panel controller={controller} />)
    await writeComment(container, 'the first thing')
    await pressReturn(container)
    await writeComment(container, 'the second thing')
    await pressReturn(container)

    // When the user clicks the second row
    await act(async () => { returnRow(container, 1).click() })

    // Then the comment of that return is on the card, and the first one is not
    expect(container.textContent).toContain('the second thing')
    expect(container.textContent).not.toContain('the first thing')
    // And no second block appeared: the other row stays folded
    expect(returnRows(container)).toHaveLength(2)
  })

  it('user clicking a folded row twice folds the comment away again', async () => {
    // Given a card that was returned to work once
    const controller = controllerWithCard()
    const container = render(<Panel controller={controller} />)
    await writeComment(container, 'the first thing')
    await pressReturn(container)

    // When the user clicks the row and clicks it again
    await act(async () => { returnRow(container, 0).click() })
    await act(async () => { returnRow(container, 0).click() })

    // Then the comment is folded away and the row is still the only one
    expect(container.textContent).not.toContain('the first thing')
    expect(returnRows(container)).toHaveLength(1)
  })
})
