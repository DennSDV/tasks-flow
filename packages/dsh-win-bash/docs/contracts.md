# dsh-win-bash Contracts

The detailed contracts of the Windows pinned-summary private bash. The rules of this package live in [AGENTS.md](../AGENTS.md); this document owns the detail behind them, and [PROVENANCE.md](../PROVENANCE.md) owns the payload.

## Package Shape and Availability

This package is host-only: only `src/index.ts` (host half) plus `src/shell.ts`, `src/tool.ts`, `src/background.ts`, `src/protocol.ts`, `src/runtime.ts`, `src/integrity.ts`, `src/config.ts`, and `src/dsh-home.ts` (a sync-shared generated synchronized copy, do not edit by hand). There is no `src/client/`, so `shared/tsdown.client.ts` skips the browser bundle automatically; `dsh.client` is not declared.

Availability follows only the platform, the payload and the configuration: `apply()` registers the tools directly through `registerWinBash` once the payload shipped with the package passes the `prepareRuntime` verification and the configuration passes `resolveConfig`; it queries no agent-preset registry, and it does not require the dsh-liangshen plugin row or preset to be enabled or declared. An unsupported platform (not Windows x64) or a failed payload verification refuses the mount, and an invalid configuration throws.

A registration failure is caught and logged as an error, it does not escape: `apply()` registers synchronously; a tool registration failure is caught by try/catch and logged as an error, it must not escape apply as an unhandled rejection and take down the host startup. Inside `registerWinBash` the `ctx.effect` holds the tool registration and the shell lifecycle; on uninstall the tools are unregistered first and the shells are reclaimed by `disposeAll`, leaving no registration leak.

Legacy configuration keys are ignored: if an old profile row still carries `syncWithLiangShen`, the schema no longer declares that key, `resolveConfig` ignores it without throwing, and the tools register as usual.

The tool name is fixed to `win_bash` and the row id to `dsh-win-bash`, and the row's `name` is exactly the package name. A rename collides with the host's own `bash` / `pwsh` rows, or makes the loader silently drop the other rows with the same id (see the row id discipline in [packages/AGENTS.md](../../AGENTS.md)).

## Payload and Runtime Tree

The payload shipped with the package must never fall back: the shell resolves only by absolute path inside the verified payload tree, it never looks at `PATH`. Any change that "conveniently uses the system Git's bash" violates the reason this package exists.

The runtime tree must live outside the package: `prepareRuntime` first verifies the in-package `runtime/win32-x64`, then publishes a copy to `$DSH_HOME/win-bash/runtime/<payload key>` (the key = the digest of the path and the digest in the manifest) and spawns from that copy. Once the persistent bash runs inside the package directory, the rename during a pnpm overwrite install fails (`ERR_PNPM_EPERM`), and both updating and uninstalling would have to stop the host first — that is exactly why this package must not fall back to running inside the package. The copies are content-addressed: a release that only changes JavaScript reuses the existing copy, and a copy that fails verification is rebuilt before it runs — but the reuse must first pass the mandatory integrity label verification of the next entry, a hash hit alone is no longer enough. When the cache cannot be written or there is no safe candidate root, it degrades to the verified in-package tree with a warning, and it must not refuse the mount because of that (that is an availability regression, not a security boundary); a failed payload verification is still a hard refusal. `resolveRuntime` remains the "resolve the in-package tree only" entry point, used for the payload audit and the tests.

Payload integrity is a precondition of the mount: `prepareRuntime` runs before the tools are registered (it verifies the whole `checksums.sha256`, and it verifies the tree that is about to run); changing the payload requires recomputing the manifest, otherwise the mount is refused. `PROVENANCE.md` is the single source of truth of the payload (upstream URL, digest, trimming rules, license cross-reference).

## Integrity Verification

The security metadata must be verified just like the bytes: the Windows mandatory integrity label lives in the SACL, Node's fs cannot read it, so `src/integrity.ts` uses the language-independent SDDL (UTF-16LE) printed by `%SystemRoot%\System32\icacls.exe <path> /save` to decide `(ML;...;LW)` / `S-1-16-<below 8192>`. A Medium runner starting a process from an image with a Low label gets a Low process, which cannot write into an ordinary Medium workspace; the bytes and the hash being completely identical still fail, so a `cacheReady` hash hit is not a reusable criterion. `prepareRuntime` verifies the whole existing ancestor chain and `bash.exe` in three places: before the reuse, before the publish and after the publish: a Low / Untrusted tree is neither reused, nor published, nor executed; a label that cannot be read (`unknown`) does not count as verified either. This is a general mechanism that runs on every mount, not a one-off patch of a certain payload-key directory, so a restart or an update does not keep reusing an old Low cache just because the hash matches.

