# Task Handoff: Embedding the "Skin Center" in the DSH Web GUI (client plugin)

> **Completed (2026-08-08, commit 8577428)**: this task has been implemented in full per this document and passed every acceptance item - see the "Completion record" at the end. The content below is kept as the implementation archive and the maintenance reference.
>
> The task prompt for the next agent / a new session. This session has completed the "web Gallery + try-on simulator" stage; this task is the agreed second stage: embedding the skin preview / switching into the real dsh Web GUI.
> Read this file through before starting; where it conflicts with this file, the dsh-customize skill and the actual code of the current checkout are authoritative.

---

## 0. The goal in one sentence

Embed a "Skin Center" in the real dsh Web GUI (127.0.0.1:3080): list the installed skins -> try them on inside the real GUI (load the skin bundle, it takes effect immediately, exiting restores everything completely, light and dark are supported) -> apply (persist the skin switch). Make it a hot-pluggable client plugin, in the style of the existing skins.

## 1. The constraints that have to be respected (do these first)

1. **Load the `dsh-customize` skill first** and operate the dsh checkout per its instructions (this task necessarily changes files / configuration in the checkout).
   In particular: **do not edit the personal staging checkout directly** (`~/.dsh/source/staging-*`); handle it in the safe way the skill describes (a separate clone / worktree, or its own rules).
2. The skin repository (where the source of this task lives): `/Users/zcl/code/dsh-web-ui` (git, private, with all the earlier results committed).
3. The dsh runtime checkout: `~/.dsh/source/current` -> currently pointing at `staging-20260807T131726Z`.
4. Skins are a pure presentation layer (the established convention): they inject no service, emit no cordis events and touch no model request. The skin center is a management plugin, so it may be relaxed to "read-only UI + try-on / apply", but it likewise must not touch the model request.
5. Do not run destructive experiments on the user's `~/.dsh/cordis.patch.yml` (that is the user's personal configuration, and dsh-skin maintains it).
6. On completion, keep the mutual-exclusion convention of "only one skin attached at a time".

## 2. The existing results (reusable assets, all committed)

- **The skin collection** `/Users/zcl/code/dsh-web-ui/packages/skins/<name>/`: qq98 / ths / xp / blue-fantasy, each a hot-pluggable client plugin, containing `skin.json` (id/name/tagline/tags/accent/bodyAttr/package/wiring/preview), `lib/client.js` (the prebuilt bundle) and `preview/{light,dark}.png`.
- **The web Gallery + try-on simulator** `gallery/`: `index.html` (the theme library home), `preview.html` (the simulator - **it already "really executes the skin bundle"**: the shim `window.__ModuleLoader__` captures `exports.apply` and calls it with a minimal ctx `{effect(cb){disposers.push(cb())}}`, so the skin title bar / status bar / styles really render), `official-facade.js` (the official GUI styles plus a redacted DOM snapshot), `manifest.js`/`bundles.js` (generated artifacts).
- **`scripts/dsh-skin`**: the one-command switching CLI. The mechanism (the embedded version has to reuse / refer to it):
  - It maintains a mutually exclusive skin section in `~/.dsh/cordis.patch.yml` (the `# --- dsh-skin managed ---` section):
    the target skin `- insert: { - id: ui-skin-xxx, name: '@deepseek-ai/dsh-client-ui-skin-xxx' }`,
    the other skins `- id: ui-skin-xxx\n  disabled: true`; the configuration watcher hot-reloads, it takes effect within seconds and a page refresh shows it.
  - It maintains the profile node_modules symlink: `~/.dsh/profiles/node_modules/@deepseek-ai/<pkg>` ->
    the skin source directory (qq98/ths/xp/blue-fantasy all point at the repository `packages/skins/<name>`).
    The skin center plugin source is best kept in the repository as well (such as `dsh-web-ui/packages/skins/skin-center/`) and resolved through a symlink, so that the source does not end up inside the checkout.
- **`scripts/export-official-facade` / `gallery-build` / `capture-previews`**: the screenshot and snapshot pipeline (the embedded version can reuse the screenshots).

