# Task handoff: remote PR batch processing round for skins (2026-08-17)

> This file records the outcome of the skin PR batch processing round of 2026-08-17. The execution branch:
> triage/pr-skins-2026-08-17 (based on the then-latest local main af9e2bfc; the worktree verification
> baseline rolls forward with origin/main). The concurrency discipline: one separate worktree per PR
> (/tmp/dsh-triage-skins-17/pr-<N>, checked out from the PR head), the merges are executed serially by a single maintainer;
> before merging, each one is rebased onto the latest origin/main and the conflicts are resolved by "keep both"; the
> shared main checkout tree is occupied by another session at the same time (the pet bubble session jump WIP), so this round does not
> contend for main with it, and the PR merges land on origin/main through a GitHub squash.

## The PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #209 test(skins) the follow-up of the trading terminal review | Test/documentation | Merged | After the maintainer corrected the PR description (the latest code confirmation line + the Local Validation section structure) the evidence gate turned green; the head was rebased and pushed back to the author's branch (1acd2126 -> f27f187b); trading 25/25 and docs:check were all green; squash 1e90f81e |
| #304 fix(skins) the managed patch moves into the profile | Fix | Merged | The rebase conflict (the description+version of dsh-skins/package.json vs the 0.1.19 release) was resolved by keeping both (the PR wording + the main version); skin-center 99/99, test:scripts 91/91, typecheck, skin-center:check and docs:check were all green; the head was pushed back (e04877da -> 534c9633); squash f57b766a |
| #355 docs the custom wallpaper skin guide | Documentation | Waiting for the author to complete the description | The content was checked item by item against the implementation (the ModuleLoader contract / the skin.json validation / DSH_SKINS_DIR / the scrim / the BACKDROP allowlist / the compile-time list snapshot), and docs:check is green; the missing template sections in the PR description turned the evidence gate red, and a comment asks for them to be completed (covering the package/PR type/the latest code confirmation/the AI disclosure/the repository convention/the local verification) plus 2 non-blocking suggestions (the token values are inconsistent with blue-fantasy and need a rewording or a verbatim copy, and the budget registration) |
| #347 feat(skins) the whale-mom skin | New skin | Waiting for the author to add 1 line | All gates are green (3/3, gallery/skin-center 11 in sync, aggregate, docs, emoji); the skin-center lib/client.js.map conflict was resolved by keeping both (the main registry + the whale-mom entry); the preview looks correct on inspection; the blocking item: BACKDROP_SKIN_IDS does not register whale-mom, so the skin center shows an error note saying it does not read that variable for the current skin, and it asks for one line to be added and the skin-center bundle rebuilt |
| #340 feat(skins) the matrix skin | New skin | Waiting for the author to fix it | The gates are all green (4/4, gallery/skin-center 11 in sync, aggregate, docs, emoji); 2 blocking items: scripts/dsh-skin SKINS does not register matrix (the dsh-skin use matrix documented in the README reports an unknown skin directly); the forced dark observer of matrix + the digital rain canvas are not retracted by the try-on when another skin is tried on; minor item: the README's "DPR capped at 2" has no corresponding implementation, and skin.json order:10 duplicates miku |
| #358 feat(skins) the Violet Evergarden skin | New skin (DRAFT) | Waiting for the author to add the license and the try-on interoperability | All gates are green (3/3, gallery/skin-center 11 in sync, aggregate, docs, emoji); the WebGL lifecycle is solid (the resources are all deleted, the rAF is cancelled, visibility pauses/resumes, reduced-motion, the DPR is capped at 1.35); 2 blocking items: the package has no LICENSE/NOTICE and the assets are extracted from the Wallpaper Engine preview 3022080536 (a third-party wallpaper + a Kyoto Animation IP, which needs an authorization note, the same wording as #6); the .dsh-violet-scene wrapper layer has no data-skin-chrome marker, and when the try-on retracts it falls back to stretching the page in the flow; recommendation: the package is 4.4MB (blue-fantasy is 328KB) and needs compression, turning it to ready, and a screen recording |
| #6 feat the whale-girl workshop skin | New skin (DRAFT) | Not merged (the block is kept) | The head has not changed since 08-13: the CC BY-NC-SA license conflicts with the BSD-3-Clause distribution of the repository, and the titlebar-brand.ts replica of the official BrandWordmark lacks an authorization; plus CONFLICTING and DRAFT. The comment restates the wording, and after the license ruling passes a rebase + turning to ready run the full verification again |

## The local verification record

- One separate worktree per PR: /tmp/dsh-triage-skins-17/pr-<N>, pnpm install
  --frozen-lockfile --ignore-scripts (3-5s, the shared pnpm store), the gates are run for the affected surface
  (the affected package test + typecheck + docs/aggregate/gallery/skin-center/test:scripts),
  all green, see the table above.
- The #304 conflict was resolved by keeping both (the profile wording of the PR + the 0.1.19 version of main),
  and the skin-center lib/client.js.map conflict of #347 was resolved by keeping both (the main registry +
  the whale-mom entry); both were verified by the corresponding --check.
- The merge tree (origin/main f57b766a) full gates: typecheck, test:scripts, docs:check,
  community:check, skin-center:check, gallery:check and aggregate:check were all green (see the main line
  worktree verification before this round's archive commit).

## Left over (watch in the next round)

- #347 can be merged after the BACKDROP_SKIN_IDS line is added and the skin-center bundle is rebuilt;
- #340 can be merged after the dsh-skin SKINS entry is added and the try-on is neutralized (the canvas hidden / the forced dark can be paused);
  the minor items are handled at the same time;
- #358 can be merged after the LICENSE/NOTICE and the asset authorization note are added and the scene wrapper layer gets data-skin-chrome (or a
  try-on registration) and it is turned to ready; compressing the 4.4MB package is recommended along the way;
- #355 can be merged after the author completes the PR description template (the content has already passed the review);
- #6 stays blocked until the author answers the two licensing items;
- The local main catches up: origin/main already contains the #209/#304 merges; the local main is occupied by a parallel session
  (2 pet commits ahead + uncommitted WIP), and that session completes the local main catch-up by doing a ff/merge of
  origin/main itself when it commits/synchronizes, so no repeated merge is needed.
