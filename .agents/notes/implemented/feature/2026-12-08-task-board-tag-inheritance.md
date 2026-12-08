# Agent Note: A parent card hands its labels down to its subtasks

Status: implemented

## Problem

A board card can carry up to eight labels (see [Task labels in the board and in the run prompt](2026-09-13-task-board-tags.md)). A card can also have subtasks (see [Task-board subtasks](2026-09-24-task-board-subtasks.md)). Nothing joined the two: a subtask started with an empty label set, and the person who split a card into subtasks had to write the same labels onto every one of them by hand — once at creation, and again after every edit to the parent's labels, and again after every board-wide rename or delete of a label.

That repetition is not a convenience problem; it is a correctness one. The labels that carry an execution hint are the ones that actually shape the next run (`promptPrefix` is injected into the run prompt ahead of the task body). A parent card labelled `frontend` and `audit to 02-audit/` produced subtasks that ran without the audit hint, because the hint had to be retyped onto each child and someone forgot one. The board then held a parent whose labels described work the children were not actually told to do.

A copy at creation time would not have fixed it either. The parent's labels are not a one-time fact: they get edited, renamed board-wide, deleted by the label manager's cleanup, and the parent's own inherited labels change when its own parent changes. A snapshot taken at creation would drift from the parent within a day, and the drift is invisible — nothing on the card says "this label was copied once, on some day, and nobody has checked it since".

The person asked for this raised the design question up front: should the parent's labels all be passed down, or only the ones that carry a prompt? And they asked for a switch rather than a fixed rule.

## Decision

**A card carries an inheritance mode, and the mode is a statement about that card's children.** `TaskRecord.tagInheritance` is a closed three-value set — `all`, `prompt`, `none` — stored on the **parent** card, because the question "which of my labels do my subtasks get?" belongs to the parent, not to each child. The switch lives in the label section of the card form: the new-task dialog, the edit dialog and the edit-labels dialog all render it, so the mode is edited where the labels it governs are edited. The detail view states the mode and names the labels the card currently hands down.

- `all` — every label of the parent is passed down.
- `prompt` — only the labels that carry a non-blank execution hint are passed down. A label without a hint is decoration and filtering; copying it onto every child would bury the labels that actually reach the run.
- `none` — nothing is passed down. A card written before the field existed declares no mode, and it hands nothing down, exactly as it always did.

The mode defaults to `all` on a card the user creates (the new-task dialog pre-selects it), and a card that declares no mode reads as `none`. A new card therefore behaves the way a person would expect — its subtasks get its labels — while an existing card's behaviour is unchanged until somebody says otherwise.

**Inheritance is live, not a copy.** `src/core/tag-inheritance.ts` holds the only implementation: `selectInheritedTags` decides which of the parent's labels are passed down under a mode, and `applyTagInheritance` re-derives the inherited labels of every card in the ledger. The derivation runs inside the same transaction as every action that can change the answer: creating a subtask, attaching a card to a parent, editing the parent's labels, editing the parent's mode, renaming a label board-wide, deleting a label board-wide, and loading or importing a ledger. A parent that drops a label has it taken back from the children; a parent that gains one has it passed down. The derivation resolves the whole tree, so a parent's own inherited labels count as the parent's labels and the rule reaches down a chain of subtasks.

**A child's own labels are never taken away by the parent.** The inherited copies are recorded apart from the card's own labels (`TaskRecord.inheritedTags` names them; `TaskRecord.tags` remains the combined list the board renders). A card that owns a label of its own wins over an inherited label of the same name, and that label is not recorded as inherited — so a later change on the parent side cannot take it back. Without this split, "inherit" would silently become "override", and a subtask's own label would disappear the moment its parent was edited.

**The field is additive and the ledger versions it.** `tagInheritance` is optional; a card without it behaves exactly as before. The wire gates accept the mode on import, on create and on update, and reject an unknown value; the load repair downgrades an unknown value to "no inheritance" rather than rejecting the row. The ledger schema moves from v8 to v9, and every older generation (v2 through v8) migrates losslessly through the existing normalization pass.

