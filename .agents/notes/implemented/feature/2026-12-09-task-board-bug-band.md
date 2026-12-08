# Agent Note: The bug cards of a column sit in a block of their own

Status: implemented

## Problem

The board's seven kanban columns hold cards of every kind. A defect card wears the board's own card and carries its kind badge, but it used to be listed in the column's regular flow, mixed with the feature cards and the task cards around it. A reader scanning the To Do column saw a defect, a feature and another defect in one list, and nothing in that list said which cards were the defects: the badge is one line of the card, not a statement about the column.

The kinds are already a first-class fact of the ledger (`TaskRecord.type`, decided by the position of the card), so the board knows the kind of every card it paints. What it lacked was a way to show that kind as a *group* inside a column. The obvious fixes were all worse than the problem.

The board must not invent a new column for the defects: the defect lane was removed on purpose (see [Removing the defect board](../simplification/2026-12-09-remove-task-board-bug-lane.md)), and the columns are workflow rules owned by the Host ledger. It must not sort the defect cards to the top or the bottom of the column either: the column's order is the operator's board order, and a silent reordering would move cards around without saying so. And it must not split the column into two columns of its own, for the same reason the lane was removed — a cosmetic group is not a workflow stage.

What the operator asked for is a separator: a horizontal line inside the column, with the defect cards on one side of it and the other kinds on the other side.

## Decision

**Every column of the board is drawn in two bands: the regular flow, and the block of bug cards under a horizontal divider.**

**The split lives in one pure module.** `src/client/board/bug-band.ts` is the single source: `splitColumnBands` divides the cards of one column into its regular cards and its bug cards, keeping the incoming order inside both bands, and `isBugCard` answers the one question it asks. The kind of a card is read from the shared rule (`taskTypeOf` in `src/core/task-type.ts`), never from the badge the card happens to paint, so a card written before the kind existed is read by the rule that already stamps it: a root card is a feature, a card under one is a task, and neither is a defect.

**The divider is drawn only where the column really holds bug cards.** A column without a defect card is one list, exactly as before — no empty rule, no stray label. The divider carries the name of the band and the number of cards in it, and it is a `separator` for assistive technology, so the block is announced rather than merely drawn. The archive column groups its defect cards the same way: it is a column of the board like any other.

**The band is a view decision and nothing else.** No card is moved, renamed, hidden, reordered or rewritten by the split: the Host ledger keeps every card exactly where it was, with its status, its executions and its archive state. The board's drag&drop, its filters, its search, its source groups, its density switch and its archive keep working, and a card moved from one column to another simply lands in the band its kind belongs to.

**The band is drawn inside the column's own card list.** The defect block sits under the divider in the same scroll container as the regular cards, so the column keeps one scrollbar and one reading order: the regular cards first, the line, then the defects.

## Alternatives considered

**Give the defects their own column again.** Rejected: the defect lane was removed on purpose — a defect follows the same workflow and the same board columns as every other card, and a separate lane meant a separate set of workflow states. A column is a status that the Host ledger owns; a cosmetic group must not become one.

**Sort the defect cards to the top (or the bottom) of the column without a line.** Rejected: the column's order is the board's order, and a silent reordering would move the operator's cards around without saying so. The line is what makes the grouping legible; without it the same result reads as a sorting bug.

**Split the column into two columns of its own.** Rejected: a second column inside a column would need its own header, its own count and its own scroll area, and the operator would read it as a workflow stage. The defect block is a group inside one column, not a stage of the workflow.

**Draw the divider around every kind, not only the defects.** Rejected: a feature and a task card are the normal content of a column and a rule between them would only add noise. The defect kind is the one that reads as a different kind of work, and the badge on the card already says which cards these are.

**Filter the defect cards into a separate list the operator opens.** Rejected: the operator would have to ask for the defects to see them, and the count of the column would no longer match what the column shows. The line keeps everything visible at once.

**Give the operator a choice of which side of the line the defects sit on.** Rejected: the side is a cosmetic detail with no meaning to the workflow, and storing it would add a browser key and a setting for something nobody asks about. The defects sit under the line, consistently, in every column.

## Consequences

- The defect cards of every column read as one group, and they never share a list with the cards of the other kinds.
- The column's own content is unchanged: the same cards, the same statuses, the same counts, the same scroll area, the same drag&drop and the same filters.
- The Host ledger, the agent tool surface and the card kinds are untouched: no schema change, no new status, no new configuration key, and no card is moved or rewritten by the split.
- The board's copy grows by two locale keys in each of `zh`, `en` and `ru` (the band's name and its accessible label).
- A column without defect cards looks exactly as it did before the change.

## Required verification

- `packages/dsh-tasks-flow/tests/bug-band.spec.tsx` pins the split (the defect cards land in the bug band and the others in the regular flow, both bands keep the column's order, a card written before the kind existed is read by its position) and the drawing (the divider sits between the regular cards and the defect cards, no divider is drawn in a column without defect cards, a subtask card stays out of the band, every column that holds defect cards carries its own divider, the divider names the band and counts its cards, and the archive column groups its defect cards as well).
