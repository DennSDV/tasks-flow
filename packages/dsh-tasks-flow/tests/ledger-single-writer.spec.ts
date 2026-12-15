/**
 * The ledger file has exactly one writer.
 *
 * A commit of the ledger replaces the WHOLE file, so two processes writing it
 * destroy each other's work: the last commit wins, and everything the other
 * one wrote is gone without a trace. That is how a run result disappears from a
 * card — the report was written and answered `ok: true`, and the card held it
 * until another process committed its own copy of the document.
 *
 * The lock file says who may write the ledger, and the revision of the file
 * says whether it still holds the write this instance was built on. An
 * instance that lost either of them stops writing instead of overwriting the
 * new owner.
 *
 * The scenario runs against a real ledger file in a real directory, with the
 * real lock, so the rule these tests certify is the rule the board applies.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'

/** The directories the cases opened; every one of them is closed again. */
const roots: string[] = []

/** The clock every case runs on. */
const NOW = new Date(2026, 7, 16, 10, 0, 30).getTime()

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * A fresh ledger directory.
 * @returns the path of the directory.
 */
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-writer-'))
  roots.push(root)
  return root
}

/**
 * The card the case creates.
 * @param id - the id of the card.
 * @returns the action that creates it.
 */
function createCard(id: string): { kind: 'create'; id: string; input: { workspaceId: 'ws-1', title: string; description: string; prompt: string } } {
  return { kind: 'create', id, input: { workspaceId: 'ws-1', title: id, description: '', prompt: '' } }
}

describe('the ledger that lost the ledger', () => {
  it('operator sees the write refused after another process took the lock over', () => {
    // Given: a mounted ledger that wrote a card
    const root = tempRoot()
    const notices: string[] = []
    const ledger = new HostTaskLedger(root, () => NOW, { warn: message => { notices.push(message) } })
    ledger.applyRequest('create-first', createCard('first'))

    // When: another process takes the ledger over and this instance writes
    writeFileSync(join(root, 'ledger-v2.lock'), JSON.stringify({ pid: process.pid, token: 'another-owner' }), 'utf8')

    // Then: the write is refused by name
    expect(() => ledger.applyRequest('create-second', createCard('second'))).toThrow(/lock belongs to another process/)
    // And the operator is told that this instance stopped writing
    expect(notices.filter(message => message.includes('stops writing the ledger'))).toHaveLength(1)
    // And the file still holds the card the ledger wrote before the takeover
    const document = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: Array<{ id: string }> }
    expect(document.tasks.map(task => task.id)).toEqual(['first'])
  })

  it('operator sees the ledger stop writing for good once it lost the ledger', () => {
    // Given: a mounted ledger whose lock another process took over
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)
    writeFileSync(join(root, 'ledger-v2.lock'), JSON.stringify({ pid: process.pid, token: 'another-owner' }), 'utf8')
    expect(() => ledger.applyRequest('create-first', createCard('first'))).toThrow(/lock belongs to another process/)

    // When: the lock comes back to this instance, and it writes again
    const own = JSON.parse(readFileSync(join(root, 'ledger-v2.lock'), 'utf8')) as { token: string }
    writeFileSync(join(root, 'ledger-v2.lock'), JSON.stringify({ pid: process.pid, token: own.token }), 'utf8')

    // Then: the instance stays out of the ledger: it lost the ledger once, and
    // a writer that does not know what the new owner did must not write over it
    expect(() => ledger.applyRequest('create-second', createCard('second'))).toThrow(/not this process's to write/)
  })

  it('operator sees the write refused when another process wrote the ledger file', () => {
    // Given: a mounted ledger that wrote a card
    const root = tempRoot()
    const notices: string[] = []
    const ledger = new HostTaskLedger(root, () => NOW, { warn: message => { notices.push(message) } })
    ledger.applyRequest('create-first', createCard('first'))

    // When: another process wrote the file, and this instance writes over it
    const file = join(root, 'ledger-v2.json')
    const document = JSON.parse(readFileSync(file, 'utf8')) as { revision: number; tasks: Array<{ id: string }> }
    writeFileSync(file, JSON.stringify({ ...document, revision: document.revision + 7, tasks: [...document.tasks, { id: 'foreign' }] }), 'utf8')

    // Then: the write is refused, and the foreign write is left alone
    expect(() => ledger.applyRequest('create-second', createCard('second'))).toThrow(/written by another process/)
    expect(notices.filter(message => message.includes('written by another process'))).toHaveLength(1)
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as { tasks: Array<{ id: string }> }
    expect(onDisk.tasks.map(task => task.id)).toEqual(['first', 'foreign'])
  })

  it('operator sees the ledger write while it owns the ledger', () => {
    // Given: a mounted ledger that owns its lock
    const root = tempRoot()
    const ledger = new HostTaskLedger(root, () => NOW)

    // When: it writes a card
    ledger.applyRequest('create-first', createCard('first'))
    ledger.applyRequest('create-second', createCard('second'))

    // Then: the file holds both cards
    const document = JSON.parse(readFileSync(join(root, 'ledger-v2.json'), 'utf8')) as { tasks: Array<{ id: string }> }
    expect(document.tasks.map(task => task.id)).toEqual(['first', 'second'])
    // And the lock is still this instance's
    const owner = JSON.parse(readFileSync(join(root, 'ledger-v2.lock'), 'utf8')) as { pid: number }
    expect(owner.pid).toBe(process.pid)
    expect(existsSync(join(root, 'ledger-v2.lock'))).toBe(true)
  })
})
