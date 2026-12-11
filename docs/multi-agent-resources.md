# Multi-Agent Parallel Development Resource Discipline (multi-agent-resources)

Multi-subagent parallel workflows (such as the wave implementation of /code-optimization) share the CPU and memory of the same machine with the local DSH Web GUI.
This document defines the resource limits and reuse rules for such workflows; the measurement basis is in the [archive measurement report](archive/perf-measurement-multi-agent-gui-lag-20260823.md).

## Applicability

- A single session dispatches multiple implementation subagents, and the subagents perform heavy actions such as worktree creation, dependency installation, testing or building.
- The machine running the DSH service (dsh web) also carries the GUI interaction.

## Hard Limits

- **Heavy implementation subagent concurrency <= 3**. Heavy = the subagent runs one of pnpm install / vitest / tsc / a build. Measured: with 3 lanes in parallel the GUI already shows second-level response spikes; at 5-7 lanes the median latency and the spike frequency degrade significantly.
- Lightweight investigation subagents (read-only, running no gates) are not bound by this rule.
- Neither this repo nor the host provides a subagent concurrency limit: the official `@deepseek-ai/dsh-subagent` declares only the recursion depth `maxDepth`, with no fan-out width, and the settings have no subagent-related keys either; when the task board executes a subtree it opens one execution per member in the same commit instead of queueing them, so the width is limited only by the total number of cards (`dispatchRuns` in `packages/dsh-tasks-flow/src/host-service.ts`). The concurrency count is entirely the dispatcher's own responsibility.
- The repo-wide heavy gates (full vitest / typecheck / build) are executed serially by the main session after a wave ends, not in parallel with the implementation subagents.

## Reuse Rules

- The pnpm install inside a worktree must add --prefer-offline, reusing the shared pnpm store and forbidding offline downloads of the full package set.
- Subagents are forbidden from running codegraph init inside their own worktree; the code index is maintained only once in the main checkout (each index is about 75MB of SQLite, and the build itself eats CPU/IO).
- Remove a worktree with git worktree remove as soon as it is used up, and do not pile them up.

## Memory Budget

- The baseline is a 16GB memory machine: estimate each heavy subagent at 1-1.5GB resident plus a transient peak during testing.
- Before launching a wave, check the system free percentage of memory_pressure; below 40% reduce the concurrency first and only then start the work.
- When the swap usage is high (>4GB), the stutter at the same concurrency is amplified significantly.

## Known Ineffective Measures

- Lowering the priority of the subagent processes (nice 19): measured not to eliminate the second-level GUI stutter, because the bottleneck is memory pressure and swap thrash rather than CPU scheduling. Do not treat it as a fix.

## Stutter Troubleshooting Order

When the GUI stutters, gather evidence in this order rather than guessing first:

1. The free percentage of memory_pressure and the swap delta of vm.swapusage — the most common root cause.
2. The CPU-saturated processes of top / ps (distinguish the workload processes from the DSH host process).
3. The DSH host's response latency for / and /status (curl time_total).
4. The front-end rendering layer (CDP longtask / rAF gaps) — the historical session rendering is already paginated and virtualized, so it is usually not the root cause.
