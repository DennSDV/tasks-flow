# Development Workflow (development)

dsh-web is the plugin monorepo of DeepSeek Harness Web (skins exist as asset packs of the "skins" plugin). This document defines the contributor's daily workflow; repository rules are in the root [AGENTS.md](../AGENTS.md), package-level rules are in [packages/AGENTS.md](../packages/AGENTS.md), and documentation standards are in [AGENTS.md](AGENTS.md).

## Environment Preparation

- Node.js ^24.22.3 || >= 26.13.1 and pnpm 11;
- Dependencies resolve the official NPM SDK (registry.npmjs.org). When still using private scope authentication you need the `NPM_TOKEN` environment variable (put the real token only in the environment variable, never commit it); token configuration goes into the user-level `~/.npmrc`, and the project `.npmrc` keeps only scope mappings (see [plugins.md](plugins.md)).

## Branch Model

- `dev`: the development branch (the integration branch), the uniform target of local development and remote PRs; before committing / opening a PR, sync the latest upstream code with `git fetch origin && git rebase origin/dev`.
- `main`: the stable branch, which only receives code merged from `dev` that passed the tests; after `dev` passes verification, the maintainer merges it into `main` (the release tag is still cut from `main`).

## Daily Loop

```sh
pnpm install
pnpm build             # build the whole repo
pnpm dev:watch         # watch and rebuild browser artifacts (the dsh web host refreshes the GUI itself)
pnpm typecheck         # whole-repo type check (native compiler)
pnpm lint              # syntax-level lint (Oxlint, needs no type program)
pnpm test              # whole-repo unit tests
pnpm test:standards    # test discipline gate (BDD structure / deterministic time / assertion quality)
pnpm docs:check        # documentation consistency (links / README / single-language rule)
pnpm i18n:check        # English/Russian key-set parity plus the CJK leak audit
pnpm emoji:check       # pictograph audit of hand-written sources
pnpm agents:check      # instruction sizes of the AGENTS.md files and of each injection path (a report, never a failure)
pnpm libs:check        # verifies the committed lib/ artifacts match the source fingerprints
pnpm coverage:check    # coverage ratchet (Tier 2, bounded concurrency per core count, cap of two)
```

## Repository Commands

```sh
pnpm run deps:install   # pnpm install --ignore-scripts, then pins node_modules/@deepseek-ai to the host DSH tree
pnpm test:scripts       # tests of the repository tools under scripts/
pnpm aggregate:check    # the generated aggregate package matches packages/dsh-web-all/aggregate.yml
pnpm market:fetch       # materialize the pinned skin / pet / community content into .market-inputs/
pnpm market:check       # the committed market/dist matches the generated one
pnpm deploy:market      # deploy the committed market artifacts
node scripts/dsh-plugin-new <name>          # scaffold a new package
node scripts/link-profile.mjs               # link the local family and the satellite packages into the DSH profile
```

`deps:install` is the dependency install entry point because of the host SDK pin (see [the host SDK pin note](../.agents/notes/implemented/process/2026-11-01-host-sdk-pin-and-install-entry.md)): when a complete host SDK tree is available, `node_modules/@deepseek-ai` is a symlink into that host installation and pnpm cannot write through it, so the script detaches the pin, installs and pins it back. A plain registry install is the supported CI and incomplete-host fallback.

Two packages commit their build output under `lib/` (`dsh-market`, `dsh-web-all`); the satellite repositories keep the same rule in their own CI. After changing the `src/` of either committing package, rebuild with `pnpm build`, record the new fingerprints with `pnpm libs:write`, and commit the refreshed `lib/` together with `scripts/lib-artifact-fingerprints.json`; `pnpm libs:check` is the gate. A child plugin's client sources stay out of the aggregate's fingerprint, so a child's `src/` change moves only that child's own `lib/`. The rule is owned by [the committed lib artifact note](../.agents/notes/implemented/process/2026-09-12-committed-lib-artifact-gate.md).

Market site changes must also commit the regenerated `market/dist`; the committed artifacts are never rebuilt in CI (`market:check` verifies their consistency, `deploy-market.yml` deploys them). The build order is: build `market/shell` first (its dist is git-ignored), then `node scripts/market-build` to refresh `market/dist` (`tryon/` copies the shell build, `tryon-assets/` is derived with Skin Center `transformSkinCss`), and deploy with `node scripts/deploy-market`. In a clean checkout without the shell dist, `market-build --check` verifies the committed `tryon/` against its hash manifest instead of rebuilding.

