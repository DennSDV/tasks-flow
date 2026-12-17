/**
 * The board as the model sees it: the nine agent tools, driven against the
 * same isolated board the operator scenarios use.
 *
 * The tools are the model's only way to touch the board, so a scenario here
 * asserts two things at once: what the tool answered the model, and what the
 * board really did afterwards. A tool that answered "ok" while the board
 * changed nothing would pass a tool-only test and fail here.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildTasksFlowTools, TASKS_FLOW_TOOL_NAMES } from '../src/host/agent-tools.ts'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { BoardHarness } from './harness/board.ts'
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

/**
 * One of the board's model tools.
 * @param instance - the board the tool runs against.
 * @param name - the tool's name.
 * @returns the tool definition.
 */
function tool(instance: BoardHarness, name: string): ToolDefinition {
  const found = buildTasksFlowTools(instance.service).find(candidate => candidate.name === name)
  if (found === undefined) throw new Error('the board does not register ' + name)
  return found
}

/**
 * Run one tool call and read its answer.
 * @param instance - the board the tool runs against.
 * @param name - the tool's name.
 * @param args - the call's arguments.
 * @returns the tool's answer, as the model receives it.
 */
async function call(instance: BoardHarness, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const answer = await tool(instance, name).execute(args, { agent: { session: { id: 'session-under-test' } } } as never)
  return answer as Record<string, unknown>
}

