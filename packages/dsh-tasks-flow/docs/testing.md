# Tasks Flow board automated testing system

This file belongs to the `packages/dsh-tasks-flow` package and describes how the plugin is tested: in which environment, with which stubs, what is verified, and how the system protects the working contour from test data writes.

## Purpose and boundaries

The task of a card is to cover the board's end-to-end scenarios (card creation, launch, receiving and handling the answer, movement through the workflow, writing the work report) so that the tests do not touch the data of a running board.

The system consists of three parts:

| Part | Where it lives | What it does |
|---|---|---|
| Harness | `tests/harness/` | Assembles a real board inside an isolated sandbox |
| Scenarios | `tests/board-*.spec.ts`, `tests/isolation-guard.spec.ts` | Verify the board's behaviour by operator and model scenarios |
| Guard | `tests/harness/sandbox.ts` | Does not let a test write into the working contour |

The unit tests of the already existing rules (the registry, the protocol, cron, the column workflow) live in `tests/` and stay where they are: this layer adds an end-to-end level on top of them, it does not replace them.

## Isolation model

The board writes to two places that belong to a live installation:

- `$DSH_HOME/tasks-flow/ledger-v2.json` — the authoritative card registry (single writer, protected by `ledger-v2.lock`);
- `$DSH_HOME/tasks-flow/attachments/` — the board's own attachment storage.

A test must not write to either of them. Therefore every scenario runs in a **sandbox** (`tests/harness/sandbox.ts`):

```
<tmp>/dsh-tasks-flow-test-<label>-XXXXXX/     <- the sandbox plays the role of DSH_HOME
  tasks-flow/
    ledger-v2.json                              <- the test's registry
    ledger-v2.lock
    attachments/                                <- the test's attachment storage
```

The sandbox repeats the **shape** of the live directory, so the code under test cannot tell a test from a production installation: the same path, the same `HostTaskLedger`, the same single-writer.

The isolation rests on four independent locks:

1. **A separate data directory.** The test's registry is a separate file with its own lock; a second board on the same directory is rejected by the lock, not by convention.
2. **A ban on working directories.** `assertIsolatedTarget()` refuses to accept a path inside the live `DSH_HOME`, inside its board directory (`$DSH_HOME/tasks-flow`) and inside the plugin instance's own home (`~/.dsh-tasks-flow`), where a real board lives too.
3. **The contour.** By default (`TASKS_FLOW_TEST_CONTOUR=isolated`) the sandbox may only live in the system temporary directory. The second contour (`live-test`) adds one dedicated home `~/.dsh-tasks-flow-test` in which nobody works; it is enabled only through an explicit environment variable.
4. **Cleanup.** `cleanupAllSandboxes()` removes all open sandboxes, `removeStaleSandboxes()` the leftovers of a crashed run (the `dsh-tasks-flow-test-` directory prefix). The suite files run in parallel processes, so the sandbox stores the owner's pid (a `.owner` file), and the leftover cleanup spares the sandboxes of live processes: otherwise one cleanup process would take the working directory away from a test that is running right now.

None of these measures replaces the others: the path ban does not keep the sandbox from staying on disk, the cleanup does not keep the next test from pointing at a working directory.

## What is stubbed and what stays real

The key decision: **the outside is stubbed, the rules stay real.**

| Real (verified) | Stub (replaces the outside) |
|---|---|
| `HostTaskLedger` — the registry, the migrations, single-writer | The data directory — the sandbox |
| `TasksFlowHostService` — the actions, the gates, the launch, the polling | The DSH host — `FakeHost` (the `session/*`, `agentPresets/*` gateways) |
| `HostExecutionRunner` — the session launch, the turn verdict | The clock — `TestClock` |
| `src/core/*` — the rules of the columns, the gates, the rights, the results | The timers — `ControllableTimers` |
| The nine `tasks_flow_*` model tools | The `/permission` commands — `FakeCommandDispatcher` |

A rule that broke breaks in the scenario too: only the "world outside" the board is stubbed, not the board itself.

### `FakeHost` — a gateway instead of a live DSH

`tests/harness/fake-host.ts` implements `TypertGateway` and serves exactly the calls the runner makes:

- `session/create` — creates a session, remembers `workspaceId` / `agentPreset`;
- `session/rename`, `session/prompt` — write the rename and the prompt text that the scenario reads;
- `session/list` — returns the session registry with the `running` flag;
- `session/page` / `session/follow` — return the session history;
- `agentPresets/list`, `session/modelCatalog` — return the preset and model catalogs.

The `respond(sessionId, outcome)` method writes into the history what a live host writes: an `assistant/message` block with the text and a `turn/end` event with `reason.kind` (`completed` / `error` / `aborted`). The turn verdict (`src/host-runner.ts`, the `nonCompletedTurnEnd` rule) is derived from these same events, so "success" and "error" in the test are the board's real verdicts, not substituted values.

