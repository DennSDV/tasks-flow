# Architecture Design Diagram (architecture)

This document presents the overall structure and runtime relationships of dsh-web through architecture diagrams, serving as a cross-package tour. The owning document for each fact stays unchanged: repository rules are in the root [AGENTS.md](../AGENTS.md), package-level rules are in [packages/AGENTS.md](../packages/AGENTS.md), documentation standards are in [AGENTS.md](AGENTS.md), the development workflow is in [development.md](development.md), and adding a new plugin to the bundle is in [plugins.md](plugins.md).

dsh-web is the plugin monorepo of DeepSeek Harness Web; skins exist as pure asset packs of the Skin Center plugin and are distributed through the Workshop. Plugin packages are mounted into the dsh web host only through `cordis.patch.yml` and profiles; types come only from the official `@deepseek-ai/*` NPM SDK (resolved from node_modules), with no dependency on any DSH source checkout.

## Full-Picture Overview

The host process mounts the host half of each plugin according to the patch rows of the profile; the browser GUI loads the browser half of each plugin through the `window.__ModuleLoader__` module table; the two sides communicate over the host's loopback HTTP. The market site is deployed independently on Cloudflare, and between plugins and site there is only HTTPS manifest reading and Turnstile-gated anonymous writes.

```mermaid
flowchart TB
    subgraph hostbox["dsh web host process (Node)"]
        PROFILE["web profile: plugin rows and node_modules"] --> LOADER["cordis loader: mounts plugins by patch row"]
        LOADER --> HOST["host half of each plugin: loopback HTTP routes, settings namespaces, agent announcements"]
    end
    subgraph guibox["Web GUI (browser)"]
        ML["window.__ModuleLoader__ module table"] --> CLIENT["browser half bundle of each plugin"]
        CLIENT --> UI["official slot UI: sidebar, settings page, chat area"]
    end
    subgraph cloud["Cloudflare"]
        WORKER["dsh-market.com Worker: static site and anonymous likes (Turnstile-gated, D1)"]
    end
    HOME["$DSH_HOME: skins, pets, agent-presets, .agent-presets"]
    CLIENT -- "loopback HTTP API" --> HOST
    HOST --> HOME
    CLIENT -- "market manifest and likes (HTTPS)" --> WORKER
```

## Repository Directory Layers

```text
dsh-web/
├── packages/            # plugin monorepo: feature plugins and the aggregate package dsh-web-all (skins/pets/community index/preset center have moved out into satellite repos)
│   └── <name>/          # standalone cordis bundle package (host + client halves)
├── satellites/          # 4 satellite repository git submodules (dsh-skins, dsh-pet, dsh-community-plugins, dsh-presets)
├── shared/              # cross-package source of truth: build preset, platform module table, host and client runtime modules
├── scripts/             # repository maintenance tools (aggregate, sync-shared, market-build, verify-docs, etc.)
├── market/              # dsh-market.com: src static site sources, shell try-on shell, dist committed artifacts, worker edge API
└── docs/                # long-lived docs, release notes and archives
```

## Anatomy of a Plugin Package

Each package is a standalone cordis bundle: `package.json`'s `dsh.bundle.patch` points to the package's `cordis.patch.yml` (the official bundle manifest, which `dsh plugin` depends on for identification and mounting); `dsh.client` declares the modules the browser half needs to inject (`inject`) and `platform: "web"`; `dsh.engines.dsh` declares the minimum host version. Sources are organized into host / client / core zones, with the rules in [packages/AGENTS.md](../packages/AGENTS.md).

```mermaid
flowchart LR
    subgraph pkg["a single plugin package"]
        MANIFEST["package.json: dsh.bundle.patch, dsh.client, dsh.engines.dsh"] --> PATCH["cordis.patch.yml: insert rows"]
        PATCH --> HOST["src/index.ts: host half (Node)"]
        CLIENT["src/client/: browser half (Web GUI)"]
        CORE["src/core/: pure logic shared by both halves"]
        CORE --> HOST
        CORE --> CLIENT
    end
    HOST -- "register loopback routes, settings namespaces, agent announcements" --> HOSTSVC["host services"]
    CLIENT -- "__ModuleLoader__.load injection" --> SLOTS["official slots: settings.section, sidebar, dsh-workshop.panel, etc."]
```

