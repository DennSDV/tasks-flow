# Agent Note: The card gains a test gate and a review gate

Status: implemented

Partially superseded by [The card column is derived from the card's phase](2026-12-09-card-column-from-phase.md): the two gates and their modes are unchanged, but the column a card waits in is now derived from the card's phase — review, then merge, then test — and a manual stage keeps the card in the column of that stage until a human takes it.

## Problem

The board has Test and Review columns (see [the board gains a Test column and a Review column](2026-12-08-task-board-test-review-columns.md)), but a card has no way to say that it *needs* either of them. Moving a card into Test is a statement the operator makes by hand, and it is forgotten the moment it is made: a card that is supposed to be tested after every run looks exactly like a card that was parked in Test once. The board's own verdict about the card's workflow is therefore kept in the operator's head, and the settlement rule cannot consult it.

The operator asked for the opposite of a hand-moved column: a card that declares its own gates, each with a switch for whether the stage applies and a switch for who takes it — the board itself (Auto) or the operator (Manual). Two independent gates, because a card can need a test but no review, a review but no test, both, or neither.

## Decision

**A card carries two independent gates, each with its own mode.** `TaskRecord.needTest` and `TaskRecord.needReview` are the booleans that say whether the stage applies; `TaskRecord.needTestMode` and `TaskRecord.needReviewMode` are the modes that say who takes it (`auto` or `manual`, `GateMode`). An absent mode means `manual`. The two gates never touch each other: turning one on leaves the other exactly as it was, and switching one mode leaves the other mode alone.

**`auto` is the board moving the card by itself; `manual` is the operator moving it.** One function is the single source of that rule: `gateColumn(task)` in `src/core/tasks.ts` returns the column the card belongs in after a successful run (`'test'`, `'review'`, or `undefined` for a card with no automatic gate). *(That function is gone: the column is derived by `phaseColumn` in `src/core/card-phase.ts` — see [the phase rule](2026-12-09-card-column-from-phase.md).)* `settledStatus(task, outcome)` consults it before its own answer, so **every** settlement path — a Host-run execution and an outcome an outside agent reported — lands in the same column by the same rule, and the column never becomes a second, independent piece of state.

**The two gates are a sequence, and the first one that applies decides.** The work is tested first and reviewed after it. When the first required gate is automatic the board moves the card into that gate's column; when it is manual the card settles where the run left it, because the operator takes the first step by hand. A manual Test gate therefore also keeps an automatic Review gate from stepping over it — the board never skips a stage the operator said they would do themselves. *(That order is superseded: the phases now run review, then merge, then test — see [the phase rule](2026-12-09-card-column-from-phase.md) and [the phased card workflow](2026-12-10-task-board-phased-card-workflow.md). The two gates and their modes are unchanged.)*

**A failure is not a gate.** The gates wait for work that succeeded, so a failed run still lands in the running column.

**The gates are card settings, not card content.** They say what happens *after* a run, not what the run is asked to do. They are therefore not in `TASK_FROZEN_FIELDS`: a card's gates stay editable while a run is open. An archived card is read-only as a whole and shows neither gate.

**The fields are additive and the wire gate is strict.** The online gate (`src/protocol.ts`) accepts the four keys in an update patch and in an import, and refuses a non-boolean gate or a mode this build does not know. The load repair (`src/core/store.ts`) is forgiving in the other direction: a hand-edited non-boolean gate is cleared and an unknown mode degrades to `manual`, so a broken value never costs the operator the card.

**The opened card carries both gates in its right column.** `TaskDetail.tsx`'s `ExecutionSettingsSection` renders one checkbox and one Auto/Manual picker per gate, beside the launch parameters, and writes every change through immediately — no edit dialog in between.

**The ledger schema moves to v12.** v12 adds these gates and nothing else; every older generation (v2 to v11) still migrates losslessly, and a card written before the gates existed carries none of them and behaves exactly as it did.

## Alternatives considered

**Make the gate a label or a tag.** Rejected: a label filters and prompts, it does not decide a column. The whole point of the feature is that the settlement rule can consult the gate, and the settlement rule reads a field, not a badge.

**Make one gate with a mode that says "test" or "review".** Rejected: a card can need both stages, and a single enum cannot say "test and then review". Two independent pairs are also the shape the operator asked for — each checkbox independent, each switch independent.

**Let the board always move the card into the gate column, with the mode deciding only who runs the test.** Rejected: then the mode would not be a mode but a different workflow, and the board's column would claim a stage nobody has taken yet. With `manual` the card settles as it always did and the operator owns the move, exactly as they own every other hand-moved column.

**Let an automatic Review gate fire even when the Test gate is manual.** Rejected: that would step over the operator's own step. The gates are a sequence, and the board moves a card only to the first stage that is actually being taken automatically.

**Move the card into the gate column the moment the run starts, or when the card is created.** Rejected: the gate is about the work that follows a run, and the board must not claim a stage before the work exists. The column is written where the column is derived — at settlement.

**Put the gates in the create and edit forms as well.** Rejected for now: the request was for the card's right column, and the right column is where a card's settings live. The forms stay as they are; the gates are edited on the opened card.

**Let the agent tool surface write the gates.** Rejected for now: the gates are the operator's own workflow setting, and the tool surface writes card content and run targets. The tool surface can already move a card into Test or Review (`move-test` / `move-review`), so the agent can act on the workflow without owning the card's policy.

## Consequences

- A card can declare that its work must be tested, reviewed, both or neither, and who takes each stage.
- A card with an automatic gate lands in that gate's column after a successful run instead of in Done, on every settlement path. *(The column is now derived from the card's phase — see [the phase rule](2026-12-09-card-column-from-phase.md).)*
- A manual gate changes nothing about the settlement: the operator moves the card by hand. *(A manual stage now keeps the card in the column of that stage until the operator moves it — see [the phase rule](2026-12-09-card-column-from-phase.md).)*
- The gates are editable while a run is open; an archived card shows neither.
- Cards written before the gates existed are unaffected: no field, no column, no behavior change.
- The ledger schema is v12; v11 documents migrate losslessly on the next Host start.
- The copy grew by ten locale keys in each of `zh`, `en` and `ru`.
- The agent tool surface does not read or write the gates.

