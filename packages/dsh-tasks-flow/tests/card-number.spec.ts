/**
 * The number of a card.
 *
 * Every card of a project carries a number that never changes and never
 * repeats, and the board shows it in front of the title wherever a title is
 * shown. This spec fixes the pure rules the rest of the board builds on: the
 * project a card is counted in, the number a new card gets, the label the board
 * paints, and the back-fill a document written before numbers existed gets.
 */
import { describe, expect, it } from 'vitest'
import { LOOSE_SCOPE, assignMissingNumbers, cardNumberConflicts, cardNumberLabel, cardNumberQuery, cardScopeOf, freeCardNumber, hasUniqueCardNumbers, nextCardNumber, numberScopeOf } from '../src/core/card-number.ts'
import { CARD_PROJECT_REQUIRED } from '../src/core/card-project.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'
import { applyCreateTask } from '../src/core/use-cases/task-create.ts'
import { applyUpdateTask } from '../src/core/use-cases/task-update.ts'
import { parseActionEnvelope } from '../src/protocol.ts'

const NOW = new Date(2026, 11, 9, 10, 0, 0).getTime()

/** A card of the given project, numbered only when a number is passed. */
function card(id: string, workspaceId?: string, number?: number, parentId?: string): TaskRecord {
  const base = createTask({
    title: id,
    description: '',
    prompt: id,
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...(parentId === undefined ? {} : { parentId }),
  }, NOW, id)
  return number === undefined ? base : { ...base, number }
}

describe('the project a card is counted in', () => {
  it('cards of one project share a scope and a card outside every project has its own', () => {
    // Given two cards in the same project and one card without a project
    const sameA = card('a', 'ws-1')
    const sameB = card('b', 'ws-1')
    const loose = card('c')

    // Then the two pinned cards name one scope and the loose card names another
    expect(numberScopeOf(sameA)).toBe(numberScopeOf(sameB))
    expect(numberScopeOf(loose)).not.toBe(numberScopeOf(sameA))
  })

  it('operator sees a card that names no project counted in the project of the card it hangs under', () => {
    // Given a feature of a project and a subtask that names no project itself
    const feature = card('f', 'ws-1')
    const subtask = card('t', undefined, undefined, 'f')

    // When the board counts the project of the subtask
    const scope = cardScopeOf([feature, subtask], subtask)

    // Then the subtask is counted in the project of its parent
    expect(scope).toBe('ws-1')
  })

  it('operator sees a card counted in the nearest project above it', () => {
    // Given a feature of a project, a subtask without a project and a subtask
    // of that subtask
    const feature = card('f', 'ws-1')
    const middle = card('m', undefined, undefined, 'f')
    const leaf = card('l', undefined, undefined, 'm')

    // When the board counts the project of the two cards under the feature
    const scopeOfMiddle = cardScopeOf([feature, middle, leaf], middle)
    const scopeOfLeaf = cardScopeOf([feature, middle, leaf], leaf)

    // Then the whole chain is counted in the project of the feature
    expect(scopeOfMiddle).toBe('ws-1')
    expect(scopeOfLeaf).toBe('ws-1')
  })

  it('operator sees a card that names a project of its own keep that project', () => {
    // Given a feature of one project and a subtask that names another
    const feature = card('f', 'ws-1')
    const subtask = card('t', 'ws-2', undefined, 'f')

    // When the board counts the project of the subtask
    const scope = cardScopeOf([feature, subtask], subtask)

    // Then the subtask is counted in the project it names itself
    expect(scope).toBe('ws-2')
  })

  it('operator sees a card that names no project anywhere counted with the cards without a project', () => {
    // Given a root card without a project and a subtask of it
    const root = card('f')
    const subtask = card('t', undefined, undefined, 'f')

    // When the board counts the project of the two cards
    const scopeOfRoot = cardScopeOf([root, subtask], root)
    const scopeOfSubtask = cardScopeOf([root, subtask], subtask)

    // Then both are counted with the cards without a project
    expect(scopeOfRoot).toBe('')
    expect(scopeOfSubtask).toBe('')
  })
})