## 3. Key technical facts (already researched, no need to explore them again)

### How a skin plugin works
- The bundle structure: `lib/client.js` = `window.__ModuleLoader__.load({id, factory})`; when the factory runs it injects CSS (`<style data-plugin-css=...>`, the guard injects only if it is absent), and `exports.apply` is the mount entry point.
- `apply(ctx)` depends only on `ctx.effect(cb, label)` (the callback returns a disposer) - so any place can drive it with a minimal ctx
  (the web simulator has verified this; it works inside the real GUI as well).
- The skin style scope: `body[data-dsh-<name>]`, the dark variant `body[data-ds-dark-theme]` (a body attribute).
- The panel hooks: the `[data-pane='sidebar'|'conversation'|'details']` of the `ui-layout` AppFrame, `#root`,
  the sidebar `:first-child` (the brand area) / `:last-child` (the footer, with the `button[aria-haspopup='dialog']` settings entry).

### How a client plugin is loaded (inside the checkout)
- `packages/client/modules`: the Node side scans the `dsh.client` declarations to assemble the boot manifest -> injects
  `window.__DSH_BOOT__` (entries: id/url/rev/inject/immediately); the browser side is `ClientModuleLoader`
  (`ctx.modules`, with an async `import(specifier)` API; the bundle endpoint is `/plugins/<id>/client.js?rev=<rev>`).
- Wiring in a new client package requires: creating the package under packages/client/ (or a resolvable dependency) + adding the
  `dsh.client` line in `web.cordis.yml`/the patch + the deps in `apps/cli/package.json` + the references in `tsconfig.client.json` + `pnpm install` +
  restarting `dsh web`. See the complete wiring procedure in `packages/skins/qq98/README.md`.
- The precedent for registering a settings page: `packages/client/locale/src/client/index.ts` uses
  `ctx.slots.inject('settings.general.item', () => ctx.slots.register({ name: 'settings.general.item', ... }))`
  to register a settings row (inject gets the actions). The skin center entry can use the same slot, or a more suitable one (the other holes of ui-settings).

### The runtime environment
- The GUI runs at `http://127.0.0.1:3080` (the blue-fantasy skin is currently mounted, and blue-fantasy is ACTIVE in the patch).
- `~/.dsh/cordis.patch.yml` is hot-reloaded by the configuration watcher; the format of the dsh-skin managed section is above.

## 4. The three research items that have to come first (the conclusions decide the implementation; write them into the task record when done)

1. **The feasibility of dynamically loading a non-boot graph entry**: the skin center has to try on a skin that is not wired up, which means loading its bundle at runtime.
   - Path A: `ctx.modules.import(pkg)` - verify whether it works for a package that is "not in the boot manifest but registered / resolvable";
     or first `fetch('/plugins/<id>/client.js')` + a `<script>` injection so that the real loader registers it, then import.
   - Path B (the fallback already verified in the web simulator): directly `eval(bundle text)` and go through the shim path to call `exports.apply(miniCtx)`,
     managing the style tag cleanup yourself. eval is equally feasible inside a real GUI page (window and document are both there), but it has to coexist with the real loader:
     the CSS injection guard of the bundle is based on `style[data-plugin-css]`, so after a try-on the style tags and the DOM injected by the skin have to be removed by hand
     (call dispose). **Note**: if a skin is currently active (wired up through the patch), the try-on has to be mutually exclusive with it:
     try-on = record the current skin first -> unload the current one (if possible) or handle the overlay -> apply the try-on skin -> restore on exit.
   - At least verify that the `apply` of two bundles running one after the other / disposing in the same page does not conflict (qq98 and blue-fantasy).
2. **The (persistence) apply channel**: the browser cannot write `~/.dsh/cordis.patch.yml`. Research whether a host-side channel exists:
   - does the cordis v4 configuration API (`ctx.scope.config` / the configuration hot-reload interface) get exposed by web-runtime;
   - does `apps/cli` / the web host have any config write endpoint (grep the `httpServer` routes and the `config` patch code);
   - if there is no channel: the fallback = the try-on takes effect immediately + the "Apply" button copies the `dsh-skin use <name>` command (consistent with the web Gallery),
     or it copies the patch section for the user to paste. **Do not** modify the web server side to write the configuration (unless the research confirms a clean extension point).
