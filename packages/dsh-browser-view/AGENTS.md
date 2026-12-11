# AGENTS.md — dsh-browser-view

DSH Web GUI plugin dsh-browser-view (live browser view). Package-level rules: only package-specific conventions, no repetition of the global/package-level rules from the root AGENTS.md and packages/AGENTS.md.

## Package essentials

- Two-half responsibilities: `src/index.ts` + `src/host/` own the Chrome process, CDP sessions, tabs and WebSocket dispatch; `src/client/` only draws frames and state, it does not parse the devtools protocol.
- `src/core/protocol.ts` is the single wire contract for both sides (events, commands, data structures, version number and validators). Changing it changes both sides at once: change the contract first, then align both sides, do not add fields on either side independently.
- Slots: `sidebar.right.pane.tab` (keyed/session, tab content), `sidebar.right.pane.tab.title` (keyed/session, chip text and icon). Both are registered in a declaration-aware way through `ctx.slots.inject`. The session header **no longer** has an entry point: the right bar's own tab strip and guide capsule can already open this tab, and adding one in the header only crowds that row; do not add it back.
- The tab type is registered through `ctx.sidebarRightTabs.register` and opened by the right bar according to `kind`; `kind` is fixed to `browser-view`. **Never** change it to `browser`: the official `@deepseek-ai/dsh-client-ui-sidebar-browser` occupies that kind, and the extension tier takes it over, which amounts to replacing the shipped UI.
- **Never** register `rightbar` / `rightbar.session` — both are single-occupancy slots of that very bar and are already taken by the official plugin.
- The panel is a right-bar tab, not an overlay and not a central page: do not introduce `position: fixed`, self-managed visibility, or `main` / `sidebar.panellist` registration; `keepMounted` must stay enabled, switching chips must not break the socket.
- The panel carries **frames**, not an iframe: the controlled page lives in a separate Chromium on the host side, and the browser half has neither sandboxed network nor same-origin permission to embed it.
- Value imports in the browser half are only allowed for members of the platform seed table. Use the owner's own declaration for the two `sidebar.right.pane.tab*` keys, do not copy them locally — a local copy breaks with TS2717 because `TabHookContext` is not exported from the barrel.

## Security semantics

- The panel socket only allows loopback; non-local requests are rejected before the upgrade.
- Chrome in the default isolated mode is started with a throwaway `--user-data-dir` under the system temp directory and a random debugging port; the default mode must never be changed to take over the profile directory of a browser the user has already logged into.
- `realBrowserEnabled` is an explicit opt-in that is off by default: both the CDP HTTP endpoint and the WebSocket returned by discovery must re-validate loopback; a failed connection must not fall back to isolated mode. Real mode does not rewrite the viewport of the real page; permissions and closing rules follow the user contract in the README.
- The plugin must stop the screen sharing when it is disposed: isolated mode kills the Chromium child process it started itself; external CDP is only detached, without closing the browser or its tabs. A configuration switch likewise only detaches external sessions. Changing the lifecycle must update the README's `Security model` section and this section.
- Idle closing (`idleCloseDays`, 3 days by default, 0 disables) only closes tabs the plugin created itself: `TabManager.idleCandidates` only accepts `origin === 'created'`, so a taken-over real page is never closed by the timer. The only active signal is a tool call (`BrowserViewService.tabFor` touches the tab after resolving successfully); panel watching, streamed frames and selection do not count; the timer lives in memory only, restarting from zero after a host restart, and is not persisted. Changing this must update the closing contract in the README and this package's Agent Note.
- Sessions whose transport has closed (external browser restarted or crashed, isolated-mode Chromium exited) are replaced on the next call by the same cleanup path: external sessions are only detached, isolated sessions kill the exited child process and start a new one; a failed replacement is reported as a connection error and never switches to the other mode.
- Screenshots are written to disk only through the host attachment service (`ctx.get('attachments').saveImage`), because the `attachment` ref of an image part must be issued by that service; apart from that, screenshot copies, page text or console content must not be written into the plugin's own directories, logs or cache. When the attachment service is absent, `browser_screenshot` must raise an error, it must not fabricate an image or fall back to a temporary file.

- Auth ticket top-up (`src/host/auth.ts`): a token is fetched only for loopback targets and only when the document really is DSH's own authentication page, at most once per navigation; no connection service, a throwing token fetch, and still being on an authentication page after the top-up must all **degrade silently**, without raising an error or changing the navigation result. The token only flows through memory and is never persisted. The authentication page has two forms: the `dsh web authentication required` text of the token exchange page, and the bare `unauthorized` returned by a post-#8266 host when it rejects at the route admission stage; the latter is generic body text that any local service could return, and it is only treated as this host's authentication page when the request URL and `ctx.webServer.getOrigin()` are the same loopback listener (protocol and port both identical).
- Route admission: the state route and the socket upgrade must declare `auth: 'anonymous'`. A post-#8266 host rejects routes with no declared policy as `required` by default, so the panel would see no state and the socket would not upgrade; after admission lets it through, the plugin's own loopback fence (`isLoopbackRequest`) still decides. This is written the same way as the self-fenced routes of diagrams / usage / tasks-flow.

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-client-ui-browser-view typecheck
pnpm --filter @linxin666/dsh-client-ui-browser-view test
pnpm --filter @linxin666/dsh-client-ui-browser-view build
node scripts/verify-docs.mjs --check
node scripts/i18n-audit.mjs --check
```
