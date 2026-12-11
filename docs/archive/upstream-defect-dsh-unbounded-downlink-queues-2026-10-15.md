# Upstream Defect Report: Three Unbounded Downlink Queues in the DSH Host

This document is a defect report and reference patch material that can be submitted directly to the DSH upstream; it covers two unbounded downlink queues of `@deepseek-ai/dsh-api-session-controller` and one of `@deepseek-ai/dsh-api-gateway`.

The upstream maintainer needs no additional background to reproduce, locate and apply the patch of section 5 following this document.

## English summary

Three host-side downlink queues in DeepSeek Harness 0.2.0-rc.2 are unbounded by construction: `ControlQueue.buffer` (one per connected client), the `buffered` deque inside `SessionControlController.follow()` (one per open session), and `RemoteEventQueue.frames` (one per connected remote-event client). All three append frames synchronously from event-bus listeners and drain through yield-driven async generators, so queueing happens strictly before any socket write and socket-level backpressure cannot bound them. Because one physical WebSocket carries every logical stream, a slow or stalled consumer grows host memory without limit while the transport looks healthy. The same repository already ships two bounded counterparts — `UplinkInbox` (`streamInboxBytes`, default 262144) and `TerminalFollower` (`maxBufferedBytes`, default 2097152) — so the fix is to apply the existing overflow-fail pattern to the three downlink queues and expose matching configuration fields. Sections 2 to 4 give the mechanism, trigger list and a reproducible measurement recipe; section 5 gives the patches; section 6 the configuration; section 7 the acceptance criteria.

## 1. The tested versions and the source of the evidence

The tested versions: `@deepseek-ai/dsh-api-session-controller@0.2.0-rc.2`, `@deepseek-ai/dsh-api-gateway@0.2.0-rc.2`, `@deepseek-ai/dsh-api-terminal-controller@0.2.0-rc.2`, `@deepseek-ai/dsh-deque@0.2.0-rc.2`.

The read locations: the `dsh/node_modules/@deepseek-ai/<package name>/lib/...` inside `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar`, and the desktop profile `~/.dsh/profiles/desktop` (the bundles are `@deepseek-ai/dsh-base` and `@deepseek-ai/dsh-web-app`).

The line number convention: every `file:line` in this document points at the **built `lib/*.js` artifact** (the rolldown bundle output). The `lib/types/*.js` of these packages is the unpacked form of the same logic, logically identical but with different line numbers; the line numbers of the upstream source repository differ as well. When locating the code, use the identifier strings given in section 8 to search, and do not rely on the line numbers.

## 2. The symptom and the mechanism

### 2.1 Why the socket-level backpressure cannot save it

The enqueue action of all three queues happens **in the event bus listeners, synchronously with the business events**, while the consumption action happens at the `yield` of an async generator. Therefore the frames enter the queue **strictly before any socket write**, and the writable state of the socket, the `drain` event and the kernel send buffer have no constraining power over the queue length; they are only effective for the part that has been dequeued but not yet put on the wire.

More importantly, one physical WebSocket carries all the logical streams. The wording on the client side is at `dsh-api-gateway/lib/client.js:322`:

```js
 * Keep one physical WebSocket and share it among independently cancellable
```

The corresponding implementation is `const socket = new WebSocket(remoteStreamUrl());` at `dsh-api-gateway/lib/client.js:508` and `if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve(this.socket);` at `:556`; the mux path constant `/api/remote.mux` is defined at `dsh-api-gateway/lib/types/stream-protocol.js:4`.

There are two consequences: first, the number of TCP connections **does not reflect** the number of logical streams (`lsof` does not show the followers), so "the connection is healthy" and "the queue is healthy" are two different things; second, when any single logical stream on the same socket slows down, the host accumulates memory for that one stream alone, while the socket itself is still ESTABLISHED.

### 2.2 Defect one: `ControlQueue.buffer`, one per connected client

`dsh-api-session-controller/lib/index.js:1190`:

