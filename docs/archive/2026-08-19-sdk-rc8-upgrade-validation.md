# SDK 0.1.0-rc.7 -> 0.1.0-rc.8 Upgrade Validation Snapshot (2026-08-19/20)

A frozen record of the acceptance evidence for the dsh-web-ui official SDK cohort upgrade and the adaptation to the new features. A historical snapshot; the long-lived documentation is not modified.

## Cohort matrix

| Item | Baseline | Target |
| --- | --- | --- |
| official channel | npm latest (rc.7) | npm next (0.1.0-rc.8, published 2026-08-19T15:41Z) |
| @deepseek-ai/dsh-* | ^0.1.0-rc.7 (26 devDeps) | ^0.1.0-rc.8 |
| cordis / cordis-plugin-* | ^4.0.1 / ^1.0.6 / ^1.0.2 | unchanged |
| schemastery | ^3.18.0 | unchanged |
| host dsh CLI | 0.1.0-rc.7 | 0.1.0-rc.8 (npm global install + the 3 SDK dependencies of profile web moved up together) |
| dsh-better-sidebar | 0.13.0 (peers rc.6) | 0.14.0 (peers rc.8, published adapted to rc.8) |

## Changed files (the 10 commits on main, 6512a824d..9b9649a82)

- chore(sdk): 15 packages + shared + the template devDeps rc.7 -> rc.8; 45 minimumReleaseAgeExclude entries synchronized in step; 0 rc.7 leftovers in the lockfile.
- fix(shared): the platform seed table aligned to the rc.8 shell frozen module table (removing dsh-client-web-react / dsh-client-schema-form; the rc.8 table is exactly react, react/jsx-runtime, react-dom, react-dom/client, cordis, ui-slots, ui-primitives; evidence: dsh-web-frontend@rc.8 dist staticModules).
- test(sdk): the persistent contract shared/tests/web-platform.test.ts (the seed table = the rc.8 shell table) and scripts/inject-contract.test.mjs (the repo-wide inject set = the 8 rc.8 modules).
- test(describe-image): rc.8 adds the required maxImageDimension (host default 2000, evidence: dsh-attachment-local@rc.8).
- fix(chat-recovery,skin-center): the uSES accessor binding fix - React calls getSnapshot/subscribe as bare functions, so `this` is undefined inside the prototype methods; chat-recovery's RetrySupervisor.getSnapshot and the skin-center background/wallpaper controller getters plus subscribe became arrow properties, and SkinCenter wraps the SDK theme in an arrow as well.
  The rc.8 slot host sends this kind of crash to the console (in rc.7 it was silently swallowed by the boundary).
- feat(describe-image): the rc.8 native-image request adaptation - the settings card gains a "native image request" section (GET/POST /describe-image/native-images, with a loopback fence) that writes the inputModalities of the llm-deepseek model catalog through the official settings service; the send-hook passes through the AbortSignal and SubmitOutcome newly added in rc.8; switching invalidates the route verdict cache.
- fix(describe-image): the resolver cache is invalidated after a switch (otherwise the UI and the send hook would keep using the old verdict for up to 10 minutes).
- chore(web-ui-all): better-sidebar 0.13.0 -> 0.14.0 + docs/publish-prep.md.
- docs(archive): this snapshot.

## Validation ledger

The full gate set passed 10/10 (typecheck / test / test:scripts / build / runtime-deps:check / gallery:check / skin-center:check / community:check / aggregate:check / docs:check; the final state was run on gates8 and on several re-runs); git diff --check is clean; the diff contains no source checkout paths, no external local links and no tokens.

## Key delta classification (against the official tarball, 6 audited groups)

- packaging-only: dsh-settings / dsh-host-webserver / dsh-system-prompt / dsh-client-ui-slots / dsh-tools / dsh-scope / dsh-timeout (the .d.ts files are byte-for-byte identical).
- breaking upstream but not consumed by this repository: dsh-client-ui-settings removed the value exports, changed the constructor signature and removed load(); dsh-client-ui-conversation removed loadImage / sendSession returns SubmitOutcome; dsh-host-apiproxy made home required in host.describe.
- behavior change on the consumed surface: dsh-client-locale fallback chain zh -> en (measured: a zh browser still shows the Chinese interface); dsh-client-ui-settings refactored the settingsScope internal mirror (bind unchanged).
- upstream packaging defect: rc.8 publishes the sourceMappingURL comment but no .map (test/dev tool noise; shared/vitest.config.ts already has sourcemapIgnoreList).
- pre-existing flake (not an rc.8 regression): the dsh-ssh panel-hosts test does not handle the setError rejection after teardown; a re-run passed 3/3, and it is on record.

## rc.8 GUI acceptance evidence (host rc.8, profile web)

- The module table holds 60 entries (baseline 56): dsh-client-ui-renderer is in place, web-react / schema-form are gone, and all 8 inject modules and all 16 @linxin666 bundles are in place.
- Browser acceptance: 0 console errors and 0 failed requests at startup; the task board / SSH / git-graph / pet plugins mount at the root; the skin whale-song applies, the language is zh-CN; screenshots of the desktop and of the 390px narrow screen.
- Interaction: every section of the settings panel is in place; the skin center renders the catalog of 13 skins, the Blue Fantasy try-on works end to end (the data-dsh-skin switch) with zero errors.
- Native image request: the "native image request" section of the settings card renders -> clicking enable -> settings.yaml llm-deepseek.models gets inputModalities [text,image] -> the route verdict acceptsImages=true (after the cache invalidation fix) -> the card shows "enabled"; deepseek-v4-pro keeps its enabled state.
- better-sidebar 0.14.0 loads (the boot entry injection chain includes dsh-client-modules), and the right panel behaves normally.

## Host and profile (execution record)

- Host: npm install -g @deepseek-ai/dsh@0.1.0-rc.8; rollback: npm install -g @deepseek-ai/dsh@0.1.0-rc.7.
- profile web: dsh-client-ui-subagent / dsh-mcp-client / dsh-web-search-exa rc.7 -> rc.8; dsh-better-sidebar 0.13.0 -> 0.14.0; minimumReleaseAgeExclude synchronized in step; 0 rc.7 leftovers in the lockfile.
- 4 restarts (the upgrade, the host-side route, the invalidation fix, the sidebar upgrade), each leaving a trace in /tmp/dsh-rc8-*.log.

## Rollback

Repository: git revert (the 10 commits or a whole revert); host: npm -g back to rc.7 and restore the profile dependencies; the native-image switch is turned off with one click in the settings card (writing back inputModalities [text]).
