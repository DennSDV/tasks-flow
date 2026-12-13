# Agent Note: The instruction injection budget is controlled repository-side

Status: implemented

> Superseded by [report the AGENTS.md sizes instead of gating them](2026-12-13-agent-instructions-report-not-gate.md): the per-file limit of 8192 bytes and the per-path limit of 32768 bytes are removed, so the gate no longer rejects or compresses a file. The leaf decisions recorded here stand: the host profile stays untouched, the instruction files keep their structure and their ownership, and `scripts/agents-budget.mjs` remains the tool. This note keeps its rationale for the compression it measured.

## Problem

Every session in this repository pays for the instruction files the DSH core
injects, and the payment is not visible in the repository: the core discovers
`AGENTS.md` files from the project root down to the session working directory,
plus the directories a touched file passes through, and renders them into the
prompt under a byte budget. The mechanism and its levers are described in
[the workspace instruction injection document](../../../../docs/agent-instructions.md);
this note owns the decision about what this repository does about the spend.

The measured worst injection path was 78065 bytes: the root `AGENTS.md`
(16948 bytes) plus `packages/AGENTS.md` (12433 bytes) plus
`packages/dsh-tasks-flow/AGENTS.md` (48684 bytes), the chain of a session
working inside that package. The core's own render budget for the project
chain is 65536 bytes, so that path does not fit and the renderer drops the
broadest files first (`dsh-agent-instructions/src/render.ts:377-384`). The
session then works without the root rules, and nothing in the prompt says
which rules were dropped beyond one marker line.

The levers the core offers are few, and the two that would bound the spend
directly both belong to a host configuration layer outside this repository:
`maxBytes` and `maxSourceBytes` on the `agent-instructions` row. The base
profile row ships `maxBytes: 65536`
(`dsh-base/cordis.patch.yml:314-317`), and the user patch layer of the
installed web profile carries no `agent-instructions` entry, so that base row
applies unchanged.

The per-file cap deserves its own warning because it fails silently: a file
larger than `maxSourceBytes` is not truncated, it is ignored, and the model
sees the instruction as if it did not exist
(`dsh-agent-instructions/src/files.ts:387-397`, `files.ts:478-488`). A
repository that expects a rule to be present cannot verify it by reading the
prompt.

## Decision

The instruction files stay in place and keep their names; their content is
compressed to at most 8 KB per file, and a repository-side size gate holds
every injection path at most 32768 bytes.

### The gate

The gate is the `scripts/agents-budget.mjs` script; it is wired into the package
scripts as `pnpm agents:check` and `pnpm agents:list`, and this note owns the
decision to bound the injection spend and the decision to leave the host
configuration alone.

`scripts/agents-budget.mjs` walks the repository, collects every `AGENTS.md`
and measures the two budgets: 8192 bytes per file, and 32768 bytes for the
instruction chain of one directory, that is the sum of the AGENTS.md of that
directory and of every ancestor directory up to the repository root. The chain
sum is computed the way the core computes it (`descendantDirsBetween` in
`dsh-agent-instructions/src/files.ts`), so the number the gate reports is the
number a session pays; the report names the worst chain in the tree, which is
the case a per-file limit cannot see.

