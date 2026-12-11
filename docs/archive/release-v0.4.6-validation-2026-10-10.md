# v0.4.6 Release Validation Snapshot (2026-10-10)

A frozen record: the actual release path of v0.4.6 and the post-release verification results. The current contract of the release process is owned by the [dsh-web-release skill](../../.agents/skills/dsh-web-release/SKILL.md) and [release.yml](../../.github/workflows/release.yml); this file does not rewrite them.

## Results

- The four satellite repositories each released `0.4.6` first and created a GitHub Release, and this repository was tagged afterwards:
  - dsh-skins `c5b6dde` (the skin center, with the miku breadcrumb wildcard fix and the new skins)
  - dsh-pet `3d1605b` (the pet)
  - dsh-community-plugins `574e6a2` (the community plugin index)
  - dsh-presets `fa79bd0` (the preset center, a pure version alignment with no content change)
  All four packages resolve `0.4.6` on npm and `dist-tags.latest` is synchronized.
- This repository's 17 family packages and the root `version` released `0.4.6`, and `scripts/verify-registry.mjs 0.4.6` resolved all of them on the first attempt.
- The release commit `3cd18493` (`chore(release): bump to 0.4.6`), and the tag `v0.4.6` is an annotated tag (`6938a630`) pointing at that commit.
- The release pipeline passed on the first run (run `38063609860`, 8m42s), including the mount smoke test and the GitHub Release.
- After the release `dev` / `main` / `origin/dev` / `origin/main` are all at `3cd18493`.
- The release notes are in [the v0.4.6 release notes](../release-notes/v0.4.6.md); the `user-mention` count of the Release body is 0.
- The dual-publish window of the old aggregate package `@linxin666/dsh-web-ui-all` is closed: that package stays at `0.3.6` with the `deprecated` metadata, and no new version was published this time.
- The desktop installer lane (`desktop-release.yml`) no longer exists in this repository, so v0.4.6 does not touch it. The sentence in the skill document that says "the desktop-release.yml lane builds it automatically after the tag is pushed" is outdated, see "Possible follow-ups" below.

## The key judgements inside the release scope

- **The host floor does not move**: `dsh.engines.dsh` was not moved this time and stays at `>=0.2.0-rc.2`, the same as `0.4.5`. The notes state this truthfully and do not repeat the "the floor was raised" accident of `0.4.5` (the lesson of that accident is a one-off self-check item, see `release-v0.4.5-validation-2026-10-05.md`).
- **The satellite alignment is a one-time lift**: the four satellite dependency ranges of the aggregate package, the `minimumReleaseAgeExclude` entries of `pnpm-workspace.yaml` and the four gitlinks all moved together from `0.4.5` to `0.4.6`; `pnpm install --lockfile-only` produced no byte change in the lockfile.
- **The skin fix merged into dev requires the market artifacts to be rebuilt**: when the gitlink of `satellites/dsh-skins` moved forward to `c5b6dde` it brought in `skins/miku/patches.css` (deleting the `[class*="crumb"]` wildcard hiding rule), so `market/dist` has to be rebuilt and committed in the same round; `market:fetch` → `market:build` → `market:check` all passed, and `tryon/` stays as it is per the existing convention and is verified by the hash manifest.

## Concurrent collaboration

During the release another session pushed `13bc7032` (`chore(skins): sync the gitlink of the miku breadcrumb fix and rebuild the market artifacts`) to `origin/dev`, which overlaps with this round's market rebuild work. Handling:

- This repository's release commit was rebased onto `13bc7032` before the push (the local unpushed commit made the rebase safe).
- `git diff` shows that the `market/dist` output of the two is byte for byte identical, and the only real difference is the gitlink of `satellites/dsh-skins`: the collaborator points at `5e9fbad` and this round points at its child commit `c5b6dde` (that repository's 0.4.6 release commit). The `git merge-tree` dry run shows no conflict, the rebase automatically takes the newer one, and the released content is unaffected.

## Verification method and limitations

- The resolvability of the family packages is asserted by `scripts/verify-registry.mjs 0.4.6` (which covers the npm propagation delay) and does not rely on the per-package publish success lines.
- The local gates were all green on the release commit: `verify-version`, `typecheck`, `test`, `test:scripts`, `aggregate --check`, `runtime-deps:check`, `libs:check`, `market:check`, `sync-shared:check`.
- **A known timing instability**: `packages/dsh-liangshen/tests/benchmark-live-run.test.ts` has one test case that may exceed vitest's default 5000ms budget under a parallel `pnpm test`. It is judged to be environment load rather than a regression of this change: that test file has not changed since `v0.4.5`, the only change to that package in this round is the version string, running it alone passes in about 2.4-4.0s, the repository has recorded the timing jitter of parallel test runs, and the release pipeline passed when it ran that suite in parallel on the same commit (3362ms). The local acceptance uses the repository's own serial lane `pnpm -r --workspace-concurrency=1 test`; no test was modified, skipped or relaxed.
- Not verified: the content-level check of the npm tarball (`verify-registry.mjs` asserts resolvability by design), and the installation / upgrade of the new package version in a real profile (there was no persisted format change this time that would trigger it).

## Possible follow-ups

- **The release notes generator needs the tag to exist**: `node scripts/release-notes.mjs vX.Y.Z` uses the tag as the range endpoint, so it cannot run before the tag is created (it reports `fatal: ambiguous argument`). Section 3 of the skill puts "run the script to get a draft" before the tagging, and the two steps do not line up; the script could accept an explicit endpoint such as `--range <prev>..<head>`, or the skill could be changed to "generate the draft with HEAD before the packaging commit".
- **The desktop lane description in the skill is outdated**: section 6 of the skill still writes "the desktop installer is built and uploaded automatically by desktop-release.yml after the tag is pushed", but that workflow has been removed from this repository (earlier than `v0.4.4`).
- Line 5 of `docs/publish-prep.md` writes "16 public family packages", while the table of the same file lists 17 rows (including `packages/dsh-web-all`), and `scripts/verify-version.mjs` also reports 17. The wording of `release-v0.4.5-validation-2026-10-05.md` is "17 family packages (16 public family packages + the root alias package `@linxin666/dsh-web-all`)". Both wordings can coexist, so it was not judged to be an error and nothing was changed this time either; to unify them, first decide whether the root alias package counts as a "public family package" and then write it down.
- `tests/delegated-skins.spec.ts` (in the dsh-skins repository) does not isolate the environment variables `DSH_PROFILE` / `DSH_SKIN_PROFILE`: running `pnpm test` inside a DSH session produces 4 false failures; CI is unaffected. It is recommended to commit a separate `beforeEach` cleanup in that repository and not to mix it into the release commit.
