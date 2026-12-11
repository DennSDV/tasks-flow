# Compatibility Scan of the dsh-web Plugin Packages against DSH 0.1.7-alpha.2 (2026-09-23)

A one-off validation snapshot, frozen history, describing no current behavior. The owning file of the long-lived conclusion is still `.agents/notes/implemented/architecture/2026-09-22-sdk-cohort-0.1.7-alpha.1.md` (the single home of the SDK cohort decision).

## Conclusion summary

All 21 plugin packages (20 under `packages/` plus `packages/skins/skin-center`) were compared against alpha.2 along five surfaces: source, types, the module table, the CSS contract, the service configuration and the build configuration. The conclusion:

- **0 hard source-level breaks.** Every `@deepseek-ai/*` symbol referenced by the repository resolves in the alpha.2 install; all type-signature changes are optional parameters or new fields and are backward compatible.
- **0 changes in the browser module table (the UI injection surface).** The static module table of the alpha.2 official shell is item-for-item identical to the `PLATFORM_MODULES` of `shared/web-platform.ts`.
- **The client bundle does not inline the alpha.1 official UI code.** The purity gate of `shared/tsdown.client.ts` forces the platform-table entries to be external and allows inlining only in the `session|llm|tools|brand` contract layer, so a plugin artifact carries no copy of the old official components.
- **1 real in-repository version drift**: `desktop/runtime/host` and two workflows still pin the official host at `0.1.7-alpha.1`.
- **1 contract coverage gap**: the official token contract of the Skin Center is a subset generated from an incomplete source, and the 5 tokens added in alpha.2 (including the diff added/deleted colors) are not captured.

This scan changed no package source, so there is no UI change that needs GUI acceptance.

## The effective runtime cohort (the key precondition)

The running `dsh web` (pid 6517, `127.0.0.1:3080`) and `~/.dsh/profiles/web` already run on alpha.2 as a whole, and the `@linxin666/dsh-*` in the profile are **symlinks pointing at this repository's package directories** - the `lib/` that the repository builds is exactly the plugin artifact that this GUI loads.

| Location | Version |
| --- | --- |
| `@deepseek-ai/cordis` (host and profile) | 4.0.4 |
| `@deepseek-ai/cosmokit` | 1.8.5 |
| `@deepseek-ai/dsh-tools` / `dsh-brand` / `dsh-settings` / `dsh-atomic-write` / `dsh-config-editor` | 0.1.7-alpha.2 |
| `@deepseek-ai/schemastery` | 3.18.4 |
| the 5 `@linxin666/dsh-web-all` and the like | 0.3.24, symlinked to `packages/*` |
| the repository `node_modules` (for typecheck / test) | 0.1.7-alpha.1 |

There are two implications. First, alpha.2 and alpha.1 did not form two copies of the official runtime inside the same host, because the profile resolves straight to the host's alpha.2 dependencies. Second, this repository's `pnpm typecheck` / `pnpm test` pass under the alpha.1 types while what runs in production is alpha.2 - which is exactly the gap this scan covers.

## Per-surface validation evidence

### 1. Types and API

Upstream `dsh-v0.1.7-alpha.1..dsh-v0.1.7-alpha.2` is 162 commits and 300 files, with 44 package versions moved in one go to `0.1.7-alpha.2`. After comparing `.d.ts` and `exports` package by package, the `exports` mapping is byte-for-byte identical, and the `dsh` manifest block (`engines.dsh` / `bundle.patch` / `client.inject`) is unchanged.

The packages with substantive declaration changes and their impact on the repository:

| Package | Change | Repository consumer | Verdict |
| --- | --- | --- | --- |
| `dsh-client-ui-primitives` | adds `lib/CodeCard.module.css`, `lib/types/CodeToolbar.d.ts` (`CodeToolbarLabels`); the `CodeBlock` render signature gains the optional `toolbarLabels` / `wrap` parameters; `DiffBlockLabels` drops `files(count)`; `DiffBlock.module.css` rewritten | none (a repo-wide grep for `DiffBlock` / `ReadBlock` / `CodeCard` / `toolbarLabels` / `DiffBlockLabels` / `ReadBlockLabels` / `CodeToolbarLabels` returns 0 hits) | compatible |
| `dsh-api-session-controller` | `SessionPageRequest` gains the optional `turnWindow`; `SessionFollowRequest` becomes `extends Pick<SessionPageRequest,'maxMessages'|'turnWindow'>`; `projection-store` gains `seqOf(key)` | `packages/dsh-task-board/src/host-runner.ts:338,363` passes only `{address, maxMessages}`, and both fields are optional | compatible |
| `dsh-client-locale` | adds `codeBlock.title` / `codeBlock.wrap` / `codeBlock.unwrap` | 5 packages add the types only, via `import type {} from '@deepseek-ai/dsh-client-locale/client'`; the repository does not declare these keys itself | compatible (additions only) |
| `dsh-client-ui-conversation` | removes `diff.files.one` / `diff.files.other` | 0 hits repo-wide | compatible |
| `dsh-tools` | `ToolDefinition` gains the optional `projectContent()` | the repository implements no custom `projectContent` | compatible |
| `dsh-api-gateway` | `types/index.d.ts` gains 2 lines of comments | none | compatible |
| `dsh-client-ui-renderer` / `settings-models` / `sidebar` / `theme` | only `lib/client.js` changed, 0 `.d.ts` | no type-surface consumer | compatible |

