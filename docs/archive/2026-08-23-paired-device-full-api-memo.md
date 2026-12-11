# Decision Memo: A Paired Phone Is a Full `/api` Credential (2026-08-23)

A frozen record of the conclusion and the candidate options of a security-semantics review. This memo changes no code and no long-lived documentation; it only archives the decision inputs for a human decision (see "Needs a human decision" at the end). A historical snapshot; the long-lived documentation is not modified.

## Conclusion first

The paired-device cookie is "a full `/api` credential outside the SDK privileged set": it passes this plugin's api/gate and goes straight to the host ApiProxy, so every method (sessions, workspaces and the other domains the host exposes) is available; the `/m/api` allowlist only constrains the proxy channel the phone UI itself uses, and it does not constrain the reach of that cookie's credential. The 15 privileged methods (settings.*, credentials.*, agentPreset.*, host.pickDirectory/openPath, llm.discoverModels) are pinned by the installed SDK itself on the `/api` bridge to loopback only, so the practical floor of "full" is everything outside those 15 items (including full session control).

This contradicts the declared behavior of the desktop `/remote` channel: the `/remote` channel rewrites the request into a loopback shape before forwarding it, which defeats the SDK's loopback check, so it has to carry its own loopback-only rejection; the phone connecting straight to `/api` keeps the original Host, and the rejection comes natively from the SDK. The result is that the same credential has a different strength of declaration on the two channels (the phone is described as "restricted by an allowlist, privileged domains unreachable", while the actual credential is not cut down by domain), and neither side declares the boundary of "a third-party client holding the cookie connects straight to `/api`".

The attack path holds only if the `/api` Host fence is open to that origin (with `--host 0.0.0.0` the SDK trusts LAN literals automatically, or `--trusted-host` is configured); in that posture, a cookie without the Secure attribute sniffed in cleartext on the LAN yields session-level control. The threat is not "the admin backend is modified" but "session and agent control is taken over"; the highest-value settings/credentials surface is covered by the SDK, and this plugin declares nothing about it.

## Problem statement and evidence

### 1. The `/m/api` allowlist only constrains that proxy, and the comment admits the credential is full

