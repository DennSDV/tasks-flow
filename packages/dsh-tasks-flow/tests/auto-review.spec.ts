/**
 * The automatic review of a card's own work.
 *
 * A card whose gate says "this work needs a review" and whose review the BOARD
 * takes gets a SEPARATE session that judges the change before the branch is
 * merged back. The verdict is structural: it arrives through the board's own
 * review tool, never as prose in the conversation, and a reviewer that says
 * nothing has not approved anything.
 *
 * The scenario runs against the REAL board (real ledger, real host service,
 * real git) with a scripted DSH host, so every rule these tests certify is
 * the rule the board actually applies.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { createGitRunner } from '../src/host/git-branch.ts'
import { cardLabels } from '../src/client/board/card-view.ts'
import { FakeCommandDispatcher, FakeHost, type FakeTurnOutcome } from './harness/fake-host.ts'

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
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-review-'))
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
 * A board with one card that owes an automatic review of its own work.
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
  // The review gate is a card field, and it says both that a review is owed
  // and that the board takes it.
  ledger.applyRequest('seed-gates', {
    kind: 'update',
    taskId: 'card-1',
    patch: { needReview: true, reviewLevel: 'full' },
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
 * checkout, the work is committed there, and the run then ends.
 * @param live - the scenario.
 * @param options.openQuestions - the questions the run leaves for a human.
 * @returns the session the card's work ran in.
 */
async function workOnTheCard(live: Scenario, options: { openQuestions?: string[] } = {}): Promise<string> {
  live.service.apply('run-card', { kind: 'run', taskId: 'card-1' })
  await flushLaunchChain()
  const sessionId = live.host.creates[0]?.sessionId
  if (sessionId === undefined) throw new Error('the card run opened no session')
  const checkout = live.host.creates[0].cwd
  if (checkout === undefined) throw new Error('the card run opened no checkout')
  writeFile(checkout, 'widget.txt', 'the work of the card\n')
  commitAllIn(checkout, 'the work of the card')
  // The run reports what it produced, while the run is still open.
  live.service.apply('report-card', {
    kind: 'report-result',
    taskId: 'card-1',
    operation: 'record',
    record: {
      resultId: 'result-1',
      summary: 'the widget is added',
      steps: ['wrote widget.txt'],
      files: ['widget.txt'],
      commits: ['the work of the card'],
      ...(options.openQuestions === undefined ? {} : { openQuestions: options.openQuestions }),
    },
  })
  live.host.respond(sessionId, 'completed', { text: 'the widget is added' })
  await poll(live.service)
  return sessionId
}

/**
 * Deliver a verdict through the board's own review tool, the way a reviewer
 * session does.
 * @param live - the scenario.
 * @param approved - whether the work may be merged.
 * @param reason - what the reviewer found.
 * @returns what the tool answered.
 */
async function review(
  live: Scenario,
  approved: boolean,
  reason: string,
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_review')
  if (tool === undefined) throw new Error('the board declares no review tool')
  return await tool.execute({ taskId: 'card-1', approved, reason }, {} as never) as Record<string, unknown>
}

/** The card as the board holds it right now. */
function card(live: Scenario): {
  status?: string
  isolation?: { merge: { status: string }; review?: { status: string; round: number; decision?: string; reason?: string } }
  executions: unknown[]
} {
  const record = live.ledger.getTask('card-1')
  if (record === undefined) throw new Error('the board holds no card')
  return record
}

/** The levels a card's review may run at. */
type ReviewLevel = 'light' | 'standard' | 'full'

/** A board under test that also records the masks it applies to reviewers. */
interface LevelScenario extends Scenario {
  /** Every mask the board applied to a review session. */
  readonly masks: Array<{ sessionId: string; allow: readonly string[]; promptsAtMask: number }>
}

/**
 * A board with one card under a feature, reviewed at the given level.
 *
 * The card is a TASK under a feature, so the brief has a parent feature to
 * carry, and the board masks the reviewer of a light review the way a
 * deployment does: the mask keeps the review tool and nothing else.
 *
 * @param level - the level the card is reviewed at.
 * @returns the scenario.
 */
