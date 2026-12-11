#!/usr/bin/env node
/**
 * pr-review - a CLI tool that reviews remote PRs in batches locally.
 *
 * Reviews external PRs of dsh-web (and similar repositories): hard rules plus
 * a worktree build verification.
 * Rule sources: the PR template (.github/pull_request_template.md),
 * AGENTS.md, ci.yml, pr-contribution-rules.yml. When a rule conflicts with the
 * repository documentation, the documentation wins.
 *
 * Usage:
 *   node scripts/pr-review.mjs 94 117              # review the given PRs (several allowed)
 *   node scripts/pr-review.mjs --open              # review every open PR (several at once)
 *   node scripts/pr-review.mjs --open --skip-build # static checks only, no build
 *   node scripts/pr-review.mjs 94 --json           # JSON output
 *
 * Options:
 *   --repo owner/repo      the target repository (inferred from the git remote by default)
 *   --include-draft        include draft PRs (skipped by default)
 *   --skip-build           skip the worktree build verification (static checks only)
 *   --workdir <path>       the worktree workspace root (~/remote-e2e by default)
 *   --cleanup              remove every worktree and the leftover refs of the workspace, then exit
 *
 * The worktree is created at ~/remote-e2e/pr-<N> (reused for the same head and
 * kept after the run for troubleshooting); clean it up periodically with
 * --cleanup or by hand with rm -rf ~/remote-e2e (the tool prunes the stale
 * worktree records on startup).
 *
 *   --concurrency N        the number of parallel reviews (2 by default)
 *   --max-added N          the added-line limit, a PR above it is rejected (10000 by default)
 *   --max-deleted N        the deleted-line limit, a PR above it is rejected (10000 by default)
 *   --max-file-bytes N     the size limit of an added text file (1048576 by default)
 *   --json                 JSON output
 *   --no-color             disable the colors
 *   -h, --help             show the help
 *
 * verdict semantics:
 *   REJECT  a hard rule matched (size / secret / CI file / forbidden path / emoji / a missing required template field)
 *   FAIL    the build or a gate failed (the equivalent of a red CI)
 *   WARN    no hard problem, but there are warnings (a non-conventional commit message, a PR conflict, a lockfile change, and so on)
 *   PASS    the static checks and the build gates all passed
 *   SKIP    draft / already merged / already closed (a draft without --include-draft)
 *   ERROR   the PR information could not be fetched
 *
 * Exit code: 1 when a REJECT / FAIL / ERROR is present, otherwise 0.
 *
 * The hard limit (the core demand of this tool):
 *   An external PR that adds or deletes more than 10000 lines is rejected
 *   outright, without a build verification. Committing a whole pnpm cache
 *   (node_modules / .pnpm and so on) is common in the AI era, and such a
 *   change is too destructive, so the size threshold and the forbidden-path
 *   rules block it twice over.
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), `..`)

// ---------------------------------------------------------------- constants and rules

export const DEFAULT_MAX_ADDED = 10000
export const DEFAULT_MAX_DELETED = 10000
export const DEFAULT_MAX_FILE_BYTES = 1024 * 1024
export const DEFAULT_CONCURRENCY = 2

/** The worktree workspace root (cleaned up periodically with --cleanup). */
export const DEFAULT_WORKTREE_ROOT = join(homedir(), `remote-e2e`)

/** Exactly the code point range of the emoji check in ci.yml (U+1F000-1FAFF / 2600-27BF / 2B00-2BFF / regional indicators / FE0F / ZWJ). */
export const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]|[\uFE0F\u200D]/u
/** For the exec loop (with g, lastIndex advances on its own). */
export const EMOJI_GLOBAL_RE = new RegExp(EMOJI_RE.source, 'gu')

/** Conventional Commits (the set of types the repository allows). */
export const CONVENTIONAL_COMMIT_RE = /^(feat|fix|chore|docs|test|refactor|perf)(\([^)]+\))?!?: .+/

/** Known text-only models (no image input): forbidden for visual fix PRs. */
export const TEXT_ONLY_MODEL_RES = [
  /^deepseek$/i,
  /deepseek[-_ ]?(chat|reasoner|r1|v3|v2|v1)/i,
  /gpt[-_ ]?3(\.5)?([-_ ]turbo)?/i,
  /llama[-_ ]?(2|3)/i,
  /glm[-_ ]?(3|4)/i,
  /moonshot|kimi/i,
  /doubao|\u8c46\u5305/i,
  /ernie|\u6587\u5fc3/i,
  /mistral/i,
]

/** The allowlist of added binary files (aligned with the skip_suffixes of the emoji check in ci.yml, plus the common documents). */
export const ALLOWED_BINARY_EXT = new Set([
  `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.ico`,
  `.woff`, `.woff2`, `.ttf`, `.otf`, `.eot`,
  `.pdf`, `.zip`, `.gz`,
])

/** The forbidden paths of added files: dependency directories / caches / build intermediates / key material. */
export const FORBIDDEN_PATH_RES = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)\.pnpm(\/|$)/,
  /(^|\/)\.pnpm-store(\/|$)/,
  /(^|\/)pnpm-store(\/|$)/,
  /(^|\/)\.yarn(\/|$)/,
  /(^|\/)\.cache(\/|$)/,
  /(^|\/)__pycache__(\/|$)/,
  /(^|\/)\.pytest_cache(\/|$)/,
  /(^|\/)coverage(\/|$)/,
  /(^|\/)\.turbo(\/|$)/,
  /(^|\/)\.next(\/|$)/,
  /(^|\/)\.nuxt(\/|$)/,
  /\.tsbuildinfo$/,
  /\.pyc$/,
  /\.DS_Store$/,
  /(^|\/)\.env(\.|$)/,
  /\.pem$/, /\.key$/, /\.p12$/, /\.pfx$/, /\.jks$/,
  /(^|\/)\.npmrc$/,
  /(^|\/)id_rsa$/, /(^|\/)id_ed25519$/, /(^|\/)id_ecdsa$/,
  /(^|\/)secrets(\/|$)/,
  /(^|\/)credentials(\/|$)/,
]

