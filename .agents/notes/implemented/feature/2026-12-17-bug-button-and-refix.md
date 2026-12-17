# Agent Note: The bug button reports a defect beside a settled task and ReFix amends the same card

Status: implemented

## Problem

Work that has settled needs a way to report a defect found in it, and a
defect already on the board needs a way to ask for another attempt, without
either action becoming a model-facing capability. The board also had a
`failed` column whose cards needed a reporting surface; that column was
since removed ([remove-failed](../simplification/2026-12-09-remove-task-board-failed-column.md)),
and the rule below was shaped while it still existed. This note records the
history and rationale that the live contract in
`packages/dsh-tasks-flow/docs/features/authoring.md` no longer carries.

## Decision

**The button stands where the settlement stamp stood.** A card whose run
settled is a card whose work is over; the stamp is the least useful thing
left on such a row, so the bug button takes its place and the stamp's
reading moves into the button's own hint (`timeLabel` on `CreateBugButton`,
`src/client/board/CreateBugControl.tsx`). Defects of the work are reported
from the task list of the card that did the work, so the button exists only
in `OwnedTaskRow` of a settled group (`src/client/board/TaskDetail.tsx`):
never on the main-window board cards in any column, never on an archived
card (an archive is already closed), never beside a task whose run is still
going. A failed run leaves its card in `running` — the work is not over, it
is repaired in place — and closing work in `done` is a human decision.

**The label is read by the shared kind rule.** A task or a feature is not a
defect yet, so the button offers to report one («+ Bug», `bug.create.button`);
a card that already is a defect is asked for the next attempt («ReFix»,
`bug.create.refix`). The kind comes from `taskTypeOf`, so the badge the card
wears and the button beside it always agree.

**The dialog is portalled to `document.body`.** It opens above a card, and a
hovered card carries a `transform`, which would make a fixed backdrop its
own containing block and drag the overlay with the card.

**The operator's words are the defect's own account.** What is typed is
stored as the new card's description, and its first non-empty line becomes
the title (`bugTitleFrom`, cut to 120 characters with an ellipsis): a card
needs a title, and the operator's own words are better than any other.
A bug carries a run prompt in general, but this dialog asks for the defect
only, so the created card starts with an empty prompt.

**The card is created through the Host in the source card's project.**
`controller.createTaskConfirmed` writes the ledger; the browser learns the
real card only after the registry confirms it. The project is
`cardScopeOf` of the source (`src/core/card-number.ts`) — the same scope the
card number is minted in
([scope-from-ancestry](../bug-fix/2026-12-10-card-number-scope-from-ancestry.md)) —
because a defect landing outside the project would take a number of its own
and the project would show two cards under one number. When no project is
named up the chain, the dialog blocks the create locally
(`bug.create.noProject`) instead of sending one the Host turns down
([project-at-creation](../bug-fix/2026-12-15-a-card-names-its-project-when-it-is-created.md)).
The both-direction link is written after creation with the same
`controller.setRelated` the card window uses, and a refused link never
undoes the defect: the card is recorded either way.

**ReFix keeps the card.** A defect of a defect is the same defect worked on
again, not a second report about the same work, so the button writes back to
the card it stands on: only the description (`refixDescriptionFrom` — the
old account stays, the change is appended, a change the account already
holds is not duplicated) and the run prompt (`refixPromptFrom` — the
instruction first, the refreshed account after; the old prompt is not
repeated, because the account it was built from lives in the description and
a prompt carrying both would tell the model the same thing twice). Title,
kind, labels, project and history stay untouched, and the card moves to
`todo` so the next attempt waits in the queue.

**Creating a defect is a browser action, not an agent one.** No tool was
added to the model surface; it stays the ten `tasks_flow_*` tools of
`TASKS_FLOW_TOOL_NAMES` (`src/host/agent-tools.ts`). The earlier contract
text said "nine" — corrected against the code in the compression pass
(card #265 fact fix).

## Alternatives considered

- **A new Bug card per ReFix.** Rejected: it would multiply one defect into
  several reports and split its account across cards.
- **The button beside the settlement stamp.** Rejected: the row carries the
  button or the stamp, not both; the stamp's moment survives as the
  button's hint.
- **A button on the main-window cards of the done column.** Rejected: the
  done column is history; the operator reads the work and reports its
  defect from the task list of the card that ran it.
- **Filling the last used project for a scopeless source.** Rejected: the
  board does not birth a card without a project and does not guess one;
  the dialog says so.
- **A model-facing bug-create tool.** Rejected: the defect comes from a
  human reading the work; the surface of ten tools stays as is.

## Consequences

- The live rules moved to
  `packages/dsh-tasks-flow/docs/features/authoring.md`; this note owns the
  rationale (portal, stamp placement, ReFix semantics, project refusal).
- The behavior stays pinned by `tests/create-bug.spec.tsx` (no button on
  main-window cards in any column, button on settled list tasks only,
  create with description and both-direction links, empty description
  refused, label by kind) and `tests/refix.spec.tsx` (description keeps the
  account and takes the change, prompt built from instruction plus account,
  exactly two fields written, card moves to `todo`, no new card).
- The `failed`-column wording of the original contract is historical: the
  column is gone, and the rule now reads "a failed run keeps its card in
  `running`".
