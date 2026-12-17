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
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { DEFAULT_TEXT_LIMITS } from '../src/core/text-limits.ts'
import type { ReviewOutputSettings } from '../src/core/review-settings.ts'
import { buildTasksFlowTools } from '../src/host/agent-tools.ts'
import { TASKS_FLOW_LIGHT_REVIEW_PRESET_ID } from '../src/light-reviewer-preset.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import type { ModelCatalogView } from '../src/core/model-catalog.ts'
import { createGitRunner } from '../src/host/git-branch.ts'
import { cardLabels } from '../src/client/board/card-view.ts'
import type { TestMode } from '../src/core/test-gate.ts'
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
 * @param options.outcomeLength - the length the operator configured for the
 * short outcome of a run result; absent means the board's own default.
 * @param options.model - a model route the card pins for its executions.
 * @param options.reasoningEffort - a reasoning level the card pins alongside it.
 * @param options.catalog - the host model catalog the board resolves levels against.
 * @param options.testMode - the test gate of the card, when it owes a test.
 * @param options.boardTest - the script the board runs its own test with.
 * @returns the scenario.
 */
function scenario(options: {
  outcomeLength?: number
  model?: string
  reasoningEffort?: string
  catalog?: ModelCatalogView
  testMode?: TestMode
  boardTest?: { command: string; reportPath?: string; timeoutMinutes?: number }
} = {}): Scenario {
  const sandbox = createRepository()
  const host = new FakeHost({ now: () => NOW })
  const commands = new FakeCommandDispatcher()
  const limits = options.outcomeLength === undefined
    ? undefined
    : { ...DEFAULT_TEXT_LIMITS, runResultResultMaxLength: options.outcomeLength }
  const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW,
    limits === undefined ? undefined : { textLimits: () => limits })
  ledger.applyRequest('seed', {
    kind: 'create',
    id: 'card-1',
    input: {
      title: 'Add the widget',
      description: '',
      prompt: 'do the work',
      workspaceId: 'workspace-1',
      isolationMode: 'worktree',
      ...(options.model === undefined ? {} : { model: options.model }),
      ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
    },
  })
  // The review gate is a card field, and it says both that a review is owed
  // and that the board takes it.
  ledger.applyRequest('seed-gates', {
    kind: 'update',
    taskId: 'card-1',
    patch: {
      needReview: true,
      reviewLevel: 'full',
      ...(options.testMode === undefined ? {} : { testMode: options.testMode }),
    },
  })
  const service = new TasksFlowHostService(host.gateway, {
    ledger,
    power: new PowerInhibitor({ platform: 'linux' }),
    now: () => NOW,
    commandDispatcher: commands,
    workspaceRegistry: workspaceOn(sandbox.repo),
    ...(limits === undefined ? {} : { textLimits: () => limits }),
    ...(options.catalog === undefined ? {} : { modelCatalog: async () => options.catalog }),
    ...(options.boardTest === undefined
      ? {}
      : {
        boardTestSettings: () => ({
          command: options.boardTest?.command ?? '',
          reportPath: options.boardTest?.reportPath ?? 'board-test-report.json',
          timeoutMinutes: options.boardTest?.timeoutMinutes ?? 5,
        }),
      }),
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
 * @param options.result - the short outcome the run wrote, when it wrote one.
 * @returns the session the card's work ran in.
 */
async function workOnTheCard(
  live: Scenario,
  options: { openQuestions?: string[]; result?: string } = {},
): Promise<string> {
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
      ...(options.result === undefined ? {} : { result: options.result }),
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
  isolation?: { merge: { status: string }; review?: { status: string; round: number; decision?: string; reason?: string; sessionId?: string } }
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
 * @param output - the board's review-output settings, when the operator set them.
 * @param skills - the skills the card names for its runs, when it names any.
 * @param presets - the agent presets the fake host serves, when it serves any.
 * @returns the scenario.
 */
function levelScenario(level: ReviewLevel, output?: ReviewOutputSettings, skills?: string[], presets?: string[]): LevelScenario {
  const sandbox = createRepository()
  const host = new FakeHost({ now: () => NOW, ...(presets === undefined ? {} : { presets }) })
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
      ...(skills === undefined ? {} : { skills }),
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
    ...(output === undefined ? {} : { reviewOutputSettings: () => output }),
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

/**
 * The board's own test script, which holds the test until the case releases
 * it: the script leaves a mark and waits for the file that lets it go on.
 */
const HELD_TEST_COMMAND = 'node -e "const fs=require(\'fs\');fs.writeFileSync(\'started.txt\',\'started\');'
  + 'while(!fs.existsSync(\'release.txt\')){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)};'
  + 'fs.writeFileSync(process.env.TASKS_FLOW_TEST_REPORT,JSON.stringify({checks:[{name:\'board\',status:\'passed\'}]}))"'

/**
 * Wait until a path shows up on the disk.
 *
 * @param path - the path to wait for.
 * @param timeoutMs - how long the case waits.
 */
async function waitForPath(path: string, timeoutMs = 30_000): Promise<void> {
  await vi.waitFor(() => { expect(existsSync(path)).toBe(true) }, { timeout: timeoutMs })
}

/**
 * Wait until the card stands in the column the case waits for.
 *
 * @param live - the scenario.
 * @param status - the column the card has to reach.
 */
async function waitForStatus(live: Scenario, status: string): Promise<void> {
  await vi.waitFor(() => { expect(live.ledger.getTask('card-1')?.status).toBe(status) }, { timeout: 30_000 })
}

/**
 * Wait until the board's own script is not at work on the card any more.
 *
 * @param live - the scenario.
 */
async function waitForTestIdle(live: Scenario): Promise<void> {
  await vi.waitFor(() => { expect(live.ledger.getTask('card-1')?.testRunning).not.toBe(true) }, { timeout: 30_000 })
}

describe('a card whose work the board reviews', () => {
  it('operator whose card pins a declared model and level sees the reviewer run at the same pair', async () => {
    // Given a card pinned to a model whose catalog declares the level, and a run that did the work
    const live = scenario({
      model: 'deepseek/deepseek-reasoner',
      reasoningEffort: 'high',
      catalog: {
        groups: [{
          id: 'deepseek',
          models: [{
            id: 'deepseek-reasoner',
            reasoning: { efforts: [{ id: 'high' }, { id: 'low' }], defaultEffort: 'low' },
          }],
        }],
      },
    })
    await workOnTheCard(live)

    // When the reviewer session of that card was composed
    const cardSession = live.host.creates[0]?.sessionId
    const reviewerSession = live.host.creates[1]?.sessionId

    // Then both sessions are selected at the card's route AND at its level: the
    // review launch resolves the effort against the same catalog the run froze,
    // instead of withholding a level the route really declares for want of the read.
    expect(live.host.modelSelections.filter(s => s.sessionId === cardSession)).toEqual([
      { sessionId: cardSession, provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    ])
    expect(live.host.modelSelections.filter(s => s.sessionId === reviewerSession)).toEqual([
      { sessionId: reviewerSession, provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    ])
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator who configured a long short outcome sees a long report reach the reviewer', async () => {
    // Given a board whose operator configured a long short outcome for a run result
    const live = scenario({ outcomeLength: 1200 })

    // And a run that wrote a conclusion of a thousand characters
    await workOnTheCard(live, { result: 'x'.repeat(1000) })

    // When the run settled
    // Then the report passed the board's own check and a reviewer opened
    expect(live.host.creates).toHaveLength(2)
    expect(card(live).status).toBe('review')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a report the board cut sent back to the work session asking for a rephrase', async () => {
    // Given a board whose operator configured a short outcome for a run result
    const live = scenario({ outcomeLength: 100 })

    // When a run wrote a conclusion of three hundred characters and the board
    // checked the report of that run
    const sessionId = await workOnTheCard(live, { result: 'x'.repeat(300) })
    await flushLaunchChain()

    // Then no reviewer opened: the report was sent back before a reviewer
    expect(live.host.creates).toHaveLength(1)
    // And the work session was asked to say it again within the limit
    const prompts = live.host.prompts.filter(prompt => prompt.sessionId === sessionId)
    expect(prompts).toHaveLength(2)
    expect(prompts[1].text).toContain('cut')
    expect(prompts[1].text).toContain('rephrase')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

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

  it('operator sees the card leave the review column before the board test starts', async () => {
    // Given a card that owes an automatic review AND an automatic test, whose
    // test script holds on until the case releases it
    const live = scenario({
      testMode: 'auto',
      boardTest: { command: HELD_TEST_COMMAND, reportPath: 'board-test-report.json', timeoutMinutes: 5 },
    })
    await workOnTheCard(live)

    // When the reviewer approves the work and its session ends
    await review(live, true, 'the widget does what the card asked')
    await endTheReview(live)

    // Then the board's own test runs
    const checkout = join(live.repo, '.dsh-tasks-flow', 'worktrees', 'test-card-1')
    await waitForPath(join(checkout, 'started.txt'))

    try {
      // And the card already stands in the column of the stage that runs now:
      // the review is behind it, so the card waits in the test column and not
      // in the review column it was judged in
      expect(live.ledger.getTask('card-1')?.status).toBe('test')
    } finally {
      // The held script never ends on its own: the case releases it, whatever
      // the case above concluded.
      writeFileSync(join(checkout, 'release.txt'), 'go\n')
      await waitForTestIdle(live)
    }

    // And when the test is released and comes out green, the card is done
    await waitForStatus(live, 'done')
    expect(card(live).status).toBe('done')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the reviewer told the card id and nothing of the card itself', async () => {
    // Given a card that owes an automatic review and a run that did the work
    const live = scenario()
    await workOnTheCard(live)

    // When the reviewer session was opened
    const brief = live.host.prompts.find(prompt => prompt.sessionId === live.host.creates[1].sessionId)

    // Then it is told which card it judges and how the verdict is delivered
    expect(brief?.text).toContain('Card: card-1.')
    expect(brief?.text).toContain('review round 1')
    expect(brief?.text).toContain('tasks_flow_review')
    // And the card, the report and the change are NOT pasted into the prompt:
    // the reviewer reads them from the board by that id
    expect(brief?.text).not.toContain('the widget is added')
    expect(brief?.text).not.toContain('do the work')
    expect(brief?.text).not.toContain('widget.txt')
    expect(brief?.text).not.toContain('base branch (where the work will be merged)')
    expect(brief?.text).not.toContain('```diff')
    // And nothing is said about which tools the session serves: the tool list
    // of the session is the restriction, not a sentence a model may ignore
    expect(brief?.text).not.toContain('Your only tool')
    expect(brief?.text).not.toContain('You may not read files')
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

describe('a card whose review failed', () => {
  it('operator repeating a failed review puts the card back into the review queue', async () => {
    // Given a card whose reviewer session died
    const live = scenario()
    await workOnTheCard(live)
    await endTheReview(live, 'error')
    await flushLaunchChain()
    expect(card(live).isolation?.review?.status).toBe('crashed')

    // When the operator repeats the review
    await live.service.apply('retry-review-1', { kind: 'retry-review', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the card waits for a review again, and a NEW reviewer reads the work
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.review?.status).toBe('pending')
    expect(live.host.creates).toHaveLength(3)
    // And the work is still off the base branch: nobody approved it yet
    expect(card(live).isolation?.merge.status).toBe('pending')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator approving a failed review by hand carries the work into the base branch', async () => {
    // Given a card whose reviewer session died
    const live = scenario()
    await workOnTheCard(live)
    await endTheReview(live, 'error')
    await flushLaunchChain()
    expect(card(live).isolation?.review?.status).toBe('crashed')

    // When the operator approves the work by hand
    await live.service.apply('approve-review-1', { kind: 'approve-review', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the card carries that approval and goes on towards the merge
    expect(card(live).isolation?.review?.status).toBe('approved')
    expect(card(live).isolation?.review?.reason).toBe('approved by the operator')
    expect(card(live).status).toBe('done')
    expect(card(live).isolation?.merge.status).toBe('merged')
    // And the work of the card stands in the base branch
    expect(git(live.repo, ['show', 'refs/heads/main:widget.txt']).stdout).toBe('the work of the card\n')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator repeating a review that did not fail is refused', async () => {
    // Given a card whose reviewer is reading the work right now
    const live = scenario()
    await workOnTheCard(live)
    expect(card(live).isolation?.review?.status).toBe('pending')

    // When the operator tries to repeat that review
    await expect(live.service.apply('retry-review-2', { kind: 'retry-review', taskId: 'card-1' }))
      .rejects.toThrow('this card has no failed review to repeat')

    // Then the card keeps its live review, and no second reviewer opened
    expect(card(live).isolation?.review?.status).toBe('pending')
    expect(live.host.creates).toHaveLength(2)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})

/**
 * Deliver a verdict of the NEW form through the board's own review tool.
 * @param live - the scenario.
 * @param outcome - what the reviewer decided.
 * @param reason - what the reviewer found.
 * @param findings - the non-critical remarks of the review.
 * @returns what the tool answered.
 */
async function verdict(
  live: Scenario,
  outcome: 'approved' | 'rejected' | 'reformat' | 'evidence',
  reason: string,
  findings: string[] = [],
): Promise<Record<string, unknown>> {
  const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_review')
  if (tool === undefined) throw new Error('the board declares no review tool')
  return await tool.execute({ taskId: 'card-1', outcome, reason, ...(findings.length === 0 ? {} : { findings }) }, {} as never) as Record<string, unknown>
}

/**
 * Send the work of a returned card on: the session rewrites its report and ends.
 *
 * A return is answered by the SAME record, rewritten: the card keeps exactly one
 * result, and the run that answers a return owes no second one.
 *
 * @param live - the scenario.
 * @param cardSession - the session the work happened in.
 * @param resultId - the record the work rewrites.
 */
async function answerTheReturn(live: Scenario, cardSession: string, resultId: string): Promise<void> {
  live.service.apply('rewrite-report', {
    kind: 'report-result',
    taskId: 'card-1',
    operation: 'update',
    resultId,
    patch: { result: 'the widget is added, told plainly' },
  })
  live.host.respond(cardSession, 'completed', { text: 'the report is rewritten' })
  await poll(live.service)
  await flushLaunchChain()
}

/**
 * The brief of the reviewer the board opened LAST.
 *
 * A review that follows a return or a rework is a new session, and it is the one
 * that has to be told what the previous round said.
 *
 * @param live - the scenario.
 * @returns the text of the last reviewer's first prompt.
 */
function lastReviewerBrief(live: Scenario): string {
  const creates = live.host.creates
  const reviewer = creates[creates.length - 1]
  if (reviewer === undefined) throw new Error('the board opened no reviewer session')
  const brief = live.host.prompts.find(prompt => prompt.sessionId === reviewer.sessionId)
  if (brief === undefined) throw new Error('the last reviewer read no brief')
  return brief.text
}

describe('the verdict form, the remarks and the returns of a review', () => {
  it('operator sees the remarks of an approving review kept as questions of the card', async () => {
    // Given a card whose work a reviewer approves with remarks
    const live = scenario()
    await workOnTheCard(live)
    // When the reviewer delivers the approval together with two remarks
    const answer = await verdict(live, 'approved', 'the widget does what the card asked', [
      'the widget is not shown on the settings page',
      'the label of the button is misspelled',
    ])
    expect(answer.ok).toBe(true)
    await endTheReview(live)
    await flushLaunchChain()

    // Then the work went through, and the remarks stayed on the card as its own
    // open questions, each named as raised by a review and waiting for a person
    // to decide: a remark of a review is never something the run only had to
    // know, so its kind is always a decision
    expect(card(live).isolation?.review?.status).toBe('approved')
    const questions = live.ledger.getTask('card-1')?.openQuestions ?? []
    expect(questions.map(question => [question.text, question.source, question.status, question.kind])).toEqual([
      ['the widget is not shown on the settings page', 'review', 'open', 'decision'],
      ['the label of the button is misspelled', 'review', 'open', 'decision'],
    ])
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a remark that restates a question of the work kept as one question', async () => {
    // Given a card whose run left one open question for a person
    const live = scenario()
    await workOnTheCard(live, {
      openQuestions: ['should the badge of the feature row stay compact as an icon alone, or show the kind of the card in words when the feature holds many cards?'],
    })
    // When the reviewer remarks about that very matter in its own words
    await verdict(live, 'approved', 'the widget does what the card asked', [
      'the badge in the feature row shows the kind of the card in words and its icon: decide whether the badge should stay compact as an icon alone when a feature holds many cards.',
    ])
    await endTheReview(live)
    await flushLaunchChain()

    // Then the card holds the question the work asked, once: a remark that
    // restates a matter is the same question, and the card never asks twice
    const questions = live.ledger.getTask('card-1')?.openQuestions ?? []
    expect(questions).toHaveLength(1)
    expect(questions[0]?.source).toBeUndefined()
    expect(questions[0]?.text).toContain('stay compact as an icon alone')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the remarks of a returned review kept for the next reviewer', async () => {
    // Given a card whose report a reviewer sends back with a remark
    const live = scenario()
    await workOnTheCard(live)
    // When the reviewer returns the report and names one remark beside it
    await verdict(live, 'reformat', 'the report is a wall of text', ['the changed files are not named in the account'])
    await endTheReview(live)
    await flushLaunchChain()

    // Then the remark is on the card, and the reviewer that follows is told what
    // the previous round returned
    const questions = live.ledger.getTask('card-1')?.openQuestions ?? []
    expect(questions.map(question => [question.text, question.source])).toEqual([
      ['the changed files are not named in the account', 'review'],
    ])
    const cardSession = live.host.creates[0]?.sessionId as string
    await answerTheReturn(live, cardSession, 'result-1')
    // The reviewer that follows the return is a new session: the return itself
    // is in its brief, and the remark the previous round left is on the card,
    // where the reviewer reads it by the id it was given
    const brief = lastReviewerBrief(live)
    expect(brief).toContain('the report is a wall of text')
    expect(brief).toContain('The previous round of this review returned the card')
    expect(brief).not.toContain('the changed files are not named in the account')
    expect(questions.map(question => question.text)).toContain('the changed files are not named in the account')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a verdict refused when it names neither an outcome nor the old flag', async () => {
    // Given a card under review and a call that says nothing about its verdict
    const live = scenario()
    await workOnTheCard(live)
    const tool = buildTasksFlowTools(live.service).find(candidate => candidate.name === 'tasks_flow_review')
    if (tool === undefined) throw new Error('the board declares no review tool')

    // When the call is delivered without an outcome and without a reason
    const withoutOutcome = await tool.execute({ taskId: 'card-1', reason: 'the work is fine' }, {} as never) as Record<string, unknown>
    const withoutReason = await tool.execute({ taskId: 'card-1', outcome: 'approved', reason: '  ' }, {} as never) as Record<string, unknown>

    // Then both are refused by name and the card waits for its verdict still
    expect(String(withoutOutcome.code)).toBe('outcome-required')
    expect(String(withoutReason.code)).toBe('reason-required')
    expect(card(live).isolation?.review?.status).toBe('pending')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a reformat return send the report back without spending a round', async () => {
    // Given a card whose report a reviewer returns
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    // When the reviewer returns the report and its session ends
    const answer = await verdict(live, 'reformat', 'the report cannot be read by anyone who saw the work')
    expect(answer.ok).toBe(true)
    await endTheReview(live)
    await flushLaunchChain()

    // Then the verdict on the card names the return, and the card is back at work
    expect(card(live).isolation?.review?.status).toBe('reformat')
    expect(card(live).isolation?.review?.round).toBe(1)
    expect(card(live).status).toBe('running')
    // And the work continues in the very session it happened in, with the
    // instructions of a return: rewrite the report, never touch the code
    expect(card(live).executions).toHaveLength(2)
    const cardPrompts = live.host.prompts.filter(prompt => prompt.sessionId === cardSession)
    expect(cardPrompts).toHaveLength(2)
    expect(cardPrompts[1].text).toContain('sent the REPORT back')
    expect(cardPrompts[1].text).toContain('tasks_flow_report')
    expect(cardPrompts[1].text).toContain('Do NOT touch any code')
    expect(cardPrompts[1].text).toContain('the report cannot be read by anyone who saw the work')
    // And the card carries the mark of the return while it waits for the rewrite
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.reviewReformat')
    // And no second reviewer opened: a return spends no review round
    expect(live.host.creates).toHaveLength(2)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees an evidence return ask for proof without spending a round', async () => {
    // Given a card whose claim a reviewer asks to prove
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    // When the reviewer asks for proof and its session ends
    await verdict(live, 'evidence', 'the report says the test passed and no test ran')
    await endTheReview(live)
    await flushLaunchChain()

    // Then the work went back with the instructions of a proof: the claim is
    // answered in the report, and the code is touched only for a claim about code
    expect(card(live).isolation?.review?.status).toBe('evidence')
    const cardPrompts = live.host.prompts.filter(prompt => prompt.sessionId === cardSession)
    expect(cardPrompts.at(-1)?.text).toContain('asked for PROOF')
    expect(cardPrompts.at(-1)?.text).toContain('Do NOT change any code unless the claim itself is about the code')
    expect(card(live).isolation?.review?.round).toBe(1)
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.reviewEvidence')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a rewritten report answer a return without a second result', async () => {
    // Given a card returned for reformat whose work rewrote its only record
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    await verdict(live, 'reformat', 'the report cannot be read')
    await endTheReview(live)
    await flushLaunchChain()

    // When the work rewrote the record it had already written and ended
    await answerTheReturn(live, cardSession, 'result-1')

    // Then the return run came out successful, not failed for want of a report
    const record = live.ledger.getTask('card-1')!
    const last = record.executions.at(-1) as { result?: string; errorCode?: string } | undefined
    expect(last?.result).toBe('succeeded')
    expect(last?.errorCode).toBeUndefined()
    // And the card keeps exactly one result, rewritten
    expect(record.runResults?.map(entry => entry.result)).toEqual(['the widget is added, told plainly'])
    // And the card is under review again, with the first round still its own
    expect(live.host.creates).toHaveLength(3)
    expect(record.isolation?.review?.round).toBe(1)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the next reviewer told what the previous round returned', async () => {
    // Given a card whose report was returned and rewritten
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    await verdict(live, 'reformat', 'the report names no files at all')
    await endTheReview(live)
    await flushLaunchChain()
    await answerTheReturn(live, cardSession, 'result-1')

    // When the reviewer that follows the return opened
    const brief = lastReviewerBrief(live)

    // Then it is told the return first, so that it checks the account against
    // what the last round asked for
    expect(brief).toContain('The previous round of this review returned the card')
    expect(brief).toContain('the report of this card was sent back for reformatting')
    expect(brief).toContain('the report names no files at all')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card given to a person when the returns of a cycle are used up', async () => {
    // Given a card whose report was returned three times and rewritten each time
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    for (let round = 0; round < 3; round += 1) {
      await verdict(live, 'reformat', 'the report is still not fit to read, take ' + String(round + 1))
      await endTheReview(live)
      await flushLaunchChain()
      await answerTheReturn(live, cardSession, 'result-1')
    }
    expect(live.ledger.getTask('card-1')?.reviewReturns).toBe(3)

    // When a fourth reviewer tries to return the report again
    await verdict(live, 'reformat', 'the report is still not fit to read, take 4')
    await endTheReview(live)
    await flushLaunchChain()

    // Then no fourth return was sent: the card waits in the review column for a
    // person, the counter stops at the cap, and the work session got no new prompt
    expect(live.ledger.getTask('card-1')?.reviewReturns).toBe(3)
    expect(card(live).status).toBe('review')
    expect(live.host.prompts.filter(prompt => prompt.sessionId === cardSession)).toHaveLength(4)
    // The work session and four reviewers: the fifth verdict was delivered, and
    // it is the cap that stopped the cycle, not a session that failed
    expect(live.host.creates).toHaveLength(5)
    const labels = cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)
    expect(labels).toContain('card.label.reviewReturnsExhausted')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees an undeliverable return cost nothing and park the card', async () => {
    // Given a card under review whose work session the board has lost
    const live = scenario()
    await workOnTheCard(live)
    const before = live.ledger.getTask('card-1')!
    live.ledger.saveTaskRecord({
      ...before,
      executions: before.executions.map(execution => ({ ...execution, sessionId: undefined })),
    })

    // When a reviewer returns the report and its session ends
    await verdict(live, 'evidence', 'the report claims a test that never ran')
    await endTheReview(live)
    await flushLaunchChain()

    // Then the return was never delivered: no new run opened, the counter stayed
    // unspent, and the card waits in the review column for a person
    const record = live.ledger.getTask('card-1')!
    expect(record.executions).toHaveLength(1)
    expect(record.reviewReturns ?? 0).toBe(0)
    expect(record.isolation?.review?.status).toBe('evidence')
    expect(record.status).toBe('review')
    // And the run of the card is not painted red by a return the board could not send
    expect((record.executions.at(-1) as { result?: string }).result).toBe('succeeded')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a rejection still spend its round and buy one auto-fix', async () => {
    // Given a card whose work a reviewer rejects in the new form, with remarks
    const live = scenario()
    await workOnTheCard(live)
    // When the reviewer rejects the work and names one blocking remark
    await verdict(live, 'rejected', 'the widget is not on the main window', ['the icon is missing'])
    await endTheReview(live)
    await flushLaunchChain()

    // Then the rejection spent the round and opened one fix in the same session,
    // while the remark became a question of the card
    expect(card(live).isolation?.review?.status).toBe('rejected')
    expect(card(live).isolation?.review?.round).toBe(1)
    expect(card(live).executions).toHaveLength(2)
    const lastExecution = live.ledger.getTask('card-1')?.executions.at(-1) as { rework?: { origin?: string; instructions?: string } } | undefined
    const rework = lastExecution?.rework
    // A rejection carries the shape the board has always written: no named
    // origin, and the instructions of a work that has to be corrected
    expect(rework?.origin).toBeUndefined()
    expect(rework?.instructions).toContain('The review of this card\'s work was rejected')
    expect(live.ledger.getTask('card-1')?.openQuestions?.map(question => [question.text, question.source])).toEqual([
      ['the icon is missing', 'review'],
    ])
    // And a return spends nothing a rejection spends
    expect(live.ledger.getTask('card-1')?.reviewReturns).toBeUndefined()
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('a card reviewed at a level', () => {
  it('operator sees the light reviewer told only the card, the account and the verdict format', async () => {
    // Given a card reviewed at the light level that names skills for its runs:
    // the masked reviewer cannot load any of them, so they must not reach it
    const live = levelScenario('light', undefined, ['systematic-debugging', 'dsh-doc'])

    // When the work was done and reported, and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer is told which card it judges and what a light review judges
    expect(brief).toContain('Card: card-1.')
    expect(brief).toContain('review round 1')
    expect(brief).toContain('it judges the ACCOUNT of the work, not the code')
    // And it is told the format of the verdict: the tool, the outcomes, the
    // reason and the findings, and when the board applies it
    expect(brief).toContain('tasks_flow_review ONCE')
    expect(brief).toContain('outcome approved')
    expect(brief).toContain('rejected')
    expect(brief).toContain('reformat')
    expect(brief).toContain('evidence')
    expect(brief).toContain('reason (what you found, in one or two sentences)')
    expect(brief).toContain('findings')
    expect(brief).toContain('YOUR SESSION ENDS')
    // And the brief carries nothing beyond that minimum: no feature pointer, no
    // reading instruction, no essay about mechanisms the reviewer only meets in
    // the tool result, and no guardrail a masked session cannot breach
    expect(brief).not.toContain('Feature: feature-1.')
    expect(brief).not.toContain('Judge exactly three things')
    expect(brief).not.toContain('The evidence rule')
    expect(brief).not.toContain('Never repeat the open questions this card already carries')
    expect(brief).not.toContain('The older form still works')
    expect(brief).not.toContain('checkout')
    expect(brief).not.toContain('do not change any file')
    // And the skills the card names for its runs do not reach the light reviewer:
    // the mask takes the skill tool away, and the section would describe a
    // mechanism this session cannot use
    expect(brief).not.toContain('Skills for this run')
    // And NOTHING of the work is pasted in: not the card, not the feature, not
    // the report, not the questions, not the facts, not the diff
    expect(brief).not.toContain('the card asks for the widget file')
    expect(brief).not.toContain('do the work')
    expect(brief).not.toContain('the widget file exists and says what it says')
    expect(brief).not.toContain('The widget feature')
    expect(brief).not.toContain('the widget is added')
    expect(brief).not.toContain('is the widget shown on the main window?')
    expect(brief).not.toContain('widget.txt')
    expect(brief).not.toContain('diff --git')
    expect(brief).not.toContain('+++ b/widget.txt')
    // And nothing is said about tools: the session's own tool list is the limit
    expect(brief).not.toContain('Your only tool')
    expect(brief).not.toContain('You may not read files')
    // And the whole instruction is the minimal one: the card, the account and
    // the format, a fraction of the old several-thousand-character block
    expect(brief.length).toBeLessThan(1400)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the card skills reach the reviewer of a level that can load them', async () => {
    // Given the same card with skills reviewed at the standard level: that
    // reviewer is not masked, so the skill tool is its own and the section of
    // the card stays with it, exactly as it stays with a work run
    const live = levelScenario('standard', undefined, ['systematic-debugging'])

    // When the work was done and the reviewer opened
    await workOnTheCard(live)
    const brief = reviewerBrief(live)

    // Then the standard brief is the full instruction it always was, and the
    // skills of the card reach this reviewer unharmed
    expect(brief).toContain('Skills for this run')
    expect(brief).toContain('- systematic-debugging')
    expect(brief).toContain('Feature: feature-1.')
    expect(brief).toContain('This review judges the change itself')
    expect(brief).toContain('The evidence rule')
    expect(brief).toContain('The older form still works')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the light reviewer hold the board tools and the review tool, and no project tool', async () => {
    // Given a card reviewed at the light level
    const live = levelScenario('light')

    // When the work was done and the reviewer opened
    await workOnTheCard(live)
    const reviewer = live.host.creates[1]
    if (reviewer === undefined) throw new Error('the card opened no reviewer session')

    // Then the reviewer session was masked down to the board's own tools, and
    // the mask came before the first prompt of that session
    expect(live.masks).toHaveLength(1)
    expect(live.masks[0].sessionId).toBe(reviewer.sessionId)
    expect(live.masks[0].allow).toEqual(['tasks_flow_list', 'tasks_flow_get', 'tasks_flow_review'])
    // And the session serves nothing of the project: no reading, no shell, no web
    for (const name of live.masks[0].allow) expect(name.startsWith('tasks_flow_')).toBe(true)
    const promptIndex = live.host.prompts.findIndex(prompt => prompt.sessionId === reviewer.sessionId)
    expect(promptIndex).toBeGreaterThanOrEqual(live.masks[0].promptsAtMask)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the light reviewer run under the board\'s own minimal preset', async () => {
    // Given a card reviewed at the light level on a deployment that serves
    // this board's light-reviewer preset
    const live = levelScenario('light', undefined, undefined, [TASKS_FLOW_LIGHT_REVIEW_PRESET_ID])

    // When the work was done and the reviewer opened
    await workOnTheCard(live)

    // Then the reviewer session was created under the board's preset — the
    // one persona line, no tools, no instructions, no skills, no time — and
    // the work session was left to its own composition
    expect(live.host.creates[1]?.agentPreset).toBe(TASKS_FLOW_LIGHT_REVIEW_PRESET_ID)
    expect(live.host.creates[0]?.agentPreset).toBeUndefined()
    // And the mask is still applied: the preset shrinks the prompt, the mask
    // is what decides the tools
    expect(live.masks).toHaveLength(1)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the light review run without the preset when the deployment does not serve it', async () => {
    // Given a card reviewed at the light level on a deployment that serves no
    // such preset: the preset only ever buys the smaller prompt, so the
    // review runs anyway — masked, briefed, and NOT failed closed
    const live = levelScenario('light')

    // When the work was done and the reviewer opened
    await workOnTheCard(live)
    const reviewer = live.host.creates[1]
    if (reviewer === undefined) throw new Error('the card opened no reviewer session')

    // Then the review happened under the default composition, with the mask
    expect(reviewer.agentPreset).toBeUndefined()
    expect(live.masks).toHaveLength(1)
    expect(reviewerBrief(live)).toContain('You are the light reviewer of this card')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a standard reviewer never pinned to the light preset', async () => {
    // Given a card reviewed at the standard level on a deployment that serves
    // the light-reviewer preset: the reading levels are not masked and not
    // stripped, so the preset belongs to the light review alone
    const live = levelScenario('standard', undefined, undefined, [TASKS_FLOW_LIGHT_REVIEW_PRESET_ID])

    // When the work was done and the reviewer opened
    await workOnTheCard(live)

    // Then the reviewer runs under the card's own composition, and no mask
    // was applied to it
    expect(live.host.creates[1]?.agentPreset).toBeUndefined()
    expect(live.masks).toHaveLength(0)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the standard reviewer told to read the change itself, with no materials pasted in', async () => {
    // Given a card reviewed at the standard level
    const live = levelScenario('standard')

    // When the work was done and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer is told the card, the feature and the limits of its level
    expect(brief).toContain('Card: card-1.')
    expect(brief).toContain('Feature: feature-1.')
    expect(brief).toContain('This review judges the change itself')
    expect(brief).toContain('You may NOT run tests')
    expect(brief).toContain('A non-critical remark is not a verdict')
    expect(brief).toContain('The evidence rule')
    // And nothing of the work is pasted in: no diff, no files, no report
    expect(brief).not.toContain('diff --git')
    expect(brief).not.toContain('widget.txt')
    expect(brief).not.toContain('the card asks for the widget file')
    expect(brief).not.toContain('is the widget shown on the main window?')
    // And nothing is said about tools at any level
    expect(brief).not.toContain('Your only tool')
    expect(brief.length).toBeLessThan(4000)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the full reviewer told to judge the change without limits and with no materials pasted in', async () => {
    // Given a card reviewed at the full level
    const live = levelScenario('full')

    // When the work was done and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer is told the card and the feature, and it works without
    // the limits of the standard level
    expect(brief).toContain('Card: card-1.')
    expect(brief).toContain('Feature: feature-1.')
    expect(brief).toContain('Judge the work against what the card asked for')
    expect(brief).not.toContain('You may NOT run tests')
    // And nothing of the work is pasted in, at any level
    expect(brief).not.toContain('diff --git')
    expect(brief).not.toContain('widget.txt')
    expect(brief).not.toContain('is the widget shown on the main window?')
    expect(brief).not.toContain('Your only tool')
    // And the reviewer of a full review is not masked
    expect(live.masks).toHaveLength(0)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a board with output settings carry them into the reviewer brief', async () => {
    // Given a board whose operator set the output language, the detail level
    // and the expression level before this review
    const live = levelScenario('full', { language: 'ru', detail: 'no-minor', expression: 'plain' })

    // When the work was done and the reviewer opened
    await workOnTheCard(live, { openQuestions: ['is the widget shown on the main window?'] })
    const brief = reviewerBrief(live)

    // Then the reviewer reads the three output lines of the settings
    expect(brief).toContain('Output language: write your verdict reason and every finding in Russian')
    expect(brief).toContain('Detail level: report only the remarks that matter')
    expect(brief).toContain('Expression level: plain everyday language')
    // And the shared rules stay in the brief besides them
    expect(brief).toContain('Never repeat the open questions this card already carries')
    expect(brief).toContain('call the tool tasks_flow_review ONCE')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('an operator who stops a live review', () => {
  it('operator sees the round conclude without a verdict and the reviewer session cancelled', async () => {
    // Given a card whose work a reviewer session is reading right now
    const live = scenario()
    await workOnTheCard(live)
    const reviewer = live.host.creates[1]
    if (reviewer === undefined) throw new Error('the card opened no reviewer session')
    expect(card(live).isolation?.review?.status).toBe('pending')

    // When the operator stops the review
    live.service.apply('stop-1', { kind: 'stop-review', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the round is concluded as stopped, keeping its session for reading
    expect(card(live).isolation?.review?.status).toBe('stopped')
    expect(card(live).isolation?.review?.sessionId).toBe(reviewer.sessionId)
    // And the card waits in the review column, unmerged, with a label
    expect(card(live).status).toBe('review')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(cardLabels(live.ledger.getTask('card-1')!).map(label => label.key)).toContain('card.label.reviewStopped')
    // And the card remembers the stopped round in its history
    expect(live.ledger.getTask('card-1')?.reviewHistory?.map(entry => entry.status)).toEqual(['stopped'])
    // And the host was asked to cancel the reviewer session
    expect(live.host.cancels).toContain(reviewer.sessionId)

    // And when the session ends a moment later, the board cannot conclude it
    // as a crash over the operator's word
    live.host.respond(reviewer.sessionId, 'error')
    await poll(live.service)
    expect(card(live).isolation?.review?.status).toBe('stopped')

    // And the still-running reviewer can no longer deliver a verdict
    const answer = await review(live, true, 'the work is fine after all')
    expect(answer.ok).toBe(false)
    expect(String(answer.code)).toBe('review-refused')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a recorded verdict stopped before it is applied', async () => {
    // Given a card whose reviewer approved but whose session is still alive
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    const reviewer = live.host.creates[1]
    if (reviewer === undefined) throw new Error('the card opened no reviewer session')
    const answer = await review(live, true, 'the widget does what the card asked')
    expect(answer.outcome).toBe('recorded')

    // When the operator stops the review before the session ends
    live.service.apply('stop-1', { kind: 'stop-review', taskId: 'card-1' })
    await flushLaunchChain()
    await endTheReview(live)

    // Then the approval was never applied: the work stays off the base branch
    expect(card(live).isolation?.review?.status).toBe('stopped')
    expect(card(live).isolation?.merge.status).toBe('pending')
    expect(card(live).status).toBe('review')
    // And the work session was not sent back either: a stop orders nothing
    expect(live.host.prompts.filter(prompt => prompt.sessionId === cardSession)).toHaveLength(1)
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a stop of a concluded review refused', async () => {
    // Given a card whose review already ended as a crash
    const live = scenario()
    await workOnTheCard(live)
    await endTheReview(live, 'error')
    await flushLaunchChain()

    // When the operator tries to stop that review anyway
    let refusal: unknown
    try {
      await live.service.apply('stop-1', { kind: 'stop-review', taskId: 'card-1' })
    } catch (error) {
      refusal = error
    }

    // Then the board refuses: there is nothing left to interrupt
    expect(String(refusal)).toContain('this card has no automatic review running')
    expect(card(live).isolation?.review?.status).toBe('crashed')
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the history of a card grow with every concluded round', async () => {
    // Given a card whose first review rejects the work
    const live = scenario()
    const cardSession = await workOnTheCard(live)
    await review(live, false, 'the widget has no test')
    await endTheReview(live)
    await flushLaunchChain()

    // Then the rejected round is already in the history, and the rework is running
    expect(live.ledger.getTask('card-1')?.reviewHistory?.map(entry => `${entry.round}:${entry.status}`)).toEqual(['1:rejected'])
    live.host.respond(cardSession, 'completed', { text: 'the widget has a test now' })
    await poll(live.service)

    // And when the second reviewer records its approval, the history does not
    // change yet: a recorded verdict is not a concluded round
    await review(live, true, 'the widget does what the card asked')
    expect(live.ledger.getTask('card-1')?.reviewHistory?.map(entry => `${entry.round}:${entry.status}`)).toEqual(['1:rejected'])

    // And when that session ends, the approval joins the history
    await endTheReview(live)
    expect(live.ledger.getTask('card-1')?.reviewHistory?.map(entry => `${entry.round}:${entry.status}`)).toEqual(['1:rejected', '2:approved'])
    live.service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
