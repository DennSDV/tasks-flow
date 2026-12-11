# Task handoff: skin center / community plugins / desktop pet extracted into top-level settings cards (2026-08-16)

A one-off record (frozen history): this file describes only the work completed and the verification conclusions at that time; the long-lived facts live in the README and docs/plugins.md.

## Change summary

- A new standalone plugin package `packages/dsh-community-plugins` (npm name
  `@linxin666/dsh-client-ui-community-plugins`) was added: the community plugin index card moved
  out of dsh-web-ui-settings, carries its own `enabled` switch (the community-plugins settings
  namespace), and registers into the top-level `settings.plugin.item`.
- The settings cards of the skin center (packages/skins/skin-center) and the desktop pet (packages/dsh-pet) changed from registering into the `web-ui.plugin.item` child slot to registering into the top-level `settings.plugin.item`;
  the skin center gained an `enabled` switch (the skin-background namespace), and once it is off the
  try-on / apply / background controls are deactivated.
- dsh-web-ui-settings keeps the Web UI plugin group card (grouping task-board / live-stats /
  remote-web-ui / describe-image) and drops the community plugin implementation; the settings bridge allowlist
  gains the community-plugins namespace.
- The dsh-web-ui-all aggregate.yml registers the new package and cordis.patch.yml /
  package.json are regenerated; scripts/community-index and sync-shared.mjs are updated in sync.

## Verification (2026-08-16)

- All repository-wide gates were green: pnpm typecheck / pnpm test / pnpm test:scripts /
  pnpm docs:check / pnpm aggregate:check / pnpm gallery:check /
  pnpm skin-center:check / pnpm community:check / pnpm sync-shared:check.
- Isolated instance check (DSH_HOME=/tmp/dsh-verify-home + dsh web --port 3190):
  the plugin configuration page lists 7 peer entries (Shell / Agent loop / Web search / Web UI
  Plugins / Skin Center / Community Plugins / Pet); turning the enable switch of the community plugin card
  off hides the list and turning it back on restores it; the skin center switch off hides the try-on and the background controls; the pet card expands
  normally. The screenshots are kept as the session evidence and are not committed.
- The locally running dsh web (port 3080) showed the skin center and the pet promoted to the
  top level after a page refresh; the community plugins row needs a restart of dsh web to load, and the bundles
  of the current web profile duplicate liangshen / describe-image with the web-ui-all aggregate row, so the restart reports a
  duplicate loader entry id and the overlapping bundle rows have to be removed first according to the rules of the dsh-web-ui-all README.
