/**
 * The project a card is born in, and the backfill of the cards that were born
 * before the rule existed.
 *
 * A card works in a project, so the board must know which one: a root card names
 * it at creation, a card that hangs under another one takes the project of its
 * lineage, and a card that ends up naming none is refused instead of being sent
 * to whatever project the deployment touched last.
 *
 * These cases drive the pure create use case and the pure backfill, plus the
 * real ledger that runs the backfill when it loads a stored document.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { CARD_PROJECT_REQUIRED, assignMissingProjects } from '../src/core/card-project.ts'
import { createTask, type NewTaskInput, type TaskRecord } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'

const roots: string[] = []
const NOW = new Date(2026, 11, 15, 10, 0, 0).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-project-'))
  roots.push(root)
  return root
}

/**
 * One stored card, of a project unless the case says otherwise.
 *
 * @param id - the card id.
 * @param input - what the card was created with.
 * @param record - a field the stored card carries beyond its creation input,
 * such as the archive stamp of a settled card.
 */
function card(id: string, input: Partial<NewTaskInput> = {}, record: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...createTask({
      title: id,
      description: '',
      prompt: 'do the work',
      workspaceId: 'ws-1',
      ...input,
    }, NOW, id),
    ...record,
  }
}

/**
 * Run one create through the use case the board, the agent tool and every
 * provider share.
 *
 * @param tasks - the board the card is created on.
 * @param input - what the caller says about the new card.
 * @param options - what the Host reads at creation.
 * @returns the create result, so a case reads the task or the refusal.
 */
function create(
  tasks: readonly TaskRecord[],
  input: Partial<NewTaskInput> = {},
  options: { cardDefaults?: Record<string, string>; maxSubtaskDepth?: number } = {},
) {
  return applyCreateTask(
    tasks,
    { title: 'New card', description: '', prompt: 'do the work', ...input },
    NOW,
    'new-card',
    options.maxSubtaskDepth ?? 1,
    'UTC',
    options.cardDefaults as never,
  )
}

describe('the project of a card at creation', () => {
  it('operator creating a root card that names no project gets a refusal, not a card', () => {
    // Given an empty board and a create that names no project
    // When the card is created
    const result = create([])

    // Then the create is refused with the project rule, and no card was added
    expect(result.task).toBeUndefined()
    expect(result.error).toBe(CARD_PROJECT_REQUIRED)
    expect(result.tasks).toEqual([])
  })

  it('operator creating a root card with a blank project gets the same refusal', () => {
    // Given a create whose project is empty text
    // When the card is created
    const blank = create([], { workspaceId: '' })
    const padded = create([], { workspaceId: '   ' })

    // Then neither is a project, and the board holds no card for either
    expect(blank.task).toBeUndefined()
    expect(blank.error).toBe(CARD_PROJECT_REQUIRED)
    expect(padded.task).toBeUndefined()
    expect(padded.error).toBe(CARD_PROJECT_REQUIRED)
  })

  it('operator creating a root card that names a project gets a card of that project', () => {
    // Given a create that names one project
    // When the card is created
    const result = create([], { workspaceId: 'ws-2' })

    // Then the card is stored with exactly that project
    expect(result.task?.workspaceId).toBe('ws-2')
  })

  it('operator creating a card on a board that recently ran elsewhere sees no borrowed project', () => {
    // Given a board that holds a card of one project and a create that names none,
    // with the board's new-card defaults switched on
    const tasks = [card('existing', { workspaceId: 'ws-1' })]

    // When the card is created through the defaults path
    const result = create(tasks, { applyCardDefaults: true }, {
      cardDefaults: { mode: 'standard', model: 'provider/model', permission: 'workspace-write' },
    })

    // Then no project was taken from the board or from the defaults: the create is
    // refused, because a card must name its own project
    expect(result.task).toBeUndefined()
    expect(result.error).toBe(CARD_PROJECT_REQUIRED)
  })

  it('operator creating a card under a feature sees it born in the project of that feature', () => {
    // Given a feature of one project and a caller that names another one
    const tasks = [card('feature-1', { workspaceId: 'ws-1' })]

    // When a task is created under that feature
    const result = create(tasks, { parentId: 'feature-1', workspaceId: 'ws-2' })

    // Then the task works where its feature works, whatever the caller asked for
    expect(result.task?.workspaceId).toBe('ws-1')
  })

  it('operator creating a card under a feature without naming a project gets that project', () => {
    // Given a feature of a project
    const tasks = [card('feature-1', { workspaceId: 'ws-1' })]

    // When a task is created under it without a project of its own
    const result = create(tasks, { parentId: 'feature-1' })

    // Then the inherited project is enough: the card is created, in the project
    // of its feature
    expect(result.task?.workspaceId).toBe('ws-1')
  })

  it('operator creating a card under a feature that has no project is refused', () => {
    // Given a feature that names no project anywhere above it
    const tasks = [card('feature-1', { workspaceId: undefined })]

    // When a task is created under that feature
    const result = create(tasks, { parentId: 'feature-1' })

    // Then the board refuses the card instead of leaving it without a project
    expect(result.task).toBeUndefined()
    expect(result.error).toBe(CARD_PROJECT_REQUIRED)
  })

  it('operator naming a project under a feature of another one sees the feature win', () => {
    // Given a feature of one project
    const tasks = [card('feature-1', { workspaceId: 'ws-1' })]

    // When a bug-shaped create asks for the feature and hands a different project
    const result = create(tasks, { parentId: 'feature-1', workspaceId: ' ws-2 ' })

    // Then the feature's project wins, and the padded id of the caller is not
    // stored anywhere on the card
    expect(result.task?.workspaceId).toBe('ws-1')
    expect(result.task?.number).toBeTypeOf('number')
  })
})