```js
var ControlQueue = class {
	buffer = new Deque();
	wake;
	done = false;
	push(frame) {
		if (this.done) return;
		this.buffer.pushBack(frame);
		const wake = this.wake;
		this.wake = void 0;
		wake?.();
	}
```

`push` has no byte budget, no item cap and no overflow handling. The producer is at `dsh-api-session-controller/lib/index.js:1186`, driven by a global projection change:

```js
	broadcast(frame) {
		for (const stream of this.streams) stream.push(frame);
```

The caller of `broadcast` is `ctx.sessionProjections.onChanged(...)` (the same file, `:1137`), that is, a projection change of any session pushes a frame into the queue of every connected client, regardless of whether the client is pulling. The lifecycle is `:1156` `async *control(signal)`, `:1159` `this.streams.add(queue)`, `:1167` `this.streams.delete(queue)`; the cleanup itself is correct, so the shape is not "not released on disconnect" but "after connecting, not pulling or pulling slowly".

### 2.3 Defect two: the `buffered` of `follow()`, one per open session

`async *follow(request, signal)` at `dsh-api-session-controller/lib/index.js:1445` creates the queue at `:1449` and enqueues synchronously in two global listeners:

```js
	const disposeEvent = this.ctx.on("session/event", (session, event) => {
		if (session.id !== target) return;
		buffered.pushBack({
			type: "event",
			event
		});
		notify();
	}, { global: true });
	...
	const disposeAssistantStream = request.assistantStream !== true ? void 0 : this.ctx.on("agent/assistant-stream", ({ agent, frame }) => {
		if (agent.session.id !== target) return;
		buffered.pushBack({
			type: "assistant-stream",
			frame: wireAssistantStreamFrame(frame, cursorBeforeNext(agent.session.seq)),
			ordinal: ++assistantStreamOrdinal
		});
		notify();
	}, { global: true });
```

The consumption side is at `:1531`:

```js
				while (!follower.closed && !signal.aborted) {
					const item = buffered.popFront();
					if (item === void 0) {
						await new Promise((resolve) => {
							wake = resolve;
						});
						continue;
					}
```

`agent/assistant-stream` is a dense frame-by-chunk stream, and it is the main amplifier of this defect. In addition, `wireAssistantStreamFrame` creates a **new object for every follower** (`{...frame, chunk: frame.chunk}`), and the outer wrapper object is new as well, so N followers mean N times the object allocation.

The cleanup is at `:1559` `this.closeFollowers.delete(close)` and the adjacent disposer; the normal path is likewise correct.

### 2.4 Defect three: `RemoteEventQueue.frames`, one per connected remote-event client

`dsh-api-gateway/lib/index.js:1180`:

```js
/** Pull-driven queue owned by one connected Client event generation. */
var RemoteEventQueue = class {
	frames = new Deque();
	waiter;
	closed = false;
	push(frame) {
		if (this.closed) return;
		this.frames.pushBack(frame);
		this.waiter?.();
	}
```

Its fan-out surface is the widest: `broadcastRemoteEvent` at `:853` pushes a frame to every connected client.

```js
		for (const client of this.remoteEventClients.values()) client.queue.push(wire);
```

One queue per client is created at `:818` (`queue: new RemoteEventQueue(),`), and `:906` and `:947` also enqueue (the pending frames and the cancellation frames).

### 2.5 `Deque` itself provides no cap

The whole public surface of `dsh-deque/lib/index.js` is `get size()` (`:18`), `pushBack` (`:25`), `pushFront`, `popFront` (`:47`), `clear` (`:58`); the constructor takes no argument, there is no capacity parameter and no cap method. The README of that package explicitly leaves the capacity responsibility to the caller: `each consumer still owns wake-up, failure, cancellation, capacity, and overload behavior`. There are 6 occurrences of `new Deque()` in the full runtime, only the two listed in section 5 pass a cap, and the remaining three are the three defects of this document.

## 3. The list of the trigger conditions

