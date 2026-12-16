# dsh-web Repository Instructions

A monorepo of DeepSeek Harness Web GUI plugins; skins ship as asset packs of the skins plugin through the Workshop. Every plugin is an independent Cordis bundle mounted through `cordis.patch.yml` and profiles. Never modify a DSH source checkout.

Before changing `packages/`, read [packages/AGENTS.md](packages/AGENTS.md). Before editing documentation, read [docs/AGENTS.md](docs/AGENTS.md).

## Repository Layout

- `packages/`: the feature plugins and the `dsh-web-all` aggregate; the Skin Center, Pet plugin, community plugin index and preset center live in their own repositories (`dsh-skins`, `dsh-pet`, `dsh-community-plugins`, `dsh-presets`), mounted here as npm packages and `satellites/` submodules: [docs/architecture.md](docs/architecture.md)
- `satellites/`: those four repositories as git submodules; a gitlink pins the commit the market build reads and [market-inputs.lock.json](market-inputs.lock.json) maps each market input to it; push the content there first, then move the gitlink: [CONTRIBUTING.md](CONTRIBUTING.md)
- `shared/`: sole source of truth for the client build preset, the browser platform seed table and the cross-package runtime source; the copies `sync-shared.mjs` generates into packages are never edited by hand. `scripts/` holds the maintenance tools, `docs/` the long-lived documentation, `market/` the dsh-market.com site: [docs/architecture.md](docs/architecture.md)
- Adding a plugin to the family: [docs/plugins.md](docs/plugins.md)

## Common Commands

The command set (`pnpm deps:install`, `build`, `test`, `typecheck`, `lint`, `test:standards`, `docs:check`, `agents:check`), the gates, the host SDK pin, the `lib/` fingerprint rule, the market build order and the DSH service rules: [docs/development.md](docs/development.md).

## CI

`dev` and `main` observe four required check contexts, frozen by the ruleset: `CI checks`, `plugin-mount`, `Validate PR contribution evidence`, `guard-agent-notes`; never rename those jobs, and `CI checks` fans in the parallel lanes. The lanes: [docs/development.md](docs/development.md). A CI change states which item of the [CI optimization checklist](.agents/notes/implemented/process/2026-10-14-ci-parallel-lanes-and-optimization-checklist.md) it advances, or why not.

## Repository Rules

- Mount plugins only through `cordis.patch.yml` and profiles; TypeScript must not reference a DSH checkout; only official `@deepseek-ai/*` SDK packages are used. New packages use the `dsh-` prefix and the `@linxin666/dsh-*` npm scope, client UI packages `@linxin666/dsh-client-ui-*`; keep `NPM_TOKEN` in the environment, the project `.npmrc` holding only scope mappings: [docs/plugins.md](docs/plugins.md)
- Use `shared/tsdown.client.ts`; the build preset is not copied into a package: [docs/architecture.md](docs/architecture.md)
- No emoji in code, comments, documentation, UI text, scripts or commit messages; every package keeps one English `README.md`, and `README.zh.md` and `README.i18n.yaml` must not come back: [docs/AGENTS.md](docs/AGENTS.md)
- Market API trust: a client-asserted header such as `x-dsh-market-client` is not a trust boundary; anonymous likes stay Turnstile-gated and go through one D1 batch: [docs/architecture.md](docs/architecture.md)
- Keep each fact in its owning document; documentation is updated when behavior changes and temporary handoffs go to `docs/archive/`: [docs/AGENTS.md](docs/AGENTS.md)

## Development Workflow

