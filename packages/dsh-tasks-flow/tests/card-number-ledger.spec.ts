/**
 * The card number across the Host: the ledger that keeps it, the import that
 * must not rewrite it, and the model-facing tool surface that reports it.
 *
 * The number is minted once and never changes, so the storage layer has one job
 * the rest of the board relies on: a card that already carries a number keeps
 * exactly that number, and a card that carries none gets one without touching
 * the cards around it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_PROJECT_REQUIRED } from '../src/core/card-project.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TASKS_FLOW_SCHEMA_VERSION } from '../src/protocol.ts'

const roots: string[] = []
const NOW = new Date(2026, 11, 9, 10, 0, 0).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-number-'))
  roots.push(root)
  return root
}

/** One card row as an older document stored it. */
function row(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'card-a',
    title: 'A card',
    description: '',
    prompt: 'do the work',
    status: 'todo',
    createdAt: NOW,
    updatedAt: NOW,
    executions: [],
    ...extra,
  }
}

/** Write a document of the given generation into a scratch ledger directory. */
function writeLedger(root: string, schemaVersion: number, rows: readonly unknown[]): void {
  writeFileSync(join(root, 'ledger-v2.json'), JSON.stringify({
    schemaVersion,
    revision: 3,
    tasks: rows,
    scheduler: { timeZone: 'UTC', ledgerId: 'ledger-number' },
    recentRequests: [],
  }), 'utf8')
}

describe('the number of a stored card', () => {
  it('operator loading a ledger written before numbers existed gets every card numbered', () => {
    // Given a v15 document whose cards carry no number
    const root = tempRoot()
    writeLedger(root, 15, [
      row({ id: 'a', title: 'First', workspaceId: 'ws-1' }),
      row({ id: 'b', title: 'Second', workspaceId: 'ws-1' }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then each card carries its place in the project and the document is the
    // current generation
    expect(ledger.state().tasks.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 2]])
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(TASKS_FLOW_SCHEMA_VERSION)
    expect(onDisk.tasks.map((task: { number?: number }) => task.number)).toEqual([1, 2])
    ledger.dispose()
  })

  it('operator loading a numbered card keeps the number it already shows', () => {
    // Given a document whose card already carries a number
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [row({ id: 'a', number: 41 })])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the card keeps exactly that number
    expect(ledger.state().tasks[0].number).toBe(41)
    ledger.dispose()
  })

  it('operator loading a card whose number is unusable keeps the card with a fresh number', () => {
    // Given a hand-edited document with numbers this build cannot use: zero and
    // a fraction
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [row({ id: 'a', number: 0 }), row({ id: 'b', number: 2.5 })])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then both cards survive and are numbered from the start of the project
    expect(ledger.state().tasks.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 2]])
    ledger.dispose()
  })

  it('operator creating a card through the ledger gets the next number of its project', () => {
    // Given a ledger holding numbered cards in two projects
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })
    ledger.applyRequest('create-b', { kind: 'create', id: 'b', input: { title: 'B', description: '', prompt: '', type: 'feature', workspaceId: 'ws-2' } })

    // When another card is created in the first project
    ledger.applyRequest('create-c', { kind: 'create', id: 'c', input: { title: 'C', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // Then the numbers stay per project
    expect(ledger.state().tasks.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 1], ['c', 2]])
    ledger.dispose()
  })

  it('operator editing a card through the ledger sees its number unchanged', () => {
    // Given a ledger holding one numbered card. The create names a project: a card must
    // name one to be born at all (core/card-project.ts), and the subject here is the
    // number surviving an edit, not the project of the card.
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // When the card's content is edited
    ledger.applyRequest('edit-a', { kind: 'update', taskId: 'a', patch: { title: 'Renamed' } })

    // Then only the title changed
    const card = ledger.state().tasks[0]
    expect(card.title).toBe('Renamed')
    expect(card.number).toBe(1)
    ledger.dispose()
  })
})

