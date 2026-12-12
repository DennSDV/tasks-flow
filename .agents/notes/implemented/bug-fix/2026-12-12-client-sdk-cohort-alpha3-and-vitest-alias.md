# Agent Note: The client SDK cohort runs 0.2.3-alpha.3 and the specs resolve the published client sources

Status: implemented

## Problem

The host DSH runs the `0.2.3-alpha.3` cohort, but the workspace `overrides` pinned `dsh-client-store`, `dsh-client-ui-primitives` and `dsh-client-ui-slots` at `0.2.3-alpha.2`. Two defects came out of that split.

The host tree ships `dsh-client-ui-slots` and `dsh-client-ui-primitives` but not `dsh-client-store`, and the host copy of `dsh-client-ui-slots` imports the store's types (`BoundActions`, `HandleOf`, `PropsStore`, `SnapshotSelectorHook`, `StoreDecl`). From the host tree's own location that specifier does not resolve, so the selector types degrade to `any` and every `use<Name>` callback parameter becomes an implicit any: `pnpm -r typecheck` failed in `dsh-browser-view`, `dsh-market` and `dsh-remote-web-ui` with TS7006. Annotating the parameter does not help — the type context itself is lost.

In `0.2.3-alpha.3` the package roots of the dynamic client packages export only an empty Node host `apply()` stub, and their `./client` subpath is a browser-only `window.__ModuleLoader__.load(...)` closure bundle with no ESM named exports. A Node/jsdom spec that value-imports `SlotCore` or a React primitive therefore sees `undefined`: `pnpm -r test` failed with `Element type is invalid` and `TypeError: SlotCore is not a constructor` in `dsh-plugin-manager`, `dsh-ssh`, `dsh-skill-explorer` and `dsh-browser-view`.

## Decision

The workspace `overrides` in `pnpm-workspace.yaml` pin the client trio at `0.2.3-alpha.3`, the cohort the host runs, and the matching `packageExtensions` keys, the internal `@deepseek-ai/dsh-util-*` pins and the `minimumReleaseAgeExclude` rows move with them. The published manifests still omit their runtime dependencies, so the `packageExtensions` block is still required: `dsh-client-store@0.2.3-alpha.3` imports `zustand` and `immer`, and `dsh-client-ui-primitives@0.2.3-alpha.3` imports `anser`, `clsx`, `diff`, `katex`, `shiki`, the `mdast-util-*` / `micromark-*` family, `simple-icons` and three `@deepseek-ai/dsh-util-*` faces. The workspace manifests declare `^0.2.3-alpha.3` for the trio (all of them in `devDependencies`; a host core package never goes into `dependencies`), and the install runs only through `pnpm run deps:install`, which detaches the host pin, installs and pins it back.

`shared/vitest-client-aliases.ts` is wired into every package that owns a vitest config: `resolve.alias` points the package root and its `/client` subpath at the published `./src/client/index.ts` source entry, matching DSH's own upgrade guide `client-packages-dynamic-plugins`. The published copy is addressed through pnpm's hidden virtual store (`node_modules/.pnpm/node_modules`), not through the workspace package's own `node_modules` entry: the host SDK pin ([the host SDK pin note](../process/2026-11-01-host-sdk-pin-and-install-entry.md)) repoints every entry the host ships at the host tree, and the host tree carries no `react`, no `clsx` and no `zustand`, so the aliased sources could not resolve their own imports from there. The virtual store copy carries the complete dependency neighbourhood, and it is the same published artifact the alias documents. The shared alias falls back to the bare package specifier when the virtual store is absent.

The three packages that consume slot selector types map `@deepseek-ai/dsh-client-store` and its `/*` subpaths at their own `./node_modules/@deepseek-ai/dsh-client-store` — the registry copy the plugin imports — through a `paths` entry in their `tsconfig.json`. This is the mechanism already used in `packages/dsh-web-settings/tsconfig.json`: the specifier then resolves to a copy that exists, and the store types come from the same `0.2.3-alpha.3` cohort as the host copy of the client-UI packages.

## Alternatives considered

**Downgrade the workspace to the `0.2.3-alpha.2` cohort.** Rejected: the `0.2.3-alpha.2` client-UI packages do not know the `browser-view` slot kind, so `packages/dsh-browser-view/src/client/index.ts` fails with TS2769, and the downgrade only moves the split to the other side.

**Annotate the `snapshot` parameters explicitly.** Rejected: the parameter type is not the missing link — the selector's type context is lost because the store's declaration does not resolve. `packages/dsh-tasks-flow/src/client/TasksFlowSettingsCard.tsx` annotates its parameter and is green, which proves the annotation hides the defect instead of removing it.

**Turn `skipLibCheck` off or on to make the resolution error visible or silent.** Rejected: `skipLibCheck` masks the unresolved module, it does not fix it; the gate must report a real type error rather than a silent `any`.

**Alias the client packages through the workspace package's own `node_modules` entry.** Rejected: that entry is the host copy after the pin, and the host tree ships no `react`, no `clsx` and no `zustand`, so the aliased sources fail with `Failed to resolve import "react/jsx-dev-runtime"`.

**Unpin the client trio from the host SDK pin so the workspace keeps its registry copies.** Rejected: the host client-UI packages declare `declare module '@deepseek-ai/dsh-client-ui-slots'` augmentations, and an augmentation resolves its specifier from the augmenting file's location — the host tree. The registry copy would keep an unaugmented `SlotMap`, and `PropsRuntime<K extends keyof SlotMap & string>` would narrow the slot keys to `never`.

**Leave the client-UI packages on the host copy and the store on the registry copy without the `paths` mapping.** Rejected: that is the state that produced the three TS7006 failures.

## Consequences

- The workspace resolves one client cohort, `0.2.3-alpha.3`, which is the cohort the host runs.
- The vitest alias depends on pnpm's hidden virtual store directory. A checkout installed by another package manager falls back to the bare specifier, which resolves through the workspace's own `node_modules` entry and then needs the host tree to carry the client packages' runtime dependencies.
- The type graph and the spec graph read different physical copies of the client-UI packages: the types come from the host copy (the pin), the specs from the published registry copy (the alias). Both are `0.2.3-alpha.3`, so the two agree.
- The `paths` mapping for `@deepseek-ai/dsh-client-store` is declared in the three packages that consume slot selector types, for the same reason `packages/dsh-web-settings` declares one for `@deepseek-ai/dsh-client-ui-slots`: spreading such a mapping across the workspace would outrank the pin on every package.
- `dsh-web-all`'s real-boot specs (`shell-isolation.spec.ts`, `shell-config-surface.spec.ts`) and `dsh-ssh`'s `tests/routes.test.ts` stay red as separate defects; they are not part of this change.

## Testing

- `pnpm -r --no-bail typecheck` exits 0 with every package reporting `typecheck: Done`.
- `pnpm -r --no-bail test` is green except the two defects named above.
- `node scripts/host-sdk-link.mjs --check` reports `ok` after `pnpm run deps:install`.
