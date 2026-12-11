# Task handoff: remote PR batch processing round (2026-08-16e)

> This file records the outcome of the PR batch processing round of 2026-08-16e. The execution principles: review only fix / enhancement-type PRs
> and content contributions (community index registrations, documentation, tests); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16e (based on the local
> main ee3b17b0; the worktree verification baseline is origin/main 0ea284c3, which is rolled forward after each merge).
> The concurrency discipline: one separate worktree per PR (/tmp/dsh-triage-16e/pr-<N>, all checked out from the latest
> origin/main and then rebased with the PR head); the PRs that touch the shared files (community.json, board.module.css,
> the root README) are merged serially, each rebased onto the latest origin/main before the merge with both changes kept.

## The PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #278 fix(git-graph) the dark theme branch-switch banner is invisible | Fix | Merged | squash (4a6bb970). The root cause was that the primary/secondary aliases had the same color; changed to a color-mix translucent background + a primary text; git-graph 80/80, CI both green. Issue #275 closes automatically |
| #299 the community registration of dsh-plugin-hub | Content registration | Merged | squash (e65e004f). community:check 10 entries in sync, the evidence check is green |
| #293 the community registration of dsh-genui + dsh-annotation (+ the README friendly links) | Content registration | Merged | squash (3beebb90). Before the merge it was rebased onto the main after #299, the conflict of the community.json tail append was resolved by keeping both (12 entries), and the head was pushed back to the author's branch; docs:check is green |
| #298 fix(task-board) the mobile column layout | Fix | Merged | squash (f0ae6a6e). task-board 175/175 (including 5/5 new CSS regressions), the evidence check is green. After the merge a comment leaves two notes: below 1148px the container scrolls horizontally (the description should state that truthfully), and the archived view taking the full board width is a behavior change that needs confirmation. Issue #296 closes automatically |
| #289 fix(task-board,ssh) the return-to-session entry point | Fix | Merged | squash (603ebecd). Before the merge it was rebased onto the main after #298 (board.module.css had no conflict); task-board 175/175, ssh 85/85. Issue #285 closes automatically |
| #91 docs the pnpm minimumReleaseAge warning | Documentation | Merged | squash (0cad6a6a). The author completed the template per the previous round's comments and rebased (the update is based on the feedback); docs:check is green and the evidence check turned green. Before the merge it was rebased onto the main after #293 (the README had no conflict) |
| #286 feat(pet-center) the whale-girl skin switching | New feature | Closed | Closed after the explanatory comment: the new pet-center switching panel + the new dsh-pet-maid package are outside the fix/enhancement/content registration scope and have to be confirmed in issue #272 first |
| #295 feat(describe-image) the anthropic-messages protocol | New feature | Closed | Closed after the explanatory comment: a new protocol integration is a brand-new feature and has to be confirmed in issue #294 first |
| #305 feat(pet) the rotation of several GIF sequences | New feature | Closed | Closed after the explanatory comment: a new feature at the rendering capability level (the playback rhythm semantics + the asset format extension) |
| #306 feat(pet) the feedback corpus pool + the panel displacement | New feature | Closed | Closed after the explanatory comment: a new interaction capability (the rotation mechanism + the panel positioning change) |
| #105 fix(skins) the tooltip contrast | Already covered by main | Closed | 1c84c69 covers it equivalently (the --dsw-alias-tooltip-fg pair declaration); closed after the explanatory comment |
| #63 fix(git-graph) the branch chip position | Already covered by main | Closed | b657af1 + a30e38e + fcaddec cover it equivalently; closed after the explanatory comment |
| #205 fix(liangshen) the cpSync CJK crash | Fix | Changes requested | The code passed the review (the copyTreeSync semantics are equivalent; typecheck + 78/78 all green) and the evidence check turned green; the "AI coding disclosure" and the "repository convention check" sections are missing, and a comment says that completing them is enough to merge it |
| #209 test(skins) the trading assertions | Test | Changes requested | The code had already been reviewed (trading 18/18 + docs:check green); the trailing parenthetical note on the "latest code confirmation" checkbox line made the evidence check red, and a comment asks for a word-for-word correction |
| #304 fix(skins) the managed patch moves into the profile | Fix | Changes requested | The code and the gates are all green (skin-center 96/96, test:scripts 91/91, skin-center:check, docs:check) and the fix direction is correct (#290); it needs the user-visible change screenshot evidence (or the checkbox unchecked) + the 3 old path references in the documentation synchronized |
| #311 fix(aionui) the compensation of the details handle position | Fix | Changes requested | The code passed the review (it holds up against the official DragHandle positioning formula; typecheck + aionui 193/193 green); the PR description does not use the template, and a comment asks for the completion plus a screenshot |
| #276 fix(remote) the sidebar entry point | Fix | Changes requested | The code and the gates are all green (remote-web-ui 203/203, docs, aggregate); the README.i18n.yaml conflict was merged locally with both contents and verified; the description does not use the template (the English section), and a comment asks for the template + a screenshot + a rebase |
| #291 docs the deepread entry sync | Documentation | Changes requested | The entry matches the upstream v0.5.4 and community:check passes; the description does not use the template, and a comment asks for the completion |
| #237 the community registration of 6 plugins | Content registration | Changes requested | The content passed the review (the repository is public, the 6 packages are reachable); the 6 entries have already been merged into the new-path community.json locally and regenerated (15 entries in sync); the description does not use the template and points at an old file path that has been migrated, and a comment says so |
| #101 / #104 / #168 / #6 | — | No new changes | The authors did not update according to the previous round's comments, so the existing state is kept (#101 is partly covered by the main cf46c04; #104 waits for the template; #168 waits for the split; #6 is a draft that waits for the licensing ruling) |

