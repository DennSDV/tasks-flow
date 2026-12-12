# Agent Note: The card's session mark opens a wide window with the session's text

Status: implemented

Replaces the small bubble described by [The card's session mark tells the operator what the session is doing right now](2026-12-10-task-board-session-hint.md): the live state, the channel and the hover logic stay; the surface they are shown on does not.

## Problem

The session mark of a running card opened a bubble 320px wide and at most 240px tall, cut from the session's live text at its last 160 characters. The operator asked for the opposite: no small popup, but a large, carefully dressed window with the session's text, standing to the right of the mark and spanning two neighbouring board columns.

The bubble could not become that window by being stretched. Its body was one plain-text block: the reasoning, the tool calls and the answer ran into each other, every line was cut at the same 160 characters, and the history itself was capped at eight short lines. A window has room to show what the session really did — so the content had to change too, not only the frame.

## Decision

**The window is a new surface, not a wider bubble.** `SessionWindow` (`src/client/board/session-window.tsx`) is a portalled panel with a pinned header (the session's name), a status line (what the session does right now) and a scrolling body that carries the session's text as blocks: the reasoning, each tool the session called, and the answer it gave. The body scrolls, so a long transcript is readable; the window takes the pointer, so the scrollbar can be reached.

**The window opens to the right of the mark and spans two columns.** Its left edge is the mark's right edge plus a 12px gap, and its width is the measured width of two adjacent board columns plus the gap between them (`sessionWindowWidth`), so the window covers exactly the ground two columns cover and the column the card sits in stays visible. A board whose columns cannot be measured falls back to a fixed wide surface (`SESSION_WINDOW_FALLBACK_WIDTH`), so the window still opens.

**The window is placed, never clipped.** The panel is measured after it is painted and lifted so that it never runs past the bottom of the window; its text stays reachable.

**The hover logic is written once.** The bubble and the window share one mechanism: `useHintSurface` (`src/client/board/task-hint.tsx`) owns the delay before opening, the grace period before closing, the pointer behaviour and the rule that an open surface follows the newest content. `useTaskHint` is now a thin wrapper over it, so the plain description hint keeps its own behaviour (a plain hint closes at once and never takes the pointer) and the session window takes the interactive one (it waits `HINT_CLOSE_DELAY_MS` for the pointer to cross the gap and stays open under it).

**The content grew with the surface.** The live state keeps a longer history (`LIVE_HISTORY_LINES`, 24 lines, `LIVE_HISTORY_LINE_CHARS`, 4000 characters each) and the window shows the newest answer whole: the live text of the session carries every word of the answer it writes right now, while the older blocks come from the history. The old cut (`SESSION_HINT_MAX_CHARS`, the last 160 characters) is gone — the window has the room to show the text, and a cut answer is exactly what the operator complained about.

**The session stays observed while the window is open.** The channel lives as long as somebody watches the session: the pointer resting on the mark watches it, and so does the open window.

**The window opens only for a card that is at work.** A card outside the "running" column has no window to open: there the mark carries the plain one-line hint, and a click on it opens the session itself. The rule is the card's own status (`task.status === 'running'`), and the card's mark decides which of the two surfaces it drives.

**The window can be pinned, and a pinned window does not close.** The header carries a pin button (`data-dsh-part="session-window-pin"`); a pinned window ignores the pointer's leave and stays where it is until the operator unpins it, so a window whose text is worth reading can be read while the pointer goes elsewhere. The pin lives in the hint mechanism (`useHintSurface` takes a `pinned` option), not in the window's own code.

**The output is split in two.** A short strip above the text carries the tool calls, one line each (the tool and what it was about, cut to the width); below it the reasoning and the answer, as they were. The window's content is therefore two lists — `tools` and `notes` — and not one list of blocks.

**The strip of the calls stands at its end.** The calls run downwards, so the end of the strip is the newest call, and the strip scrolls to it by itself: when the window opens and when a new call arrives. The operator may scroll up to read an older call, and then the strip stays where it was read; the same rule the text below already follows.

**The words that matter are painted.** The reasoning's key words and the names of the tools the session called are coloured apart from the prose (`highlightText` in `src/client/board/session-highlight.ts`), so the operator sees at a glance what the session is about.

**One answer stands once.** The session writes an answer twice on the wire: once as a stream of pieces and once as the message the session commits. The window shows one of them. The place where the current attempt began (`attemptMark`) follows the history when the history outgrows its bound (`LIVE_HISTORY_LINES`), so the committed message replaces the lines the attempt really streamed and not the lines around them. A window that opened while the session was already writing takes the first piece it sees as the beginning of that attempt. The committed message replaces only what it carries: the answer it holds replaces the streamed answer, a reasoning it repeats replaces the streamed reasoning, and a reasoning it does not repeat stays where the operator read it. A call is never dropped, and a call the message names joins the line the attempt streamed instead of standing beside it. The pieces of a streamed answer join as they came, so the space at the seam of two pieces survives.

## Alternatives considered

**Stretching the existing bubble into a wide panel.** Rejected: the bubble's body is one plain-text block with its lines cut at a fixed length. A panel that wide would show the same cut text in a wider frame, which is a window that still hides the answer.

**Showing the session's text as one continuous scroll, without labels.** Rejected: the operator has to see what a block is — the model's reasoning, a tool it called, the answer it gave. The window labels every block.

**Putting the window over the card's own column.** Rejected: the operator asked for the window to stand to the right of the mark, over the two neighbouring columns, so the column with the card stays visible while the text is read.

**Following the newest text even after the operator scrolls up.** Rejected: an operator reading an older block would have it pulled away under the pointer. The window follows the newest text only while the operator is at its end.

## Consequences

- The session mark opens a large window instead of a small bubble: the session's name, its present and its text, standing to the right of the mark over two columns.
- The session's text is shown whole — the newest answer carries every word, the older blocks are no longer cut at 160 characters, and the history keeps 24 lines instead of 8.
- The window opens only for a card in the "running" column; elsewhere the mark carries the plain one-line hint and a click opens the session.
- A pinned window stays open when the pointer leaves it, and the pin is undone by the same button in the header.
- The window shows the tool calls in a short strip above the reasoning and the answer, and the strip stands at the newest call.
- The card itself did not change: the mark is the same `data-dsh-part="card-session"` button with the same click, the same icon and the same classes.
- The Host half is untouched: the change is in the client half, so the plugin's browser bundle has to be rebuilt and the page reloaded, and the running DSH service does not need a restart.
- The hint mechanism now carries two surfaces: `useHintSurface` owns the life of both, and `useTaskHint` is the bubble's thin wrapper over it.
- The window shows one answer, one reasoning and one call where the session wrote them: a committed message replaces the lines of the attempt it supersedes, and the lines it does not supersede stay.

## Required verification

- `packages/dsh-tasks-flow/tests/session-window.spec.tsx` covers the live state (the state follows the written answer, the state names the running tool, no channel exists before a watcher arrives and the channel closes with the last watcher) and the card (the mark opens a window with the live state, the open window keeps up with the session while it writes, the window closes when the pointer leaves, the window stays open while the pointer reads it, the window carries the reasoning, the tool calls and the answer, the window shows the whole answer, the history keeps its lines while the session keeps writing, the window's body scrolls, the window stands to the right of the mark and spans two columns, a wide window opens even when the board cannot be measured, and the mark still opens the session with the card unchanged). It also covers the pin (a pinned window does not close when the pointer leaves), the split output (the strip of the calls stands above the text and holds one line per call), the strip standing at the newest call, the card outside the "running" column getting the plain hint, and the painted words. `packages/dsh-tasks-flow/tests/session-highlight.spec.ts` covers the painting itself.

  The window that follows a session writing is covered too: the answer stands once when the history outgrew its bound during the attempt, the answer stands once when the window opened while the session was already writing, the call stands once when the session records it after the committed message, the streamed answer keeps the space at the seam of two pieces, and the reasoning stands once when the committed message repeats it.