## Browser-Half Build and Module Injection

The build always goes through the [shared/tsdown.client.ts](../shared/tsdown.client.ts) preset and produces a closure-factory bundle: at runtime `window.__ModuleLoader__.load` injects into the GUI; externals are not bundled and are resolved by requiring the host-injected module table. The platform module table [shared/web-platform.ts](../shared/web-platform.ts) freezes the members such as react, cordis and `dsh-client-ui-*`; seeding, bundling externals and the Vite alias share the same manifest. CSS Modules are compiled by lightningcss and inlined into the bundle. The browser-side purity gate: `@deepseek-ai/*` may only be imported type-only, value imports are limited to members of the platform seed table, and cross-plugin cooperation goes through cordis services or slots.

```mermaid
flowchart LR
    SRC["plugin TypeScript sources"] --> TSDOWN["shared/tsdown.client.ts unified preset"]
    PLATFORM["shared/web-platform.ts platform module table"] -- "externals manifest" --> TSDOWN
    TSDOWN -- "closure factory output + lightningcss inlined CSS" --> BUNDLE["lib/client.js"]
    BUNDLE -- "runtime window.__ModuleLoader__.load" --> GUI["Web GUI module table"]
```

## Aggregate Package Mount Chain

[dsh-web-all](../packages/dsh-web-all/aggregate.yml) is the carrier package that installs the whole family with one action: `aggregate.yml` lists `patchFrom`, `deps`, external rows and rows disabled by default, and [scripts/aggregate.mjs](../scripts/aggregate.mjs) generates the aggregate `cordis.patch.yml` (sub-plugin row ids get a uniform `web-ui-` prefix so they coexist with standalone package installs) plus `workspace:*` dependencies; do not hand-edit the generated files, `aggregate:check` prevents drift. The profile side needs a hoisted layout so the loader can resolve sub-packages from the top level; local development uses [scripts/link-profile.mjs](../scripts/link-profile.mjs) to link the build output into the profile's `@linxin666` namespace. The host half uses `mount-once` against double registration: loading the same plugin from two sources registers it only once.

Row ids live in the loader's global id space: only one plugin is mounted per id, the later one wins and that raises no error, and the official bundles (`@deepseek-ai/dsh-base`, `dsh-web-app` and the like) already occupy a batch of those ids, so a standalone package must not reuse them — an overlap silently drops the official row together with its host UI (upstream issue #1794). A row's `name` is exactly the package name, because the official `dsh-client-modules` attaches the browser half to the row whose descriptor equals the package name (an aggregate family row's child path `name` mounts the host half only). When a standalone row is renamed, the aggregate row id and the family child path do not follow along: the aggregate manifest's `familyIds:` mapping decouples them. The official row id roster snapshot and the state of that package are pinned by [packages/dsh-plugin-manager/tests/bundle-row-id.spec.ts](../packages/dsh-plugin-manager/tests/bundle-row-id.spec.ts), whose head is refreshed when the SDK cohort is upgraded.

```mermaid
flowchart LR
    A["aggregate.yml: patchFrom, deps, rows, inactive"] -- "node scripts/aggregate.mjs generates" --> B["dsh-web-all: cordis.patch.yml + package.json"]
    B -- "dsh plugin --profile web add link" --> C["web profile (hoisted layout)"]
    C -- "web-ui-* rows mounted one by one" --> D["18 in-repo family sub-packages + self + 4 external rows from satellite repos"]
    E["mount-once against double registration: two sources register once"] -.-> D
    F["inactive: ssh, skill-explorer disabled by default"] -.-> D
```

## Settings Page Slot System

The family entries of the settings page have two levels: dsh-web-settings registers "Web Extensions" as a top-level `settings.section` with the stable id `web-ui-plugins`, and declares the keyed/root child slot `web-ui.extension`. The parent publishes the `webUiExtensions` service; content plugins submit their key, order, label and component through `registerPage`, and the parent dynamically generates the TABs in that order, mounts the current page and owns the lifecycle; Web plugins, skins, pets, the Workshop and usage statistics are only the five default registered pages and do not form a fixed enumeration. When installed standalone or when the parent is absent, the shared adapter keeps each plugin's original top-level `settings.section` entry and migrates it between the two seats as service availability changes. Family cards inside the Web plugins TAB still go through `web-ui.plugin.item`, the Workshop's asset panels still go through `dsh-workshop.panel` (the Presets panel is injected by dsh-preset-center), and the statistics summary card calls `webUiExtensions.open('dsh-usage')` to select the TAB first and then open the parent. The host side registers namespaces with `installSettingsSection`, the browser side reads and writes with `webUiSettings.bind`; the official plugin management page uses the `plugins.bundle.config` slot for a plugin's own configuration (dispatched by bundle package name, rendered on that bundle's page), and the old `settings.plugin.item` slot has not existed since alpha.2.

