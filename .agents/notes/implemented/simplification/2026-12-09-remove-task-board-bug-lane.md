# Agent Note: Remove the bug board and the bug workflow

Status: implemented

Supersedes the bug-workflow part of [The board gains card kinds — Feature, Task and Bug](../feature/2026-12-08-task-board-card-kinds.md). That note stays in the active tree as the authority for the three card kinds and the tree they form: a Bug keeps its kind, its place in the tree and its badge. Only its workflow of its own — the separate board, the separate tab and the separate stages — is gone.

## Problem

A Bug was introduced as a standalone card kind "with a workflow of its own". The board header carried a switch between the task board and a second board for bugs; the bug board's columns were titled with bug stages (reported, triaged, fixing, verifying, resolved, rejected) instead of the shared column titles; and a bug card wore a card of its own that named the stage instead of the column.

One board therefore carried two vocabularies for the same seven columns. The operator asked for the opposite: a Bug must follow the same workflow as every other task and must appear on the main board; the separate board and the separate tab are no longer needed.

## Decision

- **One board, one workflow.** The board header no longer offers a bug switch, the board has no lane marker (`data-lane`) anymore, and the columns carry the shared column titles for every card. A bug card is found in the column it sits in, like every other card.
- **A bug card is an ordinary card.** `src/client/board/BugCard.tsx` is deleted; a bug card renders through the board's own card (`TaskCard.tsx`), which already wears the kind badge. The badge keeps its error tint, so a bug stays recognizable at a glance.
- **The badge writes its label in a colour it is not sitting on.** On the main board the badge became visible for bugs for the first time, and its former rule printed the label in the error colour on a surface filled with that same error colour — in the dark theme both aliases resolve to the same red, so the label disappeared. The badge now writes the label in the error colour on a surface mixed down from the error colour, which keeps the tint and makes the label readable in both themes.
- **No bug stages.** `src/core/bug-workflow.ts` (`bugStageOf`, `ALL_BUG_STAGES`) and `src/client/board/bug-columns.ts` (`BUG_COLUMN_KEY`) are deleted, together with the bug card styles in `board.module.css`. The column a bug sits in is the column every other card sits in.
- **The kind stays, the tree rules stay.** `TaskRecord.type` keeps its closed set `feature | task | bug`, and a bug stays standalone: it hangs under nothing and owns nothing. The create dialog, the detail view, the link picker and the agent tools keep asking `src/core/task-type.ts` the same questions.
- **The ledger is untouched.** No status value changes and no field is added or removed, so the schema stays at v14 and every existing card — bug or not — keeps loading and running exactly as before. The removal is a view change, not a data change.
- **The copy follows.** The locale keys of the bug board (`board.bugs`, `board.bugsCount`, `board.backToTasks`, `board.bugsEmpty`) and of the bug stages and column titles (`bug.column.*`, `bug.stage.*`) are removed from `zh`, `en` and `ru`. The kind hints now say that a bug shares the workflow and the columns of every other card.

## Alternatives considered

- **Keep the bug board as a filtered view of the main board.** Rejected: the switch would still keep two vocabularies alive — the same column would be "To Do" on one side and "Triaged" on the other — and the operator asked for the separate board and the tab to be gone, not reshaped.
- **Keep the bug stages but drop the lane and the tab.** Rejected: a stage reading of a shared column adds a second set of names without adding a capability, and the operator asked for bugs to use "the same workflow as all other tasks". The stages only ever paraphrased the columns; removing the lane removes the need for the paraphrase.
- **Give bugs their own status values instead of stages.** Rejected, as in the card-kinds note: the settlement machinery, the scheduler, the run budget and the agent tools all settle into the shared columns, so new statuses would have to be taught to every one of them and the seven columns would mean different things on different cards.
- **Drop the bug kind altogether.** Rejected: the operator asked for the board and the workflow, not for the kind. A bug card is still worth telling apart from a feature card, and the kind still decides that it stands alone.

## Consequences

- The board has one set of columns, one card and one header; a bug card is a card of the board like any other, marked by its kind badge.
- The copy loses seventeen keys in each of `zh`, `en` and `ru` (four board keys, seven column titles, six stages).
- The tree contract is untouched: a bug is still refused as a child and as a parent, and it is still never offered as a link target.
- Mixing bug cards with other cards in one column is now the operator's view: the sibling task "separate bug cards in the column with a divider" owns that question.

## Testing

- `packages/dsh-tasks-flow/tests/task-types.spec.ts` pins the kinds: the former "a column stands for one bug stage" case is replaced by a case that pins a bug card's column as one of the shared columns.
- `packages/dsh-tasks-flow/tests/task-kind-view.spec.tsx` pins the operator's surface: the board shows a bug card beside every other card with its kind badge, the header offers no bug switch, and the columns carry the shared titles.
- `packages/dsh-tasks-flow/tests/responsive-css.spec.ts` pins the badge's colours: the bug badge writes its label in the error colour on a surface mixed down from it, never the same colour twice.
- Gates: `pnpm --filter @local/dsh-tasks-flow typecheck`, `pnpm --filter @local/dsh-tasks-flow test`, `pnpm --filter @local/dsh-tasks-flow build`, `pnpm docs:check`, `pnpm i18n:check`, `pnpm emoji:check`, `pnpm test:standards`.
