#!/usr/bin/env node
/**
 * AGENTS.md instruction budget gate.
 *
 * Every AGENTS.md in this repository is injected into the agent context of the
 * sessions that touch its directory, so the instruction tree grows the context
 * budget of every session without anybody noticing. This gate makes that growth
 * measurable and keeps it bounded.
 *
 * Two limits are checked:
 *
 *   - per file: an AGENTS.md must not exceed FILE_LIMIT_BYTES;
 *   - per path: the instruction chain of one directory -- the sum of the
 *     AGENTS.md of that directory and of every ancestor directory up to the
 *     repository root -- must not exceed PATH_LIMIT_BYTES. This is the cost a
 *     session pays for touching a file, and it mirrors how the DSH core
 *     assembles instructions: @deepseek-ai/dsh-agent-instructions walks the
 *     descendant directories between the project root and the touched file
 *     (files.ts, descendantDirsBetween) and loads the AGENTS.md of each of
 *     them, so the per-file limit alone cannot catch a tree whose files are
 *     each small but whose chain is tens of kilobytes.
 *
 * Excluded subtrees (not repository content, or not hand-written here):
 *
 *   - node_modules/ : installed dependencies;
 *   - .git/          : the repository metadata;
 *   - satellites/    : the satellite repositories are separate projects with
 *                      their own AGENTS.md files; only their gitlink lives in
 *                      this repository, so their instruction files are not
 *                      injected by this repository's sessions and are not this
 *                      repository's to compress;
 *   - .market-inputs/: generated market content materialized by
 *                      scripts/market-fetch-inputs.mjs.
 *
 * The gate is a pure read: it never writes to disk.
 *
 * Usage:
 *   node scripts/agents-budget.mjs --check  # CI mode: report on stderr, exit 1 on a violation
 *   node scripts/agents-budget.mjs --list   # human report on stdout
 */
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const ROOT = join(dirname(SCRIPT_PATH), '..')

/** The instruction file name the DSH core discovers. */
export const INSTRUCTION_FILE = 'AGENTS.md'

/** Maximum size of one AGENTS.md file. */
export const FILE_LIMIT_BYTES = 8192

/** Maximum size of the whole instruction chain of one directory. */
export const PATH_LIMIT_BYTES = 32768

/** Directory names whose subtree is not repository content. */
export const SKIP_DIR_NAMES = new Set(['node_modules', '.git', '.market-inputs'])

/** Repository-relative prefixes whose subtree is not repository content. */
export const SKIP_DIR_PREFIXES = ['satellites/']

/** True when a repository-relative path is out of scope. */
export function isSkippedPath(relPath) {
  if (SKIP_DIR_PREFIXES.some((prefix) => relPath === prefix.slice(0, -1) || relPath.startsWith(prefix))) return true
  return relPath.split('/').some((segment) => SKIP_DIR_NAMES.has(segment))
}

/**
 * Every AGENTS.md of the repository, repository-relative and sorted.
 * @param root - absolute repository root.
 * @returns {Array<{ path: string, dir: string, bytes: number }>} one entry per file.
 */
export function collectInstructionFiles(root) {
  const found = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      const rel = relative(root, full).split(sep).join('/')
      if (isSkippedPath(rel)) continue
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name === INSTRUCTION_FILE) {
        let bytes = 0
        try {
          bytes = statSync(full).size
        } catch {
          continue
        }
        found.push({ path: rel, dir: relative(root, dir).split(sep).join('/'), bytes })
      }
    }
  }
  walk(root)
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/**
 * The instruction chain of one directory: its own AGENTS.md plus the AGENTS.md
 * of every ancestor directory up to the repository root.
 * @param dir - repository-relative directory ('' is the repository root).
 * @returns {string[]} the directories that contribute, most specific first.
 */
export function chainOf(dir) {
  const chain = []
  let current = dir
  for (;;) {
    chain.push(current)
    if (current === '') break
    const cut = current.lastIndexOf('/')
    current = cut === -1 ? '' : current.slice(0, cut)
  }
  return chain
}

/**
 * The cumulative instruction size of every directory that owns an AGENTS.md.
 * @param files - the files returned by collectInstructionFiles.
 * @returns {Array<{ dir: string, bytes: number, chain: string[] }>} sorted by descending size.
 */
export function computePathBudgets(files) {
  const own = new Map()
  for (const file of files) own.set(file.dir, (own.get(file.dir) ?? 0) + file.bytes)
  const budgets = []
  for (const dir of own.keys()) {
    const chain = chainOf(dir).filter((entry) => own.has(entry))
    const bytes = chain.reduce((sum, entry) => sum + own.get(entry), 0)
    budgets.push({ dir, bytes, chain })
  }
  return budgets.sort((a, b) => b.bytes - a.bytes || (a.dir < b.dir ? -1 : 1))
}