The replacement location for a Low tree must still be outside the package: the candidate roots are tried in the order `cacheRoot()` (DSH home, keeping #1996 and the probe isolation) → `isolatedCacheRoot()` (per-user AppData/cache directory, the last segment derived from the `DSH_HOME` digest, so an isolated host still gets its own copy). The old Low cache completes its migration by "deprecated": the labels of the user directory are not rewritten, no administrator is required, and neither the workspace label nor the global sandbox-policy changes. `DSH_WIN_BASH_RUNTIME_HOME` can override the parent of the isolated root. When no root can be written or verified, the existing rule applies and it degrades to the verified in-package tree with a warning (stating the `ERR_PNPM_EPERM` cost explicitly); only when even the in-package `bash.exe` is confirmed Low does it hard refuse the mount with `unsafe-integrity` and name the pwsh way out, and it never silently starts a shell that cannot write the workspace. A mount-level refusal does not call `registerWinBash`, so `installPwshReplacement` installs nothing and pwsh stays, and `servingVerdict` needs no third session-level refusal reason for it.

The refusal for a restricted session is not relaxed: the contract of `assertUnconfined` in `src/tool.ts` and of `tests/sandbox-mode.spec.ts` stays as it is; the integrity verification only picks the tree at mount time and does not take part in the session mode decision.

## Shell Protocol and Results

A frame protocol change must come with a protocol unit test: the heredoc frame of `src/protocol.ts` decides the core guarantee "a command with a syntax error does not hang the shell"; the fixture of `tests/protocol.spec.ts` must be built from the bytes bash actually writes.

The recovery policy is externally visible: a shell exit, a timeout and an abort all destroy that shell, and the result or error of the next call must state that the state was lost; the shell must not be silently swapped.

The truncation facts are part of the model-visible contract: the `stdoutTruncated` / `stderrTruncated` / `stdoutLostHead` / `stderrLostHead` / `frameOverflow` / spill path computed by `src/shell.ts` must be declared in the `output.schema` of `src/tool.ts` and written by `renderResult` into the text the model reads. The visible text is the tail of the stream and the beginning may start in the middle of a half line; without that hint the model cannot tell a truncated result apart from a result that was short to begin with.

## Background Tasks and the Jobs Service

A background task must own its own process (`src/background.ts`): the persistent shell of a session lives inside the managed process scope of the subprocess provider, and destroying that scope kills every live process in it, so a task started with `&` inside the shell dies with the shell. Background work always goes through an independent pinned process + `ctx.jobs` registration, and its output goes through the pull source of the registry (`handle.collected.*.readFrom`); it must not buffer without bounds on its own.

`ctx.jobs` is only a structural mirror: this package does not depend on `@deepseek-ai/dsh-jobs` and only uses the public signature copied into the header of `src/background.ts`. When the composition has no such service it honestly refuses (`BACKGROUND_UNAVAILABLE`) and never silently degrades to a foreground execution — that would make the caller wait for the command to end and then die together with that shell. `enableRunInBackground` and "is there a registry" together decide whether that parameter is declared: declaring a capability the deployment cannot deliver is teaching the model a wrong fact.

## Sandbox Mode Contract

This tool supports `danger-full-access` only, and that is a declaration rather than a restriction of the implementation: any other mode is refused with `SANDBOX_UNSUPPORTED` before any process is started (`assertUnconfined` in `src/tool.ts`). Do not reconnect `confine()` in the name of "supporting restricted mode" — this payload does not start under a restricted token, reconnecting it only produces a shell where every command dies before main, and it makes the tool claim a boundary that never blocked a single command. The contract is pinned by `tests/sandbox-mode.spec.ts`, both the foreground and the background path included.

A policy read must carry the calling session: `sandboxPolicy.resolve({ session })`. The session's own `sandbox/mode` takes priority over the deployment default; reading without the session lets a session the user has restricted reach this shell through the deployment default. `tests/sandbox-mode.spec.ts` has a case that pins exactly this (deployment default full-access + session override read-only → it must be refused).

The measured payload boundary is that under a restricted mode the MSYS payload does not start at all: on win32 x64 / Windows 10.0.26200, `bash.exe` / `sh.exe` / `dash.exe` / `echo.exe` all die before main under a restricted token (`NtCreateDirectoryObject(\BaseNamedObjects\msys-2.0S5-<hash>): 0xC0000022`, exit code 3221225794 / 0xC0000142); system Git for Windows fails the same way (`couldn't create signal pipe, Win32 error 5`), so this is a requirement of the MSYS/Cygwin runtime on restricted tokens and not something this package's trimming caused. `cmd.exe` / `node.exe` / `powershell.exe` all work fine under the same runner, so the runner and this package's argv wiring are good, and what is unproven is any bash command under a restricted mode. This fact must not be written up as "passed".

The deleted verification is not rebuilt in the name of "restricted support": `tests/confinement.spec.ts` and `tests/confinement-live.spec.ts` used to verify "the spawned argv is the restricted one returned by confine()", and they were deleted along with restricted support. If sessions are ever to be served under a restricted mode, the precondition is first solving the fact that MSYS does not start under a restricted token (the token / SID list of the upstream `dsh-sandbox-windows-acl`), and then rebuilding those two verifications; until then any claim of "restricted mode is verified" is wrong.

## Fallback to the Native Shell

win_bash is the preferred shell, not the only shell. Every situation it cannot serve must have a visible way out to that platform's native shell tool, and both layers must hold.

The capability layer: the removal of pwsh must follow "can win_bash really serve this session", not "is it mounted". The `servingVerdict` of `src/pwsh-replacement.ts` is the only decision point, and it must cover every refusal reason of win_bash, currently two: the session mode is not `danger-full-access`; and the session has no working directory (`SessionHeader.cwd` is optional in the SDK and `tool.ts` refuses because of it — looking at the mode alone would miss this one, a session that reads as full-access yet cannot run a single command). A verdict of `unknown` (no policy service readable, no session, `resolve` throws, the mode is not in the vocabulary) is handled exactly like `refuses`, and it never removes pwsh. Missing either layer means the session sees neither pwsh nor win_bash, it has no shell at all.

The message layer: every model-visible refusal or failure (`SANDBOX_UNSUPPORTED`, `BACKGROUND_UNAVAILABLE`, no policy service, the handshake kind of `ShellUnavailableError`) must name the way out (`NATIVE_FALLBACK_HINT` in `src/shell.ts`), otherwise the model keeps retrying a shell that will not recover.

On Windows the native shell is `pwsh`: writing "bash/pwsh" is wrong, the host has only pwsh on Windows.
