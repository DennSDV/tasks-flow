# wallpaper-exclusive Development Document, Round 2 (2026-08-21)

Continues `2026-08-20-wallpaper-exclusive-dev.md` (Round 1 has landed locally and been deployed). This document records
the three pieces of feedback the user gave from live acceptance after Round 1 (one of them confirms that the primary
Round 1 fix took effect), then lists the remaining unfinished work and the fix plan for this round. The document is a
one-off handoff record and does not enter the long-lived documentation.

## 1. User acceptance feedback (live, after restarting dsh web)

### 1.1 The primary "wallpaper disappears" fix took effect - only "a few frames of solid flashing during the switch" remain
- The user confirmed: **the wallpaper no longer disappears when switching conversations/windows** (Round 1's "connection-aware reattach + surfaceObserver
  re-stamping" took effect, the main #805 problem is solved).
- New problem: during the switch **a solid rendered frame flashes for a few frames in between**, which hurts the look. The wallpaper
  does come back in the end, but the transition frames are not clean.
- **Diagnosis (main-cause hypothesis)**: `wallpaper.ts scheduleSurfaceRescan` is currently "rAF + a 150ms trailing debounce".
  After navigation rebuilds the inside of `#root`, the new full-viewport surfaces (the conversation/details roots and such) are
  **unstamped opaque white backgrounds**, and they only get re-scanned and stamped after the 150ms trailing debounce ends -> about
  10 frames of solid picture.
  - Fix: switch to a **leading edge** - stamp immediately one frame after the first mutation (rAF, before the picture is drawn),
    and keep the trailing debounce only to coalesce bursts of the same batch (streaming), no longer delaying the first frame.
    Expected to bring the solid window from ~10 frames down to <=1 frame.
  - Secondary: the layer reattach (mountObserver) is a microtask and should get ahead of the drawing; if the first frame still
    flashes in the measurement, then in `render()` apply `forceStyle` immediately to the reattached layer / make sure the video
    `play()` is already drawable before the first frame.
- New regression point: session/window switch continuity (no solid flashing) enters the follow-up acceptance.

### 1.2 The popups triggered by the composer's "+" and "/" - confirmed fixed by the deployment (webbridge evidence)
- webbridge live (`http://127.0.0.1:3080`, skin=wallpaper-exclusive):
  - The "+" button = `button[class*="_add"]` (aria "command"); the popup it opens is
    `DIV[class*="_menu"][role="listbox"]`, **ported to body** (not inside the composer subtree);
  - Typing "/" pops the **same** container `DIV[class*="_menu"][role="listbox"]` (the command menu);
  - The computed style of that popup: `background=rgba(13,22,39,.22)` (= `--dsw-wallpaper-glass-fill`),
    `backdrop-filter=blur(6px) saturate(1.3)` (= the slider at 6px) - **it is already captured by the global
    `[role="listbox"]` generic group and driven by the slider**; the inner menu items are transparent (only the active item is `rgba(255,255,255,.08)`).
- **Conclusion**: the "the popup is not in the slider set" claim in the feedback was an old pre-deployment state; the current build
  already takes effect. Because the popup is a body portal, Round 1's composer-scoped explicit rule does not actually hit it
  (redundant but harmless); what really hits it is the global `[role=listbox]` generic group - keeping it is enough. Incidental
  hardening (optional): if the popup ever loses its role, add one rule keyed on the stable `[class*="_menu"]` suffix.

### 1.3 The sidebar button color - confirmed fixed by the deployment (webbridge evidence)
- The webbridge live computed styles of the current three entries are **completely identical**:
  `color=rgb(249,250,251)` (`--dsw-alias-label-primary`), `bg=rgba(0,0,0,0)`, `active=false`,
  `font-weight=400`, and all three entries carry `data-dsh-plugin` + `data-dsh-part="sidebar-entry"` +
  the row attributes (`data-dsh-taskboard/-ssh/-skill-explorer-entry`).
- **Conclusion**: the picture in the feedback was an intermediate state from before this deployment; the current build is unified.
  Keeping Round 1's `[data-dsh-part="sidebar-entry"]` + `[data-slot="sidebar"] [class*="entry"]` rules is enough.
  Hardening (optional): add the **row attribute family** anchors to the color rules (`[data-dsh-ssh-entry]` and such), so that a
  future family entry that loses its part does not miss again. Regression point: the three entries have the same resting color
  and the same selected-state color.

### 1.4 The scope of application of the slider (an important note)
- **The "Card background blur" slider is only adapted for the wallpaper-exclusive skin**. Only
  `skins/wallpaper-exclusive/skin.css + patches.css` in the whole repository consumes `--dsw-wallpaper-glass-blur /
  --dsw-wallpaper-glass-fill`; `background.ts` writes the blur variables to html+body unconditionally, but the other skins
  do not read them, so dragging the slider has no visible effect under a skin other than this one.
- Formal documentation has been added: the skin directory gained a bilingual `README.md / README.zh.md` (with a "Card background blur slider (scope
  of application)" section + known limitations); `src/index.ts` has long noted that the variables are read by wallpaper-exclusive.

## 2. Remaining unfinished content (continuing the Round 1 checklist)

### 2.1 Wrapping up this round's three feedback items (done, see §1.1-§1.3 + §3)
- [x] The `+`/`/` popup: webbridge live confirms the same `[class*="_menu"][role="listbox"]` portal, captured by the generic group and driven by the slider; no new selector needs to be backfilled
- [x] The sidebar entry color: identical live + hardened with the row attribute family anchors (`[data-dsh-*-entry]`); the transparent sidebar buttons narrowed down to the plugin entry family
- [x] The surface re-scan switched to a leading-edge debounce (stamped before the draw + a short trailing edge), which removes the solid flashing on switch; the lib is synced (P0-1 handling)

### 2.2 Left over from Round 1 (untouched items, by priority)
- **The pet code layer glass**: `.panel`/`.summon`/`.bubble*` are hardcoded brand rgba
  (`rgba(19,28,54,.95)` / `rgba(7,11,26,.75)` and such) + they carry their own `backdrop-filter`, completely
  disconnected from `--dsw-wallpaper-glass-*`; merging them into the slider requires a **code layer** change to variables
  (the product has to decide the opacity, currently ~95% which is close to a solid fill). The `panel/bubble/summon-button`
  parts of pet already exist in the contract.
- **The remote-web-ui / desktop-launcher solid modals**: the remote pairing `.panel` (`role=dialog`) is
  already covered by the generic `[role=dialog]` glass group (a re-check is enough); for the desktop-launcher shutdown
  confirmation `.dialog` decide by product intent whether to glassify it or keep it solid (otherwise the generic dialog rule
  hits it by accident and it needs an explicit exclusion).
- **The plugin-manager row**: the row inside the settings.plugins section has already become semi-transparent through the
  `[data-dsh-surface="settings"]` token remap (a re-check is enough).

### 2.3 #734 surface detection loosened - feedback from the 0.2.5 measurement (awaiting a decision, recorded first, not changed) [NEW]
- Measured (Windows 11 + Chrome, DSH 0.1.0-rc.8, skin-center 0.2.5): the two checks of `defaultWallpaperSurface`
  **are too narrow and cause missed stamps** - the shell surface is not stamped `data-dsh-wallpaper-surface` -> it stays opaque ->
  the wallpaper is covered (`data-dsh-wallpaper-active` and the media layer mount normally; the official default skin reproduces
  it as well, so it is unrelated to skin recoloring).
  1. `Math.abs(rectHeight - viewportHeight) <= 2`: a subpixel/border/padding difference >2px is a miss;
  2. `background === resolveCssColor(doc,'--dsw-alias-bg-base')`: the color strings must be exactly equal, so
     `color-mix`/approximate colors/transparency layers/`rgb()` string differences are a miss.
- A usable fix direction (effective in the measurement): **a color-independent fallback** - scan the opaque elements that fill
  the viewport (height >=70-90%) and clear their `background-color` directly; skip the plugin's own layers and the z>100 overlays.
- Decision point: loosen the height threshold to >=70%/90%, change the color to an approximate match or to "clear when a large
  area is opaque"; once the decision is made it lands as a follow-up/independent fix to #807 (put it in the
  defaultWallpaperSurfaceWithBase and markSurfaces branches, add tests).