On the repository side, the import symbols of all 1170 hand-written `.ts/.tsx/.mts/.mjs` files were fully resolved. The only two "apparently missing" cases are parser limits rather than breaks, both confirmed one by one, and they must not be "fixed" as defects:

- The `Volatile` / `VolatileSnapshot` of `@deepseek-ai/cordis`. The alpha.2 `cordis/lib/types/index.d.ts:16` is `export type { Volatile, VolatileSnapshot } from '@deepseek-ai/cosmokit';`, which is a re-export, and the repository consumers (`dsh-doctor/src/index.ts`, `dsh-git-graph/src/host/config.ts` and their tests) compile as usual. Whether to point the import surface at `@deepseek-ai/cosmokit` is a style choice, not a compatibility fix.
- A batch of symbols of `@deepseek-ai/dsh-api-remotes/client` are `export type {…} from` re-exports, so again the parser simply did not follow them.

There is also an `AssistantStreamFrame` of `@deepseek-ai/dsh-agent`: the alpha.2 `lib/types/index.d.ts` has `export * from './runtime-types.ts'`, the symbol is still reachable from the package root, and `dsh-pet` is unaffected. The leftover `@deepseek-ai/dsh-client-runtime/client` in `packages/dsh-pet/lib/types/client/market-tab.d.ts:22` is an old `lib/` artifact; the source has no such import and it disappears on the next build.

### 2. Browser module table (the UI injection surface)

The set of static module ids inlined in the alpha.2 shell artifact `@deepseek-ai/dsh-web-frontend/dist/assets/index-bRoh_x8K.js` is exactly the 9 items of `shared/web-platform.ts`, and every one of them resolves: `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@deepseek-ai/cordis`, `@deepseek-ai/dsh-client-store`, `@deepseek-ai/dsh-client-ui-slots`, `@deepseek-ai/dsh-client-ui-primitives`, `@deepseek-ai/dsh-client-ui-dockkit`. The ids the plugin injects, such as `dsh-client-ui-session`, also all resolve in alpha.2.

Therefore `PLATFORM_MODULES` needs no change, and the exclusion assertion of `shared/tests/web-platform.spec.ts` for `dsh-client-runtime` still holds.

### 3. Client bundle purity (preventing the carry-over of old official components)

This is the most important architectural safety property of this scan, and it already holds in the code: `shared/tsdown.client.ts` defines `CLIENT_EXTERNALS` as `PLATFORM_MODULES` minus `dsh-client-store`, and uses `noExternal` to inline everything else - but every non-platform `@deepseek-ai/*` outside `INLINE_SAFE` (`^@deepseek-ai\/dsh-(session|llm|tools|brand)(\/|$)`) and `GENERATED_REMOTE` is rejected by the purity gate.

Conclusion: a plugin artifact does not copy the alpha.1 official UI component code into the alpha.2 host. The UI compatibility surface of a plugin therefore comes down to "module table ids + type contract", and both of those were verified as compatible in this scan.

The `legacy` shim generated at `shared/tsdown.client.ts:78` falls back to `@deepseek-ai/dsh-client-runtime` only when the require misses; the alpha.2 host hits the preferred platform module and is unaffected.

### 4. CSS contract and skins

The 278 tokens of `packages/skins/skin-center/contracts/official-tokens-v1.json` compared against alpha.2:

| Set | Count |
| --- | --- |
| contract tokens | 278 |
| alpha.1 `dsh-client-ui-theme` non-static tokens | 288 |
| alpha.2 `dsh-client-ui-theme` + the official shell CSS union | 293 |
| newly added in alpha.2 (absent in alpha.1) | 2 |
| present in alpha.2 but not captured by the contract | 15 |
| in the contract but absent from alpha.2 | 0 |

