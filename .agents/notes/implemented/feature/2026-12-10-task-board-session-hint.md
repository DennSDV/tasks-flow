# Agent Note: The card's session mark tells the operator what the session is doing right now

Status: implemented

Part of the card surface described by [A card reads at a glance](2026-10-03-task-board-card-scanability.md): that note owns the `card-session` mark itself, and this note owns what the mark says when the operator rests the pointer on it.

## Problem

The card of a running task carries a session mark: the icon that opens the execution session of the card's latest run. The mark said nothing about that session. An operator who saw a card sitting in the Running column had to click through to the session to learn whether the model was still writing, had already stopped, or was waiting on a tool — and the whole point of the mark is that the operator wants to know that without leaving the board.

The answer changes while the operator looks at it. A model answer arrives as a stream of small chunks; a tool call opens and closes between two events. A hint that is filled once at hover time shows the state of the session at the moment the pointer arrived, and goes stale exactly while the operator reads it. The hint has to follow the session live, in the open bubble, without a page reload.

## Decision

**The live state is read from the Session Remote's own follow stream, read passively.** `createSessionLiveSource` (`src/client/board/session-live.tsx`) opens `remote.session.follow({ address: { kind: 'session', sessionId }, assistantStream: true }, signal)` and folds the frames into a small record: a status (`connecting` / `writing` / `tool` / `idle` / `offline`), the text the session writes, the tool it runs and the instant of the newest activity. The request carries no `activate`: the hint observes a session, it never wakes one and never writes into it.

**One channel serves one session, and it lives exactly as long as somebody watches.** The source owns a map of watched sessions; the first watcher opens the channel, the last one to leave aborts it and drops the entry, so the Host holds no stream behind a card nobody is looking at.

**The state is folded from both halves of the stream.** Durable events answer what the session did: `assistant/message` carries the text of the message's content blocks, `tool/call` names the running tool, `tool/result` closes it. Assistant stream frames answer what it does right now: `start` means it is writing, a `chunk` adds its text delta or names the tool it calls, `end` settles it back to quiet.

**The state carries a short history, not only a status.** A status line answers what the session does at this instant and nothing else: the operator saw "writing a reply" and one line of text, and every earlier answer vanished the moment the next one started. The live state therefore keeps a bounded history (`LIVE_HISTORY_LINES`, 8 lines, `LIVE_HISTORY_LINE_CHARS`, 400 characters each) of what the session did — the model's reasoning, the tools it called, the answer it gave. A new attempt (`start`) adds to that history instead of clearing it, and a committed attempt (`assistant/message`) replaces the lines the attempt streamed with the committed message's blocks, so one answer is never counted twice. The oldest line is dropped when the history is full: the newest lines are the ones the operator is missing.

**The bubble is tall, scrollable and takes the pointer.** The body of the bubble is its own scrolling region (`.taskHintScroll`) under a pinned header, so a long history can be read. A scrollable body has to be reachable, so such a bubble catches the pointer (`pointer-events: auto`) — unlike the plain description hint, which stays click-through — and the pointer's leave from the trigger closes it only after `HINT_CLOSE_DELAY_MS` (300 ms), long enough for the pointer to cross the gap into the bubble. A plain hint still closes at once.

**The session stays observed while the bubble is open.** The channel lives as long as somebody watches the session: the pointer resting on the mark watches it, and so does the open bubble. Otherwise the history would dissolve at the moment the operator reached for it.

**The mark carries no native `title`.** A native `title` paints its own slow browser-owned popup next to ours, so the operator saw two hints: the browser's first, ours second. Both variants of the mark (the button and the inert span) drop the attribute; the `aria-label` stays, because a screen reader reads it and a browser does not paint it.

**The published state is batched.** A model answer arrives as a stream of small chunks; painting each of them would repaint the board on every word. The source publishes at most every `LIVE_NOTIFY_MS` (120 ms), so the bubble follows the session closely and the board stays still.

**The source is created once and travels down by context.** `mountUi` builds it once from `ctx.get('remote')` and hands it to `registerTasksFlowPanel`, which carries it in `PanelFace.sessionLive`; `SessionLiveProvider` puts it into a React context and `useSessionLiveState` reads one session from it. The identity is stable for the life of the board, so the memoized card does not re-render for the sake of the source.

