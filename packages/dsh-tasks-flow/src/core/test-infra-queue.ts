/**
 * The queue of cards held from running until the project's test infrastructure
 * exists.
 *
 * The board's probe answers `missing` or `broken` for a workspace whose cards
 * owe a test; the board then refuses the launch, marks the card as WAITING, and
 * creates one BOOTSTRAP card that builds the infrastructure (design
 * `docs/design/2026-12-13-test-infrastructure-bootstrap.md`, §4.4). The rules
 * that decide those moves live here, pure:
 *
 * - the wait is a FIELD on the card (`testInfraWait`), never a seventh column;
 *   the board keeps its six columns (contract `docs/features/host-registry.md`);
 * - the waiting tag is a display marker only — a tag with no prompt prefix
 *   never enters a model prompt (contract `docs/features/tag-inheritance.md`);
 * - a workspace has at most ONE open bootstrap card, recognised by its marker;
 * - a stored wait is re-read through `normalizeTestInfraWait`, so a hand-edited
 *   ledger can never smuggle a state this build cannot explain.
 */
import { TASK_TAG_LIMIT, type TaskRecord } from './tasks.ts'

/** The marker tag of the bootstrap card, named by the design. */
export const TEST_INFRA_BOOTSTRAP_TAG = 'test-infra-bootstrap'

/**
 * The display tag of a held card — the design's «ждёт тест-инфраструктуру»
 * mark. English kebab because tag names are ledger data the interface may
 * localize later; the STATE itself is the `testInfraWait` field, not the tag.
 */
export const TEST_INFRA_WAITING_TAG = 'waiting-test-infra'

/** How much of the probe reason the wait keeps. */
export const TEST_INFRA_WAIT_REASON_LIMIT = 400

/** What the board remembers about one held launch. */
export interface TestInfraWait {
  /** The workspace the card waits in; release is scoped to it. */
  workspaceId: string
  /** When the board first held the card. */
  since: number
  /** The probe verdict that holds it; a ready probe means no wait at all. */
  status: 'missing' | 'broken'
  /** Why, in the probe's own one line. */
  reason?: string
}

/**
 * Re-read a stored wait. Anything this build cannot explain is NO wait: a
 * broken field must never hold a card forever, and it must never claim a
 * status the board has no rule for.
 *
 * @param value - the stored field.
 * @returns the wait, or undefined when there is none to trust.
 */
export function normalizeTestInfraWait(value: unknown): TestInfraWait | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.workspaceId !== 'string') return undefined
  if (typeof row.since !== 'number' || !Number.isFinite(row.since)) return undefined
  if (row.status !== 'missing' && row.status !== 'broken') return undefined
  const wait: TestInfraWait = { workspaceId: row.workspaceId, since: row.since, status: row.status }
  if (row.reason !== undefined) {
    if (typeof row.reason !== 'string') return undefined
    const reason = row.reason.trim()
    if (reason !== '') wait.reason = reason.slice(0, TEST_INFRA_WAIT_REASON_LIMIT)
  }
  return wait
}

/** Whether the card waits for the project's test infrastructure. */
export function isWaitingForTestInfra(task: TaskRecord): boolean {
  return normalizeTestInfraWait(task.testInfraWait) !== undefined
}

/** Whether the card is the board's test-infrastructure bootstrap card. */
export function isTestInfraBootstrapCard(task: TaskRecord): boolean {
  return (task.tags ?? []).some(tag => tag.name === TEST_INFRA_BOOTSTRAP_TAG)
}

/**
 * The queue of one workspace: cards the board holds for the infrastructure, in
 * the order the board holds them. Archived cards wait for nothing.
 *
 * @param tasks - all cards of the board.
 * @param workspaceId - the workspace to answer for.
 * @returns the waiting cards.
 */
export function testInfraWaitingTasks(tasks: readonly TaskRecord[], workspaceId: string): TaskRecord[] {
  return tasks.filter(task => task.archivedAt === undefined
    && normalizeTestInfraWait(task.testInfraWait)?.workspaceId === workspaceId)
}

/**
 * The workspace's bootstrap card while it is open. Done and archived cards do
 * not block a second attempt: infrastructure can rot, and then the board asks
 * for it again.
 *
 * @param tasks - all cards of the board.
 * @param workspaceId - the workspace to answer for.
 * @returns the open bootstrap card, when the workspace has one.
 */
export function openTestInfraBootstrap(tasks: readonly TaskRecord[], workspaceId: string): TaskRecord | undefined {
  return tasks.find(task => task.archivedAt === undefined
    && task.status !== 'done'
    && (task.workspaceId ?? '') === workspaceId
    && isTestInfraBootstrapCard(task))
}

/** Whether the workspace already has an open bootstrap card (the dedup). */
export function hasOpenTestInfraBootstrap(tasks: readonly TaskRecord[], workspaceId: string): boolean {
  return openTestInfraBootstrap(tasks, workspaceId) !== undefined
}

/**
 * The card as it waits: the state field plus the display marker, on a copy.
 * The tag rides only when the card's own tag budget has room for it — the
 * FIELD is the wait, the tag is for the eye.
 *
 * @param task - the card the board holds.
 * @param wait - what the board remembers about the hold.
 * @param now - the board's clock.
 * @returns the card, waiting.
 */
export function markTestInfraWaiting(task: TaskRecord, wait: TestInfraWait, now: number): TaskRecord {
  const tags = task.tags ?? []
  const carried = tags.some(tag => tag.name === TEST_INFRA_WAITING_TAG)
  const nextTags = carried || tags.length >= TASK_TAG_LIMIT ? tags : [...tags, { name: TEST_INFRA_WAITING_TAG }]
  return {
    ...task,
    ...(nextTags === tags ? {} : { tags: nextTags }),
    testInfraWait: wait,
    updatedAt: now,
  }
}

/**
 * The card as the queue lets it go: state field and display marker off, on a
 * copy. Any other tag the card carries stays untouched.
 *
 * @param task - the waiting card.
 * @param now - the board's clock.
 * @returns the card, released.
 */
export function clearTestInfraWaiting(task: TaskRecord, now: number): TaskRecord {
  const tags = (task.tags ?? []).filter(tag => tag.name !== TEST_INFRA_WAITING_TAG)
  return { ...task, tags: tags.length === 0 ? undefined : tags, testInfraWait: undefined, updatedAt: now }
}