describe('the backfill of the cards that name no project', () => {
  /** The project of every card, in board order, as one readable object. */
  function scopes(tasks: readonly TaskRecord[]): Record<string, string> {
    return Object.fromEntries(tasks.map(task => [task.id, task.workspaceId ?? '']))
  }

  it('operator sees every card without a project move into the current one', () => {
    // Given two cards of a project and two cards without one
    const tasks = [
      card('kept', { workspaceId: 'ws-1' }),
      card('loose-1', { workspaceId: undefined }),
      card('loose-2', { workspaceId: undefined }),
    ]

    // When the board backfills against its current project
    const outcome = assignMissingProjects(tasks, 'ws-current')

    // Then the card that named a project kept it and the two that named none took
    // the current one
    expect(scopes(outcome.tasks)).toEqual({ kept: 'ws-1', 'loose-1': 'ws-current', 'loose-2': 'ws-current' })
    expect(outcome.moved).toEqual(['loose-1', 'loose-2'])
  })

  it('operator sees a card under a card of a project join that project, not the current one', () => {
    // Given a feature of a project and a task of it that names no project itself
    const tasks = [
      card('feature-1', { workspaceId: 'ws-1' }),
      card('task-1', { type: 'task', parentId: 'feature-1', workspaceId: undefined }),
    ]

    // When the board backfills against another current project
    const outcome = assignMissingProjects(tasks, 'ws-current')

    // Then the task joins the project it was already counted in
    expect(scopes(outcome.tasks)).toEqual({ 'feature-1': 'ws-1', 'task-1': 'ws-1' })
    expect(outcome.moved).toEqual(['task-1'])
  })

  it('operator sees an archived card without a project migrated as well', () => {
    // Given an archived card that names no project
    const tasks = [card('done-card', { workspaceId: undefined }, { archivedAt: NOW })]

    // When the board backfills
    const outcome = assignMissingProjects(tasks, 'ws-current')

    // Then the archived card is not left behind: it names the current project too
    expect(scopes(outcome.tasks)).toEqual({ 'done-card': 'ws-current' })
  })

  it('operator of a deployment with no current project sees nothing moved', () => {
    // Given a card without a project and a deployment that knows no project
    const tasks = [card('loose', { workspaceId: undefined })]

    // When the board backfills with nothing to move into
    const outcome = assignMissingProjects(tasks, undefined)

    // Then the card keeps naming no project, and no card is reported as moved
    expect(scopes(outcome.tasks)).toEqual({ loose: '' })
    expect(outcome.moved).toEqual([])
  })

  it('operator running the backfill twice sees nothing move a second time', () => {
    // Given a board whose cards without a project were already migrated
    const once = assignMissingProjects([
      card('kept', { workspaceId: 'ws-1' }),
      card('loose', { workspaceId: undefined }),
    ], 'ws-current')

    // When the same board is backfilled again
    const twice = assignMissingProjects(once.tasks, 'ws-current')

    // Then nothing moves a second time, and the cards are the same
    expect(twice.moved).toEqual([])
    expect(scopes(twice.tasks)).toEqual(scopes(once.tasks))
  })

  it('operator sees a card of a project the Host no longer publishes keep that project', () => {
    // Given a card of a workspace the deployment does not list
    const tasks = [card('gone', { workspaceId: 'ws-deleted' })]

    // When the board backfills
    const outcome = assignMissingProjects(tasks, 'ws-current')

    // Then the card is untouched: it does name a project, whatever became of it
    expect(scopes(outcome.tasks)).toEqual({ gone: 'ws-deleted' })
    expect(outcome.moved).toEqual([])
  })
})

