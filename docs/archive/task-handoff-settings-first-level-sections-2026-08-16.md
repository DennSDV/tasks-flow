# Task handoff: Web UI plugins / Skin Center / Pet promoted to first-level settings sections (2026-08-16)

A one-off record (frozen history): this file describes only the work completed and the verification conclusions at that time; the long-lived facts live in the README and docs/plugins.md.

## Change summary

- dsh-web-ui-settings: the Web UI plugin group changed from a `settings.plugin.item` card to a first-level `settings.section` settings partition (id web-ui-plugins, order 110,
  the label using the `() => ctx.locale.bind('web-ui-plugins')('title')` thunk),
  and the content still renders the grouped family plugin cards (task-board / live-stats / remote-web-ui /
  describe-image).
- dsh-pet: the pet settings card now registers a `settings.section` (id pet, order 130), with a new
  PetSettingsSection wrapper component and settings-section.module.css.
- skins/skin-center: the skin center now registers a `settings.section` (id skin-center,
  order 120), with a new SkinCenterSection wrapper component and sectionList styles.
- dsh-community-plugins: stays a card on the "Plugins" configuration page (alongside the built-in Shell /
  Agent loop / Web search), it is not promoted to a first-level menu.
- Documentation: the root README, docs/plugins.md, and the READMEs of dsh-web-ui-settings /
  skin-center / dsh-community-plugins were updated in sync; docs/screenshots/02-settings-web-ui-plugins.png was replaced with the new settings center screenshot.

## Verification (2026-08-16)

- All repository-wide gates were green: pnpm typecheck / pnpm test / pnpm test:scripts /
  pnpm docs:check / pnpm aggregate:check / pnpm community:check /
  pnpm sync-shared:check / pnpm skin-center:check.
- New tests: web-ui-settings (tests/webui-section.spec.tsx), pet
  (tests/pet-section.spec.tsx), skin-center (tests/client-apply.spec.tsx).
- Live UI check (127.0.0.1:3080, a page refresh takes effect, no need to restart dsh web): the settings sidebar
  runs General / Models / Plugins / Agent presets / Web UI Plugins /
  Skin Center / Pet in order; the Web UI plugins partition expands to show the four family cards; the skin center partition has an enable
  switch and the official default list; the pet partition has an enable switch; the plugin configuration page keeps only the Shell / Agent loop /
  Web search / Community Plugins four cards.