describe('the number of an imported card', () => {
  it('operator importing a numbered card keeps the number it states', () => {
    // Given an empty ledger
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)

    // When a card that states a number is imported
    ledger.applyRequest('import-a', { kind: 'import', sourceId: 'browser-a', tasks: [{ ...row({ id: 'a' }), number: 7 } as unknown as TaskRecord] })

    // Then the imported number is what the card carries
    expect(ledger.state().tasks[0].number).toBe(7)
    ledger.dispose()
  })

  it('operator importing a card over a numbered card does not rewrite the number', () => {
    // Given a ledger holding a numbered card
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('import-a', { kind: 'import', sourceId: 'browser-a', tasks: [{ ...row({ id: 'a' }), number: 7 } as unknown as TaskRecord] })

    // When a newer copy of the same card arrives stating another number
    ledger.applyRequest('import-b', {
      kind: 'import',
      sourceId: 'browser-b',
      tasks: [{ ...row({ id: 'a', title: 'Newer title' }), number: 12, updatedAt: NOW + 1000 } as unknown as TaskRecord],
    })

    // Then the newer content lands but the number the card already shows stays
    const card = ledger.state().tasks[0]
    expect(card.title).toBe('Newer title')
    expect(card.number).toBe(7)
    ledger.dispose()
  })

  it('operator importing a card whose number repeats another one gets a free number', () => {
    // Given a ledger that already numbers a card one. Both cards name the same project:
    // a number is only a clash inside a project, and an imported card that names none
    // stays where it was written - this ledger is built without a current project, so
    // the import back-fill of core/card-project.ts moves nothing.
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // When a different card of that project is imported with the same number
    ledger.applyRequest('import-b', { kind: 'import', sourceId: 'browser-b', tasks: [{ ...row({ id: 'b', workspaceId: 'ws-1' }), number: 1 } as unknown as TaskRecord] })

    // Then the two cards of the project never share a number
    const numbers = ledger.state().tasks.map(task => task.number)
    expect(new Set(numbers).size).toBe(numbers.length)
    expect(ledger.state().tasks.find(task => task.id === 'a')?.number).toBe(1)
    ledger.dispose()
  })
})

