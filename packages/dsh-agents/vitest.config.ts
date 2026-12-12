/**
 * Test config for the dsh-agents package: both halves live here, so the glob
 * covers .ts and .tsx specs. The default environment is node (the Host specs
 * open real servers and files); a browser spec opts in per file with
 * `// @vitest-environment jsdom`. Forks pool so a ledger owner lock written by
 * one spec cannot leak into another.
 */
import { defineConfig } from 'vitest/config'
import { DSH_DYNAMIC_CLIENT_ALIASES } from '../../shared/vitest-client-aliases.ts'

export default defineConfig({
  // The 0.2.3-alpha.3 client SDK packages export only an empty host stub from
  // their root and a browser-only bundle from /client, so a Node/jsdom spec that
  // value-imports a React primitive or SlotCore sees undefined at runtime.
  // The shared alias points both specifiers at the published source entry.
  resolve: {
    alias: DSH_DYNAMIC_CLIENT_ALIASES,
  },
  test: {
    include: ['tests/**/*.{spec,test}.{ts,tsx}'],
    pool: 'forks',
    // @deepseek-ai SDK packages ship browser bundles (CSS imports included);
    // keep them vite-transformed instead of node-externalized.
    server: {
      deps: {
        inline: [/@deepseek-ai\//],
      },
    },
  },
})
