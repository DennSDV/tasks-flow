import { test } from "node:test"
import assert from "node:assert/strict"
import {
  parseNumstat, parseNameStatus, addedLinesFromDiff,
  checkSize, checkForbiddenFiles, checkSecrets, checkEmoji,
  checkWorkflowChanges, checkLockfile, checkTemplate, checkCommits,
  finalVerdict, parseArgs, fmtBytes, DEFAULT_MAX_ADDED,
} from "./pr-review.mjs"

// ---------------------------------------------------------------- parseNumstat

test(`parseNumstat parses the regular lines and the binary lines`, () => {
  const stat = parseNumstat(`10\t20\ta.ts\n-\t-\tb.png\n0\t3\tc.ts`)
  assert.equal(stat.files.length, 3)
  assert.equal(stat.files[0].added, 10)
  assert.equal(stat.files[0].deleted, 20)
  assert.equal(stat.files[0].binary, false)
  assert.equal(stat.files[1].binary, true)
  assert.equal(stat.files[1].added, 0)
  assert.equal(stat.totalAdded, 10)
  assert.equal(stat.totalDeleted, 23)
})

test(`parseNumstat ignores the empty lines and the invalid lines`, () => {
  const stat = parseNumstat(`\n\t\t\n  garbage`)
  assert.equal(stat.files.length, 0)
})

// ---------------------------------------------------------------- parseNameStatus

test(`parseNameStatus parses A/M/D`, () => {
  const out = parseNameStatus(`A\tnew.ts\nM\told.ts\nD\tgone.ts`)
  assert.deepEqual(out, [
    { status: `A`, path: `new.ts` },
    { status: `M`, path: `old.ts` },
    { status: `D`, path: `gone.ts` },
  ])
})

// ---------------------------------------------------------------- checkSize

test(`the size limit: exactly at the limit passes, above it is rejected`, () => {
  assert.equal(checkSize({ totalAdded: 10000, totalDeleted: 100 }).length, 0)
  assert.equal(checkSize({ totalAdded: 10001, totalDeleted: 100 }).length, 1)
  const f = checkSize({ totalAdded: 10001, totalDeleted: 100 })
  assert.equal(f[0].severity, `reject`)
  assert.equal(f[0].rule, `size`)
})

test(`the deletions are bound by the limit as well`, () => {
  const f = checkSize({ totalAdded: 10, totalDeleted: 10001 })
  assert.equal(f.length, 1)
  assert.match(f[0].message, /deleted/)
})

test(`a custom limit takes effect`, () => {
  assert.equal(checkSize({ totalAdded: 50, totalDeleted: 0 }, 100, 100).length, 0)
  assert.equal(checkSize({ totalAdded: 150, totalDeleted: 0 }, 100, 100).length, 1)
})

// ---------------------------------------------------------------- checkForbiddenFiles

test(`forbidden paths: node_modules and the key files are rejected`, () => {
  const f = checkForbiddenFiles([
    { path: `.pnpm-store/v11/files/01/abc`, binary: false },
    { path: `packages/x/node_modules/pkg/index.js`, binary: false },
    { path: `config/.env`, binary: false },
    { path: `keys/id_rsa`, binary: false },
  ])
  assert.equal(f.length, 4)
  assert.ok(f.every((x) => x.severity === `reject`))
})

test(`a binary outside the allowlist is rejected, a binary inside it passes`, () => {
  const f = checkForbiddenFiles([
    { path: `assets/evil.exe`, binary: true },
    { path: `assets/ok.png`, binary: true },
  ])
  assert.equal(f.length, 1)
  assert.equal(f[0].rule, `binary`)
  assert.match(f[0].message, /evil\.exe/)
})

test(`an oversized text file is rejected, an oversized media file warns`, () => {
  const f = checkForbiddenFiles([
    { path: `big.ts`, binary: false },
    { path: `big.png`, binary: true },
  ], { "big.ts": 2 * 1024 * 1024, "big.png": 8 * 1024 * 1024 })
  assert.equal(f.length, 2)
  assert.equal(f[0].severity, `reject`)
  assert.equal(f[0].rule, `large-file`)
  assert.equal(f[1].severity, `warn`)
})

// ---------------------------------------------------------------- addedLinesFromDiff

test(`diff added-line extraction: the file and the line number are correct`, () => {
  const diff = [
    `diff --git a/a.ts b/a.ts`,
    `--- a/a.ts`,
    `+++ b/a.ts`,
    `@@ -1,2 +1,3 @@`,
    `+line1`,
    `+line2`,
    `diff --git a/b.ts b/b.ts`,
    `@@ -5 +5,2 @@`,
    `+line5`,
  ].join(`\n`)
  const out = addedLinesFromDiff(diff)
  assert.deepEqual(out, [
    { path: `a.ts`, line: 1, text: `line1` },
    { path: `a.ts`, line: 2, text: `line2` },
    { path: `b.ts`, line: 5, text: `line5` },
  ])
})

