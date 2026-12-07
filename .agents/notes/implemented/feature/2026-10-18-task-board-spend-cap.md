# Agent Note: Daily token cap for board-dispatched work

Status: implemented

## Problem

The board opens real DSH sessions for whole subtask trees, and the remote controller can now create member cards and start them with nobody in the loop. Nothing bounded what a day of that costs: a runaway tree, or a controller that keeps creating cards, spends until a human notices the bill. The operator wants the gate and the switch kept apart — ship the code, leave the ceiling at 0 so the board behaves exactly as before, and set a number when they actually want one.

Money cannot be the unit. The family usage ledger stamps `cost` for DeepSeek's own routes only and leaves it at 0 for every other provider, so a currency ceiling would read "free" on exactly the deployments that route elsewhere. Tokens are the only complete measure of what a day consumed.

## Decision

One global settings key, `spendBudgetTokens`: volatile, default `0`, whole tokens per local day. `0` means no gate. It is read at each gate rather than frozen, so closing or raising the cap binds the next run without a restart.

Two gates read it, because there are two doors into a run.

The action path — `run` and `rerun` in `HostTaskBoardService.applyBoardAction`, next to the Agent Teams gate — refuses with a thrown message: `spend cap reached: N tokens of M today; raise the cap in the task board settings`. That text is what the caller receives as board-refused, so the cap introduces no error code; the same reader that reports every other refusal reports this one.

The scheduled path — the ledger's `openScheduled`, which the cron timer reaches without passing through any action — records the same text on `scheduler.error` and skips the occurrence onto its next target without consuming the rule's run budget. A scheduled occurrence has no client to throw at, and the board's contract for an occurrence it may not open is already this one: state why, roll forward, spend nothing.

## Where the number comes from

The board counts its own work. `HostSpendLedger` folds the `session/event` stream and totals today's local-date bucket over `inputTokens`, `outputTokens`, `cacheReadTokens` and `cacheWriteTokens` for the sessions the board owns: the sessions it opens for cards, plus the subagent children those sessions delegate into. Reasoning tokens are not added on top: they are already inside the output count. The operator's own conversation is not board work, so it never spends the board's budget.

The counts live in the board's own file, `$DSH_HOME/tasks-flow/spend-ledger.json`, beside the task ledger, and are written atomically on a short debounce. The day therefore survives a Host restart, and a restart cannot be used to hand the day back for free.

An unreadable ledger is quarantined and its day is reported as unmeasurable, and the gates then refuse nothing. "Cannot see" is not "spent nothing", but the alternative — refusing every run because a file is missing — would wedge a board over a diagnostic, which is worse than a cap that says out loud it cannot measure.

## Default 0 is the board that existed before it

Both gates answer on the cap value before anything else happens: no file is opened, no count is read, no ledger field is added, no schema version is bumped. A deployment that never configures a cap runs the same code paths as the board that shipped without this setting.

The counting itself is always on, because the board has to know which sessions are its own before it can count them; what the cap value controls is whether anything is read at the gate.

## Alternatives considered

Reading the sibling usage plugin's ledger was the first shape, and it was rejected on three counts. It measured the whole Host rather than the board, so the operator's own chatting spent the board's budget. It could only measure where that plugin is mounted, and a deployment without it kept a cap that never fired. And it made this gate depend on another package's on-disk format, which that package owns and may change.

Keeping the count in memory only was rejected on durability: the value would live in a Host the Loader remounts on any config change and that restarts with the process, so the day's spend would reset and the cap could be defeated by restarting the Host. The board's own file solves that with the same atomic-write and quarantine discipline the task ledger already uses.

A money cap was rejected because only DeepSeek's own routes carry a price; see Problem.

Refusing only at launch, after the card moved to the running column, was rejected: the caller asked for a run and needs the answer about that run, and a refusal after a session exists is a settlement problem rather than a gate.

A new `ScheduleStopReason` value was rejected. It is persisted vocabulary: the union, the wire allowlist and three locale dictionaries would change so a detail line could say "token cap" instead of one existing reason, while `scheduler.error` already carries the exact numbers. The scheduled skip therefore reuses the existing `limit` reason and relies on the scheduler error for the precision.

Failing closed when the ledger is unreadable was rejected for the reason given above: the gate would break every run over a missing file.

## Consequences

The cap measures the board's own work only. The operator's own conversation never spends the board's budget, and the board's own sessions are recognized by the sessions it opens and by the subagent children those sessions delegate into. A deployment that wants one ceiling over the whole account reads the usage panel's own number instead.

The board's ledger flushes on a 3 s debounce, so the reading trails the busiest moments by at most that window, and spend inside the window can cross the cap before the next gate sees it. A Host killed inside that window loses the tokens of the events not yet written, so the cap under-counts that day rather than over-counting it.

The skip is recorded as `limit` while the true cause is the scheduler error text, so a reader who looks only at the rule's stored reason will read "the run limit was reached" and must read the scheduler line for the numbers.

The gate depends on its own package's on-disk format, `$DSH_HOME/tasks-flow/spend-ledger.json`, whose schema this package owns and migrates like the task ledger. A corrupt file is quarantined rather than overwritten, and the day it covered becomes unmeasurable.
