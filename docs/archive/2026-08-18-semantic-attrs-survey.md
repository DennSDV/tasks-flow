# Semantic Attributes v1 Enumeration Field Survey Snapshot (issue #506, 2026-08-18)

> A one-off survey snapshot archived. The authoritative enumeration table is in packages/skins/skin-center/contracts/semantic-attrs-v1.md;
> this file keeps the survey evidence and the line numbers. Survey scope: the official SDK rc.7 build output plus the client sources of 8 feature plugin packages under packages/ (read-only).

## 1. Key Findings in the Official Shell DOM

### 1.1 The Slot Outlet Carries a data-slot Attribute by Itself (the Most Important Finding)

The official React slot renderer wraps every slot outlet in a `<div data-slot="<slot key name>" style="display:contents">`:

- dsh-client-web-react/lib/index.js:606-615: ANCHOR_STYLE = { display: "contents" }; SlotOutlet returns jsx("div", { "data-slot": slotKey, style: ANCHOR_STYLE }).
- The same file :725-727: the root outlet has data-slot="root". The error fallback data-slot-error (:395, :659, :722).
- The build bundle confirms it a second time: dsh-web-frontend/dist/assets/index-C-1AiF3k.js.

Meaning: the official shell already has stable, semantic DOM anchors with region names, and display:contents takes no part in layout.

### 1.2 List of Slot Keys (by Region)

- The application root root (dsh-client-ui-slots/lib/types/index.d.ts:501-503)
- The left column sidebar / the middle column conversation / the right column details / the global overlay shell.overlay (dsh-client-ui-layout/lib/types/client/index.d.ts:31-80)
- sidebar.workspaces / sidebar.settings / sidebar.footer.action (dsh-client-ui-sidebar slots.d.ts:20-43)
- conversation.session / .session.header / .session.header.actions / .utilities / .view / .chat.node / .chat.commandview / .chat.turnTail / .chat.assistant-actions / .details.tool / .composer / .composer.bar / .input.dock / .composer.dock / .input.left / .input.right / .input.plan / .input.model / .hero.workspace / .hero.agentPreset (dsh-client-ui-conversation slots.d.ts:32-274)
- settings.trigger / .header / .action / .close / .section / .plugins.tab / .general.item / .onboarding (dsh-client-ui-settings slots.d.ts:21-114)
- tool.call.toolview / tool.view.cordis

### 1.3 Layout Frame and Message Row Anchors

- The three-column container has only CSS-module hash classes (AppFrame sidebarCol/centerCol/detailsCol/frame/overlayLayer, dsh-client-ui-layout/lib/client.js:90-235), unstable across builds.
- Frame-level stable attributes: data-sidebar-collapsed / data-details-collapsed / data-dragging (:222-224), data-shell-overlay (:236), the drag handle data-side (:150).
- data-ds-dark-theme sits on document.body (:345,370).
- Message rows: div[data-chat-anchor-key][data-chat-flow-key][data-chat-flow-kind] (dsh-client-ui-conversation/lib/client.js:5265-5269); the scroll port data-conversation-scroll (:5283); the assistant markdown root data-streaming (:9114); the turn tail data-turn-tail (:9336); the queue dock data-queue-dock (:6430); ConversationRoot data-phase (:6942); the textarea data-phase (:3839); the decorative chip data-decoration="chip|token|text-ref|hint" (:3713-3761).
- The settings panel has only role="dialog" (dsh-client-ui-settings-general/lib/client.js:122).
- A single entry of a keyed/list slot has no independent wrapper (web-react/lib/index.js:713), data-slot only reaches the outlet level.
- An existing precedent: packages/dsh-web-ui-all/src/client/index.ts:20-25 COLUMN_SHIMS uses [class*="sidebarCol"] substring matching to tag the three columns with data-pane="sidebar|conversation|details" and to tag the frame with data-dsh-frame (:49-54), with a MutationObserver + rAF frame coalescing to re-tag (:60-75). The v1 adapter is its regularization.

## 2. Plugin DOM Ownership (8 Feature Plugins)

