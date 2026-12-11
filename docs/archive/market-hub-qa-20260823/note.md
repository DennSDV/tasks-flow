# DSH Market Hub Live Verification (2026-08-23)

An isolated verification: a `dsh web` instance with a temporary DSH_HOME and an independent port (3089), the profile being the cleaned-up complete web profile
(the direct mounts of archive-manager / better-sidebar / doctor that duplicate the aggregate rows were removed), the repository linked with link: for the whole family.

## Results

- The single market family entry in the settings navigation: General settings / Models / Plugins / Agent presets / Subagents / Codex subscription / Web UI plugins /
  **DSH Market** / Archive management — the four old entries, skin center, pet, community plugins and market, no longer appear.
- The DSH Market hub: the title "DSH Market", the tabs Store (default) / Skin Center (the main skin center card: try-on / apply / background controls) /
  Pet (pet selection + state decoration) / Community plugins (a 39-entry index + the install panel).
- The default skin of a fresh install: after the first start on a clean home `skin-center-active.json` = {"active": "blue-fantasy"},
  and the blue fantasy background has been rendered on the page (screenshot).
- The store card data comes from dsh-market.com (18 skins / 2 pets / 39 plugins), and the Store tab shows the market card content.

## Found and fixed during the session

- The marketTabs observable of the hub rebuilt the array on every getSnapshot, which triggered React #185 (maximum update depth) —
  the hub slot crashed; the snapshot is now cached by entry reference and has a unit test (packages/dsh-market/tests/market-hub.spec.tsx).
- The user profile mounted archive-manager / better-sidebar / doctor directly, duplicating the aggregate rows, which made every new `dsh
  web` start fail (a duplicate archive-manager route); the three entries were removed from `~/.dsh/profiles/web/package.json`
  (package.json.bak-before-market-hub-20260823 is the backup), and the cleaned-up complete profile starts successfully.

## Screenshots

- hub-dsh-market.png: Settings → DSH Market (the tab bar + the store cards).
- tab-skin-center.png: the Skin Center tab.
- tab-shop.png: the Store tab.
