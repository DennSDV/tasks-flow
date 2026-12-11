# The Liangshen Mode Adjustments for DeepSeek-V4.1 (community feedback x official new data, the screened edition)

> This document is an **incremental update** of [liangshen-v41-flash-optimization.md](liangshen-v41-flash-optimization.md) and it does not repeat its conclusions; it merges the community measurement feedback after the V4.1-Flash release of 2026-09-10 with the new data of the official model card / technical report, and it answers one question: **what should still be changed in the factory Liangshen mode so that DSV4.1 becomes more efficient and more powerful in real work.**
>
> How to read it: section 1 is the evidence list (what is trustworthy, what is doubtful); section 2 is the screening conclusion of "keep / overturn / add"; section 3 is the list of changes ordered by priority (P0 doable right now -> P2 needs verification); section 4 is the verification plan.

---

## 1. The evidence list (graded by trustworthiness)

### 1.1 Grade A: the official data (the model card / the technical report / the API docs)

| Fact | Value | The meaning for the Liangshen mode |
| :--- | :--- | :--- |
| The architecture | Causal Encoder-Decoder: the prefill activates 8B, the decode activates 16B; the KV cache is 890 B/token (a quarter of V4-Flash) | The cost of an input-heavy agent load drops sharply; the physical basis of the Liangshen "resident schema budget" still holds, but **the budget can be re-estimated** (see section 3 P1-3) |
| The training | 45T tokens pre-trained from scratch; the post-training SFT -> RL -> OPD, **the core change is in the data pipeline: the large-scale automatic synthesis of agent tasks/environments + the progressive rollout expansion** | The model's fit to an "extremely minimal native tool surface" is something the RL data produced, not a guess; this explains the direction of the scaffold comparison |
| The official scaffold comparison (the same model, N=8/N=3, max effort, a 1M context) | DeepSWE v1.1: mini-SWE 74.2 > **DSH Minimal 72.6** > DSH Standard 70.5 > Claude Code 69.8 > **DSH PTC 67.6**; TB 2.1: DSH Minimal 90.6 > mini-SWE 90.3 > Claude Code 88.0 > DSH Standard/PTC 85.8 | (i) **On V4.1, Minimal >= Standard > PTC**; (ii) the best of the comparison is actually mini-SWE and not DSH Minimal - the gap lies in the harness details, not in the "minimality" itself; (iii) PTC is last and the gap (-5.0/-4.8) is consistent with the V4 era, so **"the factory default ptc of the Liangshen mode" is a default that goes against the official data** (the old plan section 1.2 and the state block already admit that it was not measured) |
| The cost of the reasoning tiers | effort 25->100: DeepSWE 66.0->74.2, TB 2.1 82.4->90.6, the output tokens ~2.5x; **60-80 already restores most of the accuracy, and going to 100 at the end makes the trajectory 1.6-1.8x longer** | "max/high throughout" is the burning-money tier; the tiered thinking of the Liangshen mode (high for planning, low for execution) is the right direction, and **there is now an official basis to press the default tier into the 60-80 range** (see section 3 P1-2) |
| The long-context measure | The official code-agent evaluation uniformly uses a 1M window; the LongBench-V2 45.2 of V4.1-Base is still below the 51.5 of V4-Pro-Base | 1M is "usable" and not "remembering"; even after the window is stretched the remote information still depends on the sparse index recall - the near-field projection and the aggressive pruning of the Liangshen working context **remain necessary** |
| The weak points (admitted by the official side) | TB 3.0 30.0, TB 4.0 31.2, HLE 36.8, clearly behind Opus-5.0; HLE w/tools 63.9 catches up | The frontier long-chain tasks (TB3/4) are exactly the shape of real engineering work; **the weaker the model is at a frontier task, the more it depends on the anti-regression and the fact-closing discipline of the scaffold** - that is where the Liangshen mode makes its effort |
| The parameter surface | temperature=1.0, top_p=0.95 (the uniform setting of the official agentic evaluation); reasoning_effort continuous from 1 to 100 | The official evaluation is high-temperature sampling; do not quietly lower the temperature in the preset, or you leave the training/evaluation distribution |

### 1.2 Grade B: the high-consensus community feedback (cross-checked across several sources, the direction is trustworthy, the magnitude is doubtful)

