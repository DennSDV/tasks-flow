# dsh-web Release Preparation

## Scope

This release publishes the 18 public family packages under `packages/` discovered by `scripts/lib/family-packages.mjs`; the root package.json and the shared private packages are not published, and the root `version` is bumped in sync with the family packages (that is the version the plugin manager shows when the repository root alias bundle is installed via git). All family packages use a unified version number (currently 0.4.22), the Skin Center ships only `blue-fantasy` with the package, and the remaining skins are installed on demand by the Workshop.

The four external extension packages of the task board (`dsh-tasks-flow-github`, `dsh-tasks-flow-team`, `dsh-tasks-flow-ssh`, `dsh-tasks-flow-remote`) are not published from this repo: they are delivered one by one alongside the product, and this repo keeps only the board itself. The aggregate package `dsh-web-all` accordingly no longer mounts those family rows, the `task-board-github` subpath export is kept as an empty shell per its retirement registration, and the leftover row names in old profiles keep resolving silently as before.

The Skin Center, the pet, the community plugin index and the preset center have been split into standalone repositories with their own releases: `@linxin666/dsh-client-ui-skin-center` ([dsh-skins](https://github.com/zhu1090093659/dsh-skins)), `@linxin666/dsh-pet` ([dsh-pet](https://github.com/zhu1090093659/dsh-pet)), `@linxin666/dsh-client-ui-community-plugins` ([dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins)), `@linxin666/dsh-client-ui-preset-center` ([dsh-presets](https://github.com/zhu1090093659/dsh-presets)). This repo's aggregate package depends on them by semver, and the gitlinks of the submodules under `satellites/` pin the content the market site pulls. The four satellite repos publish the same version number as this repo: the satellites go first and this repo follows, and the aggregate package's dependency ranges, lock entries and gitlinks are updated together with that alignment; the step-by-step process is in the [dsh-web-release skill](../.agents/skills/dsh-web-release/SKILL.md).

| Directory | npm package | Version | Release status |
| --- | --- | --- | --- |
| packages/dsh-agents | @linxin666/dsh-agents | 0.4.22 | public |
| packages/dsh-browser-view | @linxin666/dsh-client-ui-browser-view | 0.4.22 | public |
| packages/dsh-diagrams | @linxin666/dsh-client-ui-diagrams | 0.4.22 | public |
| packages/dsh-i18n | @linxin666/dsh-i18n | 0.4.22 | public |
| packages/dsh-liangshen | @linxin666/dsh-liangshen | 0.4.22 | public |
| packages/dsh-market | @linxin666/dsh-client-ui-market | 0.4.22 | public |
| packages/dsh-plugin-manager | @linxin666/dsh-client-ui-plugin-manager | 0.4.22 | public |
| packages/dsh-remote-bridge | @linxin666/dsh-remote-bridge | 0.4.22 | public |
| packages/dsh-remote-web-ui | @linxin666/dsh-remote-web-ui | 0.4.22 | public |
| packages/dsh-session-archive | @linxin666/dsh-session-archive | 0.4.22 | public |
| packages/dsh-session-id | @linxin666/dsh-client-ui-session-id | 0.4.22 | public |
| packages/dsh-skill-explorer | @linxin666/dsh-client-ui-skill-explorer | 0.4.22 | public |
| packages/dsh-ssh | @linxin666/dsh-ssh | 0.4.22 | public |
| packages/dsh-tasks-flow | @local/dsh-tasks-flow | 0.4.22 | public |
| packages/dsh-usage | @linxin666/dsh-usage | 0.4.22 | public |
| packages/dsh-web-all | @linxin666/dsh-web-all | 0.4.22 | public |
| packages/dsh-win-bash | @linxin666/dsh-win-bash | 0.4.22 | public |
| packages/dsh-web-settings | @linxin666/dsh-client-ui-web-ui-settings | 0.4.22 | public |

## External Dependencies and Migration Notes

- No external third-party aggregate dependency: the aggregate package `dsh-web-all` does not bundle any external third-party npm plugin in `aggregate.yml`; community plugins (such as `dsh-better-sidebar`) are all installed on demand through "Settings -> Community Plugins" or `dsh plugin add`.
- Historical aggregate package naming migration: the migration from `@linxin666/dsh-web-ui-all` to `@linxin666/dsh-web-all` was completed in 0.3.3 and the old package name was deprecated; `@linxin666/dsh-web-all` is now published uniformly.
- Removal of the self-update component: `dsh-update` (`@linxin666/dsh-update`) was deleted as a whole package (2026-11-06) and is no longer published with this repo; the last version left on the registry, `0.4.15`, still resolves and is not marked deprecated; when deprecation is needed the package owner runs `npm deprecate @linxin666/dsh-update`. The plugin update capability is carried by the official plugin page version check from DSH 0.2.2-rc.1 on, and the aggregate side keeps only the `update` tombstone subpath and the `retiredPlugins` registration.
- Evolution and deprecation of the remote access component: `dsh-remote-web-ui` (`@linxin666/dsh-remote-web-ui`) was removed from the aggregate package `dsh-web-all` and entered its deprecation period (retiring silently via a tombstone export and a `retiredPlugins` registration, with deletion planned for the next version); the current version is still published as a standalone package for standalone installation during the transition; the public network and LAN access stack (relay and tunnel) has moved into `@linxin666/dsh-remote-bridge`.
- Removal of the message editing component: `dsh-message-edit` (`@linxin666/dsh-client-ui-message-edit`) was deleted as a whole package (2026-11-14) and is no longer published with this repo; the message editing and branch resend capabilities are no longer provided. That package has no settings entries, no persistence format and no wire protocol fields, so its deletion involves no user migration.

## Compatibility Boundary

All `web-ui-*` bundle ids, `dsh-web-ui-market`, `/api/dsh-web-ui-settings` and the `dsh-web-ui-settings-proxy-token` request header stay frozen. The old aggregate package migration is performed by the plugin manager's update path through a shared mapping. The Skin Center keeps its source verification path for the current workshop installs and restores the preset hook effect only when the installed manifest and the hook bytes match the reviewed generation identifier; that gate moved to the dsh-skins repo together with the Skin Center. The Workshop catalog contains the declarative `whalechan-harness` skin (local CC BY-NC-SA 4.0 asset, no execution hook), and its fine-grained generative selectors are kept as an explicitly recorded front-end rebuild compatibility boundary.

This version has fresh installation, unit migration and Linux CI mount evidence.

## Release Check Gates

```sh
pnpm sync-shared:check
pnpm typecheck
pnpm test
pnpm test:scripts
pnpm aggregate:check
pnpm runtime-deps:check
pnpm docs:check
pnpm i18n:check
pnpm market:fetch
pnpm market:check
pnpm libs:check
pnpm build
node scripts/verify-version.mjs 0.4.22
```

The mount target of the CI and release mount smoke test is `@deepseek-ai/dsh@0.2.3-alpha.2`, consistent with the minimum host version the family packages declare through `dsh.engines.dsh >=0.2.3-alpha.2`.