function levelScenario(level: ReviewLevel): LevelScenario {
  const sandbox = createRepository()
  const host = new FakeHost({ now: () => NOW })
  const commands = new FakeCommandDispatcher()
  const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
  ledger.applyRequest('seed-feature', {
    kind: 'create',
    id: 'feature-1',
    input: {
      title: 'The widget feature',
      description: 'the feature wants the widget on the main window',
      prompt: 'build the widget feature',
      expectedResult: 'the widget is on the main window',
      workspaceId: 'workspace-1',
      isolationMode: 'off',
    },
  })
  ledger.applyRequest('seed', {
    kind: 'create',
    id: 'card-1',
    input: {
      title: 'Add the widget',
      description: 'the card asks for the widget file',
      prompt: 'do the work',
      expectedResult: 'the widget file exists and says what it says',
      workspaceId: 'workspace-1',
      isolationMode: 'worktree',
      parentId: 'feature-1',
    },
  })
  ledger.applyRequest('seed-gates', {
    kind: 'update',
    taskId: 'card-1',
    patch: { needReview: true, reviewLevel: level },
  })
  const masks: Array<{ sessionId: string; allow: readonly string[]; promptsAtMask: number }> = []
  const service = new TasksFlowHostService(host.gateway, {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: () => NOW,
    commandDispatcher: commands,
    workspaceRegistry: workspaceOn(sandbox.repo),
    reviewToolMask: {
      probe: () => {},
      apply: (sessionId: string, allow: readonly string[]) => {
        masks.push({ sessionId, allow: [...allow], promptsAtMask: host.prompts.length })
      },
    },
  })
  return { repo: sandbox.repo, host, commands, ledger, service, masks }
}

/**
 * The brief the reviewer of the given scenario read.
 * @param live - the scenario.
 * @returns the text of the reviewer's first prompt.
 */
function reviewerBrief(live: Scenario): string {
  const sessionId = live.host.creates[1]?.sessionId
  if (sessionId === undefined) throw new Error('the card opened no reviewer session')
  const brief = live.host.prompts.find(prompt => prompt.sessionId === sessionId)
  if (brief === undefined) throw new Error('the reviewer read no brief')
  return brief.text
}

/**
 * End the session of the review the card is under, and let the board read that
 * it ended.
 *
 * A verdict is applied at the END of the reviewer session, so a case that wants
 * the verdict carried out has to close the session that delivered it.
 *
 * @param live - the scenario.
 * @param outcome - how the reviewer session ends.
 */
async function endTheReview(live: Scenario, outcome: FakeTurnOutcome = 'completed'): Promise<void> {
  const sessionId = live.ledger.getTask('card-1')?.isolation?.review?.sessionId
  if (sessionId === undefined) throw new Error('the card carries no reviewer session')
  live.host.respond(sessionId, outcome)
  await poll(live.service)
}

