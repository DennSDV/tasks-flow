# Task handoff: the handling of the code review items that were explicitly deferred

> The task prompt for the next Agent / a new session. This session completed a whole-repository code review
> (bug / security / performance / reliability), about 36 issues were fixed and passed the whole-repository typecheck + tests.
> 4 items were judged to be "a larger refactoring" and were explicitly deferred; this document is their complete handoff description.
> Please read this document through before executing; the actual current code of the repository wins over this file in case of a conflict.
> The repository root: /Users/zcl/code/dsh-web-ui (git, private, the push is unlocked).

---

## 0. The background and the current state

- Done: the security, correctness, performance and reliability fixes of all the plugins (aionui-panel / git-graph / pet / live-stats / remote-web-ui /
  task-board / web-ui-settings / skins) and of the build scripts, all passing `pnpm -r typecheck` and `pnpm -r test`.
- The 4 items of this document are the ones that were judged during the review to be "an architectural / generator level refactoring" and were deliberately
  left alone. Their risk points are confirmed, but the changes would affect the generator output, the build artifacts or the rendering hot path, and they
  need independent verification, so they do not belong in the same commit as this round of fixes.

---

## 1. Skin center: on-demand loading of the 700KB base64 registry (performance)

- Location: `packages/skins/skin-center/src/client/generated/skins.ts` (about 705KB, `SKIN_CENTER_ENTRIES` inlines the prebuilt bundle text of each skin).
- The problem: the file is statically imported at the top of `SkinCenter.tsx`, so the GUI parses and keeps all the base64 content on every start
  (including the about 225KB JPEG of blue-fantasy and the two about 160KB WebP of dragon-heir), even when the user never opens the skin center card.
- The goal: make the big bundle / art resources load on demand - the corresponding text is parsed only when that skin is actually tried on / applied.
- The direction (pick one, depending on the research result):
  1. Split it into a separate chunk per skin and have `try-on.ts` fetch it on demand with a dynamic `import()`; or
  2. Split the art base64 out of the bundle and turn it into a fetch-on-demand resource (through the existing
     `/aionui-panel/raw` or the static route of the skin itself).
- Note: `scripts/skin-center-bundles` is the generator, so changing the loading style usually means changing the generator
  and the `try-on.ts` consumer side together; after the change `node scripts/skin-center-bundles` must be re-run and `--check` must pass, and the
  try-on / apply / exit-restore e2e must not regress.
- Acceptance: the GUI cold start no longer parses 700KB; opening the skin center and trying a skin still work; `skin-center-bundles --check`
  passes; the bundle size drops noticeably (compare the gzip).

## 2. Skin center: the CSP dependency of `(0, eval)` (security / maintainability)

- Location: the `loadAndApply` of `packages/skins/skin-center/src/client/try-on.ts`,
  which executes the embedded bundle with `;(0, eval)(entry.bundle)`.
- The current characterization: the bundle is generated at build time and is trusted (not user input), so it is not an XSS vector right now;
  but it depends on the page CSP allowing `eval`, and it duplicates the documented `window.__ModuleLoader__.load` handoff.
  Once the CSP is tightened (for example the `unsafe-eval` allowance is removed), the try-on silently stops working; and if the generator
  ever has a bug that splices untrusted text into the bundle, this is the code execution sink.
- The goal: remove `eval` and go through the fiber handoff of `window.__ModuleLoader__.load(...)` / `__DSH_MODULES__`
  (separating the registration from the materialization), or at least whitelist the known registry ids; at the same time make the README
  state the CSP requirement and the failure semantics.
- Note: it needs a regression verification of "trying on two skins with apply/dispose in sequence does not conflict" and of "the exit restores everything completely"
  (see `tests/try-on.spec.ts` and the shim path of `gallery/preview.html`).

## 3. Skin center: the generated artifact inlines the developer's absolute paths (reproducibility / information leak)

- Location: when `scripts/skin-center-bundles` generates `generated/skins.ts`, the region markers of the CSS modules
  carry build-machine absolute paths like `//#region \0dsh-css:/Users/zcl/code/dsh-web-ui/packages/skins/...`.