- For implementation and maintenance tasks, load [dsh-web-agent-coding](.agents/skills/dsh-web-agent-coding/SKILL.md) and the focused skill it selects.
- Temporary files of a run never land in the checkout: a card run writes gate logs, dumps, screenshots and scratch files to `.dsh-tasks-flow/artifacts/<cardId>/`, a disposable directory, and ad-hoc work outside the board runs in a one-off directory outside the repository; the repository root and the card directory keep only the card's work: [run-artifacts](packages/dsh-tasks-flow/docs/features/run-artifacts.md), scratch-directory rules [dsh-web-web-qa](.agents/skills/dsh-web-web-qa/SKILL.md).
- Browser or GUI verification uses the mounted browser tools; Playwright is the fallback mount gate `pnpm test:mount`: [dsh-web-web-qa](.agents/skills/dsh-web-web-qa/SKILL.md).
- [Agent Note rules](.agents/notes/README.md) own decision-record requirements; the coding skill owns context use, delegation, failure recovery, navigation, and task-specific validation.
- Code navigation goes through the knowledge graph first (`query_graph`, `get_node`, `get_neighbors`, `shortest_path`, `god_nodes`, `get_community`, `get_pr_impact`); a broad query is only the start — descend to the concrete symbols with `get_node` and `get_neighbors` before opening files, and do not search again for what the graph can name; the files stay authoritative, the graph is refreshed with `graphify update .` after a change batch: [dsh-web-agent-coding](.agents/skills/dsh-web-agent-coding/SKILL.md).
- Before modifying an existing subsystem, search `.agents/notes/implemented/` for the Owning Note and review its constraints and rejected alternatives: [.agents/notes/](.agents/notes/README.md).
- A code change in the Wallpaper Engine / renderer domain notifies its owner Aa728848 (EDDYCRAZY-CC); that code now lives with the Skin Center in [dsh-skins](https://github.com/zhu1090093659/dsh-skins). Domain ownership and reviewer routing: [CONTRIBUTING.md](CONTRIBUTING.md), [PR_TRIAGE.md](PR_TRIAGE.md).
- The running DSH service is never interrupted or restarted by an agent; a verification instance runs under its own `DSH_HOME`, its processes stopped inside the session: [docs/development.md](docs/development.md).

## Branches, Commits, and PRs

- The only remote is `origin` (`https://github.com/DennSDV/tasks-flow`); url and pushurl are never repointed at a fork, a push to a contributor fork uses a one-time named remote, and a fresh checkout installs the push protection hook: [CONTRIBUTING.md](CONTRIBUTING.md)
- `dev` is the integration branch and the only branch this repository synchronizes; rebase on `origin/dev` before submitting a PR, and `main` / `origin/main` is never the sync source or the rebase target: [CONTRIBUTING.md](CONTRIBUTING.md)
- Use Conventional Commits `type(scope): subject` (`feat`, `fix`, `docs`, `test`, `refactor`, `chore`) and no emoji: [CONTRIBUTING.md](CONTRIBUTING.md)
- Changes are committed directly to `dev` by default; a PR is not mandatory — open one only when review or merge requires it; a PR targets `dev` and follows [.github/pull_request_template.md](.github/pull_request_template.md): [CONTRIBUTING.md](CONTRIBUTING.md)
- Before pushing a `satellites/` gitlink, the pinned commit must already exist on that remote; the hook `scripts/git-pre-push-gitlinks.sh` blocks the push: [CONTRIBUTING.md](CONTRIBUTING.md)

## Release

Only an explicit current release request authorizes publication; CI repair, credentials, and enabled workflows do not. Follow [dsh-web-release](.agents/skills/dsh-web-release/SKILL.md) for versions, dev-to-main integration, tag gates, npm switching, and release notes, and [docs/publish-prep.md](docs/publish-prep.md) for the package set and the gates; ad-hoc version edits are forbidden.

## Instruction Layers

- This file: repository layout, commands, and cross-repository rules; the implementation workflow lives in [dsh-web-agent-coding](.agents/skills/dsh-web-agent-coding/SKILL.md), the Agent Note decision records in [.agents/notes/](.agents/notes/README.md).
- [packages/AGENTS.md](packages/AGENTS.md): package-level SDK, bundle, and testing rules; package-level `AGENTS.md` files add package-specific constraints.
- [docs/AGENTS.md](docs/AGENTS.md): documentation structure, writing, and i18n rules.
- [packages/dsh-tasks-flow/AGENTS.md](packages/dsh-tasks-flow/AGENTS.md): the task board plugin rules; per-capability contracts in [packages/dsh-tasks-flow/docs/features/](packages/dsh-tasks-flow/docs/features/).

## Instruction Sizes

- `AGENTS.md` files have no size ceiling: a file is written and read at any size, and [scripts/agents-budget.mjs](scripts/agents-budget.mjs) reports their sizes and the size of each injection path instead of rejecting a file.
- The mechanism and the numbers: [docs/agent-instructions.md](docs/agent-instructions.md); the decision: [the instruction size note](.agents/notes/implemented/process/2026-12-13-agent-instructions-report-not-gate.md).
- Keep each file focused because the context it costs is real, not because a gate rejects it: the detail moves into the owning document and a one-line rule with a link stays.

Keep each rule in its owning file. Prefer short rules and links over duplicated explanations.
