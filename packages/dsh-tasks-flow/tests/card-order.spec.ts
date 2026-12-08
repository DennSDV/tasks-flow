/**
 * The order of the cards inside one board column.
 *
 * The board's order inside a column is the ledger's order, so changing it is a
 * ledger write like any other: the Host owns the order and confirms it. This
 * spec fixes the three surfaces that order passes through — the pure use case,
 * the wire gate that carries it, and the ledger that persists it — so a card
 * moved by the operator comes back in the same place after a reload.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyReorderTask } from '../src/core/use-cases/task-order.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { parseLedger } from '../src/core/store.ts'
import { parseActionEnvelope } from '../src/protocol.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'

const NOW = new Date(2026, 11, 9, 10, 0, 0).getTime()
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A card of the given column. */
function task(id: string, status: TaskRecord['status'] = 'todo'): TaskRecord {
  return { ...createTask({ title: id, description: '', prompt: id }, NOW - 1000, id), status }
}

/** A fresh ledger directory outside every live board. */
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-order-'))
  roots.push(root)
  return root
}

describe('the card order use case', () => {
  it('operator moves a card up inside its column', () => {
    // Given a column holding three cards
    const tasks = [task('a'), task('b'), task('c')]

    // When the operator drags the last card onto the first one
    const result = applyReorderTask(tasks, 'c', 'a', 'before')

    // Then the card lands before the anchor and the other cards keep their places
    expect(result.applied).toBe(true)
    expect(result.tasks.map(entry => entry.id)).toEqual(['c', 'a', 'b'])
  })

  it('operator moves a card down inside its column', () => {
    // Given a column holding three cards
    const tasks = [task('a'), task('b'), task('c')]

    // When the operator drags the first card onto the last one and releases it below
    const result = applyReorderTask(tasks, 'a', 'c', 'after')

    // Then the card lands after the anchor
    expect(result.applied).toBe(true)
    expect(result.tasks.map(entry => entry.id)).toEqual(['b', 'c', 'a'])
  })

  it('operator drops a card on the empty space of its column', () => {
    // Given two columns, the second one holding two cards
    const tasks = [task('a'), task('b'), task('x', 'backlog'), task('y', 'backlog')]

    // When the operator drops the first card on the empty space of its own column
    const result = applyReorderTask(tasks, 'a', undefined)

    // Then the card lands at the end of its own column, not at the end of the ledger
    expect(result.applied).toBe(true)
    expect(result.tasks.filter(entry => entry.status === 'todo').map(entry => entry.id)).toEqual(['b', 'a'])
    expect(result.tasks.filter(entry => entry.status === 'backlog').map(entry => entry.id)).toEqual(['x', 'y'])
  })

  it('operator cannot move a card into another column', () => {
    // Given a card and an anchor card of another column
    const tasks = [task('a'), task('b', 'backlog')]

    // When the operator drags the card onto the other column's card
    const result = applyReorderTask(tasks, 'a', 'b', 'before')

    // Then the board refuses the move and keeps the order it had
    expect(result.applied).toBe(false)
    expect(result.error).toBe('cards must share a column')
    expect(result.tasks.map(entry => entry.id)).toEqual(['a', 'b'])
  })

  it('operator cannot reorder an archived card', () => {
    // Given an archived card and a card of the same column
    const tasks = [{ ...task('a'), archivedAt: NOW }, task('b')]

    // When the operator drags the archived card onto the other one
    const result = applyReorderTask(tasks, 'a', 'b', 'before')

    // Then the board refuses the move and keeps the order it had
    expect(result.applied).toBe(false)
    expect(result.error).toBe('archived task is read-only')
    expect(result.tasks.map(entry => entry.id)).toEqual(['a', 'b'])
  })

  it('operator cannot reorder a card onto itself', () => {
    // Given a column holding two cards
    const tasks = [task('a'), task('b')]

    // When the operator drops the card on itself
    const result = applyReorderTask(tasks, 'a', 'a', 'before')

    // Then the board accepts it as the order the card already has
    expect(result.applied).toBe(true)
    expect(result.tasks.map(entry => entry.id)).toEqual(['a', 'b'])
  })
})

