import tsconfigPaths from 'vite-tsconfig-paths'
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
  plugins: [tsconfigPaths({
    projects: [
      './tsconfig.vitest.json',
    ],
  })],
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    pool: 'forks',
    environment: 'jsdom',
    // @deepseek-ai SDK packages ship browser bundles (CSS imports included);
    // keep them vite-transformed instead of node-externalized.
    server: {
      deps: {
        inline: [/@deepseek-ai\//],
      },
    },
  },
})
