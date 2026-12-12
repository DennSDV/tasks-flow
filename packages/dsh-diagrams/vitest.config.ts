import { defineConfig } from 'vitest/config'
import { DSH_DYNAMIC_CLIENT_ALIASES } from '../../shared/vitest-client-aliases.ts'

/**
 * Host tests (the vendor route) run in the Node environment; the browser-half
 * tests drive the DOM enhancement and need a document. `tests/client/**` gets
 * jsdom, everything else stays on Node so a host test never relies on DOM
 * globals by accident.
 */
export default defineConfig({
  // The 0.2.3-alpha.3 client SDK packages export only an empty host stub from
  // their root and a browser-only bundle from /client, so a Node/jsdom spec that
  // value-imports a React primitive or SlotCore sees undefined at runtime.
  // The shared alias points both specifiers at the published source entry.
  resolve: {
    alias: DSH_DYNAMIC_CLIENT_ALIASES,
  },
  server: {
    sourcemapIgnoreList: () => true,
  },
  test: {
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    environment: 'node',
    server: {
      deps: {
        inline: [/@deepseek-ai\//],
      },
    },
  },
})
