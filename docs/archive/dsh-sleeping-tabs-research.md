# The DSH Web GUI "Chrome-like Sleeping Tabs" hibernation mechanism - a feasibility study and a design proposal

> A research task, no product code. The conclusion first: **it is feasible, and the official client already ships every rebuild mechanism the "hibernation" needs (drop + lazy rebuild + history backfill); it just does not expose it as a session lifecycle API and nothing triggers it by policy; the server side has a ready-made idle decision (agent.status/agent/status/whenIdle) and a complete teardown primitive (AgentHandle.dispose -> flush drain), and the only thing missing is the entry point that "calls it proactively according to an idle policy". The recommended approach is the "layered freeze" plan C.**
>
> The baseline of the evidence path: the install directory /opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/ (written as <pkg> below); the browser-side source references point at the compiled artifact lib/client.js and the types lib/types/... (the .d.ts files keep all the semantic comments and are the authoritative explanation).

---

## 1. The current state

### 1.1 The browser side: a single shared SSE stream + permanently resident session instances

- The transport is not "one socket per session": the client opens only **two shared streams** (mux + host), and the ConnectionController handles the reconnection uniformly (dsh-client-connection/lib/client.js:38-63; the stream opening :94; the backoff parameters :9-11). The mux/host types are in dsh-host-apiproxy/lib/types/api/events.d.ts:44-61 (EventsApi), the frame union is at :66-212.
- **The mux is a "broadcast of everything"**: the server side events.mux establishes a FrameQueue for every connection and then pushes **all the events of all the live sessions to every connection** (dsh-host-apiproxy/lib/index.js:3524-3608, the event forwarding :3556-3575), with no per-session filtering at all; the since resume hook of v1 is not implemented (events.d.ts:50-55: "reconnection = reopen the stream + refetch history"). The host stream is the same (all of it) (:3609-3700).
- The client routes by session: SessionManager.handleMuxEnvelope only hands the frames to the **already instantiated** Sessions (dsh-client-runtime/lib/types/client/sessions/manager.d.ts:226-232; the implementation is at lib/client.js:8294-8354). The frames of a not-yet-instantiated session: only the answerable frames (approval/question/queue) enter the pendingBuffers buffer (client.js:8329-8352), the rest are dropped and rely on the history backfill on open.
- **A Session instance is "instantiated once, resident forever"**:
  - SessionManager.get(id) constructs lazily (client.js:7933-7957), and drop(id) only does this.sessions.delete(sessionId) (client.js:7924-7926, the comment: the host log is the persistent truth, the later get() lazily rebuilds and open() backfills the history).
  - Session.dispose() is an **explicit no-op** ("No-op because session instances remain resident", types/client/sessions/session.d.ts:246-247, client.js:7561-7562).
  - The scope/instance lifetime predicate of SessionRuntime is "**host-listed or current**" (client.js:9211-9215 eligible()); pruneScopes() only cleans up the sessions "not in the list" (client.js:9286-9297), and dropScope() is the full teardown (fiber/dispose + unbindScope + slots.pruneStoreScope + manager.drop, client.js:9305-9310). The list is never collected back to the head (see 2.2), so **every session that has been opened/accessed stays resident forever**.
  - followCurrent() only opens an account for the current one (client.js:9168-9182: "Staging IS the open signal - the window opens only when the session is on stage"), and it **never closes the old window when switching away**: the old Session keeps openState="open", the events/views arrays keep being appended without bound by appendLive (client.js:7631-7643), and only the installWindow of a reopen/resync/gap-repair resets the window back to the 50-message tail page (client.js:7617-7629).
- **This is the main attribution of the memory and the CPU**:
  1. Every "opened" session holds unbounded events+views (session.d.ts:48-51), plus the derived graph of ConversationNodeAssembler, queueMirror, liveBuffer, the pending waiters and the snapshot cache. The window is only reset on open/resync (client.js:7617-7629).
  2. Every event goes scheduleConversation -> Notifier.markDirty/markFrameDirty (client.js:7669-7673) -> at flush time buildSnapshot() folds the **whole** conversation (client.js:7695+, the snapshot carries the nodes) - O(n) per frame, the more events the more expensive (a reasonable explanation of the 114% CPU).
  3. At the manager level every user/message does a recordMutation({kind:"activity"}) (client.js:8297-8301) -> the list snapshot is rebuilt -> the sidebar/useSessions component re-renders, regardless of which session it is.
  4. The list has no upper bound: session.list "v1 returns everything; cursor is a reserved seat, unimplemented" (api/sessions.d.ts:231-236; listVisibleSessionSummaries dsh-host-apiproxy/lib/index.js:2160-2205: live + all the cold sessions, ordered by updatedAt descending).