Before committing a change, run at least `pnpm typecheck && pnpm lint && pnpm test && pnpm test:standards && pnpm docs:check && pnpm i18n:check && pnpm agents:check`; when the aggregate package or the market is involved, run the matching `pnpm aggregate:check` / `pnpm market:check`; the gates for skins, pets and the community plugin index run in their own standalone repos; CI runs all gates in full. `agents:check` reports the instruction sizes and never fails over one, because the instruction files carry no per-file ceiling: keeping them pruned is a scheduled task of its own, not a condition of a write.

## Testing and Gates

Business test discipline is a repository contract, mechanically enforced by `scripts/test-standards.mjs`, with the rules and their rationale written in the script header: `no-arbitrary-sleep` (for deterministic time use `vi.useFakeTimers()` with `advanceTimersByTime()` or `waitFor` with a timeout, never `setTimeout` / `sleep` waits), `no-ad-hoc-mock` (no `vi.mock` / `vi.spyOn` patching, inject a fake implementation or use the real backend), `bdd-title` (`it` / `test` titles start with the role under test, e.g. `user ...`), `given-when-then` (the test body states the precondition, the action and the observable result), `call-count-only-assertion` (asserting only the call count is not verification), `tautological-assertion` (`toBeDefined()` and the like merely restate that a value exists).

Historical tests are recorded as "file -> rule -> count" in `scripts/test-standards-baseline.json`: a new test file starts from a zero baseline and all rules apply immediately; the counts of existing files may only go down, and after a fix run `pnpm test:standards:write` to tighten the baseline. When an exception is genuinely needed, write `test-standards-allow: <reason>` at the end of the offending line or in a comment block at the head of the file, the same convention as `i18n-allow:`.

Repository tool tests (`scripts/`) are bound only by the mechanical rules, while business behavior tests (`packages/`, `tests/`) are subject to all rules; put pure algorithm unit tests in the former and user-visible behavior in the latter.

The coverage ratchet is executed by `scripts/coverage-gate.mjs`: it runs `vitest --coverage` per package and records lines / statements / functions / branches in `scripts/coverage-baseline.json`; it fails as soon as any metric is more than 0.5 percentage points below the baseline (instrumentation itself jitters by about 0.04 percentage points, hence the tolerance), and after an improvement run `pnpm coverage:write` to tighten it. All packages resolve to vitest 4.x; the six packages that ship their own vitest also declare `@vitest/coverage-v8` of the same major version, while the remaining packages get it through the root devDependency resolved by Node; upgrading a package's vitest major version must upgrade its provider in lockstep, otherwise the gate fails outright instead of skipping silently. The gate passes `--coverage.excludeAfterRemap`: build artifacts that inline third-party dependencies (such as the aggregate package's shell bundle inlining `@deepseek-ai/schemastery` and cosmokit) would otherwise count the dependencies' own unmapped files into that package, dropping dsh-web-all from about 92% to about 51%. Generated copies do not count toward the coverage of the package they belong to: the MANIFEST of `scripts/sync-shared.mjs` copies the modules of `shared/client/settings` and `shared/host` byte-for-byte into the consuming packages, and the gate derives `--coverage.exclude` from its `copyEntries()`, removing every copy under `packages/<package>/` from that package's denominator (a uniform rule rather than a per-file pick, so new copies in the MANIFEST take effect automatically); behavioral evidence for the shared source lives in `shared/tests` (`settings-form`, `mount-once`, `plugin-settings-card`, `range-bubble`, etc.), run by the shared package's own vitest as part of `pnpm test`, and the trade-off is described in [coverage counts only the package's own code](../.agents/notes/implemented/testing/2026-10-27-coverage-covers-own-code.md). The baseline must also hold on the CI side: tests that only run conditionally inside a package (such as benchmark cases skipped when `dsh` is not in PATH, or real startup cases skipped when no installed host can be resolved) make the local coverage higher than the Linux runner's, and when the two sides disagree, record the lower CI value.

The gates have two layers: `ci.yml` is the PR gate, splitting all checks into three parallel lanes — `Static checks` (text rules / lint / type check / build), `Unit tests` (four shards) and `Consistency gates` (consistency of committed artifacts and documentation) — which are then aggregated by the `CI checks` job that keeps the old name, so the wall-clock time of a required check is the maximum of the three lanes rather than their sum; `nightly.yml` is Tier 2 and adds the evidence a single PR run cannot see — the coverage ratchet and three consecutive full test runs (flake detection). Reproduce a single shard locally with `node scripts/test-shard.mjs <shard> 4`; the shard split and the weight table are in `scripts/test-shard.mjs`; the trade-off rationale is in the [CI optimization checklist](../.agents/notes/implemented/process/2026-10-14-ci-parallel-lanes-and-optimization-checklist.md).

