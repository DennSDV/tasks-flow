/**
 * What the board tells a reviewer when the change could not be read.
 *
 * The board compares the work of a card with the commit the work started from.
 * When that commit cannot be read there is no comparison to make, and the board
 * says so in words. It does NOT fall back to the status of the working copy:
 * that status holds whatever the operator had in the checkout, and offering it
 * as "the change" would have the reviewer judge the wrong thing — and would
 * make the board compare the card's report against files the card never
 * touched.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostTaskLedger } from '../src/host-ledger.ts'
import { TasksFlowHostService } from '../src/host-service.ts'
import { createGitRunner } from '../src/host/git-branch.ts'
import { reviewPromptSection, type ReviewBrief } from '../src/core/review-verdict.ts'
import type { TasksFlowWorkspaceRegistry } from '../src/host-runner.ts'
import { PowerInhibitor } from '../src/power-inhibitor.ts'

const git = createGitRunner()
const NOW = 1_700_000_000_000

/**
 * The deadline of a case of this file.
 *
 * Every case builds a throwaway git repository: the runner spawns a real git
 * process per command, and a loaded Windows machine needs more than the
 * default 5 s for the handful of those commands. The deadline is the same one
 * the real-shell specs of dsh-win-bash use for the same reason.
 */
const CASE_TIMEOUT_MS = 30_000

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * A throwaway repository with one committed file.
 * @returns the path of the repository.
 */
function createRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-unreadable-'))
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
 * A board with one card that runs WITHOUT isolation, so its work happens in
 * the operator's own checkout.
 * @param repo - the checkout the card works in.
 * @returns the board and the card it holds.
 */
function boardWithoutIsolation(repo: string): { service: TasksFlowHostService; ledger: HostTaskLedger } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-unreadable-ledger-'))
  roots.push(root)
  const ledger = new HostTaskLedger(join(root, 'ledger'), () => NOW)
  ledger.applyRequest('seed', {
    kind: 'create',
    id: 'card-1',
    input: {
      title: 'Add the widget',
      description: '',
      prompt: 'do the work',
      workspaceId: 'workspace-1',
      isolationMode: 'off',
    },
  })
  const service = new TasksFlowHostService(
    { sessions: { create: async () => ({ id: 'session-1' }) } } as never,
    {
      ledger,
      power: new PowerInhibitor({ platform: 'linux' }),
      now: () => NOW,
      workspaceRegistry: workspaceOn(repo),
    },
  )
  return { service, ledger }
}

/**
 * The brief the board builds for the reviewer of the card.
 * @param service - the board under test.
 * @param ledger - the board's own ledger.
 * @returns the brief.
 */
function briefOf(service: TasksFlowHostService, ledger: HostTaskLedger): ReviewBrief {
  const task = ledger.getTask('card-1')
  if (task === undefined) throw new Error('the board holds no card')
  const builder = service as unknown as {
    reviewBrief: (task: unknown, isolation: undefined, round: number) => ReviewBrief
  }
  return builder.reviewBrief(task, undefined, 1)
}

describe('a change the board could not read', () => {
  it('operator sees the reviewer told the change could not be read', () => {
    // Given a board whose card works in the operator's own checkout
    const repo = createRepository()
    // And the operator's own checkout carries a change the card never made:
    // the status of the working copy is NOT the change of the card.
    writeFileSync(join(repo, 'scratch.txt'), 'the operator was here\n')
    const { service, ledger } = boardWithoutIsolation(repo)

    // When the board builds the brief of the reviewer
    const brief = briefOf(service, ledger)

    // Then the reviewer is told that the change could not be read
    expect(brief.changeUnreadable).toBeTypeOf('string')
    expect(brief.changeUnreadable).not.toBe('')
    const prompt = reviewPromptSection(brief)
    expect(prompt).toContain('could NOT be read')
  }, CASE_TIMEOUT_MS)

  it('operator sees the working copy of the checkout left out of the facts', () => {
    // Given a board whose card works in the operator's own checkout
    const repo = createRepository()
    // And the operator's own checkout carries a change the card never made
    writeFileSync(join(repo, 'scratch.txt'), 'the operator was here\n')
    const { service, ledger } = boardWithoutIsolation(repo)

    // When the board builds the brief of the reviewer
    const brief = briefOf(service, ledger)

    // Then the facts hold nothing of the working copy
    expect(brief.facts).toBeUndefined()
    expect(brief.changedFiles).toBeUndefined()
    const prompt = reviewPromptSection(brief)
    expect(prompt).not.toContain('scratch.txt')
  }, CASE_TIMEOUT_MS)

  it('operator sees the unreadable change named in the facts the reviewer gets', () => {
    // Given a board whose card works in the operator's own checkout
    const repo = createRepository()
    // And the operator's own checkout carries a change the card never made
    writeFileSync(join(repo, 'scratch.txt'), 'the operator was here\n')
    const { service, ledger } = boardWithoutIsolation(repo)

    // When the board builds the brief of the reviewer
    const brief = briefOf(service, ledger)

    // Then the board proves there WAS something to hide: the working copy is
    // dirty, and the brief still says nothing about it.
    const status = git(repo, ['status', '--porcelain'])
    expect(status.stdout).toContain('scratch.txt')
    expect(brief.facts?.changedFiles ?? []).not.toContain('scratch.txt')
  }, CASE_TIMEOUT_MS)
})
