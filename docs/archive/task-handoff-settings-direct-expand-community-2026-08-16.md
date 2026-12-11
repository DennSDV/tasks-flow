# Task handoff: community plugins promoted to a first-level menu + four new partitions expanded directly (2026-08-16)

A one-off record (frozen history): this file describes only the work completed and the verification conclusions at that time; the long-lived facts live in the README and docs/plugins.md.

## Change summary

- dsh-community-plugins: the community plugins were promoted from a card on the "Plugins" configuration page to a first-level settings partition
  (settings.section, id community-plugins, order 140, a label thunk),
  standing next to Web UI plugins (110) / Skin Center (120) / Pet (130).
- Direct expansion (the collapsing layer inside the first-level partition was removed):
  - shared/client/settings/PluginSettingsCard.tsx gained the two props defaultOpen (default
    true) and alwaysOpen (a static title with permanently visible content), and sync-shared synchronizes them to
    all 6 consumer packages; the pet and community plugin cards pass alwaysOpen, and the grouped task-board /
    live-stats / remote-web-ui / describe-image cards expand by default (they can still be collapsed).
  - web-ui-settings: the Web UI plugins partition became a static title + description + a list of cards, and the
    collapsible group card was deleted.
  - skin-center: the skin center card lost its collapsing header (a static header + permanently visible body), and the
    expand/collapse copy and the chevron styles were removed.
- The "Plugins" configuration page now keeps only the three built-in cards (Shell / Agent loop / Web search).
- The navigation icons: the DSH settings shell hardcodes the navigation icon by section id (models /
  agent-presets / plugins have their own, everything else gets a gear), and there is no plugin extension point for it. The plugin side uses
  web-ui-settings.module.css with stable suffix selectors ([class*="_navList"] and the like, gated by
  :has(:nth-child(8)) together with the absence of a 9th navigation cell) to hide the gear and draws a currentColor + SVG mask icon for each of the four family
  partitions (Web UI plugins = a four-cell grid, Skin
  Center = a color ring, Pet = a paw print, Community plugins = two people). The gate makes a partial installation fall back to the gear instead of
  mislabeling something; a major DSH revision (a change of the class name suffix / the navigation count) falls back to the gear as well.
  Tests: tests/nav-icons.spec.ts guards the selectors and the mask count.
- Documentation updated in sync: the root README, docs/plugins.md, the READMEs of community /
  web-ui-settings, and the settings center screenshot.

## Verification (2026-08-16)

- All repository-wide gates were green: pnpm typecheck / pnpm test / pnpm test:scripts /
  pnpm docs:check / pnpm aggregate:check / pnpm community:check /
  pnpm sync-shared:check / pnpm skin-center:check, and pnpm -r build passed throughout.
- Live UI check (127.0.0.1:3080, a refresh takes effect): the settings sidebar has eight first-level entries
  (General / Models / Plugins / Agent presets / Web UI Plugins / Skin
  Center / Pet / Community Plugins); the Web UI plugins partition expands directly to the four family cards
  (the form controls are visible); the skin center switch and the skin list are directly visible; the pet form is directly visible; the
  community plugin index and the switch are directly visible; the plugin configuration page keeps only the three built-in cards.
