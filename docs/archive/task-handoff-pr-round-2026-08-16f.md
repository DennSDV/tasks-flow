# Task handoff: remote PR batch processing round (2026-08-16f)

> This file records the outcome of the PR batch processing round of 2026-08-16f. The execution principles: review only fix / enhancement-type PRs
> and content contributions (community index registrations, documentation, tests); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16f (based on the local
> main 74a3a8a2; the worktree verification baseline is origin/main, which is rolled forward after each merge).
> The concurrency discipline: one separate worktree per PR (/tmp/dsh-triage-16f/pr-<N>, checked out from the PR head),
> the merges are executed serially by a single maintainer (the 7 PRs of this round were squashed in one by one); before merging,
> a conflicting PR is first rebased onto the latest origin/main, the conflict is resolved by "keep both" and the head is pushed back to the
> author's branch (force-with-lease validates the old head). The PRs touching the shared files (community.json /
> skin-center.module.css) are processed serially.

## The PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #312 fix(live-stats) the positional collapsing | Fix | Merged | squash (2e8cc2ea). The surface changed from a Record into a model-visible order array, and replace collapses by position; live-stats 30/30, the whole-repo typecheck and docs:check are all green; stateVersion was raised to v4 |
| #311 fix(aionui) the details handle compensation | Fix | Merged | squash (63f0684e). The author completed the template per the six points of the previous round and attached a screenshot of the real machine, so the evidence check turned green; aionui-panel 193/193, typecheck and docs:check are all green |
| #318 community registers deepseek-harness-auth | Content registration | Merged | squash (d55b4591). The repository is public and npm 0.4.1 is reachable; before the merge it was rebased onto the main after #312/#311, the conflict of the trailing append in community.json was resolved by keeping both (13 entries), and the head was pushed back to the JAVA-LW branch (force-with-lease validated 5e9a8522); community:check 13 entries in sync, 11/11 |
| #343 fix(skin-center) the semantic color of the slider track | Fix | Merged | squash (dd742962). It overlaps the local #309 fix (9fd97bf2), so it was merged by "keep both": the semantic color color-mix track + the border + the explicit webkit/moz track styles coexist, and the lib bundle was rebuilt; on the merged tree skin-center is 98/98 (including 3 guard tests) and skin-center:check is green |
| #291 docs the deepread entry sync | Documentation | Merged | squash (40666027). The author completed the template per the previous round's comments and rebased (a new head at 14:38), so the evidence check turned green; the entry matches v0.5.4, community:check 13 entries in sync |
| #348 community registers dsh-cloud-sync | Content registration | Merged | squash (a3403c23). The repository is public, npm @dickpy/dsh-cloud-sync 0.19.1 is reachable, and the entry matches the upstream README; community:check 14 entries in sync, 11/11. It arrived at the end of the round, so it was handled as an addition |
| #345 fix(web-ui-settings) the authentication proxy bridge | Fix / enhancement | Merged | squash (1ad05e17). The security review: loopback only by default, the proxy mode requires a loopback socket + an exact Host allowlist + a same-origin marker + an environment variable token (timingSafeEqual, invisible to the browser), and 403 keeps the client unavailable when it is not configured; the README carries the security model and a Caddy example; web-ui-settings 50/50, test:scripts 90/90, typecheck and docs:check are all green. Issue #342 closed |
| #340 feat(skins) the matrix skin | New feature | Closed | Closed after an explanatory comment: a new skin is a brand-new feature, outside the scope of fix / enhancement / content registration; #218 was closed earlier with "please use a PR", so it is suggested to reopen an issue to confirm the admission |
| #344 feat(task-board) the screen-off keep-alive | New feature | Closed | Closed after an explanatory comment: the new capability is out of scope, and the external PR modifies .github/workflows/ci.yml (a direct supply-chain security rejection) + it lacks the feature evidence; please discuss it in #313 first |
| #347 feat(skins) the whale-mom skin | New feature | Closed | Closed after an explanatory comment: the same reading as #340; in addition the PR description was not filled in per the template (the summary / the type / the latest code confirmation / the local verification / the AI disclosure are all missing) |
| #205 / #209 / #304 / #276 / #237 | — | No new changes | The authors did not update according to the previous round's comments, so the existing state is kept (they keep being tracked in the next round) |
| #168 / #104 / #101 / #6 | — | No new changes | The existing state is kept (#168 is waiting to be split up; #104 is waiting for the template; #101 is partly covered by main already; #6 is a draft waiting for the permission verdict) |

## The issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #317 The Markdown image preview toggle behaves abnormally | Fixed | The lightbox code was reviewed locally: the repeated open/close is idempotent, the overlay is cleaned up before it opens, the failure path remembers and does not rebuild, and none of that is a problem; the only hard evidence is that on close the default scroll of trigger.focus() pulls the page back. Fixed in eb2efd78 (focus({ preventScroll: true })) + 2 regression tests (3 open/close idempotence + a preventScroll call assertion), describe-image 142/142; a comment was left explaining it and asking for reproduction evidence |
| #342 The authentication reverse-proxy settings bridge | Implemented | Closed (completed) after PR #345 was merged, with a comment |
| #341 The desktop pet interaction extension | Replied | A comment was left: against the already closed PRs #305/#306, the two requests are discussed together in this issue and the interaction semantics are added |
| #294 The anthropic-messages protocol | Replied | A comment was left: the request for a universal protocol is agreed with, and it stays open for tracking; at implementation time `apiStyle: anthropic-messages` is the acceptance criterion |
| #320 The settings are not folded into the card | Replied | Screenshot review: the 5 items in the red frame are deliberate first-level settings sections (the settings page reorganisation design), not a layout anomaly; a comment explained that and asked for the expected folding shape |
| #313 / #314 / #315 / #316 / #308 / #301 / #307 / #346 | Classified | The enhancement label was applied (#307 was already replied to: aionui-panel will bundle better-sidebar) |
| #302 / #290 / #292 / #234 / #189 / #303 | Tracked | Located / replied to in the previous round, no new information, they stay open |

## The local verification record

- The 6 PR worktrees (/tmp/dsh-triage-16f/pr-<N>) were checked out one by one from the PR head, got their own
  pnpm install (--frozen-lockfile --ignore-scripts), and the gates were run according to the affected area
  (typecheck + the test of the affected package + the relevant docs/community/skin-center/test:scripts items);
  the results are in the table above; the community.json conflicts of #318/#291 were resolved by "keep both" and pushed back to the author's branch.
- #343 overlaps the local #309 fix: the skin center track of the merged tree = the semantic color color-mix track +
  the border-l3 border + the explicit webkit/moz track rules (both fixes coexist), and after the lib bundle was rebuilt
  skin-center is 98/98.
- The #317 fix: describe-image 142/142 (including the 2 new regression tests).
- The full gate sequence of the final merged tree: typecheck, test:scripts, docs:check, community:check,
  skin-center:check and aggregate:check are all green.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #205 / #209 / #304 / #276 / #237 can be merged once their authors complete the replies of this round; #205 corresponds to #302
  and #304 corresponds to #290, and the matching issues are closed after the merge.
- The #317 fix was pushed along with main; if the reporter can still reproduce "the image repeats / the overlay stays" on the new version,
  a recording or a key sequence is needed (especially whether it happens during a streaming update, a compression or a session switch).
- The skin admission request of #340 / #347 was pointed to a new issue in the respective comments; the screen-off keep-alive of #344
  is asked to be discussed in #313 before it is submitted (and it must not modify the CI files).
- The reporters of #234 / #189 are asked to add the version and the level information.
