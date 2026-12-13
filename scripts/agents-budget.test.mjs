/**
 * Unit tests for the AGENTS.md instruction measurement tool: the out-of-scope
 * path rules, the per-path chain sum that mirrors how the DSH core assembles
 * instructions, the size report that never rejects a file, and the command
 * line contract. The end-to-end run is pnpm agents:check.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as gate from './agents-budget.mjs'

const { chainOf, collectInstructionFiles, computePathBudgets, formatTable, isSkippedPath, parseArgs, worstPath } = gate

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'agents-budget.mjs')

/** A tree well above the eight-kilobyte size the tool used to reject. */
const FAR_ABOVE_OLD_LIMIT = 40000

/** A throwaway tree with the given files, each holding the given bytes. */
function makeTree(files) {
  const root = mkdtempSync(join(tmpdir(), 'agents-budget-'))
  for (const [rel, bytes] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, 'a'.repeat(bytes))
  }
  return root
}

describe('isSkippedPath', () => {
  it('skips dependency, metadata, generated and satellite subtrees', () => {
    // Given paths under the subtrees the tool does not own
    // When each is classified
    // Then all of them are out of scope
    assert.equal(isSkippedPath('node_modules/pkg/AGENTS.md'), true)
    assert.equal(isSkippedPath('.git/AGENTS.md'), true)
    assert.equal(isSkippedPath('.market-inputs/skin/AGENTS.md'), true)
    assert.equal(isSkippedPath('satellites/dsh-skins/AGENTS.md'), true)
    assert.equal(isSkippedPath('satellites'), true)
  })

  it('keeps repository instruction files in scope', () => {
    // Given paths under directories this repository owns
    // When each is classified
    // Then all of them are in scope
    assert.equal(isSkippedPath('AGENTS.md'), false)
    assert.equal(isSkippedPath('packages/dsh-ssh/AGENTS.md'), false)
    assert.equal(isSkippedPath('docs/AGENTS.md'), false)
    assert.equal(isSkippedPath('marketing/AGENTS.md'), false)
  })
})

describe('chainOf', () => {
  it('lists the directory and every ancestor up to the repository root', () => {
    // Given a nested package directory
    // When its instruction chain is computed
    // Then it runs most specific first and ends at the root
    assert.deepEqual(chainOf('packages/dsh-ssh'), ['packages/dsh-ssh', 'packages', ''])
  })

  it('lists the repository root alone for a root file', () => {
    // Given the repository root itself
    // When its instruction chain is computed
    // Then it is the root alone
    assert.deepEqual(chainOf(''), [''])
  })
})

describe('collectInstructionFiles', () => {
  it('finds every AGENTS.md and reports its size', () => {
    // Given a tree mixing instruction files with sources and skipped subtrees
    const root = makeTree({
      'AGENTS.md': 100,
      'packages/AGENTS.md': 40,
      'packages/dsh-ssh/AGENTS.md': 25,
      'packages/dsh-ssh/src/index.ts': 10,
      'node_modules/pkg/AGENTS.md': 999,
      'satellites/dsh-skins/AGENTS.md': 999,
    })
    // When the tree is collected
    const files = collectInstructionFiles(root)
    // Then only the in-scope instruction files are reported, with their sizes
    assert.deepEqual(files.map((file) => file.path), ['AGENTS.md', 'packages/AGENTS.md', 'packages/dsh-ssh/AGENTS.md'])
    assert.deepEqual(files.map((file) => file.bytes), [100, 40, 25])
  })

  it('reports a file far above the old eight-kilobyte size with its real size', () => {
    // Given an AGENTS.md of forty kilobytes
    const root = makeTree({ 'AGENTS.md': FAR_ABOVE_OLD_LIMIT })
    // When the tree is collected
    const files = collectInstructionFiles(root)
    // Then the file is reported at its real size instead of being rejected
    assert.deepEqual(files.map((file) => file.bytes), [FAR_ABOVE_OLD_LIMIT])
  })
})

