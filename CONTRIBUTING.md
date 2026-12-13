# Contributing Guide

Welcome to contributing code to dsh-web (the DSH Web GUI plugin and skin bundle). This file is the contributor's entry point; all rules and mechanisms of the repository are defined in [AGENTS.md](AGENTS.md) (and its layered instructions), and AGENTS.md wins in case of a conflict.

## Branches and Merge Flow

- `dev` is the development branch (the integration branch): local development and remote PRs both target `dev`; once the tests pass on `dev`, a maintainer merges it into `main`.
- After a PR is opened, `.github/workflows/auto-assign-pr-reviewers.yml` assigns reviewers automatically based on the "PR category" checked in the PR description: the matching collaborator is set as the owner and asked for a review, and an unmatched PR falls back to `defaultRoute`; Wallpaper Engine / WebGL / renderer code lives in the [dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository, so this repository only keeps its issue category. The routing rules are in [PR_TRIAGE.md](PR_TRIAGE.md).
- Merge gates: `dev` / `main` require all 4 required checks to be green (`CI checks`, `plugin-mount`, `Validate PR contribution evidence`, `guard-agent-notes`), and **no human approval is required**; a collaborator with write permission may merge on their own once the checks pass (including their own PR), without waiting for a maintainer approval.
- `main` is the stable branch: it only receives code merged from `dev` that passed the tests.
- Only `dev` is synchronized locally and remotely: `git fetch origin dev`, then rebase or merge the local `dev` onto `origin/dev`. `main` / `origin/main` must not be used as the sync source or the rebase target of the local `dev`, and an agent never syncs to `main` or rewrites the local `dev` history with it.
- Always open a PR with `dev` as the base, never with `main`.

## PR Scope: Content Contributions Live in Separate Repositories

### Temporary Open Window (from 2026-10-27)

- This is a temporary window: the standard policy does not change because of it, and the behavior returns to the standard policy once the window closes.
- During the window: apart from the four kinds of content contributions, external PRs are no longer auto-closed and can be submitted directly; documentation-only PRs are accepted too.
- The evidence requirements are unchanged: the template required fields and `pr-contribution-rules.yml` still validate them, and a PR missing evidence gets a comment asking for it rather than being closed.
- How to restore: set `ACCEPT_EXTERNAL_PRS` at the top of `.github/workflows/reject-non-content-pr.yml` and `.github/workflows/reject-docs-pr.yml` back to `'false'`; the behavior then matches exactly the state before the temporary window.

### Standard Policy

This repository **no longer accepts** any direct PR from external contributors. All four kinds of content contributions are submitted in their own repositories (the table below); for anything else, open an issue first; PRs covering plugin features, documentation, tests, or maintenance are not accepted as direct submissions either.

- **Plugin applications (community plugin index registration)**: third-party plugins are implemented by their authors in their own repositories following the official cordis bundle standard, and then registered in the [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) repository — by appending an entry to the `community.json` at the root of that repository, validating it with `pnpm community:check`, and submitting it with that repository's PR;
- **Skin additions (new skin inclusion)**: a new skin is submitted as a pure asset to `skins/<id>/` in the [dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository, and is then included in the dsh-market.com server we deploy (the Workshop store) for users to install on demand — **not part of the default install**: the skin-center npm package ships only `blue-fantasy`, and new skins are installed on demand by the user through the Workshop into `$DSH_HOME/skins/<id>/`. **Low-quality skin PRs are not accepted** (no backdrop, only a simple recolor, and obvious style problems such as missing dark mode, insufficient contrast, or misaligned layout); refine the styles and attach light / dark try-on screenshots before submitting;
- **Pet additions (new pet inclusion)**: add them under `assets/<id>/` in the [dsh-pet](https://github.com/zhu1090093659/dsh-pet) repository following the pet contract (`pet.json` manifest plus the sprite sheet, with optional voice pack / preview / decorations), and submit them with that repository's PR.
- **Preset additions (agent preset inclusion)**: add `presets/<id>/` (`preset.yml` plus `agent.cordis.yml`) in the [dsh-presets](https://github.com/zhu1090093659/dsh-presets) repository following its [presets README](https://github.com/zhu1090093659/dsh-presets/blob/main/presets/README.md) publishing format, register the entry in `catalog.json`, and it is included in the dsh-market.com server we deploy (the Workshop) for users to install on demand — **not part of the default install**. A preset is code: its composition can mount npm plugins, load files from the preset directory, and run `!!js` expressions, and once enabled it runs inside the DSH host process, so the review focuses on what the composition actually loads and what it is used for.

PRs submitted to this repository under the categories above are closed by `.github/workflows/reject-non-content-pr.yml` and redirected to the matching separate repository; PRs outside those scopes are auto-closed as well (documentation-only PRs are handled by `reject-docs-pr.yml`); PRs from the repository owner, bots, and write-permission collaborators (maintainers) are not subject to this restriction.

## Remotes and Push Safety

- The only remote of this repository is `origin`, pointing at `https://github.com/DennSDV/tasks-flow`; no other remote may be added, and the repository metadata (such as the About description) must not be modified. The owner keeps `origin` as the cloud backup of this work, so pushing is expected: push the local `dev` to `origin/dev` once the merge gates are green, and push a card branch when its work must not be lost from the disk.
- The url and the pushurl of `origin` must never be repointed at a fork or at a third-party repository: a pull request fork flow left `remote.origin.pushurl` pointing at the author's fork, and the next `git push origin dev` then silently went to the wrong repository. A push to a contributor fork uses a one-time named remote (`git remote add <name> <fork-url>`) or a direct URL, and before every push both the fetch and the push url of `git remote -v` must point at the canonical repository.
- In a fresh checkout, install the push protection hook: `ln -sf ../../scripts/git-pre-push-guard.sh .git/hooks/pre-push`. It is installed side by side with the gitlink guard (`scripts/git-pre-push-gitlinks.sh`); the script header explains how to chain them.
- A pull request is not a mandatory flow: changes are committed directly to `dev` by default (a local commit is enough, push `origin/dev` when needed), and a pull request is opened only when the review or the merge process requires it. A pull request always targets `dev` and fills in the scope, the change type, the upstream sync, the AI disclosure, the local test evidence and the user-visible evidence according to [.github/pull_request_template.md](.github/pull_request_template.md).
- Package registry changes also update [docs/publish-prep.md](docs/publish-prep.md) and regenerate `packages/dsh-web-all/aggregate.yml` with `node scripts/aggregate.mjs`.

## Development Prerequisites

- Node.js >= 22 and pnpm 11;
- Plugins are built only on the official NPM SDK (`@deepseek-ai/*`); **modifying DSH source code is forbidden**, and so is pointing a tsconfig at any DSH source checkout;
- Authentication: keep the token in the user-level `~/.npmrc`, and leave only scope mappings in the project `.npmrc` (see [docs/plugins.md](docs/plugins.md)).

## Quick Start

```sh
git clone https://github.com/DennSDV/tasks-flow.git
cd dsh-web
git checkout dev                                 # development baseline: the dev branch
git fetch origin && git rebase origin/dev        # sync the latest dev before committing / opening a PR
pnpm install
pnpm -r build
pnpm typecheck && pnpm test && pnpm docs:check   # must pass before committing
```

The four satellite repositories (`dsh-skins` / `dsh-pet` / `dsh-community-plugins` / `dsh-presets`) are attached as git submodules under `satellites/`, and the market build fetches their content at the commit pinned by each gitlink. Checking them out is not needed by default: run `git submodule update --init satellites/<repo>` only when you need to edit a satellite repository's content in place. That command leaves the working tree at the commit pinned by the gitlink (detached HEAD); to commit a change, first switch to that repository's default branch: `git -C satellites/<repo> checkout main`. When the checkout stays at the pinned commit, `pnpm market:fetch` copies that working tree directly; when the checkout has left the pinned commit (a branch was switched, or your own change was committed), the default run warns explicitly and still builds from the pinned commit, and only `pnpm market:fetch --local` reads that working tree — a `market/dist` built that way comes from unpinned content and must not be committed.

**Changes to a satellite repository must be committed in the satellite repository.** `satellites/<repo>` is an independent git repository, so file changes written there are not picked up by this repository's `git add`: staging only this repository leaves their working tree dirty (`git status` shows `m satellites/<repo>`), and the next checkout or cleanup may lose them. After finishing a satellite repository change (including the regenerated `lib/` that ships with the sources):

1. Commit in the satellite repository: `git -C satellites/<repo> add -A && git -C satellites/<repo> commit`;
2. **Push that commit to the satellite repository's remote**: `git -C satellites/<repo> push origin main`;
3. Come back to this repository and commit the new gitlink: `git add satellites/<repo> && git commit`.

All three steps are required — committing only the satellite repository leaves this repository pointing at the old commit, so other checkouts and the market build still read the pre-change content; committing only the gitlink does not hold at all (the satellite repository's commit is the thing being pinned). Skipping step 2 is the most insidious: the locally checked-out working tree sits at that commit, `pnpm market:fetch` copies it, the build succeeds as usual, but the tarball fallback used when fetching content addresses that commit by SHA alone, so a commit that exists only locally makes every fresh clone and every CI `pnpm market:fetch` receive an `HTTP 404` — the one run that moved the pin succeeds and masks the failure of every later run. Acceptance and gates for changes inside a satellite repository run in that repository's own CI (see its `AGENTS.md`).

The push hook [scripts/git-pre-push-gitlinks.sh](scripts/git-pre-push-gitlinks.sh) blocks such a push before it happens and prints the repair command; the installation method and the trade-offs are in [the gitlink push guard](.agents/notes/implemented/process/2026-10-20-gitlink-push-guard.md).

**The `main` branch of a satellite repository is protected by the branch ruleset**: only the repository owner and collaborators with write permission may push directly; other contributors must open a PR against that repository's `main` and merge it after its CI job turns green. The ruleset always requires a PR and forbids force pushes and deletion, and it does not require human approval; the exemption list and the decision are in [the satellite branch push policy note](.agents/notes/implemented/process/2026-10-04-satellite-main-branch-push-policy.md).

**Which copy of a satellite the desktop host reads**: the aggregate bundle declares these four satellite packages by semver (`^0.4.6`), so `pnpm install` points the symlinks under the aggregate package's `node_modules/@linxin666` at the published tarballs in the pnpm store. When the desktop host resolves the external rows contributed by the aggregate patch rows, it starts from the aggregate package's own node_modules — committing only the satellite repository and restarting still loads the published old code in the GUI. After checking out the satellite content for local development, run `node scripts/link-profile.mjs` again: it repoints those store links at the local satellites (only when that satellite has a built `lib/` and its version satisfies the declared range), and restarting DSH then applies the change.

## Commit Convention

Commit message format `type(scope): subject`, where type is `feat` / `fix` / `chore` / `docs` / `test` / `refactor` / `perf`, scope is the package name or topic, and `(#123)` is appended to the subject when an issue is referenced. Example: `fix(tasks-flow,ssh): hide composer under active panel (#76 #87)`. Emoji in commit messages are forbidden (a repository-wide rule).

## Pre-PR Checklist

1. **All gates green**: `pnpm typecheck` / `pnpm test` / `pnpm test:scripts` / `pnpm docs:check`; additionally run `pnpm aggregate:check` / `pnpm market:check` when the aggregate package or the market is involved.
2. **Documentation sync**: changing a package README must keep its English README updated in the same PR; every package keeps exactly one English `README.md`, with no Chinese twin, no pairing record, and no language switcher line.
3. **No emoji**: code, comments, documentation, and commit messages must not contain emoji (CI checks the whole tree).
4. **One-off records** (task handoffs, validation snapshots) go into `docs/archive/`, not into the long-lived documentation directory.
5. **Fill the PR template**: summary, packages involved, **PR category (required, it decides which collaborator the PR is auto-assigned to)**, type, latest-code confirmation, AI coding disclosure, repository rules check, local validation results; **test evidence and upstream sync are required**: provide evidence of your own local testing, plus evidence that the tests pass again after syncing the latest upstream `dev` branch (`git fetch origin && git rebase origin/dev`). Text-only changes need no screenshot; **visual fixes / user-visible changes must attach screenshots** (a visual fix needs a screenshot of the finished state or a before/after comparison), and a visual fix must be done with a multimodal AI model that supports image input — visual PRs fixed with a text-only model (such as deepseek-chat / deepseek-reasoner / gpt-3.5) are not accepted. PRs missing the above evidence are not accepted.
6. **AI coding disclosure**: when using AI coding, honestly disclose the model and the tools in the PR template.

## How the Four Kinds of Content Contributions Work

### Plugin Applications (Community Plugin Index Registration)

The plugin is implemented in the contributor's own repository (official cordis bundle standard: `dsh.bundle.patch` pointing at `cordis.patch.yml`, a `dsh.client` browser half, built only on the `@deepseek-ai/*` NPM SDK, without modifying DSH source code), and then registered in the [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) repository: append an entry to the `community.json` at the root of that repository, validate it with `pnpm community:check`, and submit it with that repository's PR.

### Skin Additions (New Skin Inclusion)

Generate the pure-asset skeleton (without package.json) in the [dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository with `node scripts/dsh-skin-new.cjs <id>`, validate it with `node scripts/dsh-skin.cjs`, and complete it per the skin contract (skin.json v2, skin.css token remapping, optional patches.css / hooks.mjs / assets/), produce `preview/{light,dark}.png` as the repository README requires, and submit it with that repository's PR once `pnpm skin-center:check` passes. The skin is included in the dsh-market.com server we deploy (the Workshop) for users to install on demand, and it is not part of the default install (see the PR scope above).

### Pet Additions (New Pet Inclusion)

Pets have moved to their own repository [dsh-pet](https://github.com/zhu1090093659/dsh-pet): add one under `assets/<id>/` following that repository's README pet contract (`pet.json` v2 plus an 8-column x 9-row sprite sheet, with optional `previews/`, `voice.json`, and state decorations), complete the normalized tests for that manifest and the build artifacts in that repository, keep that repository's English README updated, and submit it with that repository's PR after `pnpm test` and `pnpm typecheck` pass there.

### Preset Additions (Agent Preset Inclusion)

Presets have moved to their own repository [dsh-presets](https://github.com/zhu1090093659/dsh-presets): copy `presets/_template/` to `presets/<id>/` following that repository's CONTRIBUTING (the directory name is the preset id and must match `^[a-z0-9][a-z0-9-]*$`, with the official built-in ids reserved), edit `preset.yml` (display copy, single-line scalars) and `agent.cordis.yml` (the composition, with the service row placed in a group that has an isolate realm), register the entry in `catalog.json` (id / author / version are required), and submit it with that repository's PR after `pnpm preset:check` and `pnpm test` pass there. The market build reads that repository's `presets/` through the submodule pin, so after a preset is merged there a maintainer still has to move the `satellites/dsh-presets` gitlink in this repository and rebuild `market/dist` for it to reach dsh-market.com. Once enabled, a preset runs inside the DSH host process, and the PR description must explain what the composition mounts and why.

### Scope Boundaries

Adding a new built-in plugin package or a brand-new feature is not a content contribution: only issues are accepted, and after confirmation a maintainer implements them (the scaffolding commands such as `node scripts/dsh-plugin-new <name>` are for maintainers). When adding or removing packages internally, or changing the skin manifest, update the release manifest snapshot in [docs/publish-prep.md](docs/publish-prep.md) at the same time.

## Documentation System

The repository uses layered instructions (progressive context); read them as needed before writing code / documentation:

| File | Content | When to read |
| --- | --- | --- |
| [AGENTS.md](AGENTS.md) | Layout, commands, global conventions, development and contribution flow | Every session |
| [packages/AGENTS.md](packages/AGENTS.md) | Package-level rules: SDK constraints, bundle shape, test discipline | Before changing packages/ |
| [docs/AGENTS.md](docs/AGENTS.md) | Documentation standards: structural layering, writing rules, i18n pairing | Before writing documentation |
| Each package's `AGENTS.md` | Rules specific to that package (such as the dsh-ssh security model) | Before changing the matching package |
| [docs/architecture.md](docs/architecture.md) | Architecture overview and the runtime panorama | When you need the overall architecture |
| [docs/plugins.md](docs/plugins.md) | Rules for adding a new plugin to the bundle and the scaffolding | When adding or reshaping a plugin |
| [docs/development.md](docs/development.md) | Day-to-day development and release flow | When you need the details |
| [docs/i18n.md](docs/i18n.md) | The localization contract (one language per document) | When changing a README |

## Release

Releases are triggered by a maintainer pushing a `vX.Y.Z` tag (`.github/workflows/release.yml`), and the tag is the single source of the version; `scripts/verify-version.mjs` validates that every package version matches the tag. Contributors do not need to care about releases, but when adding a package they must keep the package version aligned with the repository's release cadence.

## Issues and Discussions

- Bug reports and feature requests are submitted with the [issue template](.github/ISSUE_TEMPLATE/standard_issue.yml); bugs use the "Bug report" form (which applies the `bug` label automatically) and need a screenshot, a smoke test, and the referenced code;
- For community discussion see the "Community" section of the root README;
- Before opening an issue, search by label (`bug` / `enhancement` / `question` / `good first issue` / `duplicate`) and search for keywords to confirm there is no duplicate;
- The label system, categorization rules, and closing flow are in [ISSUE_TRIAGE.md](ISSUE_TRIAGE.md);
- Resolved, duplicate, or answered issues are closed by a maintainer with an explanation; to keep following up, comment on the issue or reopen it.