- The release of the subscriptions ("whether the UI/ws subscriptions are released after the session is unloaded"): they are all **released**. The scope fiber dispose cascades all the actx registration effects (the input shell, the slash controller, the popovers, the plugin store, the listeners) (client.js:9305-9310); the React useSession subscription unsubscribes with the component unmount (the Notifier subscribe returns an unsubscribe function, types/client/sessions/notifier.d.ts:12-16); the connection is a shared SSE with no per-session resources; the manager intentionally keeps the projectionStores (the list titles need them) and the pendingBuffers (the answerable frames) - they are all small (manager.d.ts:45-53,62-66; client.js:7980-7990, client.js:8329-8352).
- There is no page visibility handling at all: the only intervals on the browser side are the 1s clock and the relative time inside the session view, the 1s clock of the jobs popover and the 1s clock of the subagent menu - they all run only while the corresponding component is mounted/open: dsh-client-ui-conversation/lib/client.js:5181,5600, dsh-client-ui-jobs/lib/client.js:129, dsh-client-ui-subagent/lib/client.js:525.

### 1.2 The server side: the live sessions/agents only increase, they are never reclaimed; the on-demand restore already exists

- SessionStore (ctx.sessions) = an in-memory Map + the event publishing hooks (dsh-session/lib/index.js:1584-1888): prepare/enter/announce (:1648-1723), enter returns a detach closure (:1693-1724), on detach it emits session/disposed (:1726-1777), list() returns all the live ones (:1827-1829), get() (:1819-1822). **There is no GC/idle reclamation at all** (a whole-repository search for evict/gc/idleTimeout/expire has no hit).
- AgentRegistry (ctx.agents, dsh-agent/lib/index.js:415+): create/resume returns an AgentHandle; **an agent created through the API has the root ctx as its owner** (:543-548), so its lifetime is the lifetime of the host process, and the registry **has no public method to dispose by id** (there are only two teardown paths: the owner fiber unloading and the factory unloading: :580-585, and the API notes in dsh-agent/types/index.d.ts:141-158 describe AgentHandle.dispose as a complete teardown: stop the loop -> wait for the exit -> unregister -> delete the session -> unwind the scoped world).
- **The agent idle decision already exists**: the phase machine of ReactLoopAgent idle | running | maintenance (dsh-agent-loop/lib/index.js:372-491), get status() (:380-382, maintenance is displayed as idle on the outside), the agent/status event (:384-389, the type is dsh-agent/lib/types/runtime-types.d.ts:38-45), whenIdle() (:460-465), runMaintenance(job) (:412-435, a maintenance job can run while idle without going into running).
- **The timing of the persistence flush (dsh-session-persistence)**:
  - Write-behind for every live session, the default writeBatchMaxDelayMs: 200 (dsh-session-persistence/lib/index.js:786-795; the controller types/write-behind.d.ts:19-61 + the implementation :299-420, including the automaticPaused budget control); session/event -> enqueue (:1155-1157).
  - The explicit flush: session/flush (:1158), the retire of the session dispose (it clears the live state after the drain, :1159-1184), the backend dispose (:1132-1151); the checkpoint policy forces a flush **before the model request / before the top-level tool execution / before each pre-step** (dsh-session-checkpoint-policy/lib/index.js:60-76, fail-closed).
  - The cold read is bounded: the SessionPreparations LRU defaults to 5 (:787).
- **The server side already has an "on-demand restore" semantics (this is the natural wake path of the hibernation)**:
  - ensureSession (dsh-host-apiproxy/lib/index.js:2079-2138): on prompt/create it uses the live one if there is one, ctx.agents.resume if it is persisted, otherwise create; the preset/cwd validation is complete.
  - **Reading the history never restores an agent** (historySourceFor :1991-2003; api/sessions.d.ts:288 "Reading history uses an attached Session or persistence inspection and never resumes or publishes an Agent") - the browsing/searching of a hibernated session costs zero wake-ups.
  - resume goes through announce and therefore emits session/created (dsh-session/lib/index.js:1741-1763) -> the host stream session-added -> the client mergeSummary puts it back on the shelf (client.js:8362-8376).
- **The subagents**: the activation of a continuable sub-session usually stays resident until it is disposed of (dsh-subagent/lib/index.js:646-657,1285+), the disposal goes with the teardown of the parent / stopContinuableDescendants (:1006-1077) - the tree of sub-sessions likewise "only increases" but the disposal path exists completely.

### 1.3 The real gain points of the server-side "load shedding"

1. **Stopping the event flood**: the mux pushes the events of every live session to every connection (dsh-host-apiproxy/lib/index.js:3556-3575). The browser-side "hibernation" only reduces **the client-side processing**, the SSE traffic does not change; the real traffic/serialization gain is on the server side - by no longer keeping the agent live.
2. **Releasing the host memory**: every idle agent holds a complete session log (the Session log+surfaceManager+deriveMessages cache, dsh-session/lib/index.js:1307-1568), the scope registry and the inbox; after the dispose all of it can be reclaimed, and the persistence is still on disk (the events have been flushed and drained, the retire of 1.2 guarantees it).
3. **Reducing the number of live sessions**: the host ctx.sessions.list(), the session/subscribed baseline of the mux (:3527) and the foreach broadcast all drop linearly.

