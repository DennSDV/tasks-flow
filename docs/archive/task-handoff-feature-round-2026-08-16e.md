# Task handoff: feature request batch processing round (2026-08-16e)

> This file records the outcome of the feature request batch processing round of 2026-08-16e. The execution principles: the open feature request
> issues are screened by cost-effectiveness along "compatibility / low-code maintainability / plugin runtime performance and efficiency", the high
> cost-effectiveness ones are implemented in this round; every feature is developed and verified serially in a separate worktree based on the latest main (only one
> feature request is handled at a time) and then merged into the main line; before the merge it is rebased / merged into the latest main, the conflicts keep
> both changes and are handled by hand; only one merger is allowed at a time. The execution branch:
> feat/feature-round-2026-08-16e (based on origin/main 65c1f0de).

## The results of this round

| Issue | Conclusion | Action |
| --- | --- | --- |
| #169 The overlapping desktop buttons in the right panel + the file tree right-click menu | Implemented | The two CSS bugs were fixed earlier (950ad0a0, including the WCO solution and the regression tests); this round landed the file tree right-click menu: copy path / copy name / show in the file manager / open with the default application (files only) / rename / new file / new folder / delete (with a second confirmation); the write operations all go through the workspace gate (the loopback fence + the .git rejection), and reveal is dispatched per platform (Windows explorer /select, macOS open -R, Linux xdg-open opening the parent directory). Commit 492b6570, the package tests pass 184/184, the issue was closed |
| #212 Session deletion / smart delegation / the file tree right-click menu | Partially landed | The "file tree right-click menu" subset landed in this round (the same as #169, with the implementation direction of the BigRagdollCat fork as a reference); the two new plugins "session deletion" and "smart delegation" keep the new plugin flow (each opens an issue for discussion and then goes through a PR per the new plugin flow). The issue stays open |
| #125 The task board archiving | Partially landed | A new archivedAt marker was added (without a status, to avoid polluting the state machine): done/failed can be archived, the archived view toggles + restores, and the execution records and the session transcript stay traceable; running/unsettled tasks refuse to be archived; old data without the field defaults to not archived and needs no migration. Commit a809e571, the package tests pass 163/163. The rest (the ledger host-side, the Agent tool entry, the automatic archiving) keeps being tracked and the issue stays open |
| #179 Mobile Markdown + KaTeX | Partially landed | The GFM subset landed: a self-written renderer with zero dependencies (escape-first + a protocol allowlist, ported from the desktop preview renderer), the assistant messages render headings/bold/italic/inline code/code blocks/lists/tables/quotes/links/images, and the user messages stay plain text; the long replies are collapsed by the height of the rendered block (without cutting a fence in half); the mobile bundle goes from 464KB to 475KB (+2.3%, about +2KB gzipped), far below the 1.1MB of the marked+dompurify reference implementation. Commit aa381a9c, the package tests pass 202/202. KaTeX waits for a later round (the font routing + the nonStandard CJK punctuation + the size budget are evaluated separately), the issue stays open |
| #255 mermaid rendering (the panel preview side) | Partially landed | PR #277 (kop022) was merged after it passed the full gate sequence in a local isolated worktree: lazily loaded same-origin vendor assets of 3.4MB (975KB gzipped), copied from npm at build time, the loopback fence, the ETag re-validation, no CDN, a strict security profile, a syntax error falling back to a plain code block, and no growth of the client bundle. Maintainer fixes: mermaid became a devDependency (the consumer does not install the dependency tree), and the lockfile was completed (the missing package entries of the original PR made the frozen install fail). The original commit 611503f7 keeps the author's attribution + the fix commit f4ffa370. The official session transcript side still waits for the core CodeBlock to output a language-mermaid class (currently a lazy observer), the issue stays open |

## Not selected (explained in the reply, kept open for tracking)

| Issue | Conclusion |
| --- | --- |
| #228 Recognizing a git repository in a subdirectory | Some scenarios are already supported (the workspace is a subdirectory of the outer repository, the rev-parse self-healing probe + a regression test); the real gap, "an independent .git repository nested inside the workspace", needs the SCM single status changed to a multi-repository map (200-400 lines, medium-high risk), so it is deferred this round |
| #279 The side conversation accessing the main interface context + a different model | The context access is feasible on the plugin side (the SDK session face); the "different model" is limited by ISession.prompt() having no model parameter, by the model being uniquely determined by the agent preset combination and by ISessions having no create — core support is needed, so a request is proposed upstream |
| #272 The whale-girl original/refined skin switching | The direction is acknowledged (the implementation path of PR #268 is correct), the hard blocker is the asset authorization: the issue itself states that the refined version is a second-creation network asset and not fully original, and the repository has no THIRD_PARTY record; please add the authorization note or replace the assets, and rebase + run the full gates before opening the PR again |
| #271 Migrating the Codex/CC configuration and conversations | A new feature surface + a security review of reading other harness configuration directories (which may contain credentials), so the input sources and the security model have to be refined first; it is deferred this round |
| #197 / #85 / #194 / #188 / #128 / #164 / #266 | Keeping the conclusions of the previous round (2026-08-16d), the state is unchanged |

## The local verification record

- The four features were developed in separate worktrees (/tmp/dsh-web-ui-fr-menu / -archive / -gfm /
  -mermaid, all based on origin/main 65c1f0de) and ran the package-level gates; after the round branch was assembled they were
  re-verified in full at /tmp/dsh-web-ui-fr-verify: typecheck, pnpm test (all 22 packages green),
  test:scripts, docs:check, aggregate:check, gallery:check, skin-center:check,
  community:check, runtime-deps:check and the whole-repository build (44 targets) were all green; the build-time copy of the mermaid vendor
  assets came out correctly (3,566,058 B).
- The package-level increments: aionui-panel 168→184 cases (12 for the menu fs/routes/store + 12 for mermaid,
  with mermaid and this round's menu verified separately in the mermaid worktree); task-board 159→163 (4 for the archiving); remote-web-ui 192→202 (10 for the markdown).
- The conflict handling: when merging back into main there was a conflict with the parallel session's fix(task-board) (2136b376, triggered by the dispatcher's zombie prevention) in controller.ts / README / controller.spec.ts — both changes were kept (the archiving action and reloadFromStore coexist, the two README paragraphs coexist) and it was resolved by hand, and then the whole task-board suite was re-run.
- Environment: Node v25.8.1 + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #125 The ledger host-side + the Agent tool entry (depends on the host-side move); the automatic archiving option.
- #179 KaTeX: the font routing + the nonStandard CJK punctuation + the size budget; a separate evaluation is recommended.
- #255 The rendering on the session transcript side depends on the core CodeBlock language class; the complete solution of PR #270 keeps being tracked.
- #272 waits for the reporter to complete the asset authorization; #279 / #228 / #271 wait for upstream or for a refinement.
