/**
 * The isolated checkout of a card.
 *
 * A card that asks for isolation works in its own branch, in its own checkout
 * inside the project — not in the checkout the operator works in. The cases
 * here fix that contract: where the checkout lives, where the run opens, and
 * what the base branch looks like before the merge phase.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host.
 */
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { card, cleanup, respond, scenario, startTheCardRun, type WorkflowScenario } from './harness/workflow.ts'
import { REPOSITORY_TEST_TIMEOUT_MS } from './harness/repository.ts'

/** The scenarios that are still open; every one of them is closed again. */
const open: WorkflowScenario[] = []

afterEach(() => {
  for (const live of open.splice(0)) cleanup(live)
})

/**
 * A scenario with one card that asks for an isolated checkout.
 * @returns the scenario.
 */
function isolatedCard(): WorkflowScenario {
  const live = scenario({ isolationMode: 'worktree' })
  open.push(live)
  return live
}

describe('the isolated checkout of a card', () => {
  it('operator sees the card checkout inside the project', async () => {
    // Given a card that asks for an isolated checkout
    const live = isolatedCard()

    // When the card runs
    const work = await startTheCardRun(live)

    // Then its checkout lives inside the project, beside the operator's own
    const inside = relative(resolve(live.repository.repo), resolve(work.checkout))
    expect(inside.startsWith('..')).toBe(false)
    expect(inside.split(sep).slice(0, 2)).toEqual(['.dsh-tasks-flow', 'worktrees'])
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the card run opened in the card checkout', async () => {
    // Given a card that asks for an isolated checkout
    const live = isolatedCard()

    // When the card runs
    const work = await startTheCardRun(live)

    // Then the session opened in that checkout, and the work was made there
    expect(work.checkout).toBe(live.host.creates[0]?.cwd)
    expect(readFileSync(resolve(work.checkout, 'widget.txt'), 'utf8')).toBe('the work of the card\n')
    // And the operator's own checkout did not see the work yet
    expect(existsSync(resolve(live.repository.repo, 'widget.txt'))).toBe(false)
  }, REPOSITORY_TEST_TIMEOUT_MS)

  it('operator sees the base branch alone until the merge phase', async () => {
    // Given a card that asks for an isolated checkout and whose run is open
    const live = isolatedCard()
    const work = await startTheCardRun(live)

    // Then the base branch still holds the commit it started with
    expect(readFileSync(resolve(live.repository.repo, 'base.txt'), 'utf8')).toBe('base\n')
    expect(existsSync(resolve(live.repository.repo, 'widget.txt'))).toBe(false)
    expect(card(live).isolation?.merge.status).toBe('pending')

    // When the run ends
    await respond(live, work.sessionId, 'completed', { text: 'the widget is added' })

    // Then the merge phase brought the work to the base branch
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(live.repository.readOn('main', 'widget.txt')).toBe('the work of the card\n')
  }, REPOSITORY_TEST_TIMEOUT_MS)
})
