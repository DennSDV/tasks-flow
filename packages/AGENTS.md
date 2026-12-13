# AGENTS.md — Package-level rules (packages/)

These rules supplement the global conventions of the root [AGENTS.md](../AGENTS.md) and apply to all plugin and skin packages under `packages/`. Read this file before creating or modifying a package; package-specific rules belong in that package's own `AGENTS.md`.

## Package shape

- **Standalone cordis bundle**: `"type": "module"`, node `^24.22.3 || >=26.13.1`, `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }` declares the bundle activation, `dsh.client` declares the browser half with `platform: "web"`: [docs/architecture.md](../docs/architecture.md)
- **Aggregate id namespace**: the aggregate generator rewrites the child row ids to `web-ui-*` (stripping the child package's `ui-` prefix) so they coexist with standalone installs; the generated files are never hand-edited, and the host half is de-duplicated by `shared/host/mount-once.ts`: [docs/architecture.md](../docs/architecture.md)
- **Row ids live in the loader's global id space**: one plugin is mounted per id, the later one wins without an error, the official bundle ids are already taken and must not be reused (an overlap silently drops the official row, upstream issue #1794), a row `name` equals the package name, and a renamed standalone row is decoupled from the aggregate row id and the family child path through the aggregate manifest's `familyIds:` mapping; the official row id roster is pinned by `packages/dsh-plugin-manager/tests/bundle-row-id.spec.ts`: [dsh-web-all/AGENTS.md](dsh-web-all/AGENTS.md)
- **Host / client / core layering**: `src/index.ts` is the host half, `src/client/` the browser half, `src/core/` the pure logic shared by both halves; every new source file lands in one of the three zones: [docs/architecture.md](../docs/architecture.md)
- **Exports convention**: `exports` provides `.` (host) and `./client` (browser half), `./src/*` serves the test references; UI-class packages are named `@linxin666/dsh-client-ui-*`: [docs/architecture.md](../docs/architecture.md)

## SDK and build constraints

- **Official NPM SDK only**: the types come from the `@deepseek-ai/*` devDependencies resolved through node_modules, the peerDependencies declare the services injected at runtime, the host peer declaration uses the same lower bound as `dsh.engines.dsh` (gate `scripts/family-dsh-engines.test.mjs`), and no tsconfig points at a DSH source checkout: [docs/plugins.md](../docs/plugins.md)
- **Host core packages stay in devDependencies**: `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` are never written to `dependencies`, because the profile copy outranks the host and a prerelease range turns into an unintended version switch (upstream issue #1966, gate `scripts/family-host-dependencies.test.mjs`); `@deepseek-ai/schemastery` and `@deepseek-ai/cordis` are ordinary libraries: [docs/plugins.md](../docs/plugins.md)
- **Shared build preset**: every tsdown package imports `shared/tsdown.client.ts`, copying it into a package is forbidden, and the tsconfig is layered into a solution plus separate host and client programs: [docs/architecture.md](../docs/architecture.md)
- **Shared runtime modules**: `shared/` owns the family shared modules, the same-named files inside the packages are generated copies (never hand-edited; the sync is re-run and the `test:scripts` drift gate is kept green after a shared change), and a module used by a single package stays in that package: [docs/architecture.md](../docs/architecture.md)
- **Browser bundle purity**: value imports of `@deepseek-ai/*` are allowed only for the platform seed table members, everything else is type-only, and cross-plugin cooperation goes through cordis services or slots: [docs/architecture.md](../docs/architecture.md)
- **Styles**: CSS Modules (`*.module.css`) are compiled by lightningcss, no UI framework style library is introduced, and a primary button fill uses the primary button trio (`--dsw-alias-button-primary-fill`, `--dsw-alias-button-primary-hover`, `--dsw-alias-label-primary-foreground`), never `--dsw-alias-brand-primary`: [primary-action-tokens-v1.md](https://github.com/zhu1090093659/dsh-skins/blob/main/contracts/primary-action-tokens-v1.md)

## Agent announcement convention

- A plugin that injects announcements into the agent system prompt provides an `announceToAgent` switch whose schema default is `false`, exposes it through `installSettingsSection` (or an equivalent custom settings card) and lets it take effect immediately; the announcement text states only capabilities, constraints and trigger words: [docs/plugins.md](../docs/plugins.md)

## Testing discipline

- Every package has tests that pass under `vitest run` (repository gate `pnpm test`), a behavior change comes with tests, and the pure UI presentation layer may be relaxed to lightweight mount assertions: [docs/development.md](../docs/development.md)
- `tests/` holds the tests and no test depends on fixtures from a DSH source checkout; the aggregate carrier package may have no unit tests, but `scripts/aggregate.mjs` keeps a `--check` consistency gate: [docs/development.md](../docs/development.md)
- The retired family packages are removed entirely, with the package, the aggregate row, the gates, the dictionaries and the documentation references cleaned up: dsh-aionui-panel, dsh-live-stats, dsh-desktop-launcher, dsh-model-capabilities, dsh-git-graph, dsh-message-edit; the capability owner and the tombstone behaviour of each: [docs/architecture.md](../docs/architecture.md)

## Semantic attribute convention

- The plugin root container carries `data-dsh-plugin="<plugin short name>"` and the key parts carry a bare value in `data-dsh-part` (the ownership is delegated to the plugin attribute, such as `column` rather than `tasks-flow-column`); every new or changed enumeration value is updated in the contract table in the same change, with an owner, a meaning and an anchoring rule: [semantic-attrs-v1.md](https://github.com/zhu1090093659/dsh-skins/blob/main/contracts/semantic-attrs-v1.md)
- A plugin that emits no semantic attributes enjoys L1 token-level reskin coverage only; the official `data-plugin` is not reused (it marks style tag ownership), and the body and html level attributes do not belong to the surface / part / plugin enumeration: [semantic-attrs-v1.md](https://github.com/zhu1090093659/dsh-skins/blob/main/contracts/semantic-attrs-v1.md)

## Language discipline

- Plugin package READMEs: one English `README.md` per package, and the retired `README.zh.md` and `README.i18n.yaml` must not come back: [docs/AGENTS.md](../docs/AGENTS.md)
- In-package UI copy: the `en` dictionary in `src/client/locales.ts` is the key-set source of truth and is registered through `ctx.locale.register(ns, 'en', en)`, the error copy follows the official DSH vocabulary, and the Russian copy is carried centrally by [dsh-i18n](dsh-i18n/AGENTS.md) with `pnpm i18n:check` as the gate: [docs/i18n.md](../docs/i18n.md)
- Plugin page display metadata: the package root `locale/en.json` carries `meta.title` and `meta.description`, has a matching `./locale/en.json` exports key and sits on the `files` allowlist, the files on disk and the exports keys correspond one to one, and `icon.svg` with the top-level `icon` are the card icon of the same page: [docs/i18n.md](../docs/i18n.md)

## Security semantics

- A package that touches keys, credentials, remote execution or token revocation (such as `dsh-ssh`, `dsh-remote-bridge`) updates its README and its tests in sync with every change of the security semantics, and the security model description lives in the package README's `## Security model` section: [docs/AGENTS.md](../docs/AGENTS.md)

## Package-level AGENTS.md

- A package with cross-directory rules, a complex build chain or a security model carries its own `AGENTS.md` in the concise style of `dsh-ssh/AGENTS.md`; it states only that package's specific rules and repeats neither this file nor the root file: [docs/AGENTS.md](../docs/AGENTS.md)
