/**
 * The artifacts of a card run: the one directory a run may leave its traces
 * in, the marker that names it one-time, and the prompt section that tells
 * the run where it is.
 *
 * The rules of the artifacts are one contract in three places: the marker on
 * disk, the section of the prompt and the local exclude of git. The tests
 * below certify that they agree, and that the directory really stays out of
 * git — the leftover commit of a card does `git add -A` in the card's own
 * checkout, so an artifact that escaped the exclude would travel into the
 * branch of the card and from there into the base branch.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TypertGateway } from '@deepseek-ai/dsh-api-gateway'
import { afterEach, describe, expect, it } from 'vitest'
import { createTask } from '../src/core/tasks.ts'
import {
  ARTIFACTS_MARKER_FILE,
  artifactsMarkerText,
  artifactsPromptSection,
} from '../src/core/run-artifacts.ts'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { promptText } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'
import { createGitRunner } from '../src/host/git-branch.ts'
import {
  artifactsFallbackPathFor,
  artifactsPathFor,
  prepareRunArtifacts,
} from '../src/host/run-artifacts.ts'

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
 *
 * @returns the path of the repository.
 */
function createRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-artifacts-'))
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
  return repo
}

/** A card the board may launch. */
function card() {
  return createTask(
    { title: 'Fix the login page', description: '', prompt: 'Fix the login button styles' },
    NOW,
    'task-artifacts',
  )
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
 * The gateway a board needs: the preset registry, one session create, the
 * prompt, and the roster the settlement reads.
 */
function boardGateway() {
  const prompts: Array<{ sessionId: string; text: string }> = []
  const creates: Array<Record<string, unknown>> = []
  let created = 0
  const gateway = {
    invoke: async (request: { namespace: string; method: string; args: Record<string, unknown> }) => {
      const body = (request.args.request ?? {}) as Record<string, unknown>
      if (request.namespace === 'agentPresets' && request.method === 'list') return { presets: [{ id: 'tasks-flow-dispatcher' }] }
      if (request.namespace === 'session' && request.method === 'modelCatalog') return {}
      if (request.namespace === 'session' && request.method === 'list') return { items: [{ sessionId: 'session-1', running: false }] }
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

describe('the artifacts directory of a card run', () => {
  it('operator running a card gets one artifacts directory inside the repository', () => {
    // Given a repository the run works in
    const repositoryRoot = 'C:\\work\\project'

    // When the artifacts directory of the card is computed
    const path = artifactsPathFor(repositoryRoot, 'card-1')

    // Then it is the card's own directory below the board's directory
    expect(path).toContain('.dsh-tasks-flow')
    expect(path).toContain('artifacts')
    expect(path.endsWith('card-1')).toBe(true)
  })

  it('operator running a card in its own checkout gets a fallback inside that checkout', () => {
    // Given the checkout an isolated run works in
    const cardDirectory = 'C:\\work\\project\\.dsh-tasks-flow\\worktrees\\card-1'

    // When the fallback directory is computed
    const fallback = artifactsFallbackPathFor(cardDirectory)

    // Then it sits below the board's directory, so the same exclude hides it
    expect(fallback.startsWith(cardDirectory)).toBe(true)
    expect(fallback).toContain('.dsh-tasks-flow')
  })

  it('operator reading the marker finds the same rules the run was given', () => {
    // Given the marker the board writes into the artifacts directory
    const marker = artifactsMarkerText()

    // When the person reads it
    // Then it names the one-time contract and the place the report belongs
    expect(marker).toContain('one-time')
    expect(marker).toContain('the operator deletes it')
    expect(marker).toContain('card report (files/steps/commits)')
  })

  it('operator running a card sees the artifacts rules in the prompt of the run', () => {
    // Given a run with an artifacts directory
    const composed = promptText(card(), { artifacts: { path: 'C:\\work\\project\\.dsh-tasks-flow\\artifacts\\card-1' } })

    // When the prompt is read
    // Then it names the directory, the three rules and the one-time contract
    expect(composed).toContain('artifacts directory: C:\\work\\project\\.dsh-tasks-flow\\artifacts\\card-1')
    expect(composed).toContain('write the logs of the gates, temporary files, dumps and screenshots there')
    expect(composed).toContain('leave nothing in the repository root and in the card directory except the work of this card')
    expect(composed).toContain('the directory is one-time')
    expect(composed).toContain('card report (files/steps/commits)')
  })

  it('operator running a card with a fallback sees where to write when the sandbox refuses', () => {
    // Given an isolated run whose sandbox may refuse the repository root
    const section = artifactsPromptSection({
      path: 'C:\\work\\project\\.dsh-tasks-flow\\artifacts\\card-1',
      fallbackPath: 'C:\\work\\project\\.dsh-tasks-flow\\worktrees\\card-1\\.dsh-tasks-flow\\artifacts',
    })

    // When the section is read
    // Then it names the fallback and says when to use it
    expect(section).toContain('C:\\work\\project\\.dsh-tasks-flow\\worktrees\\card-1\\.dsh-tasks-flow\\artifacts')
    expect(section).toContain('if the sandbox does not allow writing to the artifacts directory above')
  })

  it('operator running a card without an artifacts directory gets the prompt it always had', () => {
    // Given a card of a deployment that has no repository to work in
    const composed = promptText(card())

    // When the prompt is read
    // Then no artifacts section appears in it
    expect(composed).toBe('Fix the login button styles')
    expect(composed).not.toContain('artifacts directory')
  })
})

describe('the artifacts directory on disk', () => {
  it('operator running a card finds the directory and the marker waiting for it', () => {
    // Given a repository the run works in
    const repositoryRoot = createRepository()

    // When the board prepares the artifacts of the card
    const prepared = prepareRunArtifacts({ repositoryRoot, cardId: 'card-1' })

    // Then the directory of the card and the marker of the artifacts root exist
    expect(prepared?.path).toBe(artifactsPathFor(repositoryRoot, 'card-1'))
    expect(existsSync(join(repositoryRoot, '.dsh-tasks-flow', 'artifacts', 'card-1'))).toBe(true)
    const marker = join(repositoryRoot, '.dsh-tasks-flow', 'artifacts', ARTIFACTS_MARKER_FILE)
    expect(existsSync(marker)).toBe(true)
    expect(readFileSync(marker, 'utf8')).toContain('one-time')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator running a card again finds the marker it may have edited', () => {
    // Given a repository whose marker was edited by the operator
    const repositoryRoot = createRepository()
    const marker = join(repositoryRoot, '.dsh-tasks-flow', 'artifacts', ARTIFACTS_MARKER_FILE)
    prepareRunArtifacts({ repositoryRoot, cardId: 'card-1' })
    writeFileSync(marker, 'edited by the operator\n')

    // When the board prepares the artifacts of another card
    prepareRunArtifacts({ repositoryRoot, cardId: 'card-2' })

    // Then the marker keeps the operator's text
    expect(readFileSync(marker, 'utf8')).toBe('edited by the operator\n')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator running a card in its own checkout finds the fallback directory there', () => {
    // Given a repository and the checkout of an isolated card
    const repositoryRoot = createRepository()
    const cardDirectory = join(repositoryRoot, '.dsh-tasks-flow', 'worktrees', 'card-1')
    mkdirSync(cardDirectory, { recursive: true })

    // When the board prepares the artifacts of the card
    const prepared = prepareRunArtifacts({ repositoryRoot, cardId: 'card-1', cardDirectory })

    // Then the fallback directory exists inside the checkout of the card
    expect(prepared?.fallbackPath).toBe(artifactsFallbackPathFor(cardDirectory))
    expect(existsSync(join(cardDirectory, '.dsh-tasks-flow', 'artifacts'))).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('the artifacts directory and git', () => {
  it('operator working in the repository sees no artifact in the git status', () => {
    // Given a repository whose artifacts directory was prepared
    const repositoryRoot = createRepository()
    prepareRunArtifacts({ repositoryRoot, cardId: 'card-1' })
    writeFileSync(join(repositoryRoot, '.dsh-tasks-flow', 'artifacts', 'card-1', 'gate.log'), 'gate output\n')

    // When git reports the state of the working tree
    const status = git(repositoryRoot, ['status', '--porcelain'])

    // Then the board's directory is invisible to the operator
    expect(status.stdout).toBe('')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator reading the local exclude finds the board directory hidden by it', () => {
    // Given a repository whose artifacts directory was prepared
    const repositoryRoot = createRepository()
    prepareRunArtifacts({ repositoryRoot, cardId: 'card-1' })

    // When the local exclude file of the repository is read
    const exclude = readFileSync(join(repositoryRoot, '.git', 'info', 'exclude'), 'utf8')

    // Then it hides the whole board directory
    expect(exclude).toContain('/.dsh-tasks-flow/')
  }, GIT_TEST_TIMEOUT_MS)

  it('operator settling a card does not find an artifact in the leftover commit of the card', () => {
    // Given a repository with a worktree the card worked in
    const repositoryRoot = createRepository()
    const cardDirectory = join(repositoryRoot, '.dsh-tasks-flow', 'worktrees', 'card-1')
    git(repositoryRoot, ['worktree', 'add', '-b', 'card/card-1', cardDirectory])

    // And a card run that left an artifact behind in the checkout
    prepareRunArtifacts({ repositoryRoot, cardId: 'card-1', cardDirectory })
    writeFileSync(join(cardDirectory, '.dsh-tasks-flow', 'artifacts', 'gate.log'), 'gate output\n')
    writeFileSync(join(cardDirectory, 'work.txt'), 'the work of the card\n')

    // When the card's leftover commit takes everything the checkout holds
    git(cardDirectory, ['add', '-A'])
    const staged = git(cardDirectory, ['diff', '--cached', '--name-only'])

    // Then only the work of the card is staged and the artifact stays out
    expect(staged.stdout.trim()).toBe('work.txt')
  }, GIT_TEST_TIMEOUT_MS)
})

describe('a card run and its artifacts directory', () => {
  it('operator running a card in a repository finds the artifacts directory named in the prompt', async () => {
    // Given a card that runs in a project
    const repositoryRoot = createRepository()
    const { gateway, prompts } = boardGateway()
    const ledger = new HostTaskLedger(join(repositoryRoot, '..', 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1' },
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(repositoryRoot),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the prompt names the artifacts directory of the card, and the
    // directory waits on the disk with the marker in it
    const artifacts = artifactsPathFor(repositoryRoot, 'card-1')
    expect(prompts[0].text).toContain(`artifacts directory: ${artifacts}`)
    expect(prompts[0].text).toContain('the directory is one-time')
    expect(existsSync(artifacts)).toBe(true)
    expect(existsSync(join(repositoryRoot, '.dsh-tasks-flow', 'artifacts', ARTIFACTS_MARKER_FILE))).toBe(true)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator running a card in its own checkout finds the fallback named in the prompt', async () => {
    // Given a card that runs in an isolated checkout of a project
    const repositoryRoot = createRepository()
    const { gateway, prompts, creates } = boardGateway()
    const ledger = new HostTaskLedger(join(repositoryRoot, '..', 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1', isolationMode: 'worktree' },
    })
    const service = new TasksFlowHostService(gateway, {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(repositoryRoot),
    })

    // When the person presses run on the card
    service.apply('run', { kind: 'run', taskId: 'card-1' })
    await flushLaunchChain()

    // Then the prompt names the fallback inside the checkout of the card, and
    // the fallback directory waits on the disk
    const checkout = String(creates[0].cwd ?? '')
    const fallback = artifactsFallbackPathFor(checkout)
    expect(prompts[0].text).toContain(`artifacts directory: ${artifactsPathFor(repositoryRoot, 'card-1')}`)
    expect(prompts[0].text).toContain(fallback)
    expect(existsSync(fallback)).toBe(true)
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)

  it('operator running a card outside a repository gets no artifacts directory at all', async () => {
    // Given a card whose workspace is not a git repository
    const repositoryRoot = createRepository()
    const plain = join(repositoryRoot, '..', 'plain')
    mkdirSync(plain, { recursive: true })
    const { gateway, prompts } = boardGateway()
    const ledger = new HostTaskLedger(join(repositoryRoot, '..', 'ledger'), () => NOW)
    ledger.applyRequest('seed', {
      kind: 'create',
      id: 'card-1',
      input: { title: 'Add the widget', description: '', prompt: 'do the work', workspaceId: 'workspace-1' },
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

    // Then the prompt says nothing about an artifacts directory, because there
    // is nowhere to put one that would not pollute the tree of the operator
    expect(prompts[0].text).not.toContain('artifacts directory')
    service.dispose()
  }, GIT_TEST_TIMEOUT_MS)
})
