# Agent Note: One number per card inside its project, enforced by the ledger

Status: implemented

## Problem

The board numbered every card inside its project, but the number was only unique by convention: nothing in the stored document forbade two cards of one project from carrying the same number. The operator found the consequence on the board - two tasks of one project both showed `#13` - and the number had stopped being a handle at all: a message naming `#13` pointed at two cards.

Three paths could put the same number under two cards of one project. A card that changes its project keeps the number it shows, so moving a card into a project that already used that number produced a clash. A card created with a padded project id (`' ws-1 '`) was minted in the padded scope and stored in the trimmed one, so its number was counted in a project it did not live in. And the ledger stored whatever a transition produced: the uniqueness rule existed only at the mint, so any other write path (an import of a browser backup, an extension saving a record, a hand-edited file) could store a clash, and only the next start-up repaired it - in memory, after the operator had already seen the duplicate.

## Decision

**The number is unique inside a project, and the ledger enforces it where the document is written.** `src/core/card-number.ts` owns the rule: `freeCardNumber` hands out the number a card may carry in a project (its own while that number is free there, otherwise the next free one), `cardNumberConflicts` lists the (project, number) pairs more than one card claims, and `hasUniqueCardNumbers` is the predicate the ledger checks. `assignMissingNumbers` stays the repair: every card ends up with a number, and no two cards of one project share one. The project a card is counted in is the one it names or the one the card it hangs under names, and the cards that name no project float above the whole board - see [the scope-from-ancestry decision](2026-12-10-card-number-scope-from-ancestry.md).

**The constraint lives at the storage boundary, not at the mint.** `src/host-ledger.ts` runs the repair before every write (`commit`) and while loading (`normalizeDocument`), so every write path stores a document that obeys the rule: a create, an import, a card that changes its project, an extension that saves a record, a hand-edited file. A document that breaks the rule is repaired rather than stored, and the repair is reported in the log, because a card that changes its number is something an operator may want to look at.

**A card that changes its project is numbered again there when it has to.** `applyUpdateTask` (`src/core/use-cases/task-update.ts`) compares the project before and after the patch: the card keeps its number while that number is free in the project it moves into, and is numbered again inside the new project when it is not. The card that already lived in the target project keeps the number it has always shown - uniqueness is enforced in favour of the card whose number was already on screen, not in favour of the card that arrived. This narrows the [card-numbering decision](../feature/2026-12-09-card-numbering.md), which had the number survive a change of workspace: the number still survives a change of title, column and parent, but a project is the one move that can cost it the number, because the number means "my place in this project".

**The mint counts the project the card lands in.** `applyCreateTask` normalizes the project id before it asks for a number, so a padded id (`' ws-1 '`) is counted in the same project the card is stored in.

**Concurrent creations cannot collide.** The Host is the single writer of the ledger: it holds the lock file, and `applyRequest` and `apply` are synchronous, so a number is minted against the live document and never against a snapshot. Two creates that arrive one after the other get different numbers, and a replayed request id is answered from the request cache instead of creating a second card.

**The repair touches the `number` field only.** Links between cards (the parent link, the informational links, the extension payloads) name card ids, not numbers, so a repaired document keeps pointing at the same cards; the migration is safe for a board that already runs.

## Alternatives considered

**Refuse the write that would break the rule.** Rejected: the ledger has no way to ask the operator which of two cards should own a number, and refusing would lose a card the operator just created. Repairing keeps the card and the board usable, and the log says what happened.

**Renumber the whole project whenever a clash appears.** Rejected: renumbering moves every number of a project and destroys the handle the operator uses in messages ("the parser fix is `#4`"). Only the card that cannot keep its number is moved.

**Number the card globally and let the project be a decoration.** Rejected: the operator asked for a number inside a project, and the board shows projects side by side; a global counter would make the second project continue the first one's sequence and would say nothing about the project a card belongs to.

**Keep the number across a project change and let the clash stand.** Rejected: that is the defect this note fixes. Two cards of one project under one number make the number useless as a handle, which is the whole point of the field.

**Add a separate uniqueness index to the document.** Rejected: the numbers are already derivable from the cards themselves, and an index would be a second thing to migrate, to keep in step and to trust after a hand edit. The repair derives everything from the cards.

## Consequences

- Two cards of one project can never carry the same number, whatever wrote them; two projects may still both hold number 13.
- A card that moves into a project that uses its number is numbered again there, and the card that already lived there keeps the number it shows. The model that moves a card reads the new number back from the update result.
- A document that already carries a clash is repaired on the next start of the Host and the repaired file is what the board then serves; the repair is reported in the log.
- The numbering stays a property of the card, not of the wire: the update patch still carries no `number` field, so nothing can rewrite a number on purpose.
- The host half of the running service changes (the mint, the update path, the storage boundary): the new behaviour takes effect after the user restarts the DSH service.

## Required verification

- `packages/dsh-tasks-flow/tests/card-number.spec.ts` pins the pure rules: a clash is reported and named, two projects may hold the same number, a card that moves into a project that uses its number is numbered again there while the card that already lived there keeps its number, a card that moves into a free number keeps it, a card that leaves every project is numbered above the board, the free number of a project is the one after its highest, and a card created with a padded project id is numbered in the project it lands in.
- `packages/dsh-tasks-flow/tests/card-number-ledger.spec.ts` pins the storage layer: a document that states one number twice is repaired on load and the repaired file is what lands on disk, the repair leaves the parent and related links alone, a card moved into a project that uses its number never lands in the file under a taken number, two cards created one after another carry different numbers, and a card created after a move does not take the number the moved card left behind.

The scope a card is counted in, and the cards that name no project, are owned by [the scope-from-ancestry decision](2026-12-10-card-number-scope-from-ancestry.md).
