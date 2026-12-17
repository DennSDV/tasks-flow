# Agent Note: A feature owns task, research and bug cards

Status: implemented

Partially supersedes: [The board gains card kinds — Feature, Task and Bug](2026-12-08-task-board-card-kinds.md). The kinds and the module that holds them are unchanged; what changed is the set a feature owns: a card under a Feature is now a Task, a Research card or a Bug card, and a card keeps its kind when it is linked. The Bug is no longer unconditionally standalone — it may hang under a feature, and the Experiment card remains the only kind that does.

## Problem

A feature owned a list of tasks and nothing else. Two kinds of card the board had — Research ("a question about the project, answered with an answer, not a change") and Bug ("what is broken") — were both excluded from that list by the kind rules, so the operator could not put either of them inside the feature it belonged to.

That exclusion was not a technical necessity. A feature is a container of work that belongs together; a bug found while building a feature is that feature's bug, and a question the feature raises before it can be built is that feature's research. Forcing such a card to the root of the board left the work of one feature scattered across two places, and the feature's own context — the launch context, the spend report, the owned list — did not reach the research and the bug that belong to it.

The operator asked for the list of the allowed child kinds to be widened: besides a task, a feature may own a research card and a bug card, the binding condition being a direct relation to that feature (the same component, the same area of code, a link in the text). The existing task bindings had to keep working unchanged.

## Decision

**A position allows a set of kinds, not a single kind.** The kinds and the sets live in one module, `src/core/task-type.ts`: `ROOT_TASK_TYPES` (`feature`, `bug`, `research`, `experiment`) is what may sit at the root, `CHILD_TASK_TYPES` (`task`, `research`, `bug`) is what a feature owns, `childTaskTypes(type)` answers the set a parent admits, `isChildType(type)` answers whether a kind is one of those, and `isStandaloneType(type)` answers whether the kind hangs under nothing — which is now the Experiment alone. `childTaskType(type)` stays as the single-kind question for the parent it still answers.

**A card keeps its kind.** A card linked under a feature is a Task, a Research card or a Bug card, and it stays what it is: the create path refuses a stated kind outside the set ("a card under a feature must be a task, a research card or a bug"), and the link path computes the same set from the parent and refuses anything outside it. A card created under a feature without a stated kind is a Task, so the existing tree — one task per feature — is unchanged. Detaching recomputes the kind as before: a Task returns to the root as a Feature, a Research card and a Bug card keep their kind at the root.

**The Experiment card stands alone.** It hangs under nothing and owns nothing, so linking it under a feature is refused ("an experiment card is standalone"). The Research card and the Bug card lost that refusal: they may now hang under a feature, and the refusal of the Experiment is the only standalone refusal left.

**The feature's own context reaches every kind below it.** The feature workspace, the spend report and the launch context already read the tree by parent links rather than by kind, so a Research card and a Bug card under a feature come with the feature's context — the launch context of a feature returns its task, its research card and its bug card.

**The operator names the kind.** The new-card dialog under a feature no longer fixes the kind: it offers the three kinds the feature owns, and the operator names one. The link picker offers every candidate that may be linked and shows the kind of each candidate before it is linked, and the hint of that picker states the binding condition in words — the same component, the same area of the code, a link in the text of the feature — because the decision to bind is the operator's, not a rule of the board.

**The kind badge is one badge for every place.** The badge that names a card's kind moved out of the board card into `src/client/board/CardTypeBadge.tsx`, so the owned list of a feature, the list of link candidates and the board card all say the kind the same way: the glyph, the localized word and the shape of the pill. A research card and a bug card stand in the feature's list next to its tasks, and the row says which is which.

**The model surface follows.** `tasks_flow_create` accepts `type` for a card created under a parent — `task`, `research` or `bug` name the kind the card keeps there — and the description of the parameter says so; the closed set of the wire (`src/protocol.ts`) already carried every kind.

## Alternatives considered

**Make the child set free and let the operator choose any kind.** Rejected: the Experiment card hangs under nothing by its own nature — it works in a checkout of its own and its finding is the answer — and a Feature that owns a Feature would be a container inside a container with no rule for what it means. The set of three keeps the tree's shape a fact of the board instead of a per-card judgement.

**Rewrite a Research card and a Bug card into a Task when it is linked under a feature.** Rejected: the kind is what the card is, and the work differs — a research card is read-only and states an expected result, a bug card merges its work back. Rewriting the kind would have made the card say something false about itself, and the whole point of the request was to keep the card's own kind.

**Keep the Research card and the Bug card standalone and add a third container kind.** Rejected: a second container would have split the tree in two, and every rule about owning, cascading and reporting would have had to be written twice. The existing feature already owns a list; the change is the list's content, not the tree's shape.

**Let the board check the binding condition itself.** Rejected: "the same component, the same area of code, a link in the text" is not a condition a rule can evaluate — the board does not know which cards belong to which feature. The condition is stated in the picker's hint and decided by the operator, and the board's part is to keep the tree honest (no card under a leaf, no experiment card anywhere).

**Show the kind badge in the feature's list only.** Rejected: one badge for one kind in one place is how two places drift apart. The badge became a shared component, so the board card, the owned list and the link candidates say the kind identically.

## Consequences

- A feature may own a task, a research card and a bug card; a card created under a feature without a stated kind is still a task, so the existing bindings are untouched.
- A research card and a bug card under a feature keep their kind, and their context — the feature's launch context, the feature's spend report — reaches them.
- The Experiment card is the only standalone kind left; the standalone refusal for the bug and for the research card is gone.
- The new-card dialog under a feature asks for the kind of the card and offers three; the link picker shows the kind of every candidate and states the binding condition.
- The kind badge is a shared component (`src/client/board/CardTypeBadge.tsx`) used by the board card, the owned list and the link candidates.
- `tasks_flow_create` names the child kinds in its `type` parameter, and the tool's description says which kinds a card under a parent may have.
- The copy grew by two keys in each of `en` and `ru`: the hint of the child kinds and the rewritten hint of the link picker.
- The kind rules of `src/core/task-type.ts` grew `childTaskTypes` and `isChildType`; `isStandaloneType` now answers for the Experiment alone.

## Required verification

- `packages/dsh-tasks-flow/tests/feature-child-kinds.spec.ts` pins the new contract: the child set is exactly `task`, `research` and `bug`; a research card and a bug card created under a feature keep their kind; a card created under a feature without a kind is a task; the create path refuses a kind outside the set with the named wording; linking a research card, a bug card and a task under a feature keeps the kind; detaching a task returns it to the root as a feature while a research card and a bug card keep their kind; linking an experiment card is refused with the standalone wording; and the launch context of a feature returns its task, its research card and its bug card.
- `packages/dsh-tasks-flow/tests/task-types.spec.ts` pins the kinds themselves: the standalone answer, the attaching and moving paths, and the allowed-type question.
- `packages/dsh-tasks-flow/tests/task-kind-view.spec.tsx` pins the operator's surface: the new-card dialog under a feature offers the three kinds the feature owns and creates the chosen one, the link picker offers the kinds a feature owns with their badge and never offers an experiment card, and the board card wears its kind badge.
