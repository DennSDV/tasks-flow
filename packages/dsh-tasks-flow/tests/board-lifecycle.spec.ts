/**
 * The board's lifecycle scenarios: the gates a card passes through and the
 * transitions it makes.
 *
 * Like the key scenarios, these run against the real board inside a sandbox
 * and assert on the card's own state.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { BoardHarness } from './harness/board.ts'
import { TASKS_FLOW_PRESET_ID } from '../src/core/subtask.ts'
import { cleanupAllSandboxes } from './harness/sandbox.ts'

const boards: BoardHarness[] = []

/**
 * A board under test, registered for cleanup.
 * @param options - how the board is set up.
 * @returns the board.
 */
function board(options: ConstructorParameters<typeof BoardHarness>[0] = {}): BoardHarness {
  const instance = new BoardHarness(options)
  boards.push(instance)
  return instance
}

afterEach(() => {
  for (const instance of boards.splice(0)) instance.dispose()
  cleanupAllSandboxes()
})

describe('the life of a card', () => {
  it('operator archives a card and brings it back', () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the operator archives the card and restores it
    instance.apply({ kind: 'archive', taskId: card.id })
    const archived = instance.card(card.id)

    // Then the card is off the board while it is archived
    expect(typeof archived?.archivedAt).toBe('number')

    // And when the operator restores it
    instance.apply({ kind: 'restore', taskId: card.id })

    // Then the card is on the board again
    expect(instance.card(card.id)?.archivedAt).toBeUndefined()
    expect(instance.status(card.id)).toBe('todo')
  })

  it('operator cannot delete a card that still has a subtask', () => {
    // Given a card with a subtask under it
    const instance = board()
    const parent = instance.createCard({ title: 'Ship the release' })
    instance.createCard({ title: 'Write the release notes', parentId: parent.id })

    // When the operator deletes the parent
    // Then the board refuses, because the subtask would be left dangling
    expect(() => instance.apply({ kind: 'delete', taskId: parent.id })).toThrow(/subtasks/)
    expect(instance.card(parent.id)?.title).toBe('Ship the release')
  })

  it('operator cannot run a card whose elevated permission is not confirmed', () => {
    // Given a card that pins a permission above the session default
    const instance = board({ sessionDefaultPermission: 'read-only' })
    const card = instance.createCard({
      title: 'Write the release notes',
      prompt: 'Write the notes',
      permission: 'danger-full-access',
    })

    // When the operator runs the card
    // Then the board refuses until the binding is confirmed
    expect(() => instance.apply({ kind: 'run', taskId: card.id })).toThrow(/confirmation-required/)
    expect(instance.status(card.id)).toBe('todo')
  })

  it('operator runs a card whose elevated permission was confirmed', async () => {
    // Given a card that pins a permission above the session default
    const instance = board({ sessionDefaultPermission: 'read-only' })
    const card = instance.createCard({
      title: 'Write the release notes',
      prompt: 'Write the notes',
      permission: 'danger-full-access',
    })

    // When the operator confirms the binding and runs the card
    instance.apply({ kind: 'confirm-permission', taskId: card.id })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // Then the card runs
    expect(instance.status(card.id)).toBe('running')
    expect(instance.host.prompts).toHaveLength(1)
  })

  it('operator runs a parent card under the dispatcher preset when a subtask is unfinished', async () => {
    // Given a parent card with a subtask that is not done
    const instance = board({ presets: [TASKS_FLOW_PRESET_ID] })
    const parent = instance.createCard({ title: 'Ship the release', prompt: 'Ship it' })
    instance.createCard({ title: 'Write the release notes', parentId: parent.id, prompt: 'Write the notes' })

    // When the operator runs the parent card
    instance.apply({ kind: 'run', taskId: parent.id })
    await instance.settle()

    // Then the run is composed from the board's own dispatcher preset
    expect(instance.host.creates).toHaveLength(1)
    expect(instance.host.creates[0].agentPreset).toBe(TASKS_FLOW_PRESET_ID)
  })

  it('operator reruns a card that failed and gets a second run', async () => {
    // Given a card whose run failed
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()
    await instance.answer(card.id, 'error')

    // When the operator runs the card again
    instance.apply({ kind: 'rerun', taskId: card.id })
    await instance.settle()

    // Then the card has a second run, in a session of its own
    expect(instance.card(card.id)?.executions).toHaveLength(2)
    expect(instance.host.creates).toHaveLength(2)
    expect(instance.status(card.id)).toBe('running')
  })

  it('operator learns the run was aborted when the host interrupts the turn', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the host interrupts the turn
    await instance.answer(card.id, 'aborted')

    // Then the card stays in the running column and the execution names the reason
    expect(instance.status(card.id)).toBe('running')
    expect(instance.card(card.id)?.executions.at(-1)?.error).toContain('aborted')
  })

  it('operator asks the run for a work report when the board can store it', async () => {
    // Given a board whose report tool is registered
    const instance = board({ reportTool: true })
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })

    // When the operator runs the card
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // Then the prompt asks the run to write down what it produced
    expect(instance.host.prompts[0].text).toContain('tasks_flow_report')
  })

  it('operator keeps a card in the todo column when a schedule is still armed', async () => {
    // Given a card with a recurring plan
    const instance = board()
    const card = instance.createCard({
      title: 'Nightly digest',
      prompt: 'Write the digest',
      schedule: { enabled: true, mode: 'cron', cron: '0 3 * * *' },
    })

    // When the operator runs the card and the host completes the turn
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()
    await instance.answer(card.id, 'completed')

    // Then the card waits for its next scheduled run instead of being done
    expect(instance.status(card.id)).toBe('todo')
    expect(instance.card(card.id)?.schedule?.enabled).toBe(true)
  })
})
