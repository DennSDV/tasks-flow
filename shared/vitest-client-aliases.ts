/**
 * Vitest resolve aliases for the DSH 0.2.3-alpha.3+ `immediately` dynamic
 * Client packages (`dsh-client-ui-slots`, `dsh-client-ui-primitives`,
 * `dsh-client-ui-dockkit`).
 *
 * In 0.2.3-alpha.3 those package roots export only an empty Node Host
 * `apply()` stub, and their `./client` export is a browser-only
 * `window.__ModuleLoader__.load(...)` closure bundle with no ESM named
 * exports. Node/jsdom specs that value-import `SlotCore` (or a React
 * primitive) therefore see `undefined` at runtime, so both the bare package
 * root and the `/client` subpath are aliased to the published
 * `./src/client/index.ts` source entry, matching DSH's own upgrade guide
 * `client-packages-dynamic-plugins`.
 *
 * The published copy is addressed through pnpm's hidden virtual store
 * (`node_modules/.pnpm/node_modules`), not through the workspace package's own
 * `node_modules` entry: the host SDK pin (scripts/host-sdk-link.mjs) repoints
 * every entry the host ships at the host tree, and the host tree carries no
 * `react`, no `clsx` and no `zustand`, so the aliased sources would fail to
 * resolve their own imports. The virtual store copy carries the complete
 * dependency neighbourhood (the `packageExtensions` block of
 * pnpm-workspace.yaml restores the runtime dependencies the published
 * manifests omit), and it is the same published artifact the alias documents.
 *
 * @module dsh-web/shared/vitest-client-aliases
 */
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository root (this module lives in `<root>/shared/`). */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** pnpm's hidden virtual store: every installed package, resolvable by name. */
const VIRTUAL_STORE = resolve(REPO_ROOT, 'node_modules/.pnpm/node_modules')

/**
 * Where the published client package sources live for the specs.
 *
 * The virtual store path is used when it exists; otherwise the bare package
 * specifier is kept, which resolves through the workspace's own
 * `node_modules` entry.
 */
const publishedClientEntry = (pkg: string): string =>
  existsSync(VIRTUAL_STORE)
    ? resolve(VIRTUAL_STORE, `@deepseek-ai/dsh-client-ui-${pkg}/src/client/index.ts`)
    : `@deepseek-ai/dsh-client-ui-${pkg}/src/client/index.ts`

/** Shared Vite/Vitest resolve aliases for the dynamic DSH client packages. */
export const DSH_DYNAMIC_CLIENT_ALIASES = [
  {
    find: /^@deepseek-ai\/dsh-client-ui-(slots|primitives|dockkit)(?:\/client)?$/,
    replacement: publishedClientEntry('$1'),
  },
]
