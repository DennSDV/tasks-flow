# Agent Note: A card run keeps its artifacts in one directory, and the board never cleans it

Status: implemented

Extends [the board develops every card in its own branch and its own checkout](2026-12-08-task-board-branch-isolation.md): that note decided where the checkout of a card lives and how it is hidden from git; this note decides where the artifacts of a run live, and reuses the same hiding mechanism for them.

## Problem

A card run leaves traces behind: the log of a gate it ran, a dump it took, a screenshot it made, a temporary file it did not bother to delete. Without a prescribed place, every run drops them where it happens to stand — the root of the repository, the working tree of the operator, the checkout of the card — and the tree around the work fills up with files nobody owns. Three consequences followed from that: the `git status` of the operator was full of files that belonged to no one, the leftover commit of a card (`git add -A` in the card's own checkout) carried those files into the card's branch and from there into the base branch, and the report of the card said nothing about the artifacts, so nothing could be found afterwards.

The research card asked where the board should put the artifacts of a run. The operator decided on 2026-12-13:

1. The place is `<repository>/.dsh-tasks-flow/artifacts/<cardId>/` — inside the repository, not in `$DSH_HOME`.
2. There is NO automatic cleanup: the board never deletes the artifacts directory, neither when a card closes nor when the Host starts. The directory is MARKED as one-time (a README marker in the root of `.dsh-tasks-flow/artifacts/`, with the same text as the prompt section), and the operator deletes it whenever they like.
3. A configurable path in the board settings is phase 2 and is not implemented now.

## Decision

**One directory per run, inside the repository.** The artifacts of a card run live in `<repository>/.dsh-tasks-flow/artifacts/<cardId>/`. The directory is inside the repository on purpose: a card that runs with `workspace-write` may write into the working area of its session, while `$DSH_HOME` lies outside it and would refuse the write. The price of that choice — the directory stands in the working tree of the operator — is paid by the repository's own LOCAL exclude list, never by the shared ignore rules of the project.

**The whole board directory is hidden by one local exclude line.** The pattern is `/.dsh-tasks-flow/`, anchored at the root of the working tree, written into `.git/info/exclude` of the repository. It covers the checkouts of the cards and the artifacts of the runs at once, and it applies to the checkout of the operator and to the checkout of a card alike (the root of a card's checkout is the card directory itself). The mechanism lives in one place, `src/host/board-directory.ts` (`excludeBoardDirectory`), and the branch isolation uses it too (`src/host/branch-isolation.ts`): the exclude file is never committed and never leaves the machine, so the `git status` of the operator stays exactly as it was, and the leftover commit of a card never takes an artifact with it.

**The rules of the artifacts are one contract in three places.** The marker on disk, the section of the prompt and the exclude of git say the same thing, and the wording of the first two comes from one list (`ARTIFACTS_RULES` in `src/core/run-artifacts.ts`): write the logs of the gates, the temporary files, the dumps and the screenshots there; leave nothing in the repository root and in the card directory except the work of this card; the directory is one-time, it may be deleted at any moment, and everything that matters is named in the report of the card (files/steps/commits). A model that reads either of them reads the contract whole.

**The prompt section is English.** Every model-visible prompt of the host half is English ([the prompt language rule](../../../../packages/dsh-tasks-flow/docs/features/model-prompt-language.md)), and the artifacts section is no exception: it is a preamble of its own (`artifactsPromptSection`), placed beside the tag prompts, because it is a standing instruction of the run rather than a fact about the card. A run whose board prepared no artifacts directory gets no section at all, so the prompt of a deployment that has no repository to work in stays what it was.

**The board prepares the directory before the session exists.** `prepareRunArtifacts` (`src/host/run-artifacts.ts`) creates the artifacts root, writes the marker, creates the directory of the card, and hides the board's directory from git. The host calls it while preparing the launch (`src/host-service.ts`), because the prompt names the path. A directory that cannot be created is not a reason to refuse the run: the model is told about no directory, and it keeps its artifacts where it stands.

**The marker is written only when it is not there yet.** The operator may edit the README marker; the next run does not overwrite it.

**An isolated run gets a fallback inside its own checkout.** A card that works in its own checkout may find the sandbox forbidding it to write into the root of the repository. For such a run the board prepares `<checkout of the card>/.dsh-tasks-flow/artifacts` and the prompt names it together with the rule that says when to fall back to it. The fallback sits below the board's own directory name, so the same exclude pattern hides it. A card without isolation works in its workspace and gets no fallback.

**A run outside a repository gets no artifacts at all.** A workspace that is not a git repository has nowhere to put a directory that would not pollute the tree of the operator, so the prompt of such a run says nothing about artifacts.

**There is no cleanup code.** The board never deletes the artifacts directory — not when a card closes, not when the Host starts. The one-time contract is stated in the marker and in the prompt, and the operator acts on it.

## Alternatives considered

**Keep the artifacts in `$DSH_HOME`.** Rejected: `$DSH_HOME` lies outside the working area of the session, so a card that runs with `workspace-write` would be refused the write, and the artifacts of a run would live far from the repository they describe. A fallback path inside the working area would have to be configured anyway — that is what the repository-local directory is, without the configuration.

**Put the artifacts into the checkout of the card.** Rejected for a card without isolation: there is no checkout then, and the directory would land in the working tree of the operator. The artifacts must be writable in the same place for both kinds of run, which is the repository root.

**Add the board's directory to `.gitignore` of the project.** Rejected: `.gitignore` is a shared, committed file — the change would be visible to everybody and would land in the branch of the card, which is exactly what the mechanism is meant to avoid. The local exclude list of the repository does the same job and stays on the machine.

**Let the board clean the artifacts directory up.** Rejected by the operator's decision of 2026-12-13: the board has no business deciding when a trace is worthless, and an automatic cleanup can delete the evidence of a run the operator still wants to read. The directory is marked one-time instead, and the operator removes it.

**Make the artifacts path configurable in the board settings.** Deferred to phase 2 (operator decision of 2026-12-13). A fixed path keeps the contract simple and the exclude pattern exact.

**Give every run a fresh directory keyed by the execution instead of the card.** Rejected: the card is the unit a person thinks in, and one directory per card keeps the tree of the artifacts readable — the leftovers of the reruns of one card lie together.

## Consequences

- A run has exactly one prescribed place for its traces, and it is named in the prompt of the run.
- The `git status` of the operator is unchanged: the board's directory is hidden by the local exclude of the repository, and the leftover commit of a card cannot take an artifact with it.
- The artifacts of the runs accumulate on the disk until the operator deletes them; the board never does.
- The prompt of a run carries one more preamble, and a run without a repository carries none.
- The host half changed, so a deployment must restart its DSH service before the mechanism takes effect.
- The paths, the wording and the disk work are split as they are: the pure rules live in `src/core/run-artifacts.ts`, the disk work in `src/host/run-artifacts.ts`, and the exclude in `src/host/board-directory.ts`.

## Required verification

- `packages/dsh-tasks-flow/tests/run-artifacts.spec.ts` pins the mechanism: the paths of the artifacts directory and of the fallback, the marker text, the three rules in the prompt, the absence of the section for a run without artifacts, the directory and the marker on disk, the marker an operator edited surviving the next run, the fallback inside the checkout of an isolated card, the board preparing the directory for a card run, and the absence of any artifacts for a run outside a repository.
- The same spec pins the git half against the real git: an artifact does not appear in the `git status` of the operator, the local exclude file holds the pattern of the board's directory, and the leftover commit of a card (`git add -A` in the card's checkout) stages the work of the card and nothing else.