### `ControllableTimers` and `TestClock`

The board reads the clock in several places (the start of a turn, schedule targets, closing moments) and sets timers (session polling, a schedule firing). The test does not wait for wall-clock time: `TestClock.advance()` moves the time, `ControllableTimers.fireInterval()` / `fireTimeout()` imitate a polling tick and a due moment. The repository's `no-arbitrary-sleep` rule is obeyed literally — there is not a single pause in the tests.

## Scenario layers

| Layer | File | What it covers |
|---|---|---|
| Key scenarios | `tests/board-scenarios.spec.ts` | Card creation, the card type by position, the launch, receiving the answer, success/error, the test and review gates, manual movement, the refusal to move a running card, writing the result, a schedule firing, data isolation, the refusal of a second writer |
| Lifecycle | `tests/board-lifecycle.spec.ts` | Archiving and restoring, the ban on deleting a parent with a subtask, the permission confirmation gate (refusal and success), the forced dispatcher preset, a re-run after an error, an aborted turn, the report requirement, a card with an active schedule |
| Model surface | `tests/board-agent-tools.spec.ts` | The nine `tasks_flow_*` tools: creation, reading, listing, movement, reporting, launching, attaching to a parent, the refusal on a foreign card, the absence of a permission confirmation tool |
| Guard | `tests/isolation-guard.spec.ts` | The refusal of working directories, the refusal of a directory outside the contour, the acceptance of a sandbox, the cleanup, the removal of a crashed run's leftovers |

### Checking states, results and transitions

A scenario reads the **card**, not the internals of the board: `card(id).status` is the column, `card(id).executions` is the turn history, `card(id).runResults` are the recorded reports.

- **State** — the column of the card after an action (`todo` / `running` / `test` / `review` / `done` / `backlog`), its type (`feature` / `task` / `bug`), its `archivedAt`.
- **Result** — `execution.result` (`succeeded` / `failed` / `cancelled`), the `execution.summary` text, the `execution.error` text, the `runResults` content (summary, steps, files, commits).
- **Transition** — what exactly changed between two states: a launch moves the card to `running`, a successful turn with the `needTest` gate to `test`, a successful turn with the `needReview` gate to `review`, a successful turn without gates to `done`, an error nowhere (the card stays in `running`, because the work is fixed in place), a manual movement to the column named by the operator.

The transition rule is taken from the board: `phaseColumn()` in `src/core/card-phase.ts` is the single source, and `settledStatus()` in `src/core/tasks.ts` asks it on success, so the test does not duplicate the phase logic, it verifies it.

A refusal is a result just like a success: the test verifies that the card **did not change** state and that the answer or the error names the reason (`confirmation-required`, `running task cannot be moved`, `subtasks`).

## Protection against running in the working contour

1. **The sandbox physically cannot be a live directory.** The path is checked at creation (`assertIsolatedTarget`), not "by convention" in the scenario code.
2. **The default contour is narrow.** Only the system temporary directory. The user's home directory, the repository working directory and the installed plugin directory are rejected.
3. **The test's registry is a separate single-writer.** Even if the guard is bypassed, a second writer on the live registry is rejected by the lock, and the data is not damaged.
4. **Cleanup in the `afterEach` of every scenario.** Even a failed scenario leaves no test data behind; `removeStaleSandboxes()` removes the leftovers of a crashed run.
5. **The live DSH is not touched.** The tests do not start a service, do not take a port and do not write into the `$DSH_HOME` of a running host.

## Running

```sh
pnpm --filter @local/dsh-tasks-flow test
```

Only the scenario layer:

```sh
pnpm --filter @local/dsh-tasks-flow exec vitest run tests/board-scenarios.spec.ts tests/board-lifecycle.spec.ts tests/board-agent-tools.spec.ts tests/isolation-guard.spec.ts
```

The contour is selected through an environment variable:

```sh
TASKS_FLOW_TEST_CONTOUR=live-test pnpm --filter @local/dsh-tasks-flow test
```

### The Windows environment: `pnpm` under PowerShell

Under PowerShell the `pnpm` command resolves to the `pnpm.ps1` shim, which calls `node_modules/pnpm/pnpm` — a shell script without an extension, which Windows does not execute. In practice it looks like this: **the command prints nothing and always returns exit code 0**, even when the run failed. A run that silently "passed" is more dangerous than a failed one.

Therefore on Windows call the package manager either through `cmd` or through the `.cmd` shim:

```sh
pnpm.cmd --filter @local/dsh-tasks-flow test
cmd /c "pnpm --filter @local/dsh-tasks-flow test"
```

`npx vitest` does not work: there is no vitest binary in the package's `node_modules`. You can see the run output through `pnpm.cmd exec vitest run …` or `pnpm.cmd --filter @local/dsh-tasks-flow exec vitest run …`.

## How to write your own scenario

