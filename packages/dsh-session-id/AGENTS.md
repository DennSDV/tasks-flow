# AGENTS.md — session-id

DSH web GUI plugin session-id: a session ID viewing and copying panel. Package-level rules: only package-specific conventions, no repetition of the global/package-level rules from the root AGENTS.md and packages/AGENTS.md.

## Package essentials

- A pure browser plugin: the host half (src/index.ts) has no behavior; the browser half registers `sidebar.footer.action` (an official list slot, shared with dsh-remote-web-ui), and a click opens the session ID panel.
- Session data is read-only from the official `ctx.sessions.list` (ObservableSnapshot), passed into the component through the `inject` of register; the component subscribes with `useSyncExternalStore`; it writes no session state.
- Copying goes through the official `writeClipboard` (ui-primitives, a member of the platform seed table, value import allowed); no other `@deepseek-ai/*` value dependency is introduced. The copy must be triggered by a user gesture; on failure it shows "Copy failed, please retry" as actionable feedback, it does not request clipboard permission and does not retry in the background.
- Semantic attributes (the semantic-attrs-v1 contract): the root container is `data-dsh-plugin="session-id"`, the parts are `entry` / `panel` / `row` / `copy`; a new enumeration must be added to the contract table in sync.
- UI copy has the `en` dictionary in `src/client/locales.ts` as the key-set source of truth, registered through `ctx.locale.register(ns, 'en', en)` (the untyped single-locale form; the typed bilingual `register(ns, { zh, en })` form is gone and must not come back).

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-client-ui-session-id typecheck
pnpm --filter @linxin666/dsh-client-ui-session-id test
pnpm --filter @linxin666/dsh-client-ui-session-id build
```