Each of the following conditions is independently enough to make the corresponding queue grow without bound, and they accumulate faster when combined.

1. A long generation is in progress: `agent/assistant-stream` emits chunk by chunk, and the `buffered` of `follow()` is proportional to the production rate.
2. `assistantStream` is a **client** request parameter and the server default is off, but the client library **always passes true**, so the default off is effectively void. `dsh-api-session-controller/lib/client.js:427-433`:

```js
			async *follow(request, signal) {
				let assistantRevision;
				for await (const frame of this.remote.session.follow({
					address: this.address,
					assistantStream: true,
					...this.repairRequest(request)
				}, signal)) {
```

The switch decision on the server side is `request.assistantStream !== true ? void 0 : ...` at `dsh-api-session-controller/lib/index.js:1481`; the contract declaration is at `lib/typert.host.js:2146`:

```
readonly assistantStream?: true;
```

3. The consumer pulls slower than the production, any one of which is enough: the renderer process is suspended by the kernel (under memory pressure macOS does a Mach task hold on a process with the suspend policy); the browser tab goes to the background and gets throttled; the remote device has insufficient bandwidth over the tunnel link; the client crashes and the socket is not closed in time.
4. One client opens multiple sessions: `follow` is **one per session**, so the number of queues grows linearly with the number of open sessions.
5. A projection change of any session hits `ControlQueue` (defect one), and the more frequent the projection updates (for example the statistics/outline projections that keep changing during the streaming), the more often it is triggered.

## 4. The quantitative basis and the actual measurement

### 4.1 The measurement method (reproducible, no code change needed)

DSH persists the raw form of every assistant chunk streaming frame into the session log, so the frame size and the frame rate can be **measured from disk** with no estimation. The session log is a zstd-compressed JSONL, and the `data.stream` array of the `assistant/message` events keeps the per-frame records: `time0` is the millisecond timestamp of the start of that segment, `dt` is the per-frame millisecond delta, and `texts` (the text/reasoning) or `args` (the tool call arguments) is the per-frame payload. Therefore:

- the number of frames = the sum of the smaller of `dt.length` and `texts|args.length` over all the records;
- the time of each frame = `time0 + the accumulated dt`;
- the size of a frame = `Buffer.byteLength(texts[i], 'utf8')`.

A single command reproduces it (replace `<session>` with any local session directory):

```sh
zstd -dc ~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd | node measure.mjs
```

Here `measure.mjs` iterates over the `assistant/message` events, accumulates the three values above and takes the peak over the one-second buckets.

### 4.2 The measurement result on this machine (a single session, `dsh-trading-bot`, an 18.4 MB log)

- The total number of the assistant streaming frames: 2,392,166; of which the control frames (block-start/block-end) are 17,180.
- Per channel: `reasoning-chunks` 850,133 frames (a mean of 3.9 B, a max of 28 B); `tool-call-chunks` 1,361,446 frames (a mean of 3.5 B, a max of 34 B); `text-chunks` 180,587 frames (a mean of 3.6 B, a max of 43 B).
- The total payload is 17.4 MiB; the per-frame payload is a mean of 7.6 B / a median of 3 B / p95 of 8 B / p99 of 12 B / a max of 20408 B.
- The frame rate: there are frames in 13,181 seconds, a mean of 182.8 frames/second; the peak of a single second is **734 frames**.
- The peak of the payload rate: 23,970 B/second.
- The unit check of `dt`: the sum of all the `dt` is 8,968,364, the same order of magnitude as the time span of 10,987,486 measured from the per-block control frames (a ratio of 0.82), which confirms that `dt` is in milliseconds.

### 4.3 The resulting order of magnitude of the queue growth

The measured payload has a median of only 3 B, so the queueing cost is dominated by the **JS object overhead** and not by the payload: each frame produces at least the outer wrapper object `{type, frame, ordinal}`, the new frame object created by `wireAssistantStreamFrame` and one slot of the Deque per follower, roughly 80 to 120 B in total (the shared `chunk` object is not counted twice).