| Feedback topic | Representative source | The mapping to the Liangshen mode |
| :--- | :--- | :--- |
| **The complaints of the level "basically unusable" about the real work of V4.1+DSH** | The DSH Discussions #6855 (the list of problems that erupted in a concentrated way after one day of measurement); r/DeepSeek "the coding quality does not match the speed" | The official benchmark (TB2.1 90.6) and the real experience are split apart - the split point is exactly the scaffold/configuration layer, which is the battlefield of the Liangshen mode |
| **The degradation of the thinking / the zero-output death loop (a long context + max effort)** | DSH #5976: under an extremely long context + max, v4.1-flash falls into a "self-urging idle loop", and **the same configuration did not relapse in 3083 steps of v4-flash**; the conclusion points to a generation degradation on the model side, but it exposes a gap in the guard layer "that a plugin can cover without touching the core" | The "reflection circuit breaker" of the Liangshen persona is the discipline layer; **what is missing is a runtime circuit breaker** (section 3 P0-2): #5976 proves that the pure discipline cannot stop a model-side degradation |
| **The death loop of the tool calls / the burning of the tokens, alleviated by lowering the tier** | r/DeepSeek 1whgo3e: after the thread went out of control, lowering the reasoning effort from max recovered it; it points the same way as the official tier cost data | It supports pressing the execution tier into the 60-80 sweet spot and making "automatically lowering the tier during a death loop" a runtime action (section 3 P0-2 + P1-2) |
| **The degradation of the reasoning_content (the "We need.../I need..." running-account reasoning)** | DSH #6509: it is suspected that the identity/system prompt changes the reasoning mode; #5971: the reasoning_content itself degrades | It points to **the identity declaration of the system prompt affecting the reasoning shape of V4.1** - the direction of the Liangshen mode insisting on a minimal persona is indirectly confirmed, but every discipline wording of the persona should be examined for "does it induce the running-account reasoning" (section 3 P1-4) |
| **The "forgetting" of a long conversation** | r/DeepSeek 1wlssvo: the context is continuously lost as the conversation grows | It corroborates the long-context measure of section 1.1: under the sparse index architecture the remote recall is discounted anyway; **the near-field projection of the working context has to be upgraded into a "key fact ledger"** (section 3 P1-1) |

### 1.3 Grade C: the feedback of a single source or that cannot be cross-checked (only a diagnostic clue)

- The item-by-item problem list in the body of #6855 (the full-text retrieval was blocked by the anti-scraping, only the overall tone of "basically unusable after one day of measurement" and some headline-level information are confirmed);
- The complaints about "the drop in the writing quality" and "the role-play breakdown" and the like, which are unrelated to the coding scenarios - they are unrelated to the Liangshen mode and are not taken into account;
- The community comparison run of "V4.1 is 3x faster and saves 43% of the tokens" (retold by deepseekagent.io): **that run did not complete all the subtasks, the completeness is not comparable, so it cannot be used as evidence of a gain**.

---

## 2. The screening conclusion: what to keep, what to overturn, what to add

### 2.1 Keep (the new evidence strengthens it instead)

1. **The mild Tool Paging + tool_activate + the LRU cap of 3**: it has the double endorsement of the grade B "forgetting" and the grade A sparse index architecture; the only change is to **switch it back on** (the factory pagedToolPatterns is an empty array today, which effectively disables the core mechanism of the plan, see section 3 P0-3).
2. **The reflection circuit breaker / the action orientation / the YAGNI and PDCA persona disciplines**: the death loop shape of #5976 is exactly a "closed derivation with no new facts", so the direction of the discipline is right (but not enough, see section 2.3-1).
3. **The near-field projection of the working context**: the discounted remote recall is an architectural fact, and the terminal window is a deterministic hit.
4. **Not tracking the namespace::function mapping**: no new evidence shows that the DSML training distribution of V4.1 requires it; the status quo is kept until the upstream provides it.

### 2.2 Overturn or correct (it conflicts with the old plan / the old defaults)

