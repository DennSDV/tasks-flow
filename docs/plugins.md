# How to Add a New Plugin to the Whole Family

This guide explains how to add a new plugin to the dsh-web whole family, so that it can be installed all at once by the aggregate plugin package (`dsh-web-all`), and can also be installed standalone.

## Process

### 1. Scaffolding Generation

```sh
node scripts/dsh-plugin-new <name>
```

It generates a standard bundle skeleton in `packages/<name>/` (`<name>` is limited to lowercase letters, digits and single hyphens, such as `dsh-tasks-flow`), and replaces the `__NAME__` placeholder in the template. The generated structure:

```text
packages/<name>/
├── cordis.patch.yml   # plugin row (- insert: - id: ui-<name> / name: ...)
├── package.json       # dsh.bundle.patch manifest + dsh.client declaration
├── src/
│   ├── index.ts       # host half (node process side)
│   └── client.ts      # browser half (Web GUI side)
├── tsconfig.json
├── tsdown.config.ts
├── README.md          # the English documentation (the only in-repo language)
└── AGENTS.md          # package-level AI instructions (optional, recommended for complex packages)
```

### 2. Implementing the Plugin Logic

- host half `src/index.ts`: exports the cordis plugin, runs in the dsh host process (for example system prompt announcements, real task execution, etc.).
- browser half `src/client.ts`: the UI logic on the Web GUI side, injected into the runtime through the `dsh.client` declaration in package.json.
- Take `packages/dsh-tasks-flow/` as the reference shape: `dsh.bundle.patch` points at the package's `cordis.patch.yml`; `dsh.client` declares `inject` (the required official runtime services, such as `@deepseek-ai/dsh-client-connection`, `@deepseek-ai/dsh-client-ui-layout`, etc.) and `platform: "web"`.

### 3. Registering into the Aggregate Package

Append `- ../<name>` to both the `patchFrom` and the `deps` sections of `packages/dsh-web-all/aggregate.yml`:

- `patchFrom`: the package's `cordis.patch.yml` insert rows are aggregated into the aggregate package's patch;
- `deps`: resolved into package names written into the aggregate package's `package.json` `dependencies` (`workspace:*`).

