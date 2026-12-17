# Agent Note: An escalated card is born in the project of the card it came from

Status: implemented

Partially superseded by [a card names its project when it is created](2026-12-15-a-card-names-its-project-when-it-is-created.md):
the inheritance rule this note owns still holds, but the case of a source that names no project is
now a refusal rather than a projectless card, and the board backfills projectless cards when it
loads a document. The problem, the passport rationale and the rejected alternatives stay owned here.

## Problem

A card born by escalating an open question had no project at all. `applyEscalateQuestion` (`src/core/use-cases/task-escalation.ts`) passed `relatedTaskIds` and the new card's text to `applyCreateTask`, and never a workspace; the create path takes the project of a root card from `input.workspaceId` (`src/core/use-cases/task-create.ts`), so the field simply stayed absent on the record.

A card without a project is not merely uncounted: the board's own rule sends a card that pins no workspace to the deployment's most recently used workspace (`resolveExecutionWorkspaceId` in `src/core/workspace-target.ts`, with `mostRecentWorkspaceId` picking the workspace whose record changed last). In this deployment that was a workspace that is not a git repository and holds no `package.json`, so the probe of the project's test infrastructure answered `no-code`, the card had no passport of its own (`cardTestPassport` in `src/host-service.ts` returns a passport only for a `ready` probe), and the test of the card resolved an empty command and answered `not-configured`. The card then hung in the Test column reading "the test is not configured", while the check in the Test column header answered `ready` — the two disagreed because they read two different things: the check reads the project the card names, the test read whichever project the deployment had touched last.

The passport priority fixed in [the test infrastructure note](../feature/2026-12-13-test-infrastructure-bootstrap.md) (defect #286) made the project declaration win over the board's global settings, but it could not help a card that named no project: there was no project whose passport could win. The defect therefore had two causes, and only one of them was fixed before.

## Decision

**An escalated card inherits the project of the card the question was raised in.** `applyEscalateQuestion` computes `cardScopeOf(tasks, source)` — the project the source card belongs to, which for a card under a feature is the project of that feature — and passes it to `applyCreateTask` as `workspaceId`, omitted when the scope is empty.

The rule is stated in `packages/dsh-tasks-flow/docs/features/open-questions.md`, in the escalation section, which owns the contract of the escalation. It changes the project of the new card and nothing else: the gates, the settings and the text of the new card remain the board's defaults, exactly as before.

`cardScopeOf` is the same rule the browser's create-defect path uses (`src/client/board/CreateBugControl.tsx`), so a card a person creates out of a card's window and a card the board creates out of a question are counted in one and the same project.

## Alternatives considered

**Leaving the project out and teaching the passport to refuse a foreign fallback.** Rejected: the fallback to the most recently used workspace is the board's rule about where a run lands, and it is read by the runner and by the isolation lifecycle alike. Narrowing it for the test alone would make the card run in one place and be judged by another, and the disagreement would remain for every card without a project, not only for the escalated ones.

**Copying the whole workspace set of the source card (the isolation mode, the base branch, the branch isolation settings).** Rejected: the escalation is a card creation, and the settings of a new card are the board's defaults; the isolation settings of the source card belong to the run that is being continued, not to a card that is born.

**Giving the escalation modal a project field, so the person picks the project.** Rejected: the question was raised in a card of a known project, and asking the person to name it again would let the card land in a project the work never touched — the very defect being fixed. The modal stays a one-action window.

## Consequences

- A card born by an escalation is counted in the project section of the board and is judged by that project's test passport, so its test answers about the project the work actually touches.
- The escalation chain keeps its project: a defect escalated out of a task of a feature, escalated again out of the defect, stays in the same project at every step.
- A card whose source names no project is not created at all: [the creation rule](2026-12-15-a-card-names-its-project-when-it-is-created.md) refuses the escalation, so the question stays where it was raised instead of becoming a card no project owns.
- The cards that the defect already produced are moved into the current project when the Host loads the document ([the same rule](2026-12-15-a-card-names-its-project-when-it-is-created.md) replaced "the fix does not rewrite the ledger").
- Required verification: `packages/dsh-tasks-flow/tests/run-results-escalation.spec.ts` pins that the new card takes the project of its source and the project of the feature of its source, and that a source naming no project anywhere above it ends in a refusal.