1. **"The factory default ptc" has to end.** The official comparison re-measured on V4.1 still shows Minimal/Standard beating PTC; the old plan document admits that this default was "not measured and goes against the cited data". **The correction direction: the default becomes both** - the native list is directly callable on the wire (keeping the surface that the official data supports), and run_code stays resident as the exit for the specialized computation and the concurrent batch processing. This is more stable than the pure native that the old plan imagined: under both the native calls carry the daily work, PTC only intervenes when the model chooses it, the switching cost is the lowest and it can be rolled back per session; the final default is decided by the three-way A/B of section 4.
2. **"The execution tier = low" of the old idea needs to be revised upward.** The official V4.1 data marks the sweet spot at 60-80; the low tier is associated in the community feedback with the feeling of "lazy, forgetting the instructions" (grade C, be careful). The correction: the execution tier default enters the **high (~75) sweet spot**, the planning/review tier stays at high, and the tier is temporarily lowered only when the circuit breaker detects a death loop signal (section 3 P0-2/P1-2).
3. **The old ledger of the pruner still holds**: the factory 8192/4096/1024 and the plan 4096/1500/500 do not match. The grade A KV compression evidence supports the aggressive pruning, but the "unusable" complaints of the #6855 kind warn that **over-pruning loses the important error tail**. The correction takes the middle tier **4096/2048/1024** and lists "the exit code + the stderr tail" as the non-prunable keep zone (section 3 P0-4).

### 2.3 Add (not in the old plan, pointed at directly by the evidence)

1. **The runtime degradation circuit breaker**: the core lesson of #5976 is "when the model side degrades, the discipline and the persona both fail, and the only effective thing is an external interruption". It can be implemented inside the preset: subscribe to the turn events, detect "N consecutive turns with zero tool calls and the thinking tokens over the threshold" or "the same tool failing M times in a row with the same arguments" -> inject a circuit-breaking message + temporarily lower the reasoning effort by one tier + optionally pause the loop and hand it back to the user. **This is the highest priority new item of this round.**
2. **The key fact ledger (Fact Ledger)**: for the "forgetting", the working context currently only projects the plan-mode/namespaces/todo; it is upgraded to allow the model to register "the hard user constraints, the confirmed architecture decisions, the paths that already failed" as single-line facts through a dedicated lightweight tool, projected near-field and rebuilt with the event stream. The physical basis: the terminal local window is the only remote that V4.1 hits deterministically.
3. **A lightweight health check of the thinking shape**: #6509/#5971 show that the running-account reasoning is observable. There is no need to parse the reasoning content (and it is not obtainable either), but the sliding mean of the "thinking length / output ratio" per turn can be counted and merged into the circuit breaker signal when it is abnormal.

---

## 3. The list of changes (ordered by priority)

### P0 - doable right now (purely inside the preset, the evidence is closed)

| # | Change | The basis | The landing place |
| :- | :--- | :--- | :--- |
| P0-1 | **The default presentation becomes both** (ptc -> both), native/ptc stay optional | The scaffold comparison of section 1.1; the old document admits that the default was not measured | The DEFAULT_PRESENTATION of [index.ts](../../packages/dsh-liangshen/src/index.ts), the schema default, the default of the settings card; synchronize the state block of the two documents |
| P0-2 | **The runtime degradation circuit breaker v1**: it detects the consecutive zero-output long-thinking turns and the repeated failures with the same arguments; on a trigger it injects the circuit-breaking prompt and temporarily lowers the tier | #5976 (a model-side degradation needs an external force); the tier lowering of r/DeepSeek | A new guard.mjs line (it subscribes to the turn/dispatch events, it only reads the event stream, and it lowers the tier through the agent/request water level) |
| P0-3 | **Restore the mild paging as the factory default**: the factory value of pagedToolPatterns is ['mcp__*'] (it is [] today) | The sparse index architecture of section 1.1 + the "forgetting" of section 1.2 | The tool-catalog line of [agent.cordis.yml](../../packages/dsh-liangshen/presets/liangshen/agent.cordis.yml) (the sync source is the factory value inside the package, it has to be changed together) |
| P0-4 | The pruner becomes **4096/2048/1024**, the stderr/exit code tail is non-prunable | The compromise of section 2.2-3 | The compaction group of agent.cordis.yml |

### P1 - doable this week (inside the preset, the accompanying tests are needed)

