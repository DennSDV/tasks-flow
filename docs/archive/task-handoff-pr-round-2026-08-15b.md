# Task handoff: remote PR batch processing round (2026-08-15b)

> This file records the outcome of the PR batch processing round of 2026-08-15b. The execution principles: review only fix-type PRs;
> close new-feature PRs directly per CONTRIBUTING.md; verify what can be merged in a local worktree before merging it,
> and reply with a comment for what cannot be merged; at the same time handle the bug report issues of the remote repository.
> The execution branch: triage/pr-round-2026-08-15b (based on origin/main a7716d82).

## The PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #192 fix(remote-web-ui) --latest, second round | Fix | Merged | squash (1dee59a5). The second-round re-review: the verify-failed/stale classification is correct, the post-run anchor is re-resolved, and the stale anchoring of "whether the version moved" is correct; the full gate sequence was green in the isolated worktree + the package-level 174/174. The comment attaches an optional positive test case (Low) |
| #215 fix(skin-center) chained try-on | Fix | Merged | squash (0780e058). The epoch + the requestedPackage latest-wins semantics are correct, the shared materialization of A→B→A holds, and the active snapshot transfer avoids a flash back; all gates are green (skin-center 78/78). Issue #220 closes automatically with the merge. The comment attaches 2 Low polish items |
| #213 the community index registration of dsh-pilot | Content registration | Merged | squash (0d5508e3). The registration flow of docs/plugins.md (the same kind as #206, not a new feature); the external repository is public and consistent with the entry; community:check is green |
| #150 the miku visual rework | Skin | Merged (adjusted by the maintainer) | As the user instructed, the maintainer resolved the blocker and merged it: the Hatsune Miku cursor and the third-party fan-art background were removed (the authorization covers only "use in this UI" and does not satisfy open-source redistribution), and the background went back to the original purely original virtual idol art; the miku / dsh-skins / gallery artifacts were rebuilt and the previews were retaken; the tertiary / dimmed of the light theme and the blue tone of the primary button were deepened to WCAG AA; the LICENSE and package.json were unified on BSD-3-Clause. The PR head was merged into triage (which closes it automatically as MERGED), all gates are green (miku 19/19) |
| #207/#208/#209 small PRs | Test/documentation | Changes requested | The code and the gates are all green (skin-center 71/71, trading 25/25, docs:check), but the PR descriptions do not satisfy the contribution check template format (## prefixes / - [x] checkboxes / the latest code confirmation line in backticks; the section name of #209 is Local Verification, which is not Local Validation), so the evidence check is red; a comment explains it point by point and the author can merge once it is fixed |
| #205 / #193 / #168 / #105 / #104 / #101 / #91 / #83 / #63 / #6 | — | No new changes | Not handled. #205/#193 and the others are updated by their authors according to the previous round's comments; the rest were answered in the previous round |

## The issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #220 The consecutive try-on race | Fixed | Closed automatically after PR #215 was merged (COMPLETED), with a comment attaching the verification evidence |
| #191 The update prompt reports success falsely | Fixed | Closed after PR #192 was merged (completed) |
| #180 Clicking update cannot find pnpm | Fixed | It was verified that main already has the pnpm→corepack→npx chain plus a Windows cmd.exe shim fallback, so it was closed with a comment |
| #224 The ssh2 unhandled error crashes the process | Fixed | Fixed on this branch: a permanent error listener on connectClient + a settled guard + a destroy on failure; a new connection-pool.test.ts (+181 lines, 3 cases); ssh 84/84 and typecheck/build/test:scripts/docs are all green. Commit b81a115f → triage e5fef34c |
| #225 The minecraft brand area contrast | Fixed | Fixed on this branch: the brand base block uses rect fill:transparent (adopting the selector the reporter has already verified); the minecraft lib + the dsh-skins aggregate copy + the gallery/bundles.js were rebuilt; skin-center/gallery/aggregate/docs/typecheck are all green with no path leak. Commit b9031659 → triage 7ea629b8 |
| #195 The panel column conflicts with the shell.overlay coordinates | Fixed | Fixed on this branch: the panel column uses z-index:30 (above the overlay 20 and below the dialog 1000+, consistent with the tab bar); aionui-panel 148/148 and typecheck are green. Commit 08ea9de3 → triage 9c204ac3 |
| #221 The describe-image settings save deadlocks | Fixed | Fixed on this branch: CardForm.save merges all the staged writes into a single multi-ops mutate under the bridge scope (so the cross-field validation passes atomically), the read-back of the secret fields uses the descriptor.secrets[].set marker and refuses to pass code/message through to the card; the shared source + the sync-shared regenerated copies + the new batch/secret tests are all green (shared 24, web-ui-settings 35, describe-image 123). Commit 11e03143 → triage a062d104 |
| #222 Too many built-in plugins make the start fail | Configuration duplication | A comment: the aggregate package already ships dsh-live-stats/dsh-skins, and the core cordis:include deduplicates by id, which is the expected behavior; the comment gives an either/or uninstall guide, and the README's known limitations section already explains it |
| #189 The bash/cmd window floats above the panel | Waiting for more information | A comment: the panel's own z-index:60 cannot cover the terminal window layer of the core rendering, so please provide the core/plugin version and the layer information |

## The local verification record

- The isolated worktrees ~/remote-e2e/{pr-215,pr-192,pr-150,pr-small}, with gates.sh aligned with the
  full ci.yml sequence (install frozen → typecheck → gallery/skin-center/community
  check → build → test → test:scripts → runtime-deps → aggregate → emoji →
  docs:check). #215/#192/#213 were all green; #207/#208/#209 had all their gates green but the evidence check format red.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22; the only behavioral differences are the Windows permission bits
  and the mobile bundle test while remote-web-ui is not built, and neither is related to the change).

## Left over (watch in the next round)

- #207/#208/#209 can be merged once their authors fix the PR description template format.
- #205/#193 and the others can be merged once their authors update them according to the previous round's comments.
- The #150 cursor asset: if the author later provides a written authorization covering public distribution and downstream commercial use, a separate PR can restore the cursor.
- #192 has an optional positive case (the successful path of the post-run anchor re-resolution, Low); #215 has two Low polish items
  (one cleanup per package, and the shortcut when clicking try-on on the current preview).
- The pre-existing drift (fixed in this round): the order values of packages/dsh-skins/skins/*/skin.json previously
  were inconsistent with the source skin list; the merge of #150 and the rebuild of dsh-skins resynchronized the aggregate copy.
