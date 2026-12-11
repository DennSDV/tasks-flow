# Agent Note: The card paints no outcome band of its own

Status: implemented

Partially supersedes the outcome surfaces of [The board card becomes scannable](../feature/2026-10-03-task-board-card-scanability.md) (the 3px left stripe it introduced is gone), of [One kind badge on every card, and a mark of the isolated mode drawn from the request](../feature/2026-12-11-task-board-card-type-and-isolation-visuals.md) (the run tone on the left rail it kept in place is gone) and of [Remove the Failed column from the task board](2026-12-09-remove-task-board-failed-column.md) (the stripe and the filled result badge it named as the places where a red verdict shows). Those notes stay in the active tree as the authority for the kind badge, the isolation mark and the column set; the coloured bands they describe are gone.

## Problem

A card said the outcome of its last run twice in colour and once in words. The left rail of the card (`::before`, 3px) wore the tone of the last run — running, succeeded, failed, cancelled — and the result badge wore a filled band of the same state next to the run count. The band was the loudest thing on the card: a failed card carried a red stripe and a red filled pill, and a succeeded card carried the green pair, so a column of mixed cards read as a column of coloured bars before it read as a column of tasks. The words of the result were there all along ("Ready", "Failed"), and they already carried the state in their own colour.

The bands also cost the card its own geometry. The stripe was a grid track of its own (`--dsh-tb-card-stripe`), so every other child of the card had to be pushed into the second column (`grid-column: 2`), and the drop indicator had to start after the stripe (`left: var(--dsh-tb-card-stripe)`). Removing the colour band therefore removes a track, a token and a placement rule with it, and the card becomes the one-track grid its content always wanted to be.

## Decision

- **The card paints no outcome band of its own.** The stripe rules are gone from `src/client/board.module.css`: `.card::before` and the four `.card[data-tone=…]::before` tone rules, together with the `--dsh-tb-card-stripe` token on the board root. The card is a one-track grid (`grid-template-columns: minmax(0, 1fr)`), its children share that one track, and the drop indicator starts at the card's own left edge (`left: 0`).
- **The result is read from its word.** `.cardResult` keeps the colour of its state (`--dsw-alias-state-warn-primary`, `success-primary`, `error-primary`, `label-secondary`) and loses the filled surface: no padding, no radius, no `background`. The word says "Ready" or "Failed" in the colour of that state, beside the run count, and that is the whole surface of the outcome on the card.
- **The outcome stays data.** `TaskCard.tsx` still computes the outcome (`cardOutcome` in `src/client/board/card-view.ts`) and still writes `data-tone` on the root `article`; the attribute is now a fact about the card rather than a paint instruction, and the contract table of the skin center still describes it.
- **The rest of the card is untouched.** The kind badge, the isolation mark and the dashed frame of an isolated card, the unread dot, the run count, the session mark and the detail panel keep their own surfaces; the removal changes the card's grid, not the card's parts.

## Alternatives considered

- **Keep the stripe and drop only the filled result badge.** Rejected: the two bands carry the same fact in the same colour vocabulary, and the request was to remove both. Keeping one of them would leave the card with exactly the loudest half of the surface the request asked to drop.
- **Keep both bands and mute them** (a thinner stripe, a transparent fill). Rejected: a band that still carries the tone is still a band; muting it leaves the reader to decode a signal that the word already states plainly, and it keeps the second grid track the card no longer needs.
- **Move the tone into the card's frame** (a coloured border, like the `running` card already has). Rejected: the frame already carries a state — `running` paints its border in the warn colour — and the isolation frame is a dashed one. A third colour on the frame would make the frame answer two questions.
- **Remove the tone from the data model as well.** Rejected: the outcome is a fact about the card, not a decoration, and the detail panel, the run history and the contract table read it. The band was the decoration; the fact stays.

## Consequences

- A card shows the outcome of its last run in words only; there is no coloured stripe on its left edge and no filled band next to the run count.
- The card is a one-track grid: the title row, excerpt, meta line, labels and quick actions sit on one rail, and the card lost one token, one placement rule and one drop-indicator offset.
- `data-tone` remains on the root `article` for the skins and for the detail panel; the skin-center contract table `semantic-attrs-v1` still describes it, and nothing in the contract changes.
- The change is in the client half only: the plugin's browser bundle has to be rebuilt and the page reloaded, and the running DSH service does not need a restart.

## Required verification

- `packages/dsh-tasks-flow/tests/responsive-css.spec.ts` pins the absence of the bands: the card grid is one track, `.card::before` declares nothing, no rule matches on `[data-tone=`, and the board declares no `--dsh-tb-card-stripe`; it also pins that the result rule of each outcome carries no `background` and no literal colour, and that the state tokens are still there.
- `packages/dsh-tasks-flow/tests/compact-card.spec.tsx` pins that the run label still reports the outcome of the last run in words and that the card still carries its outcome as data.
- The browser bundle is the surface the operator sees, so the check ends at the served bytes: rebuild the client bundle (`pnpm --filter @local/dsh-tasks-flow bundle`, `lib/` is not committed) and confirm that the bundle the host serves for this package declares no `--dsh-tb-card-stripe` and no `[data-tone=` rule. A source-level check alone cannot see a stripe that a stale bundle still carries.
