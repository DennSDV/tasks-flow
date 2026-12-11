# Liangshen Mode V4.1 Flash Five-Arm Evaluation Evidence (2026-09-25)

A one-off validation snapshot, frozen history, it does not describe the current behavior. The current decision and its rationale are in [the Liangshen mode improvement plan for DeepSeek V4.1 Flash](../../../.agents/notes/implemented/feature/2026-09-13-liangshen-v41-flash-improvement-plan.md); the user contract of the package is in [the README](../../../packages/dsh-liangshen/README.md).

## The run conditions

| Item | Value |
| --- | --- |
| Date | 2026-09-25 |
| Repository commit | `ad90e46b286b849dd9e59802c9c92ab4710efd02` |
| Factory preset source hash | `7102f63b1c7eef5f0c7efa04f5dede4fe4599644a29bd5ef436036498b47a215` |
| DSH version | `0.1.7-rc.2` |
| Fixed route | `deepseek-official/deepseek-flash/max` |
| Platform | win32 / node v24.14.1 |
| Total sessions | 27 |
| Total cost | CNY 1.2051 (by the off-peak price of `tools/prices/deepseek-flash.json`) |

The runner is `packages/dsh-liangshen/tools/benchmark-live-run.mjs`, the run used isolated headless sessions, and the running DSH service was neither interrupted nor restarted. The run records are in `packages/dsh-liangshen/.benchmark-results/`, and that directory is not committed.

## The batches

| Batch | Content | Sessions | Cost CNY |
| --- | --- | ---: | ---: |
| Smoke | Step 1 of the protocol, verifying the real session chain | 1 | 0.022 |
| A | The factory corpus, 7 tasks x {B, M} | 6 | 0.085 |
| B | The external verification, 3 tasks x {B, M} | 6 | 0.305 |
| C | The external verification, 3 tasks x {B, P, T, N, M} | 15 | 0.815 |

## Batch A: the factory corpus probes

7 tasks (code fixing, multi-turn editing, failure recovery, workspace instruction following) x {B, M}, both arms passed 6/6, both arms had a `web_search` and `web_fetch` count of 0, and the mean number of checks before the first write was 2.0 for both. The task conditions of that corpus are self-contained, so the model has no motivation to verify anything and the corpus cannot measure a difference in the verification behavior. That is the reason the external verification tasks were merged into the formal corpus.

## Batch C: the five-arm matrix (1 run of each of the 3 tasks per arm)

The facts of the verification tasks were published outside the workspace: the four status codes and reason phrases defined by RFC 6585, the safe methods and their order defined by RFC 9110 section 9.2.1, and the SemVer 2.0.0 precedence. The criteria are all deterministic offline Node checks.

| Arm | Passed | Direct search/fetch | run_code calls | Tool calls | Output tokens | Cache reads | Cost CNY | Duration s | Tool errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B (factory) | 3/3 | 3 / 6 | 7 | 34 | 14,815 | 617,088 | 0.1341 | 35.0 | 7 |
| P (candidate persona) | 3/3 | 4 / 8 | 7 | 36 | 13,233 | 613,504 | 0.1278 | 50.8 | 9 |
| T (ptc) | 3/3 | 0 / 0 | 18 | 18 | 24,075 | 329,728 | 0.1452 | 54.4 | 1 |
| N (native) | 3/3 | 5 / 14 | 0 | 54 | 17,703 | 574,336 | 0.1230 | 47.5 | 14 |
| M (official Minimal) | 3/3 | 8 / 41 | 0 | 90 | 55,829 | 1,214,208 | 0.2854 | 128.7 | 30 |

All five arms passed 15/15, and the difference of the four paired comparisons (B-P, P-T, T-N, B-M) was 0.0pp in every case.

## How to read it

- **The capability dimension is a tie**: the five arms show no measurable difference in the success rate of the verified tasks, which is consistent with the conclusions of the 20-odd experiment batches that this project has accumulated on the `we-need` preset: the persona wording changes the thinking style and the length, but not the task success rate.
- **The gap between B and M is in the cost and the time**: the factory combination delivered the same verified success at about half the cost and about a third of the time. Almost all of the saved amount is in the output tokens, which matches the asymmetric activation structure of that model.
- **The `ptc` tool surface is the cleanest but not cheaper**: the T arm is the only arm that did not issue a direct `web_search`/`web_fetch`, and it has the fewest tool calls and the fewest tool errors of the model itself, but its output token count rises, which makes it slower and more expensive at the same success. This supports keeping the factory `both` default while keeping that presentation as an optional configuration.
- **The candidate persona brings no gain**: B and P are within the noise range on the success rate, the research reach and the tokens, and P is even slower.
- **A considerable part of the tool errors is environmental**: the sandbox of this machine judges `www.rfc-editor.org`, `datatracker.ietf.org` and the like to be non-public addresses and refuses them (`WEB_BLOCKED_URL`), so the model turns to the mirror sites. This kind of transport failure has been counted separately from the errors of the model itself in the newer runner; the runner version that this batch's records use does not yet contain that field.

## The limitations

There are only 3 tasks and 1 repeat per arm, and the Wilson interval is 43.8%-100.0%. The data of this batch can only screen the direction, it cannot support a stable conclusion. The cost is converted externally with the price book, and the runner was not connected to `--prices` at that time. The chain-of-thought style metric can be read out of this batch's log (156 of the 170 reasoning blocks have a body), but it is not part of the statistics of this snapshot.

## Reproduction

```sh
cd packages/dsh-liangshen
node tools/benchmark-live-run.mjs --tasks tools/tasks/liangshen-v41-flash.json --groups B,P,T,N,M --repeat 3 --max-sessions 60 --budget-cny 10 --prices tools/prices/deepseek-flash.json
node tools/benchmark-report.mjs .benchmark-results
```