The growth rate of a single stalled follower is therefore about: 15 to 22 KB/s at the mean rate (about 55 to 80 MB/hour), 60 to 90 KB/s at the peak rate (about 200 to 320 MB/hour), and it stacks linearly with the number of followers and the number of open sessions.

**An honest statement about the magnitude**: the assistant frame traffic measured from the local log is **not enough on its own to explain** the observed 45.47 GB (it would need a sustained growth of about 8.4 MB/s for 1.5 hours, two orders of magnitude above the measured mean). Therefore the claim of this document is: these three queues are **structurally unbounded and have no configuration knob, which makes them defects that must be fixed**; under the local data they account for a magnitude of hundreds of MB; the cause of the 45.47 GB event still has to be investigated together with the other paths (for example several stalled followers coexisting at the same moment, an abnormally large `argumentsDelta`, or the transient accumulation before the queue generation rotates caused by the client reconnecting repeatedly). The configuration items of section 6 and the acceptance criteria of section 7 still hold for the upstream and do not depend on the 45.47 GB number.

### 4.4 The verification on an isolated instance

An independent DSH_HOME has to be used; do not touch the running instance:

```sh
DSH_HOME=/tmp/dsh-queue-repro dsh web --port 0
```

Then open the GUI in another terminal, start a long generation and let the consumer stop pulling (switch the tab to the background, or put pressure on the browser process so that it gets throttled), and sample the RSS of the host process every 10 seconds during that time:

```sh
while :; do ps -o rss= -p $(pgrep -f dsh-desktop-host) ; sleep 10; done
```

The verdict: if the RSS **rises monotonically with the progress of the generation and does not fall back** and only drops after the generation ends, the queue accumulation is confirmed; if it is always a sawtooth whose upper edge does not rise, the consumer of that path is fast enough and this defect was not triggered.

To measure the queue length directly instead of guessing, attach `node --inspect` to the isolated instance, set breakpoints at the three places `buffered.pushBack`, `ControlQueue.push` and `RemoteEventQueue.push` and read `size`, or add one counter line at each of those three places (the isolated instance only, the released artifacts are not changed).

## 5. The reference patches

### 5.1 The copy source: the two bounded patterns that already exist in the same repository

Pattern one, the overflow decision of the `UplinkInbox` starting at `dsh-api-gateway/lib/index.js:411` (`:438`):

```js
		if (this.bytes + frameBytes > this.maxBytes) {
			this.violate(new RemoteError("gateway/uplink-overflow", `api gateway: Remote stream uplink exceeded ${String(this.maxBytes)} buffered bytes`, { endpoint: this.endpoint }));
			return;
		}
```

Its cap comes from the configuration `streamInboxBytes` (`dsh-api-gateway/lib/index.js:598`), the constant `DEFAULT_STREAM_INBOX_BYTES = 262_144` is at `dsh-api-gateway/lib/types/index.js:18`, and it is constructed per logical stream at `dsh-api-gateway/lib/types/stream-server.js:171`.

Pattern two, the overflow decision of `TerminalFollower.push` starting at `dsh-api-terminal-controller/lib/index.js:88` (`:91`):

```js
		const bytes = Buffer.byteLength(JSON.stringify(frame), "utf8");
		if (this.bytes + bytes > this.maxBytes) {
			this.failure = /* @__PURE__ */ new Error("Terminal output consumer exceeded its buffer; reconnect to recover the current screen");
			this.close();
			return;
		}
```

Its cap comes from `maxBufferedBytes: z.number().step(1).min(1024).default(2 * 1024 * 1024)` (the same file, `:751`), instantiated at `:370`.

Note that the metering of pattern two is `Buffer.byteLength(JSON.stringify(frame), "utf8")`, that is, it meters the "wire frame bytes" and not the "payload bytes". The three patches of this document keep that convention, because it is monotonically related to the memory usage and it is consistent with the existing implementation.

