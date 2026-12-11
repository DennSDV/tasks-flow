# v0.4.4 Release Validation Snapshot (2026-09-29)

A frozen record: the actual release path of v0.4.4, the causes of the two red pipeline runs, and the wrap-up actions. The current contract of the release process is owned by the [dsh-web-release skill](../../.agents/skills/dsh-web-release/SKILL.md) and [release.yml](../../.github/workflows/release.yml); this file does not rewrite them.

## Results

- This repository's 16 family packages and the root alias package released `0.4.4`, the registry resolved all of them, and the `dist-tags.latest` of `@linxin666/dsh-web-all` is `0.4.4`.
- The four satellite repositories (dsh-skins, dsh-pet, dsh-community-plugins, dsh-presets) each released `0.4.4` first and created a GitHub Release; this repository was tagged afterwards.
- The tag `v0.4.4` points at `aedff8f0d9edca0fb341d5bd06e88db084ad358a`; after the release `dev`, `main`, `origin/dev` and `origin/main` are all at that commit.
- The release notes are in [the v0.4.4 release notes](../release-notes/v0.4.4.md).

## The two red runs

1. The first run (`36526669092`) failed in the Tests stage: the "serves the whole-ledger aggregate beyond the 30-day trend window" test of `packages/dsh-usage/tests/usage-service.spec.ts` waits for the asynchronous persisted load of `start()` with `await sleep(30)`, and under a heavy load (the UTC CI runner) the file had not landed yet, so `usage.all.from` read as today. That test case is word for word unchanged since v0.4.3, so it is an existing flake that this release happened to hit. Fix: `waitForPersistedLoad` was introduced (`vi.waitFor`, a 2000 ms ceiling), the three test cases that wait for the load were changed to bounded waits, and commit `aedff8f0` was made. The test file being identical to v0.4.3 is the evidence that the flake pre-existed.
2. The second run (`36527227705`) failed in the Verify published versions stage: 15 packages became resolvable one after another inside the retry window, but `@linxin666/dsh-web-all` kept answering HTTP 404, so after the 20 retries were exhausted the run aborted and the Mount smoke test and the GitHub Release were skipped.

## The misjudgment caused by npm staging

The aggregate package had actually been uploaded successfully: when publishing the same version again the registry answered `409 Conflict - Cannot publish over previously staged version "0.4.4"`, that is, 0.4.4 was in npm's staged state and not yet publicly resolvable. That staged version turned official about 16 minutes later (measured: uploaded at 05:43Z, resolvable at 05:59Z), which exceeds the current 20-retry window of `scripts/verify-registry.mjs`, so the verification concluded "not published".

The login state and the authentication are fine (the local npm login is `linxin666`, the workflow uses the repository secret `NPM_TOKEN`), so it is not a credential problem.

## Wrap-up actions

The release had already taken effect on the npm side, and that version cannot be republished (version numbers cannot be reused), so the wrap-up followed the actual state:

- On a clean copy (`git archive v0.4.4`) the 16/16 packages and the aggregate package's `dist-tags.latest` were re-checked.
- On the clean copy, `scripts/e2e-mount.sh` was run with the pinned host CLI `@deepseek-ai/dsh@0.2.0-rc.1` and a brand new scratch `DSH_HOME`: the aggregate package tarball mounts into the scratch profile, `dsh web` starts on an OS-assigned port, and the Playwright headless lane 1 passed.
- `gh release create v0.4.4 --title "dsh-web v0.4.4" --notes-file docs/release-notes/v0.4.4.md` created the GitHub Release (that step was originally the job of the verify-release job). `gh run rerun --job` cannot rerun a job whose dependency failed on its own, so it was filled in manually.

## Possible follow-ups

- The retry budget of `verify-registry.mjs`: the staged version turns official in about 16 minutes, so the current window is too short; alternatively the verification could tell "staged, waiting to turn official" apart from "not uploaded".
- The per-package success lines of `pnpm -r publish` are not a trust boundary (the script's own comment says so), and this release is one more instance of that judgement.
- The real timed waits in `pnpm test`: the `no-arbitrary-sleep` rule is already in test-standards, and this flake belongs to that class; the remaining waits inside the baseline may still fail intermittently under load.
