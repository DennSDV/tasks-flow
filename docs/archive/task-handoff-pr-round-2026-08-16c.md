# Task handoff: remote PR batch processing round (2026-08-16c)

> This file records the outcome of the PR batch processing round of 2026-08-16c. The execution principles: review only fix / enhancement-type PRs
> and content contributions (community index registrations); close brand-new feature PRs directly per CONTRIBUTING.md;
> verify what can be merged in a local worktree before merging it, and reply with a comment for what cannot be merged; at the same time handle the
> bug report issues of the remote repository. The execution branch: triage/pr-round-2026-08-16c (based on origin/main 9ccc56b4).

## PR processing results

| PR | Type | Conclusion | Action |
| --- | --- | --- | --- |
| #268 feat(dsh-pet) whale-girl skin switching | New feature | Closed | Closed after the explanatory comment (a new settings field plus a skin atlas registration is a brand-new pet capability, outside the fix/enhancement scope, and it needs an issue first to be discussed) |
| #269 skin extension compatibility mechanism (arbitrary scope discovery + manifest) | New feature | Closed (added later) | It arrived after the merge (0388ac3) and was closed after the explanatory comment by the same principle: opening an extension mechanism is a brand-new capability and has to be discussed in an issue first; the evidence check was red as well |
| #253 / #237 / #209 / #205 | — | No new changes | The authors did not update according to the previous round's comments, so the changes requested state is kept |
| #6/#63/#91/#101/#104/#105/#168 | — | No new changes | Not handled (they were answered in the previous round) |

## Issue processing results

| Issue | Conclusion | Action |
| --- | --- | --- |
| #267 The web side cannot open again after a skin change (duplicate loader entry id: ui-skin-blue-fantasy) | Fixed | Fixed on this branch: the cleanup of the leftover skin insert rows changed to a row-by-row identification (it no longer depends on the old comment line / indentation / scope format) and the empty insert blocks are collapsed; useSkin checks the number of insert rows of the target id before writing to disk and skips this layer's insert when a row of the same name already exists, writing only the mutually exclusive disabled row. Commit e1fceec7, skin-center 85/85. The issue is closed (completed) and a comment leaves the recovery steps |
| #266 Liangshen mode optimization suggestions (two branches by model) | Design sharing | Recorded in a comment as a reference for a later preset upgrade, kept open for tracking |
| #234 / #189 / #164 | Tracked | No new changes (#234 waits for the drawer-side root rendering of biaoqingbao; #189 waits for the reporter to supply the version information; #164 is the upstream scope) |

## Local verification record

- The skin-center package build + unit tests (85/85, including 2 new regression cases), test:scripts (88/88) and
  skin-center:check (10 skins in sync) were all green; the lib/index.js bundle is committed together with the source in the same PR
  (the diff carries no path noise).
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #253 / #237 / #209 / #205 can be merged as soon as their authors complete the template / rebase.
- #237 and #227 both append a line at the end of community.json, so merging needs a sequential merge and a regeneration of community.ts.
- #234 is closed once the drawer-side root rendering (z-901) of biaoqingbao lands; #189 waits for the reporter to supply
  the version and hierarchy information.
- If the reporter of #267 upgrades to 0.1.16 and it still reproduces after following the recovery steps, follow it up with the patch they post back and the profile
  manifest (it may involve an edge case beyond the 19043d79 install-layout fallback).
- Optional: the stripLegacySkinRows of the scripts/dsh-skin CLI and the use path can adopt this round's
  row-level cleanup and the self-healing of a same-name insert.
