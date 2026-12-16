# Agent Note: The card's own settings fold with the column the card stands on

Status: implemented

## Problem

A feature card has always folded its settings: they are the defaults its tasks start from, so the card opens with them closed and the reader meets the card's own text first. A task or a bug is run on its own, so the same fields are its own current settings — and they stayed open on every column, including the ones where the card is not planned but already under way. A card in `running`, `test`, `review` or `done` therefore opened with five pickers, a skills picker and a report switch on the surface, above the phase, the verdict and the outcome that the reader of such a card is actually there for.

The same fields, read on a column where the work runs, are a summary: the workspace, the preset and the model the card pins. That is exactly what the closed row of a feature's defaults already says. The mechanism existed; the task card simply never used it.

## Decision

The column decides how the launch target of a card that runs on its own is shown.

On the `todo` column the card is still planned, and nothing changes: the settings are an open section under their own heading (`detail.executionSettings`), the pickers are on the surface, and the gates and the run mode follow them as before.

On every other column — `backlog`, `running`, `test`, `review`, `done` — the same fields are the body of a closed fold row titled `detail.executionSettings`, the same disclosure the panel's other folds use. The closed row carries the one-line echo of what the card pins (workspace, preset, model, taken from the same rosters the pickers draw from), and a card that pins nothing says so (`detail.executionSettings.summary.none`). The user opens the row by hand when the target itself is the question.

The fold owns the launch-target fields only. The gates that follow them — the section named "Test and review" (`detail.gates.title`) — and the run-mode row stay on the surface on every column: they answer what happens after the run, not what the run asks the platform for. A folded region that also swallowed the gates would hide the card's own workflow decisions behind a disclosure.

The disclosure contract itself is unchanged and still belongs to [the card-surface contract](2026-10-20-task-board-card-surface-contract.md): one fold behaviour, one row that owns `aria-expanded`, `aria-controls`, `data-open`, the chevron, the summary, the paired enter/exit animation, the unmount after the exit leg and the focus that returns to the row. This note adds only which region is folded and when.

The open state belongs to the column rather than to the card. The folded region is keyed by `id:status`, so a card that moves to another column while its window is open folds itself again, while a card that is edited in place keeps the fold its reader opened. The state is not persisted between sessions: the column is the whole rule, and a card that is opened tomorrow reads the column it stands on tomorrow.

A feature card is not affected: its settings already live inside the closed "Defaults for tasks" region, and that region stays closed on every column. An archived card has no settings at all.

## Testing

`packages/dsh-tasks-flow/tests/task-detail-column-collapse.spec.tsx` asserts the rule per column: a `todo` card keeps the settings as an open section with its pickers on the surface, and a card on each of `backlog`, `running`, `test`, `review` and `done` opens a closed `detail.executionSettings` row whose body is not mounted (the execution column carries only the two gate pickers). It asserts that the gates stay open on every column, that the reader opens the folded row by hand, that a card which changes its column folds itself again, and that a card edited in place keeps the fold the reader opened.

## Alternatives considered

Folding the whole right-column group on a non-`todo` column — the launch target, the gates, the provider seat and the schedule in one region, the way a feature's defaults are one region — was rejected. It is the simplest port of the feature's mechanism, but it folds the "Test and review" section as well, and that section is a decision the reader of a running card is there for: which stage the work waits for and who takes it. The card's own definition of done asks for that section to stay open on every column, so the fold stops short of it.

Collapsing the card's settings only on the columns where a run is open (`running`, `test`, `review`) and leaving `backlog` and `done` open was rejected. The rule the card states is "every column but `todo`", and a card in `done` is read exactly like a card in `running`: its settings are a fact of the past, not a plan.

Keeping the fold open on `todo` and folding it everywhere else by a single `defaultOpen`-style prop on the fold was rejected in favour of the column-derived branch in the panel. A prop would have to be threaded through every fold, and the second disclosure style it would introduce would need its own contract; the branch is one condition in one place and leaves the fold component untouched.

Resetting the fold with an effect that watches the status was rejected: the region would flash the reader's open state for a frame before the effect closes it. The key on `id:status` remounts the region with the column it belongs to, so the state it opens with is always the column's own.

## Consequences

The panel now has two shapes for the same fields: an open section on `todo` and a closed row elsewhere. The heading of the open section and the title of the closed row are the same string (`detail.executionSettings`), so a reader finds the region by the same name in both shapes, and the folded row's tooltip carries the short explanation of what a blank field means (`exec.hint.short`).

The gates and the run-mode row moved out of the settings section into a sibling section on the non-`todo` columns. Their relative order against the provider seat and the schedule is unchanged — the seat and the schedule still follow them — so the reading order the [card-surface contract](2026-10-20-task-board-card-surface-contract.md) describes still holds, and the provider seat still closes the settings block instead of trailing the card's content.

A new locale key was added (`detail.executionSettings.summary.none`, mirrored in `dsh-i18n`): the closed row of a card that pins nothing needs a line of its own, and the feature's "All by default" line speaks about defaults, not about a card's own settings.

The claim about what the reader sees is asserted from the DOM (the row's `aria-expanded`, the presence of the pickers) and not from a layout measurement: jsdom has no layout, so a screenshot pass in the running GUI is still the proof for the geometry, and the change needs a restart of the DSH service to be visible there.
