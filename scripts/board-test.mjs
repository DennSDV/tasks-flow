#!/usr/bin/env node
/**
 * The project's full test for the task board: the runner the test passport
 * (`.dsh-tasks-flow/test.json`) names as its `command`.
 *
 * The board starts this script in a fresh detached checkout of the branch it
 * judges and reads the JSON report it writes (the auto-verification contract in
 * `packages/dsh-tasks-flow/docs/features/auto-verification.md`): the report
 * path comes from `TASKS_FLOW_TEST_REPORT`, red is exactly one `failed`
 * check, and a run that leaves no report is not a red test but no test at
 * all. So this script ALWAYS writes a parseable report, whatever happened to
 * the checks themselves.
 *
 * ## The check set mirrors the repository's CI gates
 *
 * Every gate `.github/workflows/ci.yml` runs is a named check here, and
 * `scripts/board-test.test.mjs` fails this file when a CI gate is neither a
 * check nor an explicitly recorded omission. That rule exists because the
 * earlier version of this script ran only `dependencies` and `unit` and called
 * the rest out of scope, which made the board's Test column green while a
 * repository gate was red: the card that reported the red gate had passed the
 * test that could never have seen it. A gate the board does not run is a blind
 * spot, so the blind spots are enumerated rather than implied.
 *
 * ## Why a check may report `skipped`
 *
 * `skipped` is a visible statement, not a silence: the contract keeps every
 * item in the report on the card. A check is skipped when this checkout cannot
 * run it at all — no dependency install, no toolchain, no fetched content —
 * and the message names what is missing so the reader can tell an untested
 * gate from a green one. Skipping is never chosen because a gate is annoying:
 * the repository-tool tests used to be dropped for being machine-dependent,
 * and they are now a check of their own whose machine-dependent cases report a
 * skip from inside the test instead of failing the gate.
 *
 * ## What runs where
 *
 * - `dependencies` — the checkout the board tests in is a git worktree: it
 *   carries the tracked files but no `node_modules`. When the tree is not
 *   provisioned yet, the script provisions it exactly the way CI does
 *   (`pnpm install --frozen-lockfile --ignore-scripts`); when the tree already
 *   has its install (a plain local run), the check reports `skipped` instead
 *   of pretending to have verified anything.
 * - `unit` — `pnpm -r test`, the workspace suites every package declares. The
 *   root's own `pnpm test` is deliberately NOT used: it starts with
 *   `scripts/host-sdk-link.mjs --check`, which verifies the host SDK pin of a
 *   developer's working copy, and a disposable checkout has no such pin. CI
 *   proves the same suites run green on a plain install. The same substitution
 *   applies to `typecheck`.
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
 * The gates this project's test asserts, in the order a failing one is cheapest
 * to read: the suites first, then the fast text rules, then the compile, then
 * the artifact-consistency checks. `command` is what CI runs (root `pnpm
 * typecheck` and `pnpm test` are replaced by their `pnpm -r` form, which is the
 * same work without the host SDK pin of a developer copy); `tool` names an
 * executable the check needs beyond the workspace install; `gates` lists the
 * `.github/workflows/ci.yml` steps this check asserts (the token `pnpm <script>`,
 * the script name of a `node scripts/<file>` step, or the `go <subcommand>`).
 *
 * @type {Array<{name: string, command: string, gates: string[], tool?: string}>}
 */
export const CHECKS = [
  { name: 'unit', command: 'pnpm -r test', gates: ['test-shard.mjs'] },
  { name: 'lint', command: 'pnpm lint', gates: ['lint'] },
  { name: 'standards', command: 'pnpm test:standards', gates: ['test:standards'] },
  { name: 'emoji', command: 'pnpm emoji:check', gates: ['emoji:check'] },
  { name: 'i18n', command: 'pnpm i18n:check', gates: ['i18n:check'] },
  { name: 'docs', command: 'pnpm docs:check', gates: ['docs:check'] },
  { name: 'typecheck', command: 'pnpm -r typecheck', gates: ['typecheck'] },
  { name: 'scripts', command: 'pnpm test:scripts', gates: ['test:scripts'] },
  { name: 'shared-copies', command: 'pnpm sync-shared:check', gates: ['sync-shared:check'] },
  { name: 'lib-artifacts', command: 'pnpm libs:check', gates: ['libs:check'] },
  { name: 'aggregate', command: 'pnpm aggregate:check', gates: ['aggregate:check'] },
  { name: 'runtime-deps', command: 'pnpm runtime-deps:check', gates: ['runtime-deps:check'] },
  { name: 'team-hub', command: 'cd team-hub/go && go test ./...', gates: ['go test'], tool: 'go' },
]

/**
 * CI steps that are deliberately not a check here, each with the reason the
 * board cannot assert it. Asserted against by `scripts/board-test.test.mjs`, so
 * a new CI gate lands as either a check above or an entry below. `gate` uses the
 * same token as `CHECKS.gates`.
 */
export const OMITTED = [
  {
    gate: 'build',
    reason: 'the suites and the consistency gates read the COMMITTED lib/ artifacts, and a build in this checkout would replace them with bytes that embed this machine\'s paths; the build itself is proven by `pnpm --filter ... build` in a package run and by CI',
  },
  {
    gate: 'agents:check',
    reason: 'reports the instruction sizes of the AGENTS.md tree and never fails over one, so it has no verdict this test could carry',
  },
  {
    gate: 'go vet',
    reason: 'the team-hub lane\'s vet pass; `team-hub` runs that module\'s test suite, which compiles the package it vets',
  },
  {
    gate: 'e2e-mount.sh',
    reason: 'the plugin-mount lane needs an installed DSH CLI and a browser, which is not something a checkout test can provision; CI keeps that lane',
  },
]

/**
 * Where the report is written: the environment variable the board sets, with
 * the passport's own report path as the fallback for a manual run.
 *
 * @returns {string} the report path.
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
 * @param {number} [limit] - how many characters to keep.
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
 * Whether an executable is on the PATH of this machine.
 *
 * @param {string} tool - the executable name.
 * @returns {boolean}
 */
function hasTool(tool) {
  const probe = spawnSync(tool, ['--version'], { shell: true, encoding: 'utf8' })
  return probe.error === undefined && (probe.status ?? 1) === 0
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

  // 2. every repository gate, named in the report whether it ran or not
  for (const gate of CHECKS) {
    if (!depsReady) {
      checks.push({ name: gate.name, status: 'skipped', message: 'the dependencies of this checkout could not be provisioned' })
      continue
    }
    if (gate.tool !== undefined && !hasTool(gate.tool)) {
      checks.push({ name: gate.name, status: 'skipped', message: `this machine has no ${gate.tool} toolchain, so ${gate.command} cannot run here` })
      continue
    }
    const result = run(gate.command)
    checks.push(result.ok
      ? { name: gate.name, status: 'passed' }
      : { name: gate.name, status: 'failed', message: tail(`${result.reason ?? `${gate.command} failed`}\n${tail(result.output, 1500)}`) })
  }

  return { checks }
}

/**
 * Assemble the report, write it, and exit with the verdict. Never throws: a
 * check that dies inside this script is still a `failed` entry, because the
 * contract needs a report even when the infrastructure is the thing that broke.
 *
 * @returns {never}
 */
function main() {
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
}

// Imported by `scripts/board-test.test.mjs` to assert the check set, so the run
// happens only when this file is the process the board started.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
