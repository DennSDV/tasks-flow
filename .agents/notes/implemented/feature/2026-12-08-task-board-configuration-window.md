# Agent Note: The board's configuration window

Status: implemented

## Problem

The board's own settings were reachable only from the Web GUI's settings page, in this plugin's settings card. A user standing in the board — the place where the board's behavior is felt, where launches queue and a daily token ceiling refuses a run — had no way to open the configuration from there: the board's header offered only the new-task action. Two questions followed from that gap. The first is where a configuration window may be opened from at all. The second, the harder one, is where the configuration itself is allowed to live.

The second question has a wrong answer that looks harmless. The plugin already keeps browser-local state (`dsh.tasksFlow.v1` and the `dsh.tasksFlow.v2.*` import bookkeeping), so a configuration window could keep its values there. But the board's configuration decides what the HOST does: whether the board announces itself into agent system prompts, how many run launches may be admitted at once, the daily token ceiling the Host enforces before it opens a session, the new-card defaults the Host fills in. A browser-local store would answer only the browser that wrote it — a second tab, another machine, a fresh profile would all run the board differently — and it would not survive a restart of the very service that enforces it.

## Decision

The board's configuration lives in the Host's own configuration document for this plugin: the `tasks-flow` settings namespace, declared by the Host half's schemastery schema (`packages/dsh-tasks-flow/src/index.ts`) and bound by the settings form the plugin card edits (`bindSettingsForm(ctx)`). That document is the single authoritative place for the configuration. The browser's `localStorage` keeps what it has always kept — view state only (`dsh.tasksFlow.v1`, the import markers, the source-group folds, the compact-column flag) — and never holds a configuration value.

The board's header carries a configuration button. It is a ghost button with a sliders icon, rendered before the primary new-task action, and it opens a modal over the board (`packages/dsh-tasks-flow/src/client/board/ConfigurationModal.tsx`): a `role="dialog"` surface with `aria-modal="true"` and `data-dsh-part="configuration"`, the board's own overlay motion pair, focus kept inside while it is open, and a close button in its footer. The window is a modal over the board page, not a page of its own and not the Web GUI's settings page.

The window and the settings card are TWO VIEWS OF ONE DOCUMENT, never two copies of it. Both render the same body — `TasksFlowSettingsBody`, extracted from the settings card into a component both surfaces use — over the same form, so a value changed in one is the value the other shows, and the two surfaces cannot drift apart. The Host document is the only copy; the window adds no storage of its own.

The board offers the button only when a configuration document exists. The configuration surface is handed to the board at mount time (`registerTasksFlowPanel(ctx, controller, settingsCard.configuration())`), so a board mounted without a settings form renders no configuration button at all, rather than a button that opens an empty window.

The window is the settings page's card with the provider seat removed. The extension seat `tasks-flow.settings.section` and the dispatch it needs exist only on the settings page, so the board window renders the plugin's own topics (Basics, New-card defaults, Git branch isolation, Work-report instruction, Card launch context instruction, Text length limits, Privacy and telemetry) and leaves the provider's section to the card that can serve it. A provider's own configuration therefore stays reachable in the settings page, and the board window never pretends to show a section it cannot.

A pending draft is flushed when the window closes. A typed value waits for typing to rest before it is written, so every closing route — the footer button, the backdrop, Escape — runs the pending save before the window goes away; the operator's change is stored, not lost with the window.

The read-only and failed states are stated rather than hidden: a document the Host serves read-only shows that it cannot be changed, and a refused write shows the reason.

## Required verification

- The configuration lives in the Host document: a change made in the board window is written into the `tasks-flow` namespace, and the browser-local keys never receive a configuration value.
- The window and the card are one document: the window's snapshot and the card's snapshot report the same value for the same key, and a value written through one is visible in the other.
- The board's header carries the configuration button, and the window opens with the board's own topics; the provider's section appears in the settings page and not in the window.
- A pending typed value survives the closing of the window: closing writes the draft, and the document holds it.
- A read-only document is reported as read-only rather than accepting a change.
- A board mounted without a configuration document offers no configuration button.

## Alternatives considered

**Keep the configuration in the browser's `localStorage`.** Rejected: the configuration decides what the Host does, and a browser-local store answers only the browser that wrote it. A second tab, another machine, a fresh profile and a restarted service would all run the board differently, and the Host could not read the values it is supposed to enforce. The plugin's existing browser keys stay what they are — view state and one-time import bookkeeping — and a configuration value among them would make the browser a second source of truth for the Host's behavior.

**A separate configuration file under `$DSH_HOME/tasks-flow/`, read and written by the board.** Rejected: it would be a third place the same values live, beside the Host's own configuration document that the settings card already edits. The Host's configuration document is already the authority for these keys — the schema, the volatility and the write path exist there — so a file would duplicate a surface the plugin already owns and would need its own migration, its own read path in the Host and its own atomic write.

**A copy of the settings in the board window, written back to the settings page.** Rejected: two copies of one configuration drift, and the operator cannot see what the Host will act on. The window reads and writes the document itself, so the value on screen is the value in force.

**Open the Web GUI's settings page from the board instead of a modal.** Rejected: the operator leaves the board to change a value that belongs to the board, and the settings page hosts every plugin's card, so the round trip is long and the target is not obvious. The modal keeps the operator where the behavior is felt.

**Render the settings card itself inside the window.** Rejected: the card is a settings-page surface with a provider seat and its own disclosure behavior; a second mounting of it inside the board would bring the provider seat along and duplicate the card's header and footer. The board window renders the shared body and nothing else.

**Open the window from the board's card detail or a menu instead of the header.** Rejected: the configuration is not a property of one card. The header is where the board's own actions live, so the button sits with them.

## Consequences

- The board's configuration is reachable from the board: one button in the header opens the same options the settings page's plugin card shows, and both edit the same Host document.
- The settings card and the board window cannot disagree about a value, because they render the same component over the same form.
- The extension provider's own configuration stays in the settings page; the board window shows the plugin's own topics and does not claim the provider's section.
- A deployment's configuration is stored by the Host, shared by every client of the plugin, and survives a restart; the browser keeps view state only.
- A pending edit is never lost to a closing gesture: every closing route writes the draft first.
- The new part value `configuration` is not registered in the cross-repository semantic-attributes contract (`dsh-skins`, `contracts/semantic-attrs-v1.md`). The contract table carries no `tasks-flow` rows at all — the board's own parts (`column`, `card`, `card-group`, `density-toggle`, `tag-filter`, `tag-chip`, `tag-badge`, `project-filter`, `project-dialog`, `ai-parse`, `detail`) are registered under the upstream board's owner, and the fork's own parts (`subtask-filter`, `form-section`, `subtask-badge`, `tag-manage`, `permission-gate`, `expected-result`, `subtask-inherit`) were never registered either. Registering the whole set requires a commit in the `dsh-skins` repository and a gitlink move here, and the account this work runs under cannot write to that remote, so the registration is a recorded follow-up rather than part of this change.
