# Task handoff: remote PR batch processing round (2026-08-16b)

> This file records the outcome of the PR batch processing round of 2026-08-16b. The execution principles: review only fix / enhancement-type PRs
> and content contributions (community index registrations); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16b (based on origin/main 91a3ed4b).

## PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #227 community index housekeeper | Content registration | Merged | squash (95a48b75). The author changed the PR description back to UTF-8 according to the comment and the contribution evidence check turned green; the full gate sequence was green in the local worktree (community:check in sync); the external repository guo6x/dsh-housekeeper is public and the package name dsh-housekeeper matches the entry |
| #208 docs manual upgrade of node_modules | Documentation | Merged | squash (fff05217). The author rearranged the description per the template (## prefixes / - [x] / backticked main / the two local verification fields) and the evidence check turned green; the English README and docs:check were all green |
| #193 fix(remote-web-ui) mobile presence | Fix | Merged | squash (ec43c0ad). The author rebased onto the latest main (the eventsHeartbeatMs seam integrates correctly) and added 4 test cases (RPC keep-alive / SSE keep-alive / touchDevice rejection / no cookie does not trigger); all gates were green (remote-web-ui 176/176) |
| #251 live-stats TPS merge row | Enhancement/fix | Merged | squash (15243e05). The author split it into three PRs per the comments (#262/#263 independent), so this PR keeps only the live-stats merge row; the three polish items (the narrowed :has scope, the permanently resident slot, the max-width lower bound) landed; the 8 evidence images are reachable; all gates were green (live-stats 30/30) |
| #262 LF convention + the portability of the test gate on Windows | Maintenance/fix | Merged | squash (cc8dd206). The .gitattributes / .editorconfig and the sync-shared count test pass the Windows normalization re-check; it is a no-op on the existing LF tree; all gates were green (test:scripts 87/87) |
| #263 fix(remote-web-ui) minimumReleaseAge | Fix | Merged | squash (7e45cf1e). `--config.minimumReleaseAge=0` is passed as an argument array (no injection surface), pnpm 11.9 accepts that override in practice, and all three candidate commands are covered; all gates were green (remote-web-ui 176/176) |
| #264 feat(task-board) run-once + @model | New feature | Closed | Closed after the explanatory comment (a new capability is outside the fix/enhancement scope and needs an issue first to be discussed; and the PR template was not used) |
| #253 liangshen compaction epoch | Enhancement/fix | No new changes | The author did not complete the template according to the previous round's comments, so the changes requested state is kept |
| #237 community index 6 plugins | Content registration | No new changes | The author did not complete the template according to the previous round's comments, so the changes requested state is kept |
| #209 / #205 | Test/fix | No new changes | The authors did not update the description / rebase according to the previous round's comments, so the changes requested state is kept |
| #6/#63/#91/#101/#104/#105/#168 | — | No new changes | Not handled (they were answered in the previous round) |

## Issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #234 The sticker drawer is covered by the panel decoration | Tracked | The panel side has been rolled back (a z downgrade would kill the drag handle); the final fix is the root-layer rendering of the drawer side (biaoqingbao z-901), and the issue stays open for tracking |
| #189 The bash/cmd window floats above the panel | Waiting for more information | A comment asked for the DSH/plugin version and the terminal hierarchy information; the reporter did not reply, so it stays open |

## Local verification record

- The isolated worktree /tmp/dsh-triage-16b/pr-<N>, with the gates aligned with the full ci.yml sequence
  (install frozen --ignore-scripts → typecheck → gallery/skin-center/community
  check → build → test → test:scripts → aggregate → docs:check), the six PRs were all green.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).
- Tool fix: the readField of scripts/pr-review.mjs misjudged a colon body line such as
  "all passed: typecheck all green" as the label of the next field, which made it reject #262 locally by mistake even though the GitHub evidence check was green;
  it was changed to break the line only at the template's existing field labels and a regression test was added (test:scripts 88/88),
  and it was merged into main along with this branch.

## Left over (watch in the next round)

- #253 / #237 / #209 / #205 can be merged as soon as their authors complete the template / rebase.
- #237 and #227 both append a line at the end of community.json, so merging needs a sequential merge and a regeneration of community.ts.
- #234 is closed once the drawer-side root rendering (z-901) of biaoqingbao lands.
- #189 waits for the reporter to supply the version and hierarchy information.
