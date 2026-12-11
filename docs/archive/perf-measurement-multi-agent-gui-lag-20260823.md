# Measurement Report: DSH Web GUI Stutter During Parallel Multi-Agent Development (2026-08-23)

## The incident

session-24fdae5a (titled "handling an issue of the remote repository", 8-13 23:47 - 8-14 17:34) started 63 subagents in total in the wave mode
(about 34 implementation subagents + waiting/checking helpers), with at most about 5-7 running at the same time. Each implementation subagent: git worktree add
(about 20 in total, dsh-web-ui-wt/*), a full pnpm install inside the worktree (about 580 packages in the monorepo), vitest
(some packages 300-480 cases), a tsc/tsdown build, and most of them also ran codegraph init (an index of about 75MB SQLite each).
The user perceived a general GUI stutter; the service had no abnormal log; the stutter disappeared after all the subagents finished.

## The test environment

- Machine: Apple M5, 10 cores, 16GB of memory. At the start of the experiment about 4.5GB of swap was already used (Chrome and other residents).
- The DSH host: node dsh web (PID 31646), listening on 127.0.0.1:3080.
- The load model: each "virtual subagent" = an independent worktree (/tmp/dsh-loadtest/wt-N, cut from the dev HEAD)
  + pnpm install --prefer-offline + a loop running the vitest run of packages/dsh-pet (33 files / 372 cases,
  3.1s wall / 11.5s user per run) and pnpm typecheck.
- The measurement: a 5s interval sampling of loadavg / memory_pressure / swap / the DSH host CPU / the GUI HTTP latency
  (the curl time_total of GET / and /status); a headless Chrome CDP measurement of the frontend longtask and the rAF gap
  (the rAF gap after the frame rate limit is released directly reflects the availability of the render main thread).

## The gradient results (the medians come from the steady-state window)

| Load | load1 peak | Lowest free memory | Swap change | GUI median | GUI p95 | GUI max | Number of >1s spikes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Idle | 6 | 48% | - | 1.3ms | 103ms | 103ms | 0 |
| N=1 | 11 | 40% | - | 1.9ms | 6ms | 99ms | 0 |
| N=3 | 31 | 31% | +162MB | 2.9ms | 3876ms | 3876ms | 1 |
| N=5 | 49 | 31% | +1030MB | 4.1ms | 3920ms | 3920ms | 2 |
| N=5 + nice19 | 52 | 34% | peak 6865MB | 96.8ms | 7706ms | 7706ms | 4 |
| N=7 | 59 | 29% | +1281MB | 10.5ms | 3278ms | 3278ms | 2 |
| Pure CPU saturation x8 | 20 | 57% | - | 1.8ms | 547ms | 547ms | 0 |

The CDP frontend measurement of each experiment (an 8s window): 0-1 longtask (the largest 132ms), the rAF gap p95 always <= 0.3ms.

## The causality table (load source -> resource -> stutter layer)

| Load source | Displaced resource | Stutter layer | Evidence |
| --- | --- | --- | --- |
| N>=3 parallel vitest/tsc | Memory -> swap jitter | The DSH host process response (the HTTP layer shows second-long spikes) | At the sampling points where the free memory was <35% the GUI latency median was about 1.3s, and at the points where it was >=35% the median was about 3ms, a difference of about 400 times; at the spike moments the host CPU usage was low instead (0.2-10%, the process was swapped out / stuck on a page fault) |
| N>=5 parallel | CPU saturation (us 81-85%, id 0-1%) | The GUI median latency rises with N (1.3 -> 10.5ms) | Compared with the pure CPU saturation (load 20, free memory 57%) where the median is only 1.8ms with no >1s spike, which shows that CPU alone only causes sub-second glitches |
| The repeated pnpm install / codegraph init per worktree | Disk IO and memory (transient) | It increases the frequency of the memory-pressure windows | During the incident 20 worktrees x a full install + the writing of a 75MB index each; in the experiment at N=5/7 the disk did 1680-2276 tps and the swap grew by 1.0-1.3GB |

## The hypotheses that were ruled out (with the ruling-out evidence)

1. **The GUI frontend rendering of a large historical session becomes slow**: the 34-subagent session of 9 days ago (85k event lines / 23MB) renders only
   about 6.7k DOM nodes when opened on an idle system (the history is already paginated / virtualized), and in the 8s window longtask=0, rAF p95=0.3ms, the scroll frame p95=1.7ms,
   which is as smooth as a new session (1149 nodes).
2. **The browser render process is starved of CPU**: under every load level the rAF p95 of the headless Chrome is always <= 0.3ms, with at most 1 longtask.
   Note: the real Chrome process of the user uses a lot of memory, and the recovery stutter after being swapped out during the swap jitter is heavier than that of a headless new profile,
   but that is a downstream symptom of the memory pressure, not a frontend code problem.
3. **An internal failure of the DSH service**: the service has no abnormal log; at the stutter moments the host process CPU usage was low, so it was swapped out / starved by the scheduler
   rather than running its own infinite loop.
4. **Lowering the priority with nice fixes it**: in the N=5 + nice 19 measurement the median was 96.8ms and the p95 7.7s, which is worse than without lowering the priority (the spikes remain and
   the memory-pressure window is unchanged), so it is ruled out.

## The conclusion

The root cause is **the swap jitter caused by the memory pressure that swaps the DSH host process (and the user's real browser) out / makes it stall on page faults**;
the CPU saturation is only a secondary factor (it contributes the millisecond-level rise of the median latency and the sub-second glitches).
The eliminable factors: the wave scheduling without a concurrency ceiling, the repeated install per worktree, the repeated codegraph init per worktree.
The unavoidable factor: the memory and CPU usage of several parallel vitest/tsc on the same machine — it can only be controlled by a concurrency ceiling.

## The fix verification

| Measure | Measurement | Conclusion |
| --- | --- | --- |
| Implementation subagent concurrency <= 3 | N=3 has only one >1s spike (3.9s), against N=5 (2) and N=5+nice (4, 7.7s) | Effective, adopted as a discipline |
| Subagent nice 19 | Median 96.8ms / p95 7.7s | Ineffective, explicitly ruled out |
| Per-worktree install --prefer-offline + a ban on codegraph init inside the worktree | The experimental installs all took 31s (the store hits); it avoids the writing of a 75MB index each | Effective (it reduces the memory/IO peak windows), adopted as a discipline |
| A GUI frontend change | The frontend layer is ruled out, no change is needed | Neither the DSH source nor this repository's plugins are changed |

## The reproduction artifacts

- The sampler and the load scripts: /tmp/dsh-loadtest/sampler.sh, load-worker.sh, load-worker-nice.sh (a temporary directory, rebuilt as needed).
- The CDP measurement script: /tmp/cdp-perf.mjs (usage: node cdp-perf.mjs newsession|bigsession|current <tag>).
- The raw samples: /tmp/dsh-loadtest/metrics-*.csv.
