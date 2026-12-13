# AGENTS.md - dsh-win-bash

DSH web GUI plugin dsh-win-bash. Package-level rules: only package-specific conventions, no repetition of the global/package-level rules from the root AGENTS.md and packages/AGENTS.md.

## Package essentials

- This package is host-only (`src/index.ts` plus `src/shell.ts`, `src/tool.ts`, `src/background.ts`, `src/protocol.ts`, `src/runtime.ts`, `src/integrity.ts`, `src/config.ts` and the generated `src/dsh-home.ts`); there is no `src/client/` and `dsh.client` is not declared: [contracts.md](docs/contracts.md#package-shape-and-availability)
- Availability follows only the platform, the payload and the configuration: no agent-preset registry is queried and the dsh-liangshen row or preset is not required; a registration failure is caught and logged as an error, and a legacy `syncWithLiangShen` key is ignored without throwing: [contracts.md](docs/contracts.md#package-shape-and-availability)
- The tool name is fixed to `win_bash` and the row id to `dsh-win-bash`, with the row `name` equal to the package name: [contracts.md](docs/contracts.md#package-shape-and-availability), [packages/AGENTS.md](../AGENTS.md)
- The shipped payload never falls back to `PATH` or to the system Git bash; the runtime tree is published outside the package to `$DSH_HOME/win-bash/runtime/<payload key>` and spawned from that copy, and an unwritable cache degrades to the verified in-package tree with a warning instead of refusing the mount: [contracts.md](docs/contracts.md#payload-and-runtime-tree)
- Payload integrity is a precondition of the mount: `prepareRuntime` verifies `checksums.sha256` before the tools register, and `PROVENANCE.md` owns the payload facts: [contracts.md](docs/contracts.md#payload-and-runtime-tree), [PROVENANCE.md](PROVENANCE.md)
- The security metadata is verified like the bytes: the mandatory integrity label is read through the SDDL of `icacls.exe`, a Low or Untrusted tree is neither reused, nor published, nor executed, and an unreadable label is not a verified one: [contracts.md](docs/contracts.md#integrity-verification)
- The replacement root for a Low tree stays outside the package (`cacheRoot()` then `isolatedCacheRoot()`, overridable through `DSH_WIN_BASH_RUNTIME_HOME`); only a confirmed Low in-package `bash.exe` hard refuses the mount with `unsafe-integrity`: [contracts.md](docs/contracts.md#integrity-verification)
- The refusal for a restricted session is not relaxed: the integrity verification only picks the tree at mount time and takes no part in the session mode decision: [contracts.md](docs/contracts.md#integrity-verification)
- A frame protocol change comes with a protocol unit test built from the bytes bash actually writes: [contracts.md](docs/contracts.md#shell-protocol-and-results)
- The recovery policy is externally visible: a shell exit, a timeout and an abort destroy that shell, and the next call states that the state was lost: [contracts.md](docs/contracts.md#shell-protocol-and-results)
- The truncation facts (`stdoutTruncated`, `stderrTruncated`, `stdoutLostHead`, `stderrLostHead`, `frameOverflow`, spill) are declared in the `output.schema` of `src/tool.ts` and written by `renderResult` into the model-visible text: [contracts.md](docs/contracts.md#shell-protocol-and-results)
- A background task owns its own process and registers it in `ctx.jobs`, with its output read through the pull source of the registry and no unbounded buffering: [contracts.md](docs/contracts.md#background-tasks-and-the-jobs-service)
- `ctx.jobs` is a structural mirror only: without the service the package refuses with `BACKGROUND_UNAVAILABLE` instead of degrading to a foreground run, and the background parameter is declared only when the deployment can deliver it: [contracts.md](docs/contracts.md#background-tasks-and-the-jobs-service)
- The tool supports `danger-full-access` only, and that is a declaration rather than a restriction of the implementation; `confine()` is not reconnected, and the contract is pinned by `tests/sandbox-mode.spec.ts` for the foreground and the background path: [contracts.md](docs/contracts.md#sandbox-mode-contract)
- A policy read carries the calling session: `sandboxPolicy.resolve({ session })`, so the session's own `sandbox/mode` outranks the deployment default: [contracts.md](docs/contracts.md#sandbox-mode-contract)
- Under a restricted mode the MSYS payload does not start at all; that measured boundary is not written up as "passed", and the deleted restricted-support verifications are not rebuilt in the name of "restricted support": [contracts.md](docs/contracts.md#sandbox-mode-contract)
- win_bash is the preferred shell, not the only one: the `servingVerdict` of `src/pwsh-replacement.ts` covers every refusal reason (mode and missing working directory), an `unknown` verdict behaves like `refuses`, and every model-visible refusal names the native way out: [contracts.md](docs/contracts.md#fallback-to-the-native-shell)

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-win-bash typecheck
pnpm --filter @linxin666/dsh-win-bash test
pnpm --filter @linxin666/dsh-win-bash build
```

When the restricted path or this package's documentation changed, also run:

```sh
pnpm test:standards    # the BDD/Given-When-Then/no-sleep discipline of new tests
pnpm docs:check        # the owning note and its sidecar agree
```