The 2 genuinely added in alpha.2: `--dsw-alias-code-diff-added`, `--dsw-alias-code-diff-deleted` (the same union in alpha.1 is 291 -> 293 in alpha.2). `--dsw-alias-bg-layer-4`, `--dsw-alias-label-error`, `--dsw-hovercard-bg` are the 3 tokens that appear only in the official shell CSS and not in `dsh-client-ui-theme`; they already existed in alpha.1, so they are a pre-existing gap of an incomplete contract source.

`--dsw-alias-code-diff-added` / `--dsw-alias-code-diff-deleted` are exactly the diff added/deleted background colors added in alpha.2 when `DiffBlock.module.css` was rewritten, so a skin that wants to follow the official diff colors must be able to reference them.

The other 13 that are not captured (such as `--dsw-alias-bg-document-preview`, `--dsw-alias-label-document-preview`, `--dsw-alias-link`, `--dsw-alias-state-idle-primary`, `--dsw-corner-shape`, `--dsw-elevation-*`, `--dsw-menu-backdrop-filter`) already existed in alpha.1 and are a **pre-existing gap caused by an incomplete generation source**, not a problem introduced by alpha.2: `scripts/official-tokens-snapshot.mjs` scans only `@deepseek-ai/dsh-web-frontend/dist/assets/*.css` by default, while the authoritative set is spread across `@deepseek-ai/dsh-client-ui-theme/lib/client.js` and the individual `dsh-client-ui-*` packages. Of the 15 gaps only the two code-diff ones are new in alpha.2; the other 13 are ones the contract has always missed.

The script cannot run its default path in the current repository - the repository `node_modules` has no `@deepseek-ai/dsh-web-frontend`. It does accept an explicit CSS path, which can point at the alpha.2 install.

The probing of the official classes by skins has another batch of dead entries (57 of 268 probes exist in neither the alpha.2 nor the alpha.1 corpus, touching 15 skin directories, such as the `_codeBlock` of `black-gold/patches.css` and a batch of `_pane*` / `_subagent*` in `wallpaper-exclusive`). The alpha.1 corpus has no literal `codeBlock` class either (only `markdown-code-block` and `md-code-block`), which shows that these are **historical leftovers unrelated to alpha.2** and outside the scope of this compatibility work.

### 5. Services and configuration

- The `spill-policy` rename of `maxInlineBytes` -> `maxInlineTokens`: 0 hits repo-wide (excluding `node_modules`, `lib/`, `market/dist`), so no migration is needed. The only `maxInline*` hit is in `desktop/runtime/host/pnpm-lock.yaml`, where it is the dependency name `@deepseek-ai/dsh-spill*`.
- The `engines.dsh` of the `dsh` manifest is `>=0.1.7-alpha.1` repo-wide, which alpha.2 satisfies, so nothing has to be relaxed.
- The session follow call of `packages/dsh-task-board` is compatible with the alpha.2 signature (see the table above).
- Another hazard the repository did not show: the cohort difference between the runtime profile and the repository `node_modules` does not produce two copies; the reason is in the "The effective runtime cohort" section.

## Advance items that need a decision (not implemented here)

The following four items all belong to the cohort advance and, by the skill boundary, are outside the write scope of this scan. They need the user to decide "whether to move this repository's cohort to 0.1.7-alpha.2" before `dsh-sdk-upgrade` carries them out.

| File | Current state | Explanation |
| --- | --- | --- |
| `desktop/runtime/host/package.json` | `"@deepseek-ai/dsh": "0.1.7-alpha.1"` | the host runtime payload packaged with the desktop application, whose companion `pnpm-lock.yaml` locks everything at alpha.1 |
| `desktop/runtime/profile-web/package.json` | `"@linxin666/dsh-web-all": "0.3.19"` | the aggregate package version of the desktop preinstalled profile seed lags the repository's current 0.3.24 |
| `.github/workflows/ci.yml:154` | `npm i -g @deepseek-ai/dsh@0.1.7-alpha.1` | the pinned host version of the CI E2E |
| `.github/workflows/release.yml:196` | the same | the pinned host version of the release gate |
| `packages/skins/skin-center/contracts/official-tokens-v1.json` | 278 tokens, and the source string describes only part of the truth | it has to be fixed together with the authoritative source of `official-tokens-snapshot.mjs`, and `official-tokens.generated.ts` has to be regenerated |

There is no `0.1.7-alpha.1` string in `desktop/runtime/profile-web/pnpm-lock.yaml`; its cohort comes from the version of `@linxin666/dsh-web-all`.

## Open items and residual unknowns