- The problem: the developer's local user name / directory structure is written into the committed artifact, and the generated file becomes non-reproducible across machines.
- The goal: the generator outputs a path-independent module id (for example a stable key of the package name + the relative src path), so that
  `generated/skins.ts` is deterministically reproducible and does not leak the local paths.
- Acceptance: after changing the machine / the parent directory of the repository, re-running `node scripts/skin-center-bundles` makes
  `git diff` show only the expected differences; `--check` passes; grepping the artifact finds no absolute paths such as `/Users/`.

## 4. live-stats: the O(n^2) surface accounting of the projection (performance)

- Location: `applySurface` / `applyOutputChunk` / `outputTokens` of `packages/dsh-live-stats/src/projection.ts`.
- The current state: `applySurface` appends a node per surface message and its replace uses two O(n)
  `findIndex` calls; `applyOutputChunk` copies the whole `blocks` array per delta;
  `outputTokens` recomputes the sum of all the blocks every time. In a long session every chunk does O(blocks) work,
  and the `surface` array only grows.
- The goal: use a `Map<seq, tokens>` for the O(1) location/deletion and maintain an incremental running sum instead of rescanning every time;
  confirm that the accumulation semantics of `surfaceTokens` do not change.
- Note: `projection.ts` is a pure replayable fold, so the change must keep the replay result byte-for-byte identical -
  take the existing assertions of `tests/projection.spec.ts` as the regression baseline and add a long-session / high-frequency delta benchmark if needed.
- Acceptance: the unit tests are all green; for a session of 10k+ blocks the processing time of a single chunk drops from O(n) to nearly O(1).

---

## The general constraints and the acceptance

- Follow the AGENTS.md of the repository: no emoji, no modification of the DSH source checkout, no push / npm publish,
  the `dsh-` prefix for a new package, and the unified build preset `shared/tsdown.client.ts`.
- After each item is done, run the `typecheck` + `test` of the corresponding package (for the skin related ones also run `node scripts/skin-center-bundles --check`
  and `node scripts/gallery-build --check`).
- When a change touches a generator, re-run the generator and check that the artifact diff contains only the expected differences.
- Delivery: the source + the necessary generated artifacts + the regression evidence (the test output / the screenshots), a clear commit message, no push.
---

## The landing record (landed on 2026-08-12)

All four items have been landed (in line with the direction above; the actual code is the source of truth):

1. On-demand loading: `generated/skins.ts` is now **metadata only** (722KB -> 5KB, the cold start no longer parses the embedded
   base64); the host gains the prefix route `/api/skin-center/bundle/<id>` that serves `lib/client.js` on demand.
2. The removal of eval: `try-on.ts` loads the bundle with a same-origin `<script>` tag (the same mechanism as the kernel defaultLoadBundle),
   with the `__ModuleLoader__.load` registration + `__DSH_MODULES__.import` materialization; an `invalidate` before the load clears the residue,
   and the repeated registration retry is no longer needed. The CSP requirement and the failure semantics are written into the skin-center README.
3. Reproducibility: after the bundle text was moved out of the generated artifact, `generated/skins.ts` contains no build-machine absolute path
   (grepping `/Users/` gives 0), and re-running `--check` on another machine passes. (The remainder: the `//#region \0dsh-css:` comment of the
   `lib/client.js` of each skin still carries the local build path, which belongs to the virtual id design of shared/tsdown.client.ts, it does not
   affect the runtime and it was out of scope this time.)
4. live-stats: `surface` became a `Map<seq, tokens>` (the append is O(1), the replace is a single pass); the block slots are written in place
   + `pricedTokens/pricedBlocks` are accounted incrementally, and a single chunk goes from O(blocks) to nearly O(1) - the benchmark:
   38.7us -> 83ns per call at 10k blocks, 551us -> 74ns per call at 100k blocks; `stateVersion` 1 -> 2.

Regression: the whole-repository `pnpm -r typecheck` / `pnpm -r test` passed (live-stats 20 items, skin-center 21 items),
`skin-center-bundles --check`, `gallery-build --check` and `node --test scripts/*.test.mjs` passed;
a 3000-delta rescan equivalence regression and a structural invariance test were added.