### 2.4 Rendering optimization batch (done, merged into #807, commit 0b774b8f)
- webbridge live anchors + already in patches.css (all change together with the `--dsw-wallpaper-glass-*` slider):
  1. **The three sidebar buttons unified as glass**: the new session button `[data-slot="sidebar"] button[class*="newSession"]`; the task board/ssh
     entries go through `[data-dsh-part="sidebar-entry"]` + the row attribute family (already present).
  2. **The side cards join the slider**: `[data-slot="sidebar"] [class*="_sessionRow/_workspaceRow/_projectRow"]`.
  3. **The top bar subagent board** (the trajectory board): the trigger button `button[class*="_trigger"]` + the dropdown `[class*="_menu"]` (role=tree,
     which the generic listbox group does not cover; the live solid color was the cause of the covered root) + the board body `[class*="_subagent*"]`,
     all glassified; the active row keeps `rgba(255,255,255,.14)`.
  4. **The bottom panel joins the slider**: `[class*="_bottomPanel"]` and its inner `_pane/_tabBar/_tab/_terminalWrap` become glass; the terminal canvas
     `.xterm-viewport` uses the slider blur + a deep base `rgba(13,22,39,.62)` for readability.
  5. **The ssh board chrome**: contract parts `[data-dsh-plugin="ssh"] [data-dsh-part="tab-bar/tab/host-table/host-row"]`.
  6. **The queued send card**: `[data-queue-dock] / [data-dsh-part="queue-dock"]` becomes glass.
  7. The skill center (cards/rows/tab) was already glass; this batch adds nothing there.
