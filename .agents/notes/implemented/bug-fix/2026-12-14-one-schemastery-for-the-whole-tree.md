# Agent Note: The tree resolves one schemastery, the version the host runs

Status: implemented

## Problem

The board test of this repository runs in a disposable checkout of the base branch, and its typecheck lane was red there while it was green in this machine's own tree. Two causes sat behind that difference, and both were the tree standing on the difference between two dependency resolutions instead of on its own code.

The first cause was a test that read the tool service of a context through a cast that named a shape the SDK cohort of the checkout declares. `packages/dsh-tasks-flow/tests/review-mask-face.spec.ts` cast `ctx.get('tools')` straight to `{ getAll: () => readonly unknown[] }`, and TypeScript checked that cast against the tool service of the cohort the checkout resolves: the lockfile pins `0.2.3-alpha.2`, whose tool service declares no `getAll`, while the tree this machine develops against carries `0.2.3-alpha.3`, whose tool service does. The cast now goes through `unknown`, exactly as the board's own lookup does (`resolveToolService` in `packages/dsh-tasks-flow/src/index.ts`): the service is found by name, so the shape a deployment serves is what the case asserts on, not what the cohort of the checkout happens to declare.

The second cause was schemastery itself. The workspace manifests ask for `~3.20.0-alpha.1`, and the SDK cohort of this repository resolves `3.20.0-alpha.4` through its own peer graph, so a fresh install carried two copies of one library in one tree. A plugin schema was then built from one copy while the type the host read came from the other, and `tsc -b` refused to name the inferred type of the schema: TS2883 in `packages/dsh-remote-web-ui/src/index.ts`, "the inferred type of `Config` cannot be named without a reference to `Schema`". The host tree of this machine has no such split, which is why the lane was green here and red in every clean checkout.

## Decision

`pnpm-workspace.yaml` overrides `@deepseek-ai/schemastery` to `3.20.0`, the version the running host itself has, so the resolution result is uniform across the tree and agrees with the pinned tree the plugin is developed against. The manifests keep their own range; the override only makes the resolution result uniform, the same contract the client cohort overrides already follow.

## Alternatives considered

- Annotate the schema of `dsh-remote-web-ui` with the type TypeScript asked for. Rejected: the schema of that package is deliberately left to inference, because a volatile field's parsed output is a live reference while its accepted input stays the plain value, and the annotation the two sides would need rejects the schema the Host must be given. The defect was in the resolution, not in the schema.
- Pin the tree to `3.20.0-alpha.4`, the version the SDK peers resolve. Rejected: the host runs `3.20.0`, so the tree and the host would still disagree, and a fresh install would again differ from the tree this machine develops against.
- Keep the two copies and let every package that touches a schema carry its own annotation. Rejected: it spreads a resolution defect over the sources and leaves the next schema to trip over it.

## Consequences

The typecheck lane of the board test is green in a clean checkout of the base branch again, and the whole passport command passes there (the `team-hub` lane reports `skipped`, because this machine has no Go toolchain).

A fresh install of this repository now resolves schemastery to `3.20.0` in every importer; the `minimumReleaseAgeExclude` list carries that version, so the cooldown guard does not reject it.

## Required verification

- `pnpm install --lockfile-only --no-frozen-lockfile` leaves exactly one `@deepseek-ai/schemastery` version in `pnpm-lock.yaml`.
- `pnpm typecheck`, `pnpm lint`, `pnpm test:standards`, `pnpm docs:check`, `pnpm i18n:check`, `pnpm build` and `pnpm test` pass in the working tree.
- The board's test doctor for this workspace reports `passed` on the base branch.