/** Secret patterns: an added line that matches is rejected (a match inside a test directory is downgraded to a warning so that a fixture is not rejected by mistake). */
export const SECRET_RES = [
  { re: /AKIA[0-9A-Z]{16}/, name: `AWS access key` },
  { re: /ghp_[A-Za-z0-9]{36}/, name: `GitHub personal access token` },
  { re: /github_pat_[A-Za-z0-9_]{22,}/, name: `GitHub fine-grained token` },
  { re: /gho_[A-Za-z0-9]{36}/, name: `GitHub OAuth token` },
  { re: /ghu_[A-Za-z0-9]{36}/, name: `GitHub user token` },
  { re: /xox[baprs]-[A-Za-z0-9-]{10,}/, name: `Slack token` },
  { re: /sk-[A-Za-z0-9]{20,}/, name: `API key (OpenAI style)` },
  { re: /AIza[0-9A-Za-z_-]{35}/, name: `Google API key` },
  { re: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, name: `private key` },
]

const TEST_PATH_RE = /(^|\/)(test|tests|__tests__|fixtures?)(\/|$)|(\.test|\.spec)\.[a-z0-9]+$/i

/** The CI gate sequence (aligned with the step set and the order of ci.yml: the consistency checks and the rule gates run before the build,
 * so that the failures reported on the review worktree match the PR lane, and so that a local path embedded in a bundle does not interfere
 * with the artifact comparison of libs / sync-shared). */
const BUILD_STEPS = [
  [`install`, `pnpm`, [`install`, `--frozen-lockfile`, `--ignore-scripts`], 20 * 60 * 1000],
  [`typecheck`, `pnpm`, [`typecheck`], 10 * 60 * 1000],
  [`sync-shared:check`, `pnpm`, [`sync-shared:check`], 5 * 60 * 1000],
  [`libs:check`, `pnpm`, [`libs:check`], 5 * 60 * 1000],
  [`build`, `pnpm`, [`build`], 20 * 60 * 1000],
  [`test`, `pnpm`, [`test`], 15 * 60 * 1000],
  [`test:scripts`, `pnpm`, [`test:scripts`], 10 * 60 * 1000],
  [`runtime-deps:check`, `pnpm`, [`runtime-deps:check`], 5 * 60 * 1000],
  [`aggregate:check`, `pnpm`, [`aggregate:check`], 10 * 60 * 1000],
  [`emoji:check`, `pnpm`, [`emoji:check`], 5 * 60 * 1000],
  [`test:standards`, `pnpm`, [`test:standards`], 5 * 60 * 1000],
  [`docs:check`, `pnpm`, [`docs:check`], 10 * 60 * 1000],
  [`i18n:check`, `pnpm`, [`i18n:check`], 5 * 60 * 1000],
]

// ---------------------------------------------------------------- pure functions (testable)

/** Parses the output of git diff --numstat. A binary line (-  -) does not count towards the line counts. */
export function parseNumstat(text) {
  const files = []
  let totalAdded = 0
  let totalDeleted = 0
  for (const line of String(text).split(`\n`)) {
    if (!line.trim()) continue
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.*)$/)
    if (!m) continue
    const binary = m[1] === `-` || m[2] === `-`
    const added = binary ? 0 : Number(m[1])
    const deleted = binary ? 0 : Number(m[2])
    files.push({ path: m[3], added, deleted, binary })
    totalAdded += added
    totalDeleted += deleted
  }
  return { files, totalAdded, totalDeleted }
}

/** Parses the output of git diff --name-status (A/M/D and the path). */
export function parseNameStatus(text) {
  const out = []
  for (const line of String(text).split(`\n`)) {
    if (!line.trim()) continue
    const m = line.match(/^([AMD])\t(.+)$/)
    if (!m) continue
    out.push({ status: m[1], path: m[2] })
  }
  return out
}

/** The hard size check: an addition or a deletion above the limit is rejected. */
export function checkSize(stat, maxAdded = DEFAULT_MAX_ADDED, maxDeleted = DEFAULT_MAX_DELETED) {
  const findings = []
  if (stat.totalAdded > maxAdded) {
    findings.push({
      severity: `reject`, rule: `size`,
      message: `added ` + stat.totalAdded.toLocaleString(`en-US`) + ` lines, over the limit of ` + maxAdded.toLocaleString(`en-US`) + ` lines; a destructive change is rejected outright`,
    })
  }
  if (stat.totalDeleted > maxDeleted) {
    findings.push({
      severity: `reject`, rule: `size`,
      message: `deleted ` + stat.totalDeleted.toLocaleString(`en-US`) + ` lines, over the limit of ` + maxDeleted.toLocaleString(`en-US`) + ` lines; a destructive change is rejected outright`,
    })
  }
  return findings
}

/**
 * The hard check of added files: forbidden paths / a binary outside the allowlist / an oversized text file.
 * addedFiles: [{path, binary}] (the numstat of diff-filter=A); sizes: {path: bytes}.
 */
