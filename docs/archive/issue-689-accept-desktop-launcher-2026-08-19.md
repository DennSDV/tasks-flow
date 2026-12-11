# Issue #689 acceptance record: the dsh-desktop-launcher registration (2026-08-19)

An acceptance snapshot of a new plugin registration. Target repository: zhu1090093659/dsh-web-ui.

## Background

Issue #689 (suyicon) proposed registering dsh-desktop-launcher (one-click desktop start + one-click Web GUI shutdown); PR #692 had earlier been closed by classification
(not planned) under the rule "a new plugin has to be confirmed by the maintainer in an Issue first". On 2026-08-19 the maintainer decided to accept it, and this record is the verification snapshot of the acceptance process.

## Merged content (accept/desktop-launcher -> main)

- The author's feature commit 0db53615f was cherry-picked (keeping the author's attribution):
  packages/dsh-desktop-launcher (the host/client halves, 31 tests, one English README)
- Integration commits (filled in by the maintainer):
  - scripts/sync-shared.mjs: dsh-desktop-launcher joins SETTINGS_CONSUMERS and the
    loopback / mount-once copy lists; its settings-form.ts copy is refreshed in sync (the author's copy
    was an old version of the shared source and has been corrected by the generator)
  - packages/dsh-web-ui-all/aggregate.yml: patchFrom + deps added, cordis.patch.yml
    (row id web-ui-desktop-launcher) and package.json regenerated
  - packages/dsh-web-ui-settings/src/allowlist.ts: the desktop-launcher namespace
    joins FAMILY_NAMESPACES and the alias table
  - docs/publish-prep.md: a row added to the package list
  - Version 0.2.0 -> 0.2.3 (aligned with the unified version of the whole family)
  - The scripts/sync-shared.test.mjs copy counts 52->57, 22->25, 30->32
  - The redundant in-package ISSUE_TEMPLATE.md removed (an issue draft snapshot, not a repository convention file)

## Verification evidence (worktree /tmp/dsh-web-ui-dl, macOS)

- pnpm typecheck: the whole repository passed; pnpm test: the whole repository passed (the new plugin's 5 files and 31 tests were all green)
- pnpm test:scripts: 135 all green (including the new sync-shared count assertions)
- pnpm aggregate:check / sync-shared:check / docs:check / runtime-deps:check: passed
- Key API verification: ctx.appExit is a real bounded exit provided by @deepseek-ai/dsh-cmdline
  (confirmed by a grep of the local dsh installation); the shared loopback fence (the socket + Host + sec-fetch-site
  + Origin quadruple check) agrees with the security model claimed by the README
- No emoji; tsdown uses the shared preset shared/tsdown.client.ts; tsconfig does not point at the DSH source

## Environment notes

- The review subagents (3 in parallel) timed out without returning, so the main agent completed the review directly (see above)
- A worktree pnpm install reruns prepare and regenerates the dsh-skins shim version
  (0.2.2->0.2.3) and skin-center/lib/index.js (atomic write) — both are stale generated artifacts that already existed on main,
  are unrelated to this change and were not included in this merge
