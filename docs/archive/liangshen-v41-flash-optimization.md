# The Liangshen mode's native architecture optimization and refactoring plan for DeepSeek-V4.1-Flash

> The implementation status (updated on 2026-09-20): this plan has been fully landed by `dsh-liangshen` - the three-state `presentation` configuration (**the factory default is `both`**: the native catalog lives side by side with `run_code`, the native direct call takes priority and `run_code` is used for the programmatic batch processing and the concurrent fan-out; when the code runtime is missing it falls back to `native` with a one-time warning), the mapping of the old key `ptcPresentation` with a warning, the retirement of the anchoring of `anchorTools` in the first turn, the gentle Tool Paging **enabled by default** (`pagedToolPatterns: ['mcp__*']`, the activation through `tool_activate({ namespace })`, an LRU cap of 3, the activation state rebuilt from the persistent event stream, the compaction and the restore being safe), the §4.3 persona discipline (the copy was reviewed again on 2026-09-20: the wording that induced a running-account style of reasoning was removed and the concurrent exploration was rewritten as a pure action statement), the `tool-result-pruner` **4096/2048/1024** (it guards the sparse index slots and preserves the error tail and the exit code), the win32 temporary shell discipline line, the nearby projection of the working context (the plan mode/the active namespace/the ongoing todo/the registered facts), and the two new additions of 2026-09-20: the **runtime degradation circuit breaker `guard`** (a two-rung stall detection: a single reasoning step of >=8000 characters with zero output triggers after one step + a slow burn of four consecutive steps of real reasoning with zero output, plus a same-parameter failure idle loop; it triggers once per episode: it injects the circuit-break message and temporarily steps the reasoning tier down by one, and it never rewrites the request without a signal - answering DSH #5976, with the threshold calibrated to the scale of the official V4.1 MAX OUTPUT of 384K) and the **key fact registry `fact_register`** (it registers the hard constraints/the confirmed decisions/the failure paths and projects them into the local attention window every step along with the working-context line - answering the V4.1 long-session forgetting). The namespace presentation of §2.3 landed in a form that is achievable inside a preset: the tools of the paginated families that are activated are grouped under the title `namespace `<name>` (activated):` in the catalog; the resident set budget of §3.1 landed as `maxResidentTokens` (the default is **8000**, recalibrated against the KV compression of V4.1 - its KV cache is 1/4 of the one of V4-Flash, so the same schema load only occupies 1/4 of the sparse index slots) as a one-time warning guard; the output discipline of §4.1 was written into the persona body as a single `Bounded Output` rule; the stable prefix invariant of §4.5 is guarded by the regression test of `minimal-prompt`. §7.3 (the dynamic reasoning_effort) was reviewed on 2026-09-20: the resident tiering mechanism keeps the deletion decision of 2026-09-17, but the **one-time tier step-down on the circuit-break trigger** is restored as an action of the guard (see `.agents/notes/implemented/simplification/2026-09-20-liangshen-guard-triggered-reasoning-stepdown.zh.md`); §7.4 (the concurrency scheduling barrier) was verified to **not be an upstream requirement at all** and landed inside the preset (`tool_activate` and `fact_register` both declare `isConcurrencySafe`). Only §7.1 (the `namespace::function` mapping) really needs the DSH core support: the outbound tool name has to be rewritten in the schema projection layer of `dsh-tools`, a plugin cannot replace it; the plugin side can only do the inbound alias tolerance and the gain is limited, so it is not implemented. **The default presentation changed from `ptc` to `both`**: the original default was an untested trade-off and it was the opposite of the official cross-comparison cited in §1.2 (ptc is 5.0 lower on DeepSWE v1.1 and 4.8 lower on Terminal-Bench 2.1); `both` keeps the native side that the official data supports while letting `run_code` live alongside as a specialized computation outlet, and the catalog copy states plainly "the native direct call takes priority". The final default is decided by the evaluation matrix of §6 (the three sides `both`/`native`/`ptc`), see [liangshen-v41-community-feedback-update.md](liangshen-v41-community-feedback-update.md) §4.
## 1. The background and the real engineering pain points

### 1.1 The historical cause and the shattering of the "PTC assumption"
The core mechanism of the Liangshen mode (`dsh-liangshen`) was previously: the first turn uses the basic tool set (`[bash, str_replace_editor, exit_plan_mode, skill]`) for the Native anchoring, and from the second turn on it is unconditionally promoted, or promoted once the conditions are met, to PTC (Programmatic Tool Calling, the code-run mode, which only exposes `run_code` on the wire).

This architecture was originally formed around an unofficial assumption of the community about the early behavior of the DeepSeek model family; its core logical assumptions were:
1. An extremely simple Persona prevents the model from producing excessive courtesy and a scattered attention;
2. The PTC mode lets the model write a program that chains the execution of multiple tools, reducing the multi-turn round trips and the context Prefill overhead;
3. The first Native turn establishes the thinking paradigm, and the second PTC turn releases the complex code orchestration capability.

### 1.2 The disconnect between the official benchmark data and the real engineering
The "DeepSeek-V4.1-Flash Technical Report" published in September 2026 and the subsequent engineering practice revealed two mutually disconnected objective facts:

1. **The performance degradation of PTC under the official benchmarks**:
   In the strictly constrained official Agent Scaffolds (the agent scaffolding) horizontal evaluation (N=8/N=3, Max Reasoning Effort=100, a 1M context):
   - **DSH Minimal (the official purely minimal native one)**: 72.6% on DeepSWE v1.1 (the best), 90.6% on Terminal-Bench 2.1 (the best);
   - **DSH Standard (the standard native one)**: 70.5% on DeepSWE v1.1, 85.8% on Terminal-Bench 2.1;
   - **DSH PTC (the code-run mode)**: it drops to **67.6% on DeepSWE v1.1 (a large drop of 5.0%)** and **85.8% on Terminal-Bench 2.1 (a drop of 4.8%)**.
   The official data confirms it directly: in the code agent scenarios the PTC mode performs significantly worse than the officially recommended native mode because of the syntax complexity, the Promise wrapping and the lengthened error propagation chain.

2. **The real engineering cannot go back to a "closed four-tool minimalism"**:
   The official Minimal reaches the high score of 72.6% because the closed-book SWE-bench test tasks are uniform (running pytest inside an isolated repository and rewriting a single file), only 2~4 tools are exposed to the whole field and the model has no chance of picking the wrong tool.
   However, in the real engineering the developers rely heavily on a rich extension ecosystem:
   - **The external MCP services** (such as the `mcp__codegraph__*` code graph, the database, GitHub, the browser);
   - **The built-in feature plugins** (such as the `dsh-task-board` task board, the `dsh-git-graph` graph, the `dsh-ssh` remote session);
   - **The dynamic skill library** (`dsh-skill-explorer`, the custom Skills).
   Going back to "a purely minimalism that rigidly holds to 4 tools" would make all the external MCPs and plugins physically unreachable; and blindly laying out dozens of tools flat into the Native Wire would cause a serious context inflation.

---

## 2. A deep analysis of the underlying physical mechanism of V4.1-Flash

Combining the network structure of V4.1-Flash, the open source implementation (`encoding.py`) and the attention papers, the refactoring has to be built on the following underlying physical facts:

### 2.1 The physical root of the attention decay: CSA2 compressed sparse attention (890 Bytes/Token)
DeepSeek-V4.1-Flash has greatly reduced the KV cache size compared to its predecessors, using the **CSA2 (Compressed Sparse Attention 2)** mechanism:
- **An extremely narrow local sliding window**: the local dense attention window has only **128 raw tokens**;
- **Extremely limited sparse index slots**: the global attention relies on a sparse indexer and each query retrieves only **Top-K = 512 compressed blocks (Compressed Entries)**;
- **A two-level hierarchical indexer (Two-Level Indexer)**: the retrieval candidate pool of the deep decoder layers is rigidly locked to the candidate pool selected by the first-level Full-mode indexer.

**The engineering harm**:
If naively 30~50 MCP/plugin tools are laid out flat into the Native Wire, every tool contains a verbose JSON Schema and the tool definitions alone can consume 15,000 to 30,000 tokens. Under the physical constraint of CSA2 having only 512 Top-K index blocks, **the static tool definitions directly take over the vast majority of the sparse index slots**. As a result the key architectural instructions and the early business constraints of the actual conversation are physically detached from the context in the deep decoding, which triggers a cliff-like loss of attention.

### 2.2 The mechanism of the thinking death loop: the RL reward bias and the closed deadlock without factual input
- **A strong reward for self-correcting reflection (Self-Correction Bias)**: V4.1 inherits the reinforcement learning training paradigm of R1 and V3.2, and the model has a very high positive reward bias towards "self-doubt and re-derivation" while it derives in the thinking area (`<think>`);
- **A closed derivation deadlock**: in the Native interaction, when a tool returns an unexpected result (such as a symbol that is not found or a command that errors), the model easily tries to guess the state of the system out of thin air in the thinking area. Since the thinking area is a closed system and cannot obtain new facts, the model falls into a logical loop of repeated hypotheses and refutations;
- **A high reasoning_effort tier forcing the long thinking**: V4.1 introduced a numeric reasoning effort parameter from 1 to 100 (the default high: 75 or max: 100). In an ordinary single-step operation (such as reading a file or checking a branch), an excessive reasoning budget forces the model to produce a large amount of thinking tokens, which induces a meaningless long deliberation and a death loop.

### 2.3 The official native asset: the Tool Namespaces mechanism
In the officially open sourced `encoding.py`, DeepSeek clearly built in the tool namespace specification:
```xml
<｜DSML｜ calls>
<｜DSML｜ invoke name="namespace::function">
<｜DSML｜ parameter name="param" string="true">value</｜DSML｜ parameter>
</｜DSML｜ invoke>
</｜DSML｜ calls>
```
The model naturally fits the structured multi-tool invocation based on `namespace::function` during the training phase and has an innate cognitive ability to converge the tool selection per domain.

---

## 3. The ultimate redo plan: the Next-Gen "hierarchical namespaces + progressive discovery" native architecture

The new architecture completely leaves behind the binary thinking (neither falling back to the closed 4-tool Minimal nor escaping into the fragile PTC script execution) and establishes an industrial-grade architecture with the Native DSML as the backbone, the hierarchical namespaces isolated and the on-demand progressive activation:

```
+---------------------------------------------------------------------------------+
|                      DeepSeek-V4.1-Flash Native execution bus                    |
+---------------------------------------------------------------------------------+
       |                                                    |
       v                                                    v
[1. The resident core development tool set (Core Native Set)]  [2. The native namespace mapping of the external MCP plugins]
- shell::bash                                  - codegraph::explore
- fs::read / edit / write                      - github::create_issue
- search::glob / grep                          - ssh::exec
- agent::ask_user / todo_write                 - docker::ps
  (about 1500 tokens, guarding the CSA2 512 index slots)     (isolated through namespace::tool)
       |                                                    |
       +----------------------------------------------------+
                                 |
                                 v
                 [3. The "progressive discovery" of the low-frequency/massive tools (Tool Paging)]
                 - the context keeps an extremely simple one-line capability catalog (Tool Catalog)
                 - tool_activate mounts the target namespace on demand
                                 |
                                 v
                 [4. The correct demotion of PTC: the specialized computation skill (run_code)]
                 - demoted to an ordinary atomic tool, not the main interaction pipe
                 - dedicated to the massive read-only concurrency and the high-density math/data algorithm computation
```

### 3.1 The core layer design

#### Layer one: the resident core Native tool set (Core Working Set)
The core system tools with the highest frequency and the widest generality stay resident on the wire and keep the Native presentation for their whole lifecycle:
- The file operations: `read`, `write`, `edit`
- The retrieval awareness: `glob`, `grep`
- The terminal execution: `bash`
- The task control: `ask_user_question`, `todo_write`
- **The budget control**: the schemas of the core tools are strictly controlled at about 1500 tokens, which ensures that they do not impact the 512 Top-K index pool of CSA2 while satisfying 90% of the basic development needs.

#### Layer two: the "native namespace mapping" of the external MCP plugins and the extension tools
The distorted practice of proxying the MCP calls through a TypeScript SDK inside `run_code` is completely abolished. The registered MCP services are mapped directly to namespace tools through the official specification:
- The CodeGraph MCP is mapped to: `codegraph::explore`
- The Git extension is mapped to: `git::graph`, `git::commit`
- The SSH plugin is mapped to: `ssh::connect`, `ssh::exec`
- **The gain**: the model output naturally conforms to the `<｜DSML｜ invoke name="codegraph::explore">` syntax it was RL-aligned to and enjoys the factory-level parameter validation and the precise invocation.

#### Layer three: the "on-demand progressive activation (Progressive Tool Activation)" of the massive MCP/extension tools
When a developer has integrated dozens of external tools, **registering all the schemas into the wire in one go is forbidden**:
- **The catalog summary index**: a compact tool catalog is injected into the session context (each tool keeps only its name and a one-line summary, taking a few hundred tokens);
- **The dynamic activation**: the lightweight built-in tool `tool_activate({ namespace: "..." })` is introduced. When the task needs to operate on a specific domain (such as the Kubernetes orchestration or the database operations), the model explicitly activates that namespace and only the complete schema of that namespace is mounted on the wire of the following turns;
- **The gain**: the schema inflation is completely cut off, the noise of tens of thousands of tokens is suppressed to a few hundred tokens and the attention slots of CSA2 are physically preserved.

#### Layer four: the correct positioning of PTC - the demotion from "the main execution channel" to "a specialized computation tool"
- The session-level PTC switch is completely cancelled (the forced `presentAs('ptc')` is removed);
- `run_code` (or `code_eval`) is kept as an **ordinary resident Native tool** mounted on the wire;
- **The daily interaction**: the file modifications, the command executions and the MCP queries all use the Native tools directly;
- **The specialized scenarios**: only when it faces a local high-density algorithm derivation, a large batch of text regex filtering or a multidimensional matrix computation does the model actively call the `run_code` tool to write and execute a script;
- **The gain**: it keeps both the robustness of the Native single-step exploration and the computing power support of the code executor.

---

> The original "Layer five: the native DSML multi-step concurrency" was deleted: the multi-call concurrency is the scheduling responsibility of the host (see §7.4, not implemented) and there is no corresponding implementation on the preset side; and the factory default is `ptc`, so there is no "the model directly outputs several native invokes in a single reply" scenario on the main path of the session.


## 4. The supporting context engineering and the anti-decay measures

In order to completely solve the "thinking death loop" and the "long-range attention decay" under the non-PTC native interaction, the plan implements the following key configurations as its accompaniment:

### 4.1 The aggressive pruning of the historical tool outputs (guarding the 512 index slots)
In the `compaction` group of `agent.cordis.yml`, the `tool-result-pruner` policy is adjusted:
```yaml
- id: tool-result-pruner
  name: '@deepseek-ai/dsh-compaction-tool-result-pruner'
  config:
    thresholdChars: 4096      # lower the trigger threshold, strictly prevent the large text from taking over index_topk
    headChars: 1500           # keep the effective head
    tailChars: 500            # keep the exit code or the ending summary
```
A hard constraint of the working discipline: it is forbidden to run a command that produces a massive log naked in bash; it has to be combined with grep/head/tail for a streaming pipe filter.

### 4.2 The nearby state projection at the tail (Recency Projection)
It exploits the 128-token local sliding window that V4.1 physically hits absolutely, and injects an extremely simple state snapshot at the tail of the latest message during the pre-step phase:
```text
[Working Context: Step 3/5 | Current Goal: Fix auth logic | Active Constraints: Strict TypeScript, no external deps]
```
It bypasses the remote two-level index filtering of CSA2 and achieves a 100% hard attention direct hit.

### 4.3 The reshaping of the Persona's "action trigger and reflection circuit-break criteria"
The built-in working discipline of the Persona is restructured and the hard terminators are made explicit:
```text
You are a helpful software engineer assistant.

- Thinking Disruption: Do not repeat reasoning on the same hypothesis more than twice. If necessary facts are missing, immediately close </think> and call native inspection tools (read, grep, bash) instead of speculating in thought.
- Action-Oriented: Thinking must focus solely on determining the next concrete operation. Do not mentally pre-rehearse full code implementations. All correctness verification must be conducted against actual tool outputs during the execution phase.
- Development Standard: Follow YAGNI and the PDCA loop. Each step verifies a single assumption. Do not write redundant comments.
```

### 4.4 The tiered adjustment of the API reasoning_effort
It exploits the numeric reasoning budget from 1 to 100 supported by V4.1 Flash:
- **The planning and architecture design phase (Plan Mode / Task Init)**: keep `reasoning_effort: 75` (or 80) and give a sufficient global derivation space;
- **The ordinary tool execution phase (Execution Turns)**: downgrade `reasoning_effort` to **`40 ~ 50` (or the "low" level)**;
- **The effect**: the token space in which the model is forced to deliberate at length during a single tool call (such as reading a file or running a test) is taken away, which eliminates the low-level death loop at the root.

### 4.5 The strict maintenance of a zero-jitter prefix KV cache of the Causal Encoder-Decoder
The extremely simple Persona and the built-in `workspace-instructions` (`AGENTS.md` chain) in the `system-prompt` mode are kept absolutely stable byte for byte, which guarantees a 100% static hit of the hidden state of the CED encoder into the global KV cache of the decoder and eliminates the sparse index jitter caused by a prefix change.

---

## 5. The comparison table of the architecture evolution and the configuration changes

| The architecture dimension | The current state (the original Liangshen mode) | The new architecture (the redo plan) | The core problem it solves |
| :--- | :--- | :--- | :--- |
| **The main communication protocol** | The PTC is forced in the 2nd turn (`run_code`) | The Native DSML communication for the whole lifecycle | It eliminates the 5% performance slide brought by PTC and returns to the factory alignment |
| **The external MCP adaptation** | The untyped dynamic SDK call inside the script | The native namespace mapping (`namespace::tool`) | It gracefully supports the external MCP and eliminates the JS runtime syntax errors |
| **The management of the large-scale tools** | Everything is stuffed into the PTC SDK | The core resident + the on-demand activation of the massive tools (Tool Paging) | It blocks the schema inflation and rigidly holds the CSA2 512 index slots |
| **The positioning of the code executor** | The exclusive only main pipe of the session | Demoted to an ordinary atomic tool (`run_code`) | It keeps the complex computation and the concurrent script capability, without intruding on the daily use |
| **The concurrent invocation mechanism** | Writing `Promise.all` inside `run_code` | Several native `<｜DSML｜ invoke>` in a single reply | The native efficient concurrency with zero syntax overhead |
| **The pruning of the tool results** | A loose truncation at 8192 characters | The aggressive pruning at 4096 characters (head: 2048, tail: 1024, preserving the error tail and the exit code) | It avoids the pollution of the two-level sparse indexer by the tool logs |
| **The thinking loop control** | The abstract avoid repetitive loops | The three action circuit-break principles (the reflection is closed after more than 2 rounds) | It blocks the closed derivation deadlock and forces the verification by the environment |
| **The reasoning effort** | A fixed high budget (75/100) for the whole run | 40~50 in the execution phase, 75 is kept in the planning phase | It eliminates the forced long deliberation in the simple single-step tool execution |

---

## 6. The implementation landing and the verification plan

1. **The preset rework (`agent.cordis.yml`)**:
   - Remove the `ptcPresentation: true` configuration and turn off the presentation switching logic of `tool-catalog.mjs`;
   - Register `run_code` as an ordinary Native tool row;
   - Adjust the pruning parameters of `tool-result-pruner`.
2. **The upgrade of the tool adaptation layer**:
   - Upgrade the host tool registration and exposure layer to output a `namespace` structure that conforms to the V4.1 specification;
   - Hook up the dynamic mounting mechanism of `tool_activate`.
3. **The benchmark verification (A/B Testing)**:
   - Use the in-package `packages/dsh-liangshen/tools/benchmark-live-run.mjs` with the seed task set `liangshen-v41-flash.json` to run the comparison of the new plan and the original plan under a unified baseline;
   - Use `benchmark-report.mjs` to check the independent task completion rate, the timeout rate, the token and the cost consumption, which ensures that the new plan robustly surpasses the official Minimal benchmark in the real engineering scenarios.

---

## 7. The key engineering completion details of the plan (the guide for avoiding the pitfalls in the landing)

To ensure that the plan is delivered 100% stably in the real complex engineering (with dozens of MCPs, many plugins and the cross-platform systems), the following five key low-level implementation specifications have to be added:

### 7.1 The bidirectional namespace mapping and the symbol routing contract (Symbol Routing & Mapping)
- **The pain point**: the model calls `codegraph::explore` in the DSML, while the original name registered by the underlying Cordis container is usually `mcp__codegraph__codegraph_explore` or `plugin-tool`. Without a precise bidirectional translator the model call runs into `Tool not found`;
- **The implementation contract**:
  In the tool conversion layer that is exposed to V4.1, a deterministic bidirectional mapping table is established:
  1. **The registration projection (Schema Projection)**:
     - If the tool name has the shape `mcp__<server>__<func>`, extract `namespace = <server>` and `name = <func>`;
     - If it is a built-in core tool, put it into the corresponding system namespace: `fs::read`, `shell::bash`, `search::grep`, `agent::ask_user`;
  2. **The reverse dispatch (Reverse Dispatcher)**:
     - The host intercepts the `<｜DSML｜ invoke name="namespace::func">` call of the model, restores it in reverse to the real ID of the internal registry and executes it, and it is strictly forbidden to expose the private underscore-assembled internal symbols to the model.

### 7.2 The LRU eviction and the compaction recovery of the dynamic Tool Paging (Compaction Recovery)
- **The pain point**: if the task spans extremely widely and the model activates 10 namespaces in a row, the tool schemas face the inflation again and break through the CSA2 sparse index; and after the context compaction (Compaction) is triggered, the dynamic activation state is easily lost;
- **The implementation contract**:
  1. **The activation capacity cap (Capacity = 3)**: the dynamically mounted external namespaces keep at most 3 active slots at the same time, and beyond that the earliest activated namespace is automatically frozen based on the LRU (least recently used) and falls back to the Catalog summary state;
  2. **The idempotent compaction recovery**: when the session triggers the Compaction, the list of the namespaces that are still active is frozen into the compaction snapshot summary and they are automatically remounted after the restore, with no need for the model to grope its way again.

### 7.3 The precise mounting anchor of the dynamic reasoning_effort (Hooking Seam)
- **The pain point**: how to make the reasoning effort of the API (1~100) flow seamlessly with the phase of the session;
- **The landing mount point (verified as feasible)**: subscribe to the watermark event `agent/request` of the host - the signature is `(payload: { agent, turn, step, signal }, next)`, it returns an `LlmCallConfig`, it is dispatched per agent scope and the plugin can directly rewrite `reasoningEffort`:
  ```typescript
  ctx.on('agent/request', async ({ agent, turn, step }, next) => {
    const config = await next()
    const planning = planModeActive(agent) || (turn === 1 && step === 0)
    return { ...config, reasoningEffort: reasoningEffortFor(planning) }
  })
  ```
  The phase determination recognizes three cases and switches smoothly with no manual intervention: **planning** (the explicit plan mode, or the first turn while the log has no mode record yet) takes the high tier (the default is `'high'`); **review** (a failed dispatch opened an interval and no successful dispatch has closed it since) takes the review tier (the default is the same as the planning tier, because diagnosing a failure and drawing up a plan are the same kind of work); **execution** (all the rest) takes the low tier (the default is `'low'`). The failures and the successes are paired into intervals, which keeps the "fix - verify" loop at the deep tier all the way from the failure to the successful fix, instead of switching back and forth on every tool call.

`reasoningEffort` is a branded id and its value has to come from the set of tiers that the deployment has declared rather than from an arbitrary number (the DeepSeek adapter accepts `'off' | 'low' | 'high' | 'max'` and the profile can narrow it further). **About the cache (a correction)**: the host lists the tiers as the request header state that "may affect the cache reuse" and writes "which fields belong to the cache epoch level" as an undecided TODO; this repository has **not** verified the actual impact of a tier change on the server-side prefix cache, so the earlier assertion that "a change invalidates the cached prefix once" has been deleted. The plugin still only switches at the phase boundaries, and only replaces the value when the tier really differs, which pushes the number of changes to the minimum - that is the safe choice regardless of how the server side implements it.

### 7.4 The "read concurrent / write serial" safety barrier of the native concurrent invocation (Concurrency Safety Barrier)
- **The pain point**: when the model outputs several `<｜DSML｜ invoke>` in a single reply, if several write operations (such as editing different regions of the same file at the same time, or running mutually conflicting bash commands at the same time) run concurrently, it leads to serious data corruption and a race condition;
- **The executor safety barrier (already implemented by the host, a correction)**: **the earlier "not implemented by the host" judgment was wrong**. The `executionMode()` of `dsh-tools` classifies by the `isConcurrencySafe` that each tool reports itself: only the calls that return exactly `true` join a concurrency group and all the others are exclusive and form a barrier; the start strictly follows the submission order and the results are committed in order by the head-of-line cursor, and setting `maxParallelSubCalls` to 1 restores the strictly serial behavior (the implementation is in `packages/core/tools/src/index.ts` and the Agent Note `2026-07-10-parallel-tool-call-execution`). The host tools (`read`, `read-image`, `web search/fetch`, `session-query`, `subagent`) already declare that capability;
- **The actual gap on the preset side**: `dsh-liangshen` previously declared it in 0 places and all of its own tools degenerated to exclusive. It has now been declared for `tool_activate` (that handler only reads the event stream and returns a report, and the activation itself is carried by the `tool/call` event that the runtime drops for that call, so it is concurrency safe).
- **The shape that the original plan had in mind** (for reference, the host already covers it in a more generic way):
  - **The read-only call group (read, grep, glob, codegraph)**: purely parallel scheduling through `Promise.all`, which squeezes out the I/O and the concurrency performance;
  - **The mutating call group (write, edit, bash)**: automatically queued into a serial queue (the FIFO Submission Order), executed in order and capturing the results one by one;
  - On the return the results are aligned in the call order and integrated into the several `<tool_result>` of the same user message.

### 7.5 The non-persistent adaptation of the cross-platform terminal state (the Windows Git Bash tolerance)
- **The pain point**: under Linux/Darwin a persistent terminal across the calls is supported with a PTY (so a `cd` followed by an `ls` works), but under Windows the platform mechanics force the use of a temporary Git Bash child process and the state is lost when the process ends;
- **The supplementary targeted working discipline**:
  In the Windows runtime environment, a single-line platform discipline is dynamically appended to the system prompt:
  > *"Current platform is Windows (Git Bash). Shell processes are ephemeral; environment variables and working directory changes do not persist across tool calls. Use compound commands (e.g., cd path && command) for chained operations."*

---

## 8. The upstream dependencies (the DSH core)

The following three capabilities belong to the scope of responsibility of the host (the DeepSeek Harness core) and are not implemented by this repository; this section records their motivation, the required change surface and the current state.

### 8.1 The tool namespace mapping (`namespace::function`)
- **The motivation**: the training distribution of V4.1 naturally fits the `namespace::function` structure (see §2.3), and projecting a registration name of the form `mcp__<server>__<func>` to a namespace tool improves the selection accuracy in the multi-tool scenarios and makes the paginated activation take the namespace as its natural unit;
- **The change surface**: the registry and the wire serialization of `@deepseek-ai/dsh-tools` - the schema projection (the registration name -> `namespace` + `name`) and the reverse dispatch (the model call -> the internal registration ID) have to be provided uniformly by the host, because forking it on the preset side would conflict with the registration semantics of the other presets;
- **The current state**: not implemented. The Liangshen mode currently works with the flat registration names and the matching unit of `pagedToolPatterns` and `tool_activate` is the prefix of a flat tool name.

### 8.2 The dynamic adjustment of reasoning_effort according to the plan mode
- **The motivation**: the two-phase reasoning rhythm of §4.4 (planning 75 / execution 40~50) has to read the plan-mode state from the request assembly pipeline and write it into the request parameters;
- **The change surface (a correction)**: **the earlier "this is an upstream requirement" judgment was wrong**. The host already provides a seam that a plugin can use: `agent/request` is a watermark (waterfall) event with the signature `(payload: { agent, turn, step, signal }, next: () => Promise<LlmCallConfig>) => LlmCallConfig`, dispatched per agent scope. DSH's own test is the proof: `ctx.on('agent/request', async (_payload, next) => ({ ...await next(), temperature: 0.5 }))` can rewrite the configuration fields inside a plugin and the callback can also read `turn`/`step`. So the preset plugin can subscribe to that event, fold the plan-mode state out of the session event stream and return the rewritten `reasoningEffort`, **with no need to modify the DSH core**;
- **The current state**: **already implemented** (`presets/liangshen/reasoning-effort.mjs`, mounted as the `reasoning-effort` row, `planningEffort: 'high'` / `executionEffort: 'low'` / `reviewEffort: 'high'`), but it is gated by the `autoEffortByPhase` switch and **off by default**: when it is off the plugin registers no request listener at all and the tier carried by the model selector takes effect as it is; when it is on it takes over from the next phase boundary. The reason it is off by default is that the session tier is an explicit user choice that is visible in the selector and silently overriding it makes it look broken. It only switches at the plan-mode boundary: that field takes part in the request header snapshot and decides the cache reuse, and flipping it every turn would pay a cache miss every turn in order to save the reasoning tokens. The tier value is validated at load time with `'off' | 'low' | 'high' | 'max'`. **The plugin deliberately does not validate at request time whether the route offers that tier**: the llm service of the host does not expose a query for "the set of tiers declared by a certain model" (the public surface only has providers / models / prepareCall and such), so any such guard would never fire and would only suggest a check that does not exist. A route that rejects the configured tier shows up as its own call failure and the configuration is narrowed by the operations.

### 8.3 The read concurrent / write serial barrier of the dispatch engine
- **The current state**: **it is not an upstream gap** (a correction). The host has long implemented that barrier: `dsh-tools.executionMode()` classifies by the `isConcurrencySafe` that each tool reports itself, the read-only calls run concurrently, the mutating calls are exclusive and form a barrier, and the results are committed in the submission order. The influence the preset can exert is **to correctly declare that capability for its own tools**, which has landed in §7.4 (`tool_activate` is declared concurrency safe).