describe('the number of a card that hangs under a project', () => {
  it('operator sees the project card keep its number and the card under it numbered again', () => {
    // Given a card of a project holding number thirteen and a card under it
    // that names no project and carries the same number
    const tasks = [card('a', 'ws-1', 13), card('b', undefined, 13, 'a')]

    // When the board reads the document
    const conflicts = cardNumberConflicts(tasks)

    // Then the two cards stand under one number of one project
    expect(hasUniqueCardNumbers(tasks)).toBe(false)
    expect(conflicts).toEqual([{ scope: 'ws-1', number: 13, ids: ['a', 'b'] }])
  })

  it('operator sees the back-fill number the card under a project inside that project', () => {
    // Given a card of a project holding number thirteen and a card under it
    // that names no project and carries the same number
    const tasks = [card('a', 'ws-1', 13), card('b', undefined, 13, 'a')]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the project keeps the number it shows and the card under it is
    // numbered again inside that project
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 13], ['b', 14]])
    expect(hasUniqueCardNumbers(filled)).toBe(true)
  })
})

describe('the number a new card gets', () => {
  it('the first card of a project is number one', () => {
    // Given a project with no card yet
    const tasks: TaskRecord[] = []

    // When the board asks for the next number of that project
    // Then it is the first one
    expect(nextCardNumber(tasks, 'ws-1')).toBe(1)
  })

  it('a new card follows the highest number of its own project', () => {
    // Given one project holding three numbered cards
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-1', 3), card('c', 'ws-1', 2)]

    // When the board asks for the next number of that project
    // Then it is one past the highest, so a deletion never renumbers a card
    expect(nextCardNumber(tasks, 'ws-1')).toBe(4)
  })

  it('a card of another project does not advance the counter', () => {
    // Given two projects, each with its own numbered cards
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-1', 2), card('c', 'ws-2', 7)]

    // When the board asks for the next number of the first project
    // Then the other project stays out of it
    expect(nextCardNumber(tasks, 'ws-1')).toBe(3)
    // And the second project continues from its own highest number
    expect(nextCardNumber(tasks, 'ws-2')).toBe(8)
  })

  it('a card outside every project is counted above every number the board shows', () => {
    // Given a numbered card in a project and one without a project
    const tasks = [card('a', 'ws-1', 5)]

    // When the board asks for the next number of a card without a project
    // Then it is the one after the highest number of the whole board, because
    // such a card floats next to every project and may not repeat a number
    expect(nextCardNumber(tasks, '')).toBe(6)
  })
})