describe('a card whose work the board reviews', () => {
  it('operator sees the work merged back after the approving reviewer ends', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    const cardSession = await workOnTheCard(live)

    // When the run settled, the branch waits for the verdict and a reviewer opens
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')
    expect(live.host.creates).toHaveLength(2)
    expect(live.host.creates[1].sessionId).not.toBe(cardSession)

    // And the reviewer approves the work through the board's review tool
    const answer = await review(live, true, 'the widget does what the card asked')

    // Then the verdict is RECORDED only: the reviewer session is still running,
    // so the branch is not merged and the card does not claim an approval
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(card(live).isolation?.review?.status).toBe('recorded')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')

    // And when that session ends, the branch is merged back into the base branch
    // and the card is done
    await endTheReview(live)
    expect(card(live).isolation?.review?.status).toBe('approved')
    expect(card(live).isolation?.merge.status).toBe('merged')
    expect(card(live).status).toBe('done')
    // And the work of the card is in the base branch, not in the checkout of the operator
    expect(git(live.repo, ['show', 'refs/heads/main:widget.txt']).stdout).toBe('the work of the card\n')
    expect(existsSync(join(live.repo, 'widget.txt'))).toBe(false)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the reviewer told what to judge and what to call', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    await workOnTheCard(live)

    // When the reviewer session was opened
    const brief = live.host.prompts.find(prompt => prompt.sessionId === live.host.creates[1].sessionId)

    // Then it is told the branches, the diff, the run result, and the tool that carries the verdict
    expect(brief?.text).toContain('base branch')
    expect(brief?.text).toContain('card branch')
    expect(brief?.text).toContain('widget.txt')
    expect(brief?.text).toContain('the widget is added')
    expect(brief?.text).toContain('tasks_flow_review')
    // And the reviewer may not change anything
    expect(live.commands.commands).toEqual([
      { sessionId: live.host.creates[1].sessionId, line: '/permission read-only' },
    ])
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the work sent back once when the review rejected it', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    const cardSession = await workOnTheCard(live)

    // When the reviewer rejects the work
    const answer = await review(live, false, 'the widget has no test')
    await flushLaunchChain()

    // Then the rejection is recorded and no rework has been sent yet: the reviewer
    // is still reading the checkout the work lives in
    expect(answer.ok).toBe(true)
    expect(answer.outcome).toBe('recorded')
    expect(card(live).isolation?.review?.status).toBe('recorded')
    expect(card(live).isolation?.review?.decision).toBe('rejected')
    expect(live.host.creates).toHaveLength(2)
    expect(card(live).executions).toHaveLength(1)
    expect(live.host.prompts.filter(prompt => prompt.sessionId === cardSession)).toHaveLength(1)
    expect(card(live).isolation?.merge.status).toBe('pending')

    // And when the reviewer session ends, the work is sent back exactly once, in
    // the very session it happened in
    await endTheReview(live)
    await flushLaunchChain()
    expect(card(live).isolation?.review?.status).toBe('rejected')
    expect(card(live).isolation?.review?.round).toBe(1)
    expect(card(live).executions).toHaveLength(2)
    const cardPrompts = live.host.prompts.filter(prompt => prompt.sessionId === cardSession)
    expect(cardPrompts).toHaveLength(2)
    expect(cardPrompts[1].text).toContain('the widget has no test')
    // And the work is still off the base branch
    expect(card(live).isolation?.merge.status).toBe('pending')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card reviewed again after the rework', async () => {
    // Given a card whose work the first reviewer rejected
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await flushLaunchChain()

    // When the rework finished and the card was reviewed again
    live.host.respond(cardSession, 'completed', { text: 'the widget has a test now' })
    await poll(live.service)

    // Then a second reviewer session judges the work, and it is a new round
    expect(live.host.creates).toHaveLength(3)
    expect(live.host.creates[2].sessionId).not.toBe(cardSession)
    expect(card(live).isolation?.review?.round).toBe(2)
    expect(card(live).status).toBe('review')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card waiting in review after a second rejection', async () => {
    // Given a card whose work two reviewers rejected
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await flushLaunchChain()
    live.host.respond(cardSession, 'completed', { text: 'the widget has a test now' })
    await poll(live.service)
    // When the second reviewer rejected the work as well
    const answer = await review(live, false, 'the widget still has no test')
    expect(answer.outcome).toBe('recorded')
    await endTheReview(live)
    await flushLaunchChain()

    // Then the card waits in the review column for a human, with a label
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.review?.status).toBe('rejected')
    expect(card(live).isolation?.review?.round).toBe(2)
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.reviewRejected')
    // And the work was sent back exactly once, never twice
    expect(card(live).executions).toHaveLength(2)
    expect(live.host.prompts.filter(prompt => prompt.sessionId === cardSession)).toHaveLength(2)
    // And the work is still off the base branch
    expect(card(live).isolation?.merge.status).toBe('pending')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the work not merged when the reviewer said nothing', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    await workOnTheCard(live)

    // When the reviewer session ended without calling the review tool
    live.host.respond(live.host.creates[1].sessionId, 'completed', { text: 'looks fine to me' })
    await poll(live.service)

    // Then the work was not approved: it is not in the base branch
    expect(card(live).isolation?.review?.status).toBe('silent')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(live.host.creates).toHaveLength(2)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a verdict refused when the card owes no review', async () => {
    // Given a card that is not waiting for a verdict
    const live = scenario()
    live.service.apply('run-card', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()

    // When somebody delivers a verdict for it anyway
    const answer = await review(live, true, 'the work is fine')

    // Then the board refuses it and the work stays off the base branch
    expect(answer.ok).toBe(false)
    expect(String(answer.code)).toBe('review-refused')
    expect(card(live).isolation?.review).toBeUndefined()
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the work not merged when the reviewer session crashed', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    const cardSession = await workOnTheCard(live)

    // When the reviewer session ends in an error without delivering a verdict
    await endTheReview(live, 'error')
    await flushLaunchChain()

    // Then the board names the crash instead of forgetting the session, and the
    // card goes to neither side: not merged, not sent back for a fault of nobody
    expect(card(live).isolation?.review?.status).toBe('crashed')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')
    expect(card(live).executions).toHaveLength(1)
    expect(live.host.prompts.filter(prompt => prompt.sessionId === cardSession)).toHaveLength(1)
    // And the card says so to the operator
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.reviewCrashed')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a verdict refused from a session that is not the reviewer', async () => {
    // Given a card whose first review rejected the work and whose rework is running
    const live = scenario()
    await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await flushLaunchChain()

    // When the card's own work session tries to deliver the review verdict
    const answer = await review(live, true, 'the widget has a test now')

    // Then the board refuses it: no reviewer session is running, and the session
    // that made the work is not the session asked to judge it
    expect(answer.ok).toBe(false)
    expect(String(answer.code)).toBe('review-refused')
    expect(card(live).isolation?.review?.status).toBe('rejected')
    expect(card(live).isolation?.merge.status).toBe('pending')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('a card reviewed at a level', () => {
  it('operator sees the light reviewer told the account of the work and shown no code', async () => {
    // Given a card reviewed at the light level
    const live = levelScenario('light')

    // When the work was done and reported, and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer is told what the card asked for, what the feature wants,
    // what the run reported and which questions the card already carries
    expect(brief).toContain('the card asks for the widget file')
    expect(brief).toContain('do the work')
    expect(brief).toContain('the widget file exists and says what it says')
    expect(brief).toContain('The widget feature')
    expect(brief).toContain('the feature wants the widget on the main window')
    expect(brief).toContain('the widget is added')
    expect(brief).toContain('is the widget shown on the main window?')
    // And the facts the board computed about the change are there
    expect(brief).toContain('widget.txt')
    expect(brief).toContain('the work of the card')
    // And the change itself is NOT there: the light reviewer judges the account
    expect(brief).not.toContain('diff --git')
    expect(brief).not.toContain('+++ b/widget.txt')
    expect(brief).not.toContain('base branch (where the work will be merged)')
    // And the reviewer is told the tool it has and the rules every level shares
    expect(brief).toContain('Your only tool is tasks_flow_review')
    expect(brief).toContain('A non-critical remark is not a verdict')
    expect(brief).toContain('The evidence rule')
    expect(brief).toContain('Never repeat the open questions this card already carries')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the light reviewer hold nothing but the review tool', async () => {
    // Given a card reviewed at the light level
    const live = levelScenario('light')

    // When the work was done and the reviewer opened
    await workOnTheCard(live)
    const reviewer = live.host.creates[1]
    if (reviewer === undefined) throw new Error('the card opened no reviewer session')

    // Then the reviewer session was masked down to the review tool alone, and
    // the mask came before the first prompt of that session
    expect(live.masks).toHaveLength(1)
    expect(live.masks[0].sessionId).toBe(reviewer.sessionId)
    expect(live.masks[0].allow).toEqual(['tasks_flow_review'])
    const promptIndex = live.host.prompts.findIndex(prompt => prompt.sessionId === reviewer.sessionId)
    expect(promptIndex).toBeGreaterThanOrEqual(live.masks[0].promptsAtMask)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the standard reviewer told the change, the card and the limits', async () => {
    // Given a card reviewed at the standard level
    const live = levelScenario('standard')

    // When the work was done and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer reads today's brief: the branches, the changed files and the diff
    expect(brief).toContain('base branch')
    expect(brief).toContain('card branch')
    expect(brief).toContain('widget.txt')
    expect(brief).toContain('diff --git')
    // And it is told the card, the questions and the rules of the level
    expect(brief).toContain('the card asks for the widget file')
    expect(brief).toContain('is the widget shown on the main window?')
    expect(brief).toContain('You may NOT run tests')
    expect(brief).toContain('A non-critical remark is not a verdict')
    expect(brief).toContain('The evidence rule')
    // And it is NOT the light reviewer: it may read the project
    expect(brief).not.toContain('Your only tool is tasks_flow_review')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the full reviewer told the change and the card without limits', async () => {
    // Given a card reviewed at the full level
    const live = levelScenario('full')

    // When the work was done and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer reads today's brief and the card's own request
    expect(brief).toContain('base branch')
    expect(brief).toContain('card branch')
    expect(brief).toContain('diff --git')
    expect(brief).toContain('the card asks for the widget file')
    expect(brief).toContain('is the widget shown on the main window?')
    // And it works without the limits of the standard level
    expect(brief).not.toContain('You may NOT run tests')
    expect(brief).not.toContain('Your only tool is tasks_flow_review')
    // And the reviewer of a full review is not masked
    expect(live.masks).toHaveLength(0)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
