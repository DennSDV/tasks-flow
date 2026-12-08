/**
 * The isolated environment every board scenario runs in.
 *
 * The board writes to two places that belong to a real installation: its
 * ledger (`$DSH_HOME/tasks-flow/ledger-v2.json`, single-writer, guarded by a
 * lock file) and its own attachment storage (`$DSH_HOME/tasks-flow/
 * attachments`). A test that wrote there would corrupt a live board, so every
 * scenario runs against a sandbox that has the same SHAPE but lives in the
 * system temp directory and is thrown away afterwards.
 *
 * Four guards keep the sandbox honest:
 *
 * - {@link assertIsolatedTarget} refuses a target that lives inside a live
 *   board directory (the running host's home, or the isolated instance home
 *   the plugin's own runbook sets up);
 * - the contour decides where a sandbox may live at all: the default
 *   {@link TestContour} `'isolated'` allows the system temp directory only,
 *   and the `'live-test'` contour allows one dedicated directory that no
 *   operator works in;
 * - the ledger of a sandbox is a separate single-writer ledger, so a second
 *   board on the same directory is refused by the lock rather than by a
 *   convention;
 * - {@link cleanupAllSandboxes} removes every sandbox that is still open, so
 *   a failed run leaves no test data behind.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { resolveDshHome } from '../../src/dsh-home.ts'

/** Prefix of every sandbox directory, so a leftover is recognisable at a glance. */
const SANDBOX_PREFIX = 'dsh-tasks-flow-test-'

/**
 * Where a board test is allowed to run.
 *
 * - `isolated` (the default): the system temp directory only. The test data
 *   disappears with the sandbox and cannot outlive the run.
 * - `live-test`: the system temp directory plus one dedicated home that no
 *   operator works in (`~/.dsh-tasks-flow-test`). It exists for a run that
 *   needs a board to survive between processes; it is still not the
 *   operator's board.
 */
export type TestContour = 'isolated' | 'live-test'

/**
 * The contour this run of the suite is in.
 * @returns the contour named by `TASKS_FLOW_TEST_CONTOUR`, or `isolated`.
 */
export function testContour(): TestContour {
  return process.env.TASKS_FLOW_TEST_CONTOUR?.trim() === 'live-test' ? 'live-test' : 'isolated'
}

/**
 * The home the `live-test` contour may write into.
 *
 * It is a board of its own: no operator works in it, and it is not the home of
 * the running host.
 */
export function liveTestHome(): string {
  return join(homedir(), '.dsh-tasks-flow-test')
}

/**
 * The live locations a board test must never write into.
 *
 * `home` is the DSH home of the running host (the `DSH_HOME` override, or the
 * platform default). `isolatedHome` is the second instance the plugin's
 * runbook sets up; it holds a real board too — the operator's own work — so a
 * test must not touch it either.
 */
export interface LiveBoardLocations {
  /** The DSH home the running host uses. */
  readonly home: string
  /** The board directory inside that home. */
  readonly ledgerDir: string
  /** The home of the plugin's own isolated instance. */
  readonly isolatedHome: string
}

/**
 * The live board locations of this machine.
 * @returns the homes and board directories a test must stay out of.
 */
export function liveBoardLocations(): LiveBoardLocations {
  const home = resolveDshHome()
  return {
    home,
    ledgerDir: join(home, 'tasks-flow'),
    isolatedHome: join(homedir(), '.dsh-tasks-flow'),
  }
}

/**
 * Whether `target` IS `root` or lives inside it.
 * @param target - the path under test.
 * @param root - the directory that owns the path.
 * @returns true when the path is the root itself or below it.
 */
