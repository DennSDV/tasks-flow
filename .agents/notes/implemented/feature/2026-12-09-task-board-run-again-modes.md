# Agent Note: The run-again button opens a mode selector

Status: implemented

## Problem

A card that has already run offered one way to run it again: the footer button said "Run Again" and started the card at once, with the prompt the card carried. That prompt is the record of the last run, and it is often exactly what the operator does NOT want for the next attempt — the first run failed on one point, or the operator learned something in between and wants to send a different instruction.

Replacing the prompt was possible, but only through the edit dialog, which is gated on `canEditTaskContent`: a card that has run is past that gate, so the operator had no direct way to say "run it again with these words". The result was a dead end — the common case of "run it again, but say this instead" had no surface, and the button that promised a repeat silently repeated the old instruction.

## Decision

**The "Run Again" button opens a selector with the two ways to run a card again.** `src/client/board/RunAgainControl.tsx` owns the whole affordance: a card whose run is over carries a menu trigger instead of a plain run button, and the menu holds exactly two choices — "Run Again" (`detail.rerun`) and "Run with new Prompt" (`detail.runWithNewPrompt`). The choice is visible before the write, so the operator picks the mode knowingly instead of discovering it by a wrong prompt.

**A card that has never run keeps the plain Run button.** There is nothing to replace yet: the prompt of a card that never ran is the prompt the operator wrote, and a selector over one mode is noise. The rule is the same in both places the card is started from — the footer's primary button and the run button of a row in a feature's task list.

**"Run Again" is the old action unchanged.** It calls the same `controller.rerunTask` the button called before, so the card starts again with the prompt it carries now, and the prompt of the card is not touched.

**"Run with new Prompt" writes the prompt first and starts the card second.** The window opens with the card's current prompt in the field, so the operator edits the prompt of the run rather than typing into a blank sheet. The text replaces the prompt of the card through the ordinary update action (`controller.updateTask` with a `{ prompt }` patch), and only a written prompt starts the card — through the same `controller.rerunTask`. The order matters: the write lands before the launch, so the run goes out with the new prompt.

**A refused write starts nothing.** The Host owns the gates (an archived card is read-only, a card under an open execution refuses a content patch), so a refused write leaves the card untouched and the window open with the reason; the run is not asked for. An empty prompt is refused the same way, by the window itself: a run with no instruction is not a run.

**The execution history is not rewritten.** Every execution record carries the snapshot of the prompt it was opened with, so replacing the prompt of the card changes only the NEXT run and never the record of what already ran. This is why the plain update action is enough here: no new ledger action, no new field, no migration.

**The selector rides the board's own menu contract.** The trigger, the focus rule, Escape and the outside press all come from the shared `ActionMenu` (`src/client/board/ActionMenu.tsx`), which was extracted out of `TaskDetail.tsx` so the selector and the board's existing menus are one component. The menu of the footer hangs ABOVE its trigger: the footer is the last row of the card window and the window is its own scrollport, so a menu below the trigger would be clipped by the window it belongs to.

## Alternatives considered

**A separate "Run with new Prompt" button beside "Run Again".** Rejected: two buttons in the footer row would make the row's actions a question, and the second one is a mode of the first. The selector says the same thing in one control and keeps the footer's shape (one primary, one ghost, one danger).

**Opening the edit dialog and starting the card from there.** Rejected: the edit dialog is the form of the card's content and it is gated on `canEditTaskContent`, which a card that has run no longer passes. Making the edit path open for settled cards would reopen the whole content-editing surface for one narrow case and change what the "Edit" button means.

**A new ledger action that carries the prompt and the run in one transaction.** Rejected: the write and the launch are two operations the board already has, and the Host already orders them safely — a refused write never reaches the launch. One more action kind would add a wire case, a Host gate and a ledger transition for a sequence that needs neither.

**Sending the new prompt only to the run, without storing it on the card.** Rejected: the card would then carry a prompt that is not the prompt it was opened with, and the next repeat would run the old words again. The operator wrote the prompt FOR the card; the card keeps it.

**Letting the selector replace the plain Run button everywhere, including a card that never ran.** Rejected: a menu with one choice is a button with extra steps, and the "with new prompt" choice on a card that never ran would be a way to write the prompt before the first run — a different affordance (that is what the create and edit forms are for).

## Consequences

- A card that has already run shows a menu trigger where the run button was, in the footer and in the row of a feature's task list; the menu carries two choices.
- The prompt of a card is editable again for the operator who runs it again: the new prompt is written to the card and the next repeat uses it.
- The execution history of a card is untouched by the new prompt: each record keeps the prompt its run was opened with.
- A card whose write the authority refuses (archived, or running) starts nothing and says why.
- `ActionMenu` is now a component of its own; the board's rank picker, move menu, row menu and header menu all render it.
- The locale keys `detail.runWithNewPrompt` and `detail.newPrompt.*` join the dictionaries of the package (zh as the key source, en beside it, ru in `dsh-i18n`).

## Required verification

- `packages/dsh-tasks-flow/tests/run-again-modes.spec.tsx` pins the operator's surface: the selector offers both choices, "Run Again" runs the card and does not touch its prompt, "Run with new Prompt" writes the prompt into the card and then runs it, an empty prompt starts nothing, a refused write starts nothing and keeps the window open, and the same holds for the run button of a row in a feature's task list.
- `packages/dsh-tasks-flow/tests/task-detail-panel.spec.tsx` pins the footer's shape: the run selector keeps the footer's order (primary action, created stamp, delete) while the primary action is the selector's own trigger.