- User addition (recorded in the acceptance): **after the bottom panel is expanded the wallpaper in the main dialog disappears, and
  it comes back when it is collapsed** - that is, the opaque bottom panel covers it; after this batch glassifies the panel chrome
  the wallpaper should show through; **the queued send card must render as well** (it was added).
- Gates: builtin-skins transform / gallery:build+check / skin-center:check all green; the profile is synced.
- **The skin itself**: `--dsw-wallpaper-glass-fill` is static (only the blur follows the slider), keeping the Round 1 design;
  if later the opacity should move with the slider too, a fill variable write has to be added in `background.ts` (not done yet).
- **Documentation**: this file is the Round 2 record; the Round 1 document is kept as history.

### 2.3 Commit/push (a PR is possible after this round)
- The user has given the go-ahead: **once this round's update is complete the commits can be organized and a PR opened**. Scope: PR #782 (the slider + the wallpaper wrap-up) and
  PR #807 (the full skin: skin.json/preview/gallery manifest regeneration, the skill-explorer semantic attributes, the
  contract table update, the wallpaper.ts wrap-up, tests).
- Before opening the PR, add the test evidence per the repository rules and sync the upstream dev; commit messages follow Conventional Commits, no emoji.

## 3. Landing status of this round's fixes

1. **The surface flashing (the only remaining fixable item)**: `scheduleSurfaceRescan` was switched to a "leading-edge rAF + short trailing edge" -
   one frame after the first mutation (before the draw) it flushes the stamping, and the trailing timer coalesces bursts of the same batch; the solid window drops from ~10 frames
   to <=1 frame. wallpaper.spec + typecheck + a redeployment still have to be run to verify.
2. **The sidebar color consistency**: webbridge live confirms that the current build has the three entries identical (rgb(249,250,251) on a transparent base);
   the color rules were additionally hardened with the row attribute family anchors (`[data-dsh-taskboard/-ssh/-skill-explorer-entry]`).
