import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { createGitRunner } from '../src/host/git-branch.ts'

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
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-board-'))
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
 * The gateway a board needs: the preset registry, one session create, a
 * rename, the prompt, and the roster and history a settlement reads.
 */
function boardGateway() {
  const prompts: Array<{ sessionId: string; text: string }> = []
  const creates: Array<Record<string, unknown>> = []
  let created = 0
  const gateway = {
    invoke: async (request: GatewayRequest) => {
      const body = (request.args.request ?? {}) as Record<string, unknown>
      if (request.namespace === 'agentPresets' && request.method === 'list') return { presets: [{ id: 'tasks-flow-dispatcher' }] }
      if (request.namespace === 'session' && request.method === 'modelCatalog') return {}
      if (request.namespace === 'session' && request.method === 'list') {
        return { items: [{ sessionId: 'session-1', running: false }] }
      }
      if (request.namespace === 'session' && request.method === 'page') {
        return {
          records: [{ type: 'event', event: { type: 'turn/end', seq: 10, time: NOW + 1_000, data: { reason: { kind: 'completed' } } } }],
          hasMore: false,
        }
      }
      if (request.namespace !== 'session') throw new Error('unexpected namespace: ' + request.namespace)
      if (request.method === 'create') {
        created += 1
        creates.push(request.args.request as Record<string, unknown>)
        return { sessionId: `session-${created}` }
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
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'snapshot',
          cursor: 10,
          records: [{ type: 'event', event: { type: 'turn/end', seq: 10, time: NOW + 1_000, data: { reason: { kind: 'completed' } } } }],
          hasMore: false,
        }
      },
    }),
  } as unknown as TypertGateway
  return { gateway, prompts, creates }
}

/** Drain the fire-and-forget launch chain. */
async function flushLaunchChain(): Promise<void> {
  for (let turn = 0; turn < 80; turn += 1) await Promise.resolve()
}

describe('a card that runs in an isolated branch', () => {
  it('operator sees the run work in its own checkout and be merged back when it ends', async () => {
    // Given a card that asks for an isolated run, and a project
    const sandbox = createRepository()
    const { gateway, prompts, creates } = boardGateway()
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

    // Then the session was created in the card's own checkout, not in the
    // workspace itself
    expect(creates).toHaveLength(1)
    expect(creates[0].workspaceId).toBeUndefined()
    const checkout = String(creates[0].cwd ?? '')
    expect(checkout).toContain('card-1')
    expect(existsSync(checkout)).toBe(true)
    // And the prompt tells the model where it works and what it may not do
    expect(prompts[0].text).toContain('This run works in an isolated checkout of the repository')
    expect(prompts[0].text).toContain(checkout)
    expect(prompts[0].text).toContain('do not merge')
    // And the card records the branch it works on
    expect(ledger.getTask('card-1')?.isolation?.branch).toContain('tasks-flow/')
    expect(ledger.getTask('card-1')?.isolation?.merge.status).toBe('pending')

    // When the run leaves a change behind and ends
    writeFile(checkout, 'feature.txt', 'the work\n')
    git(checkout, ['add', '-A'])
    git(checkout, ['commit', '-m', 'the work of the card'])
    await (service as unknown as { pollSessions(): Promise<void> }).pollSessions()

    // Then the change is merged back into the main branch and the checkout is
    // closed
    const card = ledger.getTask('card-1')
    expect(card?.status).toBe('done')
    expect(card?.isolation?.merge.status).toBe('merged')
    expect(git(sandbox.repo, ['show', 'refs/heads/main:feature.txt']).stdout).toBe('the work\n')
    expect(existsSync(checkout)).toBe(false)
    // And the operator's own checkout was not touched by the merge
    expect(existsSync(join(sandbox.repo, 'feature.txt'))).toBe(false)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a board that isolates nothing run in the workspace as before', async () => {
    // Given a card that asks for no isolation
    const sandbox = createRepository()
    const { gateway, prompts, creates } = boardGateway()
    const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1' },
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

    // Then the session was created in the workspace and the prompt says
    // nothing about an isolated checkout
    expect(creates[0].workspaceId).toBe('workspace-1')
    expect(creates[0].cwd).toBeUndefined()
    expect(prompts[0].text).not.toContain('isolated checkout')
    expect(ledger.getTask('card-1')?.isolation).toBeUndefined()
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a card that asks for the plain run stay in the workspace even in a repository', async () => {
    // Given a card that asks for no isolation at all
    const sandbox = createRepository()
    const { gateway, prompts, creates } = boardGateway()
    const ledger = new HostTaskLedger(join(sandbox.root, 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1', isolationMode: 'off' },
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

    // Then the session was created in the workspace and the card records no
    // isolated checkout
    expect(creates[0].workspaceId).toBe('workspace-1')
    expect(creates[0].cwd).toBeUndefined()
    expect(prompts[0].text).not.toContain('isolated checkout')
    expect(ledger.getTask('card-1')?.isolation).toBeUndefined()
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator sees a card whose workspace is no repository run without isolation', async () => {
    // Given a workspace that is not a git repository
    const sandbox = createRepository()
    const plain = join(sandbox.root, 'plain')
    mkdirSync(plain, { recursive: true })
    const { gateway, creates } = boardGateway()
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
      workspaceRegistry: workspaceOn(plain),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the run happens in the workspace, because there is no repository to
    // isolate it in
    expect(creates[0].workspaceId).toBe('workspace-1')
    expect(creates[0].cwd).toBeUndefined()
    expect(ledger.getTask('card-1')?.isolation).toBeUndefined()
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
