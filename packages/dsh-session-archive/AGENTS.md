# Package rules for dsh-session-archive

Package-specific rules (general rules are in the root [AGENTS.md](../../AGENTS.md) and [packages/AGENTS.md](../../packages/AGENTS.md)).

## Deletion semantics (the core contract of this package)

- The physical deletion pipeline has a fixed order: archive set → workspace `sessionIds` → storage (rdb rows / session directories) → projection cache → archive ledger. An interruption only leaves a retryable state of "the list was cancelled but the data is still there", never a half deletion.
- If any member of a session family (directly selected plus all descendants) is protected (running / current session / in-flight operation) → the whole family is skipped, reason `family-protected`.
- The archive ledger (`$DSH_HOME/dsh-session-archive/archive-ledger.json`) is the single source of truth for archive time; an archived session that has no entry in the ledger is treated as "archive time unknown" and never enters automatic deletion.
- The deletion path may only come from the resolution result of `indexSessionDirs`, and `removeSessionDir` re-validates that the realpath is inside the sessions root; any path submitted by a client is illegal input.

## SDK seam constraints

- Archiving goes through the public `workspaceRegistry.archiveSession`; cancel-archiving and workspace row cleanup go through `requireState`/`setState` and the entity `mutate` (the alpha.2 runtime seam, feature-detected in `workspace-store.ts`, reporting `missing-seam` when absent, and directly rewriting the `workspace.json` file is forbidden).
- The running determination = the `running` bit of the host feed ∪ active SessionStore members ∪ the current session declared by the client; all three sources are merged in `protectedReason`.
- The automatic archive time measure = the feed's `updatedAt` (`lastActivityReliable`); the automatic deletion time measure = the ledger's `archivedAt`. Both measures are hardcoded in `core/auto-rules.ts` and must not be changed to infer from file times.

## Tests and gates

- `pnpm --filter @linxin666/dsh-session-archive test` / `typecheck` / `build`.
- The shared modules (`mount-once.ts`, `dsh-home.ts`, `host/http.ts`, `host/loopback.ts`) are sync-shared generated copies; after changing a `shared/` source run `pnpm sync-shared`.
- Changing the deletion/archive semantics must update `tests/janitor.spec.ts` and the semantic explanation in the README.
