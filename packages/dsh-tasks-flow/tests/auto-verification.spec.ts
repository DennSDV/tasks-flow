/**
 * The project test that follows a merge.
 *
 * A card whose gate says "this work needs a test" and whose test the BOARD
 * takes gets a SEPARATE session that runs in the PROJECT itself — not in the
 * card's checkout — after the branch was merged back. The verdict is
 * structural: it arrives through the board's own test tool, never as prose in
 * the conversation, and a tester that says nothing has not passed anything.
 *
 * A failed test is rolled back with a REVERT COMMIT: the merge stays in the
 * history, the card's branch stays, and the base branch is brought back to the
 * tree it had before the merge. The card then waits in the test column for a
 * person: there is no automatic rework for a red test.
 *
 * A verdict is APPLIED when the tester session ends, not when the tool is
 * called: while the session is alive the card only carries the decision as
 * `recorded`, nothing is closed or rolled back, and the temporary checkout of
 * the tester stays where it is.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host, so every rule these tests certify is
 * the rule the board actually applies.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { createGitRunner } from '../src/host/git-branch.ts'
import { cardLabels } from '../src/client/board/card-view.ts'
import { FakeCommandDispatcher, FakeHost } from './harness/fake-host.ts'

const git = createGitRunner()

/** The real git calls of this spec need more than the five second default. */
const GIT_TEST_TIMEOUT_MS = 60_000

const roots: string[] = []
const NOW = 1_700_000_000_000

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * Creates a throwaway repository on a `main` branch with one committed file.
 * The identity lives in the repository itself, so the machine's global git
 * configuration is never touched.
 */
function createRepository(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-verification-'))
  roots.push(root)
  const repo = join(root, 'repo')
  mkdirSync(repo)
  const initialized = git(repo, ['init', '-b', 'main'])
  if (initialized.code !== 0) {
    git(repo, ['init'])
    git(repo, ['checkout', '-b', 'main'])
  }
  git(repo, ['config', 'user.email', 'tasks-flow@example.invalid'])
  git(repo, ['config', 'user.name', 'Tasks Flow Test'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  git(repo, ['config', 'core.autocrlf', 'false'])
  git(repo, ['config', 'core.eol', 'lf'])
  writeFileSync(join(repo, 'base.txt'), 'base\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', 'initial commit'])
  return { root, repo }
}

/** Writes a file inside a checkout. */
function writeFile(root: string, relativePath: string, content: string): void {
  const path = join(root, relativePath)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** Commits everything in a checkout. */
function commitAllIn(root: string, message: string): void {
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', message])
}

/**
 * A workspace service that knows ONE workspace, on the given path.
 * @param path - the directory the workspace points at.
 * @returns the registry the board resolves the card's workspace through.
 */
function workspaceOn(path: string): TasksFlowWorkspaceRegistry {
  return {
    list: () => [{ id: 'workspace-1', path, title: 'Project', updatedAt: new Date(NOW).toISOString(), sessionIds: [] }],
  } as unknown as TasksFlowWorkspaceRegistry
}

/** The board under test, with the scripted host it talks to. */
interface Scenario {
  /** The operator's own checkout. */
  repo: string
  /** The scripted DSH host. */
  host: FakeHost
  /** The commands the board dispatched into its sessions. */
  commands: FakeCommandDispatcher
  /** The board's own ledger. */
  ledger: HostTaskLedger
  /** The board under test. */
  service: TasksFlowHostService
}

/**
 * A board with one card that owes an automatic project test.
 * @returns the scenario.
 */
function scenario(): Scenario {
  const sandbox = createRepository()
  const host = new FakeHost({ now: () => NOW })
  const commands = new FakeCommandDispatcher()
  const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
  ledger.applyRequest('seed', {
    kind: 'create',
    id: 'card-1',
    input: {
      title: 'Add the widget',
      description: '',
      prompt: 'do the work',
      workspaceId: 'workspace-1',
      isolationMode: 'worktree',
    },
  })
  // The test gate is a card field, and it says both that a test is owed and
  // that the board takes it.
  ledger.applyRequest('seed-gates', {
    kind: 'update',
    taskId: 'card-1',
    patch: { needTest: true, needTestMode: 'auto' },
  })
  const service = new TasksFlowHostService(host.gateway, {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: () => NOW,
    commandDispatcher: commands,
    workspaceRegistry: workspaceOn(sandbox.repo),
  })
  return { repo: sandbox.repo, host, commands, ledger, service }
}

/** Drain the fire-and-forget launch chain. */
async function flushLaunchChain(): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()
}

/** Poll the board the way its own timer does. */
async function poll(service: TasksFlowHostService): Promise<void> {
  await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()
}

/**
 * Run the card and let its session do the work: the run opens the card's own
 * checkout, the work is committed there, and the run then ends. The branch is
 * merged back into the base branch, and the project test opens.
 * @param live - the scenario.
 * @returns the session the card's work ran in.
 */
async function workOnTheCard(live: Scenario): Promise<string> {
  live.service.apply('run-card', { kind: 'run', taskId: 'card-1' })
  await flushLaunchChain()
  const sessionId = live.host.creates[0]?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  const checkout = live.host.creates[0].cwd
  if (checkout === undefined) throw new Error('the card run opened no checkout')
  writeFile(checkout, 'widget.txt', 'the work of the card\n')
  commitAllIn(checkout, 'the work of the card')
  live.host.respond(sessionId, 'completed', { text: 'the widget is added' })
  await poll(live.service)
  return sessionId
}

/**
 * Deliver a verdict through the board's own test tool, the way a tester
 * session does.
 * @param live - the scenario.
 * @param passed - whether every gate of the project passed.
 * @param reason - what the tester found.
 * @param failedChecks - the gates that failed.
 * @returns what the tool answered.
 */
async function verify(
  live: Scenario,
  passed: boolean,
  reason: string,
  failedChecks: string[] = [],
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_verify')
  if (tool === undefined) throw new Error('the board declares no test tool')
  return await tool.execute({ taskId: 'card-1', passed, reason, failedChecks }, {} as never) as Record<string, unknown>
}

/** The tester session the board opened, if it opened one. */
function testerSession(live: Scenario): { sessionId: string; cwd?: string } | undefined {
  return live.host.creates[1]
}

/**
 * End the tester session and let the board read that it ended.
 *
 * This is the moment a recorded verdict is applied, so a case that wants the
 * verdict carried out calls this after the tester has spoken.
 *
 * @param live - the scenario.
 */
async function endTheTest(live: Scenario): Promise<void> {
  const tester = testerSession(live)
  if (tester === undefined) throw new Error('the board opened no tester session')
  live.host.respond(tester.sessionId, 'completed', { text: 'the test is over' })
  await poll(live.service)
}

/**
 * Reads a checkout the way a fingerprint reads it: every file it holds, with
 * its content.
 *
 * The board's own directory is skipped: it belongs to the board, not to the
 * project, and it changes whenever a card gets a checkout.
 *
 * @param root - the checkout to read.
 * @returns the fingerprint of the checkout: the path of every file and its
 * content.
 */
function snapshotOfCheckout(root: string): Record<string, string> {
  const snapshot: Record<string, string> = {}
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      const key = relative(root, path).replace(/\\/g, '/')
      if (key.startsWith('.git') || key.startsWith('.dsh-tasks-flow')) continue
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!entry.isFile()) continue
      snapshot[key] = readFileSync(path).toString('base64')
    }
  }
  walk(root)
  return snapshot
}