---

## 2. Question 1: the frontend SessionManager/Session lifecycle API

**Conclusion: there is no public close/detach/reap/discard, but the official already has the equivalent internal primitives (drop/dropScope) and a complete "rebuild is restore" mechanism; what is missing is only wiring it to the public interface and handing the policy to the controller.**

| Capability | The public surface (ISessions contract/sessions.d.ts:20-127) | The internal primitive | The evidence |
|---|---|---|---|
| Unloading a session instance | None | SessionManager.drop(id) | manager.d.ts:124-130; client.js:7924-7926 |
| Tearing down the scope/plugin/instance | None | SessionRuntime.dropScope(id, record) | client.js:9305-9310 (fiber.dispose + unbindScope + slots.pruneStoreScope + manager.drop) |
| Proactively reclaiming the idle instances | None (pruneScopes only runs when the list removes an entry) | SessionRuntime.pruneScopes | client.js:9286-9297; the predicate eligible :9212-9215 |
| Closing the window | None (switching away does not close the window) | the installWindow reset (open/resync/gap-repair) | client.js:7617-7629 |
| The session destroying itself | dispose() is a no-op | - | session.d.ts:246-247; client.js:7561-7562 |
| Rebuild (= wake) | Already there: open(id) -> select -> staged -> resolve() (lazy mint) -> get() (lazy construction) -> open() (backfills the 50-message tail page) | All ready-made | client.js:8967-8969, :9168-9182, :9189-9210, :7933-7957, session.d.ts:188-189 |
| The plugins observing the session state | useSessions (the list snapshot), binding(id), sessionOf(ctx), provide(descriptor) | - | contract/sessions.d.ts; service.d.ts:108-146 (SessionBinding/SessionProvideDescriptor) |

**What is released after the unload**:
- The scope fiber (all the plugin effects/listeners of the actx) + the session slot store (slots.pruneStoreScope) -> **released** (client.js:9305-9310).
- The events/views/conversation/pending/liveBuffer/queueMirror of the Session instance -> **released** (they go with the object being GCed).
- The React subscriptions -> unsubscribed when the component unmounts (the Notifier subscribe, notifier.d.ts:12-16); the snapshot is only rebuilt when there is a listener (ensureFresh :26-30).
- The shared SSE connection -> **there is no per-session resource to release** (dsh-client-connection/lib/client.js:94, the single stream).
- What the manager intentionally keeps: the per-session projectionStores (the title/list projection) and the pendingBuffers (the approval/question/queue frames, replayed on the reopen) - small and necessary (manager.d.ts:45-53,62-66; client.js:8329-8352; the replay location: get() :7938-7942).
- **After the drop the frames are no longer routed**: handleMuxEnvelope only does the manager-level handling for a session without an instance (the list activity, the projection, the jobs, the subscribed truncation, :8296-8323), and the events are dropped directly and backfilled from the history - this is the direct evidence that the "hibernation" semantics is already built in.

---

## 3. Question 2: the server-side idle decision and the flush timing, how to shed the load while idle

**Conclusion: the idle decision is complete (phase/status/whenIdle); the persistence is a 200ms write-behind batch plus a forced flush at the model/tool/step boundaries; the load shedding primitives are complete (AgentHandle.dispose + lazy resume); the only gap is the public entry point for "calling it proactively according to a policy", and the linkage that the dispose makes the row disappear on the client side.**

1. **The idle decision**: agent.status (idle|running), the agent/status event, whenIdle() (dsh-agent-loop/lib/index.js:372-491; the types runtime-types.d.ts:38-45,69-97). The maintenance phase is idle on the outside and can be started from idle (:380-382,412-435), so the "idle" criterion of status === 'idle' && no pending in the inbox is the safe one (it avoids freezing a session that has a suspended inbox).
2. **The flush timing**:
   - After an event arrives it is written to disk in batches of **200ms** (writeBatchMaxDelayMs: 200 dsh-session-persistence/lib/index.js:786-795).
   - **The semantically forced checkpoint** (fail-closed): before llm/stream (the model request), before the top-level tools/execute and before agent/pre-step there is a ctx.sessions.flush(session) (dsh-session-checkpoint-policy/lib/index.js:60-76) - that is, before any side effect happens the log is already persisted.
   - The session dispose -> retire: it flushes first and then clears the live state (dsh-session-persistence/lib/index.js:1159-1184) - **this chain guarantees that "a server-side hibernation = power-off safety"**: there is always a drain before the dispose.
   - The host exit -> all the live sessions are flushed (:1132-1151).