Skins (new or changed) do not need to go into any aggregate.yml: a skin is a pure asset directory located in `skins/<id>/` of the standalone repo [dsh-skins](https://github.com/zhu1090093659/dsh-skins) (the common source of the market build and the previews; this repo pins the commit to read via the gitlink of the submodule `satellites/dsh-skins`); the npm package `files` allowlist ships only the default skin `blue-fantasy`, and the remaining skins are installed on demand by the market into `$DSH_HOME/skins/<id>/` and then managed by the Skin Center. The skin repo's CI runs `skin-center:check`; this repo runs `pnpm market:build` after `pnpm market:fetch` to refresh market/dist. Skin enablement exclusivity is managed by `dsh-skin use` (an atomic client switch that does not touch cordis.patch.yml).

### 4. Regenerating the Aggregate Package

Aggregate row ids automatically get the `web-ui-` prefix and can coexist with standalone packages; the rules are in [packages/AGENTS.md](../packages/AGENTS.md).

```sh
node scripts/aggregate.mjs          # regenerates the aggregate package cordis.patch.yml + dependencies
node scripts/aggregate.mjs --check  # check mode: fails on drift (used by CI)
```

### 5. Build Verification

```sh
pnpm install   # workspace links
pnpm -r build  # whole-repo build
```

> **Prerequisites**: the type source is the official NPM SDK — the `@deepseek-ai/*` official NPM SDK packages (the scope registry is
> registry.npmjs.org), **without depending on any DSH source checkout**. Before the first build:
> 1. If private scope authentication is still in use, set the environment variable `export NPM_TOKEN='<token>'` (put the real token only in the environment variable, never commit it);
>    the current SDK has finished its closed beta, and the public packages usually need no token to install;
> 2. Put the token in the **user-level `~/.npmrc`** (`//registry.npmjs.org/:_authToken=${NPM_TOKEN}`, expanded by pnpm from the
>    environment variable); the project `.npmrc` keeps only scope mappings (`@deepseek-ai:registry=https://registry.npmjs.org/`,
>    already in `.gitignore`). Note: the `${NPM_TOKEN}` placeholder in the project-level `.npmrc` is neither expanded nor honored under pnpm 11,
>    so it carries no authentication duty;
> 3. All pnpm/npm commands must run in an environment where `NPM_TOKEN` is set (a fresh shell must export it itself).
> Without them `pnpm install` cannot pull the private SDK packages, and `pnpm -r build` / `pnpm typecheck` fail.

### 6. Local Verification

Choose either of the two ways:

```sh
# Way A: use the link-profile script to link all packages of the whole family into the profile (recommended; the script handles the @linxin666 namespace automatically)
node scripts/link-profile.mjs            # links/refreshes the whole family; --dry-run to preview

# Way B: register only the aggregate package itself into the profile (the aggregate package's workspace:* dependencies fall back to the published npm versions,
# so first confirm that @linxin666/dsh-* on npm is the latest and usable, or link all sub-packages with Way A first)
dsh plugin --profile web add link:<dsh-web>/packages/dsh-web-all
```

Restart `dsh web` and confirm that the aggregate package's plugin row is mounted. During debugging you can also install a single package standalone first (`link:<dsh-web>/packages/<name>`) to verify.

> Note: the profile directory is not a pnpm workspace, so the `workspace:*` dependencies in the aggregate package's package.json cannot be resolved in place
> and fall back to pulling the published npm versions — if the npm version lags or is broken (such as the historical dsh-pet 0.1.1 missing a chunk),
> you get the phenomenon of "the host has mounted it but the UI does not show". In that case use `node scripts/link-profile.mjs` to link the repository's build output
> into `~/.dsh/profiles/node_modules/@linxin666/`, so that all sub-packages run the local code.
>
> The satellite packages (`satellites/*`) can only be linked after `pnpm install` has been executed in their own checkout: the `lib/` committed with the repository does not prove that the dependencies resolve, and linking an uninstalled checkout makes the host startup report `ERR_MODULE_NOT_FOUND` (dsh-skins lacks `jpeg-js`, dsh-pet lacks `clsx`). The script links only loadable checkouts; when nothing is installed it links the installed copy that the aggregate package resolves to, and the plugin still works; after running `pnpm install` in that satellite repository, re-running the script makes the local checkout take effect.

## Third-Party Plugin Admission Principles

The family repository welcomes community plugins, but adopting one must be transparent:

1. **An active third party with an upstream -> do not move the code**. Prefer forking it to the dsh-external organization for maintenance (keeping the upstream association so upstream updates can be merged at any time), or referencing it as a dependency; the whole family only registers its install entry.
2. **Admission conditions** (no active upstream, the upstream is no longer maintained, or the author explicitly authorizes organization hosting):
   - Migrate it in with `git subtree add`, keeping the complete git history;
   - The upstream LICENSE file and the author attribution **must** be preserved (the package's LICENSE, the README author statement);
   - Record the source repository and the migration date in the package README;
   - The copyright stays with the original author; this repository only hosts it and claims no copyright.
3. **Compliance red line**: code with no LICENSE, without the author's authorization, or with unclear copyright ownership is never adopted.

### Registering in the Community Plugin Index

Third-party plugin authors can register their plugin in the Workshop store's plugin catalog (Settings -> Workshop -> Plugins) and on the dsh-market.com Workshop site:

1. Append an entry to `community.json` in the root of the [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) repo: `id` / `name` / `nameEn` / `author` / `repo` (the https:// repo URL) are required, `description` / `descriptionEn` / `npm` are optional; `category` (top-level category) and `subcategory` (second-level category) are optional, the legal enumerations are in that repo's `scripts/community-index.cjs` under `CATEGORIES` and `SUBCATEGORIES`, and `subcategory` is accepted only when `category` is already filled in — the category and the second-level category together drive the Workshop's two-level filtering;
2. Run `pnpm community:check` in that repo to validate the data (the same validation as the CI gate);
3. Run `node scripts/market-build` to regenerate the `market/dist` manifest (`manifest/plugins.json` is derived from community.json) and commit the generated output (`market:check` verifies consistency).

The index only collects links and never moves code; the entries' copyright stays with the original author, and the maintainer reviews and merges them.

## Key Points of the Plugin Specification

- **The `dsh.bundle.patch` declaration in package.json**: it points at the package's `cordis.patch.yml`, the official bundle manifest on which `dsh plugin` depends to identify and mount plugins.
- **The `dsh.engines.dsh` minimum runtime declaration** (issue #754): every published package must declare `"engines": { "dsh": ">=X.Y.Z[-rc.N]" }` inside the `dsh` object (such as `"dsh": ">=0.1.1-rc.1"`), and the only supported form is `>= <semver>` (the top-level `engines.dsh` is a fallback slot read by the plugin manager for compatibility, and new declarations uniformly use `dsh.engines.dsh`). That field ships with the npm manifest, and the plugin manager reads it during the update check and before the update in order to warn or block; `scripts/family-dsh-engines.test.mjs` forces every family package (including the aggregate package `dsh-web-all`) and the plugin template to declare it, and the declared floor must not be lower than the plugin template's cohort floor. When the SDK cohort is upgraded, that field must be raised in all packages in lockstep: the host version floor follows the currently adapted cohort, and the root README badge and the CI mount smoke lane use the same version (the decision is in [dsh-host-floor-tracks-cohort](../.agents/notes/implemented/architecture/2026-09-01-dsh-host-floor-tracks-cohort.md)).
- **The `@deepseek-ai/dsh` host peer declaration**: every published package must also declare `"@deepseek-ai/dsh": ">=X.Y.Z[-rc.N]"` in `peerDependencies`, with the same value as the `dsh.engines.dsh` floor (both take the plugin template's cohort floor as their source), and the only supported form is again `>= <semver>`. It lets the npm resolver see the host version requirement directly when a plugin is installed, complementing the `dsh.engines.dsh` that the plugin manager reads; `scripts/family-dsh-engines.test.mjs` forces every family package (including the aggregate package `dsh-web-all`) and the plugin template to declare it, and it must not be lower than the cohort floor. The host is installed globally (there is no `@deepseek-ai/dsh` in the profile tree, and `autoInstallPeers: false`), so that peer is only a declaration and a warning and is never installed automatically.
- **The insert row format of cordis.patch.yml** (the package name uses the family scope `@linxin666`, matching the published npm name):

```yaml
- insert:
    - id: ui-<name>
      name: '@linxin666/dsh-client-ui-<name>'
```

- **Type source (only the official NPM SDK may be used)**: each package declares the `@deepseek-ai/*` packages it uses as `devDependencies` (`^0.2.3-alpha.2`; the client build inputs `dsh-client-store`, `dsh-client-ui-primitives` and `dsh-client-ui-slots` declare `^0.2.3-alpha.3`, the cohort the host runs; cordis uses `~4.2.0-alpha.1`), and TS resolves the types automatically from node_modules (the SDK packages' `exports["."].types` uniformly point at `lib/types/index.d.ts`, and the client half's `./client` subpath likewise). A tsconfig `extends` / `paths` / `references` pointing at any DSH source checkout is **forbidden** (historical shapes: the relative path `../../../test-zhu1090093659`, the absolute paths `~/.dsh/source/current` — all abolished). The tsconfig is a self-contained single project: `moduleResolution: "bundler"` + `allowImportingTsExtensions` (an emit project additionally sets `rewriteRelativeImportExtensions: true`, see `packages/dsh-tasks-flow/tsconfig.json`). Build, types and tests all take the node_modules SDK packages as their only type source, so a fresh clone can be built without any source checkout.
- **The browser client half**: the `@deepseek-ai/*/client` subpath is provided by the SDK package exports (a closure factory artifact, loaded at runtime through `window.__ModuleLoader__`). Slots the official SDK has not published yet (such as `conversation.input.selector.*`) get their types from a local augmentation in **module form** (`import type {}` + `declare module '@deepseek-ai/dsh-client-ui-slots'`, see `packages/dsh-liangshen/src/client/index.ts`), and it is removed once the SDK publishes the matching slot.
- **Build preset**: it always goes through the single shared copy in the repository `shared/tsdown.client.ts` (the platform module table `shared/web-platform.ts`); each package's `tsdown.config.ts` references it and passes parameters (`libExternal` / `companions`, etc.). Copying the preset into a package is **forbidden**.
- **Test infrastructure**: the vitest config needs `server.deps.inline: [/@deepseek-ai\//]` (SDK packages go through vite's transform, which handles CSS); the client half's closure factory cannot be imported directly in tests — use the minimal `__ModuleLoader__` stub from `vitest.setup.ts` (`packages/dsh-tasks-flow/vitest.setup.ts`) or replace it with `vi.mock` (the service mock in `packages/dsh-ssh/tests/connection-pool.test.ts`). A spec that value-imports a React primitive or `SlotCore` also needs the shared resolve alias `DSH_DYNAMIC_CLIENT_ALIASES` from `shared/vitest-client-aliases.ts`, which points the dynamic client package roots and their `/client` subpaths at the published `./src/client/index.ts` sources; every package that owns a vitest config wires it in.
- **Plugin configuration on the settings page (an optional capability since 20260811)**: DSH web's plugin management page provides a configuration area for each bundle's page (the `plugins.bundle.config` slot, dispatched by bundle package name). The Web plugin group, the Skin Center, the community plugins and the desktop pet each register a top-level settings section (`settings.section`, with `label` using a thunk to follow the language, content expanded directly); the Web plugin group declares the `web-ui.plugin.item` child slot to group cards such as tasks-flow. Integrating a plugin takes two steps:
  1. **host half**: the plugin's `Config` (schemastery) is its settings surface — `@deepseek-ai/dsh-settings` generates the settings form from the profile entry's own schema, so registering a namespace, `installSection`, `setSource` and `onChange` no longer exist. A field that has to be editable must be marked `.volatile()` (only `@deepseek-ai/schemastery` provides it; an entry not marked volatile generates no form at all), and the plugin reads the current value at runtime through the reference delivered by the host, using the `loader/volatile-update` event so that already-derived behavior follows the committed change without a restart.
  2. **browser half**: inject `configForms` (`@deepseek-ai/dsh-client-ui-settings` provides `ctx.configForms`), and `ctx.configForms.get(entryId)` reads and writes the configuration of that profile entry itself — the settings namespace is the owning profile entry id and is no longer a name the plugin picks itself; a write returns a boolean, and `false` means the host refused or skipped, which must be reported as a save failure. Then register the card: family grouping uses `web-ui.plugin.item`, the official bundle configuration page uses `plugins.bundle.config`, and a top-level menu uses `settings.section` (declare that slot yourself with `declare module '@deepseek-ai/dsh-client-ui-slots'`, with the same shape as the official one; `order` uses 100+; a top-level section card adds `alwaysOpen` to expand directly). See `packages/dsh-tasks-flow` for the template (a self-contained staged form that does not depend on a sibling UI package). Family plugins use the shared `installPluginCard` (`shared/client/settings/plugin-card-seat.ts`) to pick their seat: when `dsh-web-settings` is loaded (`ctx.get('webUiSettings')` has a value) they go into `web-ui.plugin.item`, otherwise into the official keyed slot `plugins.bundle.config` (the key is the bundle package name itself); **do not** decide by "whether the official seat has been declared" — the official plugin surface belongs to the harness bundle, and its seat is declared on every web build before the external plugins, so deciding by that would leave the family section permanently empty. When a family plugin binds through `dsh-web-settings`' `webUiSettings`, the family namespace is resolved into the owning entry id via the package identity alias table and then goes through the native `configForms`; when it cannot be resolved it falls back to that package's loopback HTTP bridge.
- **Skin-type plugins**: skins have moved to the standalone repo [dsh-skins](https://github.com/zhu1090093659/dsh-skins), where the `node scripts/dsh-skin-new.cjs <id>` scaffold generates a pure asset directory (the skin specification is in that repo's README), and they do not go through the `dsh-web-all` registration of steps 3-4 of this process. The Skin Center (skin-center), although an aggregation of skins, has a GUI that is a top-level settings section (Settings -> Skin Center), with its own enable switch.
- **Host core packages stay in devDependencies**: `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` are written to `devDependencies` only (types and host-half value imports), and the runtime copy always comes from the host. The plugin manager installs the `dependencies` segment into the user profile, and the profile copy takes priority over the host at load time, so a prerelease range turns into a version switch the user never opted into: `^0.2.2-rc.1` equals `>=0.2.2-rc.1 <0.3.0-0`, so the next rc satisfies it just the same, and installing rc.2 on host 0.2.2-rc.1 makes the `sessionProjections` registration fail, prevents `agent-loop` from activating and takes the whole plugin set down with it (upstream issue #1966, gate `scripts/family-host-dependencies.test.mjs`). `@deepseek-ai/schemastery` and `@deepseek-ai/cordis` are ordinary libraries and are not bound by this.
- **Announcements into the agent system prompt** (issue #839): a plugin that injects announcements into the systemPrompt section provides an `announceToAgent` switch whose schema default is `false`, so the system prompt stays clean until the user enables it in the settings UI or through a profile patch; the switch is exposed to the Web settings UI through `installSettingsSection` (or an equivalent custom settings card) and takes effect immediately. The announcement text states capabilities, constraints and trigger words, and holds no long statements unrelated to the current task.

## Mounting Constraints When Porting a Harness Plugin

The aggregate package's insert rows carry no `config`, and the loader fills the configuration with the plugin schema defaults before calling `apply`; if `apply` unconditionally validates on load, it treats the filled empty configuration as a configuration and throws, and the profile fails to load. It should be changed to: validate on load only when the composite entry configures the key fields, and otherwise report "not configured" at call time (a settings section submission still validates strictly).