/** The card as the board holds it right now. */
function card(live: Scenario): {
  status?: string
  isolation?: {
    merge: { status: string; commit?: string }
    verification?: { status: string; reason: string; failedChecks: string[]; revert?: { status: string; commit?: string; message?: string } }
  }
  runResults?: Array<{ summary?: string; steps?: string[] }>
} {
  const record = live.ledger.getTask('card-1')
  if (record === undefined) throw new Error('the board holds no card')
  return record
}

describe('a card whose merge the board tests in the project', () => {
  it('operator sees the tester run in a temporary checkout of the base branch', async () => {
    // Given a card that owes an automatic project test and a run that did the work
    const live = scenario()
    await workOnTheCard(live)

    // When the run settled and the branch was merged back
    // Then the work is in the base branch and the card waits in the test column
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(card(live).status).toBe('test')

    // And a SEPARATE session opened in a TEMPORARY checkout of the base
    // branch, not in the card's checkout and not in the operator's checkout
    expect(live.host.creates).toHaveLength(2)
    const tester = testerSession(live)
    expect(tester?.sessionId).not.toBe(live.host.creates[0].sessionId)
    const testerCwd = String(tester?.cwd ?? '').replace(/\\/g, '/')
    expect(testerCwd).not.toBe(live.repo.replace(/\\/g, '/'))
    expect(testerCwd).toContain('test-card-1')
    expect(existsSync(testerCwd)).toBe(true)
    // And the checkout holds the merged work
    expect(git(testerCwd, ['rev-parse', 'HEAD']).stdout.trim()).toBe(card(live).isolation?.merge.commit)

    // And it is told which gates to run and how to deliver the verdict
    const brief = live.host.prompts.find(prompt => prompt.sessionId === tester?.sessionId)
    expect(brief?.text).toContain('typecheck')
    expect(brief?.text).toContain('emoji:check')
    expect(brief?.text).toContain('tasks_flow_verify')
    // And it may not change the project
    expect(brief?.text).toContain('Do not edit the source files')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the operator checkout stay byte-identical through the whole workflow', async () => {
    // Given a card that owes an automatic project test and a run that did the work
    const live = scenario()
    const before = snapshotOfCheckout(live.repo)

    // When the card runs, the branch is merged back and the tester works
    await workOnTheCard(live)
    const tester = testerSession(live)
    const during = snapshotOfCheckout(live.repo)

    // Then the operator's checkout holds exactly the same files, byte for byte
    expect(during).toEqual(before)
    expect(tester?.sessionId ?? '').toContain('fake-session')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the operator checkout stay byte-identical when a red test rolls the merge back', async () => {
    // Given a card that owes an automatic project test
    const live = scenario()
    const before = snapshotOfCheckout(live.repo)

    // When the card runs, the branch is merged back, the tester reports a broken
    // build and its session ends
    await workOnTheCard(live)
    await verify(live, false, 'the build is broken', ['build'])
    await endTheTest(live)

    // Then the rollback went through in a temporary checkout
    expect(card(live).isolation?.verification?.revert?.status).toBe('reverted')

    // And the operator's checkout holds exactly the same files, byte for byte
    expect(snapshotOfCheckout(live.repo)).toEqual(before)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card done when the project test passed', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)

    // When the tester passes the project through the board's test tool and its
    // session ends
    const answer = await verify(live, true, 'every gate of the project passed')
    await endTheTest(live)

    // Then the verdict was recorded when it was delivered, and the card is done
    // once the session ended: the project works with the merged work in it
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(card(live).isolation?.verification?.status).toBe('passed')
    expect(card(live).status).toBe('done')
    // And the temporary checkout of the tester is gone
    expect(existsSync(String(testerSession(live)?.cwd ?? ''))).toBe(false)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the merge rolled back with a revert commit when the test failed', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)
    const mergeCommit = card(live).isolation?.merge.commit
    expect(mergeCommit).toMatch(/^[0-9a-f]{7,40}$/)

    // When the tester reports a failed gate and its session ends
    const answer = await verify(live, false, 'the build is broken', ['build'])
    await endTheTest(live)

    // Then the merge is rolled back with a commit ON TOP of it, not a reset
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    const revert = card(live).isolation?.verification?.revert
    expect(revert?.status).toBe('reverted')
    expect(revert?.commit).toMatch(/^[0-9a-f]{7,40}$/)
    const log = git(live.repo, ['log', '--format=%H %P %s'])
    expect(log.stdout).toContain(mergeCommit!)
    // The rollback commit sits on top of the merge, and the merge is still there
    expect(log.stdout.split(/\r?\n/)[0]).toContain(mergeCommit!)
    // And the tree is back to what it was before the merge
    expect(existsSync(join(live.repo, 'widget.txt'))).toBe(false)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card waiting in the test column after a failed test', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)

    // When the tester reports a failed gate and its session ends
    await verify(live, false, 'the build is broken', ['build'])
    await endTheTest(live)

    // Then the card stays in the test column for a person, with a label that says it
    expect(card(live).status).toBe('test')
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.testFailed')
    // And nothing was reworked automatically: the card ran exactly once
    expect(card(live).status).not.toBe('running')
    // And the reason is written into the card's own report history
    const results = card(live).runResults ?? []
    expect(results.length).toBeGreaterThan(0)
    expect(results[results.length - 1].summary).toContain('build')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card branch kept after a failed test', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)
    const branch = live.ledger.getTask('card-1')!.isolation!.branch

    // When the tester reports a failed gate and its session ends
    await verify(live, false, 'the build is broken', ['build'])
    await endTheTest(live)

    // Then the branch of the card is still there: the work is never thrown away
    expect(git(live.repo, ['show-ref', '--verify', '--quiet', 'refs/heads/' + branch]).code).toBe(0)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees no rollback when the project moved on since the merge', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)
    // And somebody else committed into the project after the merge
    git(live.repo, ['commit', '--allow-empty', '-m', 'somebody else landed a commit'])

    // When the tester reports a failed gate and its session ends
    const answer = await verify(live, false, 'the build is broken', ['build'])
    await endTheTest(live)

    // Then the board did not touch the project and said why
    expect(answer.outcome).toBe('recorded')
    const revert = card(live).isolation?.verification?.revert
    expect(revert?.status).toBe('refused')
    expect(revert?.message).toContain('moved on')
    // And the card still waits for a person, with the reason in its report
    expect(card(live).status).toBe('test')
    const results = card(live).runResults ?? []
    expect(results[results.length - 1].summary).toContain('NOT rolled back')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card not completed when the tester said nothing', async () => {
    // Given a card that owes an automatic project test and a merged card
    const live = scenario()
    await workOnTheCard(live)

    // When the tester session ends without calling the test tool
    live.host.respond(testerSession(live)!.sessionId, 'completed', { text: 'looks fine to me' })
    await poll(live.service)

    // Then the project was not tested: silence is never a pass
    expect(card(live).isolation?.verification?.status).toBe('silent')
    expect(card(live).status).toBe('test')
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.testSilent')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a verdict refused when the card owes no test', async () => {
    // Given a card that is not waiting for a verdict
    const live = scenario()
    live.service.apply('run-card', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()

    // When somebody delivers a verdict for it anyway
    const answer = await verify(live, true, 'the project is fine')

    // Then the board refuses it
    expect(answer.ok).toBe(false)
    expect(String(answer.code)).toBe('verification-refused')
    expect(card(live).isolation?.verification).toBeUndefined()
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
