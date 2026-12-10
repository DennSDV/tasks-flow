# Agent Note: A card is counted in the project it hangs under, and the cards without a project float above the board

Status: implemented

## Problem

The board still showed two cards under one number after the per-project uniqueness rule shipped. Two cards of the main project carried `#13` (a task "Выбор скилов для выполнения сабтаска" and a task "Заменить Run на feature кнопкой Run Next Task"), and a bug "Ошибки run failed и no result в карточке в статусе в прогресс" carried `#28` next to a task of the same project.

The cause was the meaning of "the project of a card". The uniqueness rule counted a card in the project its `workspaceId` names, and every card that names no project shared ONE bucket that numbered itself from `#1`. The board, however, does not show that bucket apart: the cards without a project float next to every project, so their numbers stand side by side with the numbers of the projects. The bucket restarted at 1 and the projects also counted from 1, so the two sequences met.

The bucket was not the only way in. A card that hangs under a card of a project is part of that project on the board, but its own `workspaceId` may name none: it was created before its parent was put into a project, or it was created by a path that dropped the project (the defect button in the board took the workspace of the card it was opened from and nothing else). Such a card fell into the bucket, took a number from 1, and collided with a project that also counted from 1. Twenty of the twenty-four cards in the bucket were of that kind: they hung under cards of the main project and were counted outside it.

## Decision

**The project a card is counted in is the one it names, or the one the nearest card above it names.** `cardScopeOf` (`src/core/card-number.ts`) walks the `parentId` chain upward, cycle-safe, and returns the first `workspaceId` it meets; a card that names no project anywhere above it counts with the cards that name none. The mint, the conflict check and the back-fill all read that scope, so a subtask of a feature is numbered in the project of that feature even when it never stored a project of its own.

**The cards that name no project are numbered above the whole board.** They float next to every project, so their number may not repeat a number any card carries: `nextCardNumber` gives them a number above the highest the board shows, and a project card may not take a number a card without a project holds either (`forbiddenNumbers`). The projects keep the numbers they show; a card without a project yields.

**A card that changes its project is numbered again there when it has to, and the scope it is counted in is the one that decides.** `applyUpdateTask` (`src/core/use-cases/task-update.ts`) and `applySetParent` (`src/core/use-cases/task-parent.ts`) compare the scope before and after the change, not the stored workspace: a card whose parent moves it into another project is numbered in that project, and a card whose project is cleared falls back to the project of the card it hangs under instead of dropping out of it.

**The mint reads the same scope.** `applyCreateTask` (`src/core/use-cases/task-create.ts`) counts a new card in the project it names, or - when it names none - in the project of the card it hangs under. The defect button in the board (`src/client/board/CreateBugControl.tsx`) passes that scope as the project of the new bug, so a defect found on a card lands in the project of that card.

**The repair at the storage boundary keeps the board whole.** `assignMissingNumbers` numbers the cards of a project first - the cards that NAME the project keep the number they show, and the cards that only reach it through a parent yield to them - and then numbers the cards without a project above the highest number the board carries. The document the Host stores therefore has one number per card the board shows side by side, which is what `cardNumberConflicts` and `hasUniqueCardNumbers` check at every write (`src/host-ledger.ts`).

## Alternatives considered

**Keep the bucket of the cards without a project and number it after the projects.** Rejected: the board shows those cards next to every project, so a shared sequence that restarts at 1 is a collision waiting to happen; the bucket was the very reason two cards of the main project showed one number. Numbering those cards above the board costs the operator nothing - they are rare, they float, and their numbers stay stable once shown.

**Count a card only in the project its own `workspaceId` names, and repair the stored cards instead.** Rejected: the board puts a subtask in the column of its feature, so the operator reads it as part of that project; counting it elsewhere makes the project show a gap and makes the defect the number was supposed to prevent reappear the next time such a card is created. The scope has to be the one the board shows.

**Renumber every card of the affected project.** Rejected: renumbering moves numbers the operator has already used in messages ("the parser fix is `#4`"). Only the card that cannot keep its number moves, and it moves above the board, so every number that was on screen keeps pointing at the card it was on.

**Give the cards without a project numbers of their own series far away (say `#1000`).** Rejected: a magic base invents a second numbering scheme that nobody asked for and that later numbers of the board would run into. "Above the highest number the board carries" is derived from the cards themselves, so it stays true after every deletion and every new card.

**Write the inherited project into the stored card when it is created.** Rejected: the stored `workspaceId` is the project the card was BORN in, and other rules read it (the board filter, the execution target). A card may legitimately sit under a card of a project while naming none; deriving the scope at read time keeps the stored fact honest and the derived fact derived.

## Consequences

- A card that hangs under a card of a project is numbered in that project, and a project shows one number per card - a feature, a task and a bug share the project's counter.
- A card that names no project anywhere above it is numbered above the whole board and never repeats a number any card shows.
- The live ledger of this installation was repaired when the Host loaded it with this build: twenty-three duplicated numbers were reported in the log, and the repaired document has one number per card in every scope.
- Clearing the project of a card no longer drops it out of its project when it hangs under a card of one; it hands it back to the project of its parent.
- The host half of the running service changes (the mint, the scope, the repair): the new behaviour takes effect after the user restarts the DSH service.
- The uniqueness of a number inside its project, and the storage-level constraint that keeps it, are owned by [the per-project uniqueness decision](2026-12-09-card-number-uniqueness-per-project.md); the numbering the number belongs to is owned by [the card-numbering decision](../feature/2026-12-09-card-numbering.md).

## Required verification

- `packages/dsh-tasks-flow/tests/card-number.spec.ts` pins the pure rules: a card that names no project is counted in the project of the card it hangs under, the nearest project above it wins, a card that names a project of its own keeps it, a card that names no project anywhere counts with the cards without a project, the back-fill numbers such a card inside the project it reaches and keeps the number the project card shows, a new subtask of a card that names no project is numbered in the project above it, and the free number of the cards without a project lies above the board.
- `packages/dsh-tasks-flow/tests/card-number-ledger.spec.ts` pins the storage layer: a document whose card under a project repeats a project number is repaired on load, the project card keeps the number it shows, the repaired file is what lands on disk, and the links between the cards stay untouched.
