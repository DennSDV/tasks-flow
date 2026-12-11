# wallpaper-exclusive Development Notes (2026-08-20)

## 0. Background and goal

- The skin center (PR #782) is working on "a unified background scene + frosted input cards"; the wallpaper module (wallpaper.ts) renders the WE video independently.
- issue #805 diagnosis: the composer seat `::before` frosting that Summer Liquid Glass brings with it blurs the wallpaper -> the decision is **not to adapt per skin**, and instead to add a skin aimed specifically at the wallpaper scene, **wallpaper-exclusive** (PR #807).
- wallpaper-exclusive design: the official default base plus liquid glass on the left and right sidebars, the input cards, the bubbles and the code blocks; the wallpaper comes first and the skin does not paint its own background.

## 1. Current implementation state (deployed locally, not pushed)

### 1.1 Skin center (branch of PR #782)
- The background media is repainted onto the decoration layer (the #732 fix); the skin background blur takes effect under Chromium.
- Shared scene markers `data-dsh-backdrop-active` / `data-dsh-conversation-content` (backdrop-scene.ts).
- **The card background blur slider** `backgroundBlurCard` (0-20, default 10):
  - Location: Settings -> Skin Center -> under "Wallpaper blur" in the Wallpaper section (moved out of the background section).
  - Writes the inline CSS variables `--dsw-wallpaper-glass-blur` / `--dsw-wallpaper-glass-fill` into the root/body.
  - Because the skin pipeline scopes `:root` into `html[data-dsh-skin=...]` and `html[data-dsh-skin=...] body`, the slider must **write inline to both the documentElement and the body** for the body's declaration to be covered.
  - The old "10px placeholder frosting on the input card" rule in the shared neutralizer has been **deleted** (it used `!important` with higher specificity, so it would beat the skin and disable the slider).
- Wallpaper auto-load fix: `preload=auto` plus a `play()` retry after mount (a large file with the moov atom at the end can still stream).

### 1.2 The wallpaper-exclusive skin (branch of PR #807)
- The glass objects (the slider drives `--dsw-wallpaper-glass-blur` uniformly):
  1. The input card `[data-composer-card]`
  2. The user bubble `[data-chat-anchor-key] [class*="bubble"]` (not the whole row)
  3. The code block `[class*="md-code-block"]`
  4. The inline code `code`
  5. The settings surface and cards `[data-dsh-surface="settings"]` (remapping `--dsw-alias-bg-layer-*` inside the scope)
  6. The generic overlays `[role="dialog"] / [role="menu"] / [role="listbox"] / [data-radix-popper-content-wrapper]`
  7. The new glass in the sidebars: the composer "+" button `button[class*="add"]`, the exit button in the bottom right `button[class*="triggerFloating"]`
  8. **The task list (a new requirement)**: the task cards / list rows and the column containers inside the board (task-board) turn to glass along with the slider variable - the semantic anchors `data-dsh-plugin="task-board"` plus `data-dsh-part` (column/cards/card) plus the card class-name suffix.
- Sidebar fill: `[data-slot="sidebar"] button` is transparent by default (fixing the "carries its own selection effect"), and a hover / aria-selected state gets a light tint; the entry text is unified to `--dsw-alias-label-primary` (fixing the task-board / SSH color difference - to be re-checked).
- The conversation area enforces neither a solid surface nor glass (keeping the global design of PR #782).
- **The popups triggered by the composer's "+" and "/" (a new requirement)**: they must join the same `--dsw-wallpaper-glass-blur` slider set. The decision: **do not rely on webbridge to fetch the DOM from the live host**, and instead add explicit glass rules directly (semantic anchors plus a stable class-name suffix as the fallback), sitting alongside and sharing the same slider variable with the generic overlay group `[role="menu"]/[role="listbox"]/[data-radix-popper-content-wrapper]`; whether they are hit is left to the user's acceptance pass to fill in (a miss means one more selector next time).

## 2. Key mechanisms and pitfalls (remember these)

- The skin `:root` tokens are scoped by the pipeline into `html[data-dsh-skin=...]` and `html[data-dsh-skin=...] body`; therefore the CSS variables have to be written at a higher priority (inline on the body + the documentElement).
- The patches.css selectors all get the `html[data-dsh-skin=...] ` prefix; when writing a selector, **do not** carry `html[data-dsh-skin=...]` yourself (it would become a doubly nested descendant and never match).
- Semantic anchors come first (`data-slot` / `data-dsh-part` / `data-dsh-plugin` / `data-composer-card` / `data-chat-anchor-key`); hashed class names with a stable suffix (`[class*=...]`) trigger a validate warning, which is acceptable.

## 3. Top priority task: fix "the wallpaper still disappears when switching conversations"

### 3.1 Symptoms and key evidence
- The wallpaper disappears after switching conversations / creating a session.
- **Key addition**: after clicking into the skin center in the settings, the vanished wallpaper reloads quickly - which means the wallpaper layer object is still there (the `applied` / media reference is alive) and only navigation detached it from the body subtree; opening the skin center triggers `WallpaperPanel.load() -> wallpaper.sync() -> render()`, which mounts the layer back.

### 3.2 Root cause located
1. **Primary cause: `ensureLayers()` only accepts `mediaLayer === null`**. After navigation removes the direct body child (the wallpaper layer), the reference is non-null but `!isConnected`, so `render()` takes the `ensureLayers()` path that skips the mount -> the layer never returns to the body.
   - Already changed: the creation guard is now **connection-aware** (`=== null || !isConnected` triggers remove + rebuild + append).
2. **Secondary cause: `markSurfaces()` tags `data-dsh-wallpaper-surface` only once, at render time**. After navigation rebuilds the full-screen surfaces inside `#root`, the new surfaces are untagged, and their opaque background covers the wallpaper layer at negative z-index.
3. Combined: rebuilding the layer -> `mediaKey` undefined -> the video is rebuilt -> without a gesture the autoplay is blocked -> the first frame is blank.

### 3.3 Fix directions (by priority)
- [x] Connection-aware rebuild in `ensureLayers` (implemented).
- [ ] Attach a debounced `subtree` MutationObserver on `#root`, rerun `untagSurfaces() + markSurfaces()` after navigation, and clean up the stale entries in `taggedSurfaces` where `!isConnected`.
- [ ] Reuse the layer element as much as possible to avoid rebuilding the video (in the connection-aware path, if the reference is still there, `body.appendChild` it back instead of creating a new one; if the mediaKey is unchanged, the video is not rebuilt).
- [ ] After deploying the new client you **must restart `dsh web`** (only then does the host `lib/index.js` load the `backgroundBlurCard` schema; otherwise the slider value is not read and the fix does not take effect).

## 4. Follow-up tasks (by priority)

### 4.1 Side cards + the bottom panel, brought into the slider-controlled set
- Current state: the sidebar background opacity token is already semi-transparent; to add: the glass of the various cards inside the sidebar (search, footer, workspace / session rows) and of the bottom panel (dock / composer dock), all unified under the `--dsw-wallpaper-glass-blur` drive.
- Reference the tiered sidebar coverage of maid-atelier (pane/logo/newSession/footer/settings/search/workspace rows/session rows/rail round buttons).

### 4.2 Task board and skill center rendering
- The task board `[data-dsh-plugin="task-board"]` and the skill center (skill-explorer) are like ssh: give them an explicit glass background + blur so the wallpaper shows through; confirm their inner card tokens.
- **The task list joins the slider set (a new requirement)**: the task cards / list rows inside the board (TaskCard and the column containers `[data-dsh-part="column"]` / the cards area) must change together with `--dsw-wallpaper-glass-blur`; the approach is the same as 4.1 - a subagent enumerates the card DOM anchors and the opaque white backgrounds, and the main agent writes the explicit glass rules (semantic anchors first, class-name suffix as the fallback).

### 4.3 Re-check of the button color difference in the task board / SSH
- The previous version unified the text color (`[data-slot="sidebar"] [class*="entry"]`), but the user reported **that a difference still remains**: the icon color / border / hover state of the entry has to be checked for unification too.

### 4.4 To be added (point 5)
- Folded into this plan once the user adds it.

### 4.5 The "+" / "/" composer popups join the slider set (a new requirement)
- Goal: the menu opened by the composer's "+" button and the command / tool picker triggered by typing "/" share `--dsw-wallpaper-glass-blur` / `--dsw-wallpaper-glass-fill` with the input cards, the bubbles and the rest, and change together with the slider.
- Steps (**no webbridge; the miss / hit check is left to the user's acceptance pass**):
  1. Append an explicit glass rule for each of the "+" popup and the "/" picker: semantic anchors first (the radix popper wrapper / `data-*`), falling back to stable class-name suffixes (such as the popup content container and the tool item rows), all going through the slider variable.
  2. Keep the generic overlay group and do not delete it (the two together guarantee a hit: the generic group covers the role / popper fallback, the explicit rules cover the concrete popups).
  3. While at it, turn the opaque white backgrounds of the inner cards of the popups (such as the icon+label row of a "/" tool item) into transparent ones, to avoid "glass on the outside, still blurry on the inside".
  4. During acceptance the user should focus on whether these two popups change with the slider; for a surface that is not hit, filling in one more selector is enough.
- Note: avoid stacking too much `!important`; the explicit rules and the generic group carry the same value, so their overlap makes no difference.

## 5. Acceptance / deployment checklist

1. The main agent's gates: `pnpm typecheck`, `pnpm --filter @linxin666/dsh-client-ui-skin-center test`, `pnpm docs:check`, `node scripts/dsh-skin validate packages/.../wallpaper-exclusive`, `pnpm skin-center:check`, `pnpm gallery:check`.
2. Code review: after the main agent produces the output, dispatch a **child Claude (Claude Code) agent** for the code review, and deliver only once the issues are cleared.
3. User acceptance (**without webbridge**): the user restarts `dsh web` and eyeballs the following checklist -
   - Settings -> Skin Center -> drag the "Card background blur" in the Wallpaper section -> the input cards, bubbles, code blocks and settings cards change together;
   - **the menu opened by the composer's "+" and the menu / tool picker opened by "/" blur along with it** (a miss means filling in a selector);
   - the wallpaper no longer disappears when switching conversations or creating a session;
   - no button color difference in the task board / SSH (the task-board / ssh / skill-explorer sidebar entries have the same label and icon color);
   - the task board as a whole and **the task list (columns / task cards) turn to glass along with the slider**;
   - the skill center (skill-explorer) panel and skill rows are glass, and the active tab keeps its glass background;
   - the sidebar, the bottom panel (the composer dock chip), the task board and the skill center render completely.

## 6. List of local changes (not committed / not pushed)

- Branch of PR #782 (fix/skin-backdrop-layer-dev):
  - The card blur slider `backgroundBlurCard` (the field + the UI moved into the WallpaperPanel) + the variables written to html+body (earlier);
  - The wallpaper (#805, wrapped up here):
    - preload=auto + a play retry after mount (1e80535a already committed);
    - Connection-aware **re-attaching instead of rebuilding**: when the mediaLayer/scrim is disconnected, `body.appendChild` mounts it back, keeping the video and the mediaKey and not restarting playback; if the video is paused after a disconnect, one play() is added;
    - `surfaceObserver` (body childList+subtree, mounted while the wallpaper is active): after navigation rebuilds #root, rAF + a 150ms trailing debounce -> untag + retag; without rAF in jsdom it runs synchronously; the debounce window `surfaceTrailMs` is configurable (default 150, the tests pass 0);
    - `markSurfaces` resolves `--dsw-alias-bg-base` only once per scan (dropping the per-element probe div overhead);
    - 2 more tests (re-attach without a rebuild, retag after a #root rebuild); `wallpaper-panel.spec` gains a background stub (a leftover of the slider migration).
- Branch of PR #807 (feat/skin-wallpaper-exclusive):
  - **`skin.json` added** (it was missing from the v2 manifest) + `preview/light.png` + `preview/dark.png`; the gallery manifest is regenerated (17 skins) -> gallery:check is green;
  - patches.css: the plugin panel group / the aionui overlays change from the hardcoded `blur(12/14px)` to the slider variable; **the task list** (the task-board columns / cards `[data-dsh-part="column"]/["card"]`) turns to glass; the git-graph composer chip turns to glass; the skill-explorer cards / rows turn to glass and the head / tab-bar / tab become transparent, with the active tab keeping its glass background (data-active); the composer's "+" and "/" popups get explicit rules plus the generic group on top; the sidebar entry `[data-dsh-part="sidebar-entry"]` unifies the label / icon color.
- skill-explorer gains the semantic attributes: the panel-mount container `data-dsh-plugin="skill-explorer"`; SkillPanel `data-dsh-part` (card/head/tab-bar/tab/skill-row) and the active tab `aria-selected`/`data-active`; the sidebar entry passes `plugin:'skill-explorer'` (it was missing, so the entry had no plugin / part); the contract table gains that plugin id and 5 parts, and the part / plugin group counts are corrected to 31 rows / 10.
- Gates: typecheck / docs:check / skin-center:check / gallery:check / dsh-skin validate all green; the skin-center tests are green except `pkg-extract` (a Windows temp directory symlink EPERM, an environment flake that the Linux CI is not affected by); the skill-explorer tests are all green.
- Deployed to the profile (web): the skin-center lib (client.js 138762 / index.js 271757) + the whole skins/contracts package synced; the skill-explorer lib (client.js 39942). **Awaiting the user's `dsh web` restart for acceptance**.
- Deferred items (untouched, they belong later): the pet's hardcoded rgba glass at the code layer (`.panel`/`.summon`/`.bubble*`) joins the slider (the product has to fix the opacity); whether the remote-web-ui / desktop-launcher solid modals turn to glass (the former's role=dialog is already covered by the generic group); the plugin-manager rows (the ones inside settings are already covered by the token remap of `[data-dsh-surface="settings"]`, only a re-check is needed).
- `agent.md` is untracked (the subagent identity / rules).

## 7. Division of labor and subagent suitability analysis

### 7.1 Principles
- **Design / code: the main agent** (the design requirements, the slider drive, the CSS pipeline pitfalls and the PR commits are all controlled by the main agent).
- **Subagents: parallel read-only chores**; they do not enter the tools schema, do not touch the network / Bash, and only do read-only enumeration inside the repository, diffs, structural mapping and list production; the output goes to the main agent for the decision.
- **Code review: a child Claude (Claude Code) agent.** After the main agent completes a deliverable change, it dispatches Claude Code for the review (covering the slider variable written to both ends, the CSS pipeline scoping, the patches.css selectors not carrying the skin prefix themselves, the use of `!important`, and the wallpaper connection awareness / observer lifecycle), and reports to the user for acceptance once the issues are cleared.
- **Acceptance belongs to the user**: no webbridge live verification is enabled throughout; the main agent only guarantees that the gates and the static self-checks pass, and the visual / interaction acceptance is the user's eyeball pass after restarting `dsh web`, following the checklist in section 5, with a missed surface filled in with a selector.

### 7.2 Suitability verdict per task
| Task | Suitable for a subagent | Reason and split |
| --- | --- | --- |
| Finishing the first fix, "the wallpaper disappears" (the markSurfaces #root subtree observer + the taggedSurfaces cleanup) | no | it is code implementation and is coupled to the connection awareness / layer reuse; the main agent has to write and test it |
| 4.5 the "+" / "/" popup rules | no (the main agent writes them directly) | no more live DOM fetching: the main agent writes the explicit rules directly + keeps the generic group layered on top; the hit check falls back to the user's acceptance fill-in |
| 4.1 the list of the side cards + the bottom panel glass coverage | yes (subagent enumerates -> main agent writes the CSS) | subagent: list the DOM anchors of the card containers inside the sidebar one by one (search / footer / workspace rows / session rows), of the bottom dock / panels, the existing tokens and the opaque white background blockers, and output a coverage matrix; the main agent writes patches.css from the matrix |
| 4.2 task board + skill center rendering | yes (subagent enumerates -> main agent writes the CSS) | subagent: the semantic attributes and the layer-by-layer tokens of the root containers / cards / tracks / entries of task-board and skill-explorer, and which layers have an opaque white background that has to be made transparent; the output is a coverage list isomorphic to 4.1 |
| 4.3 the re-check of the task-board / SSH button color difference | partly | the static part (subagent): diff the source of the icon color / border / hover / aria state styles of the two sidebar entries; the dynamic part (main agent): webbridge live screenshots to compare visually |
| the acceptance linkage matrix (the slider -> the list of surfaces, checked item by item) | yes | the subagent prepares a "slider variable -> selector -> surface" check table from skin.css/patches.css and the wallpaper module, for the user to go through item by item during acceptance |
| code review | yes | a child Claude (Claude Code) agent reviews the deliverable change (the two-sided slider write, the CSS pipeline scoping, the selectors not carrying the skin prefix, `!important`, the wallpaper layer lifecycle), and delivery happens once it is cleared |
| documentation maintenance (this file) | no | the main agent maintains it; the subagents only feed it material |
| user acceptance | - | no webbridge; the user restarts `dsh web` and eyeballs it following section 5, and fills in a selector for a missed surface |

### 7.3 Recommended parallel batches
1. First batch (subagents read-only, mutually independent): a) the 4.1 sidebar + bottom panel coverage list; b) the 4.2 task-board + skill-explorer coverage list; c) the 4.3 sidebar entry style diff; d) the slider linkage check table.
2. After the main agent has the four lists: write patches.css (sidebar / bottom / board / skill center) + add the explicit rules for the "+" / "/" popups + the wallpaper wrap-up code.
3. Once the gate self-test passes, dispatch a **child Claude (Claude Code) agent** for the code review and clear the issues.
4. Hand it to the user to restart `dsh web` for acceptance (no webbridge); fill in a selector for a missed surface.