## Required verification

- `packages/dsh-tasks-flow/tests/card-gates.spec.ts` pins the gates on the wire (a valid patch and a valid import are accepted, a malformed gate or an unknown mode are refused), in the ledger (turning one gate on leaves the other alone, switching one mode leaves the other alone, a card without a gate stays without one, an unknown mode leaves the mode alone), in a loaded ledger (the gates come back unchanged; a hand-edited broken value is repaired without losing the card), and in the column a settled run leaves behind (an automatic Test gate lands in Test, an automatic Review gate in Review, a manual gate settles as before, a manual Test gate keeps an automatic Review gate from stepping over it, a card without gates settles as before, a failed run stays in Failed).
- `packages/dsh-tasks-flow/tests/card-gates-ui.spec.tsx` pins the operator's surface: both gates sit in the right column of the opened card, a card with an automatic Test gate shows the switch pressed and the picker on Auto, toggling a gate writes it through at once, picking a mode writes that mode through at once, and an archived card shows no gate at all.
- `packages/dsh-tasks-flow/tests/task-detail-panel.spec.tsx` keeps pinning the right column's surface, now with the two gate switches beside the report request.
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` and `tests/run-results.spec.ts` carry the v12 schema fixture and pin the migration of the older generations into it.

## Later revisions (moved out of the live contract in the 2026-12-17 compression)

The live contract now lives in `packages/dsh-tasks-flow/docs/features/review.md`; this section records what replaced the four fields decided above, so the history stays here and not in the contract.

**`testMode` replaced the `needTest` / `needTestMode` pair.** `TaskRecord.testMode` is `off` | `manual` | `auto` (`src/core/test-gate.ts`). A card written by an older build is read through `migrateTestGate` (`testModeFromLegacy`) when the ledger loads (`parseLedger` in `src/core/store.ts`): a card that asked for a test without a mode gets `manual`, one that asked for the automatic mode keeps `auto`, one that asked for no test gets `off`; the field appears on a card only when the card said something about the test stage. The pair stays accepted on the wire for one more release. Owner of the field and of the auto-fix budget (`testAutoFix` 0..20, default 0, `testAutoFixSpent`): [the project verification note](2026-12-10-task-board-project-verification.md).

**`reviewLevel` replaced `needReviewMode`.** `TaskRecord.reviewLevel` is `manual` | `light` | `standard` | `full` (`src/core/review-level.ts`), default `light`; the ledger schema moved to **v19** (v12 added the gates above). `migrateReviewLevel` reads an old card as `needReviewMode: 'auto'` → `full` and `manual` → `manual`; a card that already names a level keeps it, a card silent about review stays silent and reads `light`. Wire compatibility runs one release: `needReviewMode` is still accepted in an update patch (translated as above, a named level wins), and the card snapshot still carries the mode derived from the level (`gateModeFromReviewLevel`: `manual` → `manual`, every automatic level → `auto`), so an unreloaded tab or an external extension keeps working; the ledger itself stores only the level. The load repair and the strict gate of this note carry over to the new fields unchanged: unknown values are refused on the wire, repaired on load, and never cost the card its row. Owner: [a card's review runs at a level](2026-12-11-card-review-levels.md).