describe('computePathBudgets', () => {
  it('sums the instruction chain of every directory that owns a file', () => {
    // Given four instruction files across a nested tree
    const files = [
      { path: 'AGENTS.md', dir: '', bytes: 100 },
      { path: 'packages/AGENTS.md', dir: 'packages', bytes: 40 },
      { path: 'packages/dsh-ssh/AGENTS.md', dir: 'packages/dsh-ssh', bytes: 25 },
      { path: 'packages/dsh-i18n/AGENTS.md', dir: 'packages/dsh-i18n', bytes: 5 },
    ]
    // When the path budgets are computed
    const budgets = computePathBudgets(files)
    const byDir = new Map(budgets.map((budget) => [budget.dir, budget.bytes]))
    // Then each directory reports the sum of its own file and its ancestors
    assert.equal(byDir.get(''), 100)
    assert.equal(byDir.get('packages'), 140)
    assert.equal(byDir.get('packages/dsh-ssh'), 165)
    assert.equal(byDir.get('packages/dsh-i18n'), 145)
    assert.equal(worstPath(budgets).dir, 'packages/dsh-ssh')
    assert.equal(worstPath(budgets).bytes, 165)
  })

  it('reports the deepest chain as the worst path', () => {
    // Given a root file far heavier than a nested one
    const budgets = computePathBudgets([
      { path: 'AGENTS.md', dir: '', bytes: 900 },
      { path: 'a/AGENTS.md', dir: 'a', bytes: 10 },
    ])
    // When the worst path is picked
    // Then it is the chain that carries both files
    assert.equal(worstPath(budgets).dir, 'a')
    assert.equal(worstPath(budgets).bytes, 910)
  })
})

describe('formatTable', () => {
  it('prints the path and the size of every file', () => {
    // Given two instruction files of different sizes
    const table = formatTable([
      { path: 'AGENTS.md', dir: '', bytes: 8193 },
      { path: 'docs/AGENTS.md', dir: 'docs', bytes: 10 },
    ])
    // When the table is rendered
    // Then both sizes are printed
    assert.match(table, /AGENTS\.md\s+8193/)
    assert.match(table, /docs\/AGENTS\.md\s+10/)
  })

  it('never marks a large instruction file as over a limit', () => {
    // Given an instruction file of forty kilobytes
    const table = formatTable([{ path: 'AGENTS.md', dir: '', bytes: FAR_ABOVE_OLD_LIMIT }])
    // When the table is rendered
    // Then the size is printed and no over-limit verdict appears
    assert.match(table, /\b40000\b/)
    assert.doesNotMatch(table, /OVER|FAIL|over the/i)
  })
})

describe('the exported surface', () => {
  it('exports no per-file or per-path ceiling that could reject an instruction file', () => {
    // Given the module the gate ships
    // When its exports are inspected
    // Then no size limit and no over-limit predicate is exported
    assert.equal('FILE_LIMIT_BYTES' in gate, false)
    assert.equal('PATH_LIMIT_BYTES' in gate, false)
    assert.equal('oversizedFiles' in gate, false)
  })
})

describe('parseArgs', () => {
  it('defaults to the human report over the repository root', () => {
    // Given no arguments
    // When they are parsed
    // Then the human report is the default and no root is overridden
    assert.deepEqual(parseArgs([]), { mode: 'list', root: null, error: null })
  })

  it('accepts the check and list modes', () => {
    // Given the two documented modes
    // When each is parsed
    // Then both are accepted
    assert.deepEqual(parseArgs(['--check']), { mode: 'check', root: null, error: null })
    assert.deepEqual(parseArgs(['--list']), { mode: 'list', root: null, error: null })
  })

  it('accepts a root override so the tool can measure another tree', () => {
    // Given a check run pointed at another directory
    // When it is parsed
    // Then the root override is carried with it
    assert.deepEqual(parseArgs(['--check', '--root', 'some/tree']), { mode: 'check', root: 'some/tree', error: null })
  })

  it('rejects an unknown argument', () => {
    // Given an argument the tool does not know
    // When it is parsed
    // Then the parse reports an error instead of ignoring it
    assert.equal(parseArgs(['--nope']).error !== null, true)
  })

  it('rejects a root override without a directory', () => {
    // Given a root flag that names no directory
    // When it is parsed
    // Then the parse reports an error
    assert.equal(parseArgs(['--root']).error !== null, true)
  })
})

describe('the gate run', () => {
  it('finishes without a warning over a tree whose AGENTS.md is far above eight kilobytes', () => {
    // Given a tree whose instruction file is forty kilobytes
    const root = makeTree({ 'AGENTS.md': FAR_ABOVE_OLD_LIMIT })
    // When the check runs against that tree
    const result = spawnSync(process.execPath, [SCRIPT, '--check', '--root', root], { encoding: 'utf8' })
    // Then it exits clean and reports no violation
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /FAIL|OVER/)
    assert.match(result.stderr, /40000/)
  })
})
