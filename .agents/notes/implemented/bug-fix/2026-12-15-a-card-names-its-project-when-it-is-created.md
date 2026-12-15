# Agent Note: A card names the project it is created into

Status: implemented

## Problem

A card could be created without ever saying which project it belongs to, and the
board answered the omission by choosing one behind the operator's back. Three
substitutions were in play at once:

1. `withInheritedWorkspace()` in `src/host-service.ts` ran every incoming create
   action before the ledger saw it: a root create that named no `workspaceId` and
   carried an initiator session was pinned to the workspace owning that session
   (`workspaceOwningSession()` in `src/core/workspace-target.ts`). The card was
   therefore born in whichever project the creating window happened to sit in.
2. `src/core/tasks.ts` documented the field as "empty/absent = the creating
   session's workspace for a root task, else the recent workspace at execution
   time", and the create dialog labelled its empty option "Most recent (default)"
   (`exec.workspace.recent` in `src/client/locales.ts`). Leaving the picker alone
   looked like the neutral choice and was in fact a delegation.
3. A card that still ended up naming nothing was counted nowhere: `cardScopeOf`
   (`src/core/card-number.ts`) answers the empty scope, so the card floated above
   every project section, took its number from the `LOOSE_SCOPE` bucket over the
   board maximum, and at run time fell back to whichever workspace the deployment
   touched last (`resolveExecutionWorkspaceId` with `mostRecentWorkspaceId`).

That last fallback is the recurring defect. [The escalation note](2026-12-14-escalated-card-inherits-the-project-of-its-source.md)
had to fix one instance of it (defect #286: a card's test passport read from an
unrelated project, the Test column answering `not-configured` while the column
header answered `ready`), and [the inheritance note](2026-09-30-task-board-workspace-inheritance.md)
exists because of another (a card created in a project running in the app profile
directory). Both treated a downstream reader of the missing fact. The fact itself
was still never required where it was cheapest to state: at creation.

## Decision

**A create names the project the card works in, or it is refused.** One rule, at
the one point every writer passes.

`src/core/card-project.ts` is the new owner of both halves of the rule:
`CARD_PROJECT_REQUIRED`, the refusal text, and `assignMissingProjects`, the
ledger-side backfill. `applyCreateTask` (`src/core/use-cases/task-create.ts`)
resolves the project as:

- a card created under a parent takes `cardScopeOf(tasks, parent)` — the project
  of the feature it hangs under, whatever the caller named, including another
  project or none;
- a root card takes `normalizeTargetId(input.workspaceId)` and nothing else. No
  board default, no workspace of the calling session, no most recently used
  project stands in for it.

When neither answers, the create is refused with `CARD_PROJECT_REQUIRED` rather
than stored. The refusal leaves the use case the way every other create refusal
does: `HostTaskLedger.applyRequest` turns it into a thrown error, which the
browser renders as `transportError`, an HTTP caller gets as 400, and the model
tools get as a `refused` payload.

**The substitution is gone, not hidden.** `withInheritedWorkspace()` and its call
were deleted from `src/host-service.ts`, and `workspaceOwningSession()` was
deleted from `src/core/workspace-target.ts` with it — nothing else read it. The
doc comment of `NewTaskInput.workspaceId` in `src/core/tasks.ts` now states the
requirement instead of the inheritance. The board's new-card defaults
(`src/core/card-defaults.ts`) never carried a workspace and still do not, so no
deployment-wide default can name a project for a card either.

**The dialog asks, and blocks while it has not been answered.**
`NewTaskModal.tsx` keeps the prefill rule of the project section — exactly one
visible project preselects itself, more than one starts empty — but the empty
value no longer reads as "default": the option says "Choose a project"
(`new.workspacePick`), submitting without one is blocked locally with
`new.workspaceRequired`, and the execution section is held open (`forceOpen`)
while the card has no project, so the reason for the block is never folded away.
A card created under a feature is not asked: its project comes from the feature,
and the picker is not offered for it at all. When that chain names no project —
only possible for a card whose project an operator cleared — the block names the
other card instead (`new.workspaceParentMissing`), because there is no picker
here for the operator to use and the fix lies on the card it hangs under.

**Every other entry follows the same rule through the same choke point.**
The context-menu defect path (`CreateBugControl.tsx`) already computed
`cardScopeOf` of the source card and now refuses locally (`bug.create.noProject`)
when that scope is empty. Escalation (`src/core/use-cases/task-escalation.ts`)
needed no change: it passes the source scope to `applyCreateTask`, and the
refusal propagates through the existing path. Drag-and-drop creates nothing —
it moves and reorders — so a dropped card keeps the project it was created with;
moving a card under a feature of another project renumbers it there under the
existing rule. `tasks_flow_create` (`src/host/agent-tools.ts`) states the
requirement in its description and the `workspaceId` parameter, and refuses a
root create naming no workspace locally (`workspace-required`) so a model reads
the reason and the fix rather than a rejected ledger action. The extension face
(`createTask` in `src/host/extension-registry.ts`) now carries the ledger's
refusal text into its own `create-refused` error instead of swallowing it.

