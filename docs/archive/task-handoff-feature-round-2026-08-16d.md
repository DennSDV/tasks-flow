# Task handoff: feature request batch processing round (2026-08-16d)

> This file records the outcome of the feature request batch processing round of 2026-08-16d. The execution principles: the open feature request
> issues are screened by cost-effectiveness along "compatibility / low-code maintainability / plugin runtime performance and efficiency", the high
> cost-effectiveness ones are implemented in this round (the remotely implemented ones and the already merged ones are also verified and closed out), every feature is developed and verified in an
> separate worktree and then merged into the main line. The execution branch: feat/feature-round-2026-08-16d
> (based on origin/main 986845af, v0.1.17).

## The results of this round

| Issue | Conclusion | Action |
| --- | --- | --- |
| #256 Task-level execution targets on the task board (workspace / mode / permission) | Merged (implemented first) | PR #257 was implemented by the contributor and merged (ea6dc60e, v0.1.17); this round verified locally that task-board passes 153/153 and the issue was closed |
| #178 The context usage percentage on mobile | Implemented | dsh-remote-web-ui mobile: fold tracks request/context and assistant/message usage, a "context N%" chip in the toolbar, a warning color at >=80%; commit b3801b2d, the package tests pass 192/192 |
| #176 The mobile display options (the toggles for tool calls / the system prompt) | Implemented | The mobile "Display" bottom panel, persisted in localStorage; the injected messages (source.kind != user) are hidden by default and the tool calls are shown by default; commit b3801b2d |
| #241 Syntax highlighting of the code preview in the right panel | Implemented | The official SDK's built-in shiki core is reused (CodeBlock, the platform module is externalized, the bundle grows by zero), the theme colors go through the official --shiki-* variables, and an unknown extension falls back to plain text; commit 4127a830, the package tests pass 163/163 |
| #80 The Gaussian blur of the dialog background (tiered by empty dialog / dialog with content) | Implemented | The skin center gained two blur tiers from 0-20px, a fixed backdrop-filter layer on the body + a MutationObserver that switches by the dialog content, and at 0 no element is created (no GPU cost); commit 4a8685af, the package tests pass 91/91 |
| #238 The registration of dsh-deepread | Registered | The community index registration (npm 0.5.3 / MIT / the repository is online), commit 3a86c2dc, the issue was closed |
| #173 The registration of dsh-mnemon | Registered | The community index registration (npm 0.1.4 / MIT / the repository is online), commit 3a86c2dc, the issue was closed |

## Not selected (explained in the reply, kept open for tracking)

| Issue | Conclusion |
| --- | --- |
| #255 mermaid rendering | Deferred: a new plugin + a 7MB/3.5MB vendor clashes with the performance budget; PR #270 keeps being tracked |
| #212 Session deletion / smart delegation / the file tree right-click menu | Deferred: two new plugins + a host spawn route need a security and maintenance cost review, a split is recommended |
| #197 A custom background (image / URL / solid color / gradient) | Deferred (the blur part of #80 landed in this round); the upload route and the translucent panels wait for a later round |
| #194 The Skill Explorer skill center | The direction works, but the plugin is not published on npm yet; please publish first and then open a PR per the specification |
| #188 File drag-and-drop upload + a text reference | Deferred: the upload channel and the reference selection land in the core composer area and need upstream cooperation |
| #179 Mobile Markdown + KaTeX | Deferred: the bundle grows from 455KB to 1.1MB and clashes with the performance budget; a GFM-only PR is recommended first |
| #128 The local terminal | Deferred (a plugin-level feature, keeping the previous conclusion) |
| #125 The ledger host-side + archiving + the Agent entry | The P1 workspace binding landed with #256/#257; the remaining parts keep being tracked |
| #85 A build-free skin catalog | Deferred: the catalog scanning + the path safety are a rather large feature |
| #266 The two branches of the Liangshen mode | Keeping the conclusion of the previous round (a reference for the preset upgrade, kept open) |

## The local verification record

- The four features were developed in separate worktrees (/tmp/dsh-web-ui-fr-mobile / -highlight / -blur /
  -community) and each ran the package-level tests; after the merge they were re-verified in full at /tmp/dsh-web-ui-fr-verify
  (typecheck / test / test:scripts / docs:check / aggregate:check / gallery:check /
  skin-center:check / community:check / runtime-deps:check / emoji scan).
- The live GUI spot check: the new blur slider of the skin center, the code preview highlighting of aionui, the mobile bundle and the community
  plugin list (a browser measurement, see the browser console and the bundle inspection evidence).
- Environment: Node + pnpm (CI runs Node 22).

## Left over (watch in the next round)

- The PR #270 (mermaid) of #255 keeps being tracked in the remote PR round.
- The bug/upstream issues such as #234 / #189 / #164 are out of the scope of this round of feature requests and their state is unchanged.
