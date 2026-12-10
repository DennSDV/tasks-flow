# Agent Note: The board shows several projects at once, and remembers which

Status: implemented

## Problem

The board header carried a dropdown that chose exactly one project. Two things were wrong with it.

The first was the partition itself: an operator who works in two projects could not see both. The dropdown answered "which one project is this?" while the real question was "which of my projects am I looking at right now?". Switching between them cost a dropdown round trip per switch, and a board that is meant to be the place where the work of several projects is watched could not hold more than one of them.

The second was the lifetime of the choice. The selected project lived in a React state variable and died with the window: every reopening of the board started from "all projects" again, so the operator re-picked the same project every single time. The board already keeps other view choices in the browser — the visible columns (`dsh.tasksFlow.hiddenColumns.v1`), the per-column density, the source-group folds — precisely because those are view state and answer only the browser that made them. The chosen project was such a choice and was treated like a transient filter.

A dropdown also cannot express "several": it has one value. A multi-project choice needs a list of boxes, and it needs the same apply/cancel discipline the column picker has, so a half-made choice does not silently repaint the board.

## Decision

**The board shows a SET of projects, the choice is a per-browser view choice, and it is restored on every opening of the board.**

**The choice lives in one pure module.** `src/client/board/project-selection.ts` is the single source: `readSelectedProjects` / `writeSelectedProjects` (the browser key `dsh.tasksFlow.selectedProjects.v1`), `resolveSelectedProjects` (the stored choice against the projects the Host published), `toggleProject` (one project in or out) and `matchesProjectSelection` (whether a card belongs to a shown project). A missing, unreadable or malformed stored value falls back to "no choice was made", which resolves to every known project, so a corrupted browser store cannot take the board's cards away. A stored choice that names no project the Host publishes any more resolves the same way: a stale choice is not a dead board.

**The header carries a project button that opens a picker.** The button says what is on screen — "All projects", or how many projects are selected. It opens `ProjectPickerModal` (`src/client/board/ProjectPickerModal.tsx`), which lists every project the Host published, each with the number of cards it holds and a checkbox. The counts are the board's own counts, so the picker can never disagree with the board it describes. The picker holds a *pending* selection: ticking a box changes nothing until **Apply** is pressed, and **Cancel** (the button, the close icon, the backdrop, or Escape) drops the pending choice and leaves the board exactly as it was. The last ticked project cannot be unticked — a board that shows no project at all shows no cards either, and the way back would be guesswork.

**The applied choice is written to the browser and read back when the board opens.** The board reads the stored choice when it mounts, so every reopening of the board shows the same projects. The choice is a view state of that browser, never a fact of the ledger: no card is moved, renamed, archived or hidden by it.

**A partition never loses a card.** The columns show the cards pinned to a shown project. A card with no pinned workspace and a card of a workspace the Host never published stay visible, because they belong to no project the picker could offer. The board therefore narrows, it never empties.

**The new-task form follows the partition.** While exactly one project is shown, the form preselects it as the task's workspace; with several projects shown there is no single workspace to preselect, and the form starts unset. A project registered through the picker's "new project…" action joins the shown ones.

## Alternatives considered

**Keep the dropdown and add a multi-select `<select multiple>`.** Rejected: a native multi-select shows a scrolling list of ticked rows with no place for the card counts, no apply/cancel, and a platform-dependent look that the board's own modal already replaces everywhere else. The board's picker modal is the house style for a set of boxes with counts.

**Change the dropdown into a list of checkboxes drawn inline in the header.** Rejected: the header is a toolbar row, and a list of projects does not fit into it — the number of registered projects is not bounded. The picker modal keeps the header a one-line toolbar and gives the list room.

**Apply every tick immediately, with no Apply button.** Rejected: then a cancelled choice does not exist, and the operator cannot try a partition and put the board back the way it was. The pending selection is what makes "Cancel" mean something.

**Keep the choice in a React state variable (as the dropdown did) and persist it only on unload.** Rejected: an unload handler loses the choice when the window is closed, reloaded or crashed, and it cannot be trusted in a browser that restores a session. Reading the stored choice when the board mounts is the same mechanism the visible columns and the density already use, and it survives every kind of reopening.

**Store the choice in the Host configuration document.** Rejected: that document decides what the Host does and is shared by every client of the plugin. Which projects one browser shows is a property of that browser, exactly like the visible columns next to it; putting it in the shared document would make one window's choice change every other window's board.

**Let the partition reach the ledger — a project membership on the card.** Rejected: that is a data model change for a view question. The card's workspace is already the fact the partition uses, and adding a second notion of "belongs to a project" would give the ledger two answers to one question.

**Allow an empty selection and show nothing.** Rejected: a board with no cards on it is indistinguishable from a broken board, and the way back (remembering which project to tick) would be guesswork. The last ticked project stays ticked.

## Consequences

- The operator can watch the work of several projects on one board, and the same projects are on screen after every reopening of the board.
- The pending selection is explicit: a ticked box is a proposal until it is applied, and cancelling leaves the board untouched.
- No card is moved, deleted, archived or hidden by the partition: the ledger, the statuses, the archive and the agent tool surface are untouched, and a card of no project stays visible.
- The board's view grows by one header control and one modal; the operator's copy grows by nine locale keys in each of `zh`, `en` and `ru`.
- The choice is per browser: two windows of one board may show different projects, and a fresh browser shows every project.
- The board's project row is gone as a dropdown: anything that read the single selected project (the new-task form's default workspace) now reads the shown set and uses it only when it holds exactly one project.

## Required verification

- `packages/dsh-tasks-flow/tests/project-selection.spec.ts` pins the stored choice (no choice, a malformed value, a round trip through the browser storage, a storage that refuses to write), the resolution (every project when nothing was chosen, the Host's order, a project that is gone, a choice that names nothing known), the toggling (a project in and out, the last ticked project staying ticked) and the card rule (a card of a shown project, a card of another project, a card of an unpublished workspace, a card without a workspace).
- `packages/dsh-tasks-flow/tests/project-view.spec.tsx` pins the board: the picker lists every project as a box, several projects are shown at the same time, the last ticked project stays ticked, a cancelled picker leaves the board and the browser storage untouched, the applied choice is restored when the board opens again, the new-task form follows a single shown project, and a project registered through the picker joins the shown ones.