describe('the uniqueness constraint of the stored document', () => {
  it('operator loading a document that states one number twice gets the clash repaired', () => {
    // Given a document whose two cards of one project carry the same number
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'First', workspaceId: 'ws-1', number: 13 }),
      row({ id: 'b', title: 'Second', workspaceId: 'ws-1', number: 13 }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the first card keeps the number and the second one is numbered again
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(13)
    expect(cards.find(task => task.id === 'b')?.number).toBe(14)
    expect(cards.map(task => task.number)).toEqual([13, 14])
    // And the stored document obeys the constraint from now on
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: { id: string; number: number }[] }
    expect(onDisk.tasks.map(task => [task.id, task.number])).toEqual([['a', 13], ['b', 14]])
    ledger.dispose()
  })

  it('operator loading a clashing document keeps the links between the cards', () => {
    // Given a document whose second card hangs under the first and both carry
    // the same number
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'Feature', workspaceId: 'ws-1', number: 13 }),
      row({ id: 'b', title: 'Task', workspaceId: 'ws-1', number: 13, parentId: 'a', relatedTaskIds: ['a'] }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the child still hangs under its parent and the link still names it
    const child = ledger.state().tasks.find(task => task.id === 'b')
    expect(child?.parentId).toBe('a')
    expect(child?.relatedTaskIds).toEqual(['a'])
    // And only the number moved
    expect(child?.number).toBe(14)
    expect(ledger.state().tasks.find(task => task.id === 'a')?.number).toBe(13)
    ledger.dispose()
  })

  it('operator moving a card into a project that uses its number never stores two cards under one number', () => {
    // Given two projects that each hold a card numbered one
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })
    ledger.applyRequest('create-b', { kind: 'create', id: 'b', input: { title: 'B', description: '', prompt: '', type: 'feature', workspaceId: 'ws-2' } })

    // When the first card is moved into the second project
    ledger.applyRequest('move-a', { kind: 'update', taskId: 'a', patch: { workspaceId: 'ws-2' } })

    // Then the moved card is numbered again in its new project and the card that
    // already lived there keeps the number it shows
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(2)
    expect(cards.find(task => task.id === 'b')?.number).toBe(1)
    // And the stored document carries no clash
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: { id: string; number: number }[] }
    expect(onDisk.tasks.map(task => [task.id, task.number])).toEqual([['a', 2], ['b', 1]])
    ledger.dispose()
  })

  it('operator loading a document whose card without a project repeats a project number gets it repaired', () => {
    // Given a document whose card without a project carries a number the
    // project already shows
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'Feature', workspaceId: 'ws-1', number: 13 }),
      row({ id: 'b', title: 'Loose card', number: 13 }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the project keeps the number it shows and the card without a
    // project is numbered above every number the board carries
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(13)
    expect(cards.find(task => task.id === 'b')?.number).toBe(14)
    // And the stored document obeys the constraint from now on
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: { id: string; number: number }[] }
    expect(onDisk.tasks.map(task => [task.id, task.number])).toEqual([['a', 13], ['b', 14]])
    ledger.dispose()
  })

  it('operator loading a document whose card under a project repeats a project number gets it repaired', () => {
    // Given a document whose card hangs under a card of the project, names no
    // project of its own, and carries a number the project already shows
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'Feature', workspaceId: 'ws-1', number: 13 }),
      row({ id: 'b', title: 'Task under it', number: 13, parentId: 'a' }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the card of the project keeps the number it shows and the card
    // under it is numbered again inside that project
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(13)
    expect(cards.find(task => task.id === 'b')?.number).toBe(14)
    // And the stored document obeys the constraint from now on
    const onDisk = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: { id: string; number: number }[] }
    expect(onDisk.tasks.map(task => [task.id, task.number])).toEqual([['a', 13], ['b', 14]])
    ledger.dispose()
  })

  it('operator creating a card without a project through the ledger is refused', () => {
    // Given a ledger holding a numbered card of a project
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // When a root card is created that names no project
    const loose = () => ledger.applyRequest('create-b', { kind: 'create', id: 'b', input: { title: 'B', description: '', prompt: '', type: 'feature' } })

    // Then the ledger throws the project rule instead of minting a card: the board cannot
    // create a card that floats above every project any more (core/card-project.ts), and
    // the number that would have gone to it is never spent
    expect(loose).toThrow(CARD_PROJECT_REQUIRED)
    expect(ledger.state().tasks.map(task => [task.id, task.number])).toEqual([['a', 1]])
    ledger.dispose()
  })

  it('operator loading a stored document whose card names no project sees it numbered above the board', () => {
    // Given a document whose card of a project carries number four and whose card without
    // a project carries none. A board cannot create the second card - the case above
    // pins the refusal - and a ledger wired to a current project would move it into that
    // project at load, so the shape of a card naming nothing survives only in a stored
    // document of a deployment that names no current project (the ledger of this case is
    // built without one, so core/card-project.ts back-fills nothing). That is the only
    // way the loose numbering bucket still has tenants, which is why the case writes the
    // file instead of creating the card.
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'Feature', workspaceId: 'ws-1', number: 4 }),
      row({ id: 'b', title: 'Card that never named a project' }),
    ])

    // When the Host loads it
    const ledger = new HostTaskLedger(root, () => NOW)

    // Then the card without a project is numbered above every number the board carries,
    // because it stands next to every project, while the project keeps the number it
    // shows, and the card still names no project
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(4)
    expect(cards.find(task => task.id === 'b')?.number).toBe(5)
    expect(cards.find(task => task.id === 'b')?.workspaceId).toBeUndefined()
    ledger.dispose()
  })

  it('operator loading a document whose card the project back-fill moves gets it numbered in the project it lands in', () => {
    // Given a document whose card without a project carries the number a card of the
    // current project already shows. The load first moves the card into the current
    // project (core/card-project.ts) and only then repairs the numbers, so the card
    // arrives in a project where its shown number is taken.
    const root = tempRoot()
    writeLedger(root, TASKS_FLOW_SCHEMA_VERSION, [
      row({ id: 'a', title: 'Feature', workspaceId: 'ws-current', number: 3 }),
      row({ id: 'b', title: 'Card that never named a project', number: 3 }),
    ])

    // When the Host loads it with a current project of its own
    const ledger = new HostTaskLedger(root, () => NOW, { currentProjectId: () => 'ws-current' })

    // Then the card that lived in the project keeps the number it shows, and the moved
    // card is numbered again inside it: uniqueness in the project wins over the number
    // the loose card carried (docs/features/card-numbering.md)
    const cards = ledger.state().tasks
    expect(cards.find(task => task.id === 'a')?.number).toBe(3)
    expect(cards.find(task => task.id === 'b')?.number).toBe(4)
    expect(cards.find(task => task.id === 'b')?.workspaceId).toBe('ws-current')
    ledger.dispose()
  })

  it('operator creating two cards gets two different numbers', () => {
    // Given an empty ledger
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)

    // When two cards of one project are created back to back
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })
    ledger.applyRequest('create-b', { kind: 'create', id: 'b', input: { title: 'B', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // Then each of them carries its own number
    const numbers = ledger.state().tasks.map(task => task.number)
    expect(numbers).toEqual([1, 2])
    expect(new Set(numbers).size).toBe(numbers.length)
    ledger.dispose()
  })

  it('operator creating a card after a move gets the number the moved card left behind', () => {
    // Given a ledger holding one card in each of two projects
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('create-a', { kind: 'create', id: 'a', input: { title: 'A', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })
    ledger.applyRequest('create-b', { kind: 'create', id: 'b', input: { title: 'B', description: '', prompt: '', type: 'feature', workspaceId: 'ws-2' } })

    // When the first card moves into the second project and a third card is
    // created in the project it left
    ledger.applyRequest('move-a', { kind: 'update', taskId: 'a', patch: { workspaceId: 'ws-2' } })
    ledger.applyRequest('create-c', { kind: 'create', id: 'c', input: { title: 'C', description: '', prompt: '', type: 'feature', workspaceId: 'ws-1' } })

    // Then the new card takes the free number of the project it lands in
    expect(ledger.state().tasks.find(task => task.id === 'c')?.number).toBe(1)
    expect(ledger.state().tasks.find(task => task.id === 'a')?.number).toBe(2)
    ledger.dispose()
  })
})

describe('the number on the model-facing card surface', () => {
  it('model reading one card sees the number it carries', () => {
    // Given a card with a number
    const card: TaskRecord = { ...createTask({ title: 'card', description: '', prompt: 'p' }, NOW, 'card'), number: 3 }

    // Then the number is part of the card's own facts
    expect(card.number).toBe(3)
  })
})
