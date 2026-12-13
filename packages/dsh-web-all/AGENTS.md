# AGENTS.md — dsh-web-all

The all-in-one aggregate carrier package: installing it = all feature plugins + the skin all-in-one, packaged together. This package has no plugin logic of its own, it does only two things: sum the insert rows of the child plugins into `cordis.patch.yml`, and provide an optional compat patch layer (the `web-ui-compat` row: semantic DOM hooks + a responsive contract + a startup mask). The UI of each family plugin is delivered by its own loader row, not through this package.

## Aggregation mechanism

- `cordis.patch.yml` is the concatenation of the insert rows of each child (with a comment header per source), and the in-repository child packages come in through the `workspace:*` dependencies: [contracts.md](docs/contracts.md#rows-and-sources)
- The family child plugins that moved into their own repositories (the skin center, the pet, the community plugin index, the preset center) take the external rows of `rows:` with an explicit semver range and the real package name, and their browser half is no longer inlined into this package's bundle: [contracts.md](docs/contracts.md#rows-and-sources)
- The family rows mount the real package directly (issue #1901): the row `name` is the package name and the row id stays `web-ui-*`, so installing a plugin downloads only that plugin's UI: [contracts.md](docs/contracts.md#rows-and-sources), [the Agent Note](../../.agents/notes/implemented/architecture/2026-10-18-aggregate-family-rows-mount-real-packages.md)
- `aggregate.yml` is the only hand-written manifest: `patchFrom` contributes the insert rows, `deps` resolves the child package names into the dependencies, and `shellNotes` provides the title and the purpose line of the family rows: [contracts.md](docs/contracts.md#rows-and-sources)
- The `rows:` section holds the npm external rows (`{"id","name"}`); the resolution starts from this package's node_modules, so an external package must export `./package.json`: [contracts.md](docs/contracts.md#rows-and-sources)
- The subpath exports are only compat shells: every family subpath in `tombstones:` is exported to the shared shell `lib/shells/shell.js` and no longer produces patch rows, each subpath carries the scanner marker manifest, and the generator maintains the exports keys: [contracts.md](docs/contracts.md#compat-shells-tombstones-and-retirement-registry)
- The `retiredPlugins:` section is the single source of truth of the shell's retirement registry, and a leftover family row name takes the silent no-op path: [contracts.md](docs/contracts.md#compat-shells-tombstones-and-retirement-registry)
- The `familyIds:` section decouples the standalone row id of a child package from the aggregate row id, so a standalone rename leaves the aggregate row verbatim; the generator rejects a dead key, an out-of-range value or a name collision: [contracts.md](docs/contracts.md#row-ids-overrides-and-defaults)
- The `patches:` section seeds row-level defaults of this aggregate's own insert rows, and the `inactive:` section declares the own rows that are off by default from the factory; the locked core rows (settings, plugin-manager) are not listed there: [contracts.md](docs/contracts.md#row-ids-overrides-and-defaults)
- The host half has two entry artifacts and the build splits the shared code into chunks, so the state across entries and copies goes through the globalThis registry of `src/state.ts` and a module-level mutable singleton is forbidden: [contracts.md](docs/contracts.md#row-ids-overrides-and-defaults)
- The title and the purpose line of a family row come from `shellNotes`, and the generator reports an error for a missing entry, a missing title, an unknown or duplicate id or an empty title: [contracts.md](docs/contracts.md#display-metadata)
- The package root `icon.svg` and the top-level `icon` of `package.json` are the card icon of the official plugin list and stay on the npm `files` allowlist: [contracts.md](docs/contracts.md#display-metadata), [the Agent Note](../../.agents/notes/implemented/feature/2026-09-23-family-plugin-icons.md)
- The display metadata of an external row belongs to the satellite package itself (its own `locale/<lang>.json`, the matching exports key and the `files` allowlist): [contracts.md](docs/contracts.md#display-metadata)

## Adding / changing a plugin

- Adding an in-repository plugin changes `aggregate.yml` in sync (one line each in `patchFrom` + `deps`) and re-runs the generation: [contracts.md](docs/contracts.md#adding-and-changing-a-plugin)
- Adding an npm plugin from outside the repository changes `rows:` and hand-writes the explicit semver dependency in package.json: [contracts.md](docs/contracts.md#adding-and-changing-a-plugin)
- The generation script lives at the repository root `scripts/aggregate.mjs`, it is idempotent, and its `--check` mode is the CI gate: [contracts.md](docs/contracts.md#adding-and-changing-a-plugin)
- The client bundle of this package is only the compat patch layer and inlines no child plugin client source, which `scripts/client-bundle-contract.test.mjs` gates: [contracts.md](docs/contracts.md#build-order)

## Pre-commit checks

```sh
node scripts/aggregate.mjs --check
pnpm aggregate:check
```
