# Task handoff: aggregate package id namespace + host deduplication (2026-08-17)

> This file records the verification snapshot of the "the aggregate package and the standalone plugin package coexist" fix. Background: `dsh web` reported on start
> `duplicate loader entry id: describe-image` — the web profile has both
> `dsh-web-ui-all` (the aggregate package, which summarizes the describe-image row) and the standalone package
> `dsh-tool-describe-image` (which is itself a describe-image row).

## Root cause and fix

- The loader's EntryGroup requires the row ids to be unique; the aggregate package copies the row ids of the child packages verbatim, so a double-source install always crashes.
- Fix one (the aggregate package namespace): when `scripts/aggregate.mjs` generates, it rewrites the child row ids uniformly to
  `web-ui-*` (stripping the child package's `ui-` prefix and adding `web-ui-`) and adds a uniqueness check;
  the generated artifacts dsh-web-ui-all / dsh-skins have been regenerated.
- Fix two (host deduplication): the new shared module `shared/host/mount-once.ts` (synced by sync-shared to
  12 family plugins) makes the second host apply a no-op when the same package name is loaded from two sources; the browser half is deduplicated by package name by the official client module system and needs no handling. The semantics of the cordis `ctx.effect` are "run immediately, the return value is the disposer", so the release of the deduplication has to go through the returned disposer (the first version wrote it inside the callback body,
  which caused the mark to be cleared immediately and the two instances to still register their routes a second time; the location was proved empirically and then corrected).
- Documentation: the root README FAQ, the aggregate package README, docs/plugins.md and packages/AGENTS.md were updated in sync.

## Verification evidence

- Double-source coexistence: the web profile keeps the aggregate package + the standalone describe-image at the same time, and `dsh web` starts successfully
  (the log says `dsh web: http://127.0.0.1:3080`), HTTP 200; before the fix it crashed with
  `duplicate loader entry id` and then with `webserver: duplicate prefix route "/describe-image"`.
- A single aggregate install: in `dsh --profile web --dump-config` the describe-image row is unique and
  the `web-ui-remote-web-ui` configuration row carries `autoTunnel: true` again.
- Gates: `pnpm typecheck` / `pnpm test` / `pnpm test:scripts` / `pnpm docs:check` /
  `pnpm aggregate:check` / `pnpm skin-center:check` / `pnpm gallery:check` /
  `pnpm community:check` were all green.
- Profile migration: the `remote-web-ui` configuration row of `~/.dsh/profiles/web/cordis.patch.yml`
  changed to `web-ui-remote-web-ui` (the patch overlay matches by id, so an aggregate source has to use the new id).

## Caveats

- The user profile keeps "a single aggregate install": the standalone describe-image was removed (the backup is
  `package.json.bak-describe-image-dedup-20260816233100`).
- The working tree contains the version bump of a parallel session (0.1.18 → 0.1.20, 22 package.json files,
  written at 23:40), which is unrelated to this change, so it has to be separated from this change on commit or its ownership confirmed first.
