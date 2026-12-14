#!/usr/bin/env node
/**
 * The project's full test for the task board: the runner the test passport
 * (`.dsh-tasks-flow/test.json`) names as its `command`.
 *
 * The board starts this script in a fresh detached checkout of the base branch
 * and reads the JSON report it writes (the auto-verification contract in
 * `packages/dsh-tasks-flow/docs/features/auto-verification.md`): the report
 * path comes from `TASKS_FLOW_TEST_REPORT`, red is exactly one `failed`
 * check, and a run that leaves no report is not a red test but no test at
 * all. So this script ALWAYS writes a parseable report, whatever happened to
 * the checks themselves.
 *
 * What it runs, and why:
 *
 * - `dependencies` — the checkout the board tests in is a git worktree: it
 *   carries the tracked files but no `node_modules`. When the tree is not
 *   provisioned yet, the script provisions it exactly the way CI does
 *   (`pnpm install --frozen-lockfile --ignore-scripts`); when the tree already
 *   has its install (a plain local run), the check reports `skipped` instead
 *   of pretending to have verified anything.
 * - `unit` — `pnpm -r test`, the workspace suites every package declares.
 *   The root's own `pnpm test` is deliberately NOT used: it starts with
 *   `scripts/host-sdk-link.mjs --check`, which verifies the host SDK pin of
 *   a developer's working copy, and a disposable checkout has no such pin.
 *   CI proves the same suites run green on a plain install.
 *
 * The repository-tool tests (`pnpm test:scripts`) are deliberately not a
 * check here: several of them exercise the install layout and the market
 * build of the developer's working copy, so on a disposable checkout they
 * measure the machine, not the base branch. The doctor judges the branch.
 *
 * The script never mutates the tracked tree. `node_modules` and the report
 * live inside the checkout, which the board deletes when the run ends.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** How many characters of a check's output the report keeps as its message. */
const MESSAGE_TAIL_LIMIT = 2000

/**
 * Where the report is written: the environment variable the board sets, with
 * the passport's own report path as the fallback for a manual run.
 */
function reportPath() {
  const fromEnv = (process.env.TASKS_FLOW_TEST_REPORT ?? '').trim()
  if (fromEnv !== '') return resolve(ROOT, fromEnv)
  return join(ROOT, '.dsh-tasks-flow', 'test-report.json')
}

/**
 * The tail of captured output, bounded, so one report never grows into a log.
 *
 * @param {string} text - everything the check printed.
 * @returns {string} the tail of the text.
 */
function tail(text, limit = MESSAGE_TAIL_LIMIT) {
  const trimmed = text.trim()
  return trimmed.length <= limit ? trimmed : trimmed.slice(trimmed.length - limit)
}

/**
 * Run one shell command in the checkout and describe the outcome.
 *
 * @param {string} command - the command line, run through the platform shell.
 * @returns {{ok: boolean, output: string, reason?: string}} what happened.
 */
function run(command) {
  const proc = spawnSync(command, {
    cwd: ROOT,
    shell: true,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  })
  if (proc.error !== undefined) {
    return { ok: false, output: '', reason: `${command}: ${proc.error.message}` }
  }
  const output = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`
  if ((proc.status ?? 1) !== 0) {
    return { ok: false, output, reason: `${command} exited with code ${proc.status}` }
  }
  return { ok: true, output }
}

/**
 * Whether this checkout already has its workspace dependencies installed.
 *
 * Both probes are needed: a workspace install puts the root's tree and every
 * package's tree in place, and a checkout that has one but not the other was
 * provisioned by a different layout than the suites expect.
 *
 * @returns {boolean}
 */
function isProvisioned() {
  return (
    existsSync(join(ROOT, 'node_modules')) &&
    existsSync(join(ROOT, 'packages', 'dsh-tasks-flow', 'node_modules'))
  )
}

/**
 * Run the checks and assemble the report body, never throwing: a check that
 * dies inside this script is still a `failed` entry, because the contract
 * needs a report even when the infrastructure is the thing that broke.
 *
 * @returns {{checks: Array<{name: string, status: string, message?: string}>}}
 */
function runChecks() {
  const checks = []

  // 1. dependencies
  let depsReady = true
  if (isProvisioned()) {
    checks.push({ name: 'dependencies', status: 'skipped', message: 'this checkout already holds its workspace install' })
  } else {
    const install = run('pnpm install --frozen-lockfile --ignore-scripts --config.confirmModulesPurge=false')
    if (install.ok) {
      checks.push({ name: 'dependencies', status: 'passed' })
    } else {
      depsReady = false
      checks.push({ name: 'dependencies', status: 'failed', message: tail(`${install.reason ?? 'the dependency install failed'}\n${tail(install.output, 1500)}`) })
    }
  }

  // 2. the workspace unit suites
  const unit = depsReady
    ? run('pnpm -r test')
    : null
  if (unit === null) {
    checks.push({ name: 'unit', status: 'skipped', message: 'the dependencies of this checkout could not be provisioned' })
  } else {
    checks.push(unit.ok
      ? { name: 'unit', status: 'passed' }
      : { name: 'unit', status: 'failed', message: tail(`${unit.reason ?? 'the workspace suite failed'}\n${tail(unit.output, 1500)}`) })
  }

  return { checks }
}

const target = reportPath()
let report
try {
  report = runChecks()
} catch (error) {
  report = {
    checks: [{ name: 'runner', status: 'failed', message: tail(error instanceof Error ? error.stack ?? error.message : String(error)) }],
  }
}
try {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
} catch (error) {
  console.error(`board-test: could not write the report to ${target}: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
console.log(`board-test: report written to ${target}`)
process.exit(report.checks.some(check => check.status === 'failed') ? 1 : 0)
