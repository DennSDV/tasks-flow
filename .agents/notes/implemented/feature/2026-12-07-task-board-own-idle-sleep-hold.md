# Agent Note: A sleep hold of the board's own, with the board's own reasons

Status: implemented

## Problem

The Tasks Flow board is a standalone product: it ships under its own npm name, its own loader row, its own settings namespace and its own ledger (`$DSH_HOME/tasks-flow/ledger-v2.json`). It is no longer the family member that used to share the task board's implementation with the upstream `dsh-web` tree, and a machine may run TWO of these boards at once — the standalone product and the family board — side by side, each with its own cards and its own schedules.

The idle-sleep hold did not follow that split. Its reasons were counted from the whole host session roster: every running DSH session, any enabled schedule, and an unknown session state. That has two consequences that a standalone product cannot accept:

- The board holds the machine awake for work it does not own. The operator's own conversation, another board's card runs, and any other host process keep the machine awake while this board sits idle. The board's hold stops being a promise about its own work and becomes a global "something is running somewhere" latch.
- Two boards cannot tell their holds apart. There is no place in the log that says whose hold was taken or released, and the machine-level lock description carries no owner, so an operator reading `systemd-inhibit --list` or `pmset -g assertions` sees one anonymous assertion it cannot attribute.

The requirement behind the change is therefore a separation, not a new feature: this board must hold the machine awake for its OWN work, keep its OWN counters, and say in its logs which hold is whose.

## Decision

1. **The hold reasons are the board's own.** `PowerReasons` carries four board-owned terms: `runningTasks` (the board's own card runs whose session the roster last confirmed running), `pendingLaunches` (the board's own launches that have not attached a session yet), `armedSchedules` (the board's own enabled, non-archived schedules) and `sessionStateKnown` (whether the board could confirm its own running state).

   A session counts as the board's own only when its id is one of the board's own open execution sessions (`LedgerRuntimeView.openSessionIds`). The roster also holds the operator's own conversations and another board's card runs; counting those would hold the machine awake for a product this board does not own. The board's own launches count even before their session exists: an admitted, launched or prompted run is work in flight.

2. **A missing reading is a reason, not a release.** `sessionStateKnown: false` keeps the hold: the board cannot prove that none of its own work is running, so it holds and says so. The state is false while the roster is unreadable, and also while the board owes itself a first reading after it was switched off and back on — a board that was away may have missed a settle, so the first reading after the resume is what confirms it again.

3. **Each board owns its hold outright.** Every board has its own `PowerInhibitor` instance with its own counters, its own reason labels and its own log lines. `updateReasons` and `release` touch that instance's state only: they never clear another board's hold and never read another board's reasons. The holder identity is `tasks-flow` (`DEFAULT_POWER_HOLDER`) and it is written into every acquired / released / failed log line and into the Linux lock description (`--who=DSH tasks-flow board`, `--why=tasks-flow cards are running or schedules are armed`), so two holds on one machine are told apart in the log and in `systemd-inhibit --list`.

4. **The operating system's assertion stays machine-wide, and that is a platform limit.** `systemd-inhibit --what=idle --mode=block`, `caffeinate -i` and `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` all keep the WHOLE machine awake. Two boards with a reason of their own therefore hold the same machine at the same time, each for its own reasons. This is documented as a property of the platform, not as a defect, and it is not answered with a shared counter: sharing one would put the boards back into one another's state, which is exactly what this change removes. The helper rules are unchanged — `shell: false`, fixed executable paths and arguments, no PATH dependency, bounded retries (1, 2, 5, 10, 30 s), cleanup on disable, on unload and on Host exit, no power-plan change and no administrator rights.

5. **The published facts name the owner.** `TasksFlowPowerSnapshot` carries the `holder` next to the platform, the phase and the four reasons, and the settings card renders them as the board's own rows ("This board running", "This board's armed schedules"). The copy says what the hold is: our board keeps the machine awake while our own tasks exist.

## Alternatives considered

- **Keep the shared, roster-wide reasons and document the conflict.** Rejected: the board would keep the machine awake for the operator's own conversation and for another board's runs, and the requirement behind the change is that the hold is the board's own promise about its own work. A documented conflict is still a conflict.
- **Give the two boards a shared reference-counted hold, one machine assertion counted twice.** Rejected: it reintroduces exactly the shared state the change removes — one board's disable would have to decrement a counter the other board still owns, and the two boards' reasons would live in one place. The board's own counters are the point.
- **Count the board's own ledger instead of the roster (cards in the running column, cards with an open execution).** Rejected as the only source: the ledger knows that work is in flight, but not whether the session behind it is still running, so the count would never fall back to zero on its own and the hold would outlive its reason. The roster answers the "is it still running" question; the ledger answers the "is it mine" question. The board uses both — the ledger for its own executions and schedules, the roster filtered by the board's own session ids.
- **Let the OS-level assertion be released as soon as one board's reasons run out.** Rejected: the assertion is not ours to release — the other board's helper process owns its own lock, and killing it would break that board's run. Each board releases only its own helper.
- **Give the two boards distinct holder names (for example a per-board id).** Rejected for now: the board is a single product with one ledger and one settings namespace, so `tasks-flow` identifies the owner unambiguously. The holder is an option (`holder?`), so a future second board instance can name itself without another protocol change.

## Consequences

- The board's hold is now bounded by the board's own work. An idle board with no armed schedule releases the machine, even while the operator's own conversation or another board's card runs.
- The `runningSessions` count of the power snapshot is replaced by the four board-owned reasons, so the published shape of the power facts changes together with the `holder` field. The client settings card and the agent tool's board summary read the new terms.
- The snapshot's `sessionStateKnown` is false in two situations, not one: an unreadable roster, and the window between a board being switched back on and its first successful roster reading. A board that is switched off and on therefore holds for a moment longer than before — the price of not releasing on a gap it has not yet checked.
- Two boards on one machine hold the same machine at the same time, and each names itself in the log and in the OS lock description. The machine-level overlap is visible in `systemd-inhibit --list`; it is not a shared counter and no board's release touches another's.
- The note [Task-board roster polling stands down on an idle board](../bug-fix/2026-10-06-task-board-idle-roster-poll.md) stays the owning record for the poll gate; this note owns the hold's reason model. That note's `runningSessions` sentence is now read as the board's own roster-derived count.

## Testing

- `packages/dsh-tasks-flow/tests/power-inhibitor.spec.ts` pins the reason model: a pending launch keeps the machine awake on its own; two boards' holds stay apart (disabling one leaves the other's helper running and its holder name intact); the log lines name the holder and the reason on both the acquire and the release; the Linux `--who` / `--why` arguments carry the holder.
- `packages/dsh-tasks-flow/tests/host-service.spec.ts` pins the board-owned accounting: a foreign session in the roster is not this board's running work, and the first roster reading after a re-enable is unknown rather than a confirmed zero.
- `packages/dsh-tasks-flow/tests/settings-card-power-facts.spec.tsx` pins the published rows: platform, phase, holder, running, pending and armed schedules.
