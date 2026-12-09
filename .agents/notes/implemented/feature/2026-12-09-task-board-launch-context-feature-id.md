# Agent Note: The launch context names the feature card and the card's links

Status: implemented

## Problem

A card on the Tasks Flow board hangs under a feature card: the feature owns the tasks, a task is a leaf. The launch context — the block a card-pressed run ends its prompt with — named that relation twice, and named it wrongly both times. The parent card's id appeared under "Parent card id", and the very same card appeared as the first entry of the linked cards list. A model reading that block saw the feature as one more card the run was about: a card to look at, and possibly to run or to manage. The relation the operator meant — "this task is part of that feature" — had no line of its own.

The board's other relation, the one a card names as linked (`TaskRecord.relatedTaskIds`), had a whole section of its own in the same block: "Related cards (context only: read them if they help, but never run them, never change their state and never manage them)". One relation, two lists, and the feature duplicated across both of them.

## Decision

1. **The feature card is a fact of its own.** `collectCardLaunchContext` (`src/core/launch-context.ts`) resolves the feature of the launched card as the nearest card of kind `feature` above it — the card that owns it — and carries it as `featureId` / `featureTitle`. The default wording names it on a line of its own, "Feature card id", with the tokens `%FEATURE_CARD_ID%` and `%FEATURE_CARD_TITLE%`. A card that hangs under nothing (a standalone bug) and a feature card itself have no feature of their own, and the line is dropped for them: the card line already names the card.

2. **The feature is never a linked card.** The linked list holds the cards the launched card owns (its own subtasks) and the cards it names as linked to it. The feature never joins it, not even when the card names its own feature as a link: a card named as the feature has a line of its own, and naming it twice in the list would say again that it is a card to work with. The parent card left the list as well — the feature is not a card the run manages.

3. **The related section is gone; the card's links are the linked cards.** The cards the card names as linked to it come into the same list as the cards it owns, under the token `%LINKED_CARDS%`. The launch context has no `related` list and no related section any more: one relation, one list. The relation itself is unchanged in the board — it stays one field on the card that holds it, informational, with no power over the card it points at (see [the related-cards note](2026-12-09-related-cards.md)).

4. **An instruction written against the older wording loses its lines.** The tokens `%PARENT_CARD_ID%`, `%PARENT_CARD_TITLE%` and `%RELATED_CARDS%` are still recognized, and they now carry nothing: a line that names a fact the board no longer hands to the run is dropped rather than left half-empty, and a line that names related cards is dropped whole, so an old instruction loses its section instead of leaving a header over nothing. The board never rewrites the operator's wording — it only fills the facts into it.

5. **The rest of the section is unchanged.** The card's own id and title, the instruction to read the card's description with `tasks_flow_get` before acting, the delimiter neutralization of card-controlled text, the trigger policy and the rule that a fact the run does not have takes its line with it all stay as they were (see [the card launch context note](2026-12-07-task-board-card-launch-context.md)).

6. **The task window names the feature as well.** The rule that resolves the feature of a card now has one home: `featureCardOf` in `src/core/task-type.ts` answers with the nearest card of kind `feature` above a card, and both the launch context and the detail view ask that helper. The detail view paints the feature as the second line of its heading, right under the card's name, and the name is a link: one press closes the task window and opens the feature's own window. A card that belongs to no feature — a standalone bug — says so on that line instead of leaving it empty, and a feature card, which belongs to no feature of its own, carries no such line at all.

## Alternatives considered

- **Keep the parent card id and add the feature id as well.** Rejected: the parent of a task card IS its feature card, so the two lines would name one card twice under two different words, and the model would have to guess which of them is the feature.

- **Keep the feature in the linked cards list.** Rejected: the linked list is read as the cards the run may work with; a card that owns the run's card is not one of them, and its presence there is what made the model treat the feature as something to run.

- **Keep the related section next to the linked cards.** Rejected: the two lists carried one relation. The board stores the relation as one field on the card, the panel shows it in one section, and the launch context named it in two.

- **Rewrite the operator's instruction into the new wording.** Rejected: the wording belongs to the operator, and the board only fills the facts into it. Losing the lines the board no longer has is the honest degradation of an older template; rewriting it would silently discard what the operator wrote.

- **Leave the caveat "never run them" on the linked cards.** Rejected: the caveat belonged to the related section, and the card's links are exactly what the relation means — a remark, not a task. The rule still stands in the board's own copy (`detail.related.note`, `link.related.hint`), so the operator reads it where the relation is edited; the launch context names the cards, and the run of a card is the run of that card.

## Consequences

- A run pressed on a task card now ends its prompt with "Task card id", "Feature card id" and the linked cards. The feature appears exactly once, as the feature.
- A run pressed on a feature card names no feature: the card line already names it, and its own tasks stay in the linked list.
- The prompts of card-started runs changed, so the assertions that pinned them were updated to the new shape. The prompts of runs nobody pressed on a card did not change at all.
- The configuration surface loses the parent and related tokens and gains the feature tokens; the launch-instruction hint in `zh`, `en` and `ru` names the new set.
- The board's relation between cards did not change: the card still names the cards it is logically related to, that relation still carries no power, and the panel still edits it in one section.

## Testing

- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` pins the collector (the feature of a card, a card without a feature, a card whose feature row is gone, the card's links, a card that names its own feature as a link) and the rendered section (the feature line, the linked list, the dropped line for a missing fact, an older instruction losing its parent and related lines).
- `packages/dsh-tasks-flow/tests/card-launch-instruction.spec.ts` pins the template: the built-in wording, the substitution of every token, the dropped line, and the degradation of an instruction written against the older wording.
- `packages/dsh-tasks-flow/tests/extension-launch.spec.ts` carries the updated expectation of the card-pressed prompt.
- `packages/dsh-tasks-flow/tests/feature-link-view.spec.ts` pins the feature line of the task window (the feature it names, the press that opens the feature's own window, the card that belongs to no feature, and the feature card that names no feature of its own).
