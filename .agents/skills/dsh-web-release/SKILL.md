---
name: dsh-web-release
description: Execute an explicitly authorized dsh-web release, or consult release-specific compatibility gates and recovery guidance without publishing. Loading this skill, CI repairs, and version audits do not authorize a release.
whenToUse: Explicit dsh-web release/publish requests; release-pipeline, automatic-upgrade, or published-version audits and repairs use only the relevant sections. Not routine commits or skin development.
---

# dsh-web Release (release / publish)

This skill fixes the complete release flow of the dsh-web bundle: one repository-wide unified version (the four satellite repositories release the same version first) → commit → tag → push triggers the GitHub Actions release pipeline (build / test / npm publish / GitHub Release) → post-release verification.

## Authorization and on-demand entry points

- **Tell the tasks apart first; loading this skill does not authorize a release.** Release-pipeline or configuration repairs, version audits and compatibility audits only read the relevant sections and run the checks or repairs that are authorized; after a repair is done, hand over the evidence — no automatic bump, no merge into `main`, no creating or pushing a tag, no npm publish, no creating or modifying a GitHub Release, and no triggering a release dispatch.
- The full flow is entered only when the user currently and explicitly asks for an actual release; the next-patch default applies only when the target version is not specified. A token, `NPM_PUBLISH_ENABLED`, an existing tag, a past release permit and an all-green CI are not a current release authorization.
- A bad-version investigation starts with a read-only assessment of the impact. Deprecate, deleting or re-pushing a tag, a re-release, a rollback and editing published notes must stay inside the current explicit authorization; beyond that, report the decision that is needed instead of repairing history yourself.
- The [root rules](../../../AGENTS.md) own safety and the normal dev sync; this skill only adds the authorized release integration and the version-commit backflow after a release. Follow the shared checkout protection before switching branches or integrating: check the baseline, the index and the occupancy by the other sessions first; the command blocks are step examples, not scripts that may be executed unconditionally as a whole.
- An automatic-upgrade audit reads section 0; an actual release completes version selection, satellite alignment and release, the compatibility gates, the dev integration, the main release and the section 5 verification in that order; on failure, read the section 4 recovery rules. A documentation-only change needs no build, no migration matrix and no release action.

## Repository facts (read first; they decide how each step is done)