**Existing cards are migrated when the ledger loads.** `normalizeDocument` in
`src/host-ledger.ts` runs `assignMissingProjects(numbered, this.currentProject())`
before the numbering pass, and the import branch runs it over the merged list.
A card under a card of a project takes that lineage's project; a card nothing
above it names takes the deployment's current project —
`mostRecentWorkspaceId(registry.list())`, the same reading an unpinned run uses,
so migration and execution cannot disagree. A deployment with no workspace
registry moves nothing. The backfill is idempotent and runs on every load, so no
schema bump was needed: the shape of `workspaceId` never changed, only the
invariant around it, and the repaired document is written back on the next
commit. `warn` reports how many cards moved and which.

## Testing

- `tests/card-project-assignment.spec.ts` — the four rules: a root create naming
  no project is refused (blank and padded alike), an explicit one is stored
  trimmed, a subtask takes the project of its feature over a project the caller
  named, a card under a projectless chain is refused, and neither the new-card
  defaults nor the calling session can supply a project; `assignMissingProjects`
  lineage/recency/idempotence/no-registry cases; and a `HostTaskLedger` load
  repairing a document whose cards name no project.
- `tests/workspace-target.spec.ts` — no longer covers session ownership, which
  the module no longer offers.
- `tests/new-task-project-choice.spec.tsx` — the dialog side of the rule: several
  shown projects leave the field empty and block the submit, choosing one sends
  it, one shown project prefills, a card under a card of a project is offered no
  picker at all, and a card under a projectless lineage is stopped with the
  message that names the lineage.
- `tests/harness/board.ts` — the scenario harness names the deployment's own
  workspace for the cards it creates (`BoardHarness.project`), because every card
  must name one; the ledger it constructs is given no current project, so a
  scenario that reads a projectless document still sees one.

## Alternatives considered

**Prefill with the deployment's most recent project and keep the field
optional.** Rejected: that is the behavior being removed. A card whose project is
chosen by recency changes owner the moment another project is touched, and the
operator cannot see it on the card.

**Require a project only in the create dialog, and keep the host substitution.**
Rejected: the agent tool path, the escalation path and the extension face all
bypass the dialog, and a rule that holds for one writer and not for the others is
two rules. The choke point is `applyCreateTask`; a UI-only guard leaves a card
that is refused nowhere.

**Refuse at the ledger boundary (`HostTaskLedger`) instead of the use case.**
Rejected: the use case already owns every other create refusal (unknown kind,
task without a feature, a research card with no expected result), and the ledger
exists to persist, gate writes and report. Splitting the rule across the boundary
would leave the browser's optimistic path without it.

**Bump the schema to v21 for the migration.** Rejected: a version bump is the
record of a document shape change, and nothing changed shape — `workspaceId` was
always a string field. The repair is a normalization like the numbering pass it
feeds, so it runs on every load of every generation and needs no migration step.
It also stays correct for a document restored from a backup.

**Make the wire gate reject an empty `workspaceId`.** Rejected as over-reach: the
gate (`parseEnvelopeAction` in `src/protocol.ts`) checks the shape of a field, not
the rules of a use case, and a subtask legitimately sends no workspace at all. The
refusal belongs to the create path, and the form mirrors it locally so an operator
is not sent a round trip to learn it.

**Migrate only non-archived cards.** Rejected: an archived card still counts in
its project section and still carries a number, so leaving it projectless keeps
the floating-card behavior the rule exists to end. Migration touches cards that
name no project anywhere in their lineage and nothing else.

## Consequences

- A card cannot be created without a project on any path; a create that tries is
  refused with the same text everywhere, and the text is a sentence an operator
  or a model can act on.
- A root card created by a model inside a session no longer lands in that
  session's project by accident: the model names the project, or the call is
  refused and says so.
- The 10 cards of this deployment that named no project (all of them in the Done
  column, all of them root cards) move into the deployment's current project on
  the first load after this change. Their numbers are re-checked in the new
  project, so a card whose number is already taken there is renumbered — the one
  exception to "a number is immutable" that the numbering rule already carries
  for a card that changes project.
- `resolveExecutionWorkspaceId` and its most-recent fallback are KEPT. They are
  the run-time rule for a card whose project an operator deliberately removed
  after creation, and the shield for a card of a project that no longer exists;
  this defect scopes the removal to the creation code. Removing the run-time
  fallback is a separate decision about unpinned cards, and
  `MISSING_WORKSPACE_REASON` still exists to refuse it.
- `exec.workspace.recent` now reads "Most recent project" (ru: "Последний
  использованный проект"). It survives only in the card detail window, where it
  labels an existing card whose pin was cleared — an edit, not a creation.
- `src/core/workspace-target.ts` lost `workspaceOwningSession`: the session of a
  creator is no longer a fact the board reads about a card.
- Supersedes the first decision paragraph of
  [the workspace inheritance note](2026-09-30-task-board-workspace-inheritance.md)
  — a root card no longer inherits the workspace of the session that created it;
  its run-time half (the recent-workspace resolution and the refusal) stands.
- Narrows [the project partition note](../../feature/2026-09-13-task-board-project-partition.md),
  which rejected forcing a project choice on the form: it weighed "leaving the
  field empty" against "blocking the create" when empty still meant something.
  It no longer does.
- Completes [the escalation note](2026-12-14-escalated-card-inherits-the-project-of-its-source.md):
  its consequence "a card whose source names no project still gets none" is now
  "such a card is refused", and its defect class cannot come back through a
  different entry point.