**The mode is not frozen content.** It describes what the card's children receive, not what a past run did, so it stays editable after the first execution, exactly like the labels themselves.

**The model- and provider-facing surfaces carry it.** `tasks_flow_create` accepts a `tagInheritance` argument and stores it; `tasks_flow_update` accepts one too, with an empty string clearing the mode. `tasks_flow_get` and the card summary expose the mode and the inherited labels, so an agent writing subtasks can see what its parent hands down. The external provider face accepts the mode in its create draft and in its content patch. The extension contract version does not move: these are optional members of existing faces, not new faces.

## Alternatives considered

**Pass every label and leave the choice to the user per subtask.** Rejected: it makes the parent say nothing, so the parent cannot be trusted to describe its own children. The person's own question — all labels, or only the ones with a prompt — is a question about the parent's labels, so the mode belongs on the parent.

**Copy the parent's labels at subtask creation and leave it there.** Rejected: this is the drift described above. The parent's labels are edited, renamed, deleted and inherited themselves; a snapshot cannot stay true, and nothing on the card would say it had stopped being true.

**Re-derive only on explicit parent edits, not on renames and deletes.** Rejected: a board-wide rename touches every card that carries the label, including the inherited copies. If the rename did not follow the inherited copies, the child's label would keep the old name while its inherited marker pointed at the new one — the board would show a label that no longer exists anywhere.

**Let a parent's edit overwrite a child's labels outright.** Rejected: it makes "inherit" mean "override". A subtask with a label of its own would lose it because of an unrelated edit to its parent. The own-labels-versus-inherited-labels split keeps the parent's change from reaching what the child owns.

**Make the mode a child-side setting ("inherit from my parent").** Rejected: the same parent would then carry contradictory statements from its children, and the parent's own labels would have to be inspected per child. The mode is a property of the parent, and the child's own labels remain the child's.

**A boolean "inherit labels" instead of three modes.** Rejected: the person was asked specifically whether all labels or only the prompt-carrying ones should come down, and the middle answer (only the prompt-carrying ones) is the one that matches how the board actually uses labels — the hint-bearing ones are the ones that reach the run. A boolean forces the choice to be made again at every parent.

**Store the inherited labels as real copies in the child's `tags` with no separate record.** Rejected: then there is no way to tell which of a child's labels came from the parent, so a parent edit can no longer take a copy back without also taking the child's own label of the same name. The separate `inheritedTags` record is what makes the take-back possible.

## Consequences

- The board's label surface gains one control per card form and one statement in the detail view; the label badge list itself is unchanged, so a card with inherited labels looks like any other labelled card.
- `applyTagInheritance` is the single source of truth for the derivation, shared by the host half and the browser half. No other place may re-implement the rule.
- The derivation is idempotent: re-deriving an already consistent ledger rewrites nothing, so a card whose labels did not change keeps its `updatedAt` and does not churn the board.
- The derivation respects `TASK_TAG_LIMIT`: a card never carries more labels than the board allows, so an inherited label that would overflow is dropped rather than pushed past the limit.
- The ledger schema is now v9. The migration list grows by one generation, and the load path re-derives the inherited labels of every card so a ledger written before this change gets its inheritance state on first load.
- The card form writes the mode the user CHOSEN. A card that declares no mode yet (every card written before the field existed) must be able to declare one from the form, so the form sends the chosen value and never a clearing null: the first implementation sent the null for exactly those cards, which erased the mode the user had just picked and left the switch showing "inherit nothing" again. A form the user leaves untouched still sends no mode at all, so a card that declares none keeps declaring none.
- Required verification: `packages/dsh-tasks-flow/tests/tag-inheritance.spec.ts` covers the three modes, the selection rule, creation, attach and detach, a parent's label and mode changes, a board-wide rename and delete, and idempotence; `tests/tag-view.spec.tsx` covers the switch itself; the ledger, protocol and host-face suites carry the v9 schema fixtures.
- Required verification of the form as well: `tests/tag-view.spec.tsx` drives the real edit dialog — a card that declares no mode, the user picks a mode and saves, and the chosen mode reaches the board; a form left untouched sends no mode at all.