| Plugin | Mount point | Existing identifiers on the root node | Proposed data-dsh-plugin |
| --- | --- | --- | --- |
| dsh-task-board | The middle column takeover panel (board-mount.tsx:23,50-55) + the sidebar entry row (sidebar-entry-core.ts:86-108) + the settings card web-ui.plugin.item id task-board | [data-dsh-taskboard-view] / [data-dsh-taskboard-board] (TaskBoard.tsx:53) / [data-dsh-taskboard-entry] / html[data-dsh-taskboard-active] | task-board |
| dsh-ssh | The same structure (mount.tsx:23,56-63) | [data-dsh-ssh-view] / [data-dsh-ssh-entry] / html[data-dsh-ssh-active] / style[data-dsh-ssh-xterm] | ssh |
| dsh-git-graph | Pure slot: conversation.input.selector.context or the input.dock fallback, entry id git-graph | [data-gitgraph-chip-anchor] (BranchChip.tsx:251) / [data-gitgraph-dialog] (GraphDialog.tsx:106) | git-graph |
| dsh-pet | The global overlay createRoot mounted on body (index.ts:293-297) + settings.section id pet | [data-dsh-pet-root] / [data-pet-dock] / [data-testid="pet-summon"] | pet |
| dsh-remote-web-ui | sidebar.footer.action id remote-web-ui + the paired dialog portal + the settings card + a one-off toast + an independent mobile DOM tree | No own data attribute; the slot entry id is the only stable identity | remote-web-ui |
| dsh-web-ui-settings | settings.section id web-ui-plugins order 110, declares the child slot web-ui.plugin.item | No data attribute | web-ui-settings |
| dsh-community-plugins | settings.section id community-plugins order 140 | No data attribute | community-plugins |
| dsh-aionui-panel (discontinued) | Two conversation.input.dock entries + the settings card | No own data attribute | aionui-panel |

skin-center itself: a first-level settings.section page (src/client/index.ts:135-136); if it joins the plugin group, the value is skin-center.

## 3. Detail of the Part Candidates

(The authoritative enumeration is in contracts/semantic-attrs-v1.md; the existing anchor line numbers of each part are kept here.)

- task-board: header (the header tag of TaskBoard.tsx:54), column (section[data-status] :110,126), column-header (:111,127), card (TaskCard.tsx:48-50 [data-status][data-pending]), card-run (:69 [data-result]), detail, modal, sidebar-entry.
- ssh: tab-bar (SshPanel.tsx:69 [role=tablist]), tab (:71 [role=tab][data-active]), panel-header (:57), host-table (HostsTab.tsx:177 table), host-row (:149-169 tr, [data-kind] badge, [data-danger] button), terminal (TerminalTab.tsx:176 termContainer, the .xterm auxiliary anchor), banner ([data-kind=ok|error|info]), sidebar-entry.
- git-graph: chip, dialog, graph-row (GraphDialog.tsx:137 hash class), lanes (:138 [data-gitgraph-lanes]), glyph (:142), ref (:162-163 [data-gitgraph-ref-current]).
- pet: root, dock, summon-button, sprite (PetSprite.tsx:309,337 hash class), bubble (:360,425), panel (:437-438 [data-placement]).
- web-ui-settings: section (WebUIPluginsCard.tsx:22), subcard-list (:25 ul), plugin-item (the entry inside the slot outlet).
- community-plugins: market/toolbar/grid/marketplace-card (CommunityPluginsCard.tsx:211-262, all hash classes).
- Shell side: message-row / message-body / scrollport / composer-input / composer-chip / queue-dock / turn-tail / resize-handle / sidebar-entry.

## 4. Risk Segments (the list with no stable anchors) and the Upstream Asks

1. The three-column AppFrame container body has only hash classes; the existing shim and the substring matching are fragile ([class*="centerCol"]); the slot outlet's display:contents takes no part in layout, so column-level styling has no hook. → Upstream ask #1: the three columns carry stable data hooks of their own.
2. The sidebar's inner structure is all hash classes, and the plugin entry row is located and injected through button[class*="newSession"] (sidebar-entry-core.ts:52-63,84). → Upstream ask #2: a sidebar navigation list slot.
3. The settings modal has only role="dialog", which collides with things like git-graph's GraphDialog. → Upstream ask #3: a dedicated identifier on the settings dialog root.
4. A single entry of a list slot has no DOM ownership identifier. → Upstream ask #4: the slot entry rendering passes the entry id through to the DOM (the cleanest source of the data-dsh-plugin ownership).
5. The chrome that permanently lives inside the composer has no data anchor, which v1 accepts.
6. The official data-plugin is already taken (style tag ownership, dsh-client-modules/lib/client.js:31-38 / dsh-client-hmr/lib/client.js:26-28), so v1 uses data-dsh-plugin to distinguish.
7. Body-level attributes are crowded (data-ds-dark-theme / *-active / the skin's bodyAttr) and do not belong to the surface/part/plugin trio.
8. The mobile side of remote-web-ui is an independent DOM tree, which v1 does not include.
