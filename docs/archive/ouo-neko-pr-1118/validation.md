# OUO Neko Registration Validation Record (PR #1118)

The subject of the validation: the real DSH Web GUI integration verification of PR #1118 (feat(pet): add OUO Neko v2 companion) after the branch was rebased onto
`origin/dev` (baseline ad3f49e99).

## Environment

- An isolated scratch instance (it does not affect the running dsh web / ~/.dsh): DSH_HOME=/tmp/scratch1118/home,
  profile web (bundles: @deepseek-ai/dsh-base + @deepseek-ai/dsh-web-app),
  `dsh plugin --profile web add file:<the rewritten aggregate tarball>`, with all family packages provided by this branch's
  pnpm pack (including @linxin666/dsh-pet 0.3.3).
- Service: `dsh web --port 3091` → http://127.0.0.1:3091 (keyless; the first-run wizard is skipped by clicking
  "Configure later" to skip the API key configuration).
- Browser: headless Chromium (Playwright), 1440x900.

## Verification results

1. Registry: the same-origin `GET /api/pet/pets` of the page returns 5 entries, with `ouo-neko` listed first,
   and the manifest `sprite2d.atlasRows: 11` (9 animation rows + 2 look rows); the tracks include
   idle / running-right / running-left / waving / jumping / failed / waiting /
   running / review, and atlasUrl=/pet/ouo-neko/spritesheet.webp.
2. The settings selector: Settings → the "Pet" card on the left. (Screenshot 62; the option list is in the script output:
   Inherit / OUO Neko / Whale Girl (original) / Whale Girl (refined) / Koda / Zhixia.)
3. Switching: after selecting "OUO Neko" and clicking Save, `GET /api/pet/state` returns
   `pet.id=ouo-neko` and `name=OUO Neko`. (Screenshot 63.)
4. Sprite switching: the background of the floating sprite switches from the whale-girl atlas to
   `url(.../pet/ouo-neko/spritesheet.webp)`, with the same position and size (148x160).
5. Animation: two screenshots of the same area 700ms apart differ in bytes (37819 vs 38339) — the frames advance
   in the real GUI (screenshots 61-a / 61-b).
6. The atlas and the look rows: the browser canvas decodes /pet/ouo-neko/spritesheet.webp →
   1536x2288 (8 columns x 11 rows, 192x208 cells); the 16 look cells of rows 9/10 have
   non-empty alpha (11339-16023 pixels per cell, all > 0).
7. Console/page errors: none (pageerror: 0, console error: 0). The diagnostics of the pet settings card
   concern only the v1 compatibility of the user directories koda/zhixia (unrelated to this case).

## Gates

After the rebase the repository gates were all green: pnpm typecheck / pnpm test (including the full dsh-pet) /
pnpm docs:check / pnpm aggregate:check / pnpm market:check (dist up to date, 259 files).
