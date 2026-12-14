/**
 * The board's own test must not be quieter than CI.
 *
 * Card #287 reached the green column of the board while `pnpm test:scripts` was
 * red, because the project test the board runs (this repository's
 * `scripts/board-test.mjs`) had been narrowed to two checks and the remaining
 * gates were neither run nor named anywhere. The contract of the Test column is
 * that the board judges the branch with the project's full test, so the set of
 * gates is now data, and these cases hold that data against the workflow that
 * defines the gates: a CI step becomes either a check the board runs or an
 * omission the board states with a reason, and a stated omission that CI no
 * longer runs fails here too.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CHECKS, OMITTED } from './board-test.mjs'

const ROOT = join(import.meta.dirname, '..')
const CI = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')

/** pnpm verbs that run the package manager itself rather than a gate script. */
const PNPM_BUILTINS = new Set(['install', 'i', 'add', 'remove', 'run', 'exec', 'dlx', 'pack', 'publish', 'list', 'why', 'deploy', 'patch', 'store', 'config', 'init', 'link', 'unlink'])

/**
 * The gate tokens of every `run:` step of the workflow: the script name of a
 * `pnpm <script>` step, the file name of a `node scripts/<file>` or
 * `bash scripts/<file>` step, and `go <subcommand>` for the team-hub lane.
 * Setup steps (the dependency install, the toolchain installs, the echoes that
 * only print) carry no gate and are not collected.
 *
 * @param {string} workflow - the ci.yml source.
 * @returns {string[]} the gate tokens, in file order.
 */
function ciGateTokens(workflow) {
  const tokens = []
  for (const line of workflow.split('\n')) {
    const match = /^\s+run:\s+(\S.*?)\s*$/.exec(line)
    if (match === null) continue
    const step = match[1]
    const pnpm = /^pnpm\s+(?:-[\w-]+(?=\s)\S*\s+)*([\w:.-]+)(?:\s|$)/.exec(step)
    if (pnpm !== null) {
      if (!PNPM_BUILTINS.has(pnpm[1])) tokens.push(pnpm[1])
      continue
    }
    const script = /^(?:node|bash)\s+scripts\/([\w.-]+)(?:\s|$)/.exec(step)
    if (script !== null) {
      tokens.push(script[1])
      continue
    }
    const go = /^go\s+(vet|test)(?:\s|$)/.exec(step)
    if (go !== null) tokens.push(`go ${go[1]}`)
  }
  return tokens
}

test('the board test runs or names every gate CI runs', () => {
  // Given the gate steps of the repository's CI workflow
  const gates = ciGateTokens(CI)
  const covered = new Set([...CHECKS.flatMap(check => check.gates), ...OMITTED.map(omitted => omitted.gate)])
  // When the workflow is compared against the board's check set
  const missing = gates.filter(gate => !covered.has(gate))
  // Then no gate is absent from the board's test without being named as an omission
  assert.deepEqual(missing, [], `the board test neither runs nor omits: ${missing.join(', ')}`)
})

test('the board test names no gate CI does not run', () => {
  const gates = new Set(ciGateTokens(CI))
  const stale = [...CHECKS.flatMap(check => check.gates), ...OMITTED.map(omitted => omitted.gate)]
    .filter(gate => !gates.has(gate))
  assert.deepEqual(stale, [], `gates the workflow no longer carries: ${stale.join(', ')}`)
})

test('every board check runs a command the repository declares', () => {
  const declared = new Set(Object.keys(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts))
  const undeclared = []
  for (const check of CHECKS) {
    for (const part of check.command.split('&&').map(fragment => fragment.trim())) {
      const pnpm = /^pnpm\s+(?:-[\w-]+(?=\s)\S*\s+)*([\w:.-]+)(?:\s|$)/.exec(part)
      if (pnpm === null) continue
      if (PNPM_BUILTINS.has(pnpm[1])) continue
      if (!declared.has(pnpm[1])) undeclared.push(`${check.name}: ${part}`)
    }
  }
  assert.deepEqual(undeclared, [], `checks that call a root script the package does not declare: ${undeclared.join('; ')}`)
})

test('no gate is counted twice and no check is anonymous', () => {
  const gates = [...CHECKS.flatMap(check => check.gates), ...OMITTED.map(omitted => omitted.gate)]
  const duplicated = gates.filter((gate, index) => gates.indexOf(gate) !== index)
  assert.deepEqual(duplicated, [], `gates claimed by more than one entry: ${duplicated.join(', ')}`)
  assert.deepEqual(
    CHECKS.filter(check => check.name.trim() === '' || check.command.trim() === '' || check.gates.length === 0).map(check => check.name),
    [],
    'a check needs a name, a command and the gate it asserts',
  )
  assert.deepEqual(
    OMITTED.filter(omitted => omitted.gate.trim() === '' || omitted.reason.trim() === '').map(omitted => omitted.gate),
    [],
    'an omission needs a gate and the reason the board cannot assert it',
  )
})