3. **Enumerating the skins**: list the installed skins. The candidates:
   - the built-in registry of the skin center (a static list, consistent with the SKINS of `scripts/dsh-skin`, with pkg/id/dir);
   - or reading the `ui-skin-*` entries of the boot manifest + the manifest the plugin ships itself;
   - the screenshot path is `packages/skins/<name>/preview/{light,dark}.png` (a local file, usable only if the plugin inlines it or it is reachable over HTTP;
     a file:// image referencing the repository path does not work in a GUI page -> prefer the built-in registry plus a description text, the screenshot is optional).

## 5. The recommended implementation (for reference; the research results decide)

- A new package: `@linxin666/dsh-client-ui-skin-center` (id: `ui-skin-center`), with the source in
  `/Users/zcl/code/dsh-web-ui/packages/skins/skin-center/` (containing package.json / the dsh.client declaration / tsdown.config.ts /
  src/client/, plus the prebuilt `lib/client.js`), resolved inside the checkout through a profile symlink (like the dsh-skin mode of qq98).
- The entry: a new "Skins" section / row on the settings page (the settings.general.item slot or a more suitable hole of ui-settings),
  or an entry next to the sidebar footer; clicking it opens the panel.
- The panel content: the skin list (name / tagline / accent color / optional screenshot) -> "Try on" -> the skin takes effect immediately in the real GUI
  (including the chrome such as the title bar / status bar) -> the light / dark switch (body[data-ds-dark-theme]) -> "Exit try-on" restores everything completely
  -> "Apply" persists it (the channel is in research item 2; without a channel it copies the command).
- The try-on implementation details: prefer path A; the shim logic of path B can be referred to directly in the `loadSkin()` of `gallery/preview.html`.
- The styles of the skin center itself also hang on their own body attribute (`body[data-dsh-skin-center]`), they adapt to light and dark,
  and the style is consistent with the official settings page (reuse the tokens, do not break the existing look).
- The relation to the web Gallery: the embedded version is the "try-on" inside the real GUI; the web version stays as it is.

## 6. Acceptance criteria (all of them have to be met to count as done)

- [ ] The plugin is wired per the rules of the dsh-customize skill, and after a `dsh web` restart the settings page shows the "Skins" entry with no console errors.
- [ ] The list shows at least 4 skins (name / tagline / accent color), and the currently active skin is marked.
- [ ] Try-on: the chrome of any skin (title bar / status bar / background) really takes effect inside the real GUI; the light / dark switch works correctly
      (the blue-fantasy background overlay follows along); after exiting the try-on the DOM / styles / title are completely restored (identical to the snapshot from before the try-on).
- [ ] The mutual exclusion with the already active skin is handled correctly: no two sets of title bars during a try-on; after it ends the current skin is back.
- [ ] Apply: it persists through the channel of research item 2 and takes effect after the hot reload; without a channel, the copied command works and the copy says clearly what to do.
- [ ] Regression: the existing skin switching (the dsh-skin CLI), the web Gallery and the official GUI features are unaffected.
- [ ] e2e evidence: playwright drives the full try-on / switch / restore flow against 127.0.0.1:3080 and the screenshots are committed
      (in `packages/skins/skin-center/preview/` or referenced by the README).
- [ ] Delivery: the source + the prebuilt bundle + the README (wiring / build / limitations) + the screenshots; a clear commit message; no commit is pushed without a confirmation.

## 7. The suggested handoff checkpoints (answered in the mid-way report)

1. The conclusions of the three research items (the dynamic loading feasibility / the apply channel / the enumeration method) with the evidence (the code locations, the test output).
2. Whether the minimal try-on prototype works (which skin, the screenshot).
3. The final mutual-exclusion and restore strategy.
4. The remaining work and the risks.

## 8. A quick reference of the relevant paths

- The skin repository: `/Users/zcl/code/dsh-web-ui` (the README holds the complete architecture description)
- The checkout: `~/.dsh/source/current` (do not edit the staging directly; follow the dsh-customize skill)
- The user configuration: `~/.dsh/cordis.patch.yml`, `~/.dsh/profiles/node_modules/@deepseek-ai/`
- The GUI: `http://127.0.0.1:3080` (running)
- The reference implementations: `gallery/preview.html` (the simulator loadSkin), `scripts/dsh-skin` (the patch format),
  `packages/skins/qq98/` (the plugin template), `packages/client/locale` (the settings slot precedent),
  `packages/client/modules` (the client module system)

---

## Completion record (2026-08-08, commit 8577428)

**The conclusions of the three research items**:

1. **Dynamic loading**: the bundle endpoint of a non-boot skin returns 404 (`clientModuleHost` only serves the enabled entries).
   The **real-loader version** of path B was adopted: `;(0, eval)(bundle)` registers into the page's own
   `window.__ModuleLoader__`, `window.__DSH_MODULES__.import(package)` materializes it (the CSS is injected automatically),
   `surface.apply(miniCtx)` mounts it; the bundle text is embedded in the skin center's own client bundle
   (`scripts/skin-center-bundles` generates `packages/skins/skin-center/src/client/generated/skins.ts`).
2. **Apply persistence**: there is no clean channel - the settings API only covers the registered namespaces (not the loader configuration), the apiProxy
   is fixed and there is no configuration write endpoint; per the convention it degrades to an "Apply" button that copies the `dsh-skin use <name>` command (with en/zh copy).
3. **Skin enumeration**: the embedded registry (the skin.json contract) + the activation detection reading `window.__DSH_BOOT__.entries` (the enabled entries only).

**The implementation**: `packages/skins/skin-center/` (`@linxin666/dsh-client-ui-skin-center`, id `ui-skin-center`) -
the plugin's configuration page Web UI plugin group (the `web-ui.plugin.item` slot, declared by the group card of `packages/dsh-web-ui-settings`)
registers the skin center card; the try-on engine `try-on.ts` takes back the visual write surface of the active skin per the recipe
(the body attributes / the inline background styles / the direct body children chrome / the neutralized CSS of the xp footer taskbar), and after the exit the snapshot
is restored as it was; a neutralization observer prevents the blue-fantasy ghost background from being written back. The wiring: a profile symlink +
an independent `# --- dsh-web-ui skin center ---` section in `cordis.patch.yml` (outside the dsh-skin managed section,
and a regression verified that a rewrite does not break it). From 2026-08-12 the entry moved from a first-level settings section (`settings.section`) into the
Web UI plugin group card, in the same slot as task-board / pet / live-stats, and the skin center no longer occupies the first-level settings navigation.

**The acceptance**: all met - the settings page entry, a list of at least 4 skins + the Active marker, the try-on of qq98/xp/ths really taking effect
(pixel sampling verified: qq98 #4981c6/#28558e, ths #e10011, the xp gradient top), light / dark, a complete restore on exit,
two-way mutual exclusion (qq98 tried on with blue-fantasy active / ths tried on with qq98 active), no leaks (in the end only blue-fantasy +
the skin center's own style tags), and the dsh-skin CLI and the web Gallery regressions pass. The e2e screenshots
`docs/e2e/skin-center/` (12 of them) are committed.

**The maintenance notes**: after a change to a skin bundle / its metadata, rerun `node scripts/skin-center-bundles` and rebuild the lib in the checkout worktree per
`packages/skins/skin-center/README.md`.
**The design revision (2026-08-12, the deferred review item landed)**: the try-on loading became **on-demand + eval-free** -
`generated/skins.ts` keeps only the metadata (it no longer embeds the ~700KB bundle text), and the host adds a
`/api/skin-center/bundle/<id>` route that serves `lib/client.js` on demand (a same-origin script tag, the same mechanism as the kernel's
defaultLoadBundle); `try-on.ts` no longer does `(0, eval)` and instead registers via a script and materializes through
`__DSH_MODULES__.import`. The cold start no longer parses an embedded base64; the generated file holds no absolute path of the build machine;
the CSP does not need `unsafe-eval`.