### 5.2 Patch A: `ControlQueue` (`dsh-api-session-controller`)

It is recommended to change the construction point at `dsh-api-session-controller/lib/index.js:1158` to pass the cap, `const queue = new ControlQueue(this.config.controlBufferBytes);`, and to change the class body to:

```js
var ControlQueue = class {
	buffer = new Deque();
	bytes = 0;
	overflowed = false;
	wake;
	done = false;
	constructor(maxBytes) {
		this.maxBytes = maxBytes;
	}
	/**
	* Once the byte budget is exceeded this generation ends: after the client
	* reconnects it fetches the complete baseline again, so the projection
	* state never stays in an intermediate state.
	*/
	push(frame) {
		if (this.done) return;
		const frameBytes = Buffer.byteLength(JSON.stringify(frame), "utf8");
		if (this.bytes + frameBytes > this.maxBytes) {
			this.overflowed = true;
			this.end();
			return;
		}
		this.buffer.pushBack({ frame, bytes: frameBytes });
		this.bytes += frameBytes;
		const wake = this.wake;
		this.wake = void 0;
		wake?.();
	}
	// end() is kept as it is
	async *iterate(signal) {
		const onAbort = () => {
			this.end();
		};
		signal.addEventListener("abort", onAbort, { once: true });
		try {
			while (!this.done && !signal.aborted) {
				const entry = this.buffer.popFront();
				if (entry !== void 0) {
					this.bytes -= entry.bytes;
					yield entry.frame;
					continue;
				}
				// the rest is kept as it is
```

The recommended default value for `controlBufferBytes`: **2 MiB**. The reason: the frames of the control stream are projection replacement values and they are small, 2 MiB is consistent with the existing default of the terminal follower, and it is enough to hold a large number of un-pulled replacement frames.

### 5.3 Patch B: the `buffered` of `follow()` (`dsh-api-session-controller`)

`dsh-api-session-controller/lib/index.js:1449` becomes a queue metered in bytes, and the two enqueue sites (`:1466` and `:1483`) each get one decision, closing the local follower on overflow:

```js
		const buffered = new Deque();
		let bufferedBytes = 0;
		const maxBufferedBytes = this.config.followBufferBytes;
		/** Enqueue one frame; on an over-budget close this follower so the client reconnects with the cursor and resumes the transmission. */
		const enqueue = (item, frameBytes) => {
			if (follower.closed) return;
			if (bufferedBytes + frameBytes > maxBufferedBytes) {
				close();
				return;
			}
			buffered.pushBack(item);
			bufferedBytes += frameBytes;
			notify();
		};
```

The two listeners become `enqueue({ type: "event", event }, Buffer.byteLength(JSON.stringify(event), "utf8"))` and `enqueue({ type: "assistant-stream", frame: wireAssistantStreamFrame(frame, cursorBeforeNext(agent.session.seq)), ordinal: ++assistantStreamOrdinal }, estimatedFrameBytes)`; the dequeue site (`:1532`) correspondingly subtracts the consumed bytes (for an `assistant-stream` frame it can be subtracted by the index or by the length recorded at enqueue time).

The `pushFront` branch of `session/created` (the same file, from `:1472`) also has to be counted, otherwise that branch can still grow without bound.

The recommended default value for `followBufferBytes`: **8 MiB**. The reason: this queue also carries the **ordered persistent events**, and a single event can be large (a tool result event can reach hundreds of KB within the cap), so a too small budget causes a reconnect storm; 8 MiB absorbs one burst of a large result without a reconnect.

### 5.4 Patch C: `RemoteEventQueue` (`dsh-api-gateway`)

The class at `dsh-api-gateway/lib/index.js:1181` becomes metered in bytes and accepts a cap:

