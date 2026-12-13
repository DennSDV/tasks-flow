# Workspace Instruction Injection

The DeepSeek Harness core injects `AGENTS.md`-compatible instruction files into every session. This document describes that mechanism and the levers that control it. The repository-side decision that keeps this repository's injected instructions small is recorded in [the Agent Note on the instruction injection budget](../.agents/notes/implemented/process/2026-12-13-agent-instruction-injection-budget.md); the gate that enforces it is [scripts/agents-budget.mjs](../scripts/agents-budget.mjs), described in the same note.

Source paths below are relative to the installed host tree, `node_modules/@deepseek-ai/` inside the `@deepseek-ai/dsh` installation. The instruction plugin is the package `dsh-agent-instructions`.

## What the core injects

The instruction plugin discovers instruction files and projects them into the session as a user-role message whose source kind is `agent-instructions`; the rendered text is wrapped in a `<system-reminder>` frame (`dsh-agent-instructions/src/render.ts:16-17`, `render.ts:326`). The baseline is composed at the first pre-step of a session and inserted immediately after the claimed message batch (`dsh-agent-instructions/src/index.ts:330-356`). Every later successful `read`, `write`, or `edit` tool result reconciles the directories between the working directory and the touched file (`dsh-agent-instructions/src/index.ts:358-374`, `dsh-agent-instructions/src/state.ts:302-304`).

Two instruction chains exist. The **user-global chain** holds `AGENTS.md` under the harness home and under the shared agents root (`dsh-agent-instructions/src/render.ts:131`, `files.ts:336-354`). The **project chain** holds the files found in the repository itself.

## The base frame: project root down to the working directory

The project root is found by walking upward from the working directory until a directory contains one of the configured project root markers; the default marker set is `.git` (`dsh-agent-instructions/src/config.ts:11`, `files.ts:232-247`). When no marker exists anywhere above the working directory, the working directory itself is the project root.

The base frame is every directory of the chain from that project root down to the working directory, broadest first (`dsh-agent-instructions/src/files.ts:255-268`, `files.ts:359-365`). In each directory the plugin probes, in order, the configured base candidates `AGENTS.md` and `CLAUDE.md`, then the local overlay candidates `AGENTS.local.md` and `CLAUDE.local.md` (`dsh-agent-instructions/src/config.ts:12-13`, `files.ts:360-365`). Every existing candidate in a directory is loaded, and candidates whose trimmed content duplicates an earlier candidate of the same directory collapse onto the earlier one (`dsh-agent-instructions/src/files.ts:430-446`).

## The on-touch rule

A tool execution counts as a touch when the tool is `read`, `write`, or `edit`, the execution succeeded, and its arguments carry a `file_path` (`dsh-agent-instructions/src/index.ts:75-83`, `index.ts:358-364`). For each touch, every directory strictly between the working directory and the touched file's own directory is added to the injected set (`dsh-agent-instructions/src/state.ts:302-304`, `files.ts:276-283`). A touched file outside the working directory contributes nothing, because the descendant list is empty for a path outside its root.

The effect: a session that works inside a nested package eventually carries that package's own `AGENTS.md`, even though the base frame stopped at the working directory.

## The limits

### `maxBytes`: the render budget

The base profile row ships `maxBytes: 65536` (`dsh-base/cordis.patch.yml:314-317`). The budget applies **per chain**, not to the whole frame: the user-global chain and the project chain are each bounded by `maxBytes`, so a baseline holding both chains can reach twice the budget (`dsh-agent-instructions/src/render.ts:440-482`, `render.ts:500-507`).

When a chain does not fit, the renderer sacrifices the **broadest** files first and keeps the most specific one: it walks the file list from the broadest end, dropping one file at a time until the remainder fits (`dsh-agent-instructions/src/render.ts:377-384`). If even the single most specific file does not fit, that file is truncated at a UTF-8 boundary by binary search, and only a marker notice remains when even the truncated frame does not fit (`render.ts:386-420`). Dropped and truncated files are named in a marker line (`render.ts:303-313`).

### `maxSourceBytes`: the hard per-file cap

`maxSourceBytes` caps the bytes read from one instruction file. The plugin's own default is 1 MiB (`1048576` bytes) (`dsh-agent-instructions/src/config.ts:14`, `config.ts:44`); the base profile row does not set it, so the default applies.

A file larger than the cap is **silently ignored, not truncated**: the bounded read returns `undefined` for it, the file never enters the loaded set, and the rendered frame contains no section and no marker for it (`dsh-agent-instructions/src/files.ts:387-397`, `files.ts:404-408`, `files.ts:478-488`). The same holds when the file size is unknown and the streamed content crosses the cap. The model therefore sees the instruction as if it did not exist. This is the key behavioural warning of the mechanism: exceeding the per-file cap is not a degradation of the text, it is the absence of the text.

### No aggregate cap on the chain

The core itself records that there is no aggregate source budget across a complete baseline or reconciliation batch; the render budget is applied only after every accepted file has been read under the per-file cap (`dsh-agent-instructions/src/files.ts:393-395`, marked `TODO(total-instruction-read-bound)`). The number of files in a chain is therefore unbounded on the read side.

## The levers

