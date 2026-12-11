#!/usr/bin/env node
/**
 * verify-docs - documentation consistency gate for dsh-web.
 *
 * Enforces the rules in docs/AGENTS.md as one executable gate:
 *   1. READMEs - every package has one English README.md, and the retired
 *      bilingual sides (README.zh.md, README.i18n.yaml) stay deleted.
 *   2. Markdown links - relative link targets exist and #anchors name real headings.
 *   3. Heading levels - the first line is H1; no bare H1 sub-sections follow it.
 *   4. No scaffold placeholders in package.json descriptions.
 *
 * Usage:
 *   node scripts/verify-docs.mjs                    # check everything (CI mode)
 *   node scripts/verify-docs.mjs --list             # report state, never fails
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkFamilyPackages } from './lib/family-packages.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const listOnly = args.includes('--list')

const failures = []
const rows = []
function fail(msg) { failures.push(msg) }

/**
 * Structural signature: heading levels, fence language markers, table widths,
 * list kinds. Kept as an exported helper: it is the shape a single document
 * can be checked against when a second language pack arrives later.
 */
function signature(text) {
  const sig = { headings: [], fences: [], tables: [], lists: [] }
  let inFence = null
  for (const line of text.split(/\r?\n/)) {
    const fm = line.match(/^(```+|~~~+)(\S*)\s*$/)
    if (fm) {
      if (!inFence) { inFence = fm[2] || 'plain'; sig.fences.push('open:' + inFence) }
      else { sig.fences.push('close:' + inFence); inFence = null }
      continue
    }
    if (inFence) continue
    const hm = line.match(/^(#{1,6})\s+(.*)$/)
    if (hm) { sig.headings.push(hm[1].length); continue }
    if (/^\|.*\|\s*$/.test(line)) { sig.tables.push(line.split('|').length - 2); continue }
    const lm = line.match(/^\s*(?:([-*+])\s+|(\d+)[.)]\s+)/)
    if (lm) sig.lists.push(lm[1] ? 'u' : 'o')
  }
  return sig
}

function sigEqual(a, b) {
  return JSON.stringify(a.headings) === JSON.stringify(b.headings)
    && JSON.stringify(a.fences) === JSON.stringify(b.fences)
    && JSON.stringify(a.tables) === JSON.stringify(b.tables)
    && JSON.stringify(a.lists) === JSON.stringify(b.lists)
}

/** GitHub-ish heading slug for #anchor checks. */
function slugify(heading) {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-')
}

function headingSlugs(file) {
  const slugs = new Set()
  if (!existsSync(file)) return slugs
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^#{1,6}\s+(.*)$/)
    if (m) slugs.add(slugify(m[1]))
  }
  return slugs
}

/** All package directories (packages/* with a package.json). */
function packageDirs() {
  return walkFamilyPackages(root).map(({ dir }) => dir)
}

function isExternal(url) {
  return url.startsWith('//') || url.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)
}

export { signature, sigEqual, slugify, isExternal }
if (import.meta.main) {
  /* ---------- 1 + 3. READMEs and heading levels ---------- */
  const readmes = []
  for (const dir of packageDirs()) {
    const rel = relative(root, dir)
    const en = resolve(dir, 'README.md')
    if (!existsSync(en)) { fail(rel + ': missing README.md (every package needs one)'); continue }
    if (existsSync(resolve(dir, 'README.zh.md'))) fail(rel + ': README.zh.md is retired - the project keeps one language')
    if (existsSync(resolve(dir, 'README.i18n.yaml'))) fail(rel + ': README.i18n.yaml is retired - the project keeps one language')
    readmes.push({ rel, en })
  }
  
  for (const p of readmes) {
    if (listOnly) {
      rows.push('ok    ' + p.rel)
      continue
    }
    const enText = readFileSync(p.en, 'utf8')
    const enLines = enText.split(/\r?\n/)
    if (!enLines[0].startsWith('# ')) fail(p.rel + ': README.md must start with an H1 (package name)')
    let inFence = false
    for (let i = 1; i < enLines.length; i++) {
      if (/^```|^~~~/.test(enLines[i])) { inFence = !inFence; continue }
      if (inFence) continue
      if (enLines[i].startsWith('# ')) { fail(p.rel + ': README.md line ' + (i + 1) + ' uses H1 under a section - use H3 for install options'); break }
    }
    rows.push('ok    ' + p.rel)
  }
  
  /* ---------- 2. Markdown links ---------- */
  const docFiles = ['AGENTS.md', 'packages/AGENTS.md', 'docs/AGENTS.md', 'CONTRIBUTING.md']
  for (const p of readmes) docFiles.push(relative(root, p.en))
  for (const name of readdirSync(resolve(root, 'docs'))) {
    if (name.endsWith('.md')) docFiles.push('docs/' + name)
  }
  for (const relPath of docFiles) {
    const file = resolve(root, relPath)
    if (!existsSync(file)) { fail(relPath + ': checked file missing'); continue }
    const rawLines = readFileSync(file, 'utf8').split(/\r?\n/)
    const lines = []
    // Strip fenced code blocks and inline code so example links inside them are
    // not treated as real references (e.g. the switcher samples in docs/i18n.md).
    let inFence = false
    for (const line of rawLines) {
      if (/^```|^~~~/.test(line)) { inFence = !inFence; lines.push(''); continue }
      lines.push(inFence ? '' : line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length)))
    }
    for (let i = 0; i < lines.length; i++) {
      const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g
      let m
      while ((m = re.exec(lines[i]))) {
        const raw = m[1]
        if (isExternal(raw)) continue
        const idx = raw.indexOf('#')
        const pathPart = idx >= 0 ? raw.slice(0, idx) : raw
        const frag = idx >= 0 ? raw.slice(idx + 1) : ''
        let target = file
        if (pathPart) {
          target = resolve(dirname(file), decodeURIComponent(pathPart))
          if (!existsSync(target)) { fail(relPath + ':' + (i + 1) + ': broken link `' + raw + '`'); continue }
        }
        if (frag) {
          const slugs = headingSlugs(target)
          if (!slugs.has(slugify(decodeURIComponent(frag)))) fail(relPath + ':' + (i + 1) + ': unknown anchor `#' + frag + '` in ' + relative(root, target))
        }
      }
    }
  }
  
  /* ---------- 4. No scaffold placeholders ---------- */
  for (const dir of packageDirs()) {
    const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
    if (pkg.description && /<edit me/i.test(pkg.description)) fail(relative(root, dir) + ': package.json description still contains a scaffold placeholder')
  }
  
  if (listOnly) {
    console.log(rows.join('\n') || '(no rows)')
    process.exit(0)
  }
  if (failures.length) {
    console.error('verify-docs failed:')
    for (const f of failures) console.error('  - ' + f)
    process.exit(1)
  }
  console.log('verify-docs: all documentation gates passed')
}