/**
 * The most expensive instruction chain in the repository.
 * @param budgets - the value of computePathBudgets.
 * @returns {{ dir: string, bytes: number, chain: string[] } | null}
 */
export function worstPath(budgets) {
  return budgets.length === 0 ? null : budgets[0]
}

/**
 * The files that exceed the per-file limit.
 * @param files - the files returned by collectInstructionFiles.
 * @param limit - the per-file limit in bytes.
 * @returns {Array<{ path: string, bytes: number }>}
 */
export function oversizedFiles(files, limit = FILE_LIMIT_BYTES) {
  return files.filter((file) => file.bytes > limit)
}

/**
 * The formatted report table.
 * @param files - the files returned by collectInstructionFiles.
 * @param fileLimit - the per-file limit in bytes.
 * @returns {string}
 */
export function formatTable(files, fileLimit = FILE_LIMIT_BYTES) {
  const width = Math.max(INSTRUCTION_FILE.length, ...files.map((file) => file.path.length))
  const lines = ['path'.padEnd(width) + '  bytes  limit']
  for (const file of files) {
    lines.push(file.path.padEnd(width) + '  ' + String(file.bytes).padStart(5) + '  ' + (file.bytes > fileLimit ? 'OVER' : 'ok'))
  }
  return lines.join('\n')
}

/**
 * Parse the command line.
 * @param argv - the arguments without the node executable and the script path.
 * @returns {{ mode: 'check' | 'list', error: string | null }}
 */
export function parseArgs(argv) {
  let mode = 'list'
  for (const arg of argv) {
    if (arg === '--check') mode = 'check'
    else if (arg === '--list') mode = 'list'
    else if (arg === '--help' || arg === '-h') return { mode: 'list', error: 'help' }
    else return { mode, error: 'unknown argument: ' + arg }
  }
  return { mode, error: null }
}

const USAGE = [
  'Usage: node scripts/agents-budget.mjs [--check | --list]',
  '',
  '  --check  CI mode: report on stderr, exit 1 when a limit is exceeded',
  '  --list   human report on stdout (default)',
].join('\n')

function main(argv) {
  const { mode, error } = parseArgs(argv)
  if (error === 'help') {
    console.log(USAGE)
    return 0
  }
  if (error !== null) {
    console.error('[agents-budget] ' + error)
    console.error(USAGE)
    return 2
  }

  const files = collectInstructionFiles(ROOT)
  const budgets = computePathBudgets(files)
  const worst = worstPath(budgets)
  const over = oversizedFiles(files)
  const overPaths = budgets.filter((budget) => budget.bytes > PATH_LIMIT_BYTES)

  const report = []
  report.push(formatTable(files))
  report.push('')
  report.push('files: ' + files.length + ', per-file limit: ' + FILE_LIMIT_BYTES + ' bytes, per-path limit: ' + PATH_LIMIT_BYTES + ' bytes')
  report.push('worst path: ' + (worst ? (worst.dir === '' ? '<repository root>' : worst.dir) : '<none>') + ' = ' + (worst ? worst.bytes : 0) + ' bytes')
  if (worst) report.push('worst path chain: ' + (worst.chain.length === 0 ? '<none>' : worst.chain.map((dir) => (dir === '' ? '<repository root>' : dir)).join(' -> ')))
  report.push('')
  report.push('skipped subtrees: ' + [...SKIP_DIR_NAMES].sort().join(', ') + ', ' + SKIP_DIR_PREFIXES.join(', '))

  if (mode === 'list') {
    console.log('[agents-budget] AGENTS.md instruction budget')
    console.log(report.join('\n'))
  } else {
    console.error('[agents-budget] AGENTS.md instruction budget')
    console.error(report.join('\n'))
  }

  const emit = mode === 'list' ? console.log : console.error
  if (over.length === 0 && overPaths.length === 0) {
    emit('[agents-budget] OK: ' + files.length + ' instruction file(s) within budget')
    return 0
  }

  for (const file of over) {
    emit('[agents-budget] FAIL: ' + file.path + ' is ' + file.bytes + ' bytes, over the per-file limit of ' + FILE_LIMIT_BYTES + ' bytes')
  }
  for (const budget of overPaths) {
    const name = budget.dir === '' ? '<repository root>' : budget.dir
    emit('[agents-budget] FAIL: the instruction path of ' + name + ' is ' + budget.bytes + ' bytes, over the per-path limit of ' + PATH_LIMIT_BYTES + ' bytes')
  }
  return 1
}

const invokedDirectly = process.argv[1] ? resolve(process.argv[1]) === SCRIPT_PATH : false
if (invokedDirectly) process.exit(main(process.argv.slice(2)))