- [mobile-api.ts](../../packages/dsh-remote-web-ui/src/mobile-api.ts) 31-38: the comment reads verbatim "the paired-device cookie also passes the global api/gate for the full ApiProxy surface (gate.ts), so a paired phone is a full-control credential: the allowlist only constrains this /m/api proxy, not the cookie's reach." - the plugin itself already admits the fact.
- 38-50: `MOBILE_ALLOWLIST` holds only 10 methods (workspace.list, agentPreset.list, session.create/list/history/search/prompt/models/selectModel/rename), plus the locally answered `mobile.preferences` (line 57).
- 151-153: a method outside the allowlist gets a 403 on `/m/api` (`method ${method} is not exposed to the mobile surface`).
- 9-19 (the head comment's security model): it claims "privileged domains (settings, credentials, host actions, goals, subagents, ...) are never reachable from the phone" - that holds only for the `/m/api` proxy surface and contradicts the self-admission in 31-38.

### 2. api/gate: the paired cookie passes the full `/api`

- [gate.ts](../../packages/dsh-remote-web-ui/src/gate.ts) 81-99: `makeGateListener` does only one thing for a non-loopback request - `return isPairedDeviceRequest(service, request) ? next() : false` (line 97).
- 87-88: loopback (the 127.0.0.1 desktop) calls `next()` directly, without checking the cookie.
- 94-96: the comment "this listener only covers /api" - the gate covers only the /api prefix and sets no method-level allowlist.
- [index.ts](../../packages/dsh-remote-web-ui/src/index.ts) 381-382: `ctx.on('api/gate', gate)` mounts it; 282-285: the gate stays mounted while the plugin is disabled (turning `enabled` off would turn the gate into "reject every non-loopback request" instead of opening it), which shows that the gate really is the last checkpoint on the `/api` surface.
- 113: `isPairedDeviceRequest` = read the cookie + `service.touchDevice(deviceId)`.

### 3. The desktop `/remote` channel intercepts the loopback-only methods on purpose

- [remote-methods.ts](../../packages/dsh-remote-web-ui/src/remote-methods.ts) 39-62: `LOOPBACK_ONLY_METHODS` holds 15 items, and the comment states "mirrored from client-connection's PRIVILEGED_METHODS (pinned by tests/remote-contract.spec.ts against the installed SDK)" (41-43), and calls it "matching the SDK's own stance that the configuration plane is loopback-same-origin only" (43-44).
- [remote-api.ts](../../packages/dsh-remote-web-ui/src/remote-api.ts) 110-132: `loopbackOnlyDenial` - `/api/pair/*` (111-113), `/api/update/*` (114-116), plugin-manager (117-119), desktop-launcher (120-122), settings-bridge (123-125) refuse to forward; 126-130: a `/api/<method>` with no sub-segment shape that hits the set is rejected (line 129 "stays unreachable from a paired remote desktop").
- Head comment 9-22: `/remote` is "the cookie-gated channel that rewrites into a loopback shape and resends to 127.0.0.1", so the SDK's loopback check does not apply to `/remote` and the channel has to carry its own rejection (19-22).
- Pinned by tests: [tests/remote-contract.spec.ts](../../packages/dsh-remote-web-ui/tests/remote-contract.spec.ts) 25-27 (the set is exactly the installed SDK's), [tests/remote-api.spec.ts](../../packages/dsh-remote-web-ui/tests/remote-api.spec.ts) 337-344 (a 403 per method), [tests/gate.spec.ts](../../packages/dsh-remote-web-ui/tests/gate.spec.ts) (the gate's policy).

### 4. The phone connects same-origin straight to `/api`, bypassing the interception above

The phone browser and the desktop sit on the same host origin. The phone UI goes through `/m/api` (routed by this plugin and restricted by the allowlist), but a request that posts `POST /api/<method>` directly on the same origin passes through only: this plugin's api/gate (the cookie passes) -> the SDK's `/api` bridge (Host fence + privileged-set loopback check). Neither the `/m/api` allowlist nor the `/remote` rejection logic is on that chain. index.ts 242-246: the reason the phone's `/api` traffic goes through the `/m/api` channel is "that channel is not bound by the connection trust fence" (a distributable plugin cannot change the fence), not "the phone has no `/api` credential".

### 5. Cookie attributes: long-lived, no Secure, cleartext sniffable

- [routes.ts](../../packages/dsh-remote-web-ui/src/routes.ts) 84: `const COOKIE_MAX_AGE_SEC = 365 * 24 * 60 * 60` (31536000 seconds).
- 328-336: the Set-Cookie states explicitly "No Secure attribute: LAN pairing runs over plain HTTP (the cookie must work there)", with the attributes `Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000` (line 334).
- `Path=/`: the cookie is sent with every request of the host origin, so `/m/api`, `/remote` and `/api` share it.
- [index.ts](../../packages/dsh-remote-web-ui/src/index.ts) 273-276: a LAN base is always `http://<address>:<port>` (cleartext).
- The effective lifetime is in fact governed by session activity: [pairing.ts](../../packages/dsh-remote-web-ui/src/pairing.ts) 54-55 default `idleExpireMs` = 7 days; 438-441 `touchDevice` refreshes `lastSeenAt` to the current time - any request holding the cookie (including an attacker's) keeps the session alive; 14-17 stop()/revoke is the only way to revoke it proactively (routes.ts 340-345: the stop endpoint carries loopbackFence, so only the local machine can revoke).
- SameSite=Lax only stops the browser from sending the cookie on a cross-site subrequest; it does not stop a script/curl replay with an explicit Cookie header on the same LAN.

### 6. SDK-side facts (installed version 0.1.1-rc.2)

In the dist of the installed `@deepseek-ai/dsh-client-connection@0.1.1-rc.2` (the node_modules/.pnpm path; the long-lived documentation does not cite node_modules line numbers, so this is cited here only as the basis for the behavior):

- `PRIVILEGED_METHODS` = the 15 items above, exactly matching the plugin's `LOOPBACK_ONLY_METHODS` (guaranteed by remote-contract.spec.ts 25-27).
- The `/api` bridge handler runs `isTrustedApiRequest(request, [])` for a method that hits the set - an empty trust list lets only a loopback Host through - before forwarding (dist comment: "Methods gated to loopback even on a trusted-host deployment", "trustedHosts is a DNS-rebinding fence, explicitly not authentication, so the whole configuration plane stays loopback-same-origin").
- Conclusion: on a straight `/api` connection the 15 privileged methods are rejected natively by the SDK, which matches the plugin's posture; but the SDK check only looks at the Host shape (including a non-cross-site sec-fetch-site), not at "who the caller is" - in the SDK's eyes the cookie holder is an ordinary unprivileged caller, and everything outside the privileged set is let through.

## Attack path

1. Precondition: `dsh web --host 0.0.0.0` (the README records that the SDK trusts LAN literals automatically) or a configured `--trusted-host`, so that the `/api` bridge accepts that origin. With the default 127.0.0.1 binding this path is unreachable (only `/m/api` is usable).
2. Sniffing: on the phone, in LAN cleartext, the QR code / panel gives `http://<lan-ip>:<port>` (index.ts 273-276) for `/m/` and `/m/api`, and every request carries `Cookie: <cookieName>=<deviceId>` (Path=/ and no Secure). The same subnet, a shared AP, a malicious router or ARP spoofing can read this value on the path; the Set-Cookie itself is handed out once in cleartext when the pairing is accepted.
3. Replay: the attacker uses that value directly to request `POST http://<lan-ip>:<port>/api/<method>` (any Host header and origin, neither through `/m/api` nor through `/remote`). The api/gate passes (the cookie is valid -> next(), gate.ts line 97); the SDK's `/api` bridge lets through every method outside the privileged set -> the full ApiProxy (session create/history/search/send message/model switch, workspace listing, the other domains the host exposes).
4. Persistence: as long as the attacker keeps using the cookie, `touchDevice` keeps the session alive (pairing.ts 438-441); the 7-day idle expiry (54-55) only punishes inactivity; the 365-day Max-Age only means the browser does not drop it. The only exit is the loopback panel's stop()/revoke (routes.ts 340-345).
5. Observation window: the posture probe (index.ts 384-410) only alarms the panel / log when the "/api fence is open" (408-410 "unpaired clients reach the full host API"); it does not detect whether the cookie is held by a third party, so there is no signal for "a paired credential leaked".

Current mitigations: the SDK's 15 privileged methods are loopback-only (the settings/credentials/agentPreset write domains, the host dialog, the probing surface of llm.discoverModels); SameSite=Lax stops cross-site browser cases; stop()/revoke cuts the link immediately; the 7-day idle expiry is the backstop. None of these changes the fact that "the `/api` domains outside the allowlist and outside the privileged set are fully open to the cookie holder".

## Inconsistency with the desktop channel's declaration

- The `/remote` channel declares (remote-api.ts 14-16, remote-methods.ts 43-44): the SDK's loopback-only privileged methods "stay unreachable from a paired remote desktop" - because that channel rewrites the request into a loopback shape (remote-api.ts 4-7, 19-22), the SDK's Host check is fooled, so the rejection has to be carried by the channel itself.
- The phone-side declaration (mobile-api.ts 12-14; the README): the phone is gated by the cookie and an explicit allowlist, "the settings/credentials/host-action domains are never reachable from the phone".
- The user-readable declaration (the README): "the generic settings.*, credentials.* and llm.discoverModels RPC methods remain loopback-only"; the README's known limitations acknowledge that "/api routing itself belongs to the SDK" along with its posture detection.
- Inconsistency one: the phone and the desktop hold the same credential, and the "restriction" of the two channels is implemented by different mechanisms (`/remote` carries its own rejection vs `/api` relying on the SDK's native one), while the README and the comments describe "restricted" as an attribute of the phone and never state that on a straight `/api` connection only the SDK privileged set remains of that puzzle.
- Inconsistency two: the credential itself is not cut down by domain - once it leaves the UI channel, its reach is decided by "the SDK privileged set + the `/api` Host fence", and the plugin-level allowlist / rejections only apply to their own channels. Any third-party client holding the cookie (curl, a bridging script, a future plugin) connects straight to `/api` and thereby bypasses the plugin's declaration.
- Root cause: the plugin's `/remote` channel has to carry its own rejection (because the loopback rewrite fools the SDK), while a straight `/api` does not (the SDK covers it natively), so "the rejection logic has two sources of truth"; the plugin's comments only account for the `/remote` side and never for the actual boundary on the SDK side. What the tests pin is the `/remote` set and the SDK set (remote-contract.spec.ts); nothing pins the behavior of the "straight `/api` + cookie" side (it is covered by the SDK today, and nobody asserts it).

## Candidate options

### Option A: push the loopback-only rule down into api/gate

Move the loopback-only rejection that the `/remote` channel carries today (the set in remote-methods.ts 46-62 plus the shape check in remote-api.ts 126-130) down into the plugin gate (gate.ts), so that "a non-loopback request that hits the set gets a 403" becomes a plugin-level guarantee on the `/api` surface.

- Behavioral impact: zero change for the paired flows (`/m/api`, `/remote`, desktop loopback) - a normal `/m/api` does not touch the set, `/remote` already has the same rejection, and the desktop loopback is not bound by the gate; a cookie holder connecting straight to `/api` loses access to the privileged set - but the SDK already rejects it that way, so the runtime behavior barely differs. The real marginal value is defense in depth: when the SDK check is removed or rewritten by some version (or when the Host fence is bypassed by another route before the SDK gains a real authentication layer), the plugin no longer depends on the SDK's internal puzzle.
- Compatibility risk: it forms a "two sources of truth" with the SDK's native check - should the SDK move a method out of the privileged set in the future (precedent: the model catalog `llm.providers`/`llm.models` was explicitly moved out by the SDK, "deliberately NOT here"), the set the plugin pins would reject before the SDK does (or the two drift apart), which shows up as a new 403 or as an allowance, with an unpredictable direction; it needs a reverse contract in addition to remote-contract.spec.ts (the plugin's set must not be larger than the SDK's set); the implementation has to match the `/api/<method>` shape with no sub-segment exactly, and confirm that the sibling routes (such as /api/pair/*) do not enter the gate; this is a security-semantics change, so per packages/AGENTS.md the README security model and the gate tests must be updated in the same pass, and the workload is moderate; if the SDK later introduces a real authentication layer that takes over `/api` admission, this option degrades into redundancy.

### Option B: state in the documentation that "pairing = full control outside the SDK privileged set"

Change the head comment of mobile-api.ts and the README security model / known limitations, making it explicit that "the `/m/api` allowlist only constrains the phone UI channel; the paired cookie is itself a credential through `/api`, and every method outside the privileged set is reachable by anyone holding the cookie; over LAN cleartext the cookie can be sniffed, with a 365-day Max-Age and use-based renewal; stopping/revoking is the only immediate exit; use a tunnel/HTTPS path or call stop() on demand".

- Behavioral impact: no code behavior change, only wording; the over-promises such as "privileged domains never reachable from the phone" and "the phone never reaches them" are withdrawn or limited to the `/m/api` channel.
- Compatibility risk: very low; it belongs to the security-semantics documentation requirement of packages/AGENTS.md (a README security model update + `pnpm docs:check`); the wording risk is the balance between "stating it truthfully" and "scaring users away", which needs human review; as long as the SDK's backstop statement is kept (settings/credentials remain loopback-only) the wording is accurate.

### Option C: keep the status quo

Keep the existing comments and README wording, change nothing.

- Behavioral impact: none.
- Compatibility risk: the risk is not in the runtime but in the "promise" - maintainers and auditors keep inferring the attack surface from the "the phone is restricted by an allowlist" declaration, so security reviews keep flagging or misjudging it; the security expectation users take from the README is stronger than the actual strength of the credential; the problem is already admitted by the plugin's own comments (mobile-api.ts 31-38), which makes it a "the code admits it, the documentation advertises the opposite" divergence and long-lived documentation debt.

## Needs a human decision

This memo only fixes the problem and the options; the disposition is for a human to decide. Current assessment: the defect is not an urgent blocker (the SDK already pins the highest-value domains to loopback), but it belongs to the existing "security semantics do not match the actual strength of the credential" class, so option B should be adopted soon (zero behavioral risk, it removes the promise divergence at once); option A is worth following only if the team is willing to maintain a second source of truth for the set and accepts the coupling cost to the SDK's internal evolution, and otherwise it should wait until the SDK introduces a real authentication layer and the host resolves it centrally; option C is not recommended (it leaves the known inconsistency in the code and the documentation). Separate items that also need a human decision: the cookie lifetime (whether 31536000 is lowered, and whether Secure is added on the usable channels) and whether the weighing of "LAN cleartext is a hard requirement" is looked at again.