```js
var RemoteEventQueue = class {
	frames = new Deque();
	bytes = 0;
	waiter;
	closed = false;
	constructor(maxBytes) {
		this.maxBytes = maxBytes;
	}
	push(frame) {
		if (this.closed) return;
		const frameBytes = Buffer.byteLength(JSON.stringify(frame), "utf8");
		if (this.bytes + frameBytes > this.maxBytes) {
			this.end();
			return;
		}
		this.frames.pushBack({ frame, bytes: frameBytes });
		this.bytes += frameBytes;
		this.waiter?.();
	}
```

The construction point `:818` becomes `queue: new RemoteEventQueue(this.config.remoteEventQueueBytes),`, and the dequeue site of `iterate` correspondingly decrements `this.bytes`.

The recommended default value for `remoteEventQueueBytes`: **4 MiB**, alongside the existing `streamInboxBytes`, an order of magnitude taken between 256 KiB and the terminal 2 MiB, on the higher side.

### 5.5 The over-limit semantics: all three should fail and let the client reconnect, they should not silently drop frames

Silently dropping the frames is not recommended, and the reason holds per stream and can be verified in the code:

- The persistent events of `follow` are a **continuity check**. The consumption loop from `:1546` has a hard check on the sequence number, `if (item.event.seq !== expectedSeq) throw new RemoteError("gateway/internal", ... session event stream skipped seq ...)` (that `throw` is at `:1548`); silently dropping one frame makes the logical stream fail directly, which turns a recoverable overload into an unrecoverable protocol error.
- The reconnection is **lossless**. The input semantics of `follow` are exactly "a durable address and last committed sequence already held by the caller" (the signature and the JSDoc at `lib/typert.host.js:1556`), and the client `RemoteJournalStream` has `resumeCursor` and the cursor-based reopen built in (`dsh-api-session-controller/lib/client.js:399` and the `RemoteJournalStream` from `dsh-api-gateway/lib/client.js:1142`). After the close the client reconnects with the cursor and the missing frames are backfilled.
- The frames of the control stream have an idempotent design of "a complete baseline + replacement frames", and a reconnect fetches the baseline again, so the semantics heal themselves naturally.
- The `emit` frames of `RemoteEventQueue` are forwarded external events that the host cannot replay, so dropping them means a permanent loss and the only option is to fail.

Therefore the unified semantics are: **when the budget is exceeded, end that logical stream and let the client reconnect (and resume the transmission when needed), instead of dropping the frames**. This is consistent with the existing behavior of the terminal follower (`this.close(); return;`).

## 6. The recommended new configuration items

The `Config` of `@deepseek-ai/dsh-api-session-controller` currently has only one field (`dsh-api-session-controller/lib/index.js:2829`):

```js
		static Config = z.object({ nativeOpen: z.boolean() });
```

The `Config` of `@deepseek-ai/dsh-api-gateway` (`dsh-api-gateway/lib/index.js:596`) already has two fields:

```js
	static Config = z.object({
		websocketHeartbeatIntervalMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_WEBSOCKET_HEARTBEAT_INTERVAL_MS),
		streamInboxBytes: z.number().step(1).min(1).default(DEFAULT_STREAM_INBOX_BYTES)
	});
```

Recommended additions:

| Package | Field | Type and constraint | Default value | Semantics |
| --- | --- | --- | --- | --- |
| `dsh-api-session-controller` | `controlBufferBytes` | `z.number().step(1).min(1)` | `2 * 1024 * 1024` | The byte budget of one control-stream queue, ending that generation on overflow |
| `dsh-api-session-controller` | `followBufferBytes` | `z.number().step(1).min(1)` | `8 * 1024 * 1024` | The byte budget of the per-session follow queue, closing the follower on overflow |
| `dsh-api-gateway` | `remoteEventQueueBytes` | `z.number().step(1).min(1)` | `4 * 1024 * 1024` | The byte budget of the per-client remote-event queue, ending that stream on overflow |

All three fields have to carry `.default(...)`: `nativeOpen` is declared as `z.boolean()` with no default value, and the factory composition `dsh-web-app` mounts `session-controller` without passing a config (that row has only `id` and `name`), so a new field without a default value would make the existing composition fail to load.

