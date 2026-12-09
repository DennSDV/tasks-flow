# Agent Note: Every card carries its project's number, assigned once and shown first

Status: implemented

## Problem

The board identified a card by its title alone. Titles are free text the operator rewrites at will, two cards can carry the same title, and nothing on the board said which card came first or which card a message about "the parser fix" meant. The operator asked for a stable short handle: a number, given to a feature, a task and a bug at the moment of creation, continuous inside each project (the workspace the board counts in), impossible to change afterwards, and painted in front of the title everywhere a title shows — the card, the detail header, the subtask and related rows, the pickers.

The field had to be immutable by construction rather than by convention: every write path to the ledger is reachable from the wire, from an import and from the model's tools, so "the UI does not offer it" would not be a guarantee.

## Decision

**The number is minted by the Host at creation and stored as its own field.** `TaskRecord.number` (`src/core/tasks.ts`) sits beside `title`, never inside it. The creation use case (`src/core/use-cases/task-create.ts`) asks `nextCardNumber(tasks, workspaceId)` and writes the result into the new record; the browser never sends a number and never computes one of its own.

**The rules live in one framework-free module.** `src/core/card-number.ts` owns them: `numberScopeOf` (the card's workspace, or one shared bucket for cards that name none), `isCardNumber` (a whole number from 1), `nextCardNumber` (one past the highest number of the project), `cardNumberLabel` (the `#12` the board paints), and `assignMissingNumbers` (the back-fill for documents written before the field existed). The module imports nothing but the record type, so the Host and the browser ask the same predicates and every rule is unit-testable in isolation.

**Immutability is a property of the wire, not of the form.** The update patch type has no `number` field, and the wire gates in `src/protocol.ts` list the accepted keys exactly (`exactKeys`) for both create and update, so a request that carries a number is refused outright, and `applyUpdateTask` copies only whitelisted fields. The model's edit surface goes through the same patch, so no tool can move a number either. The number survives a card changing title, column or parent; it is the card's identity inside its project, not an attribute that tracks its content. A card that changes its PROJECT keeps its number only while that number is still free in the project it moves into - the uniqueness rule of [the per-project uniqueness decision](../bug-fix/2026-12-09-card-number-uniqueness-per-project.md) narrows this one, because two cards of one project must never carry one number.

**The number is never reissued and the list is never re-flowed.** `nextCardNumber` reads the highest number of the project, not the count of its cards, so deleting a card leaves a gap instead of renaming its neighbours: a number that ever appeared on screen keeps pointing at the same card. This is deliberately the opposite of the rejected per-card order field in [the card-order note](2026-12-09-task-board-card-order.md): that one tried to store a position and failed because positions move; this one stores an identity and never moves.

**The ledger back-fills once and never renumbers.** Schema v16 (`src/protocol.ts`, with v15 prepended to `TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS`): loading an older document runs `assignMissingNumbers` over the migrated cards — a card that already carries a usable, still-free number keeps it, a card without one or with a number another card of its project holds gets the next free number of its project, and cards are visited in ledger order so the same document always gets the same numbers. `parseLedger` (`src/core/store.ts`) clears a stored value that is not a usable number rather than letting one break the project's numbering. The import path runs the same back-fill after merging.

**An import cannot rewrite a number the Host already minted.** A card arriving in a browser backup may state its number and the state keeps it (`validImportedKnownFields` refuses a value that is not `isCardNumber`, so a card numbered `0` or `"seven"` is refused as a card, not silently renumbered in place); but when the merging card is one the ledger already numbered, `mergeTask` (`src/host-ledger.ts`) takes the ledger's number over the incoming one — the immutable field is the one field an import never moves.

**The number fronts the title on every surface that shows a title, as inline text of the title itself.** The client rule has one home: `cardNumberTitle` / `cardNumberMark` in `src/client/board/card-view.ts` and the chip component `src/client/board/CardNumber.tsx`, which paints `#12` as an inline span marked `data-card-number` INSIDE the existing `card-title` semantic part — no new `data-dsh-part` value is added to the skins contract, and the element's `textContent` reads `#12 Fix the parser`, so a skin or a test anchoring on the title sees the number as part of it. The surfaces: the board card (`TaskCard.tsx` — title row, accessibility name, tooltip; compact density keeps it on the single line), the detail header and the subtask / related rows and the delete confirmation (`TaskDetail.tsx`), both pickers (`LinkRelatedModal.tsx`, `LinkSubtaskModal.tsx`), the parent line of the new-subtask form (`NewTaskModal.tsx`), the model's card summaries (`src/host/agent-tools.ts`), and the board search (`matchesFilter` in `TasksFlow.tsx`) and the picker needle (`matchesLinkQuery` in `src/core/link-candidates.ts`), which accept both `#12` and the bare digits.

**The label is locale-neutral.** `#12` is digits and a hash: it needs no translation, so the feature adds no key to `zh`, `en` or `ru` copy, and the number reads the same in every language, which is what makes it usable in a message typed in any of them.

## Alternatives considered

**Keep the number in the title text.** Rejected: the title is the operator's free text and editable through every surface; a number inside it could be deleted, and the requirement names immutability explicitly. A separate field that no update path accepts is immutable by construction.

**Renumber the board on every load (dense 1..N).** Rejected: re-flowing means the "parser fix" called `#4` yesterday is called `#7` today after a deletion, which destroys the handle the operator asked for. Gaps are the price of stability, and the price is paid once per deletion.

**Number globally, across projects.** Rejected: the operator asked for continuous numbering inside each project; two workspaces are two boards of work, and each opens its own list at `#1`. Cards that name no workspace share one bucket, so the loose cards still get their own continuous sequence.

**A counter row in the ledger document (next number to hand out).** Rejected: a separate counter can drift from the cards (a deleted card, an import, a hand-edited file), while the highest number among the cards is always derivable and the back-fill keeps it derivable; no extra persisted state means one fewer field to migrate and trust.

**A plain number column on the card, separate from the title.** Rejected: the requirement says the number stands before the title wherever titles show; a separate badge box would add a row to the card grid, fight the compact density, and split one sentence ("#12 Fix the parser") into two elements that a skin has to learn to re-join.

## Consequences

- The ledger schema moves to v16; an older document loads, migrates without loss, and its cards are numbered in ledger order on first load.
- Every card of a project carries a distinct whole number from 1; deleting a card leaves a permanent gap in its project's numbering.
- No surface — browser action, model tool, browser-document import onto an existing card — can change a number after creation.
- The number is readable everywhere a title is: card, detail header, subtask and related rows, pickers, the subtask form's parent line, delete confirmation, model-facing summaries, and it is findable by search in both `#12` and `12` forms.
- No locale keys were added; the label is `#` plus digits in every language.
- The host half of the running service changes (schema, minting, back-fill): the new behaviour takes effect after the user restarts the DSH service.
- The uniqueness of a number inside its project, and the storage-level constraint that keeps it, are owned by [the per-project uniqueness decision](../bug-fix/2026-12-09-card-number-uniqueness-per-project.md).

## Required verification

- `packages/dsh-tasks-flow/tests/card-number.spec.ts` pins the pure rules: scope by workspace with a loose bucket for nameless cards, first card is 1, next follows the highest of its own project, another project does not advance the counter, the label is the hash and the number, the back-fill numbers every card and keeps a card's own usable number, each project counts on its own, a repeated number is repaired, creation goes through the use case, and the update wire gate refuses a number field.
- `packages/dsh-tasks-flow/tests/card-number-ledger.spec.ts` pins the ledger: a pre-numbering document loads with every card numbered, a loaded card keeps its number, an unusable stored number keeps the card and refreshes the number, creation through the ledger takes the next number of its project, an update leaves the number alone, an import keeps a stated number, an import over a numbered card does not rewrite it, an importing number that collides gets a free one, and the model reads the number off a card.
- `packages/dsh-tasks-flow/tests/card-number-view.spec.tsx` pins the surfaces: the card title reads `#12 Fix the parser` with the chip marked `data-card-number`, the accessibility name and the tooltip lead with the number, compact density keeps it, an unnumbered card paints its bare title with no chip, the detail header carries the chip, subtask and related rows lead with the child's number, the delete confirmation names the number, both pickers paint the number in the candidate rows, the subtask form's parent line names the parent's number, and the board filter finds the card by `12` and `#12` and rejects other cards.
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` pins the model surface: the list names each card's number, one card reads with its number beside the title, and editing through the tools cannot change it.