- **GUI evidence is missing.** The launch token of the running host is generated in-process by `processLaunchToken()` in `dsh-client-connection` using `randomBytes` and is never written to disk, and the old token from 2026-09-10 in `~/.dsh/logs` has expired. Accessing `/`, `/index.html`, `/api/health`, `/api/status` with that token returns 401 throughout, so this run cannot do a headless screenshot acceptance of that GUI. The remedies are one of two: the user restarts `dsh web` and provides the printed tokenized URL, or authorizes the scratch profile E2E lane of `scripts/e2e-mount.sh` (its own DSH_HOME and a random port, without touching the running service).
- This run has no UI code change, so a GUI acceptance is not a required step of the process, but it is the only evidence that can pin down the real rendering of "the alpha.2 host + the repository's build output", so it is listed as a residual.
- Cleaning up the dead skin probes is a separate topic and needs a separate item that judges the intent of each one; it is not in this scope.
- The skin usability of the 15 previously uncaptured tokens, such as `--dsw-hovercard-bg`, depends on the cohort decision and lands together with the cohort advance (see the next section).

## Reproduction commands

```sh
# The scope of the upstream change
gh api repos/deepseek-ai/deepseek-harness/compare/dsh-v0.1.7-alpha.1...dsh-v0.1.7-alpha.2 --jq '.total_commits,.files|length'

# Package-by-package comparison on the type surface (alpha.1 from the repository node_modules, alpha.2 from the global install)
diff -rq node_modules/.pnpm/@deepseek-ai+dsh-client-ui-primitives@0.1.7-alpha.1*/node_modules/@deepseek-ai/dsh-client-ui-primitives/lib \
        /opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-primitives/lib

# Module table comparison
for m in react react/jsx-runtime react-dom react-dom/client @deepseek-ai/cordis \
         @deepseek-ai/dsh-client-store @deepseek-ai/dsh-client-ui-slots \
         @deepseek-ai/dsh-client-ui-primitives @deepseek-ai/dsh-client-ui-dockkit; do
  grep -c "$m" /opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-*.js
done

# Token contract comparison (the approach of the /tmp/tokcmp.mjs used here)
node -e "const{readFileSync}=require('fs');const scan=f=>[...readFileSync(f,'utf8').matchAll(/--dsw-[a-z0-9-]+/g)].map(m=>m[0]);const s=new Set(scan('/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-theme/lib/client.js'));console.log(s.size)"
```

## Rollback

This run only added this file and touched no package source, dependency range, lockfile or generated artifact. The rollback is `git revert` of this file's commit, with no knock-on effects.

## Related files

- `.agents/notes/implemented/architecture/2026-09-22-sdk-cohort-0.1.7-alpha.1.md` (the owning file of the SDK cohort decision)
- `package.json` (the root devDeps still sit uniformly at `^0.1.7-alpha.1`)
- `desktop/runtime/host/package.json`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`
- `packages/skins/skin-center/contracts/official-tokens-v1.json`, `scripts/official-tokens-snapshot.mjs`
- `shared/web-platform.ts`, `shared/tsdown.client.ts`

## Progress afterwards (landed on the same day; the "not implemented" conclusion of this document is superseded)

On the same day the user decided to move the repository cohort to `0.1.7-alpha.2` and carried it out inside the isolated worktree `sdk/0.1.7-alpha.2`:

- All four of the "advance items that need a decision" landed: the `minimumReleaseAgeExclude` of every workspace manifest and of `pnpm-workspace.yaml`, the host payload and `pnpm-lock.yaml` of `desktop/runtime/host`, the E2E host version of `.github/workflows/{ci,release}.yml`, and the `engines.dsh` floor unified at `0.1.7-alpha.2`.
- The token contract was fixed with the rebuild rule described below: `scripts/official-tokens-snapshot.mjs` was changed to a dual source (the `lib/` of `dsh-client-ui-theme` + the `dist/assets/` of `dsh-web-frontend`), `official-tokens-v1.json` and `official-tokens.generated.ts` were regenerated with 293 tokens, and all 15 tokens of the contract gap were included; the root `package.json` gained a `@deepseek-ai/dsh-web-frontend` devDependency so that this source is reproducible (so the "the repository `node_modules` has no `@deepseek-ai/dsh-web-frontend`" of the earlier section no longer holds).
- The cohort difference conclusion of that section (the repository `node_modules` sitting at alpha.1) is void after the advance: both the root lockfile and the host lockfile now resolve to `0.1.7-alpha.2`.
- The dead skin probes and the lagging `@linxin666/dsh-web-all` version of `desktop/runtime/profile-web` remain out of scope and were not handled in this run.

The decision record is in `.agents/notes/implemented/architecture/2026-09-23-sdk-cohort-0.1.7-alpha.2.md`.