```mermaid
flowchart TB
    S["Web settings page"] --> G["settings.section: Web Extensions (id web-ui-plugins)"]
    G -- "webUiExtensions.registerPage → web-ui.extension keyed child slot" --> E["TABs of registered pages, generated dynamically by order"]
    E -- "web-ui.plugin.item child slot" --> C["plugin cards such as tasks-flow, liangshen, ssh"]
    E -- "dsh-workshop.panel child slot" --> F["asset panels for skins, pets, plugins, presets"]
    F -- "dsh-preset-center injects" --> F1["Presets panel"]
    S --> O["plugins.bundle.config: official bundle config card (plugin management page)"]
```

## Skin System

Skins are pure asset directories: the source of truth lives in the standalone repo [dsh-skins](https://github.com/zhu1090093659/dsh-skins) under `skins/` (66 built-in skins; this repo pins the commit to read via the gitlink of the submodule `satellites/dsh-skins`), and the npm package `files` allowlist ships only the default skin blue-fantasy, the rest being installed on demand by the Workshop into `$DSH_HOME/skins/<id>/` (the same id shadows the built-in one). The skin-repo dual-source discovery performs a fail-closed v2 manifest check; styles pass through the `transformSkinCss` safety pipeline, which forces the scope onto `html[data-dsh-skin]` and filters by allowlist, and that pipeline runs in a short-lived worker process forked by the host (one worker per request; the response is written only after it exits), so the host process never loads lightningcss and never maps its native addon (dsh-skins issue #98); enabling is mutually exclusive and managed by the `dsh-skin use` client's atomic switch, without touching `cordis.patch.yml`. Only plugins that emit semantic attributes (`data-dsh-plugin` / `data-dsh-part`) promise complete reskin coverage; the contract is in [semantic-attrs-v1.md](https://github.com/zhu1090093659/dsh-skins/blob/main/contracts/semantic-attrs-v1.md).

Plugin styles use CSS Modules (`*.module.css`), which the build compiles into the bundle with lightningcss, and no UI framework style library is introduced. A primary button fill uses the primary button trio (`--dsw-alias-button-primary-fill`, `--dsw-alias-button-primary-hover`, `--dsw-alias-label-primary-foreground`, in a light and a dark group); `--dsw-alias-brand-primary` is not a fill color, because under the official theme it carries the same value as the foreground and produces black-on-black or white-on-white. The contract is in [primary-action-tokens-v1.md](https://github.com/zhu1090093659/dsh-skins/blob/main/contracts/primary-action-tokens-v1.md) in the standalone dsh-skins repo.

```mermaid
flowchart LR
    B["built-in: 66 skin directories under skins/ of the standalone dsh-skins repo (pinned by gitlink)"] --> R["skin-repo dual-source discovery: fail-closed v2 manifest check"]
    U["$DSH_HOME/skins/: installed on demand by the Workshop, same id shadows built-in"] --> R
    R -- "transformSkinCss: scoping + allowlist" --> CSS["styles scoped to html data-dsh-skin"]
    CSS --> SW["atomic runtime switch without refresh (dsh-skin use mutual exclusion)"]
    N["npm package files allowlist ships only blue-fantasy"] -.-> B
```

## Workshop and Market Site

The source of truth for market content is split apart along with the family: four standalone repos are mounted as git submodules under `satellites/`, and each gitlink is the commit the market reads; [market-inputs.lock.json](../market-inputs.lock.json) records which submodule carries which input and its content directory, and [scripts/market-fetch-inputs.mjs](../scripts/market-fetch-inputs.mjs) materializes that commit's content directory into `.market-inputs/` (copied in place when the submodule checkout sits at that commit, otherwise the tarball of that commit is downloaded; no history is needed, only the content directory); the plugin index `community.json` and the skin style safety pipeline `transformSkinCss` are resolved from the aggregate package's dependency tree — the pipeline is taken from that package's `@linxin666/dsh-client-ui-skin-center/css-safety` subpath (the package root no longer carries lightningcss), and older published packages fall back to the package root export; presets come from dsh-presets' `presets/`, and the editor picks from `market/editor-picks.json` (a manually maintained list of skin / pet / plugin references, each validated as resolvable at build time). [scripts/market-build](../scripts/market-build) derives `market/dist` (`manifest/{skins,pets,plugins,presets,editor-picks}.json`, previews and try-on assets; the artifacts are committed into the repo and `market:check` verifies consistency). The try-on shell comes from the build output of `market/shell`, copied into `dist/tryon/`. Deployment goes through [scripts/deploy-market](../scripts/deploy-market): first pull the content inputs and run `market-build --check`, then apply the D1 migrations with cf and deploy the [Worker](../market/worker/cloudflare.config.ts) (ASSETS binds dist, the Turnstile secret guards it); when a push to dev touches market-related paths, [deploy-market.yml](../.github/workflows/deploy-market.yml) publishes automatically, and whole-site asset verification checks, per manifest, that the deployed version can serve bytes identical to the committed files for every path through its ASSETS binding (`POST /api/asset-attest`, gated by a shared secret, fail closed when it is unconfigured or the secret does not match), executed on demand by the maintainer on a network the policy allows and not part of the deployment lane. Anonymous likes must stay Turnstile-gated and be written through a single D1 batch. The market API trust boundary: a client-asserted header (for example `x-dsh-market-client`) is not a trust boundary, and the Worker never treats one as proof of identity.

```mermaid
flowchart LR
    subgraph srcs["content sources of truth"]
        L["submodule gitlinks: pinned commits of dsh-skins / dsh-pet / dsh-community-plugins / dsh-presets"]
        S1["dsh-skins repo: skin.json of each skin in the skins directory"]
        S2["dsh-pet repo: pet.json of each pet in the assets directory"]
        S3["@linxin666/dsh-client-ui-community-plugins: community.json (published package)"]
        S4["dsh-presets repo: presets directory"]
        S5["market/editor-picks.json: fixed editor picks list"]
    end
    L -- "node scripts/market-fetch-inputs.mjs materializes the content directory from that commit" --> FETCH[".market-inputs/"]
    S1 -.-> FETCH
    S2 -.-> FETCH
    S4 -.-> FETCH
    FETCH --> MB["node scripts/market-build"]
    S3 --> MB
    S5 --> MB
    SHELL["market/shell build: browser try-on shell"] --> DIST["market/dist (committed artifact)"]
    MB --> DIST
    DIST -- "node scripts/deploy-market: cf deploy + D1 migrations" --> W["Cloudflare Worker: ASSETS, D1, Turnstile, scheduled tasks"]
    W -- "node scripts/market-verify-assets.mjs verifies each asset" --> VERIFY["post-deployment asset verification"]
    W --> SITE["dsh-market.com"]
    CARD["Workshop card (dsh-market plugin)"] -- "reads the manifest, one-click install into DSH_HOME" --> SITE
    CARD -- "API such as likes (Turnstile-gated)" --> W
```

## Shared Layer and Sync Pipeline

[shared/](../shared/tsdown.client.ts) is the cross-package source of truth: beyond the build preset and platform module table, `host/` provides host-side modules such as dsh-home resolution, mount-once, http and loopback, and `client/` provides browser-side modules such as the settings card triplet, telemetry and main-session; a module used by only one package belongs to that package and does not enter `shared/`. The authoritative manifest is that of [scripts/sync-shared.mjs](../scripts/sync-shared.mjs): it generates copies into each consuming package (with a generated header, hand edits forbidden), and the `test:scripts` drift gate prevents copies from drifting. Two packages (dsh-market, dsh-web-all) commit their `lib/` build output, and the satellite repos keep the same rule in their own CI; fingerprints are recorded by `libs:write` and guarded by `libs:check`.

```mermaid
flowchart LR
    subgraph sharedbox["shared/ (the only source of truth)"]
        PRESET["tsdown.client.ts build preset"]
        PLATFORM["web-platform.ts platform module table"]
        HOSTM["host/: dsh-home, mount-once, http, loopback, etc."]
        CLIENTM["client/: settings card triplet, telemetry, main-session, etc."]
    end
    sharedbox -- "scripts/sync-shared.mjs generates copies (generated header)" --> PKGS["synced copies inside consumer packages' src/"]
    GATE["test:scripts drift gate"] -.-> PKGS
```

## DSH_HOME Data Directory

| Path | Purpose | Owner |
| --- | --- | --- |
| `$DSH_HOME/profiles/<name>/` | profile: plugin rows and node_modules (the `@linxin666` namespace can be linked to the local build by link-profile) | `dsh plugin`, scripts/link-profile.mjs |
| `$DSH_HOME/skins/<id>/` | user skin assets, the same id shadows the built-in one | Skin Center, installed on demand by the Workshop |
| `$DSH_HOME/pets/` | pet assets, decorations and voice configuration | dsh-pet, installed on demand by the Workshop |
| `$DSH_HOME/agent-presets/<id>/` | preset library: market downloads land here; it takes effect only after the host half declares it to the agent preset registry | dsh-preset-center, dsh-liangshen |
| `$DSH_HOME/.agent-presets/<id>/` | the enabled preset: the preset center copies a library entry here when the user enables it and removes it on disable | dsh-preset-center |

## Family Package Overview

The table below is only a tour; the authoritative description is each package's `package.json` and README, and the aggregate relationships follow [aggregate.yml](../packages/dsh-web-all/aggregate.yml).

| Package | Responsibility |
| --- | --- |
| dsh-web-all | aggregate carrier package: installs the whole family with one action (including the compat bridge layer) |
| dsh-web-settings | top-level settings section: family plugin enable switches and configuration forms (`web-ui.plugin.item` child slot) |
| dsh-plugin-manager | official plugin page enhancements: update checks (single-package blocks, bulk update/restart toolbar) and built-in plugin enable/disable plus Agent preset display (install and uninstall remain on the official page) |
| dsh-market | Workshop store card: browse dsh-market.com and one-click install skins, pets, plugins and presets |
| dsh-preset-center | community presets: inert library, enable/disable, Workshop Presets panel (standalone repo, consumed as a published package; the presets directory is pinned into the market build by submodule) |
| dsh-community-plugins | community.json community plugin index data source (standalone repo, consumed as a published package; inert cordis row) |
| dsh-skins | Skin Center: skin assets, try-on, atomic switch without refresh (standalone repo, consumed as a published package) |
| dsh-pet | registry-driven desktop pet: reacts to model activity, naming and affinity (standalone repo, consumed as a published package) |
| dsh-tasks-flow | host-authoritative task board: real session execution and cron scheduling |
| dsh-agents | Agent squad coordination (Squads): definition, grouping and multi-agent parallel real session execution (`squads_*` / `squad_member_*`) |
| dsh-browser-view | live browser view: embedded Playwright / CDP live preview and a manual takeover sidebar panel |
| dsh-ssh | remote SSH: PTY terminal, SFTP, port forwarding and agent tools |
| dsh-remote-bridge | mobile app remote access: protocol v1 host adapter and the public/LAN access stack |
| dsh-remote-web-ui | standalone remote Web UI access channel (retired from the aggregate package and now in its deprecation period, still installable standalone) |
| dsh-session-archive | session archiving: bulk archive and restore, cascading delete, automatic cleanup policy |
| dsh-session-id | Session ID panel at the bottom of the sidebar (browser half only) |
| dsh-usage | usage statistics: provider balance, plan quota and live token flow |
| dsh-skill-explorer | Skill Center: browse by source, enable/disable, create skills |
| dsh-liangshen | Liangshen agent preset and mode levers |
| dsh-win-bash | Windows pinned-summary private bash (the win_bash persistent shell tool, win32 x64 only) |
| dsh-i18n | Russian language pack and the family-wide ru dictionary |
| dsh-diagrams | mermaid diagram rendering: observes the fenced blocks of the official markdown and draws in place (takes no seat, registers no service) |

### Retired Family Packages

These family packages are removed from the repository together with their aggregate row, gates, dictionaries and documentation references, so that the family roster carries one owner per capability.

| Retired package | Capability owner after the removal | Tombstone behaviour |
| --- | --- | --- |
| dsh-aionui-panel (the old right-hand panel) | dsh-better-sidebar provides the right-hand panel; the mermaid rendering in the chat area and the composer drag-and-drop file insertion have no counterpart in the official pipeline | no aggregate row, no embedded settings card |
| dsh-live-stats (real-time token estimation) | the capability is not offered | no aggregate row |
| dsh-desktop-launcher (desktop launcher) | the official DeepSeek Harness desktop client handles the desktop launch scenario | no aggregate row, no settings bridge allowlist entry, no remote channel local face, no ru language pack entry |
| dsh-model-capabilities (model capability configuration) | the input types and the reasoning levels of custom models are edited on the official Models settings page | no aggregate row, no ru language pack entry |
| dsh-git-graph (Git graph) | the official workspace-changes plugin shows the Git change view | the aggregate keeps the `git-graph` child path shell and the retirement registry, and leftover row names in old profiles follow the silent no-op path |
| dsh-message-edit (message editing and resending) | the capability is not offered | no aggregate child path shell and no display assets; leftover row names in old profiles raise a hard error at import time |

## Gates and Release Flow

How the daily and merge gates are executed is in [development.md](development.md); the release process is in [publish-prep.md](publish-prep.md): the tag is the single source of the version, and [release.yml](../.github/workflows/release.yml) uses scripts/verify-version.mjs to check that each package's version matches the tag after a tag push, then publishes `@linxin666/dsh-*`. The market site does not go through npm publishing: the dev branch deploys automatically, main does not trigger a deployment.

```mermaid
flowchart TB
    DEV["changes on the dev branch"] --> G["gates: typecheck, test, docs:check, i18n:check, aggregate:check, market:check, libs:check, test:scripts"]
    G --> M["maintainer integration: merged into main after dev tests pass"]
    M --> T["tag vX.Y.Z from main"]
    T -- "release.yml + verify-version" --> NPM["npm publish @linxin666/dsh-*"]
    DEV -- "deploy-market.yml when market paths are touched" --> DEP["deploy dsh-market.com (independent of the release flow)"]
```