The `cordis.patch.yml` of the profile should look like this (all the fields are optional, omitting them means the default value is used):

```yaml
- id: session-controller
  name: '@deepseek-ai/dsh-api-session-controller'
  config:
    controlBufferBytes: 2097152
    followBufferBytes: 8388608

- id: api-gateway
  name: '@deepseek-ai/dsh-api-gateway'
  config:
    remoteEventQueueBytes: 4194304
```

It is also recommended to provide an observable exit signal, so that the operations can tell "the client is slow" from "the server has a problem": on an overflow, print the package name, the stream type, the budget value and the follower/session identifier at the trigger moment with an error-level log, consistent with the style of the `logSpillFailure` of `dsh-subprocess-local`.

## 7. The upstream acceptance criteria

1. The overflow behavior is testable: temporarily set the budget to a very small value (for example `controlBufferBytes: 1024`), attach a client that does not pull, confirm that the RSS of the host stops growing, that the stream of the client ends with an overflow error and reconnects automatically, and that after the reconnect it receives the complete baseline and works normally.
2. The ordering is not broken: after an overflow reconnect of `followBufferBytes`, the session event sequence numbers that the client gets are continuous and no `session event stream skipped seq` appears; use the script of section 4 to check that the `seq` is seamless before and after the reconnect.
3. No silent frame dropping: on the overflow paths of all three queues an explicit failure reason can be observed, and the failure reason can be distinguished by the client (it is not an end of the stream without a reason).
4. The configuration takes effect: the three fields use the default value when omitted, take effect when set, and reject a load with a non-positive number, with a behavior consistent with the handling of an illegal `maxInlineTokens` by `spill-policy`.
5. The magnitude acceptance: with the measurement method of section 4, run the "stalled for 60 seconds" control experiment on the same session and confirm that the RSS growth is limited to the budget plus a small margin, instead of growing linearly with the stall duration.
6. The regression: the normal paths of `ControlQueue` and `follow` (with a sufficient consumption rate) produce no extra reconnects, and the number of connections and the session opening behavior are the same as before the fix.

## 8. The index of the evidence

The stable identifiers used for the location (independent of the line numbers):

