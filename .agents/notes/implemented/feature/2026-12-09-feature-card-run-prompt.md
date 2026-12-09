# Agent Note: A feature card carries no run prompt

Status: implemented

## Problem

The board's kinds are a first-class fact of the ledger (`TaskRecord.type`, decided by the position of the card): a feature owns a list of tasks, a task is a leaf, a bug stands alone. The kinds differ in one more way that nobody had written down: a feature is a container. It is not run on its own — the run of a feature is the dispatch of the tasks inside it — while a task and a bug are run on their own and need an instruction to be run with.

The run prompt (`TaskRecord.prompt`) was still offered to every kind. The create dialog asked for it under every card type, the edit dialog showed it, the detail view rendered a "Run Prompt" block for it, and the agent tool surface let a model send one for any card. A feature therefore carried a field that nothing ever read: the run of a feature is composed from its descendants, and the body of the feature's own prompt was never the instruction of that run. The field was noise on the operator's screen and a lie to the model — it said "this card has an instruction to run it with" about a card that is not run.

The operator asked for the field to be removed from the cards of type feature, and for one thing to stay true at the same time: a feature may run the tasks inside it, but the feature itself must not become runnable.

## Decision

**One rule, one module, every surface asks it.** `carriesRunPrompt(type)` in `src/core/task-type.ts` is the single source: a feature carries no run prompt, a task and a bug do. It joins `taskTypeOf` / `canOwnChildren` / `childTaskType` / `isStandaloneType` in the module that already owns the shape rules of the tree, so no surface can decide the question on its own.

**The forms stop offering the field.** `TaskContentFields` in `src/client/board/TaskForm.tsx` takes a `showPrompt` flag, and both forms pass the answer of the rule: the new-task dialog asks it about the kind the operator picked (`src/client/board/NewTaskModal.tsx`), the edit dialog asks it about the kind of the card being edited (`src/client/board/EditTaskModal.tsx`). A feature therefore has no run-prompt field at all, and the edit form sends no `prompt` in its patch — there is nothing to save.

**The detail view stops rendering the block.** `src/client/board/TaskDetail.tsx` paints the "Run Prompt" section only for the kinds that have one. A feature's detail page says what it is (a container with a list of tasks) and shows no instruction, because there is none.

**The detail view of a feature carries no run button.** The same file paints the footer's Run button only for the kinds that are run on their own, so a feature offers nothing to press where the run would be: a container is not run, and a button that promised otherwise was a lie of the same kind the removed field was. Its tasks are started from the list of tasks the feature owns — every row of that list carries a Run button of its own, which runs exactly that task (`rerunTask` on that card), and the row's detach action moved behind three vertical dots into the row menu, because detach is the rare and structure-changing action of a row while the run is the common one. A task and a bug keep the Run button on their own detail page: they are run on their own, and nothing about them is a container.

**The Host drops a prompt a caller sent for a feature.** The create path (`src/core/use-cases/task-create.ts`) stores an empty prompt for a feature whatever the caller sent; the update path (`src/core/use-cases/task-update.ts`) does the same, and a prompt-only patch on a feature is not a content patch at all — there is no frozen content to protect, because the card has no prompt to freeze. The detach path (`src/core/use-cases/task-parent.ts`) clears the prompt of a card that is moved to the root, because a card at the root is a feature. These are the same rule asked of three different callers, and each of them refuses the prompt rather than storing something no run will ever read.

**The agent tool surface says the same thing.** `tasks_flow_get` omits `prompt` for a feature, and the descriptions of `tasks_flow_create` and `tasks_flow_update` state that a feature carries no run prompt and that a prompt sent for one is dropped. The model learns the rule from the tool it holds, not from a failed call.

**The ledger keeps the field, and the schema does not move.** A feature stores `prompt: ''` like every other card: the field is part of the record shape, and removing it from the shape would mean a schema change, a migration and a second shape of card for every reader of the ledger. What changes is the *meaning* of the field for one kind — it is empty there — and that meaning is owned by the rule, not by the schema.

**The rule is re-derived wherever rows arrive.** A row that was written before the rule (or that arrives through the browser import) can still carry a prompt, and the kind of a row is itself derived on load (`stampTaskTypes` stamps a root row as a feature). So the ledger re-derives the prompt the same way it re-derives the kind and the inherited labels: `withoutFeatureRunPrompts` in `src/core/task-type.ts` clears the prompt of every card whose effective kind is a feature, and `src/host-ledger.ts` calls it on the load and on the import. Only the cards that change are rewritten, so a card that is unaffected keeps its identity and its `updatedAt`. The schema does not move for this either — the ledger already drops retired fields at load without a bump (`goalRun`, `skipVerification`, `verification`), and a field that the kind of a card does not have is discarded the same way.

