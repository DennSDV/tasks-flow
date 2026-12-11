# Review notes: dsh-remote-web-ui on sdk/0.1.2-alpha.1 (vs origin/dev)

A findings-first review of packages/dsh-remote-web-ui. The verification targets: the worktree node_modules/@deepseek-ai/* (0.1.2-alpha.1 builds) and the packages' generated typert descriptor tables (typert.host.js / typert.remote-client.js), plus the gateway implementation in the pnpm store (@deepseek-ai/dsh-api-gateway/lib/index.js).

## The verified SDK facts the review relies on

- assertExactArguments (dsh-api-gateway/lib/index.js): after resolving the descriptor, the gateway rejects missing required wire args AND any extra key. acceptsMissing covers only parameters with acceptsUndefined === true or codec.mode === 'src-json'.
- The session/list descriptor (both typert.host.js and typert.remote-client.js of dsh-api-session-controller): a single parameter name/wire '_request', source json, strict codec, NO acceptsUndefined. Therefore invoke({namespace:'session', method:'list', args:{}}) throws TypertGatewayError('arguments-invalid', ..., 'args fields do not match the descriptor: missing "_request"').
- The directoryPicker/list descriptor (dsh-api-workspace-controller): a single parameter wire 'path', acceptsUndefined true. args {request: ...} -> unexpected "request" -> arguments-invalid.
- All other dispatched endpoints match the BFF shapes: workspace/create, session/{create,page,follow,search,prompt,selectModel,rename,cancel} take {request}; agentPresets/list, session/modelCatalog, llm/listConfigurableProviders, settings/describe take {}; llm/discoverModels takes flat (settingsNs, request); settings/mutate takes flat (ns, ops, expectedRevision acceptsUndefined).
- TypertGateway.invoke rethrows business failures unchanged: TypertRemoteFailure extends Error and stores {code,message,details} on error.failure; it has NO .code property (the class was verified in dsh-typert-protocol). Only TypertGatewayError has .code.
- SettingsConflictError (dsh-settings): the code field is 'SETTINGS_CONFLICT' (a class field, not carried), the message is 'settings namespace "NS" changed since it was read (expected revision E, now A)'. The settings controller maps it to the TypertRemoteFailure code 'settings-conflict' before throwing - but the plugin reads error.code, which is undefined, so only the message text survives.
- session/page: SessionPageRequest {address, throughSeq, beforeSeq?, maxMessages?}; SessionPage {records, hasMore} - there is no next cursor. paginate() is deterministic: the same (throughSeq, beforeSeq) always returns the same page; backward paging advances via beforeSeq. The records are SessionHistoryRecord = {type:'event'|'chunks', event}, ascending by seq.
- The session/follow opening frame: {type:'snapshot', header, cursor, records, hasMore, projections} - the BFF's opening-frame reads are correct.
- SessionSummary (0.1.2): {sessionId, updatedAt, running, blank, parentSessionId?, origin?, cwd?, projections?: {asOfSeq, values}} - values.title carries the session title. There are no title/displayTitle fields.
- The session/modelCatalog result: {default: ModelSelection, routableProviders: string[], groups, failures} - there is no 'current'.
- The agentPresets/list result: {presets: [{id, trust, isDefault, name?, description?, broken?}], authorable} - there is no hasDocument.
- The rows of workspaceRegistry.list() carry sessionIds (the phone owned-filter keeps working); slots register({inject}) is a supported feature consumed by the renderer (runInject).

## The findings (as reported)

1. Critical - mobile-api.ts:383 session.list is called with args {} -> missing '_request' -> arguments-invalid on every call. The phone session list is permanently broken; the gateway stub of mobile-api.spec.ts answers 'session/list' without descriptor validation, which masks the bug.
2. Critical - mobile-api.ts:442 host.listDirectory sends {request: body}; the descriptor takes a flat optional 'path' -> arguments-invalid (unexpected "request") on every call. The phone directory browsing / create-workspace flow is dead.
3. High - host-gateway.ts:27-29 the error mapping reads error.code; business failures (TypertRemoteFailure) carry .failure.code instead, so every business error degrades to code 'internal'. isConflictOutcome/isRejectedOutcome survive only via message regexes; the message of SettingsConflictError contains no 'conflict' token, so an expectedRevision conflict answers 502 instead of 409.
4. High - mobile-api.ts:508-523 the sessionHistory paging loop never advances (a static throughSeq, no beforeSeq carry), repeating page 1 up to 10 times; the opening record of follow(maxMessages:1) is prepended and can surface out of order with beforeSeq and short pages.
5. Medium - mobile-api.ts:385-394 drops SessionSummary.projections -> the phone session rows lose their titles (toSessionView falls back to the cwd basename / "New session").
6. Medium - mobile-api.ts:529-534 drops the projections from the history value -> the phone permission select (parsePermissionSelect(page.projections.values.permissions)) is never seeded.
7. Medium - mobile-api.ts:457-461 session.models maps modelCatalog, which has no 'current'; ModelSheet falls back to {provider:'', model:''}, so the picker can render with no current selection.
8. Low/Medium - client/index.ts:141 caches ctx.get('workspaces') once at apply; deep-link.ts polls for the same services, acknowledging a late registration; if the registration lands after apply, the QR deep-link permanently loses its workspace target.
9. Low - mobile-api.ts:449-451 agentPresets/list hardcodes hasDocument: true (the field was removed upstream).
10. Low - the test/coverage notes: the mux structural guard is untested; remote-contract.spec.ts pins .skip()'d; mobile.respond has no test pinning the unavailable envelope; 10 files lost the final newline.

## Explicitly checked, no finding

- The pairing gate + allowlist: gate.ts/pairing.ts/remote-api.ts are untouched; the /m/api POST routes gate before parsing; events.mux gates before streaming; the allowlist set is unchanged; the extra local methods are unchanged.
- workspace.list via workspaceRegistry: the rows carry sessionIds -> the owned filter works.
- The SSE cleanup: the interval and the loop are both cleared/aborted on close; there is no leak; duplicate pings are redundant but harmless (the interval pre-existed).
- settings-form.ts save(): scope.mutate swallows the failures and recovers (verified in dsh-client-ui-settings/lib/client.js), so the try/catch almost never fires -> a failed save reports success. This is counted inside finding 3/UX and has no separate security impact (the writes are fenced host-side; failed writes do not land).
- The phone handles mobile.respond {ok:false, code:'unavailable'} gracefully: callUnary throws RpcCallError, and ApprovalPanel/QuestionPanel render the error; the panels are effectively unreachable because mobile.pending is always empty.
- deep-link sessions.create({workspaceId}) returns the session id string and open(id) selects it - correct.
- Tests: 394 passed, 4 skipped (vitest run, worktree).