export function checkForbiddenFiles(addedFiles, sizes = {}, maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
  const findings = []
  for (const file of addedFiles) {
    const { path, binary } = file
    const size = sizes[path] ?? 0
    const dot = path.lastIndexOf(`.`)
    const ext = dot === -1 ? `` : path.slice(dot).toLowerCase()
    if (FORBIDDEN_PATH_RES.some((re) => re.test(path))) {
      findings.push({ severity: `reject`, rule: `forbidden-path`, message: `the added file hits a forbidden path: ` + path })
      continue
    }
    if (binary && !ALLOWED_BINARY_EXT.has(ext)) {
      findings.push({ severity: `reject`, rule: `binary`, message: `added binary file outside the allowlist: ` + path + ` (` + fmtBytes(size) + `)` })
      continue
    }
    if (!binary && size > maxFileBytes) {
      findings.push({ severity: `reject`, rule: `large-file`, message: `added text file is too large: ` + path + ` (` + fmtBytes(size) + ` > ` + fmtBytes(maxFileBytes) + `)` })
    } else if (binary && size > maxFileBytes * 5) {
      findings.push({ severity: `warn`, rule: `large-file`, message: `added media file is on the large side: ` + path + ` (` + fmtBytes(size) + `)` })
    }
  }
  return findings
}