3. **The load shedding means** (available/missing at the current stage):
   - Available: AgentHandle.dispose(): cancel(disposed) -> whenIdle() -> scope.dispose() -> detachAgent/detachSession (dsh-agent-loop/lib/index.js:1132-1152) -> session/disposed -> the persistence retire drain -> the host/session-removed frame (dsh-host-apiproxy/lib/index.js:3624-3629).
   - Available (the wake): any prompt -> ensureSession -> ctx.agents.resume (dsh-host-apiproxy/lib/index.js:2098-2102) -> announce -> session/created -> host/session-added -> the client puts it back on the shelf (client.js:8362-8376). The history/search/export paths **do not wake** (:1991-2003; api/sessions.d.ts:288-289).
   - **Gap A (the server API)**: AgentRegistry has no dispose(id) (there are only the owner/factory teardown paths, dsh-agent/lib/index.js:580-627; the objects created through the API belong to the root ctx, :543-548). Something new is needed (for example an abiproxy RPC session.sleep/session.wake, or agents.reap(id) + exposing the handle lifetime).
   - **Gap B (the client linkage)**: dispose -> host/session-removed -> the client **deletes the row from the list** (client.js:8377-8394, an ordinary session that is not of subagent origin goes through remove) until the next resume (the session-added puts it back on the shelf) - the hibernated row flashes away. It needs the client cooperation (recognizing the "removal of a known id" as a hibernation state, or a new host/session-sleeping frame) or accepting the semantics of "the cold session is restored in the list" (after a connection-level session.list re-pull the row comes back naturally: listVisibleSessionSummaries :2170-2175).

---

## 4. Question 3: the feasibility of the dsh-perf plugin - the gaps of the public surface and the interface of this plan

The plugin is written after the model of dsh-doctor/dsh-remote-web-ui (the client entry of @linxin666/dsh-doctor is src/client/index.ts, and harness-send.ts:53-88 shows how a plugin takes a list snapshot through ctx.sessions (ISessions), takes a session surface through binding(id) and sends through session.prompt; ctx.on('connection/reset') :116 observes the connection generation). **What a plugin can do in the current state**:

| Capability | Available in the plugin? | The explanation |
|---|---|---|
| Observing the list/current/running/waiting-for-interaction | Available: ctx.sessions.list (contract/sessions.d.ts:20-24) | The sorting, the LRU candidates and the badges are all possible |
| Observing the connection state | Available: ctx.on('connection/reset') | The reconnection fallback |
| Manually hibernating a session instance | Internal only: (ctx.sessions as any).dropScope(id, record) needs a record; the manager is private | TS private is reachable at runtime but it couples to the internal implementation (the version drift risk) |
| Waking | Semantically automatic: sessions.open(id) (:35) -> the existing staged/resolve/get/open chain | No new code needed |
| Preventing a session from being hibernated | open(id) keeps it resident (the current one always has the highest priority) | - |
| The server-side load shedding | A new host API is needed (gap A) | The host half of the plugin can read the status with ctx.agents.get(id), but there is no dispose entry point |

So the recommended minimally invasive path is: **a small upstream patch (client-runtime + an optional apiproxy) + the plugin owns the policy**. The upstream change surface:

1. ISessions gains sleep(id) / touch(id) (or setResident(ids)), and SessionRuntime implements it: it refines the "resident predicate" from eligible() (listed||current, client.js:9212-9215) into current || pinned || the LRU resident set, sleep is dropScope (reusing :9305-9310) and wake is the implicit resolve() (already there). The rows, the projections, the pending frames, the jobs and the pendingInteractions all live at the manager level and are unaffected.
2. The debounce/wake guard (anti-thrash) lives on the runtime side (minSleepDurationMs, the current one and the "in the process of opening" are excluded).

The existing source already guarantees every correctness after the sleep (these are the acceptance criteria):
- get() replays the pendingBuffers when it rebuilds (client.js:7938-7942) and the session/subscribed projection is truncated (:8313-8323);
- after the rebuild open() pulls the tail page + the projections block + stitches the liveBuffer (session.d.ts:188-189, client.js:7580-7609,7617-7628);
- the answerable frames keep being buffered while it is not instantiated (client.js:8329-8352) and the manager-level pendingInteractions light up the sidebar (:8324-8327);
- the reconnection only resyncs the **resident** instances (client.js:8447-8454) - the hibernated ones are not pulled for nothing.

---

## 5. The three candidate plans (minimally invasive)

### Plan A - the client-side LRU "soft hibernation" (minimally invasive, the recommended core)