describe('the board as the model sees it', () => {
  it('operator finds every model tool registered', () => {
    // Given a board under test
    const instance = board()

    // When the model asks which tools the board offers
    const names = buildTasksFlowTools(instance.service).map(candidate => candidate.name)

    // Then the nine board tools are there
    expect(names).toEqual([...TASKS_FLOW_TOOL_NAMES])
  })

  it('user creates a card and the board holds it', async () => {
    // Given a board with no cards
    const instance = board()

    // When the model creates a card
    const answer = await call(instance, 'tasks_flow_create', {
      workspaceId: 'ws-1',
      title: 'Write the release notes',
      description: 'What changed in this version',
      prompt: 'Write the release notes of the current version',
    })

    // Then the answer names the card and the board really holds it
    const task = answer.task as { id: string; status: string }
    expect(answer.ok).toBe(true)
    expect(instance.card(task.id)?.title).toBe('Write the release notes')
    expect(instance.status(task.id)).toBe('todo')
  })

  it('user lists the cards of its board', async () => {
    // Given a board with one card
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the model lists the board
    const answer = await call(instance, 'tasks_flow_list', {})

    // Then the card is in the answer and the answer names the board it read
    const tasks = answer.tasks as Array<{ id: string }>
    expect(tasks.map(entry => entry.id)).toContain(card.id)
    expect((answer.board as { board: string }).board).toBe('Tasks Flow')
  })

  it('user reads a card it does not know by name', async () => {
    // Given a board with no such card
    const instance = board()

    // When the model asks for a card from another board
    const answer = await call(instance, 'tasks_flow_get', { taskId: 'card-from-another-board' })

    // Then the refusal names the board, so the model does not create a copy
    expect(answer.ok).toBe(false)
    expect(String(answer.message)).toContain('Tasks Flow board')
  })

  it('user creates a research card and the board holds it', async () => {
    // Given a board with no cards
    const instance = board()

    // When the model creates a research card with an expected result
    const answer = await call(instance, 'tasks_flow_create', {
      workspaceId: 'ws-1',
      title: 'How does the cache work',
      description: 'Where is it filled',
      prompt: 'Read the code and answer',
      type: 'research',
      expectedResult: 'the answer names the file and the line',
    })

    // Then the answer names the card and the board really holds a research
    // card that asks for its report
    const task = answer.task as { id: string }
    expect(answer.ok).toBe(true)
    expect(instance.card(task.id)?.type).toBe('research')
    expect(instance.card(task.id)?.reportResults).toBe(true)
  })

  it('user cannot create a research card without an expected result', async () => {
    // Given a board with no cards
    const instance = board()

    // When the model creates a research card that states no expected result
    const answer = await call(instance, 'tasks_flow_create', {
      workspaceId: 'ws-1',
      title: 'How does the cache work',
      description: 'Where is it filled',
      prompt: 'Read the code and answer',
      type: 'research',
    })

    // Then the create is refused: a research card is a question, and without
    // the question there is nothing to create
    expect(answer.ok).toBe(false)
    expect(String(answer.message)).toContain('expected result')
  })

  it('user creates an experiment card and the board holds it', async () => {
    // Given a board with no cards
    const instance = board()

    // When the model creates an experiment card with an expected result
    const answer = await call(instance, 'tasks_flow_create', {
      workspaceId: 'ws-1',
      title: 'What if the cache were keyed by route',
      description: 'Try it out in a checkout of its own',
      prompt: 'Change the cache key and measure',
      type: 'experiment',
      expectedResult: 'the numbers say whether it is faster',
    })

    // Then the board really holds an experiment card
    const task = answer.task as { id: string }
    expect(answer.ok).toBe(true)
    expect(instance.card(task.id)?.type).toBe('experiment')
  })

  it('user reads a card and sees the kind it really has', async () => {
    // Given a board with a research card
    const instance = board()
    const card = instance.createCard({
      title: 'How does the cache work',
      prompt: 'Read the code and answer',
      type: 'research',
      expectedResult: 'the answer names the file and the line',
    })

    // When the model reads that card
    const answer = await call(instance, 'tasks_flow_get', { taskId: card.id })

    // Then the answer carries the kind of the card, not a kind it never had
    const task = answer.task as { type?: string }
    expect(task.type).toBe('research')
  })

  it('user reads a card and sees the expected result it carries', async () => {
    // Given a board with a card that states what a correct outcome looks like
    const instance = board()
    const card = instance.createCard({
      title: 'How does the cache work',
      prompt: 'Read the code and answer',
      expectedResult: 'the answer names the file and the line',
    })

    // When the model reads that card
    const answer = await call(instance, 'tasks_flow_get', { taskId: card.id })

    // Then the card render carries the expectation: the model reads it from the
    // card, not from a separate block in the run prompt
    const task = answer.task as { expectedResult?: string }
    expect(task.expectedResult).toBe('the answer names the file and the line')
  })

  it('user reads a card of a kind this build does not know and sees it named instead of a feature', async () => {
    // Given a board with a card of a kind this build does not know
    const instance = board()
    const unknown = { ...createTask({ title: 'The epic', description: '', prompt: 'p' }, 1_700_000_000_000, 'epic'), type: 'epic' } as unknown as TaskRecord
    instance.apply({ kind: 'import', sourceId: 'browser', tasks: [unknown] })

    // When the model reads that card
    const answer = await call(instance, 'tasks_flow_get', { taskId: 'epic' })

    // Then the kind it claims is named and never degraded into a feature
    const task = answer.task as { type?: string; unknownType?: string }
    expect(task.unknownType).toBe('epic')
    expect(task.type).not.toBe('feature')
  })

  it('user reads the create tool and sees what the new kinds are for', () => {
    // Given the board's create tool
    const instance = board()

    // When the model reads what the kind parameter offers
    const schema = tool(instance, 'tasks_flow_create').parameters as {
      properties?: Record<string, { enum?: string[]; description?: string }>
    }
    const kind = schema.properties?.type

    // Then every kind is offered - the root kinds and the kinds a feature
    // owns - and the difference is spelled out
    expect(kind?.enum).toEqual(['feature', 'task', 'bug', 'research', 'experiment'])
    expect(kind?.description).toContain('figure out how it works')
    expect(kind?.description).toContain('test the hypothesis')
    expect(kind?.description).toContain('a card of that feature')
  })

  it('user moves a card between the columns', async () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the model moves the card to the backlog
    const answer = await call(instance, 'tasks_flow_manage', { taskId: card.id, action: 'move-backlog' })

    // Then the answer is a success and the board moved the card
    expect(answer.ok).toBe(true)
    expect(instance.status(card.id)).toBe('backlog')
  })

  it('user cannot move a card that is running', async () => {
    // Given a card running in a session
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // When the model moves the card
    const answer = await call(instance, 'tasks_flow_manage', { taskId: card.id, action: 'move-done' })

    // Then the answer is a refusal and the card keeps running
    expect(answer.ok).toBe(false)
    expect(instance.status(card.id)).toBe('running')
  })

  it('user records what a run produced on the card', async () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes' })

    // When the model writes down the result
    const answer = await call(instance, 'tasks_flow_report', {
      taskId: card.id,
      action: 'record',
      summary: 'Wrote the release notes',
      steps: ['Read the changelog'],
    })

    // Then the answer is a success and the card carries the report
    expect(answer.ok).toBe(true)
    const results = instance.card(card.id)?.runResults ?? []
    expect(results).toHaveLength(1)
    expect(results[0].summary).toBe('Wrote the release notes')
  })

  it('user runs a card and the board opens the session', async () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })

    // When the model asks for the run
    const answer = await call(instance, 'tasks_flow_run', { taskId: card.id })
    await instance.settle()

    // Then the answer is a success and the host received the prompt
    expect(answer.ok).toBe(true)
    expect(instance.host.prompts).toHaveLength(1)
    expect(instance.status(card.id)).toBe('running')
  })

  it('user attaches a card under a parent and the board retypes it', async () => {
    // Given a root card and another card
    const instance = board()
    const parent = instance.createCard({ title: 'Ship the release' })
    const child = instance.createCard({ title: 'Write the release notes' })

    // When the model attaches the second card under the first
    const answer = await call(instance, 'tasks_flow_set_parent', { taskId: child.id, parentId: parent.id })

    // Then the answer is a success and the card is a task under the parent
    expect(answer.ok).toBe(true)
    expect(instance.card(child.id)?.parentId).toBe(parent.id)
    expect(instance.card(child.id)?.type).toBe('task')
  })

  it('user creates a research card under a feature and the board keeps its kind', async () => {
    // Given a board with one feature
    const instance = board()
    const feature = instance.createCard({ title: 'Ship the release' })

    // When the model creates a research card under that feature
    const answer = await call(instance, 'tasks_flow_create', {
      workspaceId: 'ws-1',
      parentId: feature.id,
      title: 'How does the release script work',
      description: 'Where it collects the version',
      prompt: 'Read the code and answer',
      type: 'research',
      expectedResult: 'the answer names the file and the line',
    })

    // Then the card is a research card of that feature: the kind the model
    // named is the kind the card keeps
    const task = answer.task as { id: string }
    expect(answer.ok).toBe(true)
    expect(instance.card(task.id)?.type).toBe('research')
    expect(instance.card(task.id)?.parentId).toBe(feature.id)
  })

  it('user cannot confirm a permission binding', async () => {
    // Given a board whose tool set offers no confirmation
    const instance = board()

    // When the model asks for the tool that would confirm one
    const names = buildTasksFlowTools(instance.service).map(candidate => candidate.name)

    // Then there is no such tool, because only a person may confirm
    expect(names).not.toContain('tasks_flow_confirm_permission')
  })
})