| Identifier | File (the build artifact) | Line number |
| --- | --- | --- |
| `var ControlQueue = class` | `dsh-api-session-controller/lib/index.js` | 1190 |
| `buffer = new Deque();` | The same | 1191 |
| `this.buffer.pushBack(frame);` | The same | 1196 |
| `async *iterate(signal) {` | The same | 1208 |
| `broadcast(frame) {` | The same | 1186 |
| `for (const stream of this.streams) stream.push(frame);` | The same | 1187 |
| `ctx.sessionProjections.onChanged(` | The same | 1137 |
| `async *control(signal) {` | The same | 1156 |
| `new ControlQueue(` | The same | 1158 |
| `async *follow(request, signal) {` | The same | 1445 |
| `const buffered = new Deque();` | The same | 1449 |
| `const disposeEvent = this.ctx.on("session/event"` | The same | 1464 |
| `buffered.pushBack({` | The same | 1466 |
| `session/created` | The same | 1472 |
| `const disposeAssistantStream = request.assistantStream !== true` | The same | 1481 |
| `buffered.pushBack({` | The same | 1483 |
| `while (!follower.closed && !signal.aborted) {` | The same | 1531 |
| `const item = buffered.popFront();` | The same | 1532 |
| `if (item.event.seq !== expectedSeq) throw new RemoteError("gateway/internal"` | The same | 1548 |
| `this.closeFollowers.delete(close);` | The same | 1559 |
| `static Config = z.object({ nativeOpen: z.boolean() });` | The same | 2829 |
| `assistantStream: true,` | `dsh-api-session-controller/lib/client.js` | 431 |
| `var SessionEventStream = class extends` | The same | 399 |
| The `SessionFollowRequest` declaration | `dsh-api-session-controller/lib/typert.host.js` | 2146 |
| `"signature": "@Remote({ mode: 'stream' }) follow(request: SessionFollowRequest, signal: AbortSignal)` | The same | 1556 |
| `var RemoteEventQueue = class` | `dsh-api-gateway/lib/index.js` | 1181 |
| `frames = new Deque();` | The same | 1182 |
| `this.frames.pushBack(frame);` | The same | 1187 |
| `queue: new RemoteEventQueue(),` | The same | 818 |
| `client.queue.push(wire);` (the broadcast) | The same | 853 |
| `var UplinkInbox = class` (the bounded pattern) | The same | 416 |
| `if (this.bytes + frameBytes > this.maxBytes) {` | The same | 438 |
| `uplink-overflow` | The same | 439 |
| `static Config = z.object({` (the gateway) | The same | 596 |
| `streamInboxBytes:` | The same | 598 |
| `DEFAULT_STREAM_INBOX_BYTES = 262_144` | `dsh-api-gateway/lib/types/index.js` | 18 |
| `new UplinkInbox(this.streamInboxBytes, ...)` | `dsh-api-gateway/lib/types/stream-server.js` | 171 |
| `Keep one physical WebSocket` | `dsh-api-gateway/lib/client.js` | 322 |
| `const socket = new WebSocket(remoteStreamUrl());` | The same | 508 |
| `var RemoteJournalStream = class` | The same | 1142 |
| `var TerminalFollower = class` (the bounded pattern) | `dsh-api-terminal-controller/lib/index.js` | 72 |
| `push(frame) {` | The same | 88 |
| `if (this.bytes + bytes > this.maxBytes) {` | The same | 91 |
| `Terminal output consumer exceeded its buffer` | The same | 92 |
| `this.close();` | The same | 93 |
| `new TerminalFollower(this.maxBufferedBytes)` | The same | 370 |
| `maxBufferedBytes: z.number().step(1).min(1024).default(2 * 1024 * 1024),` | The same | 751 |
| `get size()` / `pushBack` / `popFront` / `clear` | `dsh-deque/lib/index.js` | 18 / 25 / 47 / 58 |

The line numbers above were checked one by one against the install artifact of 0.2.0-rc.2.

## 9. The parts that are undetermined and not written

1. **The attribution of the 45.47 GB is incomplete**. As section 4.3 states, the assistant frame traffic measured on this machine differs from the observed 45.47 GB by about two orders of magnitude, and this document does not claim that these three queues are the sufficient cause of that event. What is missing is the evidence from the moment of the incident: DSH reports no memory metric and does not persist memory samples (there is no `process.memoryUsage()` call in the whole runtime tree; `~/.dsh/logs` has only three startup logs; `~/Library/Logs/DiagnosticReports` has no corresponding crash report), so the process at fault and the growth curve cannot be reconstructed.
2. **Not measured**: the real size and frequency of the projection frames that `broadcast` pushes into `ControlQueue`. The method of section 4 is per-frame measurable (the projection values are persisted together with the frames), but this time only the assistant frame channel was measured.
3. **Not measured**: the symmetric queues on the client side (the renderer process). `this.frames.pushBack(frame)` at `dsh-api-gateway/lib/client.js:632` and `this.items.pushBack(item)` at `:677` have the same unbounded shape; it was not expanded here because the host side is the target of this investigation.
4. **Not confirmed**: the real number of coexisting followers. `closeFollowers` and `remoteEventClients` are both in-process collections and a running instance has no inspection entry point; an isolated instance with a probe is needed to measure it.
5. **The patches are not verified by a compilation**. This document only reads the DSH packages; nothing was changed, built or tested. The snippets of section 5 are equivalent changes that copy the existing patterns, and they have to be accepted per section 7 before they land.
6. **The line numbers do not match the source repository**. All the line numbers point at the build artifact inside the asar; the corresponding positions in the upstream source tree have to be located with the identifiers of section 8.
