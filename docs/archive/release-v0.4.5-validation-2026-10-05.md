# v0.4.5 Release Validation Snapshot (2026-10-05)

A frozen record: the actual release path of v0.4.5, the post-release verification results, and one description correction. The current contract of the release process is owned by the [dsh-web-release skill](../../.agents/skills/dsh-web-release/SKILL.md) and [release.yml](../../.github/workflows/release.yml); this file does not rewrite them.

## Results

- The four satellite repositories (dsh-skins, dsh-pet, dsh-community-plugins, dsh-presets) each released `0.4.5` first and created a GitHub Release; this repository was tagged afterwards.
- This repository's 17 family packages (16 public family packages plus the root alias package `@linxin666/dsh-web-all`) and the root `version` published `0.4.5`; `scripts/verify-registry.mjs 0.4.5` resolved all of them on the first attempt, and `dist-tags.latest` is `0.4.5`.
- The tag `v0.4.5` is an annotated tag (`d637a12e`) pointing at the release commit `a6da00a4`; after the release `dev` / `main` / `origin/dev` / `origin/main` are all at `1e47ad06`, which carries the description correction.
- The release notes are in [the v0.4.5 release notes](../release-notes/v0.4.5.md). The release pipeline passed on the first run (run `37282567026`), including the mount smoke test and the GitHub Release.
- The dual-publish window of the old aggregate package `@linxin666/dsh-web-ui-all` is closed; the script prints `skip ... transition window complete`; that package stays `deprecated` and publishes no new version.
- The desktop installer lane (`desktop-release.yml`) has been removed from this repository (`64beab4a`, earlier than v0.4.4), so v0.4.5 does not touch it.

## Description correction

The first committed `docs/release-notes/v0.4.5.md` wrote in the "important changes" section that "the host floor is still `>=0.2.0-rc.2`, the same as `0.4.4`", which contradicts the facts: `0.4.4` declared `>=0.2.0-rc.1`, and this version raises the floor to `>=0.2.0-rc.2` along with the official cohort (commit `b1802651`).

- The error was found after the tag was pushed and before the npm publish; the release pipeline reads `docs/release-notes/v0.4.5.md` from the tree the tag points at, so it could no longer be replaced within that run.
- Handling: after correcting the file, it was committed to `dev` as `1e47ad06` and fast-forwarded to `main` (without moving or re-pushing the tag), and then the already created GitHub Release was corrected with `gh release edit v0.4.5 --notes-file docs/release-notes/v0.4.5.md`.
- It was re-checked that the Release body now reads "the floor is raised to `>=0.2.0-rc.2`, `0.4.4` is `>=0.2.0-rc.1`" and that the `user-mention` count is 0.

## Possible follow-ups

- Facts of the "floor / cohort" kind in the release notes should be checked line by line against the `dsh.engines.dsh` of `packages/dsh-web-all/package.json` before committing; the cohort-moving commit of this repository (`b1802651`) changed the floor but did not sync the release-notes template hint.
- Adding a "the notes agree with `engines.dsh`" self-check after the release commit and before the tag push would avoid having to correct the release after the fact with `gh release edit`.