describe('the ledger backfills the stored cards without a project', () => {
  /** One stored card row of an older document. */
  function row(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id,
      title: id,
      description: '',
      prompt: 'do the work',
      status: 'todo',
      type: 'feature',
      number: Number(id.replace(/\D/g, '')),
      createdAt: NOW,
      updatedAt: NOW,
      executions: [],
      ...extra,
    }
  }

  /** Write a document of one generation into a scratch ledger directory. */
  function writeLedger(root: string, rows: readonly unknown[]): void {
    writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
      schemaVersion: TASKS_FLOW_SCHEMA_VERSION,
      revision: 3,
      tasks: rows,
      scheduler: { timeZone: 'UTC', ledgerId: 'ledger-project' },
      recentRequests: [],
    }), 'utf8')
  }

  it('operator opening the board finds every stored card without a project migrated', () => {
    // Given a stored document with one card of a project and one without
    const root = tempRoot()
    writeLedger(root, [row('1', { workspaceId: 'ws-1' }), row('2')])
    const notices: string[] = []

    // When the Host loads the ledger with a current project of its own
    const ledger = new HostTaskLedger(root, () => NOW, {
      currentProjectId: () => 'ws-current',
      warn: message => { notices.push(message) },
    })

    // Then the card without a project names the current one, the other keeps its
    // own, and the repair is reported once
    const scopes = Object.fromEntries(ledger.state().tasks.map(task => [task.id, task.workspaceId ?? '']))
    expect(scopes).toEqual({ 1: 'ws-1', 2: 'ws-current' })
    expect(notices.join('\n')).toContain('project')

    // And the same document on disk says the same after the load
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(Object.fromEntries(onDisk.tasks.map((task: { id: string; workspaceId?: string }) => [task.id, task.workspaceId ?? '']))).toEqual({
      1: 'ws-1',
      2: 'ws-current',
    })
  })

  it('operator reopening a migrated board is told nothing new', () => {
    // Given a document whose cards all name a project
    const root = tempRoot()
    writeLedger(root, [row('1', { workspaceId: 'ws-1' }), row('2', { workspaceId: 'ws-current' })])
    const first: string[] = []
    new HostTaskLedger(root, () => NOW, {
      currentProjectId: () => 'ws-current',
      warn: message => { first.push(message) },
    }).dispose()

    // When the same ledger is loaded again
    const second: string[] = []
    const ledger = new HostTaskLedger(root, () => NOW + 1000, {
      currentProjectId: () => 'ws-current',
      warn: message => { second.push(message) },
    })

    // Then nothing moved, so nothing is reported about the project
    expect(second.filter(message => message.includes('project'))).toEqual([])
    expect(Object.fromEntries(ledger.state().tasks.map(task => [task.id, task.workspaceId ?? '']))).toEqual({
      1: 'ws-1',
      2: 'ws-current',
    })
  })

  it('operator of a deployment without a current project keeps the cards as they are', () => {
    // Given a document with a card that names no project
    const root = tempRoot()
    writeLedger(root, [row('1')])

    // When the Host loads a ledger that knows no project at all
    const ledger = new HostTaskLedger(root, () => NOW, { currentProjectId: () => undefined })

    // Then the card is left alone: the board invents no project for it
    expect(ledger.state().tasks[0]?.workspaceId).toBeUndefined()
  })
})