The gate is a pure read. `pnpm agents:check` (CI mode) writes nothing to disk,
prints its report and its failure lines on stderr and exits 1 when a budget is
exceeded; `pnpm agents:list` prints the human report on stdout and is the
default mode; exit code 0 means every file and every chain is within budget.
Out of scope for the measurement, and excluded in the script header:
`node_modules/`, `.git/`, `.market-inputs/` (generated market content) and
`satellites/` (the satellite repositories are separate projects whose
instruction files are not injected by this repository's sessions and are not
this repository's to compress).

The gate runs in the `static-checks` lane of `ci.yml` as the step
`AGENTS.md instruction budget`, next to the other rule gates. It creates no
job, renames no job and adds no required check context, so the four frozen
contexts keep their meaning and the job-record count of a run stays where it
was. In the terms of the [CI checklist note](2026-10-14-ci-parallel-lanes-and-optimization-checklist.md)
it advances item 12 (batch small checks, applied inverted): the check is a
step inside an existing lane rather than a lane or a job of its own, and the
required wall clock does not move by the length of a lane.

`scripts/agents-budget.test.mjs` covers the gate's rules inside
`pnpm test:scripts`: the out-of-scope paths, the chain sum, the per-file
marker, the worst-path selection and the command-line contract.

The host configuration is not touched. The human decision of 2026-12-13 is
that the web profile keeps the base row: neither `maxSourceBytes` nor
`maxBytes` is overridden there. The installed web profile
(`~/.dsh/profiles/web/cordis.patch.yml`) carries no `agent-instructions` row
at all, so the effective values are the base ones: `maxBytes: 65536` and the
default `maxSourceBytes: 1048576`
(`dsh-agent-instructions/src/config.ts:14`).

Two reasons keep the profile out of this change. `maxSourceBytes` fails
silently: a file above the limit is dropped whole and the model is not told,
so a limit set below the size of the root `AGENTS.md` would switch off the
whole root rule layer without a word, and a silent loss of rules is worse than
their volume. `maxBytes` bounds only the rendered chain and never decides
whether a specific file is read, so raising it grows the spend of every
session and buys nothing once the files fit the budget. The real control lives
where the content is written: the repository-side gate. A side effect is that
the host profile stays untouched, so no restart of the DSH service is needed.
The installed host tree is not a DSH source checkout and this repository never
modifies a host installation.

A compression that keeps the file names but drops the wording of a rule
would move the cost rather than remove it, so the compression target is the
content, not the file set: the rule structure of every file survives, and
the rule text is rewritten tighter.

## Alternatives considered

- **Disable the `agent-instructions` row in the web profile.** Rejected. The
  row is the only producer of the injected instruction set, so disabling it
  removes the root `AGENTS.md` together with the nested ones: the session
  loses the repository layout, the command list, and the branch and commit
  rules, and the nested package rules that
  [packages/AGENTS.md](../../../../packages/AGENTS.md) explicitly requires
  stop being injected as well. The spend falls, and so does every rule that
  the spend was carrying.

- **Delete or rename the nested `AGENTS.md` files so that only the root file
  is injected.** Rejected for the same reason in a narrower form: the package
  rules stop being injected while the root file keeps costing its full size.
  The nested files are not overhead to remove, they are the content that
  [packages/AGENTS.md](../../../../packages/AGENTS.md) asks a package to
  carry, and the same loss of per-package rules follows.

- **Raise `maxBytes` on the row so that the whole chain fits.** Rejected. It
  grows the spend instead of bounding it: the budget would have to cover the
  worst path and then some, every session in the repository pays the larger
  number, and the problem returns as soon as the files grow again. It also
  cannot repair the silent drop of an oversized file, because that limit is
  per file and independent of the render budget.

- **Lower `maxSourceBytes` so that an oversized file is dropped on purpose.**
  Rejected. It produces exactly the silent absence described in the problem
  section, and it would hit the largest and most specific files first - the
  ones whose rules a package needs most. The size is controlled where the
  content is written instead.
- **Only a per-file limit.** Rejected: it cannot see the case the gate exists
  for. A tree whose files are each small still costs every session tens of
  kilobytes, because the chain sum is the number the core pays, and no single
  file looks guilty. The chain sum is therefore the number the gate bounds.
- **Let the gate write a baseline file and compare against it.** Rejected. A
  baseline is a second home for the budget, it drifts as soon as a file is
  edited, and it needs a write step in a gate that runs in CI on a read-only
  checkout. Two fixed numbers, one per budget, are the whole contract and
  are reviewable in the script header.
- **A separate top-level CI job for the gate.** Rejected. The four required
  check contexts are frozen by the repository ruleset, so a new top-level
  context would either be unobserved by branch protection or force a
  ruleset change. The gate is a pure read of the working tree that needs no
  dependency and no build, so it belongs with the other rule gates of the
  static lane, as a step of an existing lane.
- **Gate the satellite repositories from this repository.** Rejected.
  `satellites/` holds other projects whose instruction files are their own,
  and their content is committed there and pinned here as a gitlink. A budget
  that this repository enforced over another repository's files would fail on
  a change this repository cannot make.
- **Count tokens instead of bytes.** Rejected. The injection cost is a byte
  budget of the prompt payload, the ratio between bytes and tokens varies
  with the content, and a byte number is the one an author can check while
  editing the file.

## Consequences

- The worst injection path moves from 78065 bytes to 24211 bytes through the
  content itself (the root file 8169 bytes, `packages/AGENTS.md` 7983 bytes
  and `packages/dsh-tasks-flow/AGENTS.md` 8059 bytes), and the gate keeps it
  under the 32768-byte limit: a file above 8192 bytes or a path above 32768
  bytes fails the repository check rather than the session.
- The instruction files stay load-bearing. A package that carries
  cross-directory rules keeps its own `AGENTS.md`, and the compression target
  is the wording, so a rule that matters stays present in a form the model
  can follow.
- The host profile stays exactly as the host ships it. A future decision to
  override `maxBytes` or `maxSourceBytes` in the web profile is a host
  configuration change with its own note, and it would replace the row config
  wholesale rather than merge into it.
- The measurement is reproducible without a running session: the chain is
  the sum of the `AGENTS.md` files from the project root down to the working
  directory, which is what the gate computes.
- The mechanism itself, and the levers the core exposes, are documented in
  [the workspace instruction injection document](../../../../docs/agent-instructions.md).
  This note owns the decision; that document owns the description.
- The preset that reads the workspace instruction files itself mirrors the
  same numbers, including the 1 MiB source cap and the 65536-byte budget
  ([the liangshen agents-md note](../feature/2026-09-12-liangshen-agents-md-in-system-prompt.md));
  the compression of this repository's files applies to that reader as well.
