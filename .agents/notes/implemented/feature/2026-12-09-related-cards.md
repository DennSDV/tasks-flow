# Agent Note: Cards carry informational links, and no subtasks

Status: implemented

Partly superseded by [the launch context note on the feature card](2026-12-09-task-board-launch-context-feature-id.md): the launch context has no related section any more — the cards a card names as linked to it are listed among its linked cards, and the run prompt carries them through the `%LINKED_CARDS%` token, not `%RELATED_CARDS%`. The live contract is `packages/dsh-tasks-flow/docs/features/card-model.md` (section «Связи между карточками»).

## Problem

The board's kinds are a first-class fact of the ledger (`TaskRecord.type`, decided by the position of the card): a feature owns a list of tasks, a task is a leaf, a bug stands alone. The leaf kinds still carried the whole subtask apparatus in their detail page: the parent link, the note about the depth limit, the list of subtasks and the add / link / detach controls — controls that could not do anything, because a leaf owns nothing. The block was a lie to the operator: it offered to grow a tree that the kind rules forbid.

At the same time the operator wanted a way to say that two cards belong to the same piece of work — for instance that they implement the same functionality — so that a run of one card would take the other card's functionality and context into account. The board had no relation for that: the only relation it had was the parent link, and that one is a tree, not a remark.

## Decision

**The subtask section belongs to the feature alone.** In `src/client/board/TaskDetail.tsx` the old `SubtaskSection` is split in two: `OwnedTasksSection` (a feature only: the tasks it owns, grouped by their column, the add / link / detach controls and the cascade-dispatch note) and `RelatedSection` (a task and a bug: the cards they are logically related to). The mount site asks the kind rule that already exists — `canOwnChildren(kind)` — so no surface decides on its own what a card may own. The tree itself does not move: `set-parent`, the depth gates, the import repair and the cascade dispatch of a feature are untouched.

**The relation is a list on the card, and it is informational only.** `TaskRecord.relatedTaskIds` names the cards one card is logically related to. The link carries no power, and that is true by construction rather than by convention: the transition (`applySetRelated` in `src/core/use-cases/task-related.ts`) touches exactly one field of exactly one card — the list of the card that holds the link. It never starts the linked card, never changes its state, never moves it, never re-parents it and never creates a subtask under it. The linked card does not even know that it is linked: the relation is one-directional, stored on the card that makes the claim.

**The rules live in one framework-free module.** `src/core/related.ts` owns them: `normalizeRelatedTaskIds` repairs a persisted list (a broken entry loses itself, a list that repairs to nothing clears the field), `relatedIdsOf` and `relatedCardsOf` read it, `canLinkRelated` refuses a link to the card itself, `isRelated` answers "are these already linked". The module imports nothing but the record type, so every rule is unit-testable in isolation and the browser and the Host ask the same predicates.

**The Host owns the transition.** The action `set-related` (`src/protocol.ts`: `taskId`, `relatedTaskId`, `linked`) travels through the same wire gate as every other action (`ACTION_KINDS` in `src/host-service.ts`), and the ledger (`src/host-ledger.ts`) is the only writer: it refuses a link held by a card that is unknown or archived, a link to the card itself and a link to a card that is not on the board, and it records the link otherwise — a link that POINTS AT an archived card is recorded, because an archived card still carries context and the read-only rule binds the card that holds the list, not the card it points at. The browser (`BoardController.setRelated`) sends the action and enables the controls; it never decides. On load, `repairRelatedLinks` drops a link whose target row is gone and a link a card points at itself: a dangling link is noise, not damage, so the card loses the link and not the row.

**The model is told what the link means.** The launch context (`src/core/launch-context.ts`) collects the related cards into a list of their own (`related`) and the section names them under a new token `%RELATED_CARDS%`, under the line "Related cards (context only: read them if they help, but never run them, never change their state and never manage them)". The operator may rewrite the wording — the token is part of the template — but the default says plainly that the relation carries context and no power. The same sentence stands in the browser copy (`detail.related.note`, `link.related.hint` in `zh`, `en` and `ru`), so the operator reads the same rule the model reads.

**The picker is wide on purpose.** `LinkRelatedModal` offers every other card on the board: the relation itself is not narrowed by a kind or by a position in the tree, because two cards that implement the same functionality may sit on opposite ends of the board, and on opposite sides of the archive. It leaves out the card itself and the cards that are already linked. An archived card stays in the pool and is marked "Archived" on its row: the archived twin of a card is exactly the neighbour an operator looks for when the same work was recorded twice and one copy was archived.

