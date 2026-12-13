/**
 * The queue of cards waiting for the project's test infrastructure.
 *
 * The board holds a card whose run would owe a test while the probe says the
 * infrastructure is missing or broken (design
 * `docs/design/2026-12-13-test-infrastructure-bootstrap.md`, §4.4). The hold
 * is a state on the card, never a column: the board keeps its six columns
 * (contract `docs/features/host-registry.md`). One marker tag carries the
 * bootstrap card itself, and the queue needs exactly one open bootstrap card
 * per workspace — the dedup the flow relies on is decided here, in pure core.
 */
import { describe, expect, it } from 'vitest'
import type { TaskRecord } from '../src/core/tasks.ts'
import { createTask } from '../src/core/tasks.ts'
import {
  TEST_INFRA_BOOTSTRAP_TAG,
  TEST_INFRA_WAITING_TAG,
  clearTestInfraWaiting,
  hasOpenTestInfraBootstrap,
  isTestInfraBootstrapCard,
  isWaitingForTestInfra,
  markTestInfraWaiting,
  normalizeTestInfraWait,
  openTestInfraBootstrap,
  testInfraWaitingTasks,
} from '../src/core/test-infra-queue.ts'

const WAIT = { workspaceId: 'ws-1', since: 1_000, status: 'missing' as const, reason: 'no test passport' }

function cardFixture(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  const base = createTask({ title: 'Card ' + id, description: '', prompt: 'do the work' }, 1_000, id)
  return { ...base, ...overrides }
}

describe('the queue tags', () => {
  it('operator reads the queue markers sees the bootstrap tag of the design and the waiting tag', () => {
    // Given the two names the design states
    // When the queue module is read
    // Then both markers answer exactly as the design writes them
    expect(TEST_INFRA_BOOTSTRAP_TAG).toBe('test-infra-bootstrap')
    expect(TEST_INFRA_WAITING_TAG).toBe('waiting-test-infra')
  })
})

describe('marking and clearing the wait', () => {
  it('operator holds a card sees the wait and the tag land on a copy, leaving the original alone', () => {
    // Given a planned card with no wait on it
    const task = cardFixture('a', { status: 'todo' })

    // When the board marks it as waiting for the test infrastructure
    const marked = markTestInfraWaiting(task, WAIT, 2_000)

    // Then the original stays untouched, the copy carries the state and the
    // display tag, and neither the column nor the clock of the card is invented
    expect(task.testInfraWait).toBeUndefined()
    expect(marked.testInfraWait).toEqual(WAIT)
    expect(marked.tags?.map(tag => tag.name)).toContain(TEST_INFRA_WAITING_TAG)
    expect(marked.status).toBe('todo')
    expect(marked.updatedAt).toBe(2_000)
  })

  it('operator holds the same card twice sees the waiting tag still once', () => {
    // Given a card already marked as waiting
    const marked = markTestInfraWaiting(cardFixture('a'), WAIT, 2_000)

    // When the board marks it again with a newer verdict
    const again = markTestInfraWaiting(marked, { ...WAIT, status: 'broken' }, 3_000)

    // Then the tag is not repeated and the state carries the newest verdict
    expect(again.tags?.filter(tag => tag.name === TEST_INFRA_WAITING_TAG)).toHaveLength(1)
    expect(again.testInfraWait?.status).toBe('broken')
  })

  it('operator holds a card whose tag budget is full sees the wait kept without a ninth tag', () => {
    // Given a card that already carries the whole tag budget
    const tags = Array.from({ length: 8 }, (_unused, index) => ({ name: 'tag-' + index }))

    // When the board marks it as waiting
    const marked = markTestInfraWaiting(cardFixture('a', { tags }), WAIT, 2_000)

    // Then the tag budget is not broken and the state still carries the hold
    expect(marked.tags).toHaveLength(8)
    expect(marked.testInfraWait).toEqual(WAIT)
  })

  it('operator releases a waiting card sees both the state and the tag gone', () => {
    // Given a card marked as waiting
    const marked = markTestInfraWaiting(cardFixture('a'), WAIT, 2_000)

    // When the board clears the wait
    const cleared = clearTestInfraWaiting(marked, 4_000)

    // Then neither the state nor the display tag remains on the card
    expect(cleared.testInfraWait).toBeUndefined()
    expect((cleared.tags ?? []).map(tag => tag.name)).not.toContain(TEST_INFRA_WAITING_TAG)
  })

  it('operator asks whether a card waits sees yes only for the card carrying the state', () => {
    // Given one plain card and one card carrying the wait
    // When the board asks about each
    // Then only the marked card answers as waiting
    expect(isWaitingForTestInfra(cardFixture('a'))).toBe(false)
    expect(isWaitingForTestInfra(cardFixture('b', { testInfraWait: WAIT }))).toBe(true)
  })
})

