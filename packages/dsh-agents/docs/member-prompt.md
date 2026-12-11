# Member brief injection decision (member-prompt spike)

This file belongs to `packages/dsh-agents`: it records the evidence and the conclusion of the decision "how does a member's brief enter that member session's system prompt", plus the fallback design for the case where it is not workable. The implementation lives in `src/host/member-prompt.ts`.

## Conclusion

**Workable**: this plugin registers an untagged `systemPrompt.section` in the host root context; its `text` is a function, and on every assemble the assembly context yields the session id, then this plugin's ledger gives that member's brief; an ordinary user session returns an empty string, and an empty section is dropped by the renderer.
No preset package has to be materialized per member, and the brief does not have to be written into the first user message.
The only known exception: a member preset that mounts a `complete` section (such as `@deepseek-ai/dsh-persona` with `complete: true`) — the official rule restores that section as the only section, and this one is dropped; the fallback is at the end of this document.

## The identity the assembly context actually exposes

- `AssembleContext` itself has only two fields: `scope` (a `ScopeKey`, an opaque object) and `signal`, see the merged declaration of `declare module '@deepseek-ai/dsh-system-prompt'` in `@deepseek-ai/dsh-agent/lib/types/runtime-types.d.ts`, and `@deepseek-ai/dsh-system-prompt/lib/types/index.d.ts:37-45`.
- `@deepseek-ai/dsh-agent` merges `agent` into that interface, and the comment states "Agent for this assembly; absent on diagnostics. When present, `scope` must identify the same agent." (`runtime-types.d.ts:15-19`).
- The only construction site: `assembleContextFor(agent, signal)` returns `{ agent, scope: agent, ...(signal ? { signal } : {}) }` (in the running host `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar` at `dsh/node_modules/@deepseek-ai/dsh-agent/lib/index.js:292-296`; the npm SDK copy has the same source).
- The identity of the `Agent` is the session id: `export interface Agent { readonly id: SessionId }` (`@deepseek-ai/dsh-agent/lib/types/types.d.ts:11-14`).
- Therefore the only usable matching identity is the **session id**. The assembly context exposes no preset id, no workspace, no team/member id: any "distinguish by preset" logic can only come from the scope of that preset's own row, it can never be read in a global section.

## How the section is accepted

- `SystemPrompt.assemble()` merges the global layer with the scope chain and then renders the sections: `const sectionByName = this.layers.merge(scope, (layer) => layer.sections)` (asar `.../dsh-system-prompt/lib/index.js:364`); `merge` takes the global layer entries first and then overrides along the scope chain (`@deepseek-ai/dsh-scope/lib/index.js:177-178`).
- The section registration goes through `ScopedLayers.effect`: `const scope = scopeOf(ctx)`, `if (scope === void 0) layer = this.global` (`@deepseek-ai/dsh-scope/lib/index.js:189-195`). When the plugin row is mounted in the deployment root context the ctx carries no scope, so it registers into the global layer and therefore takes part in **every** assembly, including the member sessions composed from any preset combination.
- When `text` is a function it is called once per assembly, and the argument is the context of that assembly: `text: typeof section.text === "function" ? section.text(context) : section.text` (asar `.../dsh-system-prompt/lib/index.js:389`).
- An empty section is dropped during rendering (the `renderPrompt` contract: `@deepseek-ai/dsh-system-prompt/lib/types/index.d.ts:200-209`), so for non-member sessions this plugin does not change the system prompt by a single byte.

## Why the official preset-side slot is not a prerequisite for this decision

`@deepseek-ai/dsh-persona` is the official slot for a preset with a hardcoded role text: it registers the two sections `deployment:persona-prefix` / `deployment:persona-suffix` inside the scope it is mounted in, with the text taken from `config.prefix` / `config.suffix` (asar `.../dsh-persona/lib/index.js:36-47`), and it says of itself "this row is **scope-only**. Mounted inside an agent preset it shadows the deployment persona for that one session ... mounted globally it collides with the registry's own registration and fails loud" (lines 8-15 of the same file). Its text is static configuration; a capability computed at assembly time is not its business.

A member brief is dynamic text that varies per session, and a static `config.prefix` cannot hold the case of "the same preset, different members, each with its own brief"; a global dynamic section is therefore the natural slot for this decision. The persona row appears only as a carrier in the fallback plan.

## This plugin's implementation

- Pure matching: `memberBriefFor(context, view)` takes the session id from `context.agent.id` (falling back to `agent.sessionId` when missing), takes the newest `RunRecord` of that session, looks the definition up by `teamId`/`memberId`, and returns the `brief`; a deleted definition, a session that is not a member run, or an empty brief all return an empty string.
- The only host call: `registerMemberPromptSeam(ctx.systemPrompt, () => service.promptView())`, section name `dsh-agents:member-brief`, placed one slot after the deployment persona prefix; the ledger read happens at **assembly time**, so a brief changed between two turns takes effect in the next one.
- On a corrupted ledger `promptView()` returns an empty view, and a ledger problem never makes an ordinary user session turn fail.

## Known exceptions and the fallback design

- Exception one: the preset sets the persona section to `complete: true` (`@deepseek-ai/dsh-persona/lib/index.js:25-30`). The official assembly restores that section as the **only** section after the waterfall (the `PromptSection.complete` contract, `@deepseek-ai/dsh-system-prompt/lib/types/index.d.ts:63-69`), and this plugin's section is dropped. Such a preset declares "the system prompt is mine alone", and an injector cannot bypass it.
- Exception two: any other preset that registers a `complete` section, with the same effect.
- Fallback (if such presets become the norm): at **definition save time** materialize a lightweight preset package per member, write `$DSH_HOME/agent-presets/<member-preset-id>/`, mount a single `@deepseek-ai/dsh-persona` row whose `config.prefix` is the member brief, and compose the session with that preset id when the member runs; if the member also pins a preset of its own, copy the pinned preset's plugin row into this materialized preset and append the persona row after it, so the persona section still overrides by scope. The cost: saving a definition becomes a write operation, the preset registry has to be refreshed, and deleting a member must clean up the on-disk assets; `registerMemberPromptSeam` stays the only call site, switching is a change to that one function, and the ledger, the routes and the run order stay untouched.
- A whole-team run does not go through this decision: a teammate is an ordinary child session started by the captain through the native subagent, and this section only applies to member run sessions; the teammate's brief is written by the captain into the first segment of the spawn prompt, and the roster `team:squad` gives every member the full brief for exactly that reason.
- The Lead session of a whole team does not rely on the brief section: it wants "which members does this squad have, what is the goal of this run", and that part is registered as `team:squad` **context** (`ctx.systemPrompt.context`), so it is not affected by exception one/two above — `complete` restores the section, but the context still renders. The implementation is in `src/host/squad.ts` and in `registerSquadPromptContext` in `src/index.ts`.

## Verification

- `tests/member-prompt.spec.ts`: identity extraction (including the renamed-field fallback and the refusal to guess), the newest run per session, no injection after the definition is deleted, empty for a non-member session, the registration order and "one ledger read per assembly".
- Run: `pnpm --filter ./packages/dsh-agents test`.
