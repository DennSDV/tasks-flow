# Agent Note: One kind badge on every card, and a mark of the isolated mode drawn from the request

Status: implemented

The kinds themselves are owned by [The board gains card kinds](2026-12-08-task-board-card-kinds.md) and the model surface of the kinds by [The model may create a card of any kind](2026-12-11-task-board-new-kind-model-surface.md); the isolation itself by [Branch isolation gives a card its own branch and directory](2026-12-08-task-board-branch-isolation.md). This note owns how both are shown on the card: one badge that says the kind, and one mark that says the card runs isolated.

## Problem

A card told the operator its kind in two different ways, and neither of them was complete.

A root card wore a kind badge that carried the word of the kind and nothing else: no glyph, no colour, no shape of its own, so five kinds looked alike and the word was the only difference. A subtask did not wear that badge at all; it wore a separate badge of its own that said "task". A subtask of a feature therefore said its kind twice over in two grammars ("task" and "Task"), while a root card of the kind `task` said it once, and a card of the kind `research` said nothing about its kind except in the title of the opened card. The kinds `research` and `experiment` had entered the board, and the board card had not learned to show them.

The isolation was worse, because it was shown late and for the wrong reason. The branch mark of a card appeared only after a run had happened in a worktree: the mark was drawn from the record of a past run, not from the request of the card. A card whose isolation box was ticked but which had not run yet wore nothing, so the operator could not tell an isolated card from an ordinary one until the work had already begun in its own branch. The card of the kind `experiment` is isolated always, and it wore a mark only once a run had happened as well.

## Decision

**One badge says the kind, and it says it three ways at once.** The badge is `data-dsh-part="card-type"` with `data-type` naming the kind (`feature`, `task`, `bug`, `research`, `experiment`, or `unknown`), and it is drawn on every card, a subtask included. It carries three signs of the kind at once: its own glyph (`IconCardType` in `src/client/board/icons.tsx`), the localized word (`type.feature` … `type.experiment`), and its own shape. The shapes are the second way of telling the kinds apart without colour: a pill for `feature` and `task`, a squared pill for `bug`, a dashed pill for `research`, a pill with a cut corner for `experiment`. The colours are fixed hex values of a palette of their own (`the card type palette` in `src/client/board.module.css`), so the kind never borrows the colour of a run and never changes with the theme. The old pair of badges is gone: the separate subtask badge (`data-dsh-part="subtask-badge"`, the `card.subtask` key of `zh`, `en` and `ru`) is removed with it, and a card of a kind this build does not know is badged `unknown` rather than passed off as a feature.

**The mark of the isolation is drawn from the request of the card, not from the record of a run.** `TaskCard.tsx` reads `task.isolationMode === 'worktree'` and adds the mark of the kind `experiment`, which is isolated always (`isolationRequired` in `src/core/card-kind.ts`). A card whose box is ticked wears the branch mark from the moment it is ticked, whether or not a run has happened yet. The mark carries no colour of the kind: the colour on a card belongs to the kind, and two colours on one card would mix. It differs by its shape instead, and the frame of an isolated card turns dashed (`data-isolation="worktree"` on the root `article`), which says the same thing at the level of the whole card. The card paints no band of colour for the outcome of the last run: that outcome is read from its word (see [The card paints no outcome band of its own](../simplification/2026-12-11-task-board-card-paints-no-outcome-band.md)). The tooltip of the mark names the branch and the outcome of the last merge when a run has already happened, so the mark carries the request and the record at once.

**The settled card keeps the two glyphs alone.** In the compact card of the Done column the badge and the mark show their icons without their words: that column is read at a glance, and a word per badge would make the row noisy. The words are not lost — they are in the accessible name of the card.

**The card says both in its accessible name, and the root of the card carries both as attributes.** The word of the kind and the phrase of the isolated mode join the `aria-label` of the card, so the difference between the kinds is read aloud and not only seen. The root `article` carries `data-type` and `data-isolation` for the skins; the values are entered into the contract table `semantic-attrs-v1` of the skin center.

## Alternatives considered

**Keep the two badges and give the subtask badge its own glyph.** Rejected: the operator was asked to learn two vocabularies for one fact, and a subtask still read differently from a root card of the same kind. The kind is one fact, so it is one badge, and the badge says it in a glyph, in a word and in a shape.

**Say the kind by colour alone.** Rejected: colour is not an answer for an operator who cannot see the colour, and a board of five kinds in five colours is a board where the eye has to compare. The word stays, the shape joins it, and the colour is the third sign rather than the only one.

**Draw the isolation mark from the record of the last run.** Rejected: the mark would answer "did this card run in its own branch?" while the operator asks "will this card run in its own branch?" The request field of the card (`isolationMode`) is the fact the operator set, and it is true before the first run. The record of the last merge belongs in the tooltip of the mark, where it is read on demand.

**Give the isolation mark a colour of its own.** Rejected: the card would carry two colours, the kind and the mode, and the eye would have to learn which one means what. The mode differs by its shape (the branch) and by the dashed frame of the card, and the colour of the result word is the only colour that means a result.

**Keep the badge out of the settled column altogether.** Rejected: the Done column is the history of the board, and a card in it may still be a research card or a defect. The two glyphs without their words carry that far; the words would only crowd the row.

## Consequences

- Every card says its kind the same way, a subtask included, and the kinds are told apart by a glyph, a word, a shape and a colour at once.
- The badge of the subtask and the `card.subtask` key are gone from `zh`, `en` and `ru`.
- The isolation is visible before the first run, and the card of the kind `experiment` is marked as isolated at all times.
- The frame of an isolated card is dashed; the card paints no band of colour for the outcome of the run.
- The root of the card carries `data-type` and `data-isolation`; the values are in the contract `semantic-attrs-v1` of the skin center (the change lives in the `dsh-skins` repository, where it is a separate pull request).
- The card's accessible name names the kind and the isolated mode, so the difference is not left to the colour alone.
- The change is in the client half only: the plugin's browser bundle has to be rebuilt and the page reloaded, and the running DSH service does not need a restart.

## Required verification

- `packages/dsh-tasks-flow/tests/card-type-isolation-view.spec.tsx` pins the surface: the badge of each of the five kinds with its word and its `data-type`, the badge of a subtask (one badge only, of the kind `task`), an unknown kind badged as such, the two glyphs alone in the compact card, the mark of the isolation from the field `isolationMode` and from the kind `experiment`, no mark on an ordinary card, the accessible name that carries the word of the kind and the phrase of the isolated mode, and the tooltip that names the branch and the outcome of the last merge.
- `packages/dsh-tasks-flow/tests/responsive-css.spec.ts` pins the palette (one colour per kind, five different inks, no colour taken from the run) and the shapes (the squared defect, the dashed research, the cut corner of the experiment), and the dashed frame of an isolated card.