describe('the bootstrap card and its dedup', () => {
  it('operator asks whether a card is a bootstrap sees yes only for the marked one', () => {
    // Given one card with the bootstrap tag and one without
    // When the board asks about each
    // Then only the tagged card answers as the bootstrap
    expect(isTestInfraBootstrapCard(cardFixture('a', { tags: [{ name: TEST_INFRA_BOOTSTRAP_TAG }] }))).toBe(true)
    expect(isTestInfraBootstrapCard(cardFixture('b'))).toBe(false)
  })

  it('operator looks for the open bootstrap sees the one of this workspace only', () => {
    // Given an open bootstrap card in this workspace and one in another
    const bootstrap = cardFixture('boot', { tags: [{ name: TEST_INFRA_BOOTSTRAP_TAG }], workspaceId: 'ws-1', status: 'todo' })
    const tasks = [bootstrap, cardFixture('other', { tags: [{ name: TEST_INFRA_BOOTSTRAP_TAG }], workspaceId: 'ws-2' })]

    // When the board looks for the open bootstrap of this workspace
    // Then it finds its own card and nothing for a workspace that has none
    expect(openTestInfraBootstrap(tasks, 'ws-1')?.id).toBe('boot')
    expect(hasOpenTestInfraBootstrap(tasks, 'ws-1')).toBe(true)
    expect(hasOpenTestInfraBootstrap(tasks, 'ws-3')).toBe(false)
  })

  it('operator looks for the open bootstrap sees none when the card settled or archived', () => {
    // Given a settled bootstrap card and an archived one
    const done = cardFixture('boot', { tags: [{ name: TEST_INFRA_BOOTSTRAP_TAG }], workspaceId: 'ws-1', status: 'done' })
    const archived = { ...done, id: 'arch', status: 'todo' as const, archivedAt: 5_000 }

    // When the board looks for an open bootstrap
    // Then neither a settled nor an archived card answers as open
    expect(hasOpenTestInfraBootstrap([done], 'ws-1')).toBe(false)
    expect(hasOpenTestInfraBootstrap([archived], 'ws-1')).toBe(false)
  })
})

describe('the waiting set of a workspace', () => {
  it('operator lists the waiting cards sees this workspace in the order the board held them', () => {
    // Given three held cards: two of this workspace, one of another
    const a = cardFixture('a', { testInfraWait: WAIT })
    const b = cardFixture('b', { testInfraWait: { ...WAIT, workspaceId: 'ws-2' } })
    const c = cardFixture('c', { testInfraWait: { ...WAIT, since: 9 } })

    // When the board lists the cards waiting in its own workspace
    // Then only these cards answer, in the order they stand on the board
    expect(testInfraWaitingTasks([a, b, c], 'ws-1').map(task => task.id)).toEqual(['a', 'c'])
  })
})

describe('the stored wait survives a hostile ledger', () => {
  it('operator reads a stored wait of a good shape sees it kept whole', () => {
    // Given a wait exactly as the queue writes it
    // When the ledger normalizes it
    // Then it is kept field for field
    expect(normalizeTestInfraWait(WAIT)).toEqual(WAIT)
  })

  it('operator reads a stored wait of a hostile shape sees it dropped, not guessed', () => {
    // Given waits that are absent, of the wrong type, of an unknown status or
    // with broken fields
    // When each is read from the ledger
    // Then none of them survives as a wait
    expect(normalizeTestInfraWait(undefined)).toBeUndefined()
    expect(normalizeTestInfraWait(null)).toBeUndefined()
    expect(normalizeTestInfraWait('missing')).toBeUndefined()
    expect(normalizeTestInfraWait({ ...WAIT, status: 'ready' })).toBeUndefined()
    expect(normalizeTestInfraWait({ ...WAIT, since: Number.NaN })).toBeUndefined()
    expect(normalizeTestInfraWait({ ...WAIT, workspaceId: 7 })).toBeUndefined()
  })

  it('operator reads a stored wait with a long reason sees it trimmed and capped', () => {
    // Given a reason padded with blanks and longer than the queue may store
    const long = 'x'.repeat(900)

    // When the ledger normalizes the wait
    // Then the reason is trimmed and capped to the queue's limit
    const normalized = normalizeTestInfraWait({ ...WAIT, reason: '  ' + long + '  ' })
    expect(normalized?.reason).toBe(long.slice(0, 400))
  })

  it('operator reads a stored wait without a reason sees no reason invented', () => {
    // Given a wait that names only the required fields
    // When the ledger normalizes it
    // Then the reason stays absent
    expect(normalizeTestInfraWait({ workspaceId: 'ws-1', since: 1, status: 'broken' })?.reason).toBeUndefined()
  })
})