**The picker narrows its list by what the operator asks for, and a feature is not ticked by default.** The picker carries a text needle, a status filter and a kind filter (`src/core/link-candidates.ts`: `linkCandidatePool` holds the rule of what may be linked at all, `matchesLinkQuery` and `filterLinkCandidates` narrow it). The filters are a view of the list, not a rule about the relation: a filtered-out card stays linkable and the Host still re-checks the action. The kind filter opens with a task and a bug ticked and a feature UNTICKED, so the list opens on the kinds a leaf is linked to; the operator ticks the feature kind when a feature is exactly what the link points at. A card with no kind of its own counts as the kind its position implies, so a card that hangs under a feature is a task and a root card without a kind is a feature.

## Alternatives considered

**Keep the subtask block on a leaf and just disable the controls.** Rejected: the operator asked for the section to be gone from the cards of type task and bug. A greyed-out block still says "this card has a list of subtasks", which is the very thing the kinds forbid.

**Remove the whole hierarchy, including the feature's own tasks.** Rejected: the feature's list of tasks is the product's fixed shape — a feature owns the tasks it runs, and the cascade dispatch of those tasks is how a feature is executed at all. The operator's own words ask for the subtask section and its management to go from the task card and the bug card, and to be replaced by an informational link; the tree of the feature is not a subtask of the feature, it is what the feature is.

**Make the link two-directional, so that a card sees what it is linked to.** Rejected: a link is a claim one card makes about another. Writing it on both sides would mean two cards quietly editing each other — which is exactly the power the operator refused — and would double the writes for one click.

**Let the link start the linked card, or open it in the same run.** Rejected: this is the one thing the operator ruled out explicitly. The link is context for the model, nothing more; the model may read the other card if it wants, on its own decision, exactly as it may read any other card.

**Keep the subtask depth setting as the limit of the related list.** Rejected: the depth setting describes the tree, and the tree is now fixed as Feature → Task. The related list has no limit and no depth; it is a remark, not a structure.

## Consequences

- A task card and a bug card show a "Related cards" section instead of a subtask section: the linked cards with their column, a link action and an unlink action, and no control that could create or manage a subtask.
- A feature card keeps its list of owned tasks and everything that goes with it.
- The relation is stored on the card that holds it, is one-directional, and grants no power over the linked card.
- A run of a card sees the related cards under a line that says they are context only; the operator can change the wording and the token `%RELATED_CARDS%` carries the list.
- The ledger schema moved to v15 with this change (v14 added only the branch-isolation record, v15 only the list of related cards); older documents migrate without loss. The current schema version is owned by `packages/dsh-tasks-flow/docs/features/host-registry.md` (v21).
- The copy grew by eleven locale keys in each of `zh`, `en` and `ru`, and the launch-instruction hint names the new token.
- The picker offers a text needle, a status filter and a kind filter; the kind filter opens with a task and a bug ticked and a feature unticked, an archived candidate stays in the list marked, and the copy grew by five more keys in each of `zh`, `en` and `ru`.

## Required verification

- `packages/dsh-tasks-flow/tests/related-cards.spec.ts` pins the rules: a broken list repairs entry by entry, a card cannot be related to itself, linking changes nothing on the linked card, an unknown card and a link to a card the board does not hold are refused, a link that points at an archived card is stored while a link held by an archived card is refused, and the wire gate accepts the action only with a direction and a target.
- `packages/dsh-tasks-flow/tests/related-cards-view.spec.tsx` pins the surface: a task card and a bug card carry the related block and no subtask block, the block states that the link is informational, the linked cards are listed with their column, unlinking asks for exactly that pair, and the picker offers every other card of the ticked kinds, leaves out an already linked one and records the link through the controller.
- `packages/dsh-tasks-flow/tests/link-candidates.spec.ts` pins the rules of the picker's own filters: the pool leaves out the card itself and the cards that are already linked while an archived card stays a candidate, the needle matches the title, the description and the label names, the status and kind filters narrow the list, and the default of the kind filter leaves the feature unticked.
- `packages/dsh-tasks-flow/tests/related-card-filters-view.spec.tsx` pins the filters as the operator meets them: the needle field and the two filter rows are there, a feature stays out of the list until its kind is ticked, the needle hides the cards that do not carry it, turning a status off hides the cards of that column, an empty result says that no card matches the filter, and the search finds an archived twin and marks its row as archived.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` pins the authority: the link rides on the card that holds it, the linked card keeps its state and its place on the board, a link to a card that is not there is refused, and a document whose link points at a card that is gone keeps the card and drops the link.
- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` pins the model surface: the related cards are collected into their own list, a related card the board no longer holds is not named, and the section says the relation is context only.
- `packages/dsh-tasks-flow/tests/subtask-view.spec.tsx` and `tests/task-kind-view.spec.tsx` pin the surface that went away: a leaf card has no subtask block at all.
