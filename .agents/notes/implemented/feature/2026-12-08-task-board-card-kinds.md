# Agent Note: The board gains card kinds — Feature, Task and Bug

Status: implemented

Partially superseded: [Remove the bug board and the bug workflow](../simplification/2026-12-09-remove-task-board-bug-lane.md) removes the Bug's own workflow — the separate board, the separate tab and the bug stages. [Cards carry informational links, and no subtasks](2026-12-09-related-cards.md) removes the subtask section from the leaf cards and gives them an informational link to other cards instead. [A feature owns task, research and bug cards](2026-12-17-feature-owns-research-and-bug-cards.md) widens the set a feature owns: a card under a Feature is a Task, a Research card or a Bug card, and the Bug is no longer unconditionally standalone. The kinds, the module that holds them and the tree they form are unchanged.

## Problem

The board had one entity: a Task. A Task could own a list of subtasks, and the subtasks could own subtasks of their own up to the deployment's depth limit. One word therefore had to mean two things at once — "the thing you work on" and "the container that holds a list of work" — and the container won in practice: every root card on the board was, structurally, a feature, and it said so with a name ("Task") that meant the opposite.

The operator asked for three things:

1. A new card must ask which kind of card it is before it is created.
2. The existing Task entity becomes the Feature: a Feature owns a list of Tasks, and a Task is a leaf — a final, independently runnable element that can never hold a list of subtasks of its own.
3. A Bug is a new, standalone kind with its own card and its own workflow (that workflow was later removed; see [Remove the bug board and the bug workflow](../simplification/2026-12-09-remove-task-board-bug-lane.md)).

## Decision

**Three kinds, one union.** `TaskType` is `feature | task | bug`, stored on the card as `TaskRecord.type`. The kinds and the shape of the tree they form live in one module, `src/core/task-type.ts`: `taskTypeOf(task)` reads the effective kind, `canOwnChildren(type)` answers whether a card of that kind may own children, `childTaskType(type)` gives the kind a child gets, and `isStandaloneType(type)` answers whether the kind stands on its own. Every surface — the create use case, the parent-link use case, the board, the detail view, the agent tools — asks that module, so no surface can accept a tree the others refuse.

**A card's kind follows its position.** A card that hangs under nothing is a Feature; a card that hangs under a Feature is a Task (later widened to a Task, a Research card or a Bug card — see [A feature owns task, research and bug cards](2026-12-17-feature-owns-research-and-bug-cards.md)); a card that hangs under a Task or an Experiment is refused. The kind is not a free choice the tree has to accommodate: it is derived from where the card sits, and the two paths that can move a card agree on that derivation. `applyCreateTask` computes the kind from the parent (a child of a Feature is a Task) and refuses a stated kind that the position does not allow; `applySetParent` does the same when a card is linked or detached. A root card is created as a Feature or a Bug — a Task without a Feature above it would be a leaf with no owner, so it is refused.

**A Task is a leaf.** Only a Feature owns a list. A card under a Task is refused ("a task cannot own subtasks"), a card under a Bug is refused, and a card that owns tasks of its own cannot be hung under a Feature. The deployment's `maxSubtaskDepth` setting no longer describes a tree shape: the shape is now fixed, and the setting only ever bites in the one case the kind rules already forbid. The depth gate stays as the tree's structural gate (existence, cycles, archived parents) and is checked ahead of the kind rules, so a cycle is still reported as a cycle.

**A Bug is standalone.** It hangs under nothing and owns nothing: it is never a child, never a parent, and never detached. The ledger's create and parent-link paths refuse both directions with the same wording. (Widened later: a Bug may hang under a feature and keeps its kind there, and the Experiment card is the only kind that stands alone — see [A feature owns task, research and bug cards](2026-12-17-feature-owns-research-and-bug-cards.md).)

**The chosen kind travels with the card.** It is part of the create input on the wire (`src/protocol.ts` accepts `type` and refuses a name outside the closed set of three), part of the imported card's projection, part of the card the agent tool creates (`tasks_flow_create` takes `type` with the values `feature` and `bug`), and part of the card the ledger stores: `TaskRecord.type` is written by `createTask`, and `stampTaskTypes` fills in the kind of a card written before the kind existed — a root card becomes a Feature, a card that hung under one becomes a Task. The ledger schema therefore moves to **v13**, and every older generation still migrates losslessly.