/** Extracts every added line (with the file and the line number) from a unified=0 diff text. */
export function addedLinesFromDiff(text) {
  const out = []
  let file = ``
  let newLine = 0
  for (const line of String(text).split(`\n`)) {
    if (line.startsWith(`diff --git `)) {
      const m = line.match(/diff --git a\/(.*) b\//)
      file = m ? m[1] : ``
      newLine = 0
    } else if (line.startsWith(`@@`)) {
      const m = line.match(/@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      newLine = m ? Number(m[1]) - 1 : 0
    } else if (line.startsWith(`+`) && !line.startsWith(`+++`)) {
      newLine += 1
      out.push({ path: file, line: newLine, text: line.slice(1) })
    } else if (!line.startsWith(`-`) && !line.startsWith(`\\`)) {
      newLine += 1
    }
  }
  return out
}

/** Secret scan: an added line that matches is rejected; a match inside a test directory is downgraded to a warning (so that a fixture is not rejected by mistake). The caller may pass the pre-parsed added lines to avoid parsing the diff twice. */
export function checkSecrets(diffText, addedLines) {
  const findings = []
  for (const { path, line, text } of addedLines ?? addedLinesFromDiff(diffText)) {
    const isTest = TEST_PATH_RE.test(path)
    for (const { re, name } of SECRET_RES) {
      if (re.test(text)) {
        findings.push({
          severity: isTest ? `warn` : `reject`, rule: `secret`,
          message: `the added line looks like a secret (` + name + `): ` + path + `:` + line,
        })
        break
      }
    }
  }
  return findings
}

/** Emoji scan: the same code point range as in ci.yml; an added line that matches is rejected. */
export function checkEmoji(diffText, addedLines) {
  const findings = []
  // matchAll reuses the module-level regex (without changing its lastIndex), so there is no new RegExp per line any more.
  for (const { path, line, text } of addedLines ?? addedLinesFromDiff(diffText)) {
    for (const m of text.matchAll(EMOJI_GLOBAL_RE)) {
      findings.push({
        severity: `reject`, rule: `emoji`,
        message: `the added line contains an emoji character U+` + m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, `0`) + `: ` + path + `:` + line,
      })
    }
  }
  return findings
}

/** An external PR modifies the CI workflows / scripts: a supply-chain privilege escalation risk, rejected outright. */
export function checkWorkflowChanges(changes) {
  const findings = []
  for (const c of changes) {
    if (c.path.startsWith(`.github/workflows/`) || c.path.startsWith(`.github/scripts/`)) {
      findings.push({ severity: `reject`, rule: `ci-files`, message: `an external PR modifies a CI file: ` + c.path })
    }
  }
  return findings
}

/** A lockfile / dependency manifest change: ask a human to check the added dependencies. */
export function checkLockfile(changes) {
  const touched = changes.filter((c) => c.path === `pnpm-lock.yaml` || c.path === `package.json`)
  return touched.map((c) => ({
    severity: `info`, rule: `lockfile`,
    message: `` + c.path + ` changed; please check the added / upgraded dependencies by hand`,
  }))
}

/** Extracts the content of a ## section of the PR body (the HTML comments are removed). */
export function readSection(body, label) {
  const escaped = label.replace(/[.*+?^${{}()|[\]\\]/g, `\\$&`)
  const pattern = new RegExp(`(?:^|\\n)##\\s+` + escaped + `\\s*\\n+([\\s\\S]*?)(?=\\n##\\s+|$)`, `i`)
  const match = String(body || ``).match(pattern)
  return match ? match[1].replace(/<!--[\s\S]*?-->/g, ``).trim() : ``
}

function isBlank(value) {
  const normalized = String(value).replace(/\s+/g, ` `).trim().toLowerCase()
  return normalized === `` || normalized === `no response` || normalized === `_no response_`
}

function hasCheckedLine(value, label) {
  return String(value).split(`\n`).some((line) => /^-\s*\[[xX]\]/.test(line) && line.includes(label))
}

function hasAnyCheckedBox(value) {
  return /^-\s*\[[xX]\]\s+\S+/m.test(String(value))
}

function hasEvidence(value) {
  return /!\[[^\]]*]\([^)]+\)/i.test(String(value))
    || /https?:\/\/\S*(?:github\.com\/user-attachments\/assets\/|github\.com\/[^)\s]+\/assets\/|githubusercontent\.com\/|[./][^)\s]+\.(?:png|jpe?g|gif|webp|mp4|mov|webm))(?:[?#]\S*)?/i.test(String(value))
}

/** The field labels the template already carries (the legal boundaries of readField; an ordinary colon line in the body is not a boundary). */
const FIELD_LABELS = new Set([
  `Commands executed`, `Result summary`, `AI model used`, `Coding agent tool used`,
])

/** Reads a field of a section (the first non-empty non-comment line after the label line, or the content after the colon on the label line). */
function readField(section, label) {
  const cleaned = String(section).replace(/<!--[\s\S]*?-->/g, ``)
  const lines = cleaned.split(`\n`)
  const idx = lines.findIndex((l) => l.includes(label))
  if (idx === -1) return ``
  // Prefer the content after the colon on the label line; otherwise collect the
  // following content until the next "known field label" line.
  // Aligned with the readValidationPart semantics of pr-contribution-rules.yml:
  // the value may hold a code fence / a list / several lines; only a field
  // label the template already carries counts as a boundary - a list line
  // "- xxx: yyy" and a body line with a colon such as "all green: typecheck
  // passes" were both once mistaken for the next field, which rejected a PR
  // that was filled in according to the template.
  const inline = lines[idx].split(/(?::|\uFF1A)/).slice(1).join(``).trim()
  if (inline) return inline
  const out = []
  let inFence = false
  for (const line of lines.slice(idx + 1)) {
    const t = line.trim()
    if (t.startsWith("```")) { inFence = !inFence; continue }
    if (!inFence && !/^[-*#>`!]/.test(t)) {
      const m = t.match(/^([^:]{1,24}):\s*(\S.*)?$/)
      if (m && FIELD_LABELS.has(m[1].trim())) break
    }
    out.push(line)
  }
  return out.join(`\n`).trim()
}

/**
 * The PR template compliance check: aligned with the rules of
 * pr-contribution-rules.yml, plus a non-empty summary and the mandatory AI
 * coding disclosure (the template marks them required, CI does not check
 * them).
 * prInfo: the JSON of gh pr view (with body / author.login); repoOwner: the
 * owner of the repository.
 */
export function checkTemplate(prInfo, repoOwner) {
  const body = prInfo.body || ``
  const findings = []
  const summary = readSection(body, `Summary`)
  const prType = readSection(body, `PR Type`)
  const prCategory = readSection(body, `PR Category`)
  const latest = readSection(body, `Latest Codebase Confirmation`)
  const evidenceRules = readSection(body, `Test Evidence & Upstream Sync`)
  const visualRules = readSection(body, `Visual Fix Requirements`)
  const validation = readSection(body, `Local Validation`)
  const evidence = readSection(body, `Local Feature Evidence`)
  const packages = readSection(body, `Affected Packages`)

  if (isBlank(summary)) {
    findings.push({ severity: `reject`, rule: `template`, message: `the PR summary (Summary) is empty` })
  }
  if (!hasAnyCheckedBox(prType)) {
    findings.push({ severity: `reject`, rule: `template`, message: `no item is checked in PR Type` })
  }
  if (!hasAnyCheckedBox(prCategory)) {
    findings.push({ severity: `reject`, rule: `template`, message: `no item is checked in PR Category` })
  }
  if (!hasCheckedLine(latest, `I developed on the latest`)) {
    findings.push({ severity: `reject`, rule: `template`, message: `Latest Codebase Confirmation is not checked (the PR must be based on the latest dev branch)` })
  }
  const validationCommands = readField(validation, `Commands executed`)
  const validationSummary = readField(validation, `Result summary`)
  if (isBlank(validationCommands) || isBlank(validationSummary)) {
    findings.push({ severity: `reject`, rule: `template`, message: `the executed commands and the result summary of Local Validation are not filled in` })
  }

  // AI coding disclosure (required by the template; CI does not check it, so
  // this tool fills the gap)
  const ai = readSection(body, `AI Coding Disclosure`)
  const fullyAI = hasCheckedLine(ai, `Fully AI-coded`)
  const partialAI = hasCheckedLine(ai, `Partially AI-assisted`)
  const noAI = hasCheckedLine(ai, `No AI coding assistance was used`)
  if (!fullyAI && !partialAI && !noAI) {
    findings.push({ severity: `reject`, rule: `template`, message: `no item is checked in AI Coding Disclosure (the template marks it required)` })
  } else if ((fullyAI || partialAI) && !noAI) {
    const model = readField(ai, `AI model used`)
    if (isBlank(model) || /^(n\/a|none)$/i.test(model)) {
      findings.push({ severity: `reject`, rule: `template`, message: `AI coding is declared but the AI model used is not filled in` })
    }
  }

  const isRepoOwner = prInfo.author && prInfo.author.login === repoOwner
  if (!isRepoOwner) {
    // The evidence bar of a contributor PR (the template marks "Test Evidence
    // & Upstream Sync" required): self-test evidence plus evidence that the
    // tests pass again after syncing the latest upstream dev branch; a
    // missing one is a rejection.
    if (!hasCheckedLine(evidenceRules, `I provided evidence of my own local testing`)) {
      findings.push({ severity: `reject`, rule: `template`, message: `a contributor PR must check the self-test evidence item of "Test Evidence & Upstream Sync" (the evidence of your own local testing)` })
    }
    if (!hasCheckedLine(evidenceRules, `I synced the latest upstream`)) {
      findings.push({ severity: `reject`, rule: `template`, message: `a contributor PR must check the upstream sync item of "Test Evidence & Upstream Sync" (sync the latest dev code and attach the evidence of the retest)` })
    }
    const userFacing = hasCheckedLine(prType, `User-facing feature or behavior change`)
    const visualFix = hasCheckedLine(prType, `Visual fix`)
    if ((visualFix || userFacing) && !hasEvidence(evidence)) {
      findings.push({ severity: `reject`, rule: `template`, message: `a visual fix / user-visible change PR must carry screenshot or video evidence (a visual fix also needs a screenshot of the finished state or a before/after comparison)` })
    }
    if (visualFix) {
      if (!hasCheckedLine(visualRules, `I provided a screenshot of the finished fix`)) {
        findings.push({ severity: `reject`, rule: `template`, message: `a visual fix PR must check the finished screenshot item of "Visual Fix Requirements" (the screenshot of the finished fix)` })
      }
      const aiUsed = fullyAI || partialAI
      if (aiUsed && !hasCheckedLine(visualRules, `The AI model used for the fix supports image input`)) {
        findings.push({ severity: `reject`, rule: `template`, message: `a visual fix must be done with a multimodal AI model that supports image input (check the item in "Visual Fix Requirements" and fill in the model name)` })
      }
      if (aiUsed) {
        const model = readField(ai, `AI model used`)
        if (isBlank(model) || TEXT_ONLY_MODEL_RES.some((re) => re.test(model))) {
          findings.push({ severity: `reject`, rule: `template`, message: `the AI model used for a visual fix must be multimodal (image input supported); a visual PR fixed with a text-only model (such as deepseek-chat / deepseek-reasoner / gpt-3.5) is not accepted` })
        }
      }
    }
  }

  if (packages && !hasAnyCheckedBox(packages)) {
    findings.push({ severity: `warn`, rule: `template`, message: `Affected Packages is not checked (please explain a documentation-only / script-only change)` })
  }
  return findings
}

/** The commit message check: Conventional Commits (warn) + emoji (reject). */
export function checkCommits(commits) {
  const findings = []
  for (const commit of commits || []) {
    const headline = (commit.messageHeadline || ``).trim()
    if (!headline) continue
    if (!CONVENTIONAL_COMMIT_RE.test(headline)) {
      findings.push({ severity: `warn`, rule: `commit-message`, message: `the commit message does not follow Conventional Commits: ` + headline })
    }
    if (EMOJI_RE.test(headline)) {
      findings.push({ severity: `reject`, rule: `emoji`, message: `the commit message contains an emoji: ` + headline })
    }
  }
  return findings
}

/** The overall verdict: reject first, then a failed build, then warn. */
export function finalVerdict(findings, buildResult) {
  if (findings.some((f) => f.severity === `reject`)) return `REJECT`
  if (buildResult && buildResult.failures.length > 0) return `FAIL`
  if (findings.some((f) => f.severity === `warn`)) return `WARN`
  return `PASS`
}

export function fmtBytes(bytes) {
  if (!bytes) return `0 B`
  const units = [`B`, `KB`, `MB`, `GB`]
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1 }
  return `` + (v >= 100 ? Math.round(v) : v.toFixed(1)) + ` ` + units[i]
}

// ---------------------------------------------------------------- execution layer

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: `utf8`,
    maxBuffer: 256 * 1024 * 1024,
    ...opts,
  })
  if (res.error) throw res.error
  return { status: res.status, stdout: res.stdout || ``, stderr: res.stderr || `` }
}

