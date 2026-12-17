# Agent Note: The cards of a column keep the order the operator gives them

Status: implemented

## Problem

The board's columns are lists of cards, and the operator could only change a card's *column*: a card dragged from To Do onto Backlog moved there, but nothing could change where a card sits among the other cards of its own column. The order inside a column was whatever the ledger happened to hold, and the operator had no way to put the card that matters most at the top of its column.

The obvious cheap answers were all wrong. Sorting the column by a field (a priority, a creation time) makes the column a machine's list, not the operator's: two cards of the same kind would trade places on every refresh, and the operator could not say which one is meant to be first. Keeping the order in the browser only would lose it on the next reload, and would let two browsers disagree about the same board. Making the order a new column state would turn a reading of a column into a workflow stage.

What the operator asked for is the ordinary gesture: drag a card up or down inside its column, and the column keeps that order.

## Decision

**The order of the cards inside a column is the order of the ledger's card array, and a drag inside a column is a ledger write like any other.**

**One pure module owns the transition.** `src/core/use-cases/task-order.ts` is the single source: `applyReorderTask` takes the ledger, the card to move, the anchor card it lands next to and the side of the anchor, and answers with the next ledger and whether the transition was applied. It moves the card inside its own column and nothing else: it never rewrites the card, never changes its status, its content or its executions, and never touches another column. The controller (`src/core/controller.ts`) and the Host ledger (`src/host-ledger.ts`) call that one function, so the browser's optimistic order and the Host's confirmed order are the same rule.

**The Host owns the order, and the wire carries it.** The action `reorder` (`{ kind: 'reorder', taskId, anchorTaskId?, position? }`) travels the board's own strict action protocol: the gate in `src/protocol.ts` accepts the card, a non-empty anchor and the side (`before` / `after`), and refuses everything else. The Host ledger applies it in the same atomic commit as every other action, so the order survives a reload: the load path preserves the array order, and the board reads the snapshot in that order.

**A card may only be reordered against a card it shares a list with.** A column is not one flat list: it is drawn in bands (the regular flow and the block of bug cards, see [The bug cards of a column sit in a block of their own](2026-12-09-task-board-bug-band.md)), and the regular flow is split by the provider-owned source groups. `src/client/board/column-order.ts` is the single source of that reading: `reorderableTogether` requires the same column, the same band, the same source group, a column whose order the operator owns, and two cards the runner is not executing.

**The settled column is not the operator's to reorder.** The `done` column is grouped by recency, so its order is the run history's (`GROUPED_COLUMNS` in `src/client/board/column-order.ts` holds `done` alone since the `failed` column was retired — see [the failed-column removal](../simplification/2026-12-09-remove-task-board-failed-column.md)). A drop there changes nothing the reader can see, so the board refuses it.

**The column's own drop keeps its old job.** A card dragged onto another column still moves between the columns, exactly as before. A card dropped on the *empty* space of its own column lands at the end of that column; a card dropped *on a card* lands before or after that card, and the pointer's half of the card decides which side.

**The board says where the card would land.** While a card is dragged over another one, the card under the pointer shows the edge the drop would take (a line above or below it), so the operator sees the result before releasing. The card's own handlers ask the board whether the drop is allowed; the board answers with one rule, and a refused drop travels on to the column, which may still move the card into that column.

## Alternatives considered

**Sort the column by a card field instead of letting the operator order it.** Rejected: a sorted column is the machine's list, not the operator's. Two cards of the same kind would swap places whenever the sort key changed, and the operator could not say which one is meant to be first.

**Keep the order in the browser only (a localStorage key per column).** Rejected: the order would be lost on the next reload of another browser and would not survive the Host's own view of the board — a second browser would show a different column for the same ledger. The order is a fact of the board, so it belongs in the ledger.

**Add an order field to the card (`priority`, `position`).** Rejected: a per-card number has to be maintained for every card of every column, and the numbers mean nothing outside the column they were written in. The ledger's array already IS the order — no new field, no new schema version.

**Let a card be reordered against any card of the column, band and group be damned.** Rejected: dropping a card onto a card of another band would move it past the cards of its own list without any visible effect, and the operator would read the result as a broken board. The board accepts a drop only where it changes something the reader can see.

**Let the operator reorder the settled columns as well.** Rejected: the settled `done` column (and, until its retirement, `failed`) is grouped by recency, so their order is the run history's and not the operator's; reordering them would fight the grouping the board already draws.

**Reorder by keyboard or by a menu instead of by dragging.** Rejected for now: the drag gesture is the one the board already has for the columns, and it needs no second interaction model. The use case is a plain function, so a second surface (a keyboard shortcut, a context menu) can call the same rule later.

## Consequences

- The operator can put any card of any column where it belongs, and the order is there after a reload, in every browser.
- The order of a column is the ledger's order, so the board draws it without a second source of truth, and a card moved between columns keeps the place it was given.
- A card's column, its content and its executions are untouched by a reorder: the ledger's `move` action still owns the column change.
- The Host ledger, the agent tool surface and the card schema are untouched: no new status, no new field, no schema version, no new configuration key, and no new locale key.
- A card the runner is executing, an archived card and the settled columns are not reorderable; the board refuses those drops instead of pretending to accept them.
- The board's drag state lives in a ref rather than in state, so starting a drag does not re-render every card, and the memoized card boundary stays effective.

## Required verification

- `packages/dsh-tasks-flow/tests/card-order.spec.ts` pins the transition (a card moves up and down inside its column, a drop on the empty space of a column lands at the end of that column and not at the end of the ledger, a card cannot be moved into another column, an archived card is read-only, a card dropped on itself keeps the order it had), the wire (the gate accepts the card, the anchor and the side, and refuses an unknown side, an empty anchor and an unknown field) and the ledger (the new order is the ledger's state and the persisted document's order, and a reorder across columns is refused).
- `packages/dsh-tasks-flow/tests/card-order-view.spec.tsx` pins the board's own reading of the gesture (a card dragged onto another card of the same column lands before or after it according to the pointer's half, a card dropped on the empty space of its column lands at the end of that column, the card under the pointer shows the edge the drop would take, and a card dragged onto another column still moves between the columns).
