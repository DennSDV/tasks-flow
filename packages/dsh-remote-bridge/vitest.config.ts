import { defineConfig } from 'vitest/config'
import { DSH_DYNAMIC_CLIENT_ALIASES } from '../../shared/vitest-client-aliases.ts'

/**
 * This package's host suites drive the protocol state machine over a recording
 * carrier and real node crypto, so node is the default environment and no path
 * aliasing is involved. The browser half's component specs opt into jsdom with
 * a per-file `// @vitest-environment jsdom` docblock, so the node suites keep
 * the cheaper environment. The include list keeps the scan on the two source
 * roots and off the emitted lib/ tree.
 */
export default defineConfig({
  // The 0.2.3-alpha.3 client SDK packages export only an empty host stub from
  // their root and a browser-only bundle from /client, so a Node/jsdom spec that
  // value-imports a React primitive or SlotCore sees undefined at runtime.
  // The shared alias points both specifiers at the published source entry.
  resolve: {
    alias: DSH_DYNAMIC_CLIENT_ALIASES,
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    environment: 'node',
    pool: 'forks',
  },
})
