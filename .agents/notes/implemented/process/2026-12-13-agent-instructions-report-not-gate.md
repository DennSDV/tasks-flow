# Report the AGENTS.md sizes instead of gating them

`Status: implemented`

Supersedes [the instruction injection budget](2026-12-13-agent-instruction-injection-budget.md): the per-file and per-path ceilings it introduced are removed, while its leaf rules stay — the host profile remains untouched, the files keep their structure, and the ownership of the gate stays with `scripts/agents-budget.mjs`. That note keeps its rationale for the compression it recorded.

## Problem

The budget gate rejected a write path that the DSH core already bounds, and it rejected it at a size no part of the product enforces.

The gate shipped two limits: `FILE_LIMIT_BYTES = 8192` per file and `PATH_LIMIT_BYTES = 32768` per injection chain, and `main` returned exit 1 when either was exceeded. The 8192-byte file limit had no counterpart in the core: the core accepts a source file up to `maxSourceBytes`, which defaults to 1048576 bytes, and it ignites the whole rendered chain through its own `maxBytes` render budget (`dsh-agent-instructions/src/config.ts:14`, `config.ts:44`; the web profile keeps the base row of `maxBytes: 65536`). A file between 8 KB and 1 MiB was therefore valid for DSH and a failure for this repository.

The failure produced exactly the loop the card reported. The gate's exit 1 became a red `pnpm agents:check`, the root `AGENTS.md` told the model that "a file over budget is compressed", and the bootstrap brief told every run to keep its `AGENTS.md` section within 8192 bytes. A session adding a legitimate rule therefore rewrote and re-measured the file to satisfy a threshold that could not be satisfied without deleting rules - work that produced nothing the product needed.

The compression decision itself was sound for its own moment: it took a 78065-byte injection path down to a measured 8169 bytes. What it did not account for is that a repository-side ceiling on a file the product reads at up to 1 MiB turns every later addition into a conflict between the rule you need and the byte you have.

## Decision

The size of an `AGENTS.md` is a measurement, never a verdict.

- **No size is a failure.** `scripts/agents-budget.mjs` exports `INSTRUCTION_FILE`, the skip rules, `collectInstructionFiles`, `chainOf`, `computePathBudgets`, `worstPath`, `formatTable` and `parseArgs`; `FILE_LIMIT_BYTES`, `PATH_LIMIT_BYTES` and `oversizedFiles` are gone. The report prints each path with its bytes and the chain totals, and `main` returns 0 whether the numbers are small or large.
- **The write and read path is untouched.** Both the tool's collection of files and the core's own reading stay available at any size; only the threshold is removed, not the capability to write `AGENTS.md`.
- **The path chain is still measured.** The per-file number alone never described the cost of a deep directory, so `computePathBudgets` still sums a directory's file with every ancestor's. The difference is that the number is printed instead of compared.
- **`--root` measures another tree.** The CI mode can point the report at a directory outside the repository, so a test can prove the no-failure contract against a deliberately oversized tree without writing into the checkout.
- **Pruning moves to a separate task.** Keeping the instruction tree small over time is real maintenance, but it is scheduled work with its own rationale, not a side effect of a write. The tool's report and the root `AGENTS.md` rule both say so.

The per-path limit goes with the per-file limit because a chain total is a sum of files: leaving it in place would keep rejecting the very writes the card names, only one level up, and a session would still be told to delete rules to fit a number. The genuine bound on the injected context stays where it belongs, in the core's render budget, which drops and truncates the broadest files on overflow instead of failing the writing session.

## Alternatives considered

- **Raise the limit to 1 MiB to match `maxSourceBytes`**: rejected as the worst of both worlds. It keeps a repository-side ceiling that duplicates a core bound, and the number would drift from the core's default the first time anyone tunes it.
- **Remove the 8192 limit and keep 32768**: rejected because the two limits are the same decision at two scales. A 32 KB chain is two or three ordinary files, so the gate would keep failing the writes the card reports while looking like it had been relaxed.
- **Disable the step in the CI lane instead of changing the tool**: rejected because it hides the measurement that is still useful. The sizes stay worth reporting; only the failure had to go.
- **Make the tool a pre-commit hook that only warns**: rejected as redundant. The report already exists in the lane and on demand through `pnpm agents:list`, and a warning inside the loop returns the model to the same rewrite cycle with a softer message.

## Consequences

- `pnpm agents:check` now exits 0 on a tree whose `AGENTS.md` is far above eight kilobytes, and the report states the size and the chain totals; `scripts/agents-budget.test.mjs` pins the exit code, the absence of an over-limit marker, and the export surface, and it runs the CLI against a temporary 40 KB tree.
- The root `AGENTS.md` carries the rule as a measurement with no ceiling, and `docs/agent-instructions.md` and `docs/development.md` describe the report instead of a budget.
- The CI step keeps its place in the `static-checks` lane and its frozen context; it is renamed to `AGENTS.md instruction sizes` so the job list reads as what the step does.
- The bootstrap brief in `packages/dsh-tasks-flow/src/core/test-infra-brief.ts` no longer asks for a compressed `AGENTS.md` section: it asks for the rules a later run needs, states that a larger file is accepted, and names pruning as a separate maintenance task, so a bootstrap run cannot spend its cycles on the loop either.
- Instruction files can grow without a gate stopping them. The context cost is bounded by the core render budget; the growth itself is what the separate pruning task exists to manage.