**A Bug has a workflow of its own.** (Superseded by [Remove the bug board and the bug workflow](../simplification/2026-12-09-remove-task-board-bug-lane.md): a Bug now follows the board's shared workflow and lives on the main board, so the bug stages, the bug card and the bug lane are gone.) The board's columns stay the seven shared ones (the runner settles a run into them), but a Bug reads them through its own stages: `src/core/bug-workflow.ts` maps each column to a Bug stage — reported, triaged, fixing, verifying, resolved, rejected — and the two gate columns are one stage, because a bug is verified before it is resolved. The board gives Bugs their own lane: `BugCard.tsx` is a card of its own that names the stage instead of the column and wears no lineage badge, the board header carries a switch between the task board and the bug board, and the bug lane's columns are titled with the bug stages. A Bug is therefore visible, countable and workable without pretending to be a Task.

**The kind is visible wherever the operator looks.** The new-card dialog asks which kind to create (a card created under a Feature was always a Task, so the choice was not offered there; the choice is offered now, and it offers the three kinds the feature owns), the board card wears a kind badge, the opened card names its kind, and the link picker never offers a Bug (the picker offers the kinds a feature owns now, and it shows the kind of every candidate).

**A Feature carries no run prompt.** A Feature is a container: it is not run on its own, it only runs the tasks inside it, so it has no instruction of its own to be run with. The rule lives beside the other shape rules in `src/core/task-type.ts` (`carriesRunPrompt(type)`) and every surface asks it: the create and the edit form do not offer the field for a Feature, the detail view paints no run-prompt block for one, the create and the update path drop a prompt a caller sent for one, and `tasks_flow_get` omits `prompt` for one. A Task and a Bug are run on their own and keep the field everywhere. The field stays in the record shape — a Feature stores an empty prompt — so the ledger schema does not move. See [A feature card carries no run prompt](2026-12-09-feature-card-run-prompt.md).

**A leaf card shows no subtask section.** The detail view paints the subtask block — the parent link, the list of owned tasks, the add / link / detach controls and the cascade note — only for a Feature, the one kind that may own tasks. A Task and a Bug show a "Related cards" section instead: the cards they are logically related to, with a link action and an unlink action. The relation is informational only — it gives the model the context of the other card and grants no power over it — and it is stored on the card that holds it as `TaskRecord.relatedTaskIds`. The tree itself does not move: `set-parent`, the depth gates, the import repair and the cascade dispatch of a feature are unchanged. See [Cards carry informational links, and no subtasks](2026-12-09-related-cards.md).

## Alternatives considered

**Keep one kind and add a "container" flag.** Rejected: the operator asked for kinds, and a flag would have to be read alongside the parent link at every rule, with the same two meanings the single word had. The kind replaces the parent link as the thing that says what a card is.

**Let a Task keep owning subtasks and add a Feature alongside it.** Rejected: that is the ambiguity the request was about. The old Task entity is *replaced* by the Feature, so a root card is a Feature and a card under it is a Task; there is no third shape and no card that is both.

**Make the kind free-form and let the operator set any combination.** Rejected: a Task that owns subtasks is exactly the ambiguity being removed, and the tree would have to carry rules for every combination. The kind is a closed set of three and the tree follows from it.

**Give a Bug its own status values instead of its own stages over the shared columns.** Rejected: the settlement machinery, the scheduler, the run budget and the agent tools all settle into the shared columns; new statuses would have to be taught to every one of them, and the columns would then mean different things on different cards. A Bug's own workflow is a *reading* of the shared columns, which is where the "own workflow" is visible without forking the board.

**Keep the `maxSubtaskDepth` setting as the shape of the tree.** Rejected: with the kind rules the tree has exactly one legal shape (Feature → Task), so a depth of three would be a setting that could never be reached. The setting stays as the structural gate it always was, and the kind rules answer the shape question instead.

## Consequences

- Creating a card asks for its kind; a root card is a Feature or a Bug, a card under a Feature is a Task.
- The old Task entity became the Feature: a card that used to own a list now says so, and the cards under it became Tasks.
- A Task is a leaf: it runs on its own, it owns nothing, and the depth setting no longer describes a tree.
- A Bug is standalone; its own card, its own stages and its own lane on the board were later removed, so it follows the shared workflow on the main board.
- The kind is stored, transmitted, imported, exported and reported; the ledger schema is v13 and v12 documents migrate losslessly.
- A Feature carries no run prompt: the field is gone from its forms and its detail view, and the Host drops a prompt sent for one.
- A leaf card shows no subtask section: a Task and a Bug carry a "Related cards" section instead, and the relation it holds is informational only.
- The copy grew by twenty-eight locale keys in each of `zh`, `en` and `ru`.
- The three depth-related tests and the three "a subtask of a subtask" tests were rewritten to the new contract: the refusal is now about the kind, not about a depth.

## Required verification

- `packages/dsh-tasks-flow/tests/task-types.spec.ts` pins the kinds themselves: a card without a stated kind takes the kind its position implies; only a Feature owns children; a Bug card sits in one of the shared columns; the create path stores the chosen kind, refuses a root Task, refuses a kind a position does not allow, and refuses a card under a Task or an Experiment; the link path makes a free card a Task, returns a detached card to the root as a Feature, and refuses a card under a Task or an Experiment; the wire gate accepts the three kinds and refuses anything else, the chosen kind rides the create action and the import, and the ledger stamps the kind of a card that does not state one and keeps the kind a card does state.
- `packages/dsh-tasks-flow/tests/task-kind-view.spec.tsx` pins the operator's surface: the new-card dialog offers the two root kinds and creates the chosen one, offers the three kinds a Feature owns under it and creates the chosen one, the board card wears its kind badge, the board shows a Bug card beside every other card with the shared column titles and offers no board of its own, the opened card names its kind and offers no add control for a leaf, and the link picker offers every kind a Feature owns and never an Experiment card.
- `packages/dsh-tasks-flow/tests/subtasks.spec.ts`, `tests/subtask-run.spec.ts`, `tests/host-controller.spec.ts` and `tests/agent-tools.spec.ts` pin the new tree contract: a card under a Task is refused whatever the depth limit says, and the depth limit never overrides the kind rule.
- `packages/dsh-tasks-flow/tests/run-results.spec.ts` and `tests/host-ledger.spec.ts` carry the v13 schema fixture and pin the migration of the older generations into it.
