# Task handoff: remote PR batch processing round (2026-08-16)

> This file records the outcome of the PR batch processing round of 2026-08-16. The execution principles: review only fix / enhancement-type
> PRs and content contributions (community index registrations); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16 (based on origin/main 3647a33f).

## PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #242 fix(aionui-panel) PDF preview | Fix | Merged | squash (c0aca7c1). The re-review of the raw route fence / the traversal surface found no new risk, and the streaming 206 is supported; all gates are green (aionui 155/155). Issue #239 closed |
| #244 fix(git-graph) stock-light feedback | Fix/optimization | Merged | squash (8aa44dcf). The scoping and the 5.95:1 contrast are verified; all gates are green (git-graph 77/77) |
| #246 feat(remote-web-ui) apple-touch-icon | Enhancement | Merged | squash (3fb2627f). The route security and the PNG 180x180 check; all gates are green (176/176). Issue #177 closes automatically |
| #248 feat(aionui-panel) empty state + entry point | Enhancement | Merged | squash (9c1f3c86, #246 before #248 to avoid a duplicate commit). All gates are green (150/150). Issue #196 closes automatically |
| #247 describe-image thumbnails | Enhancement | Merged | squash (84e49dd0). All gates are green (135/135, 11 new cases); it is a pure display layer, the observer scans incrementally, and the setting is on by default. Issue #245 closes automatically |
| #249 live-stats JSON checkpoint | Fix | Merged | squash (9ef41e08). All gates are green (25/25). Follow-up: stateVersion 2→3 (the rows of the old shape are discarded rather than revived). Issue #250 closed |
| #259 aionui decoration layering | Fix | Merged + maintainer rollback | After the squash (40e15c77) the z lowering was rolled back in the same round: it pushes the handle / the hover button into the opaque preview column (the drag stops working). The rollback is handle 30 / button 100 / chevron 30 + 3 stacking-contract test cases. Issue #234 is reopened to track the drawer-side root-layer rendering |
| #257 task-board execution targets | Enhancement | Merged | squash (ea6dc60e). All gates are green (task-board 153/153; the first full-repository test run hit the ssh fixture flake, and the sequential re-run was all green). It is classified as a parameterized enhancement of the existing "real execution" capability + the #125 workspace correctness fix. Issue #256 keeps tracking the rest of the scope |
| #227 the community index housekeeper | Content registration | Changes requested | The content passed the verification (the repository is public, community:check is green) but the PR description is GBK encoded, so the evidence check cannot parse it; a comment asks for UTF-8 |
| #237 the community index 6 plugins | Content registration | Changes requested | The content passed the verification (the repository is public, the 6 packages are reachable) but the PR template was not used; a comment explains it point by point. Note that it appends at the same tail as #227, so merging needs a sequential merge and a regeneration of community.ts |
| #251 TPS row merge + the update fix + the LF convention | Enhancement/fix/chore | Changes requested | The code and the gates are all green but the template is missing (the evidence check is red); it also asks for the deletion of the CRLF noise commits of the 12 *.js.map files and for splitting the three themes |
| #253 liangshen compaction epoch | Enhancement/fix | Changes requested | The code and the gates are all green (72/72) and it is aligned with the upstream compaction-epoch semantics, but the template is missing; a comment says that completing the template is enough to merge it |
| #207 test(skin-center) the patchPath guard | Test | Merged (the author completed the template in a second round) | squash (06dbc923). After the description was rearranged per the template the evidence check turned green; the local worktree re-check showed skin-center 71/71 all green |
| #83 fix(skin-center) $DSH_HOME | Fix | Closed | main already implements it (#154 + this round's install-layout fallback); closed after the explanatory comment |
| #6/#63/#91/#101/#104/#105/#168/#193/#205/#208/#209 | — | No new changes | Not handled (#193/#205/#208/#209 and the others are updated by their authors according to the previous round's comments) |

## Issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #243 The ssh panel is blank when it is installed alone | Fixed | Fixed on this branch: the ssh panel mount selector is compatible with centerCol (the same as the task board), and the css positioning anchor follows; ssh 85/85. Commit 61153871 |
| #229 The skin center does not take effect under DSH_HOME | Fixed | 0.1.16 already contains the $DSH_HOME resolution (#154, the issue report is based on 0.1.12); this branch adds the derivation of the harness home from the plugin install path (the scenario where the launcher configures the home explicitly and no env is passed). Commit 19043d79 |
| #254 Applying a skin in a non-web profile does not take effect | Fixed | Fixed on this branch: resolvePaths gains the install-layout fallback (when the env/cwd hints are missing, the running profile and the harness home are derived from the profiles/<name>/node_modules ancestor chain, and the pnpm virtual store is compatible as well); 5 new unit tests, skin-center 83/83. Commit 19043d79 |
| #239 The PDF preview fails | Fixed | Closed after PR #242 was merged (completed) with a comment |
| #250 The projected state is not pure JSON | Fixed | Closed after PR #249 was merged (completed) with a comment |
| #234 The sticker drawer is covered by the panel decoration | Reopened | The z-lowering plan of PR #259 would kill the drag handle, so it was rolled back in the same round; the final fix needs the root-layer rendering of the drawer side (biaoqingbao z-901), and the issue stays open for tracking |
| #164 The usage metering gap | Upstream scope | A comment asks the author to file an issue upstream themselves and to post the link back; this issue stays open |

## Local verification record

- The isolated worktree /tmp/dsh-triage-16/pr-<N>, with the gates aligned with the full ci.yml sequence (install
  frozen → typecheck → gallery/skin-center/community check → build → test →
  test:scripts → runtime-deps → aggregate → emoji → docs).
- During the first full-repository test run of #257 the sshd fixture of dsh-ssh hit one unhandled
  'write after end' under a parallel load (the 84/84 cases still passed); the sequential re-run was all green, and it is unrelated to the PR.
- A recorded false positive of the emoji gate: the local run-gates.sh left the log files containing the vitest check marks (U+2713/2714)
  inside the worktree and they were scanned; it is a measurement artifact, and a separate rescan of the git-tracked files is all clean.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).
- The GitHub main CI: after the squash merge batch it was all green (9c1f3c86); the final merge 93afacde and the main CI of the #207 follow-up 06dbc923 were all green.

## Left over (watch in the next round)

- #227/#237/#251/#253 once their authors complete the template per the comments (#251 also has to delete the CRLF map commits and be split);
  #227 and #237 both append a line at the end of community.json, so merging needs a sequential merge and a regeneration of
  community.ts.
- #234 is closed once the drawer-side root-layer rendering (z-901) of biaoqingbao lands.
- #249 optional hardening: a defensive normalization of the old shape on the restore path (array blocks / null holes) + tests;
  #257 optional: the consistency of the id trim of the three store entry points (tasks.ts trims, while store.ts / task-update.ts only collapse the whitespace).
- #247 low-risk polish (optional): the lightbox focus trap, the raw base concatenation of the subpath proxy, the trailing punctuation regex, the flicker at the moment the close switch is toggled, and the missing tests for the setting wiring.
- #192 the optional positive test case and the two Low polish items of #215 (left over from the previous round, the authors did not update).