function runOk(cmd, args, opts = {}) {
  const res = run(cmd, args, opts)
  if (res.status !== 0) {
    const tail = (res.stderr || res.stdout || ``).trim().split(`\n`).slice(-5).join(`\n`)
    throw new Error(`` + cmd + ` ` + args.join(` `) + ` failed (exit ` + res.status + `): ` + tail)
  }
  return res.stdout
}

function findRepoRoot(start) {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, `.git`))) return dir
    const parent = resolve(dir, `..`)
    if (parent === dir) throw new Error(`the git repository root was not found`)
    dir = parent
  }
}

function inferRepoFromRemote(repoRoot) {
  const out = runOk(`git`, [`remote`, `get-url`, `origin`], { cwd: repoRoot }).trim()
  const m = out.match(/(?:github\.com[:/])([^\s/]+)\/([^\s/]+?)(?:\.git)?$/)
  if (!m) throw new Error(`the repository could not be inferred from the remote: ` + out)
  return `` + m[1] + `/` + m[2]
}

function gh(args, opts = {}) {
  return runOk(`gh`, args, opts)
}

function ghJson(args) {
  return JSON.parse(gh(args))
}

/** Fetches the basic PR information (gh pr view --json). */
async function fetchPrInfo(repo, number) {
  return ghJson([
    `pr`, `view`, String(number), `--repo`, repo, `--json`,
    `number,title,url,state,isDraft,mergeable,author,baseRefName,headRefName,headRefOid,body,commits,createdAt`,
  ])
}

/** Lists the open PRs. */
function listOpenPrs(repo) {
  return ghJson([`pr`, `list`, `--repo`, repo, `--state`, `open`, `--json`, `number,isDraft`])
}

/** Parses the CLI arguments. */
export function parseArgs(argv) {
  const opts = {
    prs: [], open: false, includeDraft: false, skipBuild: false, cleanup: false,
    worktreeRoot: null,
    concurrency: DEFAULT_CONCURRENCY, maxAdded: DEFAULT_MAX_ADDED, maxDeleted: DEFAULT_MAX_DELETED,
    maxFileBytes: DEFAULT_MAX_FILE_BYTES, json: false, color: true, repo: null, help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => { i += 1; return argv[i] }
    if (/^\d+$/.test(a)) opts.prs.push(Number(a))
    else if (a === `--open`) opts.open = true
    else if (a === `--include-draft`) opts.includeDraft = true
    else if (a === `--skip-build`) opts.skipBuild = true
    else if (a === `--cleanup`) opts.cleanup = true
    else if (a === `--workdir`) opts.worktreeRoot = next()
    else if (a === `--json`) opts.json = true
    else if (a === `--no-color`) opts.color = false
    else if (a === `-h` || a === `--help`) opts.help = true
    else if (a === `--repo`) opts.repo = next()
    else if (a === `--concurrency`) opts.concurrency = Number(next()) || DEFAULT_CONCURRENCY
    else if (a === `--max-added`) opts.maxAdded = Number(next()) || DEFAULT_MAX_ADDED
    else if (a === `--max-deleted`) opts.maxDeleted = Number(next()) || DEFAULT_MAX_DELETED
    else if (a === `--max-file-bytes`) opts.maxFileBytes = Number(next()) || DEFAULT_MAX_FILE_BYTES
    else throw new Error(`unknown argument: ` + a + ` (see the usage with --help)`)
  }
  if (!opts.help && !opts.cleanup && !opts.prs.length && !opts.open) throw new Error(`a PR number or --open is required (except in --cleanup mode)`)
  return opts
}

