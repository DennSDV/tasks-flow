# Task handoff: feature request batch processing round (2026-08-17b)

> This file records the outcome of the feature request batch processing round of 2026-08-17b. The execution principles: screen the open feature request
> issues for cost-effectiveness along "an enhancement / fix of an existing feature, UI detail polish", and implement the high cost-effectiveness ones in this round;
> every feature is developed and verified serially based on the latest main (only one feature request is handled at a time), and then merged
> into the main line; before the merge it is rebased onto the latest origin/main, the conflicts keep both changes and are handled by hand; only one
> merger is allowed at a time. The execution branch: feat/feature-round-2026-08-17b (based on the then-latest
> origin/main f57b766a, rebased twice onto the latest origin/main as the parallel session advanced before the merge,
> with the final baseline 3bcdb348, all without conflicts). The development and the verification ran throughout in the isolated worktree
> /private/tmp/dsh-feature-round-17/batch, and the shared checkout tree was not touched.

## The results of this round

| Issue | Conclusion | Action |
| --- | --- | --- |
| #374 The floating expand button on the right supports a vertical drag and remembers its position | Implemented | The floating button supports a press-and-drag up and down (a pointer drag + a 3px dead zone against mis-taps + touch-action: none), and on release the position lands in localStorage (aionui-floating-expand-top, range-validated, an out-of-range value falls back to centered); the default position changed to "vertically centered in the content area" (below the WCO title bar, see #292). Commit 053b55a2 (the landing fix 8b0a44f0) |
| #292 The right panel overlaps the window close button under dsh-desktop | Implemented | The default position of the floating button and the clamp of the drag both take navigator.windowControlsOverlay into account (visible + getTitlebarAreaRect + a repositioning on geometrychange), so the button never falls into the native window button area; together with #374 it can be dragged directly to the middle or the bottom; the env(titlebar-area-height) offset of the Explorer's collapsed chevron was already on the main line (the #169 fix). In a normal browser where the WCO is unavailable the offset is 0 and the layout does not change. Commit 053b55a2 (the same commit as #374) |
| #315 The maximize / restore of the Explorer / Preview panels | Implemented | A "maximize/restore" button is added to the title bar of both panels (an accessible name + a tooltip); after the maximization the target column takes over the whole row (the sidebar/details/the chat area/the other panel collapse to 0px tracks, the components stay mounted and are not unmounted, so the tree/the tabs/the expansion/the selection/the scroll state are not lost); Esc or the button restores (when an editing control has the focus, Esc yields to it); the restore recovers the width/the collapse/the layout exactly; on a narrow screen (<640px) it becomes a fixed inset-0 full-screen overlay (z 60, between the panel chrome and the overlays); maximized is a transient state and is not persisted, it is reset by layoutSetRoot when the session or the workspace changes, and it does not leak across projects. Commit 2da73c86 |
| #314 Clicking a workspace file reference in a session locates it in the file tree | Implemented | The document-level click delegation recognizes the workspace relative/absolute paths in a single-line code block of the transcript (including the Windows separators and the drive letter case); after the click: it switches to the "Files" tab, expands the ancestor chain and selects, and expands automatically when the Explorer is collapsed; the file opens in the Preview (deduplicated, focusing an existing tab), and a directory only expands and selects without a preview; links, multi-line fences, URLs, `..` escapes, the panel's own subtree and unrecognized text all keep the previous behavior, and no out-of-bounds file request is sent. Commit 40a6f0e5 |

## Not selected (explained in the reply, kept open for tracking)

| Issue | Conclusion |
| --- | --- |
| #363 The remote-web-ui panel freezes when the tunnel is not ready | Handled by the parallel session in this round and already merged into origin/main (28f3553a, lan-required also subscribes to the SSE and re-mints automatically once the tunnel is running), so this branch does not handle it again |
| #356 / #359 The DSH_SKINS_DIR list of the skin center and the hot switch of the packaged build | The fix of the hint copy was merged by the parallel session into origin/main (df60a749); the dynamic list and the hot switch (a resident skin module / a host-triggered client modules rebuilt) are a large change, so they keep being tracked |
| #307 Turning the whole family off completely via the right panel switch | It conflicts with the maintainer's direction (aionui-panel is about to be enabled and better-sidebar is built in), so it is deferred and stays open |
| #320 Folding the settings options into one card | The maintainer has replied: it is currently a deliberate first-level partition design, and it will be evaluated after the author supplements the expected folding form; it stays open |
| #281 The favorites / star marks of the conversation list on the left | The session list on the left belongs to the official shell surface and the plugin layer has no corresponding slot; the plugin follows once the core side supports it, and it stays open for upstream tracking |
| #234 The sticker drawer is covered by the panel decoration | The layering convention of the panel side is decided (the column/the decoration stay above the column layer, a full-screen drawer must render at the root layer z 100~1000), the fix lands on the biaoqingbao drawer side (a portal to document.body), and it stays open for tracking the external repository |
| #228 A standalone git repository nested in the workspace | The single SCM status becomes a multi-repository map (about 200-400 lines, medium-high risk), so it is deferred in this round and stays open |
| #303 The rename crashes with an IME | It depends on PR #101 (strengthening the isComposing guard) being updated by the author, and it stays open |
| #266 / #164 / #179(KaTeX) / #188 / #279 / #212(the rest) / #128 | Keeping the conclusions of the previous rounds (core-side support / upstream tracking / a large change deferred), the state is unchanged |

## Local verification record

- The isolated worktree /private/tmp/dsh-feature-round-17/batch (based on origin/main
  f57b766a; rebased twice as the parallel session advanced before the merge, with the final baseline 3bcdb348, without conflicts):
  after pnpm install --frozen-lockfile --ignore-scripts the package-level gates of the affected surface were run.
- The package-level increments: aionui-panel 210→266 cases (12 for the floating geometry and the WCO, 9 for the
  maximize pure logic and the store transfer, 22 for the file-ref recognition and location, 2 for the
  layering contract CSS, 11 for the layout controller DOM integration — the maximize takeover tracks / the overlay class / the Esc yield / the drag
  clamp and the landing / the click suppression / the position restore), all green; typecheck and build (client bundle
  248.78 kB / gzip 57.82 kB, the same level as the baseline) passed.
- The whole-repository gates: pnpm typecheck, pnpm test:scripts, pnpm docs:check,
  pnpm aggregate:check, pnpm skin-center:check, pnpm gallery:check and
  pnpm community:check were all green.
- The WCO / the Windows desktop side cannot be measured on this machine: the titlebarAreaHeight is covered through a jsdom mock
  (visible / rect / the exception path), env() is 0 in a normal browser and does not affect the layout;
  #292 asks the author to re-test on Windows in the issue reply.
- Environment: Node + pnpm 11.9.0 (CI runs Node 22).

## Left over (watch in the next round)

- #315 During the maximization the panel owns the whole row, and the shell write of the grid writes the maximization override back; after the restore the shell track
  follows the most recent shell write, and further polishing of the interoperation can be followed up later.
- #314 The directory target is currently recognized only for paths with a slash or a drive letter (a single-segment directory name does not trigger it, which avoids mis-taps);
  a host stat route could be added later for a more precise directory recognition.
- The #356 / #363 of the parallel session are merged into origin/main; the 4 unpushed pet commits of the local main are still the responsibility of the corresponding session to synchronize and push.
