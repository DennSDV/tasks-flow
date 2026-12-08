# Agent Note: The board hides the columns a workflow does not use

Status: implemented

## Problem

The board owns seven kanban columns — Backlog, To Do, Running, Test, Review, Done, Failed — and it paints all of them on every screen. A workflow rarely uses all of them: a team that never plans in a backlog column, or one that never has a failure to look at, pays for the empty column on every screen and on every scroll, and the columns it does use get less room than they need. The board had no way to say "this one is not for me".

The obvious places to put such a choice were all wrong. A column is a *status*, and statuses are workflow rules: the Host ledger owns them, the agent tool surface writes them, and a card's status decides whether it may run, whether it may be moved, and where its run settles. Folding a display choice into that vocabulary would make a purely cosmetic question decide real behavior — a card in a hidden column would have to keep a status nobody can see, and the board would have to invent a status meaning "not shown yet", which the ledger, the runner and the tools would all have to agree on.

What the operator actually wants is the same kind of thing the board already keeps in the browser: which columns are *painted*. The board already stores per-column density (`dsh.tasksFlow.compactColumns.v1`), the source-group folds and the import markers in the browser, precisely because those are view state and answer only the browser that made them. Column visibility belongs there too.

## Decision

**Which columns the board paints is a per-browser view choice, stored in the browser, and it never touches the ledger.**

**The choice lives in one pure module.** `src/client/board/column-visibility.ts` is the single source: `readHiddenColumns` / `writeHiddenColumns` (the browser key `dsh.tasksFlow.hiddenColumns.v1`), `visibleColumns` (the columns to paint, in board order) and `toggleHiddenColumn` (one column in or out, keeping the set in board order). A missing, unreadable or malformed stored value falls back to "no column is hidden", so a corrupted browser store cannot take the board's columns away. The module follows the shape of the density choice in `card-view.ts` and reads the same board order from `COLUMNS` in `src/core/tasks.ts`, so the column list has exactly one definition.

**The picker is a modal over the board.** The board header carries a **Columns** control; it opens `ColumnPickerModal` (`src/client/board/ColumnPickerModal.tsx`), which lists the board's columns, each with the number of cards it holds in the current view and a checkbox that takes the column off the board or puts it back. The counts are the board's own counts, so the picker can never disagree with the columns it describes. A **Show all columns** action brings every column back in one click, and the footer closes the window. The column set itself belongs to [the Test and Review columns](2026-12-08-task-board-test-review-columns.md); this note owns only the choice of which of them are painted.

**Hiding a column hides nothing else.** The cards of a hidden column stay in the Host ledger with their statuses, their executions and their archive state; they are still counted by the picker, and they come back with one click. A board with every column hidden says so and offers the way back instead of painting an empty strip. The archive view is unaffected — it has the archive column, not the five — so the picker button is not shown there.

**Everything that already worked keeps working.** The board's other surfaces are untouched: a card is still moved by dragging it onto a *visible* column or from the detail view's move menu (which lists every status, hidden or not), the filters, the search, the source groups, the density switch and the archive behave exactly as before. Hiding a column is a paint decision, never a data decision.

**The choice is per browser, not per board.** Two windows of the same board may show different columns, exactly as they may fold different source groups or use different densities. The Host ledger stays shared and authoritative.

## Alternatives considered

**Add a "hidden" status to the ledger.** Rejected: a status is a workflow statement, and the ledger is shared by every client of the plugin. A card whose column is hidden would need a status that means "not shown yet", and every gate that reads the status — the move rules, the run lock, the settle rules, the agent tool surface — would have to learn that meaning. A cosmetic choice would end up deciding real behavior.

**Store the choice in the Host configuration document.** Rejected: the configuration document decides what the *Host* does, and it is shared by every client of the plugin. Which columns one browser paints is a property of that browser, exactly like the density choice next to it; putting it in the shared document would make one window's cosmetic choice change every other window's board.

**Hide a column by filtering its cards out of the board.** Rejected: the operator then cannot see that the column holds work, and the cards would silently disappear from the board while the column header still claimed a count. The picker counts a hidden column's cards precisely so that hiding never hides.

**Drop the whole column without a picker — one toggle per column header.** Rejected: a column that is already hidden has no header to carry the toggle, so the way back would have to live somewhere else anyway. One picker lists all columns with their counts and carries the way back with it.

**Let the picker rename or reorder columns.** Rejected: renaming a column changes what a status means, and reordering changes the workflow's reading order — both are workflow decisions, not view choices. Only visibility is the board's to offer here.

## Consequences

- The operator can take the columns a workflow does not use off the board and put them back with one click, and every column's card count stays visible in the picker.
- No card is moved, deleted, archived or hidden by hiding a column: the ledger, the statuses, the archive and the agent tool surface are untouched, and a hidden column's cards are still counted and still come back.
- The board's other view state (density, source-group folds, the import markers) keeps its own storage key and its own meaning; the new choice has its own key (`dsh.tasksFlow.hiddenColumns.v1`) and never overwrites another board's key.
- The board's view grows by one header control and one modal; the operator's copy grows by nine locale keys in each of `zh`, `en` and `ru`.
- The choice is per browser: two windows of one board may show different columns, and a fresh browser shows every column.

## Required verification

- `packages/dsh-tasks-flow/tests/column-visibility.spec.tsx` pins the stored choice (default "nothing hidden", a malformed value ignored, a round trip through the browser storage, a toggle that keeps the set in board order), the picker (every column listed with its count, an unticked column leaves the board while the others stay, the choice is stored, the hidden column's card is still counted, "show all" brings every column back), and the untouched behaviour (a card dropped on a visible column still moves, the archive view is unaffected, and a board with every column hidden says so and offers the way back).
- `packages/dsh-tasks-flow/tests/board-view.spec.tsx` keeps pinning the board's columns and their semantic attributes for a board that never chose anything.