test(`diff added-line extraction: the '\\ No newline at end of file' marker is ignored`, () => {
  const diff = [
    `diff --git a/f.txt b/f.txt`,
    `--- a/f.txt`,
    `+++ b/f.txt`,
    `@@ -1 +1 @@`,
    `-old`,
    `\\ No newline at end of file`,
    `+new`,
  ].join(`\n`)
  const out = addedLinesFromDiff(diff)
  assert.deepEqual(out, [{ path: `f.txt`, line: 1, text: `new` }])
})

// ---------------------------------------------------------------- checkSecrets

test(`the secret scan: a match is rejected, a test directory downgrades it to a warning`, () => {
  const diff = [
    `diff --git a/src/api.ts b/src/api.ts`,
    `@@ -1 +1 @@`,
    `+token = ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`,
    `diff --git a/tests/fixture.ts b/tests/fixture.ts`,
    `@@ -1 +1 @@`,
    `+const key = AKIAABCDEFGHIJKLMNOP`,
  ].join(`\n`)
  const f = checkSecrets(diff)
  assert.equal(f.length, 2)
  assert.equal(f[0].severity, `reject`)
  assert.equal(f[1].severity, `warn`)
})

test(`a private key block matches`, () => {
  const diff = `diff --git a/k b/k\n@@ -1 +1 @@\n+-----BEGIN RSA PRIVATE KEY-----`
  const f = checkSecrets(diff)
  assert.equal(f.length, 1)
  assert.match(f[0].message, /private key/)
})

// ---------------------------------------------------------------- checkEmoji

test(`the emoji scan: a match is rejected`, () => {
  const diff = `diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n+hello \u{1F600} world`
  const f = checkEmoji(diff)
  assert.equal(f.length, 1)
  assert.equal(f[0].severity, `reject`)
  assert.match(f[0].message, /U\+1F600/)
})

test(`the emoji scan: plain text passes`, () => {
  const diff = `diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n+plain text`
  assert.equal(checkEmoji(diff).length, 0)
})

// ---------------------------------------------------------------- workflow and lockfile

test(`a modified CI workflow is rejected`, () => {
  const f = checkWorkflowChanges([
    { status: `M`, path: `.github/workflows/ci.yml` },
    { status: `M`, path: `src/index.ts` },
  ])
  assert.equal(f.length, 1)
  assert.equal(f[0].rule, `ci-files`)
})

test(`a lockfile change is reported`, () => {
  const f = checkLockfile([
    { status: `M`, path: `pnpm-lock.yaml` },
    { status: `M`, path: `README.md` },
  ])
  assert.equal(f.length, 1)
  assert.equal(f[0].severity, `info`)
})

// ---------------------------------------------------------------- checkTemplate

function makeBody(overrides = {}) {
  const parts = [
    `## Summary`,
    `Add a test feature`,
    `## Affected Packages`,
    `- [x] Task board packages/dsh-tasks-flow`,
    `## PR Category`,
    `- [x] Plugin features (task board / right panel / remote Web UI / SSH / settings / aggregate package)`,
    `## PR Type`,
    `- [x] User-facing feature or behavior change`,
    ...(overrides.visual ? [`- [x] Visual fix (fixes of UI / visual issues)`] : []),
    `## Latest Codebase Confirmation`,
    `- [x] I developed on the latest \`dev\` branch, or I rebased / merged the latest \`dev\` before committing.`,
    `## Test Evidence & Upstream Sync`,
    `- [x] I provided evidence of my own local testing (the commands executed / test results / runtime screenshots).`,
    `- [x] I synced the latest upstream \`dev\` branch (\`git fetch origin && git rebase origin/dev\`) and attached evidence that the tests pass again after the sync (screenshots for visual / user-visible changes).`,
    ...(overrides.visual ? [
      `## Visual Fix Requirements`,
      `- [x] I provided a screenshot of the finished fix (the finished state or a before/after comparison).`,
      `- [x] The AI model used for the fix supports image input (a multimodal model); this item counts as satisfied when no AI coding was used.`,
    ] : []),
    `## AI Coding Disclosure`,
    `- [x] Partially AI-assisted: AI helped write or modify some of the programming changes.`,
    `AI model used: DeepSeek`,
    `Coding agent tool used: DSH`,
    `## Local Validation`,
    `Commands executed: pnpm build`,
    `Result summary: passed`,
    `## Local Feature Evidence`,
    `Evidence:`,
    `![screenshot](https://github.com/user-attachments/assets/abc123)`,
  ].join(`\n`)
  return { ...overrides, body: overrides.body ?? parts }
}

