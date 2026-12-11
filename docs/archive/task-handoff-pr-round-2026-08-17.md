# Task Handoff: Remote PR Triage Round (2026-08-17)

> This file records the outcome of the PR triage round of 2026-08-17. Working principle: only fix / enhancement PRs
> and content contributions (community index registrations, documentation, tests, skins) are reviewed; brand-new
> feature PRs are closed directly per CONTRIBUTING.md (except those already answered by a maintainer); bug-report
> issues from the remote repository are handled at the same time (a fix is applied after local validation with all
> three of smoke test, referenced code and patch). Execution branch:
> triage/pr-round-2026-08-17 (based on origin/main f57b766a; the worktree validation baseline rolls forward with
> origin/main). Concurrency discipline: one separate worktree per PR
> (/tmp/dsh-triage-17/pr-<N>, checked out from the PR head), and the merges are executed serially by a single
> maintainer; before merging, each one is rebased onto the latest origin/main, conflicts are resolved by "keep both
> sides" and the head is pushed back to the author branch (force-with-lease verifies the old head). PRs touching
> shared files (community.json / skin-center generated artifacts) are handled serially. The parallel feature-round
> session (feat/feature-round-2026-08-17b) runs at the same time, and this round's close / merge split follows the
> "no two people work on the same PR" rule.

## PR triage results

| PR | Type | Verdict | Action |
| --- | --- | --- | --- |
| #368 community registers dsh-auto-memory | content registration | merged | squash (e9a76e62). Upstream is public, npm @a9i5k4/dsh-auto-memory 0.1.26 is reachable, and the entry matches the upstream README; community:check 15 entries in sync |
| #357 community registers dsh-memoir | content registration | merged | squash (7a3116a4). Upstream is public, the v0.4.1 capabilities (BM25 retrieval / memory diagnostics panel) match the entry; it is not published to npm, so the entry carries no npm field (the contract allows this); it conflicts with #368 at the tail of community.json, resolved after the rebase by keeping both sides (auto-memory + memoir side by side, 16 entries, community-index regenerated), head pushed back to the author branch (6054ebd4, force-with-lease verifying f02fbef1) |
| #366 feat(describe-image) reasoning-effort suffix | enhancement | merged | squash (84e5c119). 148/148, typecheck and docs:check all green; unknown suffixes (OpenRouter :free / Replicate :version) are kept as they are, and no reasoning field is sent when there is no suffix; three LOW items are filed away (the suffix list and the regex are defined twice, 'model :off' has a trailing space, double suffixes are last-wins and the wording in the documentation says otherwise) |
| #370 docs manual upgrade checklist extension | documentation | awaiting the author's correction | two factual corrections in a comment: community-plugins is a new sub-package since 0.1.18 (not 0.1.19); the four skin packages 0.1.19 are still published independently, link-profile links to the packages/skins/<name> source directory, and there is no forced "version mismatch" check, so step 3 needs a rewrite |
| #369 fix(aionui) restore expanded directory reload | fix | awaiting one line from the author | the code re-verification passed (210/210, typecheck, docs:check; clean rebase); the only blocker: the PR description did not tick the standard "latest code confirmed" line, so the evidence check is red, and the comment asks for the standard ticked line instead |
| #347 feat(skins) whale-mom skin | new skin | merged | squash (3bcdb348). BACKDROP_SKIN_IDS is registered and the bundle rebuilt, whale-mom 3/3, skin-center 99/99, skin-center/gallery/aggregate/docs all green; the generated-artifact conflict with main (lib/client.js.map) was resolved by keeping both sides (the rebuilt bundle carries both the main copy fix and the whale-mom entry), head pushed back to the author branch (e0fb14eb, force-with-lease verifying 0793ff1c) |
| #340 feat(skins) matrix skin | new skin | merged | squash (57bf8b98). The dsh-skin registry, the try-on neutralization (NEUTRALIZE_CSS + captureAndRetractActive), the DPR cap and the order de-duplication are all in place; matrix 6/6, skin-center 101/101, test:scripts 91/91, skin-center/gallery/aggregate/docs all green (12 skins); the map/gallery/skins.ts generated-artifact conflict was resolved by keeping both sides and rebuilding (matrix + whale-mom + the main copy side by side), head pushed back to the author branch (370d50ad, force-with-lease verifying c1132282) |
| #355 docs custom wallpaper skin guide | documentation | awaiting one line from the author | the token values 23/23 match blue-fantasy, the budget is registered, docs:check and test:scripts are all green and the template is complete; the only leftover: section four's "the slider is shown only for whitelisted skins" does not match the implementation (all sliders render, the whitelist only decides the hint and the effect), and the comment asks for it to be changed to "shown, but not effective for non-whitelisted skins" |
| #373 feat(community-plugins) market API integration | brand-new feature | closed | closed by the parallel feature-round session (without a comment); this session adds the standard closing comment: brand-new features are out of scope + external PRs must not touch .github/workflows / CONTRIBUTING / the PR template + the evidence check is red, pointing at the #365 discussion |
| #364 feat(task-board) Host scheduling + screen-on keepalive | brand-new feature | closed | closed after the comment: same yardstick as #344 (#313 discusses the admission), this PR is confirmed to touch no CI file, and the template is complete - only the admission question is at issue |
| #367 feat(remote-web-ui) message editing + automatic retry (#316) | brand-new feature | closed | the maintainer side already has a local implementation of the same topic (feat/issue-316-edit-retry, awaiting human review), so the external duplicate is closed; the idea is kept as a reference for #316 |
| #276 / #237 / #205 / #168 / #104 / #101 / #6 / #358 | - | no new changes | the authors did not update after the previous round's comments, so the existing state is maintained (tracked in the next round) |

