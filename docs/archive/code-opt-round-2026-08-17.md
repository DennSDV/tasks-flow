# Code Optimization Round Record: 2026-08-17

A one-off task record (archived). The process: 5 read-only audit subagents listed the candidates in parallel (only performance bottlenecks /
security problems / code redundancy / maintainability, excluding new features and pointless refactoring), each item was implemented in a separate git worktree
based on the latest main, locally verified (the package-level test + typecheck, the whole-repository gates where needed)
and then rebased and merged back into main. This round merged 47 items, rejected 3 and left 1 for a human; during the round main
was pushed forward several times by other sessions / the remote, and before every merge the branch was rebased onto the latest main, with no conflicts.

## The security fixes

| Commit | Summary |
| --- | --- |
| 2de5f909 | ssh: deleting/modifying a host (host/port/user/auth/proxyJump) immediately invalidates the connection pool and the tunnels, which rules out the reuse of an already authenticated connection with the old credentials |
| 03ecccd7 | ssh: the upload byte limit is counted against the actual stream (before it only checked content-length, so a chunked upload could fill the staging disk) |
| d7dd9d4a | aionui-panel: delete/rename rejects the spellings that land on the workspace root ('.'/'./'/'sub/..', and the join keeping the trailing separator made the string comparison miss them; the relative() fallback), which prevents the whole workspace from being deleted |
| 740fa287 | aionui-panel: a drag payload is checked for the shape of a relative path before it is inserted into the draft (an external page can forge a custom MIME and inject text) |
| e0b6fe2f | remote-web-ui: the markdown safeUrl rejects the protocol-relative URLs (//host bypassed the protocol allowlist) |
| a6f82939 | community-plugins: the repo/npm fields of the install command reject shell metacharacters (two layers: the generator and the runtime guard) |

## The correctness / maintainability fixes

| Commit | Summary |
| --- | --- |
| 2997e77f | describe-image: fixes the two thinking-suffix tests that were failing in advance on main (under the mountOnce guard the unit test spun an extra setup in vain; they have been red since 84e5c119) |
| 89ae1d27 | ssh: stopTunnel wrongly killed the shared connection of the sibling tunnel with the same alias; it also fixes the orphan connection leak caused by the unconditional acquire of startTunnel (the TunnelRecord tracks the references, the sharing is decided per record, and the release happens when the last one stops) |
| 958a461b | ssh: the retry loop of withClient had no catch, so the budget was dead code - it implements the reconnection promised by the README (the retry happens only when the connection is really disconnected, a logic error is not replayed); when the exec channel closes without an exit code it is rejected instead so that the retry is triggered |
| 3d4ada1d | ssh: the recursive upload walkLocalDir uses lstat to skip the symbolic links (a link loop recursed infinitely / the bytes of the link target were transferred) |
| 9459d9a3 | scripts: the runtime-deps-check gate spun in vain (the grouping of the lib files always lacked a package.json, so it actually scanned 0 files; it now scans 26 packages and prints the count) |
| 60a02edc | live-stats: rebuild validates the new spec before it discards the old projection (an illegally hand-edited value no longer makes the projection disappear) |
| 6eab2a45 | liangshen: the latch shown in Code Mode is moved after the tools check (when it is missing it is no longer skipped permanently) |
| 22266677 | web-ui-settings: the compat scope subscription is released when the plugin is unloaded (it leaked into the singleton store forever; it also wires up BridgeScopeController.dispose) |
| 11809770 | task-board: the three duplicated normalizeTargetId places with inconsistent trim semantics are converged into one (an untrimmed id with whitespace was stored and then did not match) |
| 5161b3ad | git-graph: the SSE response stream attaches an error listener (a write during the disconnect race can no longer crash the host) |
| c2d06506 / 16eb64fe | git-graph / aionui-panel: the cleanup of the 15s timeout handle of the poll race (one timer leaked per subscriber per tick) |
| 2e638393 | describe-image: the raw route returns 404 for a malformed percent-encoding (it used to throw a URIError) |
| 934a2931 | remote-web-ui: the AbortController of session.search is wired to the closing of the request (it used to be created and discarded) |
| 34d0427e | remote-web-ui: RemoteEntry no longer mints a token inside the setState updater (a reentrant updater caused a double mint / an invalidated old QR code) |
| 81c499a6 | git-graph: GraphDialog load gets a sequence number to prevent an out-of-order overwrite |
| aa83cf48 | pet: the state polling only applies the latest response (an old response no longer rolls the snapshot back) |
| 9587ee2d | remote-web-ui: the pairing rate limit Map lazily cleans the expired windows (it used to grow without bound with the source IP) |
| f3b75f95 | scripts: the predecessor tag of release-notes changes to the ancestor semantics (it used to be sorted by version number, so a hotfix / a re-tagged tag produced a wrong range) |

## The performance fixes

| Commit | Summary |
| --- | --- |
| f3105867 | ssh: HostStore caches the parse result by mtime+size (it used to read and parse the whole disk on every list/find) |
| 59c80f55 | task-board: a cron that never matches (like February 30) caches the repair decision (it used to rescan the 366 days minute by minute, about 527,000 iterations per tick) |
| ca06d92b | aionui-panel: the document-wide MutationObserver is disconnected after a successful attach |
| 9ecaa3b2 | aionui-panel: FsService.read stats first and then reads, and the text is read within a budget of 4 bytes per character (it used to load the whole file into memory and then truncate) |
| 45ca1659 | aionui-panel: applyGrid caches the details handle (the drag no longer runs a full-tree querySelector on every frame) |
| 06ce48d8 | aionui-panel: the SCM row rendering turns busy/failed/treeExpanded into a Set (it used to be an O(n) includes per row) |
| cfdfb2de | aionui-panel: the LRU eviction of the persisted preview pre-checks the key count (it used to parse and sort everything every time) |
| 0c984678 | aionui-panel: the preview fs changes are merged into one refresh (a write storm no longer respawns git and reads the whole file per event) |
| d05787ce | aionui-panel: discard spawns git in batches (2N -> 2, a batch failure falls back to the per-item path and keeps the semantics) |
| b0bdad21 | aionui-panel: TreeRow memo gets a custom comparison (it used to be broken through by the expanded array reference and re-rendered the whole tree) |
| ee28ee3c | describe-image: the semantic cache key becomes a sha256 digest (it used the whole base64 as the key, and 32 entries could pin about 400MB) |
| a70c5912 | pet: the sprite row/track computation is lifted to the top of the effect (it used to slice repeatedly on every animation frame) |
| ac852bd1 | remote-web-ui: the npm probing of the family packages is parallelized (it used to be serial N x 10s) |
| bbba2c6a | remote-web-ui: the mobile bundle is read from the disk once per process (it used to reread about 456KB per request) |
| f97e5ca7 | remote-web-ui: the reordering is skipped when the fold result is already ordered |
| 896c9792 | git-graph: the existence check of createBranch becomes a single rev-parse (it used to list and sort all the branches) |
| aaa2354f | live-stats: the estimate of an unknown block uses a budget-decreasing replacer for a bounded serialization (it used to stringify everything and then truncate) |
| 09ec4cb2 | web-ui-settings: the bridge describe scans the seam only once per request |
| cecf7257 | community-plugins: the plugin filter is memoized (it used to break through the two downstream useMemo on every render) |
| 0f7fccd0 | scripts: pr-review reuses the module-level emoji regex + the diff is parsed only once |

## The redundancy convergence / the dead code

| Commit | Summary |
| --- | --- |
| 56d0a013 | ssh: about 60 duplicated lines of fastPut/fastGet are merged into fastTransfer |
| e7092fa8 | describe-image: readBoundedBody/readBoundedText share the drain loop |
| 189c3b8d | describe-image: the boundary check + the sniffing of the three branches of loadImage are converged into finishLoad (the local file branch also gains the recheck after the read) |
| bb60b3cc | remote-web-ui: writeJson/readBoundedJson are converged into http.ts (three route families reuse it) |
| f823db56 | pet: rowOfTrack delegates to state.rowOf (the 9-row animation table has a single source of truth) |
| fcaaa1f5 | task-board: STATUS_KEY is converged into board/status-key.ts |
| fca5735f | community-plugins: the category table is generated as COMMUNITY_CATEGORIES and the guard refers to it directly (three places could drift before) |
| 4e336bc9 | git-graph: status()/branches() share the snapshot() pipeline |
| a605ca1c | scripts: the family package traversal is converged into scripts/lib/family-packages.mjs (4 scripts reuse it) |
| 857129f0 | scripts: the consumer list of the three sync-shared pieces is extracted into a constant |
| f2bcadb1 | scripts: the dsh-skin registry scans skin.json dynamically (a scaffolded new skin is switchable at once; the dead BUNDLE_WIRED set is deleted) |
| 994af8a8 | liangshen: countWord is shared; the readEvents with no caller and with a fully buffered log is deleted |
| 91cb7df6 | aionui-panel: the always-empty ternary, the dead toast timer variable and 4 zero-reference exports are deleted |
| fec19b80 | git-graph: the unused toast.createSuccess language key is deleted |
| 75358d0f | web-ui-settings: the unused expand/collapse/empty language keys are deleted |
| 26d4b99b | remote-web-ui: the RenderMessage copy in App.tsx that nobody references is deleted |
| e0480ac5 | scripts: the scope of the dsh-skin-new scaffold is corrected to @linxin666 (it used to generate @deepseek-ai, which could not be linked/switched) |

## The rejected candidates (with the reasons)

1. **The single-flight guard of the task-board tick** (the remaining part of scheduler-tick-awaits-execution): its core claim of a "tick blocking for hours" is disproved (the watchForSettlement inside exec.run is non-blocking anyway); the overlapping ticks only cause an idempotent
   duplicate applySchedule. And any synchronously safe single-flight implementation breaks the existing synchronously observable
   semantics of the immediate tick of start() (locked by a test), so the benefit does not pay for the risk.
2. **The decode exception protection of web-ui-settings** (unhandled-decode-rejection): the spec of the BridgeScopeController
   never carries a decode (compat-settings-scope.ts:332 only passes the namespace), so the described path is currently unreachable.
3. **The early return of describe-image before a cache set** (vision-cache-set-prefix-scan): a refresh of the same key breaks the
   expiresAt prefix ordering, so the early return would miss the expired entries; and the Map is capped at 32 entries, so a full scan is negligible.

## Left for a human

- **The full incremental rework of the message folding of remote-web-ui** (mobile-fold-rebuild-per-chunk): every streaming chunk still
  rebuilds the index in O(n) (createState); changing it to a persistent FoldState across the calls touches the invalidation
  and the rebuild of the ChatView history loading / paging, which is a medium-sized behavioral refactoring and should be evaluated on its own. This round already merged the part of the benefit of "skip the reordering when it is ordered" (f97e5ca7).

## The verification

- Every item ran the package-level test + typecheck inside its own worktree (only an all-green result was merged), and it was rebased onto the latest main before the merge.
- The closing whole-repository gates: typecheck / test / test:scripts / docs:check / aggregate:check /
  gallery:check / skin-center:check all passed.
- All the worktrees were deleted, the perf/* task branches were cleaned up; the round branch is perf/code-opt-round-2026-08-17.