/** A simple concurrency pool. */
async function mapLimit(items, limit, fn) {
  const results = Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const idx = cursor
      cursor += 1
      if (idx >= items.length) return
      results[idx] = await fn(items[idx], idx)
    }
  })
  await Promise.all(workers)
  return results
}

function runGit(repoRoot, args) {
  return runOk(`git`, args, { cwd: repoRoot })
}

/** Runs git inside the given directory (the worktree). */
function runGitIn(workdir, args) {
  return runOk(`git`, args, { cwd: workdir })
}

/** Collects the diff data of a PR (numstat / name-status / added files / the full diff / the file sizes).
 * The full diff is not produced when the size limit is exceeded (to avoid the output and the scanning cost of a huge PR).
 */
export function collectPrDiff(repoRoot, prInfo, maxAdded = DEFAULT_MAX_ADDED, maxDeleted = DEFAULT_MAX_DELETED) {
  const base = `origin/` + prInfo.baseRefName
  const head = `refs/pr-review/` + prInfo.number + `/head`
  const range = `` + base + `...` + head
  const numstat = parseNumstat(runGit(repoRoot, [`diff`, `--numstat`, range]))
  const allChanges = parseNameStatus(runGit(repoRoot, [`diff`, `--name-status`, range]))
  const addedStat = parseNumstat(runGit(repoRoot, [`diff`, `--numstat`, `--diff-filter=A`, range]))
  const overLimit = numstat.totalAdded > maxAdded || numstat.totalDeleted > maxDeleted
  let diffText = ``
  if (!overLimit) diffText = runGit(repoRoot, [`diff`, `--unified=0`, range])
  const sizes = {}
  if (addedStat.files.length) {
    // No path argument is passed (too many added files would exceed ARG_MAX);
    // everything is listed and then picked as needed
    const wanted = new Set(addedStat.files.map((f) => f.path))
    const ls = runGit(repoRoot, [`ls-tree`, `-r`, `-l`, head])
    for (const line of ls.split(`\n`)) {
      if (!line.trim()) continue
      const tab = line.indexOf(`\t`)
      if (tab === -1) continue
      const path = line.slice(tab + 1)
      if (!wanted.has(path)) continue
      const meta = line.slice(0, tab).split(/\s+/)
      sizes[path] = Number(meta[3] || 0)
    }
  }
  return {
    stat: numstat,
    addedFiles: addedStat.files,
    allChanges,
    diffText,
    sizes,
  }
}

/** The static review: pure data -> findings. A PR above the size limit is rejected outright, without a content scan or a template check. */
export function staticReview(prInfo, diff, opts, repoOwner) {
  const sizeFindings = checkSize(diff.stat, opts.maxAdded, opts.maxDeleted)
  if (sizeFindings.some((f) => f.severity === `reject`)) {
    return [...sizeFindings, ...checkForbiddenFiles(diff.addedFiles, diff.sizes, opts.maxFileBytes)]
  }
  // addedLinesFromDiff parses once; the secret and the emoji scan share it.
  const addedLines = addedLinesFromDiff(diff.diffText)
  return [
    ...sizeFindings,
    ...checkForbiddenFiles(diff.addedFiles, diff.sizes, opts.maxFileBytes),
    ...checkSecrets(diff.diffText, addedLines),
    ...checkEmoji(diff.diffText, addedLines),
    ...checkWorkflowChanges(diff.allChanges),
    ...checkLockfile(diff.allChanges),
    ...checkTemplate(prInfo, repoOwner),
    ...checkCommits(prInfo.commits),
  ]
}