describe('the number of a card that names no project', () => {
  it('operator sees a card without a project may not repeat a number a project shows', () => {
    // Given a project holding number thirteen and a card without a project that
    // carries the same number
    const tasks = [card('a', 'ws-1', 13), card('b', undefined, 13)]

    // When the board reads the document
    const conflicts = cardNumberConflicts(tasks)

    // Then the clash is named: the card without a project floats next to the
    // project, so the two cards stand side by side under one number
    expect(hasUniqueCardNumbers(tasks)).toBe(false)
    expect(conflicts).toEqual([{ scope: '', number: 13, ids: ['a', 'b'] }])
  })

  it('operator sees a card without a project keep a number no project shows', () => {
    // Given a project holding numbers one and two and a card without a project
    // carrying number three
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-1', 2), card('c', undefined, 3)]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the card without a project keeps its number, because no project
    // shows it
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 2], ['c', 3]])
  })

  it('operator sees the project keep its number and the card without a project numbered again', () => {
    // Given a project holding number thirteen and a card without a project that
    // carries the same number
    const tasks = [card('a', 'ws-1', 13), card('b', undefined, 13)]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the project keeps the number it shows and the card without a
    // project is numbered above every number the board carries
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 13], ['b', 14]])
    expect(hasUniqueCardNumbers(filled)).toBe(true)
  })

  it('operator sees two cards without a project never share a number', () => {
    // Given two cards without a project carrying the same number
    const tasks = [card('a', undefined, 7), card('b', undefined, 7)]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the first one keeps its number and the second one is numbered again
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 7], ['b', 8]])
  })

  it('operator creating a card that names no project is refused and no card is numbered', () => {
    // Given a board whose highest number belongs to a project
    const tasks = [card('a', 'ws-1', 4)]

    // When the operator creates a root card that names no project
    const created = applyCreateTask(tasks, { title: 'f', description: '', prompt: 'p', type: 'feature' }, NOW, 'f')

    // Then the create is refused with the project rule: no card is minted and the board
    // is handed back untouched, so the number above the board is never spent on a card
    // nobody chose a project for (core/card-project.ts)
    expect(created.error).toBe(CARD_PROJECT_REQUIRED)
    expect(created.task).toBeUndefined()
    expect(created.tasks).toBe(tasks)
  })

  it('user loading a stored document of a projectless card sees it numbered above the board', () => {
    // Given a board whose highest number belongs to a project, and a card that names no
    // project. This shape cannot be built through a create any more - the case above
    // pins that refusal - and a document holding one is projected when the ledger loads
    // it, so a card still naming nothing reaches the board only from a stored document
    // of a deployment that names no current project to move it into, or from an update
    // patch that cleared the project of a card that had one. The numbering rule has to
    // keep holding for those cards, so the state is written as the records such a
    // document carries rather than created.
    const board = [card('a', 'ws-1', 4), card('b')]

    // When the board reads the number such a card may take, and back-fills the card that
    // carries none
    const next = nextCardNumber(board, LOOSE_SCOPE)
    const filled = assignMissingNumbers(board)

    // Then it is the one past the highest number of the whole board, because such a card
    // floats next to every project and may not repeat a number any card shows, while the
    // project keeps the number it already shows
    expect(next).toBe(5)
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 4], ['b', 5]])
  })
})

describe('the number inside one project', () => {
  it('operator sees the clash of two cards of one project that share a number', () => {
    // Given two cards of one project carrying the same number
    const tasks = [card('a', 'ws-1', 13), card('b', 'ws-1', 13)]

    // When the board reads the document
    const conflicts = cardNumberConflicts(tasks)

    // Then the clash is named with both cards of the project
    expect(hasUniqueCardNumbers(tasks)).toBe(false)
    expect(conflicts).toEqual([{ scope: 'ws-1', number: 13, ids: ['a', 'b'] }])
  })

  it('operator sees the same number in two different projects', () => {
    // Given one card of each of two projects carrying the same number
    const tasks = [card('a', 'ws-1', 13), card('b', 'ws-2', 13)]

    // When the board reads the document
    const conflicts = cardNumberConflicts(tasks)

    // Then the number is unique inside a project, not across the board
    expect(hasUniqueCardNumbers(tasks)).toBe(true)
    expect(conflicts).toEqual([])
  })

  it('operator moving a card into a project that uses its number gets the card numbered again', () => {
    // Given two projects that both hold number one
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-2', 1)]

    // When the card of the first project moves into the second one
    const edited = applyUpdateTask(tasks, 'a', { workspaceId: 'ws-2' }, NOW + 10)

    // Then it carries a free number of its new project
    expect(edited.find(task => task.id === 'a')?.number).toBe(2)
    // And the card that already lived there keeps the number it shows
    expect(edited.find(task => task.id === 'b')?.number).toBe(1)
    expect(hasUniqueCardNumbers(edited)).toBe(true)
  })

  it('operator moving a card into a project that does not use its number keeps that number', () => {
    // Given two projects whose numbers do not overlap
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-2', 5)]

    // When the card of the first project moves into the second one
    const edited = applyUpdateTask(tasks, 'a', { workspaceId: 'ws-2' }, NOW + 10)

    // Then the number it shows stays, because it is free in the new project
    expect(edited.find(task => task.id === 'a')?.number).toBe(1)
  })

  it('operator clearing the project of a card gets it numbered among the cards without a project', () => {
    // Given a project holding number one and a loose card holding number one
    const tasks = [card('a', 'ws-1', 1), card('b', undefined, 1)]

    // When the card of the project is cleared of its project
    const edited = applyUpdateTask(tasks, 'a', { workspaceId: '' }, NOW + 10)

    // Then it is numbered again: a card without a project floats next to every
    // project, so it may not repeat a number any card of the board shows
    expect(edited.find(task => task.id === 'a')?.number).toBe(2)
    expect(edited.find(task => task.id === 'b')?.number).toBe(1)
  })

  it('operator reads the free number of a project', () => {
    // Given a project holding numbers one and two
    const tasks = [card('a', 'ws-1', 1), card('b', 'ws-1', 2)]

    // When the board asks for the number a card may carry there
    const free = freeCardNumber(tasks, 'ws-1', undefined)
    const kept = freeCardNumber(tasks, 'ws-1', 2, 'b')
    const taken = freeCardNumber(tasks, 'ws-1', 2)

    // Then the free number is the one after the highest, a free number the
    // card carries is kept, and a number another card holds is not handed out
    expect(free).toBe(3)
    expect(kept).toBe(2)
    expect(taken).toBe(3)
  })
})

