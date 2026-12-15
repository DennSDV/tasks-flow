# Agent Note: Card Text Field Expansion on Interaction

Status: implemented

## Problem

Every text surface of a card — the description, the run prompt, the expected
result, the comment and dialog fields — rendered at its own size: the detail
clamp body at a fixed 160px, the form textareas at rows between 2 and 6, and
neither reacted to the reader or the writer. Reading a long description meant
hunting the toggle before the eye had even reached the text, and editing a
multi-line field meant typing into a two-row box with a hidden scroll of one's
own words. Board card 292 asked for one uniform behavior across all five card
kinds: fields collapsed to 2-3 lines, opened smoothly to at most 15 rendered
lines (or to the real content height when the text is shorter) on the
interaction that fits their kind, and closed back when the interaction ends.

## Decision

One shared geometry module and two thin carriers own the whole behavior:

- `packages/dsh-tasks-flow/src/client/board/field-expand.ts` is the contract:
  15 rendered lines when opened, a 1000ms pointer dwell, a 260ms transition.
  Heights are computed from the element's own computed style (line-height,
  padding, border), with a 20px line fallback for runtimes without a
  stylesheet; a restyled field inherits its new metrics without a constant
  being moved.
- Editable fields route through `ExpandableTextarea`
  (`packages/dsh-tasks-flow/src/client/board/ExpandableTextarea.tsx`). Focus
  (click or Tab) pins the rendered height, opens on the next animation frame
  to `min(content, 15 lines)`, and typing follows the content to the same cap;
  blur closes back to the collapsed rows and the inline height is released
  once the leg has animated, so the rows attribute owns the resting layout.
  The component writes the height straight to the element instead of through
  render state, so the opening transition starts from the height the browser
  actually painted and cannot be swallowed by a batched render. `.input`'s
  corner resize is switched off on these fields (`resize: none`) — a manual
  drag would be a second, unmeasured height source.
- Read-only fields keep `ClampedMarkdown` (see the owning note
  [Task Board Detail Content Clamp](2026-10-05-task-board-detail-content-clamp.md)),
  now partially superseded by this one: the collapsed clamp is a three-line
  64px (`.clampBody[data-clamped='true']`), and a pointer resting on the body
  for a second opens it to `min(content, 15 lines)` with the same fade while
  the text runs past the opened height; the pointer leaving closes it. The
  manual toggle keeps its full reveal — the hover open is a preview, not a
  replacement, so content past 15 lines stays reachable without the inner
  scroll port the owning note rejected.
- The collapsed height of every card textarea was normalized to 2-3 rows
  (the run-prompt field from 4, the bug field from 5, the run-again prompt
  from 6, the result-editor and the question-comment fields from 4), which is
  what makes the opened leg visible as motion rather than a snap.

Coverage: `TaskContentFields` (create and edit modals of all five card kinds),
the detail return-comment, the bug create/refix dialog, the AI-parse input,
the freeze and handover notes, the run-again prompt, the run-result editor,
the escalation dialog, and the three question dialogs. The two surfaces left
plain on purpose: the AI parse report textarea (a dedicated 14-row working
area, not a card field) and the settings launch-instruction field (outside
the board surface the card scopes).

No locale keys, no ledger field, no protocol or seat contract changes; the
behavior is a pure presentation concern inside the board client.

## Alternatives considered

**One component for both halves.** A single `TextareaExpandable` with an
`editable` flag cannot render read-only markdown through a textarea, and the
two halves differ in every signal (focus events and inline height versus
pointer dwell and max-height with a fade); what is shared is the geometry
module, which is where the uniformity requirement actually lives.

**Pure CSS expansion (`:focus-within`, `:hover` on max-height).** No hover
dwell is expressible without a timer, and a textarea cannot grow to its
content without script in the browsers the board ships on; CSS-only would
have covered a third of the contract.

**Scroll-anchored viewport caps ("never exceeds the viewport").** Measuring
the viewport and clamping to it makes the opened height depend on scroll
position and re-open fields during a scroll — visible churn of the neighbor
cards, which the board's layout contract forbids. The 15-line cap keeps every
open field inside a normal viewport without a listener.

## Consequences

- The open/close legs animate `height` (textarea) and `max-height` (body) at
  a fixed 260ms; the milliseconds live in both `field-expand.ts`
  (`EXPAND_TRANSITION_MS`) and `board.module.css` and must move together, and
  the reduced-motion media block drops both transitions.
- A focused long textarea scrolls its own content past the cap (native
  textarea behavior); a hovered read-only body clips past it and fades, with
  the toggle as the full path. Both keep the page's single scroll owner.
- Pending timers and animation frames are cleaned on blur, on pointer leave,
  on source change and on unmount, so rapid cycling opens nothing half-way
  and leaks nothing.
- `data-hover` on the clamp body is a presentation state attribute (not a
  `data-dsh-part` value), so the semantic-attrs contract is untouched.

## Testing

`packages/dsh-tasks-flow/tests/expandable-field.spec.tsx` covers both halves:
focus opens to the content height and to the 15-line cap (never past it),
blur closes and then releases the inline height, a blur/focus cycle leaves no
pending unpin, the pointer dwell opens exactly at 1000ms, leaving before the
dwell opens nothing, leaving an opened body re-clamps it, a below-cap body
opens to its real height without the fade, and rapid cycling across two
bodies ends fully collapsed. The existing `task-detail-clamp.spec.tsx` keeps
the toggle contract. jsdom has no layout engine, so the tests stub
`HTMLElement.prototype.scrollHeight` (the documented
`test-standards-allow` exception) and drive the dwell and the frames with fake
timers; the textarea cases pin their own box chrome so the fallback line
metrics are the whole height.