The task board tests a card of this repository with the same set: the test passport `.dsh-tasks-flow/test.json` names `node scripts/board-test.mjs`, and that runner holds the gate list as data (`CHECKS` runs a gate, `OMITTED` states why a CI step is not judged in a disposable checkout), so the Test column and the test doctor cannot be green on a branch with a red CI gate. `scripts/board-test.test.mjs` compares both lists against the `run:` steps of `ci.yml` and fails when a gate appears in CI without being answered here; the rule and its trade-offs are in [the board test covers the CI gate set](../.agents/notes/implemented/testing/2026-12-14-board-test-covers-the-ci-gate-set.md). Gates that need the host SDK pin, a build, a browser or fetched market content report `skipped` with the reason rather than being run or dropped.

The storage in the test environment is fixed once and for all by `shared/vitest.setup.ts` (Node 25 defines `globalThis.localStorage`, and that stub would survive into the DOM tests; the mechanism is described in that file's header); a package's own vitest setup must hook into it — use `shared/vitest.config.ts`, import `shared/vitest.setup.ts`, or add it to the copy list in `scripts/sync-shared.mjs` — otherwise that package runs the degraded path on Node 25 and its coverage comes out lower.

Auditing failure paths is a delivery requirement of business features, and each of the following branches must have its own test, or its unreachability must be stated in the delivery notes: concurrency and idempotency (duplicate submission, races, lock expiry), resource exhaustion (insufficient balance, out of stock, rate limiting), infrastructure failures (deadlock retry, transaction rollback, dropped connections), third-party failures (a fake implementation returning 500, gateway timeout, circuit-breaker degradation), and validation and security (cross-tenant access, signature tampering, illegal state transitions).

Every package carries tests that pass under `vitest run`, and the repository gate `pnpm test` runs them all; a behavior change comes with tests, while the smoke tests of the pure UI presentation layer may be relaxed to lightweight mount assertions. The tests live in the package's `tests/` directory, and a test file never depends on fixtures from a DSH source checkout. The aggregate carrier package `dsh-web-all` may have no unit tests, but the aggregate generator keeps a `--check` consistency gate (the check mode of [scripts/aggregate.mjs](../scripts/aggregate.mjs)).

## Common Tasks

### Reviewing Remote PRs

Maintainers can use `node scripts/pr-review.mjs` to review external PRs in batch locally (several at once, such as `--open` to review all open PRs): first it runs the static hard checks (a size cap of 10,000 added and 10,000 deleted lines rejects a PR outright, committing dependency caches and secrets is forbidden, emoji scan, mandatory PR template fields, secret scan, CI file protection), then it builds and verifies on a workspace worktree following the CI gate sequence (the sequence is identical to `.github/workflows/ci.yml`). The worktree is created at `~/remote-e2e/pr-<N>` (reused for the same head and kept after the run to ease troubleshooting) and is cleaned up periodically with `pnpm pr:review --cleanup` or manually with `rm -rf ~/remote-e2e`.

The template hard checks for external PRs include "test evidence and upstream sync" and "visual fix requirements": the contributor must provide evidence of their own local testing, plus evidence that the tests pass again after syncing the latest upstream `dev` branch; text-only changes need no screenshot, but visual fixes / user-visible changes must include a screenshot, and a visual fix must be done with a multimodal model that supports image input (pure text models such as deepseek-chat / deepseek-reasoner / gpt-3.5 are rejected outright). A miss is a REJECT; `.github/workflows/pr-contribution-rules.yml` blocks it on the CI side as well (comment plus a red check).

PRs for skins, pets and the community plugin index go to their own standalone repos (`.github/workflows/reject-non-content-pr.yml` closes PRs filed against the wrong repo), and the corresponding checks run in those repositories' own CI; this repo's hard checks and visual fix requirements apply only to the changes this repo accepts. See the script header comment for usage and verdict semantics; `pnpm pr:review --help` shows all options.

### Modifying the shared Runtime Modules

shared/ is the only source of truth for cross-package modules such as settings cards, polling guardrails and DSH_HOME resolution; the files with the same name inside the packages are synced copies generated by scripts/sync-shared.mjs. After changing a shared source, run node scripts/sync-shared.mjs and commit the copies along with it; the drift gate of pnpm test:scripts prevents copies from drifting.

### Adding a Plugin Package

```sh
node scripts/dsh-plugin-new <name>   # generates the packages/<name>/ skeleton
```

Then register the package in the aggregate package as described in [plugins.md](plugins.md) (the `patchFrom` and `deps` of aggregate.yml) and run `node scripts/aggregate.mjs` to regenerate the aggregate package. A new package must ship one English `README.md` and tests.

### Adding a Skin

The skeletons and contract checks for skins and pets run inside their own standalone repos (dsh-skins / dsh-pet); this repository consumes the npm packages they publish, and the market content comes from the dsh-skins submodule (the pins are in [market-inputs.lock.json](../market-inputs.lock.json)). Preview images are written by `scripts/capture-previews` directly into that submodule's working tree:

```sh
node scripts/capture-previews <id>   # retakes satellites/dsh-skins/skins/<id>/preview/{light,dark}.jpg
pnpm market:fetch                    # after the submodule gitlink points at a new commit, the cached inputs expire and are rematerialized
pnpm market:build                    # refreshes the market artifacts (market/dist)
node scripts/skins-montage.mjs       # re-lays out the root README skin overview image (docs/images/skins-montage.png)
```

The preview images are committed with the skin sources in the dsh-skins repo, and this repo then commits the submodule's new pin and `market/dist`, with `pnpm market:check` verifying that the two agree. To see the market effect before committing to dsh-skins, use `pnpm market:fetch --local --force` to read the submodule working tree; a `market/dist` generated from unpinned content must not be committed. Skin enablement exclusivity is managed by the `dsh-skin use` command in the dsh-skins repo (an atomic client switch that does not touch cordis.patch.yml); the skin-center npm package ships only `blue-fantasy`, and the remaining skins are installed by the user on demand via the Workshop into `$DSH_HOME/skins/<id>/`.

### Local Verification (mounting into dsh web)

```sh
node scripts/link-profile.mjs      # links the whole family into the web profile
dsh plugin --profile web add link:<absolute repo path>/packages/dsh-web-all
dsh web                            # after the restart the plugin entry appears in the sidebar
```

## Release

The release process is described in [publish-prep.md](publish-prep.md) and .github/workflows/release.yml: pushing a vX.Y.Z tag triggers the release, the tag is the single source of the version, and `scripts/verify-version.mjs` verifies that every package's version matches the tag before the release.

### Multi-Agent Parallel Development Resource Discipline

Multi-subagent concurrent workflows (such as wave batch implementation and parallel worktree development) share the CPU and memory of the same machine with the local DSH Web GUI. The concrete concurrency hard limits, worktree management and anti-stall rules are in [multi-agent-resources.md](multi-agent-resources.md).

## Running the DSH Service

- The DSH service currently running (`dsh web` and its host process) must not be interrupted or restarted during a session: no `kill` / `pkill` / `SIGTERM`, and no replacement instance taking over its port.
- A change that only takes effect after a service restart is not restarted by the agent; the delivery report marks it as "requires the user to restart the DSH service before it takes effect". Verifications that do not disturb the service (page refreshes, read-only probes) are unaffected.
- A verification host instance uses its own `DSH_HOME` (by convention `/tmp/dsh-verify-<topic>`) and every process it starts is stopped within the session, because the task board ledger allows only one writer. A shared service reporting a foreign occupant is handled by attributing the pid first and terminating only processes this probe can attribute: [2026-10-02-shared-dsh-home-probe-isolation](../.agents/notes/implemented/process/2026-10-02-shared-dsh-home-probe-isolation.md).

## Architecture and Cross-Package Guidance

- The architecture overview and the full-picture diagrams are in [architecture.md](architecture.md);
- The new plugin scaffolding and the bundling process are in [plugins.md](plugins.md);
- The anonymous install telemetry mechanism is in [telemetry.md](telemetry.md);
- The localization contract is in [i18n.md](i18n.md).

## Documentation Discipline

- When a change touches behavior described in a README / AGENTS.md / docs/, update the documentation in the same PR;
- A package keeps exactly one English `README.md`; there is no pairing side to sync and no `pnpm docs:write-pair` step;
- One-off records (task handoffs, validation snapshots) go into `docs/archive/`, not into the long-lived docs directory.