describe('the card order on the wire', () => {
  it('operator reaches the board with a card order the gate accepts', () => {
    // Given a reorder envelope naming the card, its anchor and the side of the anchor
    const envelope = {
      requestId: 'order-1',
      action: { kind: 'reorder', taskId: 'a', anchorTaskId: 'b', position: 'after' },
    }

    // When the gate parses the envelope
    const parsed = parseActionEnvelope(envelope)

    // Then the action reaches the board with its anchor and its side
    expect(parsed?.action).toEqual({ kind: 'reorder', taskId: 'a', anchorTaskId: 'b', position: 'after' })
  })

  it('operator reaches the board with a card order without an anchor', () => {
    // Given a reorder envelope that names no anchor
    const envelope = { requestId: 'order-2', action: { kind: 'reorder', taskId: 'a' } }

    // When the gate parses the envelope
    const parsed = parseActionEnvelope(envelope)

    // Then the action reaches the board and keeps the end of the column as its place
    expect(parsed?.action).toEqual({ kind: 'reorder', taskId: 'a' })
  })

  it('operator cannot reach the board with an unknown side of the anchor', () => {
    // Given a reorder envelope naming a side the board does not know
    const envelope = {
      requestId: 'order-3',
      action: { kind: 'reorder', taskId: 'a', anchorTaskId: 'b', position: 'sideways' },
    }

    // When the gate parses the envelope
    const parsed = parseActionEnvelope(envelope)

    // Then the gate refuses it
    expect(parsed).toBeUndefined()
  })

  it('operator cannot reach the board with an empty anchor', () => {
    // Given a reorder envelope naming an anchor that names no card
    const envelope = {
      requestId: 'order-4',
      action: { kind: 'reorder', taskId: 'a', anchorTaskId: '' },
    }

    // When the gate parses the envelope
    const parsed = parseActionEnvelope(envelope)

    // Then the gate refuses it
    expect(parsed).toBeUndefined()
  })

  it('operator cannot reach the board with an order carrying an unknown field', () => {
    // Given a reorder envelope carrying a field the board does not know
    const envelope = {
      requestId: 'order-5',
      action: { kind: 'reorder', taskId: 'a', column: 'todo' },
    }

    // When the gate parses the envelope
    const parsed = parseActionEnvelope(envelope)

    // Then the gate refuses it
    expect(parsed).toBeUndefined()
  })
})

describe('the ledger keeps the order of the cards', () => {
  it('operator reorders the cards of a column and the order is persisted', () => {
    // Given a ledger holding a column of three cards and a card of another column
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('import-1', {
      kind: 'import',
      sourceId: 'browser-a',
      tasks: [task('a'), task('b'), task('c'), task('x', 'backlog')],
    })

    // When the operator drags the last card of the column onto the first one
    ledger.applyRequest('order-1', { kind: 'reorder', taskId: 'c', anchorTaskId: 'a', position: 'before' })

    // Then the ledger answers with the new order of the column
    expect(ledger.state().tasks.map(entry => entry.id)).toEqual(['c', 'a', 'b', 'x'])

    // And the persisted document holds the same order
    const persisted = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: unknown[] }
    expect(parseLedger(JSON.stringify(persisted.tasks)).map(entry => entry.id)).toEqual(['c', 'a', 'b', 'x'])
  })

  it('operator cannot reorder a card of another column in the ledger', () => {
    // Given a ledger holding a card and an anchor card of another column
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    ledger.applyRequest('import-1', {
      kind: 'import',
      sourceId: 'browser-a',
      tasks: [task('a'), task('x', 'backlog')],
    })

    // When the operator drags the card onto the other column's card
    let refused: unknown
    try {
      ledger.applyRequest('order-1', { kind: 'reorder', taskId: 'a', anchorTaskId: 'x', position: 'before' })
    } catch (error) {
      refused = error
    }

    // Then the ledger refuses the move and keeps the order it had
    expect(refused).toBeInstanceOf(Error)
    expect((refused as Error).message).toBe('cards must share a column')
    expect(ledger.state().tasks.map(entry => entry.id)).toEqual(['a', 'x'])
  })
})