test(`a complete template passes`, () => {
  const pr = makeBody({ author: { login: `someone` } })
  assert.equal(checkTemplate(pr, `owner`).length, 0)
})

test(`an empty summary is rejected`, () => {
  const pr = makeBody({ author: { login: `someone` }, body: `` })
  const f = checkTemplate(pr, `owner`)
  assert.ok(f.some((x) => x.message.includes(`summary`)))
})

test(`an unchecked PR Category is rejected`, () => {
  // The real case: the contributor keeps the template option but does not
  // check it (`- [ ]`) instead of deleting the whole line.
  const body = makeBody({ author: { login: `someone` } }).body
    .replace(/^- \[x\] Plugin features/m, `- [ ] Plugin features`)
  const f = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(f.some((x) => x.message.includes(`PR Category`)))
})

test(`an unchecked AI disclosure is rejected`, () => {
  let body = makeBody().body
  body = body.replace(/^- \[x\] Partially AI-assisted.*$/m, ``)
  body = body.replace(/^AI model used:.*$/m, ``)
  const pr = { body, author: { login: `someone` } }
  const f = checkTemplate(pr, `owner`)
  assert.ok(f.some((x) => x.message.includes(`AI Coding Disclosure`)))
})

test(`AI declared but the model is empty is rejected`, () => {
  const body = makeBody().body.replace(/^AI model used:.*$/m, `AI model used:`)
  const pr = { body, author: { login: `someone` } }
  const f = checkTemplate(pr, `owner`)
  assert.ok(f.some((x) => x.message.includes(`AI model`)))
})

test(`an external contributor PR without a test screenshot is rejected; the repository owner is exempt`, () => {
  const noEvidence = makeBody({ author: { login: `someone` } }).body
    .replace(/^!\[screenshot\].*$/m, ``)
  const f1 = checkTemplate({ body: noEvidence, author: { login: `someone` } }, `owner`)
  assert.ok(f1.some((x) => x.message.includes(`evidence`)))
  const f2 = checkTemplate({ body: noEvidence, author: { login: `owner` } }, `owner`)
  assert.ok(!f2.some((x) => x.message.includes(`evidence`)))
})

test(`an external contributor PR without the self-test evidence / upstream sync item is rejected; the owner is exempt`, () => {
  let body = makeBody({ author: { login: `someone` } }).body
  body = body.replace(/^- \[x\] I provided evidence of my own local testing.*$/m, ``)
  const f1 = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(f1.some((x) => x.message.includes(`self-test evidence`)))
  body = body.replace(/^- \[x\] I synced the latest upstream.*$/m, ``)
  const f2 = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(f2.some((x) => x.message.includes(`upstream sync`)))
  const f3 = checkTemplate({ body, author: { login: `owner` } }, `owner`)
  assert.ok(!f3.some((x) => x.message.includes(`upstream sync`)))
})

test(`a visual fix PR: without the finished screenshot / the multimodal declaration is rejected`, () => {
  let body = makeBody({ author: { login: `someone` }, visual: true }).body
  body = body.replace(/^- \[x\] I provided a screenshot of the finished fix.*$/m, ``)
  const f1 = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(f1.some((x) => x.message.includes(`finished screenshot`)))
  body = body.replace(/^- \[x\] The AI model used for the fix supports image input.*$/m, ``)
  const f2 = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(f2.some((x) => x.message.includes(`multimodal`)))
})

test(`a visual fix PR: a text-only model is rejected, a multimodal model passes, the owner is exempt`, () => {
  const makeVisual = (model) => makeBody({ author: { login: `someone` }, visual: true }).body
    .replace(/^AI model used:.*$/m, `AI model used: ` + model)
  const f1 = checkTemplate({ body: makeVisual(`deepseek-chat`), author: { login: `someone` } }, `owner`)
  assert.ok(f1.some((x) => x.message.includes(`multimodal`)))
  const f2 = checkTemplate({ body: makeVisual(`DeepSeek-VL2`), author: { login: `someone` } }, `owner`)
  assert.ok(!f2.some((x) => x.message.includes(`multimodal`)))
  const f3 = checkTemplate({ body: makeVisual(`deepseek-chat`), author: { login: `owner` } }, `owner`)
  assert.ok(!f3.some((x) => x.message.includes(`multimodal`)))
})

