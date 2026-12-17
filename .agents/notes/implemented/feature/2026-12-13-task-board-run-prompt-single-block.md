# Agent Note: A run's prompt is the card's task first, then one board instruction block

Status: implemented

> Note: Card #305 later superseded one fact recorded here: the prompt carries no expected-result section — `TaskRecord.expectedResult` is read in the card render of `tasks_flow_get`; the live contract is `packages/dsh-tasks-flow/docs/features/prompt.md`. The other slots and their relative order stand.

Extends [every card run carries a work-report section that closes the prompt](2026-12-08-task-board-work-report-prompt.md) and [a run pressed on a card carries a launch-context section](2026-12-07-task-board-card-launch-context.md): those notes decided what the board adds to a run's prompt; this note decides where the additions stand relative to the card's own text and to each other.

## Problem

The board grew one prompt section at a time, and each feature pinned its own placement: the isolation section and the tag block were prepended ahead of the task body, the expected result, the launch context and the report duty were appended after it. By schema v20 a run of a richly configured card received between four and eight independent instruction fragments around the operator's task — board card #255 reported the two costs:

1. The user prompt was not obvious: instruction, then the task, then more instructions. The text the operator wrote was buried between blocks the board inserted.
2. Each section was written as if it stood alone, so every one of them re-framed itself ("task board tags, injected before every run", "chosen on the task board", "task board attachments", "schedule rule of the task board", "from a continuation card of the task board", "written by the person who created the card") — the same framing sentence repeated, and a lot of needless text produced.

The root cause was structural: `promptText` had no single composition contract; each feature documented its own slot, and the slots accumulated on both sides of the body.

## Decision

**The card's own text opens the run prompt, and every section the board adds follows it in ONE contiguous block under a single header** (`RUN_INSTRUCTION_BLOCK_HEADER` in `src/host-runner.ts`: "Task board instructions for this run (the card's own task is above; every section below is written by the board):"). The task is never sandwiched again; nothing the model reads before the task is an instruction.

**Inside the block the sections keep exactly the relative order they had always had**: isolation, the launch-gate preamble, the tag hints, the skills, the artifacts directory, the attachments, the handover references, the schedule, the dispatch of unfinished subtasks, the rework wrap, the question continuation, and then the closing trio — expected result, launch context, work report. Every placement rule earlier notes recorded survives as an ordering fact: the isolation section still leads, the report still closes the prompt, and the launch context still sends the run back to the card immediately before the report duty.

**The header carries the framing once, and the sections stop repeating it.** Board-owned wordings were compacted: `Tag hints:` (no "task board tags, injected before every run"), `Skills for this run:` (no "chosen on the task board"; the operative substrings `skill` tool and BEFORE you act stay), `Attachments (read-only paths; ...)` (no "task board attachments"), `Handover bundle references (frozen at ...)` (no "from a continuation card of the task board"), `Scheduled run (schedule rule of the card)` and `Scheduled run (one-shot plan of the card)` (no "of the task board"), `Expected result (written by the person who created the card)`. The board names itself exactly once per prompt — in the header. Delimiter escaping and the PROVENANCE / REWORK marker structure are untouched.

**A card with nothing to add keeps its bare text byte-for-byte**: zero sections means no header is printed. The two minimal continuation paths are deliberately outside the block contract: an answer given in the conversation that holds the card sends only isolation, gate, artifacts and the question (no body, no header — the conversation already has both), and a return-to-work that continues the card's own conversation sends only the operator's comment plus the report duty.

## Alternatives considered

- **Keep the preambles in front and merge only their wording.** Rejected: it fixes the verbosity but leaves the sandwich, which is the complaint the operator actually reads first.
- **Put the task text last, after all instructions.** Rejected: the last instruction is the one the model carries into action, and the task is the thing the run must act on; the closing trio (expectation, card context, report duty) earns the tail by design.
- **One block without a header.** Rejected: sections would read as a continuation of the operator's own text; the header names the author of what follows, which is also the provenance signal — everything in the block is board-written, nothing of it is the user's.
- **Renumbering the block per trigger (scheduled runs without tags, etc.).** Rejected: a fixed relative order is what the earlier notes pinned and what models see across runs; only presence varies, never position.

## Consequences

- `promptText` is now the single composition contract; a new board section declares its slot inside the block, never a position around the body. The contract is documented in `packages/dsh-tasks-flow/docs/features/prompt.md`.
- The built-in launch-context wording ("the task body above is only one part of it") stays literally true under the new layout, so no operator template needed rewriting; templates the operator wrote are inserted verbatim as before.
- The freeze provenance wrap now opens the whole prompt (it wraps the task text), and the handover references follow inside the block — the provenance declaration still encloses only card-controlled text, which was the security point of the old order.
- Earlier notes that recorded "prepended ahead of the task body" placements are partially superseded and cross-linked; their decisions stand, their slots moved.

## Required verification

- `packages/dsh-tasks-flow/tests/prompt-composition.spec.ts` pins the contract: byte-identical bare card, body opens the prompt, the header sits directly after the body, no section needle appears before the header, the fixed relative order of all fourteen sections, the compacted wordings, the single self-reference of the board, and the frozen card's wrap opening the prompt with the block after it.
- The per-feature specs moved from absolute placement to block-relative placement: `tags.spec.ts`, `skill-selection.spec.ts`, `subtask-run.spec.ts`, `claim-runner.spec.ts`, `extension-launch.spec.ts` (the local-provider preamble now leads the block, not the prompt).
