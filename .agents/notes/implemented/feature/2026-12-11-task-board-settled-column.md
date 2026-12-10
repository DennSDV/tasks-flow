# Agent Note: The Done column is read from the newest card down, and a result nobody read wears a dot

Status: implemented

## Problem

The settled column (Done) is the history of what finished, and it was read in the wrong order.

Every other column keeps the order of the ledger: the operator builds that order by hand and expects it to stay. But the settled column was drawn by the same rule inside every source group, and a source group is a block of cards of one repository — a block that puts an older card above a newer one whenever the two came from different repositories. The reader scanning the column for "what just finished?" met the history in no order at all: the freshest run of one repository stood above the freshest run of another, and the archive of a third sat wherever its group happened to sit. The column that answers "what finished?" could not answer it by position.

The same column had a second gap: a card that finished while nobody was looking was indistinguishable from a card that finished last week. The run count and the settlement stamp say a card has a result; nothing on the board said whether anyone has read that result. An operator who watched a column of a hundred settled cards had no way to know which of them were new since the last visit.

The board already keeps several view choices in the browser (the visible columns, the per-column density, the source-group folds, the chosen projects). The mark of an unread result is such a view choice: the ledger knows nothing about who looked at what, and the Host never has to.

## Decision

**The settled column is ONE list ordered by the settlement, newest first, and a card whose result nobody read yet wears a green dot.**

**One moment decides the order.** `src/client/board/settled-cards.ts` owns it: `latestSettledRunAt` reads the end of the card's latest finished run, and `settledAt` answers the moment the card settled — that instant, or the moment the card last changed when it was moved to the column by hand and never ran. Reading the newest *settled* run rather than the newest execution keeps an open run from hiding the run that finished before it. The rule is a pure function of the card record, so it is unit-testable and it means the same thing on every surface that shows settled work: the board's column and the subtask list of a card (`subtaskCompletionTime` in `src/client/board/subtask-groups.ts` is a thin wrapper over the same rule, so the two cannot drift).

**The column is one list.** Neither the provider's source groups nor the separate block of bug cards split the settled column: a block around part of the history would put an older card above a newer one, and the kind of a card is already on the card itself. The time split ("today / this week / earlier") stays, and the folded "earlier" group still opens with one click — the fold changes how much of the history is on screen, never the order of it. The other columns and the archive keep their source groups exactly as before.

**The mark is a browser view state, and it is honest about history.** `src/client/board/seen-cards.ts` owns the marks: the browser key `dsh.tasksFlow.seenCards.v1`, the baseline of the first look at the board, the set of settlements the operator has read. Two rules keep the marks honest:

- a settlement the operator has already seen stays seen, and a card that finishes again after it was opened becomes new again;
- the history that predates the operator's first look at the board is never marked, so the column does not greet the reader with a hundred green dots on the first morning.

The baseline is written once, when the board first looks at the column, and it never moves afterwards: a card that finishes later settles above the baseline and is therefore new to the reader. A board without cards has no first look yet, so the baseline waits for the first board that holds something — otherwise a baseline of zero written into an empty board would mark the whole history as new the moment it arrived.

**Opening the card is what takes the mark away.** The moment a card is opened, its own settlement becomes read and the dot is gone. Closing the card does not bring the dot back; only a new run that settles the card again does. The mark never survives an archive: an archived card is history the operator has already read.

**The mark is a dot, and it does not get in the way.** A green dot in the card's top right corner (`data-dsh-part="card-unread"`), drawn in the card's own padding so it never covers the title, with `pointer-events: none` so the click that opens the card still opens it. The card's accessible name and its tooltip say "not read yet", so the dot is not the only way to learn about it.

## Alternatives considered

**Keep the source groups in the settled column and sort inside each group.** Rejected: the reader asks "what finished?" about the column, and a group is an answer about where the card came from, not about when it finished. A block around part of the history is exactly what puts an older card above a newer one. The kind of a card is already on the card, and the repository is in the card's own decoration.

**Sort the settled column by the ledger order and let the operator drag the cards.** Rejected: the settled column is not the operator's list — it is the history, and the ledger order is the order the operator built while the work was in flight, not the order in which the work finished. The column is already exempt from reordering (`GROUPED_COLUMNS`), and giving it a hand order would make the two columns disagree about what "order" means.

**Mark every settled card as unread until it is opened.** Rejected: the first morning would greet the reader with a green dot on every card of a long history, which is noise, not news. Only what settled after the operator's first look at the board is news.

**Store the marks in the ledger.** Rejected: "who read what" is a property of one reader, not of the board's shared state. The ledger is the Host's authoritative document and is mirrored into every browser; a read-marker there would make one operator's reading silence the dot for every other operator of the same board. The browser already holds this class of choice.

**Mark the card when the run settles rather than when the card is opened.** Rejected: a run that settles while the operator is looking at a different card is not news, and a card the operator opens later is exactly the card whose result they are about to read. The mark follows the reading, not the finishing.

**A border or a different background instead of the dot.** Rejected as the primary mark: both repaint the whole card, so the settled column would turn into a field of highlighted rows, and the highlight would have to survive the card's own hover, tone and compact variants. The dot paints one small surface and is unmistakable while scanning; a card that wears it also says so in its accessible name and its tooltip.

## Consequences

- The settled column answers "what finished?" by position: the newest card on top, the older ones below, whatever order the ledger keeps them in.
- The column is one list: no source group headers and no bug band stand between the reader and the history. The other columns and the archive are untouched.
- A result nobody read yet is visible at a glance, and the mark disappears the moment the card is opened — and comes back if the card settles again.
- The marks live in the browser (`dsh.tasksFlow.seenCards.v1`): the ledger, the Host and the agent tool surface know nothing about them, and two browsers of the same board keep their own marks.
- The board's client grows by two modules (`settled-cards.ts`, `seen-cards.ts`) and one rule of CSS; the operator's copy grows by two locale keys in each of `zh`, `en` and `ru`.
- The settled column can no longer be reordered by hand — it never could (it is a `GROUPED_COLUMNS` column), and it no longer groups by source either.

## Required verification

- `packages/dsh-tasks-flow/tests/settled-cards.spec.ts` pins the settlement moment: no settled run on a card that never ran, the newest settled run of a card, an open run that does not hide the run that finished before it, the settlement of a finished run, and the last change of a card moved by hand.
- `packages/dsh-tasks-flow/tests/seen-cards.spec.ts` pins the marks: the stored state (nothing stored, a broken value, a round trip through the browser storage, a storage that refuses to write), the first look (no baseline while the board is empty, the newest settlement of the first look, a board with nothing settled), the unread rule (a card that is not settled, a browser that never looked, a card that settled after the baseline, a card that settled before it, a card that was already opened, a card that settled once more, a card moved by hand, an archived card) and the reading (the settlement of the opened card, a card that was already read, a card that is not settled, a card that ran again).
- `packages/dsh-tasks-flow/tests/done-column-history.spec.tsx` pins the board: the column is read from the newest card down whatever the ledger order is, the history that predates the first look wears no mark, a card that settled after the first look wears it, opening the card takes it away, opening another card leaves it, and a card that settles again wears it once more.
- `packages/dsh-tasks-flow/tests/source-group-view.spec.tsx` pins that the settled column is one plain list while the working columns and the archive keep their source groups.