test(`a text-only change needs no screenshot`, () => {
  let body = makeBody({ author: { login: `someone` } }).body
  body = body
    .replace(/^- \[x\] User-facing feature or behavior change.*$/m, `- [x] Maintenance / refactoring`)
    .replace(/^!\[screenshot\].*$/m, ``)
  const f = checkTemplate({ body, author: { login: `someone` } }, `owner`)
  assert.ok(!f.some((x) => x.message.includes(`evidence`)))
})

test(`an empty Local Validation is rejected`, () => {
  const body = makeBody().body
    .replace(/^Commands executed:.*$/m, `Commands executed:`)
    .replace(/^Result summary:.*$/m, `Result summary:`)
  const pr = { body, author: { login: `someone` } }
  const f = checkTemplate(pr, `owner`)
  assert.ok(f.some((x) => x.message.includes(`Local Validation`)))
})

test(`the Local Validation value supports the code fence and the list format (no field boundary is mistaken)`, () => {
  // Regression: readField once mistook a list line such as "- xxx: yyy" for the
  // next field label, which rejected a PR filled in according to the template
  // (a code fence + a list format).
  const body = makeBody().body
    .replace(`Commands executed: pnpm build`, `Commands executed:\n\n\u0060\u0060\u0060bash\npnpm install\npnpm --filter @linxin666/dsh-remote-bridge test\n\u0060\u0060\u0060\n`)
    .replace(`Result summary: passed`, `Result summary:\n\n- typecheck: passed.\n- test: 157/158 passed.`)
  const pr = { body, author: { login: `someone` } }
  const f = checkTemplate(pr, `owner`)
  assert.ok(!f.some((x) => x.message.includes(`Local Validation`)))
})

test(`the Local Validation value does not mistake a body line with a colon for a field boundary`, () => {
  // Regression: readField once mistook a summary body line such as "all
  // green: typecheck passes" for the next field label, which made the result
  // summary read as empty (the GitHub evidence check parses it correctly).
  const body = makeBody().body
    .replace(`Commands executed: pnpm build`, `Commands executed:\n\n\u0060\u0060\u0060bash\npnpm typecheck\npnpm test:scripts\n\u0060\u0060\u0060\n`)
    .replace(`Result summary: passed`, `Result summary:\n\nAll green: typecheck passes; test:scripts 87/87.`)
  const pr = { body, author: { login: `someone` } }
  const f = checkTemplate(pr, `owner`)
  assert.ok(!f.some((x) => x.message.includes(`Local Validation`)))
})

// ---------------------------------------------------------------- checkCommits

test(`the commit message check`, () => {
  const f = checkCommits([
    { messageHeadline: `feat(ssh): add tunnel support` },
    { messageHeadline: `random commit message` },
  ])
  assert.equal(f.length, 1)
  assert.equal(f[0].severity, `warn`)
  const bad = checkCommits([{ messageHeadline: `feat: ok \u{1F600}` }])
  assert.ok(bad.some((x) => x.severity === `reject` && x.rule === `emoji`))
})

// ---------------------------------------------------------------- finalVerdict

test(`the verdict priority`, () => {
  assert.equal(finalVerdict([], { failures: [] }), `PASS`)
  assert.equal(finalVerdict([{ severity: `warn` }], { failures: [] }), `WARN`)
  assert.equal(finalVerdict([{ severity: `reject` }], { failures: [] }), `REJECT`)
  assert.equal(finalVerdict([], { failures: [`build`] }), `FAIL`)
  assert.equal(finalVerdict([{ severity: `reject` }], { failures: [`build`] }), `REJECT`)
  assert.equal(finalVerdict([], null), `PASS`)
})

// ---------------------------------------------------------------- parseArgs

test(`the argument parsing`, () => {
  const o = parseArgs([`94`, `117`, `--open`, `--skip-build`, `--json`, `--concurrency`, `4`])
  assert.deepEqual(o.prs, [94, 117])
  assert.equal(o.open, true)
  assert.equal(o.skipBuild, true)
  assert.equal(o.json, true)
  assert.equal(o.concurrency, 4)
  assert.equal(o.maxAdded, DEFAULT_MAX_ADDED)
  const c = parseArgs([`--cleanup`, `--workdir`, `/tmp/x`])
  assert.equal(c.cleanup, true)
  assert.equal(c.worktreeRoot, `/tmp/x`)
  const h = parseArgs([`--help`])
  assert.equal(h.help, true)
  assert.throws(() => parseArgs([`--bogus`]))
})

test(`fmtBytes`, () => {
  assert.equal(fmtBytes(0), `0 B`)
  assert.equal(fmtBytes(1024), `1.0 KB`)
  assert.match(fmtBytes(1024 * 1024), /MB/)
})
