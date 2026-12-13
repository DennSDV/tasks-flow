/**
 * Unit tests for the AGENTS.md instruction budget gate: the out-of-scope path
 * rules, the per-file limit, the per-path chain sum that mirrors how the DSH
 * core assembles instructions, and the command line contract. The end-to-end
 * gate itself is pnpm agents:check.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FILE_LIMIT_BYTES,
  PATH_LIMIT_BYTES,
  chainOf,
  collectInstructionFiles,
  computePathBudgets,
  formatTable,
  isSkippedPath,
  oversizedFiles,
  parseArgs,
  worstPath,
} from './agents-budget.mjs'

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
    assert.equal(isSkippedPath('node_modules/pkg/AGENTS.md'), true)
    assert.equal(isSkippedPath('.git/AGENTS.md'), true)
    assert.equal(isSkippedPath('.market-inputs/skin/AGENTS.md'), true)
    assert.equal(isSkippedPath('satellites/dsh-skins/AGENTS.md'), true)
    assert.equal(isSkippedPath('satellites'), true)
  })

  it('keeps repository instruction files in scope', () => {
    assert.equal(isSkippedPath('AGENTS.md'), false)
    assert.equal(isSkippedPath('packages/dsh-ssh/AGENTS.md'), false)
    assert.equal(isSkippedPath('docs/AGENTS.md'), false)
    assert.equal(isSkippedPath('marketing/AGENTS.md'), false)
  })
})

describe('chainOf', () => {
  it('lists the directory and every ancestor up to the repository root', () => {
    assert.deepEqual(chainOf('packages/dsh-ssh'), ['packages/dsh-ssh', 'packages', ''])
  })

  it('lists the repository root alone for a root file', () => {
    assert.deepEqual(chainOf(''), [''])
  })
})

describe('collectInstructionFiles', () => {
  it('finds every AGENTS.md and reports its size', () => {
    const root = makeTree({
      'AGENTS.md': 100,
      'packages/AGENTS.md': 40,
      'packages/dsh-ssh/AGENTS.md': 25,
      'packages/dsh-ssh/src/index.ts': 10,
      'node_modules/pkg/AGENTS.md': 999,
      'satellites/dsh-skins/AGENTS.md': 999,
    })
    const files = collectInstructionFiles(root)
    assert.deepEqual(files.map((file) => file.path), ['AGENTS.md', 'packages/AGENTS.md', 'packages/dsh-ssh/AGENTS.md'])
    assert.deepEqual(files.map((file) => file.bytes), [100, 40, 25])
  })
})

describe('computePathBudgets', () => {
  it('sums the instruction chain of every directory that owns a file', () => {
    const files = [
      { path: 'AGENTS.md', dir: '', bytes: 100 },
      { path: 'packages/AGENTS.md', dir: 'packages', bytes: 40 },
      { path: 'packages/dsh-ssh/AGENTS.md', dir: 'packages/dsh-ssh', bytes: 25 },
      { path: 'packages/dsh-i18n/AGENTS.md', dir: 'packages/dsh-i18n', bytes: 5 },
    ]
    const budgets = computePathBudgets(files)
    const byDir = new Map(budgets.map((budget) => [budget.dir, budget.bytes]))
    assert.equal(byDir.get(''), 100)
    assert.equal(byDir.get('packages'), 140)
    assert.equal(byDir.get('packages/dsh-ssh'), 165)
    assert.equal(byDir.get('packages/dsh-i18n'), 145)
    assert.equal(worstPath(budgets).dir, 'packages/dsh-ssh')
    assert.equal(worstPath(budgets).bytes, 165)
  })

  it('reports the deepest chain as the worst path', () => {
    const budgets = computePathBudgets([
      { path: 'AGENTS.md', dir: '', bytes: 900 },
      { path: 'a/AGENTS.md', dir: 'a', bytes: 10 },
    ])
    assert.equal(worstPath(budgets).dir, 'a')
    assert.equal(worstPath(budgets).bytes, 910)
  })
})

describe('oversizedFiles', () => {
  it('marks only the files over the per-file limit', () => {
    const files = [
      { path: 'a/AGENTS.md', dir: 'a', bytes: FILE_LIMIT_BYTES },
      { path: 'b/AGENTS.md', dir: 'b', bytes: FILE_LIMIT_BYTES + 1 },
    ]
    assert.deepEqual(oversizedFiles(files).map((file) => file.path), ['b/AGENTS.md'])
  })
})

describe('formatTable', () => {
  it('prints the path, the size and the over-limit marker', () => {
    const table = formatTable([
      { path: 'AGENTS.md', dir: '', bytes: FILE_LIMIT_BYTES + 1 },
      { path: 'docs/AGENTS.md', dir: 'docs', bytes: 10 },
    ])
    assert.match(table, /AGENTS\.md\s+8193\s+OVER/)
    assert.match(table, /docs\/AGENTS\.md\s+10\s+ok/)
  })
})

describe('parseArgs', () => {
  it('defaults to the human report', () => {
    assert.deepEqual(parseArgs([]), { mode: 'list', error: null })
  })

  it('accepts the check and list modes', () => {
    assert.deepEqual(parseArgs(['--check']), { mode: 'check', error: null })
    assert.deepEqual(parseArgs(['--list']), { mode: 'list', error: null })
  })

  it('rejects an unknown argument', () => {
    assert.equal(parseArgs(['--nope']).error !== null, true)
  })
})

describe('the budget constants', () => {
  it('keeps the per-file and per-path limits at the recorded values', () => {
    assert.equal(FILE_LIMIT_BYTES, 8192)
    assert.equal(PATH_LIMIT_BYTES, 32768)
  })
})