## Alternatives considered

**Remove the `prompt` field from the record for features.** Rejected: the record shape is one shape for every card, and a feature with no `prompt` key would be a second shape that every reader — the ledger, the snapshot projection, the agent tools, the browser — has to know about. An empty prompt is the same fact without a second shape, and the rule that keeps it empty is already in place.

**Let the operator keep the field for a feature, but ignore it at run time.** Rejected: a field the operator fills in and the board never reads is the exact noise this change removes. Worse, it would be a field that looks meaningful in the create form and in the detail view while meaning nothing.

**Add a "Run this feature" action so the feature could carry a prompt of its own.** Rejected, and out of scope by the operator's own words: a feature may run the tasks inside it, but the feature itself is not run. Making it runnable would be a new capability, not the removal of a field.

**Give the feature a "Run next task" button that starts the first unfinished task of its list.** Rejected: it hides which task is about to run and it makes one button stand for many, so the operator cannot start the second task of the list while the first one is the "next" one. The run belongs to the task, so the run button belongs to the row of that task: every task in the list carries its own Run button, and the operator presses the one they mean. The feature itself keeps no run button at all.

**Give the feature's prompt to its first subtask instead of dropping it.** Rejected: a prompt written for the feature would then run as the instruction of a task the operator never wrote it for, and the prompt of a task is what that task's run is judged by. Silently moving an instruction to another card is worse than dropping it.

**Hide the field in the browser only, and keep accepting it in the Host.** Rejected: the browser is one of the callers. A prompt sent by a model or by a provider would still be stored, and the card would still carry an instruction nothing reads — the same lie, one layer down. The rule belongs in the core, and the browser asks it.

**Keep the stored prompt of a row that was written before the rule, and ignore it at run time.** Rejected: a stored prompt that nothing reads is exactly the noise this change removes, and it would differ from the prompt of every feature created after the rule — the same card kind with two different shapes in the same ledger. The rule owns the meaning of the field, so the ledger re-derives it wherever rows arrive.

## Consequences

- A feature has no run-prompt field in the create form, in the edit form, in the detail view, and in the card an agent reads.
- A feature has no Run button of its own either: its detail page footer carries none. Its tasks are run from the list of tasks it owns, one row at a time — every row carries a Run button that runs exactly that task, and the row's detach action lives in the row menu behind the three vertical dots. A task and a bug keep the Run button on their own detail page.
- The run of a feature is unchanged: it still dispatches the tasks inside it, under the dispatcher preset, exactly as before.
- A task and a bug keep the field everywhere, and the locale keys (`new.prompt`, `new.promptPlaceholder`, `detail.prompt`) stay as they are — the field is still there for the kinds that have it.
- The ledger schema does not move: no migration, no new key, and a feature stores an empty prompt.
- A row that is loaded or imported with a prompt on a card whose kind is a feature loses that prompt at the load; a row whose kind carries one keeps it. A board written before the kind system therefore loses the run prompt of its root cards, which the kind system already turned into features.
- A root card defaults to a feature, so every surface that creates a root card without naming its kind now drops the prompt of that card. The tests that need a prompt asked for one have to name a kind that carries it.

## Required verification

- `packages/dsh-tasks-flow/tests/feature-run-prompt.spec.tsx` pins the operator's surface and the Host paths: the create form offers no field for a feature and offers it for a bug and for a subtask, the create payload of a feature carries no prompt, the edit form of a feature shows no field and saves no prompt while the edit form of a bug does both, the detail view of a feature has no run-prompt block and the detail view of a bug has one, the create path drops the prompt of a feature and keeps the one of a bug, and the update path does the same.
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` pins the model surface: `tasks_flow_get` returns no `prompt` for a feature and returns the prompt of a bug, and `tasks_flow_update` with a prompt for a feature leaves the card without one.
- `packages/dsh-tasks-flow/tests/controller-use-cases.spec.ts` pins the use cases directly: the create and the update path drop the prompt of a feature, the update path keeps the prompt of a bug, and a prompt-only patch on a feature is not a content patch.
- `packages/dsh-tasks-flow/tests/feature-run-prompt.spec.tsx` pins the ledger paths as well: an imported root card loses its stored run prompt, an imported card that names itself a bug keeps its run prompt, and a stored feature run prompt is cleared when the ledger is loaded again.
- `packages/dsh-tasks-flow/tests/subtask-view.spec.tsx` pins the run surface of the task list and of the footer: the Run button of a row of the task list runs exactly that task, the detach action is not on the row itself but in the row menu behind the three dots, the footer of a feature carries no Run button, and the footer of a task still carries one.