A scenario is an ordinary vitest file in `tests/`. The harness assembles a real board in a sandbox, so the file contains only the scenario itself: no sandbox, no stubs, no registry in it.

### File template

```ts
import { afterEach, describe, expect, it } from 'vitest'
import { BoardHarness } from './harness/board.ts'
import { cleanupAllSandboxes } from './harness/sandbox.ts'

const boards: BoardHarness[] = []

/**
 * A board under test, registered for cleanup.
 * @param options - how the board is set up.
 * @returns the board.
 */
function board(options: ConstructorParameters<typeof BoardHarness>[0] = {}): BoardHarness {
  const instance = new BoardHarness(options)
  boards.push(instance)
  return instance
}

afterEach(() => {
  for (const instance of boards.splice(0)) instance.dispose()
  cleanupAllSandboxes()
})

describe('the board under test', () => {
  it('operator runs a card and sees the run succeed', async () => {
    // Given a card waiting in the todo column
    const instance = board()
    const card = instance.createCard({ title: 'Write the release notes', prompt: 'Write the notes' })

    // When the operator runs the card
    instance.apply({ kind: 'run', taskId: card.id })
    await instance.settle()

    // Then the host completes the turn
    await instance.answer(card.id, 'completed', { text: 'The notes are written.' })

    // Then the card is done and its execution carries the verdict
    expect(instance.status(card.id)).toBe('done')
    expect(instance.card(card.id)?.executions.at(-1)?.result).toBe('succeeded')
  })
})
```

### The harness API

| Call | What it does |
|---|---|
| `board(options)` | Brings up a board in a new sandbox. Options: `label`, `clock`, `presets`, `workspaces`, `sessionDefaultPermission`, `maxSubtaskDepth`, `cardDefaults`, `reportTool`, `branchIsolationBaseBranch`. |
| `instance.createCard(input)` | Creates a card (the id is minted itself) and returns it as the board stored it. |
| `instance.apply(action)` | Performs one board action (`run`, `move`, `archive`, `report-result`, …) and returns a snapshot. |
| `instance.settle()` | Lets the launch chain finish (microtasks; no timer needed). |
| `instance.poll()` | One tick of the session polling: reads the session registry and draws the conclusion for what can already be concluded. |
| `instance.answer(cardId, outcome, { text })` | The host answers the turn (`completed` / `error` / `aborted`), after which the board reads the verdict. |
| `instance.status(cardId)` | The current column of the card. |
| `instance.card(cardId)` | The whole card: `executions`, `runResults`, `archivedAt`, `type`. |
| `instance.clock.advance(ms)` / `.set(at)` | Moves the board's time — for schedules and deadlines. |
| `instance.timers.fireInterval()` / `.fireTimeout()` | Fires the polling tick and the due moment. |
| `instance.host.prompts` / `.creates` / `.renames` / `.modelSelections` | What the board really asked the host for. |
| `instance.commands.commands` | Which commands the board handed into the session (for example `/permission …`). |
| `instance.dispose()` | Releases the board and removes the sandbox. |

### The rules of a scenario's form

`pnpm test:standards` at the repository root checks them:

- the test title starts with the role: `operator`, `user`, `admin`, `customer`, `guest`, `visitor`, `tenant`, `member`;
- the test body contains `// Given`, `// When`, `// Then`;
- no `vi.mock` and no `vi.spyOn` — the outside world is stubbed only by the stub classes of their own;
- no pauses: the time moves through `clock.advance()`, the ticks through `timers.fireInterval()` and `fireTimeout()`;
- a value is checked, not "definedness": `expect(card.status).toBe('todo')`, and not `expect(card).toBeDefined()`.

### When a scenario does not pass

- `no such fake session` — the board did not get as far as creating a session; the reason is in `card.executions.at(-1)?.error`;
- the card stayed in `running` after `answer` — the polling tick did not run: `await instance.poll()` is needed;
- `the action unexpectedly answered asynchronously` — the action turned out to be asynchronous; none of the available actions is, the check is left there on purpose;
- `unexpected gateway call: session/…` — the board started asking the host for something new; the call has to appear in `FakeHost`, otherwise the scenario sees an "unknown method" instead of an answer.

## Assumptions and boundaries

- The scenarios verify the **board**, not the browser half: the rendering of the cards and the mirroring of the snapshots are covered by the client layer's own tests.
- The live host is not substituted "for real": a scenario verifies the board's decisions on the data that `FakeHost` provides. Verification against a live host is a manual run on an isolated instance (a separate `DSH_HOME` and a separate profile, see the plugin runbook), it is not part of the automated run.
- The scenarios do not verify running in two processes at once: the single-writer registry is covered by a separate check of the refusal of a second writer.
- `FakeHost` serves the gateway calls that the runner makes; a new host call has to be added to the stub, otherwise the scenario sees an "unknown method" instead of an answer.
