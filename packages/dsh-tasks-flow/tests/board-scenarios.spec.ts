/**
 * The board's key scenarios, run against an isolated environment.
 *
 * Every scenario here drives the REAL board (ledger, host service, runner)
 * inside a sandbox that is thrown away afterwards, and reads the verdict from
 * the card itself. The host is scripted: it answers the session calls the way
 * the real host does, so the board's own rules decide the outcome.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { BoardHarness, TestClock } from './harness/board.ts'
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

describe('a card on the board', () => {
  it('operator creates a card and finds it in the todo column', () => {
    // Given a board with no cards
    const instance = board()

    // When the operator creates a card
    const card = instance.createCard({
      title: 'Write the release notes',
      description: 'What changed in this version',
      prompt: 'Write the release notes of the current version',
    })

    // Then the card waits in the todo column
    expect(card.status).toBe('todo')
    expect(card.title).toBe('Write the release notes')
    expect(card.executions).toHaveLength(0)
  })

  it('operator creates a card whose type the position decides', () => {
    // Given a board with no cards
    const instance = board()

    // When the operator creates a root card and a card under it
    const root = instance.createCard({ title: 'Ship the release' })
    const child = instance.createCard({ title: 'Write the release notes', parentId: root.id })

    // Then the root is a feature and the card under it is a task
    expect(root.type).toBe('feature')
    expect(child.type).toBe('task')
    expect(child.parentId).toBe(root.id)
  })

  it('operator runs a card and the host receives the card prompt', async () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({
      title: 'Write the release notes',
      prompt: 'Write the release notes of the current version',
      // A bug is a root card that runs on its own, so it is the kind that
      // carries a run prompt (a feature never does).
      type: 'bug',
    })

    // When the operator runs the card
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // Then the card is running in a session the host created, with the card's own prompt
    expect(instance.status(card.id)).toBe('running')
    expect(instance.host.creates).toHaveLength(1)
    expect(instance.host.creates[0].workspaceId).toBe('workspace-under-test')
    expect(instance.host.prompts).toHaveLength(1)
    expect(instance.host.prompts[0].text).toContain('Write the release notes of the current version')
  })

  it('operator learns the run succeeded when the host completes the turn', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the host completes the turn
    await instance.answer(card.id, 'completed', { text: 'The release notes are written.' })

    // Then the card is done and its execution carries the verdict
    expect(instance.status(card.id)).toBe('done')
    const execution = instance.card(card.id)?.executions.at(-1)
    expect(execution?.result).toBe('succeeded')
    expect(execution?.summary?.text).toContain('The release notes are written.')
  })

  it('operator learns the run failed when the host reports an error', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the host ends the turn with an error
    await instance.answer(card.id, 'error')

    // Then the card stays in the running column and the execution says why
    expect(instance.status(card.id)).toBe('running')
    expect(instance.card(card.id)?.executions.at(-1)?.result).toBe('failed')
    expect(instance.card(card.id)?.executions.at(-1)?.error).toContain('agent turn ended with an error')
  })

  it('operator sees a card wait for the test gate it asked for', async () => {
    // Given a card that asks for an automatic test gate
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'update', taskId: card.id, patch: { needTest: true, needTestMode: 'auto' } })

    // When the host completes the turn
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()
    await instance.answer(card.id, 'completed')

    // Then the card waits in the test column instead of being done
    expect(instance.status(card.id)).toBe('test')
  })

  it('operator sees a card wait for the review gate it asked for', async () => {
    // Given a card that asks for an automatic review gate
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'update', taskId: card.id, patch: { needReview: true, needReviewMode: 'auto' } })

    // When the host completes the turn
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()
    await instance.answer(card.id, 'completed')

    // Then the card waits in the review column instead of being done
    expect(instance.status(card.id)).toBe('review')
  })

  it('operator moves a card between the workflow columns by hand', () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the operator moves the card to the backlog
    instance.apply({ kind: 'move', taskId: card.id, status: 'backlog' })

    // Then the card shows in the column it was moved to
    expect(instance.status(card.id)).toBe('backlog')
  })

  it('operator cannot move a card that is running', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the operator tries to move the card
    // Then the board refuses the move and the card keeps running
    expect(() => instance.apply({ kind: 'move', taskId: card.id, status: 'done' })).toThrow(/running task cannot be moved/)
    expect(instance.status(card.id)).toBe('running')
  })

  it('operator records what a run produced on the card', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the model reports what the run produced
    instance.apply({
      kind: 'report-result',
      taskId: card.id,
      operation: 'record',
      record: {
        resultId: 'result-1',
        summary: 'Wrote the release notes',
        steps: ['Read the changelog', 'Wrote the notes'],
        files: ['docs/release-notes.md'],
        commits: ['abc1234'],
      },
    })

    // Then the card carries that report
    const results = instance.card(card.id)?.runResults ?? []
    expect(results).toHaveLength(1)
    expect(results[0].summary).toBe('Wrote the release notes')
    expect(results[0].steps).toEqual(['Read the changelog', 'Wrote the notes'])
    expect(results[0].commits).toEqual(['abc1234'])
  })

  it('operator sees a due schedule open a run of its own', async () => {
    // Given a card with a one-shot plan for the next minute
    const clock = new TestClock()
    const instance = board({ clock })
    const card = instance.createCard({
      title: 'Nightly digest',
      prompt: 'Write the digest',
      schedule: { enabled: true, mode: 'once', at: clock.now() + 60_000 },
    })

    // When the clock reaches the planned instant and the armed timer fires
    clock.set(clock.now() + 60_000)
    instance.timers.fireTimeout()
    await instance.settle()

    // Then the card is running in the session the schedule opened
    expect(instance.status(card.id)).toBe('running')
    expect(instance.host.prompts).toHaveLength(1)
  })

  it('operator finds the board data only inside the isolated environment', () => {
    // Given a board that wrote a card
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the operator reads the ledger of the sandbox
    const document = JSON.parse(readFileSync(instance.sandbox.ledgerFile, 'utf8')) as { tasks?: Array<{ id: string }> }

    // Then the card is in the sandbox ledger and the sandbox is inside the temp directory
    expect(document.tasks?.map(task => task.id)).toContain(card.id)
    expect(instance.sandbox.ledgerFile.startsWith(instance.sandbox.root)).toBe(true)
    expect(existsSync(instance.sandbox.root)).toBe(true)
  })

  it('operator finds a second board on the same ledger refused', () => {
    // Given a board that holds the lock of its ledger
    const instance = board()
    instance.createCard({ title: 'Write the release notes' })

    // When a second board opens the same ledger directory
    // Then the ledger refuses the second writer instead of corrupting the first
    expect(() => new HostTaskLedger(instance.sandbox.ledgerDir)).toThrow(/already owned by process/)
  })
})