- Repository: DennSDV/tasks-flow (**PUBLIC**), local path D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web.
- This repository's family packages are derived by `scripts/lib/family-packages.mjs`; the version and the package count come from the output of `node scripts/verify-version.mjs X.Y.Z` and no fixed number is copied by hand into this skill; everything is published to the npm scope `@linxin666`, and the registry is fixed at registry.npmjs.org.
- **Satellite repositories (4)**: the Skin Center, the pet, the community plugin index and the preset center own the independent repositories dsh-skins / dsh-pet / dsh-community-plugins / dsh-presets, each with its own CI, gates and tag release pipeline; this repository consumes them as published npm packages; the ownership of the manifest and the market pin is described in the [family-satellite Note](../../../.agents/notes/implemented/architecture/2026-09-23-family-satellite-repositories.md).
- **Satellite version policy (from the next version on, see section 2)**: the satellite repositories no longer carry their own version lines; every release publishes the same `X.Y.Z` from the four satellites and from this repository, and the satellites release first while this repository releases after. Existing versions are not retroactively aligned; the alignment starts only from the next version.
- **Version policy: one repository-wide unified version** (tag vX.Y.Z = the version of every family package and of the root alias package, enforced by the pipeline).
- **When no concrete version number is specified**: do not ask for one; take the latest published release tag `vX.Y.Z` on the remote as the previous version, and the default target is the next patch version `X.Y.(Z+1)`. When the user gives a version number explicitly, or explicitly asks for a major/minor/prerelease change, follow that request; when the remote tag and the published npm version disagree, handle it with the failure recovery rules below instead of guessing.
- npm does not allow republishing the same version number: a version number that was already published (such as 0.1.3/0.1.4/0.1.5) cannot be released again and can only be bumped to the next version.
- Release channel: every npm publish is done by the GitHub Actions pipeline, which uses the repository secret `NPM_TOKEN` (an npm automation token in the @linxin666 scope); the local npm login state is not fixed (with no login, `npm whoami` returning 401 is normal; this machine is currently logged in as linxin666), and a release does not depend on the local login state.
- **The npm channel is restored (from 2026-08-31)**: the workflow env of release.yml carries `NPM_PUBLISH_ENABLED: 'true'`; the release pipeline runs the full gate set and the version check, then runs `pnpm -r publish --tag latest` and the legacy double publish (both gated by that switch), and right after the publish it asserts with `scripts/verify-registry.mjs` that the tag version of every family package resolves from the registry (with a retry budget that covers npm propagation delay). The switch was once paused because the family tracked an `@deepseek-ai/*` alpha cohort that was not on npm (decision record `.agents/notes/archived/process/2026-08-28-pause-release-npm-publish-unstable-dsh-alpha.md`, restoration record `.agents/notes/archived/process/2026-08-30-restore-npm-publish-alpha.2.md`). If the cohort ever fails to resolve from the registry again, set the switch back to `'false'` and a tag push falls back to GitHub-Release-only (in that case the auto mode of the mount smoke verifies this tag's build with the workspace-packaged file: tarball).
- The root package.json is private (not published); `pnpm -r publish` skips it automatically. Its `version` is bumped in sync with the family packages: when the repository root alias bundle is installed through git / link, the plugin manager displays exactly it.
- **Branch model**: `dev` is the development branch (the integration branch); local development and remote pull requests target `dev` (the remote default branch); `main` is the stable branch (the release branch) and only receives code that was tested on `dev` and merged in, and release tags are always cut from `main`. Branch protection is enabled on both `dev` and `main` (a pull request plus an all-green CI is required; an administrator can bypass it, a maintainer can still push directly, and a feature change still has to go through `dev` first).
- The repository forbids emoji (in every file, including commit messages and tag messages); CI checks it.

## 0. Pre-release checks (only a fully green local run allows tagging)

### 0.1 Automatic-upgrade compatibility audit (a hard release gate)

Before changing the version number, merging into `main`, or creating or pushing a tag, determine `PREVIOUS_VERSION` and `TARGET_VERSION` per section 1 and then complete this audit; a successful fresh install cannot replace a successful automatic upgrade for existing users.

An automatic upgrade must cover every path that really exists: the only entry that currently rewrites a user profile is the plugin-manager's `check-updates` → `update` task; `dsh-doctor` left the family in 0.4.0, the repository has no startup-time migrator, and starting `dsh web` directly performs no migration. If a startup-time migrator is ever reintroduced, it must get the same verification; any startup path that bypasses the migrator must be marked explicitly as unsupported and must state the recovery method in the release notes — it cannot be assumed compatible.

Base the audit on the actual `PREVIOUS_TAG..HEAD` diff, the target npm tarball and the current profile format, and check each of the following compatibility surfaces:

- Package identity and loading contract: the npm `name`, `exports`, `dsh.bundle` / `cordis.patch.yml`, `dsh.client`, the browser loader id, the aggregate package's own row, the old package aliases and the migration metadata.
- User profile and the files written into it: `$DSH_HOME/profiles/*/package.json`, `pnpm-lock.yaml`, `dsh.profile.bundles`, `cordis.patch.yml`, the `disabled` override rows, the bundle order and the write behavior of the official CLI.
- Persistence and the wire protocol: settings section ids, API paths, request headers, localStorage / configuration keys, the IPC / wire shapes, schema defaults, reads of old fields and writes of new fields. An identifier that is already persisted or on a live path is frozen by default unless a verifiable mapping exists.
- Host and SDK contract: the public `@deepseek-ai/*` APIs, service injection, the module tables, the minimum DSH version, the Node version, the CLI arguments, and the process start and exit semantics. The `dsh.engines.dsh` floor a package declares must not be higher than the DSH version used for the release verification; a CI pinned version below the declared floor blocks the release. The DSH compatibility judgement of the update entry and of the start entry must agree, or the differences and the limits must be stated in the support matrix.
- Automatic-migration entry points: verify the plugin-manager update task and a direct `dsh web` separately. A direct start performs no migration, and the old aggregate-name migration only happens inside the update task; this must be declared in the release notes together with a manual recovery step (rename the package in the profile or reinstall the aggregate package). The installation order, the target version and the rollback result of both entry points must agree — a fix on one path only is not enough.
- Cross-platform lifecycle: paths, permissions, temporary files, backups, service startup and crash recovery on macOS, Linux and Windows; do not rely only on the paths or the process assumptions of the current macOS environment.
- Generated and released artifacts: the shared sources and their synced copies, `lib/`, the aggregate manifest, the market / skin artifacts, and the file whitelist inside the npm package; checking only the sources and missing the actual tarball is not enough.

For every change record the `old identifier → new identifier`, the single migration owner, the order of reading the old value and writing the new one, the backup location, the rollback action, the idempotency condition and the verification assertion; a persisted identifier that did not change must also be written down as frozen — do not rename on a guess.

Classify every change as: a backward-compatible change that needs no migration, a compatible change with a deterministic migration, or an incompatible change that must block the automatic upgrade. A change with a migration must satisfy: the target resource is available first, only the official writer modifies the profile, the old data is not deleted before the target is installed and passes the start / dump-config precheck, the migration is repeatable, a failure can restore the backup, and a failure leaves no double mount / duplicate row / half-written config.

The current `@linxin666/dsh-web-ui-all` → `@linxin666/dsh-web-all` transition uses `packages/dsh-plugin-manager/src/host/legacy-migration.ts` and the matching Agent Note as the source of truth for the migration mapping; the old name is published twice only while the transition window is still valid and the target package has been verified readable from the registry, and after the window the old package publication stops and a deprecate is executed — do not republish an already taken version unconditionally, and do not hand-edit the current package instead of running the migration test.

### 0.2 Automatic-upgrade verification matrix

Use an isolated temporary `DSH_HOME` and the official CLI; never use the current user profile or the running DSH service as a test fixture. Verify at least:

- Fresh install: the target version installs, loads and renders, and every bundle row / client loader / settings section behaves correctly.
- Previous release → target version: keep the real old profile, configuration, enable/disable state, bundle order and installed extensions, run the automatic upgrade path a user would trigger, and confirm after a restart or a `--dump-config` that the data and the features are still there.
- The oldest still-supported version and every legacy mapping: verify that old fields, old package names, old paths and old lock files all reach the target state; an upgrade that spans several versions cannot be tested only step by step.
- Failure and retry: inject an unavailable target, an install that succeeds but fails verification, a failed removal of the old package, a process interruption and a repeated execution, and confirm that the old state is recoverable, that the new and the old packages are never mounted at the same time, and that a second execution is a safe no-op.
- Real user entry points: verify the plugin-manager update button and any direct CLI start entry separately; when the entry points behave differently, block the release or state the limits explicitly.
- Cross-platform: every change that touches paths, permissions, services, spawn, temporary files or locks is verified at least once on macOS / Linux / Windows; a single-platform unit test cannot replace that.

Before the release run at least the following gates, and include the test files and the evidence for this migration in the commit:

```sh
pnpm sync-shared:check
pnpm typecheck
pnpm test
pnpm test:scripts
pnpm aggregate:check
pnpm runtime-deps:check
```

If the old profile fixture, the failure injection or the cross-platform verification is missing, the tag must not be let through with a "test pending" argument; add the test or fix the migration first, or explicitly downgrade that version to "no automatic upgrade support" and provide an executable manual recovery step.

### 0.3 Compatibility blocking conditions

If any of the following occurs, stop the version bump, the tag and the npm publish immediately: a persisted or wire-protocol identifier changed without a mapping; the migration is not an idempotent transaction or has no backup / rollback; the old package is deleted before the target package is verified usable; the migration semantics of the update path and of the start path disagree; after the upgrade there is a double mount, a duplicate row, a lost configuration or a half-written lock file; only a fresh install was verified; or the recovery after a failure depends on hand-editing the profile.

After a compatibility fix, the behavior tests, the matching Agent Note and the release notes must be updated in the same change; do not bypass a blocking condition by turning the release into a major version, by skipping the automatic-upgrade check, or by publishing first and observing afterwards.

```sh
cd /Users/zcl/code/dsh-web
git checkout dev                   # the local working branch is based on dev (the remote default branch)
git fetch origin && git rebase origin/dev   # sync the latest upstream dev first
git status --short                 # make the content of this commit explicit, with no unexpected files
pnpm test                          # the whole-repository test suite
pnpm test:scripts                  # the script tests (link-profile and the like)
pnpm runtime-deps:check             # the runtime dependency safety gate of the release packages
node scripts/aggregate.mjs --check # the aggregate manifest matches the disk (re-run the generator first when aggregate.yml changed)
pnpm market:check                   # market/dist matches the committed artifacts
git log --oneline -5               # confirm that it contains every change of this release and no unpushed commit
```

Release precondition: all the changes to be released are merged into `dev` first and are fully green on `dev`; at release time `dev` is merged into `main` (see section 3) and the tag is cut from `main`.

The changes to the satellite repositories (dsh-skins / dsh-pet / dsh-community-plugins / dsh-presets) are not released through this repository: they are reviewed, committed and tagged in their own repositories, they release the same version as this repository (see section 2), and the market content is pulled from the commit the submodule gitlink pins (see [docs/publish-prep.md](../../../docs/publish-prep.md)).

**After the version bump the artifacts must be rebuilt and the market assets resynced** (the version information is part of the bundle content):

```sh
pnpm build             # rebuild the lib artifacts of the whole repository (with the new version number)
pnpm market:build      # regenerate market/dist (manifest.js/styles.js inline the artifact content)
pnpm market:check      # must pass; the artifacts and the market assets are committed together with the same build
```

## 1. Version bump (repository-wide unified)

### Choosing the target version

1. When the user gives `X.Y.Z` explicitly, or explicitly asks for a major/minor/prerelease change, that request wins, and confirm that the target version was never published on npm.
2. When the user does not specify a concrete version number, run the following command to derive the default target instead of asking the user:

```sh
PREVIOUS_TAG="$(
  git ls-remote --tags --refs --sort=-version:refname origin 'v*' \
    | awk '$2 ~ /^refs\/tags\/v[0-9]+\.[0-9]+\.[0-9]+$/ { sub("refs/tags/", "", $2); print $2; exit }'
)"
test -n "$PREVIOUS_TAG" || { echo "No previous release tag"; exit 1; }

PREVIOUS_VERSION="${PREVIOUS_TAG#v}"
test "$(npm view "@linxin666/dsh-web-all@$PREVIOUS_VERSION" version)" = "$PREVIOUS_VERSION" \
  || { echo "Remote tag and npm publication disagree"; exit 1; }

IFS=. read -r MAJOR MINOR PATCH <<EOF
$PREVIOUS_VERSION
EOF
TARGET_VERSION="$MAJOR.$MINOR.$((PATCH + 1))"
printf 'Previous release: %s; default target: %s\n' "$PREVIOUS_VERSION" "$TARGET_VERSION"
```

`TARGET_VERSION` is the `X.Y.Z` of the commands that follow. If there is no confirmable previous formal release, or if the remote tag and the npm record disagree, do not invent a version number; handle it with the failure recovery rules below first.

```sh
find packages -name package.json -not -path '*/node_modules/*' \
  -exec sed -i '' 's/"version": "[0-9][^"]*"/"version": "X.Y.Z"/' {} +
sed -i '' 's/"version": "[0-9][^"]*"/"version": "X.Y.Z"/' package.json
sed -i '' 's|"@linxin666/dsh-web-all": ".*"|"@linxin666/dsh-web-all": "^X.Y.Z"|' package.json
find packages package.json -name package.json -not -path '*/node_modules/*' \
  -exec grep -H '"version"' {} \; | grep -v '"version": "X.Y.Z"'   # must produce no output
grep -H '"@linxin666/dsh-web-all"' package.json   # must be "^X.Y.Z" (the root dependency baseline follows the tag)
pnpm install --lockfile-only --ignore-scripts     # refresh the specifier of that dependency in the lock file
```

pnpm-lock.yaml does not record the version of the family packages and they need no change for it; family package dependencies use workspace:* and pnpm replaces them with the real version at publish time, so the dependency chain needs no manual edit. The root alias is the exception: its aggregate package dependency is a caret range that follows the tag baseline (`^X.Y.Z`, see the [root alias caret Note](../../notes/implemented/architecture/2026-09-29-root-alias-caret-aggregate-range.md)), and the lock file specifiers have to be refreshed together with the moved baseline. The satellite packages are not workspace packages; their dependency ranges and their lock file entries are updated in section 2 together with the alignment.

## 2. Releasing the satellites at the same version (before this repository)

From the next version on, the four satellites and this repository publish the same `X.Y.Z`, and **the satellites release first, this repository after**: the aggregate package takes the satellites as external npm row dependencies (the ranges are written by hand in `packages/dsh-web-all/package.json`), and the `pnpm install --frozen-lockfile` of this repository's CI can only resolve versions that already exist on the registry. The satellites' earlier `0.3.25` version line is not retroactively aligned; the alignment is completed in one go at `TARGET_VERSION`.

| Satellite repository | npm package | Checkout in this repository |
| --- | --- | --- |
| dsh-skins | `@linxin666/dsh-client-ui-skin-center` | `satellites/dsh-skins` |
| dsh-pet | `@linxin666/dsh-pet` | `satellites/dsh-pet` |
| dsh-community-plugins | `@linxin666/dsh-client-ui-community-plugins` | `satellites/dsh-community-plugins` |
| dsh-presets | `@linxin666/dsh-client-ui-preset-center` | `satellites/dsh-presets` |

Each satellite repository repeats the same steps under its own branch model and gates (its `release.yml` rejects a release whose `package.json` does not match the tag):

```sh
cd <satellite checkout>
git checkout main && git pull origin main
# 1. Change that repository's package.json version to the same X.Y.Z and rebuild its own artifacts
# 2. Write the release notes into that repository's docs/release-notes/vX.Y.Z.md
# 3. Commit, push main, tag and push, which triggers that repository's release.yml
git tag "vX.Y.Z" && git push origin main && git push origin "vX.Y.Z"
# 4. Assert that the registry resolves it (each repository's pipeline has its own retry; this is only the final recheck)
npm view <that repository's package name>@X.Y.Z version
```

Only after all four satellite versions resolve from the registry do we return to this repository to complete the alignment, and then proceed to section 3:

```sh
# packages/dsh-web-all/package.json: change the satellite dependency ranges to ^X.Y.Z (the external row dependencies are written by hand and kept by the generator)
# pnpm-workspace.yaml minimumReleaseAgeExclude: change the satellite entries to @X.Y.Z
pnpm install                       # refresh pnpm-lock.yaml so that the lock file resolves the published satellite versions
node scripts/aggregate.mjs --check # the external row dependency ranges match the manifest
for d in satellites/dsh-skins satellites/dsh-pet satellites/dsh-community-plugins satellites/dsh-presets; do
  git -C "$d" fetch origin main
  git add "$d"                     # move the gitlink to that repository's release commit, so that the market content matches the released version
done
```

Failure handling:

- A satellite is not on the registry → the tag of this repository must not be pushed; release that satellite first (its pipeline supports re-running the dispatch lane for the same tag), and a published version number cannot be published again.
- The satellites are released but this repository is not → this repository stays on the previous version; when the next release bumps everything to a new version, raise all four satellites together instead of aligning only a part.
- The decision to stop aligning → explicitly switch back to "separate version lines" and sync this skill and the owning note; a half-aligned state must not persist.

## 3. Commit and tag

The release commit and the tag are executed on `main` (the tag is cut from `main`); before cutting the tag, make sure that `main` already contains everything to be released (= `dev`, including every feature change made before the version bump):

```sh
git checkout main && git pull origin main
git merge --ff-only dev            # dev must be fully green, main should fast-forward (a non-fast-forward means main has commits of its own, check those first)
git push origin main               # branch protection allows an administrator to push directly; a non-administrator goes through a PR: dev -> main
```

Split the commits into two kinds (to keep the history readable):

```sh
# Fix / feature changes (including the build artifacts lib/*.js and the regenerated aggregate cordis.patch.yml)
git add <changed files...>
git commit -m "fix(...): <change summary>"

# Release notes (one English document): first run the script to produce a draft (the entries are the
# original commit subjects), then let the maintainer (the AI) edit it into a single English view and
# store the result in docs/release-notes/vX.Y.Z.md (the pipeline prefers that file)
node scripts/release-notes.mjs "vX.Y.Z" > /tmp/notes-draft.md
# After the maintainer edited it, write it into docs/release-notes/vX.Y.Z.md; for an already published
#   version correct it with
#   gh release edit "vX.Y.Z" --notes-file docs/release-notes/vX.Y.Z.md

# Release commit: the version bump of every family package.json plus the release-related changes (pipeline, skill, AGENTS.md, .agents/notes/)
# + docs/release-notes/vX.Y.Z.md
git add packages/**/package.json .github/workflows/release.yml .agents/skills/ AGENTS.md .agents/notes/ docs/release-notes/
git commit -m "chore(release): bump to X.Y.Z"

git tag "vX.Y.Z"                    # the tag name always carries the v prefix; the tag is the source of truth for the version
git push origin main
git push origin "vX.Y.Z"            # pushing the tag is what triggers the release pipeline (the only release switch)

# After the release, merge main back into dev (the version bump and the notes commit also enter dev), keeping both branches consistent
git checkout dev && git merge main && git push origin dev
```

## 4. Release pipeline (triggered by a tag, .github/workflows/release.yml)

After a v* tag is pushed, GitHub Actions runs automatically, in this order:

1. actionlint + pnpm install (frozen lockfile; the checkout uses fetch-depth: 0 to take the full history);
2. The full gate set: typecheck / build / test / test:scripts / aggregate --check, plus `market:check` over the changed scope; `runtime-deps:check` is the runtime dependency safety gate before a release;
3. **Version consistency check**: run `node scripts/verify-version.mjs X.Y.Z`, which uses `scripts/lib/family-packages.mjs` to walk every family package under `packages/` and to compare the tag version one by one; the count comes from the script output and no fixed number is copied by hand. This check only looks at this repository's `packages/`; the same version across the satellites is covered by the per-repository tag check in section 2 and by the recheck in section 5;
4. **Release notes generation**: the committed `docs/release-notes/$TAG.md` is preferred (the maintainer attaches the edited English version in the release commit, and the pipeline uses it as is); when the file is missing, `node scripts/release-notes.mjs $TAG` runs as a fallback and produces a draft (grouping **all** the regular commits since the previous tag — including the merged-in branch commits, because --first-parent alone once made v0.1.15 miss an entire perf/refactor branch — into new features / fixes / other changes with issue links; the entries are the original commit subjects). It runs before the release, and a failure aborts without touching npm;
5. `pnpm -r publish --no-git-checks --access public` (NPM_TOKEN is written into ~/.npmrc, the publish follows the topological order, workspace:* is converted to the real version automatically; private packages are skipped by pnpm automatically — if a private package is referenced by an aggregate dependency, remove that reference or make the package public first, otherwise the bundle install returns 404), then `node scripts/verify-registry.mjs <tag version>` asserts that the version of every family package resolves from the registry: the per-package success lines of pnpm are not a trust boundary, registry propagation lags by minutes (about 10 minutes measured for v0.3.18) and can even silently drop a version, while the auto rewrite of the mount smoke hides a missing family dependency behind the workspace tarball; a failed assertion aborts, and neither the legacy double publish nor the GitHub Release is entered;
6. Only while the migration double-publish window is still open, the target package has been verified readable from the registry and the old package has not yet taken that version, run `node scripts/publish-legacy-aggregate.mjs <tag version>` to publish the old aggregate package `@linxin666/dsh-web-ui-all`; the script must carry a window counter / a guard that skips an already published version. After the window the old package must not be published any more; instead run `npm deprecate @linxin666/dsh-web-ui-all "migrate to @linxin666/dsh-web-all; see the Release notes of that version"` once and check the deprecation metadata;
7. `gh release create --notes-file` creates the GitHub Release (the notes are the content produced in step 4); the Release keeps only the automatic GitHub source archive and carries no npm tarball (consistent with the official DSH, the convention since v0.2.4).

Watch and troubleshooting:

```sh
gh run watch                          # follow the latest run
gh run list --workflow=release.yml    # look at the history
```

- The version consistency check fails → bump the missing packages locally to the tag version, then **delete the remote tag and push it again** after the amend / the new commit (a failure before the npm publish has no side effect).
- The `NPM_TOKEN` secret is missing or expired → update it under the repository Settings → Secrets and variables → Actions and then re-run.
- Part of the packages are on npm and part failed during the release (a network interruption and the like) → **do not re-push the same tag**: a published version number cannot be published again; skip the re-publish for the packages that are already published and intact (npm publish fails on an existing version, so the remaining packages can be published one by one), or bump the whole release to the next patch version and publish again.
- The released package is broken (wrong content but the version is already taken) → mark it deprecated with `npm deprecate` and release the next patch version immediately; do not try to overwrite it.

## 5. Post-release verification (every item must be executed)

```sh
# NPM_PUBLISH_ENABLED='true': expected = X.Y.Z
npm view @linxin666/dsh-web-all version
# Same version across the satellites (already asserted once in section 2; this is the post-release recheck): all four must equal X.Y.Z
for p in @linxin666/dsh-client-ui-skin-center @linxin666/dsh-pet \
         @linxin666/dsh-client-ui-community-plugins @linxin666/dsh-client-ui-preset-center; do
  printf '%s -> %s\n' "$p" "$(npm view "$p@X.Y.Z" version)"
done
# Run only inside the double-publish window:
npm view @linxin666/dsh-web-ui-all version       # expected = X.Y.Z
# After the window: the old package version must stay at the version of the window's end and the deprecated field must not be empty
npm view @linxin666/dsh-web-ui-all deprecated
gh release view "vX.Y.Z" --json body --jq .body    # The Release exists; the body is the single English view (spot-check entry by entry)
gh run list --workflow=release.yml                  # all successful
git ls-remote --tags origin | grep "vX.Y.Z"         # the tag is on the remote
```

## 6. Discipline

- Once a tag is pushed and the npm publish succeeded, the same version number is never reused; the only remedies are the "next patch version" or a deprecate.
- Before a release the full local test suite must pass; the version consistency check inside the pipeline is the last line of defense, not the only one.
- After changing the aggregate manifest, re-run aggregate.mjs first and then follow this flow.
- **The build artifacts embed absolute paths** (the CSS-module class name hashes and the \0dsh-css region markers), so the same source builds to different bytes under different checkout paths. The market consistency check in CI therefore has the "commit integrity" semantics (an --ignore-scripts install plus the check placed before the Build): the committer must commit the "artifacts + market assets" from the same build; do not try to rebuild in CI and to compare afterwards.
- Commit messages, tags and Release titles all forbid emoji (a hard repository rule, enforced by CI).
- **Branch discipline**: a feature change is always merged into `dev` first (the target branch of the local development and of the remote pull requests), and only after `dev` is fully green is it merged into `main`; the release tag is only cut from `main`, and after the release `main` is merged back into `dev`. Under branch protection a non-administrator cannot push directly to `main` / `dev`; a maintainer can still push directly (the administrator bypass), but a feature change still has to go through `dev` first.
- **The Release notes are one English document**: the entries are the original commit subjects, grouped by the script, and the maintainer edits the draft before committing it as `docs/release-notes/vX.Y.Z.md` with the release commit; the pipeline prefers that file, and when it is missing the script draft is the fallback. Right after the release, `gh release edit` must correct the published body if the draft was used, and no untranslated entry may remain. The body of the notes must not contain a bare `@org` token (such as `@deepseek-ai`): GitHub renders it as a mention and lists that account in the Contributors box of the release page (the v0.3.14 incident); the script rendering path already escapes it with backticks, and hand-written entries by the maintainer must be wrapped in backticks as well (the same for the release page — after the release, spot-check that `user-mention` is 0). The desktop installer is no longer produced with the tag: the Electron desktop application and the `desktop-release.yml` packaging lane were removed in the v0.4.2 period (64beab4ad), and the Release keeps only the automatic GitHub source archive; the historical desktop-release run records do not mean that the lane still exists today.
- **The satellites and this repository share one version** (from the next version on, see section 2): the satellites release first and this repository after; no tag of this repository may be pushed before every satellite version resolves from the registry.
- This skill applies to the whole @linxin666/dsh-* bundle release; a single-package hotfix follows the same flow as well (the version stays repository-wide unified).
