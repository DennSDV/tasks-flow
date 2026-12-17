# Agent Note: The detail caption ranks a card by a colored triage priority, not by its status badge

Status: implemented

## Problem

The card detail header showed the card's column status in a pill next to the More actions button. The operator asked for that slot to carry a different fact instead: a priority parameter, chosen by pressing the parameter's own name, with the values Critical, High, Medium, Low and Background, each owning its own visual color, and the value in effect still painted in the caption beside the button.

The status badge was load-bearing only as a display: the column already shows on the board, and the panel body keeps its status section for moving the card. What the slot should carry — a fact that can be *set* from the header, not only read — needed a field the ledger did not have, and a decision about what that field is allowed to do.

## Decision

**Priority is an advisory rank on the card, not a mechanism.** `TaskRecord.priority` (`src/core/tasks.ts`) holds one of five names (`ALL_TASK_PRIORITIES`, most urgent first: `critical`, `high`, `medium`, `low`, `background`) or is absent, and absent means *not ranked*, not "lowest". Like `relatedTaskIds` it changes nothing: it never gates a run, never moves a column, never reaches a prompt rule. The hint text (`priority.hint`) says so on the pill's tooltip.

**The write rides the existing update action.** No new wire action kind was introduced: `TaskUpdatePatch` gained `priority?: TaskPriority | null`, and the caption picker calls the controller's ordinary `updateTask`. An explicit `null` clears the rank (the menu's sixth entry); a name the build does not know is refused by `updatePatch`'s `exactKeys` gate in `src/protocol.ts`, and `applyUpdateTask` ignores it, so a stale browser cannot overwrite the operator's choice with a value from its own era.

**The rank stays editable while the card runs.** `priority` is deliberately not in `TASK_FROZEN_FIELDS`, and a patch that only ranks a card is not a content patch (`hasContentPatch` false), so mid-run triage works exactly like retagging. The archive stays read-only through the existing host gate; because the ledger refuses the write, the header hides the picker for an archived card and shows only the value pill.

**Schema v17 adds the field without a back-fill.** `TASKS_FLOW_SCHEMA_VERSION` moves to 17 with v16 prepended to the migratable list (`TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION`). Absence is a legal state, so upgrading a document touches no card: the migration is the normalization pass itself. `parseLedger` runs every stored value through `normalizeTaskPriority` — an unknown name or wrong type clears the field and keeps the row (the value is intentionally not in `isTaskRecordShape`, so a hand-edited bad rank loses itself, not the card). Import carries a usable `priority` and refuses a card naming an unknown one.

**The caption paints the parameter, the menu paints its colors.** The status `statusBadge` span left the header (`src/client/board/TaskDetail.tsx`); in its place, next to the `detail.more` menu, stands an `ActionMenu` labeled with the parameter name and a value pill (`css.priorityValue`, `data-priority`). `ActionMenuItem` gained a `swatch` (per-rank color dot) and a `selected` mark: picker items render as `menuitemradio` with the value in effect checked rather than disabled, so the choice never grays out under the cursor and a repeat press is a harmless no-op. The value-to-copy mapping has one home, `src/client/board/priority-key.ts`; the status itself remains manageable in the body's status section, and the subtask and related-row badges still show status.

**The colors live where the sheet keeps its fixed hues.** The detail region of `board.module.css` is token-only under the responsive-css gate, so the palette sits with the task-tag tones in a named section: the five `[data-priority]` rules set `--dsh-priority-ink/-border/-fill/-dot` (critical `#d0433f`, high `#d08a2a`, medium `#4e93e8`, low `#2ea36a`, background `#78828e`), and the pill and menu dot read only those custom properties with neutral token fallbacks, so "not set" paints nothing and every theme keeps working by construction.

## Alternatives considered

**A dedicated `set-priority` action.** Rejected: the update patch is the card-field write path, priority is a card field, and a second action kind would duplicate every gate the update case already enforces (archive refusal, request replay) for no added safety.

**Treating an absent priority as a sixth rank.** Rejected: "not ranked" is the honest default for a board written before this field existed and for cards the operator has not triaged; inventing "background" on load would silently reorder the queue's meaning and break the lossless-migration rule.

**Freezing priority with the run's content.** Rejected: the rank is triage metadata, not the instruction the run executes; a card can become urgent while it is running, and refusing that would make the label wrong precisely when it matters.

**Painting hex values directly in the header rules.** Rejected: the panel's own gate forbids literal colors in the detail region; the tag-tone section is the established home for fixed hues, and the custom-property indirection keeps pill and menu dot from drifting apart.

**Disabling the current value in the menu.** Rejected: it grays the operator's own choice under the cursor and leaves no way to see which value is checked; the marked-radio form answers the repeat press with a no-op write instead.

## Consequences

- The ledger schema moves to v17; older documents load unchanged and gain no invented ranks; a broken stored rank clears itself without dropping the card.
- The detail caption shows the priority picker and value pill; the status badge is gone from the header (status still shows on the board column and in the body's status section).
- Priority remains editable during an open run; archived cards stay read-only and simply show their stored rank.
- The create dialog carries the rank at the card's birth: a priority picker (`new-card-priority` in `src/client/board/NewTaskModal.tsx`) sits outside the collapsible regions, is visible for every kind and for a copy (a copy opens on its source's rank), and the choice rides `NewTaskInput.priority` into the ledger; an empty choice stays "not ranked". The model's `tasks_flow_*` tools and the card defaults still do not set priority: ranking remains an operator gesture. The board's own columns are not reordered by priority — a column keeps the ledger order — while the feature's task list reads its `todo` group most-urgent-first: `sortByPriority` (`src/client/board/subtask-groups.ts`) orders the group by rank, cards of one rank keep their existing order, unranked cards go last, and the ledger array is never rewritten (a reading aid, not a second ordering).
- The host half changes (patch gate, schema, normalization): the new behavior reaches the running service after the user reloads the page for the client half and restarts the DSH service for the host half.

## Required verification

- `packages/dsh-tasks-flow/tests/card-priority.spec.ts` pins the closed set and repair, the wire gate (five names, null, unknowns and misspelled keys refused), import carry and refusal, the ledger round-trip, the update transitions (set, clear, stale-unknown keeps), the non-frozen status, and the Host boundary: running accepts where content is locked, archived refuses, and a v16 document loads to v17 without invented ranks.
- `packages/dsh-tasks-flow/tests/card-priority-view.spec.tsx` pins the caption: the ranked pill replaces the header badge, the unranked pill stays neutral, pressing the parameter name opens the five color-marked ranks, a pick writes `{ priority }` through the update patch, the ranked card marks its value and offers the `null` clear, and an archived card shows the pill with no picker.
