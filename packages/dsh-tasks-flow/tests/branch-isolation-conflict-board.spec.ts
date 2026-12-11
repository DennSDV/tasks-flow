import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { branchExists, createGitRunner, isCleanCheckout } from '../src/host/git-branch.ts'

const git = createGitRunner()

/** The real git calls of this spec need more than the five second default. */
const GIT_TEST_TIMEOUT_MS = 60_000

const roots: string[] = []
const NOW = 1_700_000_000_000

type GatewayRequest = { namespace: string; method: string; args: Record<string, unknown> }

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * Creates a throwaway repository on a `main` branch with one committed file.
 * The identity lives in the repository itself, so the machine's global git
 * configuration is never touched.
 */
function createRepository(): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-conflict-'))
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

/**
 * The gateway a board needs. A session ends its turn successfully, except the
 * one the card says did not manage its work.
 */
function boardGateway(options: { runFails: boolean; resolutionFails: boolean }) {
  const prompts: Array<{ sessionId: string; text: string }> = []
  const creates: Array<Record<string, unknown>> = []
  const sessions: string[] = []
  // The resolution session is working while the model resolves the conflict:
  // the roster reports it as running until the test says the model is done.
  const state = { resolutionRunning: true }
  const gateway = {
    invoke: async (request: GatewayRequest) => {
      const body = (request.args.request ?? {}) as Record<string, unknown>
      if (request.namespace === 'agentPresets' && request.method === 'list') return { presets: [{ id: 'tasks-flow-dispatcher' }] }
      if (request.namespace === 'session' && request.method === 'modelCatalog') return {}
      if (request.namespace === 'session' && request.method === 'list') {
        return {
          items: sessions.map(sessionId => ({
            sessionId,
            running: sessionId === 'session-2' && state.resolutionRunning,
          })),
        }
      }
      if (request.namespace === 'session' && request.method === 'page') {
        return { records: [], hasMore: false }
      }
      if (request.namespace !== 'session') throw new Error('unexpected namespace: ' + request.namespace)
      if (request.method === 'create') {
        creates.push(request.args.request as Record<string, unknown>)
        const sessionId = `session-${creates.length}`
        sessions.push(sessionId)
        return { sessionId }
      }
      if (request.method === 'rename') return { title: 'x', seq: 1 }
      if (request.method === 'projections') return { values: {} }
      if (request.method === 'prompt') {
        const content = body.content as Array<{ text: string }>
        prompts.push({ sessionId: String(body.sessionId), text: content[0].text })
        return { accepted: true }
      }
      throw new Error('unexpected gateway call: ' + request.method)
    },
    stream: async (request: GatewayRequest) => {
      const payload = (request.args.request ?? {}) as { address?: { sessionId?: string } }
      const sessionId = payload.address?.sessionId
      const failed = (options.runFails && sessionId === 'session-1')
        || (options.resolutionFails && sessionId === 'session-2')
      const reason = failed ? { kind: 'error' } : { kind: 'completed' }
      return {
        async *[Symbol.asyncIterator]() {
          yield {
            type: 'snapshot',
            cursor: 10,
            records: [{ type: 'event', event: { type: 'turn/end', seq: 10, time: NOW + 1_000, data: { reason } } }],
            hasMore: false,
          }
        },
      }
    },
  } as unknown as TypertGateway
  return { gateway, prompts, creates, sessions, state }
}

/** Drain the fire-and-forget launch chain. */
async function flushLaunchChain(): Promise<void> {
  for (let turn = 0; turn < 80; turn += 1) await Promise.resolve()
}

/** Poll the board the way its own timer does. */
async function poll(service: TasksFlowHostService): Promise<void> {
  await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()
}

/**
 * Puts a card of its own branch in front of a base branch that changed the
 * same file: the merge back collides.
 */
function collideWithTheBaseBranch(repo: string): void {
  writeFile(repo, 'shared.txt', 'from the base branch\n')
  commitAllIn(repo, 'the base branch moves on')
}