| # | Change | The basis | The landing place |
| :- | :--- | :--- | :--- |
| P1-1 | **Fact Ledger**: the working context gains the "registered key facts" field (folded from the event stream, the model registers/revokes through a dedicated lightweight tool) | The forgetting of section 1.2 + the terminal window of section 1.1 | [working-context.mjs](../../packages/dsh-liangshen/presets/liangshen/working-context.mjs) + a new fact-ledger line |
| P1-2 | **The re-calibration of the effort tiers**: planning high / execution high sweet spot (not low) / review high; a death loop signal triggers a temporary -1 tier (driven by P0-2); autoEffortByPhase still defaults to off, but the settings card text is updated to "enabling it is recommended" | The 60-80 sweet spot of the official data; the risk of the low tier |
| P1-3 | **The re-estimation of the resident schema budget**: after the KV compression to a quarter, the maxResidentTokens 6000 threshold is raised and it becomes "recommend paging when the limit is exceeded instead of a one-shot warning flood"; the actual token count of the factory list is measured again | The architecture data of section 1.1 | The maxResidentTokens logic of the tool-catalog |
| P1-4 | **The re-examination of the persona wording**: every discipline wording is checked for whether it induces a "We need..." running-account reasoning; "the concurrent exploration" is rewritten as a purely action-oriented expression (several independent calls can be issued within one turn), and every wording that leads the narrative reasoning is removed | The influence of the identity prompt on the reasoning shape (#6509, direction grade B, magnitude grade C) | The persona section of [minimal-prompt.mjs](../../packages/dsh-liangshen/presets/liangshen/minimal-prompt.mjs) |
| P1-5 | **The catalog wording of the both mode**: it states that "the native direct call comes first, and run_code is only for the programmatic batch processing / the concurrent fan-out / the heavy computation", so that the model does not stuff everything back into run_code under both | The mechanism of PTC being last in the scaffold comparison (the syntax complexity / the error chain) | The catalog rendering of the tool-catalog |

### P2 - decide after the verification (run the data first, then change)

| # | Item | The verification method |
| :- | :--- | :--- |
| P2-1 | **The three-way A/B of both / native / ptc**: the official comparison has no both tier, so who is the best on V4.1 has to be measured by ourselves | The seed set liangshen-v41-flash.json of [benchmark-live-run.mjs](../../packages/dsh-liangshen/tools/benchmark-live-run.mjs), run the three sides on a unified baseline and compare the completion rate/the timeouts/the tokens/the cost |
| P2-2 | The circuit breaker thresholds (the consecutive turn count N, the repeated failure count M, the thinking token threshold) | Calibrate with the replay of the sessions of the #5976 shape; a false negative is better than a false positive - interrupting a real long thinking is more harmful to the experience than a death loop |
| P2-3 | The final default of the execution tier (60/70/75 or the tier id mapping) | Run the tier dimension in the same matrix as P2-1 and take the "smallest token point with no drop in the completion rate" |
| P2-4 | Whether the instructionSource default stays on the host or moves to the system prompt | The A/B: the retention rate of the AGENTS.md constraints in a long session x the KV prefix hit rate |

### Explicitly not done

- **Not** doing the namespace::function mapping (keeping the original judgment, no new evidence);
- **Not** touching the shell / the persistent terminal plan (no related feedback for V4.1);
- **Not** chasing "lowering the default temperature" - the official evaluation setting is temperature=1.0, and deviating leaves the training distribution;
- **Not** falling back to the 4-tool closed Minimal (the pain of the unreachable MCP in real work has not changed).

---

## 4. The verification plan

1. **First run the three-way matrix of P2-1** (both/native/ptc x the fixed seed set), and use the real completion rate to decide the default of P0-1; if both is not better than native, P0-1 falls back to native.
2. **The offline calibration of the circuit breaker** (P2-2): collect the session logs of the community feedback shape (the zero-output turns, the repeated failure sequences) and replay them to fix the thresholds.
3. **The long-session forgetting test**: build a session of 100+ turns with 3 hard constraints established in the middle, run it 3 times with the Fact Ledger on and off, and count the constraint adherence rate.
4. **The cost regression**: after all the changes are merged, compare the total tokens and the cost before and after the change on the same task set - the goal is no drop in the completion rate and no rise in the tokens (the effort sweet spot and the circuit breaker should bring a net drop).

---

## 5. The landing state (2026-09-20, at the time this document was finalized)

The following items have been merged into `dsh-liangshen` and are released with the preset inside the package (the factory value inside the package is the source of truth, and the settings interface can overwrite the `presentation` and the guard switches):

| The document item | The state | The implementation |
| :--- | :--- | :--- |
| P0-1 the default `presentation: 'both'` | Landed | The `DEFAULT_PRESENTATION` of [index.ts](../../packages/dsh-liangshen/src/index.ts), the schema default, the tool-catalog line of [agent.cordis.yml](../../packages/dsh-liangshen/presets/liangshen/agent.cordis.yml) |
| P0-2 the runtime degradation circuit breaker | Landed (the thresholds are calibrated on the 384K scale) | [guard.mjs](../../packages/dsh-liangshen/presets/liangshen/guard.mjs): a two-rung stall detection - **the single-step runaway rung** (a single reasoning >=8000 characters with zero output, it triggers after 1 step, it targets the runaway shape of the official V4.1 MAX OUTPUT of 384K, it intercepts at the first step) and **the slow-burn rung** (4 consecutive steps of real reasoning with zero output, each >=200 characters, it catches the small-step idle loop); the idle rung (3 consecutive failures with the same arguments). After a trigger a `[Circuit Breaker]` message is injected before the step and the reasoning tier is lowered by one tier through `agent/request` (max->high->low, a window of 3 requests); without a signal it is a pure pass-through. **Five parameters are in the plugin settings interface**: `guardEnabled` (the master switch), `guardSensitivity` (three sensitivity levels: conservative x1.5 / balanced / aggressive x0.5, balanced by default), `guardStallReasoningChars` (the **override** of the single-step runaway character threshold, by default adaptive to the reasoning tier: max 8000 / high 12000 / low 20000), `guardGlobalStallCap` (the **override** of the consecutive step count of the slow burn, 4 by default), `guardEchoFailures` (the **override** of the consecutive failures with the same arguments, 3 by default), all of them effective as declared. The thresholds are adaptive following the A+D plan: the A tier follows reasoningEffort through the table, the D tier scales the sensitivity as a whole, and where a fine-tuning field is set the user wins |
| P0-3 the paging factory default on | Landed | `pagedToolPatterns: ['mcp__*']` in agent.cordis.yml, plus the previously missed `tool-activate` line |
| P0-4 the pruner 4096/2048/1024 | Landed | The compaction group of agent.cordis.yml |
| P1-1 the Fact Ledger | Landed | [fact-ledger.mjs](../../packages/dsh-liangshen/presets/liangshen/fact-ledger.mjs) (the `fact_register` tool, the append/revoke are both folded from the event stream) + the `key facts:` field of the working-context rendering |
| P1-2 the dynamic effort tiers | Landed in the corrected form | The permanent tiering is not restored (the deletion decision of 2026-09-17 is kept); the one-off tier lowering on a circuit breaker trigger is merged into the guard, see the [Agent Note correction](../../.agents/notes/implemented/simplification/2026-09-20-liangshen-guard-triggered-reasoning-stepdown.md) |
| P1-3 the re-estimation of the budget | Landed | `maxResidentTokens` 6000 -> 8000 (the KV cache of V4.1 is a quarter, so the same load takes a quarter of the index slots) |
| P1-4 the re-examination of the persona wording | Landed | The persona section of agent.cordis.yml: Thinking Disruption drops the `</think>` tag reference, Action-Oriented is tightened, and Parallel Inspection is rewritten as a purely action-oriented expression |
| P1-5 the both mode catalog wording | Landed | The first line of `BOTH_PROGRAM_LINES` of the tool-catalog becomes "the native direct call comes first, and `run_code` is only for the programmatic batch processing / the concurrent fan-out / the multi-step data shaping" |

### The P2 verification manual (not run yet)

1. **The three-way presentation matrix (P2-1)**: `LIVE_VARIANTS` already covers the three sides `B` (the factory both baseline) / `T` (ptc) / `N` (native). Run:
   ```sh
   cd packages/dsh-liangshen
   node tools/benchmark-live-run.mjs --tasks tools/tasks/liangshen-v41-flash.json --groups B,T,N,M --repeat 3 --max-sessions 60 --budget-usd 5 --out .benchmark-results
   node tools/benchmark-report.mjs .benchmark-results
   ```
   The decision criterion: if the completion rate of `both` is not better than `native`, P0-1 falls back to `native`; if `ptc` unexpectedly overtakes, the task shape is recorded and discussed again.
2. **The calibration of the circuit breaker thresholds (P2-2)**: collect the exported sessions of the #5976 shape (the consecutive zero-output long thinking, the repeated failure sequences with the same arguments), and measure the real "stall step length x thinking characters" distribution with `node tools/analyze-session.mjs <session.jsonl>`. The factory thresholds are already calibrated on the 384K official MAX OUTPUT scale (a single-step runaway of 8000 characters triggers after 1 step / the slow burn of 4 steps x 200 characters / 3 failures with the same arguments / a tier-lowering window of 3 requests / a cooldown of 5 steps), and the calibration goal is **to review that the two rungs neither miss on the real trajectories nor interrupt falsely** - the thresholds are adjusted directly **in the plugin settings interface** (`guardSensitivity` scales it with one click, or `guardStallReasoningChars` / `guardGlobalStallCap` / `guardEchoFailures` override it finely, all effective as declared), or through the config keys of `guard.mjs` (`stallSteps` / `stepDownRequests` / `refireCooldownSteps` are adjustable only inside the preset); do not change the code for the calibration.
3. **The long-session forgetting test (P2-3 -> now the Fact Ledger acceptance)**: build a session of 100+ turns with 3 hard constraints established in the middle, run it 3 times with `fact_register` on and off, and count the constraint adherence rate; the expectation is that with the ledger on the constraints stay visible throughout in the `[Working Context: ...]` line.
4. **The cost regression**: compare the total tokens and the cost on the same task set before and after the change; the goal is no drop in the completion rate and no rise in the tokens (the circuit breaker should save a net amount of tokens on the degradation episodes).

### The notes before the verification

- A change of the `presentation` of the preset or of the guard switches is redeclared immediately after the host submits it, it takes effect for the sessions created afterwards and it does not need a service restart; only a change of the `agent.cordis.yml` that ships with the package needs a plugin reload (restarting the DSH service, the discipline of this repository: an agent does not restart the service by itself);
- The tier lowering action of the `guard` only covers the three named tiers `max/high/low`; a numeric tier (such as 75) and `off` are not intervened with;
- The sessions that already use the old preset do not automatically get the guard/fact-ledger - only a new session combines the new preset.
---

## Appendix: the evidence sources

- Official: [The V4.1-Flash release announcement](https://www.deepseek.com/en/news/deepseek-v4-1-flash/) - [The model card (HuggingFace)](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash) - [The API Change Log 2026-09-10](https://api-docs.deepseek.com/updates/) (it contains the scaffold comparison and the tier cost setting)
- Community: [DSH #6855 "v4.1 flash + dsh has many problems"](https://github.com/deepseek-ai/deepseek-harness/discussions/6855) - [DSH #5976 the thinking degradation loop of an extremely long context](https://github.com/deepseek-ai/deepseek-harness/discussions/5976) - [DSH #5971 the degradation of the reasoning_content](https://github.com/deepseek-ai/deepseek-harness/discussions/5971) - [DSH #6509 the identity prompt affecting the reasoning mode](https://github.com/deepseek-ai/deepseek-harness/discussions/6509) - [r/DeepSeek: lowering the effort solves the tool loop](https://www.reddit.com/r/DeepSeek/comments/1whgo3e/) - [r/DeepSeek: v4.1 forgets](https://www.reddit.com/r/DeepSeek/comments/1wlssvo/) - [r/DeepSeek: speed great, coding wasn't](https://www.reddit.com/r/DeepSeek/comments/1wgbwat/)
- Third-party compilation: [the deepseekv4guide full benchmark table (including the tier cost)](https://deepseekv4guide.org/guides/v4-1-flash-benchmarks) - [the deepseekagent.io harness comparison](https://deepseekagent.io/guides/deepseek-v4-1-flash-vs-v4-flash-harness) (the community comparison run it cites is not comparable in completeness, so this document does not take its gain magnitude into account)