| Lever | Where it is set | What it changes |
| --- | --- | --- |
| `projectRootMarkers` | `agent-instructions` row config | Which directory stops the upward walk and therefore where the base frame starts |
| `instructionFileCandidates` | `agent-instructions` row config | Which base file names are read in every directory of the frame |
| `localInstructionFileCandidates` | `agent-instructions` row config | Which local overlay file names are read after the base candidates |
| `maxBytes` | `agent-instructions` row config | The render budget of each chain, and through it which files are dropped or truncated |
| `maxSourceBytes` | `agent-instructions` row config | The hard per-file read cap; a larger file disappears from the injection |
| The `agent-instructions` row itself | any `cordis.patch.yml` layer | Disabling the row removes every instruction injection, base frame and on-touch additions alike |
| File size and file count | the repository's `AGENTS.md` files | The size of each chain and therefore the spend of every session |

The row is configured only through a `cordis.patch.yml` layer, the bundle layer of the host packages or the user patch layer of a profile. A profile patch entry with the same row id **replaces the row config wholesale** rather than merging into it, so a profile row that sets only `maxBytes` also resets `maxSourceBytes` and the candidate lists to their defaults (`@deepseek-ai/cordis-plugin-include/src/patch.ts:165-170`; the patch layer is applied after every bundle layer, `@deepseek-ai/dsh-app-boot/src/index.ts:620-624`).

The user patch layer of the installed web profile (`C:\Users\Denis\.dsh\profiles\web\cordis.patch.yml`) carries no `agent-instructions` entry, so the base row of `dsh-base` applies unchanged, with `maxBytes: 65536` and the default `maxSourceBytes` of 1 MiB.

## What this repository does about it

The mechanism above gives the repository three ways to spend instruction bytes: the number of `AGENTS.md` files on an injection path, their size, and the render budget that bounds the chain. This repository uses the first two and leaves the third alone.

- Content compression: every `AGENTS.md` file is compressed to at most 8 KB, keeping the file names and the rule structure intact.
- A repository-side size gate: at most 32768 bytes per injection path (the sum of the `AGENTS.md` files from the project root down to the working directory). The gate is [scripts/agents-budget.mjs](../scripts/agents-budget.mjs), with a per-file limit of 8192 bytes; its wiring into the package scripts and the CI workflow is recorded in [the instruction injection budget note](../.agents/notes/implemented/process/2026-12-13-agent-instruction-injection-budget.md).

The measured worst injection path before compression was 78065 bytes: the root `AGENTS.md` (16948 bytes) plus `packages/AGENTS.md` (12433 bytes) plus `packages/dsh-tasks-flow/AGENTS.md` (48684 bytes), which is the chain of a session working inside that package.

## Evidence

Every claim above was verified against the installed host tree, `@deepseek-ai/dsh` in the npm installation directory of the user profile.

| Claim | Source |
| --- | --- |
| Instruction files are injected as an `agent-instructions` user message inside a `<system-reminder>` frame | `dsh-agent-instructions/src/render.ts:16-17`, `render.ts:326`, `index.ts:233-242` |
| The baseline is composed at the pre-step hook and inserted after the claimed batch | `dsh-agent-instructions/src/index.ts:330-356` |
| Default project root marker is `.git`, found by walking upward | `dsh-agent-instructions/src/config.ts:11`, `files.ts:232-247` |
| Base candidates are `AGENTS.md` and `CLAUDE.md`, local overlays `AGENTS.local.md` and `CLAUDE.local.md` | `dsh-agent-instructions/src/config.ts:12-13`, `config.ts:45-46` |
| The base frame is the root-to-cwd chain, broadest first | `dsh-agent-instructions/src/files.ts:255-268`, `files.ts:359-365` |
| A touch is a successful `read`, `write`, or `edit` with a `file_path` | `dsh-agent-instructions/src/index.ts:75-83`, `index.ts:358-364` |
| A touch adds the instruction files of every directory between the cwd and the touched file | `dsh-agent-instructions/src/state.ts:302-304`, `files.ts:276-283` |
| The base row ships `maxBytes: 65536` | `dsh-base/cordis.patch.yml:314-317` |
| The budget applies per chain, so a merged frame can reach twice `maxBytes` | `dsh-agent-instructions/src/render.ts:440-482`, `render.ts:500-507` |
| On overflow the broadest files are dropped first and the most specific file is truncated last | `dsh-agent-instructions/src/render.ts:377-384`, `render.ts:386-420` |
| `maxSourceBytes` defaults to 1048576 bytes | `dsh-agent-instructions/src/config.ts:14`, `config.ts:44` |
| A file above `maxSourceBytes` is ignored, not truncated | `dsh-agent-instructions/src/files.ts:387-397`, `files.ts:404-408` |
| The core records the missing aggregate read bound | `dsh-agent-instructions/src/files.ts:393-395` |
| A same-id patch replaces the row config wholesale | `@deepseek-ai/cordis-plugin-include/src/patch.ts:165-170` |
| The web profile carries no `agent-instructions` row | `C:\Users\Denis\.dsh\profiles\web\cordis.patch.yml` (no matching entry) |

## Related

- [The Agent Note on the instruction injection budget](../.agents/notes/implemented/process/2026-12-13-agent-instruction-injection-budget.md) owns the decision to compress the instruction files and to keep the host profile untouched.
- [The budget gate note](../.agents/notes/implemented/process/2026-12-13-agent-instruction-injection-budget.md) owns the gate, its limits, and its place in the CI lanes.
- [packages/AGENTS.md](../packages/AGENTS.md) owns the rule that a package with cross-directory rules carries its own `AGENTS.md`.