**An open bubble keeps its text current.** The existing hint mechanism (`src/client/board/task-hint.tsx`) was extended rather than replaced: `useTaskHint` keeps the newest content in a ref, and an effect updates the content of a bubble that is already open. The bubble the operator is reading shows the newest words without being reopened. A hint's content is a header plus a list of lines, so a bubble can carry a pinned header and a scrolling body; the plain description hint passes one line and keeps its single-line behaviour.

**The bubble's content is built by one pure function.** `sessionHintContent` (`src/client/board/TaskCard.tsx`) writes the session id into the pinned header, the state into the first body line (`writing a reply`, `running the tool: <name>`, the instant of the last activity, the channel being unavailable), and under them the history: each line labelled as reasoning, tool or answer, cut at its end (`SESSION_HINT_MAX_CHARS`, 160) with a leading ellipsis: the newest words are the ones the operator is missing.

**The card itself did not change.** The mark is the same `data-dsh-part="card-session"` button with the same click (`onOpenSession`), the same icon and the same classes; the stretched open button and the card's own click handling are untouched. The bubble reuses the existing `.taskHint` class, so it looks like every other hint on the board. The hint is mounted as the last child of the card, so it never displaces the card's own content.

**Model-visible texts are English, interface texts go through the locale.** The new keys (`card.sessionHint.*`) live in `src/client/locales.ts` (zh and en) and are mirrored in `packages/dsh-i18n/src/client/ru/tasks-flow.ts`.

## Alternatives considered

**Reading the session's state from what the board already mirrors.** Rejected: the board mirrors the task registry, not the conversation. The mirror knows that a run is open; it does not know that the model is writing the fourth paragraph.

**Polling the session's history instead of following it.** Rejected: polling is a second source of truth about the same session, it lags behind the real one, and it puts load on the Host for information the Host is already pushing. The follow stream is the same channel the session view itself uses.

**Activating the session (`activate: true`).** Rejected: activation has side effects on the Host — it retains the session and promotes it. The operator asked to look at a session, not to wake one up.

**Keeping a channel open for every card on the board.** Rejected: a board can hold dozens of running cards, and a permanently open follow stream for each of them is a standing cost for information nobody asked for. The channel opens while the pointer rests on the mark and closes when it leaves.

**Building a second bubble for the session mark.** Rejected: the board already has one hint implementation, with the delay, the positioning, the flip above the bottom edge and the portalled bubble. A second one would be a second thing to keep correct.

**Filling the hint once, when the pointer arrives.** Rejected: that is the stale case the operator complained about — the answer changes while the bubble is being read.

**Repainting the board on every streamed chunk.** Rejected: a model answer is a stream of small chunks, and one repaint per word turns the whole board into a flickering surface. The publication is batched instead.

**Using the native `title` attribute.** Rejected: the desktop client does not paint a native `title` at all, so a hint built on it would be invisible — the same rule the description hint on the feature's task list already follows. A `title` next to a real bubble is worse than invisible: the browser paints its own popup, and the operator saw that popup first and ours second.

**Keeping the bubble click-through.** Rejected for the session bubble: a scrolling body that cannot be reached cannot be scrolled, and the operator's question was exactly "how do I see more of what the session did". The plain description hint keeps the click-through behaviour, because a one-line description never needs the pointer.

## Consequences

- The session mark on a running card now answers a question without being clicked: what the session does right now, and what it already did — its reasoning, its tool calls, its answer.
- The bubble follows the session while it is open, so the operator can watch a model answer arrive without leaving the board, and it holds a history that can be scrolled.
- The Host holds one follow stream per watched session and no more; a pointer that leaves the mark and the bubble closes it.
- The hint observes only. It never activates a session, never writes into it, and never changes a card.
- The card's look and behavior are unchanged: the mark, its click, the stretched open button and the movement between cards work exactly as before. The mark lost its native `title`, which only ever added a second, slower popup.
- The change is in the client half: the plugin's browser bundle has to be rebuilt and the page reloaded for it to take effect. The Host half is untouched, so the running DSH service does not need a restart.

## Required verification

- `packages/dsh-tasks-flow/tests/session-hint.spec.tsx` covers the live state (the state follows the written answer, the state names the running tool, no channel exists before a watcher arrives and the channel closes with the last watcher) and the card (the mark opens a bubble with the live state, the open bubble keeps up while the session writes, the bubble closes when the pointer leaves, the bubble stays open while the pointer reads it, the bubble carries the reasoning, the tool calls and the answer, the history keeps its lines across attempts, the bubble's body scrolls, the mark still opens the session and the card's own children are unchanged).