**The mechanism**: the dsh-perf client plugin maintains a "resident set" (by default = the current one + the pinned ones + the N most recent idle sessions by LRU); the idle sessions beyond the threshold call sleep(id) (once the upstream exposes it) -> dropScope; the rows, the titles, the running dots, the waiting-for-interaction and the jobs are all kept (they are at the manager level). The wake = the user open(id), which goes 100% through the existing path (lazy rebuild + tail page backfill), with no extra state machine at all.

- The purely browser-side gain: the events/views/conversation/snapshot/scope/plugin storage of every hibernated session is released; the hot path of append+buildSnapshot per event of that session stops (compare the CPU attribution of 1.1).
- The server side is untouched; the other tabs/windows are unaffected (each tab has its own instance state).
- The cost: one tail page pull plus one rebuild on the wake (millisecond level); the SSE traffic does not decrease (the events are still on the stream, they are just dropped by the routing or handled at the manager level - but the list activity update of every user message is still there, which is correct: the sidebar has to be fresh).
- The upstream change: only that small interface of client-runtime (section 4). The plugin can implement everything: the policy, the parameters, the badges, the menu, the metrics and the visibility linkage (L1).

### Plan B - the server-side agent idle "real load shedding"

**The mechanism**: the host-side plugin (or a new abiproxy RPC) calls AgentHandle.dispose() after agent/status -> idle and the timeout; whenIdle guarantees that a running turn is not torn down; retire guarantees the flush drain before it goes to disk; the wake = the next prompt (ensureSession is ready-made); the history/search costs zero wake-ups (ready-made).
- The gain: the host memory (log+surface+scope) and the mux broadcast/serialization drop linearly; **this is the only plan that reduces the server-side CPU/memory and the SSE traffic**.
- The upstream change: gap A (the public entry point for a dispose by id) + gap B (the client's "hibernation intent" for session-removed: keep the row/the badge, or a new frame host/session-sleeping; otherwise the row flashes away and comes back). The parameters: reapIdleAfterMs, maxLiveAgents, the protection of running/pendingInbox/the existence of the parent agent (a subagent cannot exist independently of its parent).

### Plan C - the layered freeze (recommended)

L1 (the page visibility) -> L2 (the session-level LRU, that is A) -> L3 (the server-side agent idle reclamation, that is B). The visibility is the trigger, the LRU is the regular policy and the server side is the fallback (only enabled when the host is the constraint, off by default or with a very large threshold). L2 is the default behavior (out of the box, a zero-risk window) and L3 is an optional enhancement (it needs the two upstream patches of the gaps A/B plus a gradual rollout parameter).

---

## 6. The recommended plan

**The layered implementation order of C (each layer can go live on its own)**:

1. **The first step (a pure plugin can start first, zero upstream)**: the dsh-perf client plugin monitors and visualizes - collecting the items that are "available in the plugin" of section 4: the idle duration of every session, the number of resident instances, the length of the events, the time per frame, the size of the list and the event throughput; it provides a "hibernate/resident" menu and the badges (the state data does not depend on the upstream). This layer completes the "performance proof" and the "policy smoke test" at the same time.
2. **The second step (the upstream micro-patch A, the only mandatory change)**: ISessions.sleep(id)/touch(id) + the refinement of the resident predicate. About 30-50 lines; the behavior is completely isomorphic to the existing pruneScopes/dropScope, so the risk is low. Afterwards plan A takes effect in full (the default parameters: idleThresholdMs=10min, maxResident=8, minSleepMs=30s debounce, current+running+pendingInteraction always resident, autoSleepOnHidden=true, see section 9).
3. **The third step (the optional upstream patch B)**: the server-side session.sleep (host) or agents.reap(id) + the client-side hibernation row linkage; off by default, the parameters reapIdleAfterMs (for example 2h), maxLiveAgents (for example 16).

**Why a pure B is not recommended**: the flicker of the row disappearing and coming back + the agent rebuild on every wake (the preset mounting, the context replay) has a perceptible latency; B alone does not help directly with the "1.2GB page" phenomenon (that is the browser process). **Why "only tuning the browser throttling" is not recommended**: Chrome only throttles the timer/rAF, the SSE processing and the microtask flush still run at full speed, which treats the symptom and not the cause.

---

## 7. The interaction with the official pagination window (50 messages)

PAGE_MESSAGES = 50 (session.d.ts:11; open() pulls {maxMessages: 50} client.js:7585; the server-side historyPage page boundary is aligned to the whole message by the append origin, api/sessions.d.ts:273-286). The interaction of the hibernation with this window is **self-consistent by design**; it is verified item by item:

| The concern | The mechanism | The evidence |
|---|---|---|
| Does the hibernation lose events? | The events are an append-only log (Session.append, dsh-session/lib/index.js:1444-1484); when the client is not instantiated the event frames are dropped by the routing (client.js:8329-8352) and the reopen is backfilled by the tail page | No loss: the log is the truth (manager.d.ts:128-130) |
| The window reset | installWindow replaces it with the newest tail (50 messages + hasMore + the projections baseline block), baseSeq/hasMore are recomputed | client.js:7617-7629; api/sessions.d.ts:282-298 |
| The events that arrive concurrently with the wake | They go into the liveBuffer during the open/repair and are stitched by seq after the installation (the only dedup key) | client.js:7580-7609,7617-7628,7649-7668 |
| A gap inside the stream | A seq jump (event.seq > tailSeq+1) -> repairGap (re-pull the tail page) or, after the open, subscribedLastSeq > tailSeq triggers a second pull | client.js:7593-7598,7657-7665,7677-7690 |
| The unfinished streaming reply (partial) | The tail page carries the in-flight partial (the messages whose chunks were sent but not finalized), so it is visible on the wake | api/sessions.d.ts:276-282 |
| The queue (the work that is not in the log) | The session/queue full snapshot frame: without an instance the manager buffers it (a single slot, last-wins) and the reopen get() replays it; session/subscribed also triggers the queueMirror.reset and the cleanup of the jobs baseline | client.js:8313-8322,8329-8352,7938-7942; dsh-host-apiproxy/lib/index.js:3537-3544 |
| The projection (the title and such) | The tail block seeds it + the session/projection frames with higher-seq-wins; the subscribed truncates the old values by lastSeq | client.js:8313-8316; api/sessions.d.ts:70-84 |
| The approvals/questions | The answerable frames: the manager-level pendingBuffers+pendingInteractions make the hibernated session still "discoverable and answerable" (the sidebar light); the resolve frames are pruned by key | client.js:8324-8352; events.d.ts:72-96 |
| The loadOlder paging | After the wake the window is rebuilt from the newest tail and loadOlder pages forward by beforeSeq (the server-side page boundary is aligned to the whole message), with no duplicates/gaps | session.d.ts:190-191; api/sessions.d.ts:290-298 |
| The contradiction between the window and the LRU? | The sleep is precisely about throwing the window away (the biggest part of the memory); the wake cost = 1 tail request. If an "instant open" experience is needed, wakePrefetch is optional (open in advance on the preselect/hover) | An optional parameter, not the default |
| The refresh of the session list | session.list only refreshes on a connection generation change (refreshList client.js:8071-8124 is triggered by handleConnected :8447-8453); the hibernation does not affect it; after a reconnection the rows are restored from the cold summaries | dsh-host-apiproxy/lib/index.js:2160-2205 |

**The only interaction that has to be confirmed with the "official 50-message window"**: during plan B (the server-side dispose) the events stop being pushed (the agent is dead) and the window is naturally complete; during plan A the events keep being broadcast but the client drops them - so the SSE still carries the bytes of all the live sessions (on the wake those events are all in the tail); it has no effect on the "page memory" and a small waste on the "network" - which is exactly what L3 is there to solve.

---

## 8. The risks and the countermeasures

| The risk | The impact | The countermeasure |
|---|---|---|
| Losing messages / an inconsistent state | The log is the truth, the events are never lost; the risk concentrates on the **transient** parts (partial, queue, projection, approval) | They are all covered by the existing mechanisms (the table of section 7); the acceptance has to cover "an approval/a question while hibernated and then the wake" and "the user prompts that session from the doctor plugin while it is hibernated" (binding() implicitly rebuilds the instance, harness-send.ts:78-80 is a ready-made path) |
| An incorrect interaction with the 50-message window | The window after the wake is wrong or has gaps | installWindow+the liveBuffer stitching+repairGap+the second pull by subscribedLastSeq (section 7) |
| The LRU freezes a running session | The user does not see the work in progress | The current one always stays resident; the running ones, the pendingInteraction ones, the ones with live jobs and the ones with an open catalog do not take part in the eviction; the subagents of a running parent agent are not evicted either |
| Not enough debounce (a fast switching causes a rebuild storm) | Frequent wakes, a flickering UI | minSleepDurationMs (a session that just woke does not go to sleep again for 30s); the wake goes through the dedup: open is idempotent (session.d.ts:188-189) |
| Multiple tabs / multiple windows | Each tab has its own instance state and they do not interfere; a server-side sleep affects the whole system | L3 is off by default and sets maxLiveAgents; the client side has a separate policy per tab, which is documented |
| The interaction with the server-side subagent tree | The sub-sessions are owned by the parent (dsh-subagent), the parent alive means the child alive; the client rows are kept with origin: subagent | The eviction skips the descendants that have a living parent agent; host/session-removed only sets running=false for the subagent rows and does not remove them (client.js:8377-8394) - the row of a sub-session disposed on the server side does not disappear, so the risk surface is smaller than for an ordinary session |
| The hibernation during a reconnection (resync) | handleConnected only resyncs the resident instances (client.js:8447-8454), a hibernated instance has no window to resync; the next open goes through the complete tail page | It is naturally avoided; the acceptance includes the "disconnect + reconnect while hibernated" case |
| The distortion of the memory measurement | The peak fluctuates a lot | Use performance.memory (Chrome) plus the task manager heap snapshot for an A/B; use "the length of the events array of every session x N" as the deterministic proxy metric |
| The upstream patch is rejected / the version drifts | The plugin falls back | The metrics/visualization layer of plan A (the first step) is completely independent and deliverable; when the sleep is missing the policy automatically degrades to "display only" |

---

## 9. The parameter design (the Config of the dsh-perf plugin)

| The parameter | The default | The semantics |
|---|---|---|
| sessionIdleThresholdMs | 600000 (10min) | The idle time of the LRU decision (since the last activity/the open) |
| maxResidentSessions | 8 | The upper bound of the resident instances (the current one is not counted) |
| minSleepDurationMs | 30000 | The debounce: the minimum resident time after the wake |
| autoSleepOnHidden | true | L1: one immediate LRU pass when the page is hidden (except for the current one) |
| pinSessionIds | [] | The permanent resident whitelist |
| excludeRunning | true | The running ones / the ones with a pendingInteraction / the ones with live jobs / the ones with an open catalog are not evicted |
| wakePrefetch | false | Open in advance on the preselect/hover (the cost = one tail pull) |
| serverReap | false (off by default) | L3: enable the server-side idle agent reclamation |
| serverReapIdleAfterMs | 7200000 (2h) | The L3 idle threshold |
| maxLiveAgents | 16 | The upper bound of the live agents of the L3 host (the oldest idle one is reclaimed beyond it) |

---

## 10. The acceptance criteria

**A. The functionality (every item corresponds to an executable case)**
1. A resident session is idle beyond the threshold: the JS heap (performance.memory) + the length of the events of that session drop; the sidebar row, the title, the running dot and the updatedAt are all kept; a "hibernated" badge appears (at the plugin layer).
2. A sibling session is active during the hibernation: the page CPU does not grow with the events of that session (compare: while resident every event appends + builds the snapshot).
3. Selecting a hibernated session -> the tail page is correct: the last message, the partial, the queue and the title (the projection) are consistent; there are no duplicates and no gaps; paging loadOlder all the way down has no misordering.
4. While hibernated (a) an approval/question arrives (the sidebar lights up, it is answerable); (b) another plugin (such as the doctor harness) prompts that session successfully; (c) the user renames/archives the session from the sidebar successfully (the implicit rebuild path of binding, dsh-client-ui-workspace/lib/client.js:2396-2398).
5. Switching quickly back and forth between 5 sessions: no flicker, no duplicate pulls (observe the api.events.mux and the session.history network panels), the minSleepDurationMs debounce takes effect.
6. The page is hidden: after 5s hidden the maxResident=8 takes effect, all the non-pinned and non-current idle sessions are frozen; the interaction works normally after the visibility is restored.
7. The reconnection: the SSE is disconnected while hibernated -> reconnect -> the list/the work are normal -> the window is correct after the wake.

**B. The correctness of the policy**
8. current/running/pendingInteraction/pinned never go to sleep; a subagent never goes to sleep while its parent agent is running.
9. The size of the resident set is always <= maxResidentSessions(+1 current); the evicted ones follow the LRU (updatedAt/the most recent open time).

**C. The server side (L3, if it is enabled)**
10. The reap only affects the sessions with agent.status==='idle' and no pending; it never triggers during a turn; the retire drains before the dispose (after the host restarts the log is complete, with no torn tail - dsh-session-persistence/lib/index.js:1159-1184 and the commitRepair logic).
11. The reclaimed session: the history/search is available with zero wake-ups (the Net panel shows no trace of an agent resume); after a message is sent the agent is restored and the preset/model/inbox are the same as before the reclamation (the preset/cwd validation of ensureSession dsh-host-apiproxy/lib/index.js:2085-2102).
12. The row linkage: the client row does not flash away (or it appears with the "cold session" semantics by design).

**D. The performance comparison (as a go-live gate, not a guess)**
13. An A/B with the same load: N=20 sessions (1 active, 19 idle), the peak JS heap of the page and the average frame CPU over 10s drop in both "all resident" and "plan C" (record the data, for example heap -60%, the event processing CPU -80%); the peak SSE bandwidth drops after L3 is enabled (linearly with the number of live agents).

---

## 11. The appendix: the index of the key evidence (file + line)

### The browser side (@deepseek-ai/dsh-client-runtime)
- lib/types/client/sessions/manager.d.ts:40 SessionManager; :124-130 drop (the lazy rebuild comment); :226-232 the frames only route to the instantiated sessions; :45-66 the pendingBuffers/projectionStores are intentionally kept.
- lib/client.js:7924-7926 drop; :7933-7957 the lazy construction of get + the buffer replay; :8294-8354 handleMuxEnvelope; :8313-8323 the subscribed truncation/the buffer cleanup; :8377-8394 session-removed (the row of an ordinary session is removed/the subagent only changes its state); :8434-8454 the disconnect/connection handling (the resync only covers the resident instances).
- lib/types/client/sessions/session.d.ts:11 PAGE_MESSAGES=50; :42; :188-191 open/loadOlder; :246-247 dispose is a no-op; :273-278 the assembler scheduling.
- lib/client.js:7156-7173 the Session ctor; :7461-7498 the frame dispatch; :7580-7609 doOpen (including the second pull by subscribedLastSeq); :7617-7629 installWindow; :7631-7643 appendLive (unbounded); :7649-7668 acceptLiveEvent; :7677-7690 repairGap; :7695+ buildSnapshot (folds the whole tree).
- lib/types/client/sessions/notifier.d.ts:2-30 the batched notification primitives; lib/types/client/sessions/conversation.d.ts, conversation-assembler.d.ts.
- lib/types/client/contract/sessions.d.ts:20-127 ISessions (no sleep/close); contract/session.d.ts:26-96 ISession/SessionFace (the behavioral surface); sessions/service.d.ts:108-146 SessionBinding/ProvideDescriptor.
- lib/client.js:8850-8949 SessionRuntime; :8967-8969 open; :9168-9182 followCurrent (the open signal = the stage); :9189-9215 resolve/eligible; :9286-9310 pruneScopes/dropScope; :10488-10532 the runtime wiring (the single stream sink).
- lib/types/client/workspace/... Rows.d.ts/tree.d.ts (the rows only consume the list snapshot: tree.d.ts:12-26). dsh-client-ui-workspace/lib/client.js:2390-2398 (the binding only happens on open/rename).

### The transport
- dsh-client-connection/lib/client.js:9-11,38-63,77-98 (the single mux+host stream, the backoff, the pump); :130 stream/error the broken stream.
- dsh-host-apiproxy/lib/types/api/events.d.ts:44-61 (the two streams of EventsApi), :50-55 (since is not implemented), :66-212 (MuxFrame/HostFrame).
- dsh-host-apiproxy/lib/index.js:4895 (the /api/events.mux SSE route).

### The server side
- dsh-session/lib/index.js:1307-1568 Session (the log/surface/deriveMessages cache); :1444-1484 append; :1584-1888 SessionStore; :1648-1723 prepare/enter (the detach closure); :1726-1777 detach/announce/disposed; :1791-1808 the flush entry point; :1820-1829 get/list.
- dsh-agent/lib/index.js:415+ AgentRegistry (:543-548 create has the root ctx as the owner; :580-627 register/enter); lib/types/index.d.ts:141-158 the AgentHandle.dispose semantics; lib/types/runtime-types.d.ts:38-45 AgentStatus; :146-172 the agent/created|disposed|status events.
- dsh-agent-loop/lib/index.js:372-491 the phase machine (status/whenIdle/runMaintenance); :1132-1152 the dispose chain; :1180-1194 publish (enter/announce); :1240-1283 createAgent/resume; :1027-1051 the configuration-driven resident agents.
- dsh-host-apiproxy/lib/index.js:3524-3608 the mux broadcast of everything (:3527 the baseline, :3556-3575 the session/event push, :3604-3607 the cleanup); :3609-3700 the host stream; :2396-2398 session.list; :2160-2205 the full summary (no upper bound); :2079-2138 ensureSession; :1991-2046 the history (the detached read, zero wake-ups); :3624-3629 disposed->session-removed.
- dsh-host-apiproxy/lib/types/api/sessions.d.ts:231-236 (the list has no pagination); :273-289 (the history page boundary/partial/projections/zero wake-ups).
- dsh-session-persistence/lib/index.js:786-795 (the 200ms batch + the LRU 5); :1132-1163 the installation of the write path; :1159-1184 retire (the dispose drain); :1303-1313 flush; lib/types/write-behind.d.ts:19-61.
- dsh-session-checkpoint-policy/lib/index.js:60-76 (the flush at the model/tool/step boundaries, fail-closed).

### The plugin example
- @linxin666/dsh-doctor/src/client/harness-send.ts:53-88 (the list/binding/prompt through ctx.sessions: ISessions); src/client/index.ts:116 (ctx.on('connection/reset')); src/client/doctor-controller.ts:186-210 (the observable store pattern).
- @linxin666/dsh-remote-web-ui/src/client/remote-channel.ts (the browser-side injection/the patch-style plugin technique, it can serve as a reference but it is not used in this plan).

*(This document is the research conclusion; the interface shapes of sections 5-9 are all suggestions, and the upstream maintainer's confirmation is the final word.)*
