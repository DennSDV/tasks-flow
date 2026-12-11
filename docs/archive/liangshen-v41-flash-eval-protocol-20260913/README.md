# Liangshen Mode V4.1 Flash Evaluation Protocol and Tool Handoff (2026-09-13)

A one-off handoff snapshot, it does not enter the long-lived documentation. The content is the evaluation protocol, the tool usage and the current state of the landed stages 1-4 of [the Liangshen mode improvement plan for DeepSeek V4.1 Flash](../../../.agents/notes/implemented/feature/2026-09-13-liangshen-v41-flash-improvement-plan.md).

## The state

The tools, the contract fixes and the seed task set are delivered, and **no paid session has been run yet**. Following the default-value rule of the plan, when the evidence cannot rule out a regression the contract fix is landed and the current default strategy is kept (the four-tool anchoring + PTC from the second turn onwards). This file does not contain real A/B results.

## The deliverables

| Deliverable | Role |
| --- | --- |
| `packages/dsh-liangshen/presets/liangshen/tool-catalog.mjs` | The native catalog declares only the tools that this request itself has on the wire; under PTC it declares the tool surface reachable through the SDK and declares that `run_code` is the only directly callable tool |
| `packages/dsh-liangshen/tools/benchmark-live-run.mjs` | The bounded runner of the isolated preset copies: the B/P/T/N/M matrix, the baseline record, the task workspace, the Node acceptance scoring, the session and cost ceilings |
| `packages/dsh-liangshen/tools/benchmark-report.mjs` | The aggregation: the success rate per group with the Wilson interval, the paired difference per task with the confidence interval, the tokens and the cost, the separate infrastructure failures and timeouts, and it reads only the records inside the manifest of this suite |
| `packages/dsh-liangshen/tools/tasks/liangshen-v41-flash.json` | The seed task set (11 tasks, covering code fixing, the first-turn dedicated tools, multi-turn modification, failure recovery and workspace instruction following) |

## The baseline and the comparison matrix

Every run records: the repository commit and the dirty state, the factory preset hash, the preset hash of that variant, the DSH version, the fixed route (`deepseek-official/deepseek-flash/max`), the task version and hash, the platform and the Node version, the session/cost ceilings, and the actually dispatched patch text.

| Group | Persona prompt | Tool strategy | The purpose of the comparison |
| --- | --- | --- | --- |
| B | Factory | The four-tool anchoring + PTC from the second turn | The baseline after the contract fix |
| P | Candidate | The four-tool anchoring + PTC from the second turn | B and P isolate the effect of the persona |
| T | Candidate | PTC from the first turn | P and T check whether the anchoring helps |
| N | Candidate | The native tools throughout | T and N compare the presentation styles |
| M | Official Minimal | The official configuration | An external reference, no single-factor attribution |

The candidate persona keeps the identity line and replaces the factory discipline: it does not forbid reasoning about a concrete implementation, the thinking loop becomes "change the method or verify with a tool", the PDCA is expressed as reading the code, the minimal sufficient modification, and the verification result.

## The run order

1. First run at most 12 smoke sessions to verify the protocol, the result collection and the cost estimation: `node tools/benchmark-live-run.mjs --variant B`.
2. Determine the cost, the session count and the latency ceiling from the smoke estimate, then run the matrix: `node tools/benchmark-live-run.mjs --tasks tools/tasks/liangshen-v41-flash.json --groups B,P,T,N,M --repeat 3 --max-sessions 60 --budget-usd 5 --keep`. It stops when a ceiling is reached and it does not expand the sample automatically.
3. The aggregation: `node tools/benchmark-report.mjs .benchmark-results`, which outputs `report.json` and `report.md`.
4. When a language style metric is needed, run `node tools/analyze-session.mjs <session.jsonl>` separately on the session logs kept by `--keep`; the style metric does not enter the task results.

## The metrics and the handling conventions

