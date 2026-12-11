---
name: dsh-web-community-plugin-developer
description: Develop a DSH community plugin in the contributor's own repository, and register it in the community plugin index owned by the dsh-community-plugins repository — the index is community.json at that repository's root, its gate is pnpm community:check (node scripts/community-index.cjs --check), and the pull request goes to that repository. dsh-web itself consumes the published @linxin666/dsh-client-ui-community-plugins package and reads the community content pinned by the submodule gitlink when building the market. Use when the user asks to develop a community plugin, register/index/integrate a community plugin into the dsh web GUI, update community.json, or asks how community plugins get listed in the settings page.
whenToUse: The user wants to develop or create a community plugin, register a third-party plugin in the community plugin index, update community.json, or asks how community plugins reach the "Community Plugins" list in the dsh web GUI. Not applicable to: skins (the dsh-skin-developer skill in the dsh-skins repository), pets (the dsh-pet-developer skill in the dsh-pet repository), or the development of the dsh-web family plugins themselves (follow packages/AGENTS.md and scripts/dsh-plugin-new).
disable-model-invocation: true
---

# Community Plugin Developer (dsh-community-plugins community plugin index)

The index and its gate live in the [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) repository; inside dsh-web it is the submodule `satellites/dsh-community-plugins`: the index is that repository's root `community.json`, the validation script is `scripts/community-index.cjs` (with tests), and the client code is in `src/`. The entry field contract, the generation flow and the contribution flow are owned by that repository's [CONTRIBUTING.md](https://github.com/zhu1090093659/dsh-community-plugins/blob/main/CONTRIBUTING.md) and [README.md](https://github.com/zhu1090093659/dsh-community-plugins/blob/main/README.md); this skill does not repeat them.

## 1. Path A: the plugin itself lives in the contributor's own repository

A community plugin is implemented entirely in the contributor's own repository. The index only records metadata and links to it; dsh-web does not bundle third-party code. The plugin form follows the official cordis bundle standard; see `packages/AGENTS.md` for the layering and exports conventions and `docs/plugins.md` for the points that matter when a plugin enters the aggregate bundle.

## 2. Path B: registering in the index (every command runs in the dsh-community-plugins repository)

```sh
git submodule update --init satellites/dsh-community-plugins   # get the worktree in a dsh-web clone; or clone that repository directly
git -C satellites/dsh-community-plugins checkout main          # the previous step stops at the commit the gitlink pins (detached); commit the changes to main
cd satellites/dsh-community-plugins
pnpm install
pnpm community:check   # = node scripts/community-index.cjs --check, the index drift gate
pnpm typecheck
pnpm test
pnpm build
```

How a `community.json` entry is written is defined by that repository's scripts and documentation; after editing an entry, run the gate and the tests above.

## 3. The dsh-web side

- dsh-web consumes the community plugin index through the published npm package `@linxin666/dsh-client-ui-community-plugins`; a change to an index entry is a pull request to dsh-community-plugins, not to dsh-web, and `.github/workflows/reject-non-content-pr.yml` closes pull requests aimed at the wrong repository and points them at the right one.
- The community content in the market inputs comes from the commit the submodule gitlink records; `market-inputs.lock.json` maps the community input to the repository root (`.`) of `satellites/dsh-community-plugins`.
- `pnpm market:fetch` materializes the pinned content into `.market-inputs/`: when the submodule worktree sits exactly on the pinned commit it copies it, otherwise it downloads that commit's tarball, so a clone that never initialized the submodule behaves the same.
- `pnpm market:fetch --local` materializes the commit the initialized submodule worktree currently sits on, which is how you feed your own changes into the market build; a checkout that is not on the pinned commit is ignored without `--local` (the runtime output says so). The `market/dist` built that way comes from unpinned content and must not be committed.
- Development loop: edit `satellites/dsh-community-plugins/community.json`, then run `pnpm market:fetch --local` and `pnpm market:build` and look at the market artifacts in `market/dist`; `pnpm market:check` verifies that the committed `market/dist` matches the pinned inputs.

## 4. Acceptance checklist

- [ ] The plugin itself lives in the contributor's own repository; the index only records metadata
- [ ] The `community.json` entry passes that repository's `scripts/community-index.cjs`
- [ ] `pnpm community:check`, `pnpm typecheck`, `pnpm test` pass in dsh-community-plugins
- [ ] The pull request is opened in dsh-community-plugins (not dsh-web), with the evidence that repository's CONTRIBUTING.md asks for
- [ ] When the change needs to reach the market, `market/dist` is rebuilt from the pinned content and committed, and `pnpm market:check` passes; artifacts built with `--local` are not committed

## 5. Common pitfalls

- **Committing third-party plugin code into dsh-web**: the index only records metadata; the implementation stays in the contributor's repository.
- **Opening the index change against dsh-web**: `reject-non-content-pr.yml` closes that pull request and points at dsh-community-plugins.
- **Looking for `pnpm community:check` inside dsh-web**: it is a dsh-community-plugins command and only exists after `cd satellites/dsh-community-plugins`.
- **Committing a `market/dist` built with `--local`**: it comes from unpinned content and `pnpm market:check` fails.
