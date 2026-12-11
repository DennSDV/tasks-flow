# wallpaper-exclusive Development Document, Round 3 (2026-08-21)

Continues Round 1/2 (see `2026-08-20-...md` / `2026-08-21-...round2.md`). This file records the user acceptance feedback after
the rendering optimization batch (already in #807 commit 0b774b8f) and the division of labor for the next round. A one-off
handoff record.

## 1. User acceptance feedback (after the rendering optimization batch)

### A. The skill center and the ssh board did not render (the glass did not take effect)
- The skill center panel / skill rows and the ssh board (tab / host rows / panel chrome) show no glass.
- **Initial diagnosis**:
  - The deployed profile `dsh-client-ui-skill-explorer/lib/client.js` does **not contain `skill-row`**; `data-dsh-part`
    /`data-dsh-plugin` exist but the part values are missing -> my `[data-dsh-part="skill-row"]`, `["card"]` in patches.css may
    disagree with the actual output (the deployed package is old, or the component does not emit those parts).
  - The deployed profile `dsh-ssh/lib/client.js` only has `data-dsh-part="terminal"`, **no `host-row`**
    -> `[data-dsh-plugin="ssh"] [data-dsh-part="host-row"]` necessarily misses; whether the tab emits `data-dsh-part="tab"`
    has to be verified.
  - Needed: read both sides (the repo src + the deployed profile bundle), list the **real anchors**, fix the rules to match reality and make sure the deployed package is synced.

### B. Bottom panel: skip it if the terminal is awkward to render; first fix "the wallpaper disappears when the bottom panel is expanded"
- After the bottom panel is expanded the wallpaper in the main dialog disappears and comes back automatically when it is collapsed (recorded in Round 2; still to be confirmed after this batch glassified the panel chrome).
- The terminal canvas (`.xterm-viewport`/`_terminalWrap`) is awkward to render, so **give up glassifying it**, readability is enough;
- Priority is fixing the wallpaper disappearing when the panel is expanded: whether it is an opaque overlay, a z-index occlusion or a new full-viewport surface of the shell that is not stamped,
  the "element that covers the wallpaper" has to be located.

### C. The side cards belong to dsh-better-sidebar and currently do not render
- In Round 2 I targeted the shell workspaces rows with `[data-slot="sidebar"] [class*="_sessionRow/_workspaceRow/_projectRow"]`; but the user pointed out that the side cards are rendered by **dsh-better-sidebar** (an external/aggregate plugin).
- The profile has `@linxin666/dsh-better-sidebar` and the top-level `dsh-better-sidebar` full bundle -> its client
  bundle can be read for the real classes / stable suffixes / semantic attributes -> the correct rules are added to patches.css.

### D. The sidebar "new session" already renders, but the "task board / ssh" two buttons still have a color difference
- The new session is already glass + primary; the task board/ssh entries in their resting state are a transparent base + white text -> they look different from the "new session" filled glass button.
- Fix direction: give the task-board/ssh (as well as skill-explorer) entries **the same glass fill + blur** (into the slider set), so that the three buttons look
  consistent; or clarify that "the color difference" means the text/icon colors, which requires measuring the computed styles of all three with webbridge before deciding.

### E. The sidebar workspace entry buttons "show the automatic selected bubble" again
- In Round 1 the plugin entries' "built-in selection effect" was fixed with `[data-slot="sidebar"] button { background: transparent !important }`; during the Round 2 review P1-1 it was **narrowed down to the plugin entry family** -> the workspace entries (not part of the entry family) lost the transparent
  override and the automatic selected bubble came back.
- Fix direction: restore the transparent resting state for "all sidebar buttons except the new session", while giving the new session / the three plugin buttons a glass fill:
  `[data-slot="sidebar"] button:not([class*="newSession"]) { background: transparent !important }` +
  new session glass + the three plugin buttons glass. It has to be confirmed that this does not break the hover/aria selected state of the shell's native nav buttons.

## 2. Initial conclusions (measured by the main agent)

### 2.A Live re-check (webbridge, skin=wallpaper-exclusive in effect)
- New session `button[class*="newSession"]`: bg `rgba(13,22,39,.22)` + blur7 + white text -> already glass.
- The taskboard/ssh entries: blur7 present, bg **transparent**, white text -> they look different from the filled glass of the "new session" (the root cause of D's color difference);
  the skill center entry does not even have a blur.
- The sidebar session/project rows (`_sessionRow`/`_workspaceRow`/`_projectRow`): the resting state already carries `rgba(255,255,255,.06)`
  -- probably the 0.06 fill I added to the rows in Round 2 causes the "automatic selected bubble" (the resting state should have no fill; only hover/aria shows it).
- Conclusion: D = give the three buttons (the taskboard/ssh/skill entries) the **same glass fill**; E = the sidebar rows / workspace entries get **no fill in the resting state**,
  keeping only a light hover/selected tint (separate from the new session). Waiting for subagent C to confirm which are better-sidebar cards and which are workspace entry buttons.

### 2.A.1 Subagent A's conclusion (the real anchors of the skill center + ssh; A crashed midway, the main agent has solidified it)
- **The root cause of the skill center not rendering = an old deployed package**: the profile's `dsh-client-ui-skill-explorer/lib/client.js` is a build from before #805,
  it lacks `data-dsh-plugin="skill-explorer"` (the container) / `data-dsh-part="card/skill-row/head/tab-bar/tab"`; the repo src has them all.
  -> all the skill rules in patches.css miss; **rebuilding + syncing the deployed package** fixes it (no CSS change needed).
- **The ssh board**: the deployed bundle only emits `data-dsh-part="tab-bar"` + `terminal`, and **no** `host-table/host-row/tab/banner`
  part; the `.panel` (`mL8Uca_panel`) is an opaque `--dsw-alias-bg-base` that covers the container glass -> under `[data-dsh-ssh-view]` a stable class suffix
  has to be used as a fallback: `[class*="_panel"]`, the table `tbody tr`, `[class*="_banner"]`, the tab (role=tab/data-active); the terminal canvas is skipped.
- Additional check (the compiled CSS): the skill `.cBrkua_card` bg=`--dsw-alias-bg-overlay` (opaque), `.cBrkua_skill` bg=`--dsw-alias-bg-base`
  (opaque); the ssh `.mL8Uca_tabBar` exists and is transparent (the existing part rule hits it).

### 2.B The key points of the initial conclusions
- Skill center / ssh: the existing part selectors in patches.css **do not match** the actual deployed output (skill-row is missing, host-row is missing).
- Bottom panel: the covering element still has to be located (see B, subagent B).
- Side cards: the target is better-sidebar, the anchors have to change.
- The three-button color difference: the new session has a filled glass, the two plugin buttons are transparent -> add the same glass fill.
- The workspace entry selected bubble: the transparent rule was narrowed and the bubble came back -> restore the transparency for the buttons other than newSession.

## 3. The subagent task division (read-only, parallel)
1. **Subagent A (the real anchors of the skill center + ssh)**: read the src/client of `packages/dsh-skill-explorer` and `packages/dsh-ssh`
   (including the *.module.css and *.tsx) + the deployed profile `lib/client.js`, list the `data-dsh-plugin/data-dsh-part` / stable class suffixes that the panel
   actually emits, point out which existing patches.css rules hit and which miss, and give the correct selectors.
2. **Subagent B (the wallpaper disappearing under the bottom panel)**: read dsh-ssh (the terminal / bottom panel mount) and the components in repo/src related to the "bottom panel /
   bottomPanel", locate the element that covers the wallpaper when it is expanded (an opaque bg / z-index / a new full-viewport surface), and give the minimal
   fix direction (a CSS rule or a mount point); confirm the trade-off of giving up glassifying the terminal canvas.
3. **Subagent C (the dsh-better-sidebar side cards + the workspace entry selected bubble)**: read the client
   bundle of `~/.dsh/profiles/web/node_modules/(dsh-better-sidebar | @linxin666/dsh-better-sidebar)` plus the repository aggregate configuration, list the real classes / stable suffixes / semantic attributes of the side cards; and analyze the style source of the "automatic selected bubble" of each workspace entry
   (the corresponding `data-active` / default bg), to be used for the fix of the transparent resting state.

## 4. The main agent's landing order (after getting the results)
1. **The wallpaper disappearing under the bottom panel** (B has priority): add the CSS / the fix per the diagnosis.
2. **The skill center + ssh glass**: change patches.css to the real anchors; rebuild and sync the profile (the skill-explorer/ssh bundles).
3. **The better-sidebar side cards**: add the glass per the real anchors (into the slider).
4. **The three buttons consistent**: give the task-board/ssh/skill-explorer entries the same glass fill + a unified color (the same as the new session).
5. **The workspace entry selected bubble**: restore the "non-newSession sidebar buttons transparent at rest", keeping the light hover/aria tint.
6. Gates (typecheck/gallery/skin-center/docs) + a real-time review by the subagents + a redeployment + handing it to the user for acceptance.

### 4.x The current landing status (local, unpushed; the bottom panel and better-sidebar are pending the B'/C' reports)
- [x] The skill center: `dsh-skill-explorer` rebuilt (including the card/head/skill-row/tab/tab-bar parts) and deployed to the profile -> the existing skill glass rules can hit.
- [x] D three buttons consistent: the taskboard/ssh/skill entries get `--dsw-wallpaper-glass-fill` + blur (the same as the new session).
- [x] E workspace entries / sidebar rows: `transparent` at rest (the 0.06 permanent fill removed = the automatic selected bubble removed), hover 0.06 / selected (_selected/aria) 0.1.
- [x] The ssh fallback: `[data-dsh-ssh-view] [class*="_panel"]`/`[role=tab]`/`table tbody tr`/`[class*="_banner"]` becomes glass (the deployment only emits the tab-bar/terminal part); the terminal canvas is skipped.
- [x] The wallpaper disappearing under the bottom panel (diagnosed by B', fixed): the root cause = when the panel is expanded dsh-better-sidebar uses
  `margin-bottom: var(--dsh-sidebar-height)` to shorten the middle column `[data-dsh-frame] > [data-pane="conversation"]`
  -> it drops below the full-viewport threshold -> the surface geometry detection stops stamping it -> the middle column regains the opaque `--dsw-alias-bg-base`.
  The fix = the middle column stays constantly transparent while the wallpaper is mounted:
  `body[data-dsh-wallpaper-active] [data-dsh-frame] > [data-pane="conversation"] { background: transparent !important }`
  (note: do not add the `html[...]` prefix yourself - the pipeline would wrap `html[data-dsh-skin] ` around it again and cause an html-in-html mismatch).
  The general root-cause fix (so that every wallpaper skin benefits): add the same rule to the wallpaper.ts rootNeutralizer - listed as a follow-up option.
- [x] The better-sidebar side cards (diagnosed by C', added): the side cards = the better-sidebar right column `.paneCard`
  empty panel welcome card (+ the panel chrome `.tabBar/.panel/.bottomPanel`); the host is a body portal
  `[data-dsh-better-sidebar]`/`[data-dsh-panel-host]` (**not inside #root and with no data-dsh-part**) ->
  glassify them with the host attributes + the class suffixes: `[data-dsh-better-sidebar] [class*="_paneCard/_tabBar/_panel/_bottomPanel"]`,
  card hover 0.14; the terminal canvas keeps the 0.62 deep base trade-off.
- [x] The workspace entry "automatic selected bubble" (diagnosed by C', fixed): a two-layer source - the 0.06 permanent fill added to the shell rows in Round2
  (removed in this batch, changed to transparent at rest + hover/aria tint) + the narrowing of the transparent sidebar buttons to the entry family in Round2, which let the non-entry workspace
  entries show their built-in fill. The fix:
  `[data-slot="sidebar"] button:not([class*="newSession"]):not([data-dsh-part])` transparent at rest +
  hover 0.06 + aria/active 0.1 (`:not([data-dsh-part])` preserves the glass of the three plugin buttons, `:not(newSession)` preserves the filled glass of the new session).
- The CSS of this batch passed builtin-skins transform + gallery:check(17) + skin-center:check; the profile is deployed (patches.css 17485).
  Waiting for a dsh web restart to do the live acceptance; only after it passes is #807 pushed.
- Note: the `table tbody tr` element selector passed the builtin-skins transform (the whitelist allows it); the profile has the patched patches.css synced (14651).

## 5. Acceptance checklist (next round)
- The skill center panel / skill rows are glass; the ssh board tab / host rows / panel chrome are glass (the terminal canvas stays readable, glass is not demanded).
- The wallpaper stays visible when the bottom panel is expanded (no disappearance), and nothing changes when it is collapsed; the text of the terminal canvas is readable.
- The better-sidebar side cards are glass (they join the slider).
- The three sidebar buttons "new session / task board / ssh" look consistent (the same glass + the same color).
- The sidebar workspace entries have no automatic selected bubble at rest; hover / the selected state are preserved.

## 6. (Deprecated, see §7) The conclusions in the original 4.x about "the three-button glass / the skill joining the slider / better-sidebar fixed / the bottom panel fixed"

## 7. The user's direction correction (rework) - the later part of 2026-08-21
> The global default model has been switched to `llm-deepseek / deepseek-v4-flash` (settings.yaml, backed up). **There is no rush to push the PR**, it is pushed only after the local verification passes.

### 7.1 The direction correction (overrides the corresponding items of 4.x)
1. **The sidebar buttons do not join the slider set**: the left sidebar buttons (new session / task board / ssh / skill center) are **fully transparent at rest + they keep the mouse hover**,
   no glass fill (overrides 4.x's "the same glass for the three buttons" and the newSession glass). The color unification stays as it was.
2. **The sidebar background opacity is merged into the slider**: the `[data-slot="sidebar"]` container background uses `--dsw-wallpaper-glass-fill/blur`
   (a new requirement).
3. **The skill center board does not join the slider**: the skill-center panel / skill rows are **statically semi-transparent by default** (they do not consume `--dsw-wallpaper-glass-*`,
   overriding 4.x's skill glass rules).
4. **The top bar subagent expand button itself is fully transparent**: `button[class*="_trigger"]` is not glass; **only the expanded part** (`_menu`/`_subagent*`
   panel body) joins the slider (already implemented, to be re-checked).
5. **The bottom panel bug is unchanged** (handled separately, task X): 4.x's
   `body[data-dsh-wallpaper-active] [data-dsh-frame] > [data-pane="conversation"]` does not take effect on 0.2.6 or the structure differs.
6. **The right side card bug is unchanged** (handled separately, task Y): the better-sidebar right column card / panel glass does not take effect, the 0.2.6 anchors are to be re-checked.
7. **The queued command module does not render properly** (handled separately, task Z): it is currently a solid color bar rather than glass, `[data-queue-dock]` does not hit its real DOM.

### 7.2 The subagent task plan (the 0.2.6 re-check, read-only)
- **Task X (the bottom panel on 0.2.6)**: read the profile 0.2.6 `node_modules/dsh-better-sidebar` bundle, confirm the
  `_bottomPanel/_pane/tabBar/tab` class names, the `--dsh-sidebar-height` margin-push CSS, and whether the middle column
  `[data-pane=conversation]` anchor still holds on 0.2.6; explain why the transparent conversation rule did not take effect and give the correct selector.
- **Task Y (the right side cards on 0.2.6)**: read the 0.2.6 better-sidebar bundle, confirm whether the `.paneCard/.panel/.tabBar` class suffixes
  and the host attributes changed; why the existing glass rules did not hit; give the correct selector.
- **Task Z (the queued command module on 0.2.6)**: find the real DOM anchor of the "queued command / queued send" module (such as
  the `conversation.input.dock` slot / `[data-queue-dock]` / the `queue-dock` part / other class suffixes), confirm why
  `[data-queue-dock]` misses, and give the correct glass selector.

### 7.3 The main agent's landing order (local, no PR push)
1. [x] The reverse corrections ①②③④ (the keys fully transparent + hover, the sidebar bg joining the slider `[data-slot="sidebar"]`, the skill statically semi-transparent rgba,
   the trigger transparent) -> patches.css is changed; awaiting the builtin validation + rebuild/deployment.
2. [x] ⑤ The bottom panel (diagnosed by X, fixed): the 0.2.6 panel structure / anchors are unchanged; the reason my original
   `body[wallpaper-active] [data-dsh-frame] > [data-pane=conversation]` failed = the `>` specifies a direct child, which is too fragile, +
   the background is painted on the CSS-module `[class*=centerCol]`. The correction covers both paths and drops the `>`:
   `body[data-dsh-wallpaper-active] [data-dsh-frame] [data-pane="conversation"], body[data-dsh-wallpaper-active] [class*="centerCol"] { background: transparent !important }`.
   The general fix (so that every skin benefits) = add it to the wallpaper.ts rootNeutralizer - listed as a follow-up item.
   [x] ⑥ The right side cards (diagnosed by Y, added): the better-sidebar panel uses the `background` shorthand; change it to
   `background: var(--dsw-wallpaper-glass-fill) !important` (the shorthand, replacing color-only) + use `:not()` to exclude
   `_panelHidden/_panelBody/_panelResize` and `_bottomPanelHidden`, to avoid over-matching.
   [x] ⑦ The queued command module (diagnosed by Z, added): = the dsh-chat-recovery `RetryDockView` (mounted in the
   `conversation.input.dock` slot), which does **not** emit `data-queue-dock` (the contract anchor did not land) -> use
   `[data-slot="conversation.input.dock"]` (including the `[class*="_dock/_row"]` descendants) for the glass, without collateral damage and without changing the package.
3. [ ] All the gates + the live acceptance after restarting dsh web; #807 is not pushed before it passes.

### 7.4 The new acceptance items
- The sidebar buttons are transparent at rest, the color is unified, the hover works; the sidebar background follows the slider.
- The skill center board is semi-transparent by default (it does not join the slider); the ssh board chrome is glass (the dark terminal stays readable).
- The top bar subagent trigger is transparent, the expanded board body glass follows the slider.
- The wallpaper shows through when the bottom panel is expanded; the right side cards are semi-transparent / the glass is visible; the queued command module renders as glass properly.
- The workspace entries have no automatic selected bubble; hover / the selected state are preserved.

### 7.5 The later correction (feedback on 2026-08-21 again)
1. **The sidebar workspace buttons must not join the slider**: earlier the backdrop-filter of the sidebar rows `_sessionRow/_workspaceRow/_projectRow` was
   accidentally hooked into the slider -> it was removed; only the **[data-slot="sidebar"] background** follows the slider.
2. **The task-board/ssh buttons render wrong, the skill one is right** (the returned screenshot: a task-board dark blue block / an ssh gray-purple block with rounded corners / the skill transparent):
   the first two let the shell's own nav item hover/active fill (the blue/purple tokens) leak out -> the new
   `[data-slot="sidebar"] [class*="entry"]` unifies the three buttons: transparent at rest + hover 0.06 + selected/aria 0.1
   (covering the case where `data-dsh-part` is missing on 0.2.6).
3. **The side cards (⑥) + the bottom bar (⑤) bugs are not fixed for now** (the user explicitly froze this round; the code is kept but not pushed further).
4. **PR #807 was closed by zhu1090093659 at 2026-08-21T05:03Z (not merged, no explanatory comment)** -> pushing the PR is suspended;
   the main agent only maintains it locally and waits for the user's decision on reopening it (possibly because of the mixed scope / the direction correction).
5. **The composer-related expanded panels join the slider (user addition)**: the `+`/`/` command panel, the permission selector, the model selector, the context panel and the
   skill center board are all merged into the slider set. Live (0.2.6) confirmation: the first four are all `role=menu/listbox/dialog`
   (the permissions `role=menu`, the model `_7KE1Ra_menu role=menu`, the context `JObwrW_panel role=dialog`, the command
   `role=listbox`) -> they are already covered by the generic `[role=dialog/menu/listbox]` group and follow the slider (bg=glass-fill 0.22 proven);
   **the skill center board goes back to the slider** (card/skill-row -> `--dsw-wallpaper-glass-blur/fill`, overriding the earlier "statically semi-transparent by default").
   head/tab transparent, the active tab 0.14. The ssh/task-board buttons now use `:not([data-dsh-part="sidebar-entry"])` to exclude the plugin panel group and
   stay fully transparent (consistent with the skill center).
   - Addition: **the generic overlay group's fill is raised to a readable tier** `rgba(13,22,39,0.62)` (the Summer float tier). The user reported that the menus/popups at
     0.22 are too transparent -> the wallpaper/icons behind show through into the text area and it looks like "overlap", and the slider difference does not show; the blur still goes through `--dsw-wallpaper-glass-blur`
     (following the slider). The affected surface: `[role=dialog/menu/listbox]` + `[data-radix-popper-content-wrapper]` + the composer
     scoped group + the command `role=listbox` (covering the permissions/model/context/+ panels). The skill center board keeps the slider.
6. **Following the reference skin Summer Liquid Glass (the user's guidance)**: what Summer does = remap the surface tokens at `:root`
   (`--dsw-alias-bg-layer-*/overlay`, the sidebar nav-item, button and such) to the glass tiers and rely on the shell consuming the tokens itself to get a unified
   semi-transparency, instead of per-element patches; "the wallpaper blur disappears when switching conversations" = the shared runtime neutralizer (the rootNeutralizer clears the composer-seat
   `::before` backdrop), wallpaper-exclusive uses the same set. skin.css has been changed accordingly: the sidebar nav-item hover/active is unified to the
   white transparent tier (fixing the task-board blue / ssh gray-purple difference) + the layer/overlay transparent tiers (unifying the sidebar / bottom panel).

## 8. Preparation for the dsh-0.1.1-rc.1 update (2026-08-21; the user pulls it manually)
- **The state before the update**: the branch `feat/skin-wallpaper-exclusive` (local, unpushed, PR #807 is in the closing state); the uncommitted files =
  `skins/wallpaper-exclusive/{patches.css,skin.css,README.md,README.zh.md}`, `gallery/styles.js`,
  `docs/archive/round2/round3` (agent.md does not enter the repository). All the gates are green; the profile is deployed (skin-center lib 142696 +
  the skin directory + skill-explorer 40191), **the runtime is only loaded after the host restarts**.
- **The version-sensitive anchors (checked one by one after 0.1.1-rc.1)**:
  1. The sidebar: the `[data-slot="sidebar"]` container + `button[class*="newSession"]` + `[class*="_sessionRow/_workspaceRow/_projectRow"]` +
     the plugin entries `data-dsh-part="sidebar-entry"`/`[data-dsh-*-entry]`/`[class*="entry"]`;
  2. The composer expanded panels: `[role=dialog/menu/listbox]`, `[data-radix-popper-content-wrapper]`, the `_trigger`/`_menu`/`_panel`
     suffixes, the queued bar `[data-slot="conversation.input.dock"]`;
  3. The top bar subagent board: `[data-slot="conversation.session.header.actions"] button[class*="_trigger"]` + `_menu/_subagent*`;
  4. The bottom panel / the middle column: `[class*="_bottomPanel/_pane/_tabBar/_tab/_terminalWrap"]`,
     `body[data-dsh-wallpaper-active] [data-dsh-frame] [data-pane="conversation"]`/`[class*="centerCol"]`;
  5. better-sidebar: `[data-dsh-better-sidebar]`/`[data-dsh-panel-host]` + `[class*="_paneCard/_panel/_tabBar"]`;
  6. The skill center: `[data-dsh-plugin="skill-explorer"] [data-dsh-part="card/skill-row/..."]`.
- **The actions after the update (executed by me once the user has pulled)**: 1. rebuild skin-center+skill-explorer and redeploy the profile (the upgrade wipes node_modules);
  2. restart dsh web; 3. spot-check the anchors above (the popups frost together with the card slider, the wallpaper does not disappear under the bottom panel, the three buttons are fully transparent, the subagent board and such); 4. re-run the gates.

## 9. web-ui dev sync + the upstream wallpaper fix (the later part of 2026-08-21)
- The local `dev` has been fast-forwarded to origin/dev `9270d01a`. The user has updated dsh-0.1.1-rc.1.
- **Upstream already contains the wallpaper fix**:
  - `fd3f08de #712`: loosen the surface detection - a height >=90% of the viewport + any opaque background (no longer exactly equal to the bg-base token), and exclude the
    dialog/aria-modal/`data-dsh-plugin`/z>100 overlays (= the landing of the scheme suggested by the #734 feedback);
  - `635565e6/6eeb871d #838`: close the interrupted wallpaper stream; `148e5ed5 #808`: retire the unpaired fence page; `a3e4025c #826`: rebind the shiki code block background;
  - `c0087354`: the contribution rules add "reject low-quality trivial skin PRs"; `08e68dea`: new issues are auto-assigned to Aa728848.
- **Still only in our local tree (upstream dev does not have it)**: the slider (backgroundBlurCard / --dsw-wallpaper-glass-*), the wallpaper reattach on reconnect,
  the surfaceObserver re-stamping on navigation, the leading-edge debounce (`git grep origin/dev` is False for all of them).
- **The impact of the junction**: `feat/skin-wallpaper-exclusive` is 26 behind dev / 7 ahead -> a rebase onto the new dev is needed; our old
  `defaultWallpaperSurfaceWithBase` + resolveCssColor memoization in wallpaper.ts conflicts with the upstream #712 rewrite -> during the rebase **adopt the upstream #712 detector and
  drop our WithBase memoization** (upstream is now color-independent and needs no per-element resolve), and **keep** the surfaceObserver / the reconnect / the leading edge.
  `body[wallpaper-active] [data-pane=conversation] transparent` still has to be kept (the #712 height threshold is 90%, and the middle column squeezed by the bottom panel is still <90% and stays unstamped).
- Per the user: do not sync the local optimizations first, the rebase/convergence waits for instructions.

## 10. web-ui 0.2.7 adaptation (the later part of 2026-08-21; the user has updated web-ui to 0.2.7)
- **Upstream 0.2.7 replaced the slider mechanism**: `backgroundBlurCard` / `--dsw-wallpaper-glass-blur` have been superseded by
  `inputCardBlur` / `--dsh-input-card-blur` (the value is written as `Npx`, the consumer must wrap it in
  `blur(var(--dsh-input-card-blur, 10px))`). The decision is to **adopt the upstream variable**, drop the local old slider runtime,
  and have the skin and the patches consume `--dsh-input-card-blur` throughout.
- **The rebase result**: `feat/skin-wallpaper-exclusive` has been rebased onto origin/dev `f26f947e`;
  the old slider runtime commits (backgroundBlurCard / the old SkinCenter / WallpaperPanel blocks) are dropped and **kept**:
  the wallpaper reattach on reconnect, the surfaceObserver re-stamping on navigation, the leading-edge debounce, the skill-explorer semantic attributes,
  and the wallpaper-exclusive skin patches/skin.css.
- **The code cleanup**: WallpaperPanel drops the old `cardBlur` slider and the `background` prop (the
  `inputCardBlur` slider of 0.2.7 is already inside the SkinCenter card); 44 places in patches.css change
  `--dsw-wallpaper-glass-blur` -> `blur(var(--dsh-input-card-blur, 10px))`, with the remaining 1 comment synced;
  the skin.css definition becomes `--dsh-input-card-blur: 10px`.
- **The gates**: typecheck all green; the skin-center tests pass 342 / 2 known local environment flakes
  (the pkg-extract symlink EPERM, the we-routes #817 30s timeout); gallery:check(17), skin-center:check,
  and docs:check are all green.
- **The deployment**: the profile 0.2.7 is synced (the skin-center lib + the skins directory + the skill-explorer lib),
  the count of the old variables in patches.css inside the profile is 0 and skin.css only has `--dsh-input-card-blur`.
- **The todo**: after the host restarts the user accepts it; no PR is pushed before it passes (PR #807 stays closed, the wallpaper domain belongs to Aa728848).


## 11. The slider scheme is scrapped, the fixed frost is used (the later part of 2026-08-21; confirmed by the user)
- **The user's direction**: the composer card function has been unified by web-ui, so all the slider-related features are scrapped; **the slider scheme is not used any more**.
  The other components besides the composer card (bubbles, code blocks, plugin panels, the task board, the skill center, the sidebar background, the bottom panel,
  better-sidebar, the composer popups, the queued card, the ssh chrome and such) are rendered uniformly as **a fixed semi-transparent frosted material**.
- **The confirmed items**: the composer card is handed over entirely to web-ui (the `[data-composer-card]` override rules are removed); the "composer card blur" slider in the backdrop area of the skin center
  **keeps the upstream version**, it only controls the unified web-ui composer card and no longer drives the other surfaces of this skin.
- **The code landing**:
  - `patches.css`: the `[data-composer-card]` rules are deleted; all `blur(var(--dsh-input-card-blur, 10px))`
    become `blur(var(--dsw-wallpaper-glass-blur, 10px))`; the comments are synced to the fixed frost.
  - `skin.css`: `--dsh-input-card-blur: 10px` becomes `--dsw-wallpaper-glass-blur: 10px` (a fixed 10px).
  - The README is synced in English and Chinese: the composer card does not belong to the frost set of this skin, the other surfaces use a fixed frost with no slider driving them.
- **The gates**: to be re-run (skin-center:check / gallery:check / docs:check / the builtin skins related tests) before the deployment.


## 12. The final optimization of the reference skin (the later part of 2026-08-21; the user acceptance feedback)
- **1. The selected highlight of the bottom footer buttons**: `fThDlq_trigger` (check for updates / remote access / connect the phone) has no highlight while the popup is open. The fix: the general transparent sidebar button rule excludes `[class*="trigger"]` and keeps the shell hover/active;
  a new `body:has(.fThDlq_panel[aria-label=...])` open-state highlight (rgba 255 0.14) is added.
- **2. The body display area overlaps the live parameters**: two masking schemes of Summer/Mint were tried, and after the user acceptance the mask was judged wrong, so
  **the composer seat mask is finally removed** (no `::before` is left, the seat's own background is untouched) and the official/web-ui original behavior is kept.
- **3. Filling the gaps following the reference skin**: the overlays (dialog/menu/listbox/popper) get a Summer-style inner highlight, a top highlight gradient and
  a drop shadow; a tooltip frost, a `:focus-visible` focus ring, button/a transitions and reduced-motion are added.
- **The verification**: the webbridge measurement - the button background is `rgba(255,255,255,0.14)` while the check-for-updates popup is open;
  the overlay `background-image`/`box-shadow` take effect; the composer seat has no mask.
- **The gates**: gallery:check(17), skin-center:check, docs:check, css-safety/builtin-skins/wallpaper-panel
  are all green. The profile is synced.


## 13. The built-in default wallpaper whale-art-v2 (the later part of 2026-08-21; the local deployment awaits the screenshot)
- `C:\Users\15266\Desktop\whale-art-v2.png` is added to
  `skins/wallpaper-exclusive/assets/whale-art-v2.png`, and skin.json
  `contributes.backgroundMedia` declares the same image for light/dark + a dark scrim.
- The priority follows the skin-center rules: the WE wallpaper > the user's manual background > the skin manifest default wallpaper;
  so the default wallpaper is only shown when no WE wallpaper is selected.
- The README is synced in English and Chinese to describe the built-in default wallpaper; the gallery/skin-center/docs gates are all green; the profile is deployed.
- The user takes a local screenshot first, then pushes as instructed.


## 14. The light/dark dual theme adaptation (the later part of 2026-08-21; not pushed)
- Following the requirements of the PR template "new skin inclusion": complete light / dark dual-state styles + preview/{light,dark}.png.
- `skin.css` is refactored into two token sets, `:root` light and `body[data-ds-dark-theme]` dark:
  - Light: a white glass fill `rgba(255,255,255,0.42)`, float `0.78`, tooltip `0.9`, dark text/hover/active.
  - Dark: the original dark glass fill `rgba(13,22,39,0.22)`, float `0.62`, tooltip `0.72`, light text/hover/active.
- `patches.css` changes the overlay/tooltip base colors and the hover/active highlights to theme variables
  (`--dsw-wallpaper-glass-float/tooltip/hover/active/...`); the terminal viewport stays dark.
- The light scrim in `skin.json` is lightened (`rgba(7,19,33,0.18/0.12/0.22)`).
- The README is supplemented in English and Chinese with the "light/dark dual theme"; the gallery/skin-center/docs gates are all green; the profile is deployed.