## Issue triage results

| Issue | Verdict | Action |
| --- | --- | --- |
| #363 remote-web-ui tunnel not ready card lan-required | fixed | smoke test, referenced code and patch are all present and the local reproduction path holds; the fix 28f3553a (lan-required also subscribes to SSE, a running transition re-issues automatically, the fence source does not subscribe + 3 regression tests, remote-web-ui 204/204) was merged into main and the issue closed (completed) |
| #359 / #356 misleading skin apply hint + hot-switch request | partially fixed | the hint copy fix df60a749 (distinguishing a dev-mode refresh from a packaged restart) was merged into main; restart-free hot switching and a dynamic DSH_SKINS_DIR list are enhancements and stay open for tracking (enhancement) |
| #374 / #365 | classified | labelled enhancement |
| #302 / #303 / #292 / #234 / #189 / #317 | under tracking | no new information (#302 waits for #205, #303 waits for #101, #292 waits for #104, #234 waits for drawer-side root-level rendering, #189 waits for more information from the reporter, #317 waits for reproduction evidence from the reporter), they stay open |

## Local validation record

- One separate worktree per PR (/tmp/dsh-triage-17/pr-<N>), pnpm install
  --frozen-lockfile --ignore-scripts (3-5s, shared pnpm store), and the gates run over the affected surface
  (the affected package's test + typecheck + docs/community/skin-center/gallery/aggregate/
  test:scripts related items); the results are in the table above.
- The community.json tail conflict between #357 and #368 was resolved by keeping both sides (cloud-sync + auto-memory
  + memoir, three entries side by side), community-index regenerated gives 16 entries in sync, and the head was pushed
  back to the author branch.
- The #363 fix went through a local worktree (wip/triage-fix-363) and, after being implemented and committed, was
  rebased and pushed to main; the #359/#356 copy fix took the same path (wip/triage-fix-356, including a rebuilt lib
  client bundle).
- The merge tree (origin/main rolls forward with the merges) was checked each time: the merges and the pushes were
  both executed serially under this round's single yardstick, rebased onto the latest origin/main before the push.

## Left over (watch in the next round)

- #370 can be merged once the author corrects the two facts from the comments; #369 as soon as the standard ticked line is added;
- #355 as soon as the author rewrites the wording of section four;
- #205 (paired with #302), #276, #237, #104 (paired with #292), #101 (paired with #303) and the others continue to be handled once the authors fill in the template or split them;
- #6 / #358 stay blocked on the license ruling; #358 has moved to ready and awaits a re-review once the author adds LICENSE/NOTICE and the authorization statement and the scene wrapper layer data-skin-chrome;
- the hot-switch and dynamic-list requests of #359 / #356 await the maintainer's assessment of a resident module approach.
