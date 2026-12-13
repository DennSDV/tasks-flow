#!/usr/bin/env node
/**
 * AGENTS.md instruction size report.
 *
 * Every AGENTS.md in this repository is injected into the agent context of the
 * sessions that touch its directory, so the instruction tree grows the context
 * budget of every session without anybody noticing. This tool makes that growth
 * measurable.
 *
 * It measures two things and rejects neither:
 *
 *   - per file: the size of every AGENTS.md;
 *   - per path: the instruction chain of one directory -- the sum of the
 *     AGENTS.md of that directory and of every ancestor directory up to the
 *     repository root. This is the cost a session pays for touching a file, and
 *     it mirrors how the DSH core assembles instructions:
 *     @deepseek-ai/dsh-agent-instructions walks the descendant directories
 *     between the project root and the touched file (files.ts,
 *     descendantDirsBetween) and loads the AGENTS.md of each of them, so a
 *     single-file number alone cannot describe the cost of a deep directory.
 *
 * No size is a failure. An AGENTS.md of any size is written, read and measured
 * like any other file: the measurement never blocks a write, never exits
 * non-zero over a size, and never asks for the content to be compressed.
 * Bounding the injected context is the DSH core's job, not this tool's: the core
 * keeps the rendered chain inside its own render budget and drops or truncates
 * the broadest files on overflow (render.ts, buildInstructionText), and it
 * ignores a source file above maxSourceBytes (default 1 MiB, config.ts). A
 * repository-side rejection on top of that only cost the writing session cycles
 * it could spend on the work. Keeping the files pruned over time is a separate,
 * scheduled concern; this gate reports the sizes and stops there.
 *
 * Excluded subtrees (not repository content, or not hand-written here):
 *
 *   - node_modules/ : installed dependencies;
 *   - .git/          : the repository metadata;
 *   - satellites/    : the satellite repositories are separate projects with
 *                      their own AGENTS.md files; only their gitlink lives in
 *                      this repository, so their instruction files are not
 *                      injected by this repository's sessions;
 *   - .market-inputs/: generated market content materialized by
 *                      scripts/market-fetch-inputs.mjs.
 *
 * The tool is a pure read: it never writes to disk.
 *
 * Usage:
 *   node scripts/agents-budget.mjs --check  # CI mode: report on stderr, exit 0 always
 *   node scripts/agents-budget.mjs --list   # human report on stdout
 *   node scripts/agents-budget.mjs --check --root <dir>  # report on another tree
 */
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const ROOT = join(dirname(SCRIPT_PATH), '..')

/** The instruction file name the DSH core discovers. */
export const INSTRUCTION_FILE = 'AGENTS.md'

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
 * The formatted report table: the path and the size of every instruction file.
 * A size is printed as a measurement; it is never marked as a violation.
 * @param files - the files returned by collectInstructionFiles.
 * @returns {string}
 */
export function formatTable(files) {
  const width = Math.max(INSTRUCTION_FILE.length, ...files.map((file) => file.path.length))
  const lines = ['path'.padEnd(width) + '  bytes']
  for (const file of files) {
    lines.push(file.path.padEnd(width) + '  ' + String(file.bytes).padStart(5))
  }
  return lines.join('\n')
}

/**
 * Parse the command line.
 * @param argv - the arguments without the node executable and the script path.
 * @returns {{ mode: 'check' | 'list', root: string | null, error: string | null }}
 */
export function parseArgs(argv) {
  let mode = 'list'
  let root = null
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--check') mode = 'check'
    else if (arg === '--list') mode = 'list'
    else if (arg === '--root') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) return { mode, root, error: '--root needs a directory' }
      root = value
      index += 1
    } else if (arg === '--help' || arg === '-h') return { mode, root, error: 'help' }
    else return { mode, root, error: 'unknown argument: ' + arg }
  }
  return { mode, root, error: null }
}

const USAGE = [
  'Usage: node scripts/agents-budget.mjs [--check | --list] [--root <dir>]',
  '',
  '  --check       CI mode: report on stderr (a size is never a failure)',
  '  --list        human report on stdout (default)',
  '  --root <dir>  measure that directory instead of this repository',
].join('\n')

function main(argv) {
  const { mode, root, error } = parseArgs(argv)
  if (error === 'help') {
    console.log(USAGE)
    return 0
  }
  if (error !== null) {
    console.error('[agents-budget] ' + error)
    console.error(USAGE)
    return 2
  }

  const target = root === null ? ROOT : resolve(root)
  const files = collectInstructionFiles(target)
  const budgets = computePathBudgets(files)
  const worst = worstPath(budgets)

  const report = []
  report.push(formatTable(files))
  report.push('')
  report.push('files: ' + files.length + ', total: ' + files.reduce((sum, file) => sum + file.bytes, 0) + ' bytes')
  report.push('worst path: ' + (worst ? (worst.dir === '' ? '<repository root>' : worst.dir) : '<none>') + ' = ' + (worst ? worst.bytes : 0) + ' bytes')
  if (worst) report.push('worst path chain: ' + (worst.chain.length === 0 ? '<none>' : worst.chain.map((dir) => (dir === '' ? '<repository root>' : dir)).join(' -> ')))
  report.push('')
  report.push('sizes are a report, not a gate: no AGENTS.md is rejected for its size, and pruning is a separate task')
  report.push('skipped subtrees: ' + [...SKIP_DIR_NAMES].sort().join(', ') + ', ' + SKIP_DIR_PREFIXES.join(', '))

  if (mode === 'list') {
    console.log('[agents-budget] AGENTS.md instruction sizes')
    console.log(report.join('\n'))
  } else {
    console.error('[agents-budget] AGENTS.md instruction sizes')
    console.error(report.join('\n'))
  }
  return 0
}

const invokedDirectly = process.argv[1] ? resolve(process.argv[1]) === SCRIPT_PATH : false
if (invokedDirectly) process.exit(main(process.argv.slice(2)))