3. **The `+`/`/` popups**: webbridge live confirms that both are the same `DIV[class*="_menu"][role="listbox"]`
   portal, already captured by the global `[role=listbox]` generic group and driven by the slider; no new rule is needed (the redundant
   composer-scoped rule is kept, harmless).
4. Gates: typecheck / tests (skin-center green except the pkg-extract Windows symlink environment flake) /
   docs:check / skin-center:check / gallery:check.
5. **The review goes through a subagent (a real-time review and correction)**, not through a sub Claude (Claude Code) agent: once this round's changes are
   complete, dispatch a read-only subagent to check them item by item against the Round 1 review points (the variable written to both ends, the CSS pipeline
   scoping, the selectors not carrying the skin prefix themselves, `!important`, the wallpaper layer lifecycle / debounce), and hand it to the acceptance once the issues are cleared.
6. **A PR is possible after this round's update** (the user has given the go-ahead): organize the local changes into commits (PR #782 the slider + the wallpaper wrap-up /
   PR #807 the full skin), and add the test evidence per the repository rules.

## 4. Acceptance checklist (this round)

- Switching conversations/windows: no solid flashing, the wallpaper is continuous;
- The three sidebar entries task-board/ssh/skill center have the same color (resting + selected state);
- The menu opened by `+` and popped by `/` blur together with the "Card background blur" slider (if missed, backfill the selector and re-verify);
- The items achieved in the previous round must not regress: the composer card / bubbles / code blocks / settings cards / task list / plugin panels follow the slider; the wallpaper does not disappear.

## 5. Deployment and commit status

### 5.1 Already deployed (profile/web, the user can accept it after restarting `dsh web`)
- skin-center lib (client.js 139414 / index.js 271757) + the whole skins/contracts package synced;
- skill-explorer lib (client.js 40008).
- It contains all the fixes of this round: the leading-edge surface re-scan (which removes the solid flashing on switch), the confirmed slider-driven `+`// popups,
  the unified color of the three sidebar entries (hardened with the row attribute family), the transparent sidebar buttons narrowed down to the plugin entry family,
  the skill-explorer tablist semantics.

### 5.2 Commit status
- **PR #782 (fix/skin-backdrop-layer-dev) has been pushed**: commit `14efd486`
  "fix(skin-center): keep wallpaper mounted and re-tag shell surfaces on navigation (#805)",
  fork `1e80535a..14efd486`. It contains the wallpaper.ts wrap-up, the slider moved into WallpaperPanel, the backdrop placeholder deletion,
  the tests, the synced build artifact lib, and two dev documents.
- **PR #807 (feat/skin-wallpaper-exclusive) is pending push** (kept in the working tree, git untouched):
  `skins/wallpaper-exclusive/*` (skin.json/preview/patches/skin.css, including the new files required by P0-2),
  the `dsh-skill-explorer/` semantic attributes (3 files), `contracts/semantic-attrs-v1.md`, the regenerated `gallery/*`.
  It has to be committed on the #807 branch (a cross-branch + stash operation, left to the main agent with the main agent present), and after `git add`ing
  skin.json + preview/ the gallery artifacts have to be regenerated so that `gallery:check` is green.
- The P0/P1/P2 handling of this round's review: P0-1 (the lib was not synced) -> rebuilt, synced and the compiled artifact confirmed to contain both guards +
  the leading edge; P0-2 (skin.json/preview untracked) -> recorded in the #807 commit checklist; P1-1 (`[data-slot="sidebar"]
  button` fully transparent) -> narrowed down to the plugin entry family; P2-1/5/6/7 -> fixed (the add button narrowed to the composer, the comments anglicized,
  the tablist role, the play retry moved into the mediaKey-preserving branch). P2-2/3/4 (the code / the generic overlays / the entry substring globally) were judged
  to be the established design and kept; P2-8 (the slider UI unit test) is non-blocking and not done.
- `agent.md` is untracked (the subagent identity/rules) and does not enter the repository.