describe('the label the board paints', () => {
  it('the label of card twelve is the hash and the number', () => {
    // Given the number of a card
    // Then the board paints it as a short marker in front of the title
    expect(cardNumberLabel(12)).toBe('#12')
  })
})

describe('the number a filter query names', () => {
  it('operator typing a hash and digits names the card that carries that number', () => {
    // Given the operator types the label they see in front of a card title
    // When the board reads the query
    const named = cardNumberQuery('#35')
    const spaced = cardNumberQuery('  #35  ')
    // Then the query names that number
    expect(named).toBe(35)
    expect(spaced).toBe(35)
  })

  it('operator typing a query that names no number leaves it a text needle', () => {
    // Given queries that are not a hash and digits
    // When the board reads them
    // Then none of them names a number
    expect(cardNumberQuery('35')).toBeUndefined()
    expect(cardNumberQuery('#abc')).toBeUndefined()
    expect(cardNumberQuery('#35a')).toBeUndefined()
    expect(cardNumberQuery('#')).toBeUndefined()
    expect(cardNumberQuery('')).toBeUndefined()
    expect(cardNumberQuery('#0')).toBeUndefined()
  })
})

describe('the back-fill of a document written before numbers existed', () => {
  it('every card of a project gets a number and a numbered card keeps its own', () => {
    // Given a project whose cards were written before the field existed, one of
    // them already carrying a number
    const tasks = [card('a', 'ws-1'), card('b', 'ws-1', 5), card('c', 'ws-1')]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the numbered card keeps its number and the others are numbered after
    // it in ledger order, so no number repeats
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 5], ['c', 6]])
  })

  it('the back-fill counts each project on its own', () => {
    // Given two projects written before numbers existed
    const tasks = [card('a', 'ws-1'), card('b', 'ws-2'), card('c', 'ws-1')]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then each project is numbered from one independently
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 1], ['b', 1], ['c', 2]])
  })

  it('a repeated number is repaired so no two cards of a project share one', () => {
    // Given a project whose document states the same number twice
    const tasks = [card('a', 'ws-1', 3), card('b', 'ws-1', 3), card('c', 'ws-1')]

    // When the document is back-filled
    const filled = assignMissingNumbers(tasks)

    // Then the first card keeps its number and the others are numbered after it
    expect(filled.map(task => [task.id, task.number])).toEqual([['a', 3], ['b', 4], ['c', 5]])
  })
})

