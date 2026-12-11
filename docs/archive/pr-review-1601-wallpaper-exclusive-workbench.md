# PR Review Record: #1601 wallpaper-exclusive workbench containing-block fix (2026-09-17)

> A one-off review snapshot, frozen history. Review subject: PR #1601
> `fix(skin-center): stop painting the better-sidebar host shells in wallpaper-exclusive`
> (author chemmy-11, head `11303d20`, base `dev`=`51faa866`, 24 files +379/-94).
> It records the decision and the local validation evidence; the current behavior is owned by the skin assets and by
> [Agent Note: skin glass must not become the containing block of a plugin's fixed panel host](../../.agents/notes/implemented/bug-fix/2026-09-16-wallpaper-exclusive-better-sidebar-containing-block.md).

## Verdict

**Accepted and merged**. The review passed (APPROVE), and it was merged into `dev` as the merge commit `2d92b900`
(2026-09-17T03:59:16Z, merger Aa728848). Before the merge the PR was rebased onto the tip of `origin/dev`,
`mergeable=MERGEABLE`, no conflicts, and no conflict handling was needed.

## Root-cause review (checked against the plugin artifacts, not the PR description)

- `dsh-better-sidebar@0.19.x`: `host = document.createElement('div')` +
  `host.setAttribute('data-dsh-better-sidebar', '')` + `document.body.appendChild(host)`,
  so the wrapper node is a plain static div with zero height.
- The panel host `[data-dsh-panel-host]` is a **descendant** of that wrapper node and carries
  `position: fixed; inset: 0; z-index: 25; overflow: clip; pointer-events: none` itself;
  the panels inside it (`_bottomPanel`/`_panel`) are `position: absolute`.
- Therefore a skin that paints `backdrop-filter` on the wrapper node turns it into the containing block of the fixed-position descendant -> the host resolves against an
  empty box -> measured `1600x0 @ y=950` (flush with the bottom edge of the viewport), and then the host's own `overflow: clip`
  removes the panel from painting and from hit testing. This matches the author's description and the defect
  symptoms (an empty bottom bar, cards that do not respond to clicks, while the
  right sidebar still renders).

## Change-surface check

- **The host shells are fully gone**: in the merged `packages/skins/skin-center/skins/wallpaper-exclusive/patches.css`
  there is no bare selector ending in `[data-dsh-better-sidebar]` or `[data-dsh-panel-host]`
  (scanned selector by selector, count 0); no bypass rule such as "neutralize backdrop-filter" was kept.
- **No similar leftovers**: neither of the two skin files contains a `transform / will-change / contain / filter`
  declaration that would create a containing block again.
- **The sibling skins need no follow-up change**: `maid-atelier` / `phoebe-atelier` / `orca-link` only set CSS custom
  properties on these two hosts (`--dsw-alias-*` / `--dsw-specific-sidebar-fill`),
  which produce no containing block.
- **Deleting the `.aionui-*` selectors is safe**: `packages/dsh-aionui-panel` has zero tracked files,
  `market/dist/manifest/plugins.json` has no aionui entry, and the remaining mentions exist only in archive documents and comments.

## Artifact consistency (compared by git blob, not relying on timestamp self-consistency)

| Artifact | Verdict |
| --- | --- |
| `market/dist/assets/skins/wallpaper-exclusive/{patches.css,skin.json,README.md,README.zh.md}` | identical to the source blobs one by one |
| `market/dist/assets/skins/wallpaper-exclusive.zip` | the `patches.css` inside is the same blob; `skin.json` version `0.2.1` |
| `market/dist/tryon-assets/skins/wallpaper-exclusive/patches.css` | a copy via `transformSkinCss`, and it already contains the new rules |
| `market/dist/styles.js` | the inlined patches are word-for-word identical to the source file |
| `market/dist/manifest/skins.json` | only `0.2.0 -> 0.2.1` |
| the remaining `manifest/*.json`, `manifest.js` | only `generated: 2026-09-16 -> 2026-09-17` |

## Gates and local validation

- CI: `CI checks` / `plugin-mount` / `Desktop unit tests (Windows)` /
  `Validate PR contribution evidence` / `guard-agent-notes` and the rest are all success.
- Re-run during the review (a temporary worktree on the PR head): `node scripts/verify-docs.mjs` exit 0;
  `node scripts/i18n-audit.mjs --check` exit 0 (only the existing host-half warnings).
  `skin-center:check` / `market:check` cannot run in that temporary worktree because `node_modules` is missing
  (an environment limit, not a PR defect); both are green on the author's machine and in CI.
- Visual check of the evidence screenshots: task board (single-layer frosting, unified search field material), trajectory view (single-layer frosting,
  readable toolbar and tables), and the bottom bar in both light and dark state before and after the fix.

## Non-blocking follow-ups (recorded, they do not block the merge)

1. The override scope of `[data-dsh-taskboard-view] input` is wider than its comment: besides the search field it also repaints
   the task form inputs, the time inputs (the state colors of `.scheduleInput` / `.scheduleInputInvalid`)
   and `type=checkbox`. Narrowing it to the search field class name or rewriting the comment is recommended.
2. Adding a mechanical guard test is recommended: this repository already has the precedent
   `packages/skins/skin-center/tests/orca-link-hit-targets.spec.ts` (it parses the skin CSS and
   asserts that dangerous declarations never appear). It could assert that "a host shell selector must not carry
   backdrop-filter / transform / contain and other containing-block properties".
3. The PR evidence images follow [docs/AGENTS.md](../AGENTS.md) ("one-off validation records go to docs/archive/")
   and should land in `docs/archive/pr-evidence/` (`docs:check` does not cover that entry, so CI will not complain).
4. Agent Note: the author is restricted by `agent-notes-guard` (only OWNER/COLLABORATOR/MEMBER may modify
   `.agents/notes/`) and did not submit a note with the PR, so the decision record lives in the PR description;
   the maintainer adds the implemented note (the decision record in this directory) after merging, which closes the loop.
