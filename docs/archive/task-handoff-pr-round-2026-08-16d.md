# Task handoff: remote PR batch processing round (2026-08-16d)

> This file records the outcome of the PR batch processing round of 2026-08-16d. The execution principles: review only fix / enhancement-type PRs
> and content contributions (community index registrations); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16d (based on origin/main
> 5f7da01c, including the squash merges f3951e8d / fcb0ac90 that synchronize main).

## PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #273 fix(aionui-panel) raw route Range / validator polish | Fix/enhancement | Merged | squash (fcb0ac90). The author EricWang1358 filled in the template completely, CI and the contribution evidence check are both green; the full gate sequence passed in an isolated local worktree. The multi-range Range answers 200 with the full body per RFC 7233, the raw route gains ETag/Last-Modified (304/If-Range), and the issue number typo in the test label is fixed (#236 → #239) |
| #253 liangshen compaction falls back to a controlled stage + the degraded alternative throws | Enhancement/fix | Merged | squash (f3951e8d). The author completed the template and force-pushed according to the previous round's comments, and the contribution evidence check turned green; the full gate sequence passed in an isolated local worktree (the compaction/end fallback, the promotion again after a new signal past the boundary, the warnOnce degradation when the shell/tool is missing) |
| #270 Feat/mermaid plugin | New feature | Closed | Closed after the explanatory comment: a brand-new feature plugin (a new mermaid package plus an extension of the shared build preset) has to be discussed in issue #255 and confirmed by the maintainer first; 52 files / +4235 lines / about 7 MB of inline assets and it conflicts with main |
| #237 / #209 / #205 / #6 / #63 / #91 / #101 / #104 / #105 / #168 | — | No new changes | The authors did not update according to the previous round's comments, so the existing state is kept |

## Issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #274 The first-round environment awareness of the Liangshen mode is missing (a capability question answered wrong, self-contradiction after promotion) | Handled, kept open for tracking | This branch adds the gating switch phase1FirstCallInstruction (off by default, e73b4685): when it is on, the phase-1 persona gets the instruction to make one Minimal native tool call before answering, and the promoted stage is not injected; the README records the switch and the limitation in the default form in both languages; 5 new unit tests (77/77). A comment explains how to enable it and the verification criteria, and it waits for the reporter to run the on/off comparison by the metrics of analyze-session.mjs before deciding whether to enable it by default |

## Local verification record

- PR #253 / #273: pr-review.mjs ran the full gate sequence in the isolated worktrees ~/remote-e2e/pr-253 and pr-273
  (install frozen --ignore-scripts → typecheck → gallery /
  skin-center / community check → build → test → test:scripts → aggregate →
  docs:check), both PASS with zero findings.
- The #274 change of this branch: liangshen vitest 77/77, the whole-repo typecheck, test:scripts
  (88/88), docs:check and the liangshen package build were all green; the agent.cordis.yml structural check passed;
  the new lines carry no emoji.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #274 waits for the reporter / the community to run the on/off gating comparison by the metrics agreed in the issue: if the stability is no worse than
  the 98/99 baseline, enabling it by default is evaluated again, otherwise the status quo is kept (the limitation is already documented).
- #237 / #209 / #205 can be merged as soon as their authors complete the template / rebase; #237 and #227 both
  append a line at the end of community.json, so merging needs a sequential merge and a regeneration of community.ts.
- #189 waits for the reporter to supply the version and hierarchy information; #234 waits for the drawer-side root rendering of biaoqingbao.