function isInside(target: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Refuse a directory a board test is about to use.
 *
 * The rule is deliberately narrow in what it allows: the live board
 * directories are never writable, and the location itself depends on the
 * contour — the temp directory in the default one, plus the dedicated
 * live-test home when that contour is chosen explicitly.
 * @param target - the directory the test is about to write into.
 * @throws when the target is a live board directory or lies outside the contour.
 */
export function assertIsolatedTarget(target: string): void {
  const resolved = resolve(target)
  const live = liveBoardLocations()
  const forbidden: Array<[string, string]> = [
    ['live board directory', live.ledgerDir],
    ['live DSH home', live.home],
    ['isolated instance home', live.isolatedHome],
  ]
  for (const [label, root] of forbidden) {
    if (isInside(resolved, root)) {
      throw new Error('refusing to run a board test against the ' + label + ': ' + resolved
        + ' — the test suite must never read or write real board data')
    }
  }
  if (isInside(resolved, tmpdir())) return
  if (testContour() === 'live-test' && isInside(resolved, liveTestHome())) return
  throw new Error('refusing to run a board test outside the system temp directory: ' + resolved
    + ' (the ' + testContour() + ' contour allows the temp directory only)'
    + ' — set TASKS_FLOW_TEST_CONTOUR=live-test to allow ' + liveTestHome())
}

/**
 * One isolated board environment.
 *
 * The layout mirrors the live one, so the code under test cannot tell the
 * difference: `tasks-flow/` holds the ledger, its lock and the scheduler, and
 * the attachment storage lives inside it as well.
 */
export interface TestSandbox {
  /** The sandbox root; it plays the role of the DSH home. */
  readonly root: string
  /** The board directory inside the sandbox. */
  readonly ledgerDir: string
  /** The ledger file inside the board directory. */
  readonly ledgerFile: string
  /** The board's own attachment storage inside the sandbox. */
  readonly attachmentDir: string
  /** Remove the whole sandbox. Idempotent. */
  cleanup(): void
}

/** Every sandbox that is still open. */
const openSandboxes = new Set<TestSandbox>()

/**
 * Create an isolated board environment under the system temp directory.
 *
 * The sandbox is registered for cleanup, so a spec that forgets to dispose its
 * board still leaves nothing behind.
 * @param options.label - a readable label added to the directory name.
 * @returns the sandbox, with its directories already created.
 */
export function createTestSandbox(options: { label?: string } = {}): TestSandbox {
  const suffix = options.label === undefined ? '' : options.label + '-'
  const root = mkdtempSync(join(tmpdir(), SANDBOX_PREFIX + suffix))
  assertIsolatedTarget(root)
  const ledgerDir = join(root, 'tasks-flow')
  const attachmentDir = join(ledgerDir, 'attachments')
  mkdirSync(attachmentDir, { recursive: true })
  let cleaned = false
  const sandbox: TestSandbox = {
    root,
    ledgerDir,
    ledgerFile: join(ledgerDir, 'ledger-v2.json'),
    attachmentDir,
    cleanup(): void {
      if (cleaned) return
      cleaned = true
      openSandboxes.delete(sandbox)
      rmSync(root, { recursive: true, force: true })
    },
  }
  openSandboxes.add(sandbox)
  return sandbox
}

/**
 * Remove every sandbox that is still open.
 *
 * Specs call this from their `afterEach`, so a failed scenario cannot leave
 * test data on the machine.
 */
export function cleanupAllSandboxes(): void {
  for (const sandbox of [...openSandboxes]) sandbox.cleanup()
}

/**
 * Whether a sandbox still exists on disk.
 * @param sandbox - the sandbox to look for.
 * @returns true when the sandbox directory is still there.
 */
export function sandboxExists(sandbox: TestSandbox): boolean {
  return existsSync(sandbox.root)
}

/**
 * Remove the leftovers of a crashed run: the sandboxes of this machine's temp
 * directory. The board data of a crashed run is test data, never the
 * operator's, so removing it is safe.
 */
export function removeStaleSandboxes(): void {
  const temp = resolve(tmpdir())
  let entries: string[] = []
  try {
    entries = readdirSync(temp)
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.startsWith(SANDBOX_PREFIX)) continue
    rmSync(join(temp, entry), { recursive: true, force: true })
  }
}
