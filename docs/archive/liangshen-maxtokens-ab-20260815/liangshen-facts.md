# The Confirmed Fact Chain (2026-08-15)

## A. Screenshot conclusions (user/community experiments, direct chat/completions)
- tools absent / [] / tool_choice=none → "we need"
- tools>0 && tool_choice!=none(auto) → "let me" (the count and the names do not matter)
- A long prompt can override the protocol (the semantic path)
- tool_choice is a per-request switch with no memory across requests
- The default behavior of tool_choice on the gray-test/production builds may differ

## B. The modeltest experiment document (2026-08-14, the probe fixes max_tokens=1024)
- Pro: the first-turn tool catalog is a trajectory variable (bash+read→we; bash+glob→let me; a PTC run_code single tool→let me; 25 tools→let me)
- The influence comes from the "actually callable schema surface", not from a textual mention
- After a dynamic promotion (two tools in turn 1 → 25 tools in turn 2) the trajectory is kept (Need... without let me)
- The decisive experiment: after the anchoring, restoring the full tool set keeps the style (the official API environment)
- Flash is driven by the persona; Pro is driven by the tool surface

## C. The anchored-standard Issue #6 (2026-08-15, the official endpoint)
- The first-turn max_tokens is the strongest variable: 1024→26/32 (81%) we; 256000→0/5 let me; it is not monotonic (4096 flips, 8192 does not flip)
- Two-round verification: after the first turn anchors at 1024 and 256000 is released, the next turn still holds (we=1, letMe=0)
- The skill catalog injection (a skill-catalog user message of about 9KB) blocks it: 0/9 vs 81%
- The DSH identity headers modulate the dual-header probability: with the headers 4/7 vs without them 18/18 (p≈0.0016)
- Concurrent title requests have a weak effect
- A Chinese problem statement generally does not produce the "we need" fingerprint (there are counterexample data points)
- The server-side behavior drifts between 8-14 and 8-15 (under 256k, 8-14 is minimal-like, 8-15 is 0/5)
- The trap: requestProposal(persistedHeader) carries the maxTokens of the previous header into the next request, so it has to be stripped explicitly after the promotion

## D. The current state of the Liangshen mode implementation (~/.dsh/.agent-presets/liangshen)
- phase1: wire tools=[bash,str_replace_editor]; only the persona section; no context; only the user message
- Already stripped: skill-catalog, agent-instructions (deferredSources) [OK] prepend:true [OK]
- Not controlled: the first-turn maxTokens (it goes through the adapter default of about 256k/384k) [X]
- Promotion: anchorGate (the first block is we and there is no let me / a 4-step fallback / released at turn-end); promoteAfterFirstResponse [OK]
- After the promotion: the PTC run_code single tool + the persona appends cwd + the injection is delayed by 1 step
- Validation: stringList requires a non-empty array (an empty tool configuration is rejected, so the validation has to change)

## E. The DSH rc.6 harness facts
- The user's default provider=opencode-go (pi-ai openai-responses), reasoningEffort=max, the model deepseek-v4-flash (PTC in this session)
- pi-ai openai-responses: the tools field is only sent when immediate.length>0; toolChoice is passed through but DSH does not set it
- dsh-llm-pi-ai: options does not pass toolChoice through
- dsh-agent-loop: the tools are only sent when tools.length>0; the agent/request waterfall can change maxTokens; requestProposal has a stripping mechanism with adapterDefaults.maxTokens=true; the agent/pre-step waterfall exists
- dsh-llm-deepseek (the official adapter): it sends the x-deepseek-harness-user-id + session-id dual headers

## F. Local measurements (macOS + opencode-go)
- 27376e37 (liangshen): the first block is "We need review repo..." (we=1,letMe=0) [OK]; after the promotion, from #1 on it is immediately let me (I need... Let me...)
- That is the opposite of the "held after the promotion" of the modeltest official API → an environment difference (the opencode-go relay)
- The full baseline (262 sessions mixing presets): minimal-like is only 8.8% (but run_code/other forms are mixed in)
