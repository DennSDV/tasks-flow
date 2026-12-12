import { defineConfig } from 'vitest/config'
import { DSH_DYNAMIC_CLIENT_ALIASES } from '../../shared/vitest-client-aliases.ts'

/**
 * Host tests run in the Node environment (CDP, sockets, child processes);
 * browser-half tests need a DOM. `tests/client/**` gets jsdom, everything
 * else stays on Node so a host test never accidentally relies on DOM globals.
 *
 * `server.deps.inline` keeps the @deepseek-ai SDK packages inside Vite's
 * transform instead of node-externalizing them: they ship browser bundles whose
 * entry points import their own `*.module.css` files (the primitives package
 * alone imports 38 of them), and Node answers such an import with
 * ERR_UNKNOWN_FILE_EXTENSION. Same setting and same reason as
 * packages/dsh-tasks-flow, dsh-update and dsh-session-id; it is what lets a
 * client test mount a component that value-imports
 * @deepseek-ai/dsh-client-ui-primitives.
 */
export default defineConfig({
  // The 0.2.3-alpha.3 client SDK packages export only an empty host stub from
  // their root and a browser-only bundle from /client, so a Node/jsdom spec that
  // value-imports a React primitive or SlotCore sees undefined at runtime.
  // The shared alias points both specifiers at the published source entry.
  resolve: {
    alias: DSH_DYNAMIC_CLIENT_ALIASES,
  },
  // npm SDK packages reference sourcemaps that are not published (their files
  // exclude *.map); do not attempt to load them during transform.
  server: {
    sourcemapIgnoreList: () => true,
  },
  test: {
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    environment: 'node',
    environmentMatchGlobs: [['tests/client/**', 'jsdom']],
    server: {
      deps: {
        inline: [/@deepseek-ai\//],
      },
    },
  },
})