- The primary metric is the task success rate with an independent acceptance: every task is scored by `node --input-type=module -e <check>` in the task workspace, and it only counts as a pass when the exit code is 0 and the session process exits normally.
- At the same time the tool errors, the human intervention (the `ask_user_question` calls), the approval requests, the elapsed time, the tokens and the cost are recorded.
- An infrastructure failure means only a run with "no request at all in the session log" or "not scored": it is recorded separately and excluded from the denominator of the success rate. **A timeout is not an infrastructure failure** - the model ran but did not finish in time, and it counts as a task failure; the number of timeouts is listed separately in the report so that the two failure modes can be told apart.
- The matrix interleaves the groups per task (the groups of one task all finish before the next task starts), so the session/cost ceiling truncates a whole block of task arms and it does not leave the groups that are scheduled later with zero sessions.
- The report reads only the run files recorded in the `suite.json` manifest and it refuses the records whose baseline does not match (the commit, the preset hash, the route, the task version), which avoids mixing old data into the statistics when the result directory is reused.
- When there are fewer than 2 paired tasks it reports only the point estimate and marks it as "the interval is not estimable", and it does not manufacture a zero-width "95% confidence interval".
- The cost ceiling needs a price table: `--budget-usd` must be combined with `--prices <file>` (the keys are the `input`/`output`/`cacheRead`/`cacheWrite` rates per million tokens of that provider/model), otherwise the runner refuses to run directly, so that a budget gate that cannot be priced is not a gate in name only; and when no ceiling at all is given, a hint goes to stderr that the matrix will run to the end of the task set.
- The same task can be executed repeatedly in an isolated environment: the preset copy is written into a temporary root and is selected with the `roots` of the roster itself, the session persistence is rewritten into the run directory, and the real session history is not appended.
- The M group is the official Minimal and it is only an external reference; the N group is the full native tool surface, it is not marked as Minimal and it is not a re-selected reduced tool set.

## The verification evidence of this round

- `pnpm --filter @linxin666/dsh-liangshen test`: 15 test files, 226 tests passed (including the request-surface catalog contract, the variant rewrite, that the seed tasks must fail in the initial workspace, that a timeout counts as a failure, the suite manifest isolation and the refusal of a mismatched baseline, that a single task produces no confidence interval, that a budget gate which cannot be priced / has an incomplete rate table is refused, and the interleaved run plan).
- `node --check` passed on the two new tool files; `benchmark-report.mjs` was run through with synthetic run records, and the generated Markdown contains the group table, the paired comparisons and the handling notes.
- The whole-repository gate results are in the delivery notes; the plugin source of `packages/dsh-liangshen` has changed, so the running DSH host needs a restart before the new catalog behavior takes effect.

## The baseline snapshot at the time of the delivery

| Item | Value |
| --- | --- |
| The production baseline commit | `e3d2b8503bcd0827af7ef7223e0a1192466fb753` (the parent commit of this change after the rebase, i.e. the `origin/dev` of that time) |
| The factory preset source hash | `4cf50f4db4b1520f1f89a081f5441319b8baa17a4c1d01b695db1cbe73aba3e9` (the whole presets/liangshen tree, sha256) |
| The DSH version | `0.1.5-rc.1` |
| The fixed route | `deepseek-official/deepseek-flash/max` |
| The permissions | The host file sandbox policy of the headless profile; the evaluation script does not change it |
| The task version | `liangshen-v41-flash-seed` v1, 11 tasks |

The runner re-records the same fields on every run (including the preset hash of that variant, the platform and the Node version, and the actually dispatched patch text), so the table above is only the snapshot of this delivery and does not replace the run records.

## The unfinished work and the risks

- The smoke and the real A/B have not been run: the paid sessions need a budget authorization first. The cost ceiling that the plan requires can only be determined by a measured smoke run.
- The seed task set has 11 tasks and has to be extended to the 20-30 that the plan requires, with the acceptance criteria of each task reviewed one by one, before the main comparison.
- The small sample is only used to screen the direction; the sample has to be expanded within the established budget before a stable improvement is claimed.
- A provider routing or a model update changes the results, so the comparison runs have to record the date and the route and have to be completed within a close enough time window.