/** Runs the CI gate sequence on a worktree in the ~/remote-e2e workspace (reused for the same head and kept afterwards for the periodic cleanup). */
export function buildVerify(repoRoot, number, headRef, worktreeRoot) {
  const workdir = join(worktreeRoot, `pr-` + number)
  const results = { failures: [], logs: {}, workdir }
  mkdirSync(worktreeRoot, { recursive: true })
  try {
    const headSha = runGit(repoRoot, [`rev-parse`, headRef]).trim()
    const porcelain = runGit(repoRoot, [`worktree`, `list`, `--porcelain`])
    let cur = null
    let existingHead = null
    for (const line of porcelain.split(`\n`)) {
      if (line.startsWith(`worktree `)) cur = line.slice(9)
      else if (line.startsWith(`HEAD `) && cur === workdir) existingHead = line.slice(5)
    }
    if (existingHead === headSha) {
      results.reused = true
      // The previous build rebuilt the bundle (with a local path embedded in
      // it), so a clean worktree is restored before the reuse (the worktree is
      // a dedicated temporary directory)
      runGitIn(workdir, [`clean`, `-fdx`])
      runGitIn(workdir, [`reset`, `--hard`, `HEAD`])
    } else {
      if (existingHead) runGit(repoRoot, [`worktree`, `remove`, `--force`, workdir])
      runGit(repoRoot, [`worktree`, `add`, `--detach`, workdir, headRef])
    }
  } catch (e) {
    results.failures.push(`worktree`)
    results.logs.worktree = String(e.message)
    return results
  }
  try {
    for (const [name, cmd, args, timeoutMs] of BUILD_STEPS) {
      const res = run(cmd, args, { cwd: workdir, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
      const tail = (res.stdout + `\n` + res.stderr).trim().split(`\n`).slice(-30).join(`\n`)
      results.logs[name] = tail
      if (res.status !== 0 || res.signal) {
        results.failures.push(name)
        break
      }
    }
  } catch (e) {
    results.failures.push(`runner`)
    results.logs.runner = String(e.message)
  }
  return results
}

/** Cleans up the workspace: removes every worktree below it, deletes the directory and the leftover refs. Returns the number of removed worktrees. */
export function cleanupWorktrees(repoRoot, worktreeRoot) {
  const removed = []
  try {
    const porcelain = runGit(repoRoot, [`worktree`, `list`, `--porcelain`])
    let cur = null
    for (const line of porcelain.split(`\n`)) {
      if (line.startsWith(`worktree `)) cur = line.slice(9)
      else if (line === `` && cur) {
        if (cur === worktreeRoot || cur.startsWith(worktreeRoot + `/`)) removed.push(cur)
        cur = null
      }
    }
  } catch { /* ignored */ }
  for (const p of removed) {
    try { runGit(repoRoot, [`worktree`, `remove`, `--force`, p]) } catch { /* ignored */ }
  }
  rmSync(worktreeRoot, { recursive: true, force: true })
  try {
    const refs = runGit(repoRoot, [`for-each-ref`, `--format=%(refname)`, `refs/pr-review/`])
    for (const ref of refs.trim().split(`\n`)) {
      if (ref) runGit(repoRoot, [`update-ref`, `-d`, ref])
    }
  } catch { /* no leftover ref */ }
  return removed.length
}

/** Cleans up the leftovers of the last run on startup: prunes the invalid worktrees and deletes the leftover refs/pr-review/*. */
function cleanupStale(repoRoot) {
  try { runGit(repoRoot, [`worktree`, `prune`]) } catch { /* ignored */ }
  try {
    const refs = runGit(repoRoot, [`for-each-ref`, `--format=%(refname)`, `refs/pr-review/`])
    for (const ref of refs.trim().split(`\n`)) {
      if (ref) runGit(repoRoot, [`update-ref`, `-d`, ref])
    }
  } catch { /* no leftover ref */ }
}

// ---------------------------------------------------------------- CLI

const HELP = `Usage: node scripts/pr-review.mjs [options] [PR numbers...]

Reviews remote PRs in batches locally: static hard rules + a workspace worktree build verification (aligned with the CI gates).

  PR numbers...              review the given PRs (several allowed)
  --open                    review every open PR (several at once)
  --repo owner/repo         the target repository (inferred from the git remote by default)
  --include-draft           include draft PRs (skipped by default)
  --skip-build              skip the worktree build verification (static checks only)
  --workdir <path>          the worktree workspace root (~/remote-e2e by default)
  --cleanup                 remove every worktree of the workspace and exit (for the periodic cleanup)
  --concurrency N           the number of parallel reviews (2 by default)
  --max-added N             the added-line limit, a PR above it is rejected (10000 by default)
  --max-deleted N           the deleted-line limit, a PR above it is rejected (10000 by default)
  --max-file-bytes N        the size limit of an added text file (1048576 by default)
  --json                    JSON output
  --no-color                disable the colors
  -h, --help                show the help

verdict: REJECT(hard rules) / FAIL(build gates) / WARN(warnings that need a human) / PASS / SKIP / ERROR
Exit code: 1 when a REJECT/FAIL/ERROR is present, otherwise 0.`

function colorize(color, code, text) {
  return color ? `\x1b[` + code + `m` + text + `\x1b[0m` : text
}

const VERDICT_STYLE = {
  REJECT: [`31`, `REJECT`],
  FAIL: [`31`, `FAIL`],
  ERROR: [`31`, `ERROR`],
  WARN: [`33`, `WARN`],
  PASS: [`32`, `PASS`],
  SKIP: [`90`, `SKIP`],
}

/** The complete review of a single PR (after the fetch). */
async function reviewPr(number, prInfo, ctx) {
  const { repoRoot, opts, repoOwner } = ctx
  try {
    if (prInfo.state !== `OPEN`) {
      return { number, verdict: `SKIP`, reason: `the PR state is ` + prInfo.state, title: prInfo.title }
    }
    if (prInfo.isDraft && !opts.includeDraft) {
      return { number, verdict: `SKIP`, reason: `a draft PR (review it with --include-draft)`, title: prInfo.title }
    }
    const headRef = `refs/pr-review/` + number + `/head`
    const diff = collectPrDiff(repoRoot, prInfo, opts.maxAdded, opts.maxDeleted)
    const findings = staticReview(prInfo, diff, opts, repoOwner)
    const rejects = findings.filter((f) => f.severity === `reject`)
    let buildResult = null
    if (!rejects.length) {
      buildResult = opts.skipBuild
        ? { failures: [] }
        : buildVerify(repoRoot, number, headRef, opts.worktreeRoot || DEFAULT_WORKTREE_ROOT)
    }
    const verdict = finalVerdict(findings, buildResult)
    const result = {
      number, title: prInfo.title, url: prInfo.url,
      verdict, reason: ``,
      author: prInfo.author?.login || ``,
      isDraft: prInfo.isDraft, mergeable: prInfo.mergeable,
      baseRefName: prInfo.baseRefName,
      stats: {
        files: diff.stat.files.length,
        added: diff.stat.totalAdded,
        deleted: diff.stat.totalDeleted,
        newFiles: diff.addedFiles.length,
      },
      findings,
      build: buildResult ? { failures: buildResult.failures, workdir: buildResult.workdir || null, skipped: opts.skipBuild, reused: buildResult.reused || false } : null,
    }
    if (verdict === `FAIL`) result.reason = `the build gates failed: ` + buildResult.failures.join(`, `)
    return result
  } catch (e) {
    return { number, verdict: `ERROR`, reason: String(e.message), title: prInfo.title || ``, findings: [] }
  }
}

function formatHuman(results, opts) {
  const c = (code, text) => colorize(opts.color, code, text)
  const lines = []
  for (const r of results) {
    const [code, label] = VERDICT_STYLE[r.verdict] || [`0`, r.verdict]
    lines.push(c(code, `#` + r.number + ` ` + label.padEnd(6) + ` ` + (r.title || ``) + ` (` + (r.author || `?`) + `)`))
    if (r.verdict === `ERROR` || r.verdict === `SKIP`) {
      lines.push(`  reason: ` + r.reason)
      lines.push(``)
      continue
    }
    lines.push(`  ` + r.stats.files + ` files  +` + r.stats.added.toLocaleString(`en-US`) + `/-` + r.stats.deleted.toLocaleString(`en-US`) + ` lines (` + r.stats.newFiles + ` added files) mergeable=` + r.mergeable)
    if (r.verdict === `FAIL`) lines.push(`  reason: ` + r.reason)
    const ruleCounts = {}
    const ruleShown = {}
    for (const f of r.findings) ruleCounts[f.rule] = (ruleCounts[f.rule] || 0) + 1
    for (const f of r.findings) {
      const shown = ruleShown[f.rule] || 0
      if (shown >= 8) continue
      ruleShown[f.rule] = shown + 1
      const tag = f.severity === `reject` ? `reject` : f.severity === `warn` ? `warn` : `info`
      const color = f.severity === `reject` ? `31` : f.severity === `warn` ? `33` : `90`
      lines.push(c(color, `  [` + tag + `] [` + f.rule + `] ` + f.message))
    }
    for (const [rule, total] of Object.entries(ruleCounts)) {
      if (total > 8) lines.push(`  ... [` + rule + `] ` + total + ` hits in total, only the first 8 are shown (use --json for all of them)`)
    }
    if (r.build && r.build.failures.length) {
      lines.push(c(`31`, `  [failed] build gates: ` + r.build.failures.join(` -> `)))
    } else if (r.build && !r.build.skipped && r.verdict === `PASS`) {
      lines.push(c(`32`, `  [passed] the worktree build and all gates passed`))
    }
    if (r.build && r.build.workdir && !r.build.skipped) lines.push(`  worktree: ` + r.build.workdir + (r.build.reused ? ` (reused)` : ``))
    lines.push(``)
  }
  const summary = results.map((r) => {
    const [code, label] = VERDICT_STYLE[r.verdict] || [`0`, r.verdict]
    return `` + c(code, label.padEnd(6)) + ` #` + String(r.number).padStart(4) + ` ` + (r.title || ``).slice(0, 60)
  })
  lines.push(`-- summary --`)
  lines.push(...summary)
  const counts = {}
  for (const r of results) counts[r.verdict] = (counts[r.verdict] || 0) + 1
  lines.push(`total ` + results.length + ` PRs: ` + Object.entries(counts).map(([k, v]) => `` + k + ` ` + v).join(`  `))
  return lines.join(`\n`)
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv)
  if (opts.help) {
    console.log(HELP)
    return 0
  }
  const cwd = env.PR_REVIEW_CWD || process.cwd()
  const repoRoot = findRepoRoot(cwd)
  const repo = opts.repo || inferRepoFromRemote(repoRoot)
  const repoOwner = repo.split(`/`)[0]
  const worktreeRoot = opts.worktreeRoot || DEFAULT_WORKTREE_ROOT
  cleanupStale(repoRoot)
  if (opts.cleanup) {
    const removed = cleanupWorktrees(repoRoot, worktreeRoot)
    console.log(`the workspace ` + worktreeRoot + ` was cleaned up (` + removed + ` worktrees removed)`)
    return 0
  }

  const all = opts.prs.length
    ? opts.prs.map((n) => ({ number: n }))
    : listOpenPrs(repo).map((p) => ({ number: p.number, isDraft: p.isDraft }))
  if (!all.length) {
    console.error(`there is no PR to review`)
    return 0
  }

  // 1. Fetch the PR information in parallel
  const infos = await mapLimit(all, 8, async (p) => ({ p, info: await fetchPrInfo(repo, p.number) }))
  // 2. Fetch serially: the base branch and each PR head (git fetch takes a ref
  // lock, so it must be serial)
  const bases = [...new Set(infos.map(({ info }) => info.baseRefName))]
  for (const b of bases) {
    try { runGit(repoRoot, [`fetch`, `origin`, b]) } catch { /* the base may already be up to date */ }
  }
  for (const { p } of infos) {
    try {
      runGit(repoRoot, [`fetch`, `-f`, `origin`, `pull/` + p.number + `/head:refs/pr-review/` + p.number + `/head`])
    } catch (e) {
      console.error(`the head of PR #` + p.number + ` could not be fetched: ` + e.message)
    }
  }
  // 3. Review concurrently
  const results = await mapLimit(infos, opts.concurrency, async ({ p, info }) => reviewPr(p.number, info, { repoRoot, opts, repoOwner, worktreeRoot }))

  // 4. Output
  if (opts.json) {
    console.log(JSON.stringify({ repo, results }, null, 2))
  } else {
    console.log(formatHuman(results, opts))
  }
  return results.some((r) => r.verdict === `REJECT` || r.verdict === `FAIL` || r.verdict === `ERROR`) ? 1 : 0
}

// Run directly (not triggered when a test imports the module)
if (process.argv[1] && import.meta.url === `file://` + resolve(process.argv[1])) {
  main().then((code) => { process.exitCode = code })
    .catch((e) => { console.error(e.message); process.exitCode = 1 })
}
