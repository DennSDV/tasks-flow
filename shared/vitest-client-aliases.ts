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
 * @module dsh-web/shared/vitest-client-aliases
 */

/** Shared Vite/Vitest resolve aliases for the dynamic DSH client packages. */
export const DSH_DYNAMIC_CLIENT_ALIASES = [
  {
    find: /^@deepseek-ai\/dsh-client-ui-(slots|primitives|dockkit)(?:\/client)?$/,
    replacement: '@deepseek-ai/dsh-client-ui-$1/src/client/index.ts',
  },
]