describe('a card whose merge collided', () => {
  it('operator sees the conflict resolved by the model and the branch merged back', async () => {
    // Given a card that runs in its own checkout, and a base branch that moved on
    const sandbox = createRepository()
    const { gateway, prompts, creates, state } = boardGateway({ runFails: false, resolutionFails: false })
    const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1', isolationMode: 'worktree' },
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(sandbox.repo),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()
    const checkout = String(creates[0].cwd ?? '')

    // And the card changes the same file the base branch changed
    writeFile(checkout, 'shared.txt', 'from the card\n')
    commitAllIn(checkout, 'the work of the card')
    collideWithTheBaseBranch(sandbox.repo)

    // And the run ends
    await poll(service)

    // Then the merge collided, the card did not settle yet, and a resolution
    // session was opened in the card's own checkout
    expect(ledger.getTask('card-1')?.isolation?.merge.status).toBe('conflict')
    expect(ledger.getTask('card-1')?.status).toBe('running')
    expect(creates).toHaveLength(2)
    expect(String(creates[1].cwd ?? '')).toBe(checkout)
    expect(prompts[1].text).toContain('git diff --name-only --diff-filter=U')
    // And the conflict is left in the card's folder, where the model can read it
    expect(readFileSync(join(checkout, 'shared.txt'), 'utf8')).toContain('<<<<<<<')

    // When the model resolves the conflict in that folder and commits it
    writeFile(checkout, 'shared.txt', 'resolved by the model\n')
    commitAllIn(checkout, 'resolve the merge conflict')
    state.resolutionRunning = false
    await poll(service)

    // Then the branch is merged back and the card is done
    const card = ledger.getTask('card-1')
    expect(card?.isolation?.merge.status).toBe('merged')
    expect(card?.status).toBe('done')
    expect(git(sandbox.repo, ['show', 'refs/heads/main:shared.txt']).stdout).toBe('resolved by the model\n')
    // And the operator's own checkout was not touched by the merge
    expect(readFileSync(join(sandbox.repo, 'shared.txt'), 'utf8')).toBe('from the base branch\n')
    // And the card's branch is gone: it reached `done`
    expect(branchExists(git, sandbox.repo, card?.isolation?.branch ?? '')).toBe(false)
    expect(existsSync(checkout)).toBe(false)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees the main branch untouched and the card waiting in test when the model fails', async () => {
    // Given a card that runs in its own checkout, and a base branch that moved on
    const sandbox = createRepository()
    const { gateway, creates, state } = boardGateway({ runFails: false, resolutionFails: true })
    const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1', isolationMode: 'worktree' },
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(sandbox.repo),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()
    const checkout = String(creates[0].cwd ?? '')

    // And the card changes the same file the base branch changed
    writeFile(checkout, 'shared.txt', 'from the card\n')
    commitAllIn(checkout, 'the work of the card')
    collideWithTheBaseBranch(sandbox.repo)
    const mainBefore = git(sandbox.repo, ['rev-parse', 'HEAD']).stdout.trim()

    // And the run ends and the resolution session fails
    await poll(service)
    state.resolutionRunning = false
    await poll(service)

    // Then the main branch is exactly as it was
    expect(git(sandbox.repo, ['rev-parse', 'HEAD']).stdout.trim()).toBe(mainBefore)
    expect(readFileSync(join(sandbox.repo, 'shared.txt'), 'utf8')).toBe('from the base branch\n')
    // And the card waits in the test column with the conflict on it: the
    // synchronization of its branch did not come through, so the merge waits
    // there for a person, never reaching done
    const card = ledger.getTask('card-1')
    expect(card?.status).toBe('test')
    expect(card?.isolation?.merge.status).toBe('conflict')
    // And its branch is kept for the operator, with the folder it works in
    expect(branchExists(git, sandbox.repo, card?.isolation?.branch ?? '')).toBe(true)
    expect(existsSync(checkout)).toBe(true)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})

describe('a card whose run did not succeed', () => {
  it('operator sees its work stay off the main branch', async () => {
    // Given a card that runs in its own checkout
    const sandbox = createRepository()
    const { gateway, creates } = boardGateway({ runFails: true, resolutionFails: false })
    const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1', isolationMode: 'worktree' },
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(sandbox.repo),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()
    const checkout = String(creates[0].cwd ?? '')

    // And the run leaves a change behind and fails
    writeFile(checkout, 'feature.txt', 'the work\n')
    commitAllIn(checkout, 'the work of the card')
    await poll(service)

    // Then the main branch does not carry the change and the branch is kept
    expect(existsSync(join(sandbox.repo, 'feature.txt'))).toBe(false)
    const card = ledger.getTask('card-1')
    expect(card?.isolation?.merge.status).toBe('skipped')
    expect(branchExists(git, sandbox.repo, card?.isolation?.branch ?? '')).toBe(true)
    expect(existsSync(checkout)).toBe(true)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
