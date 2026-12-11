# miku-pet Registration Validation Record (PR #1031)

The subject of the validation: the real DSH Web GUI verification of PR #1031 (feat(miku-pet): add Miku pet plugin package) after the branch was rebased onto
`origin/dev` (baseline 7d74275a1).
This branch completes: the same-origin guard of the /miku-pet/config write interface (the shared loopback fence) and
the route-level tests, the NOTICE.md of the Miku character rights and the license boundary of the README, and the data-dsh-part
client anchor that corresponds to the semantic-attrs contract.

## Environment

- An isolated scratch instance: DSH_HOME=/tmp/scratch1031/home, profile web,
  the aggregate package tarball is overwritten by this branch's family package pack (including @linxin666/dsh-miku-pet,
  aggregate 19 rows / 18 deps), `dsh web --port 3092` (keyless).
- Browser: headless Chromium (Playwright), desktop 1440x900 / narrow screen 390x844.

## The verification results

1. Rendering and animation: the `[data-dsh-part="sprite"]` stage renders at 220x220; two screenshots 550ms apart
   differ in bytes (52812/52713) — the frame animation is running (home-miku-sprite.png,
   animation-frame-a/b.png).
2. The hover menu and the properties: after hovering with the mouse, both `data-dsh-part="menu"` and `stat` appear
   (hover-menu-stats.png).
3. The store overlay: after clicking "Store" the `data-dsh-part="shop"` appears (shop-modal.png), and after closing it
   by clicking the overlay the count returns to 0.
4. Drag persistence: after mouse down/move(+130,+70)/up the stage moved (x 1200→1220,
   y 118→188), and localStorage `miku-pet:pos:main` was written with
   {rx:1,ry:0.306,corner:"top-right"} (after-drag.png) — the drag position
   is kept after a refresh (by design it is stored in localStorage and is not written to /miku-pet/config).
5. Saving / resetting the settings: on the Pet Config settings page the size is changed 180 → Save →
   `GET /miku-pet/config` returns {pets:[{id:"main",size:180,...}]}
   (pet-config-settings.png); after confirming "Reset to default" the configuration is emptied
   ({}; after-reset.png).
6. Narrow screen: at 390x844 the stage fits completely inside the viewport (narrow-390.png).
7. The route guard (at the unit level): the 6 items of tests/config-fence.spec.ts — a cross-site / cross-origin /
   non-loopback socket PUT or DELETE always answers 403 and writes nothing to disk; a same-origin PUT answers 200 and writes the
   sanitized configuration, a same-origin DELETE answers 200 and deletes it.
8. No pageerror in the environment; 0 console errors (outside the bootstrap phase).

## Boundary notes

- The disable/uninstall cleanup: the "Plugin list" of the plugin manager shows only the Configuration/Cordis state for the aggregate child row (include:web-ui-miku-pet),
  with no independent enable/disable control; the "Plugin manager" offers On/Uninstall only for the
  aggregate package row (uninstalling the aggregate package needs a restart to take effect). The child-row-level trigger path is not exposed in the GUI,
  so no disabled-state cleanup assertion was made; the cleanup relies on the client fiber dispose + the mountOnce
  single-instance guard, which is consistent with the rest of the repository's family plugins (an unverified item, recorded truthfully).

## Gates

After the rebase and the completion the repository gates were all green: pnpm sync-shared:check / typecheck / test
/ test:scripts / runtime-deps:check / docs:check / aggregate:check (19 rows,
18 deps) / market:check (dist up to date, 259 files).