describe('the number of a card that is being created', () => {
  it('user creating the first card of a project gives it number one', () => {
    // Given an empty board
    const board: TaskRecord[] = []

    // When the operator creates a card in a project
    const created = applyCreateTask(board, { title: 'f', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'f')

    // Then the card carries the first number of that project
    expect(created.task?.number).toBe(1)
  })

  it('user creating a second card of a project gives it the next number and leaves the first alone', () => {
    // Given a project that already holds one numbered card
    const first = applyCreateTask([], { title: 'a', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'a')
    const board = [...first.tasks]

    // When the operator creates another card in the same project
    const created = applyCreateTask(board, { title: 'b', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW + 1, 'b')

    // Then the new card follows the first one and the first keeps its number
    expect(created.task?.number).toBe(2)
    expect(created.tasks.find(task => task.id === 'a')?.number).toBe(1)
  })

  it('user creating a card in another project gives it the first number of that project', () => {
    // Given a project that already holds a numbered card
    const first = applyCreateTask([], { title: 'a', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'a')

    // When the operator creates a card in a different project
    const created = applyCreateTask([...first.tasks], { title: 'b', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-2' }, NOW + 1, 'b')

    // Then each project numbers its own cards from one
    expect(created.task?.number).toBe(1)
  })

  it('user creating a subtask gives it a number of the project it lands in', () => {
    // Given a feature in a project, holding a card and numbered one
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'f')
    const subtask = applyCreateTask([...feature.tasks], { title: 't', description: '', prompt: 'p', type: 'task', parentId: 'f' }, NOW + 1, 't')

    // Then the subtask is numbered in the project of its parent
    expect(subtask.task?.number).toBe(2)
    expect(subtask.task?.workspaceId).toBe('ws-1')
  })

  it('user creating a subtask of a card that names no project numbers it in the project above', () => {
    // Given a feature of a project and a card under it that names no project
    const feature = applyCreateTask([], { title: 'f', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'f')
    const middle = { ...feature.tasks[0], id: 'm', parentId: 'f', type: 'feature' as const, workspaceId: undefined, number: 2 }

    // When the operator creates a card under that card
    const created = applyCreateTask([...feature.tasks, middle], { title: 't', description: '', prompt: 'p', type: 'task', parentId: 'm' }, NOW + 1, 't', 2)

    // Then the card is numbered in the project of the feature above it
    expect(created.task?.number).toBe(3)
  })

  it('operator creating a card with a padded project id gets it numbered in the project it lands in', () => {
    // Given a project that already holds a numbered card
    const first = applyCreateTask([], { title: 'a', description: '', prompt: 'p', type: 'feature', workspaceId: 'ws-1' }, NOW, 'a')

    // When the operator creates a card in the same project, spelled with spaces
    const created = applyCreateTask([...first.tasks], { title: 'b', description: '', prompt: 'p', type: 'feature', workspaceId: ' ws-1 ' }, NOW + 1, 'b')

    // Then the card lands in that project and is numbered inside it
    expect(created.task?.workspaceId).toBe('ws-1')
    expect(created.task?.number).toBe(2)
  })
})

describe('the number of a card that is being edited', () => {
  it('operator editing a card finds no field that could change its number', () => {
    // Given a numbered card
    const board = [card('a', 'ws-1', 4)]

    // When the card content is edited
    const edited = applyUpdateTask(board, 'a', { title: 'Renamed card' }, NOW + 10)

    // Then the title changed and the number did not
    expect(edited[0].title).toBe('Renamed card')
    expect(edited[0].number).toBe(4)
  })

  it('operator sending a number in an update is refused by the wire gate', () => {
    // Given an update that tries to rewrite the number of a card
    const envelope = {
      requestId: 'edit-number',
      action: { kind: 'update', taskId: 'a', patch: { title: 'Renamed card', number: 99 } },
    }

    // When the action is parsed
    // Then it is refused whole, so no part of it reaches the ledger
    expect(parseActionEnvelope(envelope)).toBeUndefined()
  })
})