## The issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #309 The slider track is invisible under the default appearance | Fixed | Fixed on this branch: the official light theme's layer-1/2/3 are all white, which makes the track invisible; added a border-l3 stroke + explicit webkit/moz track styles (9fd97bf2), 3 new CSS source guard tests (skin-center 98/98), and a Playwright A/B rendering verification with the official tokens. The issue was closed (completed) with a comment |
| #275 The git-graph dark banner | Fixed | Closed automatically after PR #278 was merged (completed) |
| #285 The task board / SSH return entry point | Implemented | Closed automatically after PR #289 was merged (completed) |
| #296 The task board mobile layout | Implemented | Closed automatically after PR #298 was merged (completed) |
| #302 The liangshen crash on Windows startup | Located | The root cause is the native crash of fs.cpSync in Node 22 + Windows + a CJK path (nodejs/node#54476); PR #205 is the fix (verified locally), and a comment explains it and waits for the author to complete the template before the merge |
| #290 The dsh-tui crash | Located | PR #304 is the fix (verified locally), and a comment explains it and waits for the evidence and the documentation |
| #303 The rename crash with the WeChat input method | Replied | A comment: main already has the isComposing guard, PR #101 is strengthening it, so the reporter is asked to retest with the latest version and to add the key sequence |
| #292 The dsh-desktop window button overlap | Replied | It was located to the aionui-floating-expand / collapse-chevron landing under the native window buttons in the WCO mode; the comment gives the env(titlebar-area-*) fix and the verification requirement (this machine has no dsh-desktop) |
| #234 / #189 | Tracked | A status comment was left (#234 waits for the drawer-side root-layer rendering; #189 waits for the reporter to add the version information), and they stay open |

## The local verification record

- The 8 PR review worktrees (/tmp/dsh-triage-16e/pr-<N>) were all checked out from the latest origin/main
  and rebased with the PR head; the gates were run according to the affected area (typecheck + the test of the affected
  package + the relevant docs/community/skin-center/test:scripts/aggregate items), and all the results are in the table above.
  Before the merge each PR was re-verified in the rebased worktree and squashed in only after it passed; the conflicts
  were resolved by "keep both" and the head was pushed back to the author's branch (force-with-lease validated the old head).
- The #309 fix: skin-center 98/98 (including the 3 new guard tests), skin-center:check 10 skins
  in sync; a Playwright A/B rendering under the official design-platform.css light token — before the fix
  only the slider dot was visible, after the fix the track stroke is clearly visible.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #205 / #209 / #304 / #311 / #276 / #291 / #237 can be merged once their authors complete the replies of this round;
  #205 corresponds to #302 and #304 corresponds to #290, and the matching issues are closed after the merge.
- #237 appends to the tail of community.json just like #293/#299, so the merge needs community.ts regenerated
  on its latest base (15 entries were rehearsed locally).
- The full board width of the archived view of #298 and the horizontal scrolling below 1148px are the actual behavior,
  so the PR description and the acceptance criterion have to be confirmed in the follow-up.
- The WCO offset fix of #292 needs real evidence on Windows + dsh-desktop.
- #234 waits for the drawer-side root-layer rendering of biaoqingbao; #189 waits for the reporter to add the version and the level information.
