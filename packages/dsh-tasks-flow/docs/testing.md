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
| The ten `tasks_flow_*` model tools | The `/permission` commands — `FakeCommandDispatcher` |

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
| Model surface | `tests/board-agent-tools.spec.ts` | The ten `tasks_flow_*` tools: creation, reading, listing, movement, reporting, launching, attaching to a parent, the refusal on a foreign card, the absence of a permission confirmation tool |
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

## Defect-to-test matrix

The phased-workflow suite (`tests/workflow-*.spec.ts`, the live stand `tests/harness/workflow.ts`) keeps its traceability here: every workflow case of feature #102 maps to a specification file and to the literal case names inside it. The matrix and the defect log below were relocated whole from the former workflow-test-suite contract (its live rules now live in `docs/features/contributing.md`; compression decision 6 of card #265, see the [stand and case-discipline note](../../../.agents/notes/implemented/testing/2026-12-17-workflow-test-suite-stand-and-case-discipline.md)); rows must not be dropped, and every new workflow case has to appear here naming an existing case. The row texts are preserved verbatim from the source contract; case names are written exactly as recorded in the files (with the role prefix `operator` that `test:standards` requires; the feature #102 matrix omits the prefix). The file `tests/workflow-phase-recovery.spec.ts` is not part of the #102 matrix and covers phase recovery after a restart additionally.

### `tests/workflow-isolation.spec.ts` (card #104)

| Workflow case | Case name |
|---|---|
| Каталог карточки живёт внутри проекта | `operator sees the card checkout inside the project`; `operator sees the card checkout hidden from the operator tree` |
| Сессия карточки открыта в каталоге карточки | `operator sees the card run opened in the card checkout` |
| Базовая ветка не тронута до фазы слияния | `operator sees the base branch alone until the merge phase` |
| Слияние карточки не меняет чек-аут оператора (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #111) | `operator sees the operator checkout untouched while the card branch merges back` |
| Конфликт разрешается моделью в каталоге карточки | `operator sees a merge conflict resolved inside the card checkout` |
| Неразрешённый конфликт не трогает базовую ветку, карточка ждёт человека | `operator sees the merge aborted without touching the base branch`; `operator sees the card wait for a person after an unresolved conflict`; `operator sees the card branch kept after an unresolved conflict` |
| Провалившийся прогон оставляет работу в ветке карточки | `operator sees the work kept on the card branch when the run fails`; `operator sees the base branch untouched when the run fails`; `operator sees the merge skipped when the run fails` |
| Ветка карточки удаляется только в `done` | `operator sees the card branch removed only when the card is done` |

### `tests/workflow-auto-review.spec.ts` (card #105)

| Workflow case | Case name |
|---|---|
| Слияние откладывается до вердикта | `operator sees the branch of the card held back from the base branch until the review speaks`; `operator sees the base branch carry none of the work while the review is pending`; `operator sees the card wait in the review column while its review runs` |
| Ревьюер — отдельная сессия `read-only` в каталоге карточки | `operator sees the reviewer open in the checkout of the card`; `operator sees the reviewer run in a session that never saw the work being written`; `operator sees the reviewer pinned read-only` |
| Переписка без инструмента вердиктом не считается | `operator sees a review that only speaks its verdict in prose counted as no verdict at all` |
| Молчание ревьюера — не одобрение | `operator sees a silent reviewer never approve the work` |
| Отклонение возвращает работу назад ровно один раз и в той же сессии | `operator sees a rejection send the work back into the session the work was made in`; `operator sees the work sent back exactly once`; `operator sees the rework reach the work session with the finding of the reviewer` |
| Второй шаг несёт только комментарии ревьюера, без текста первого шага (баг #316) | `operator sees the rework carry the review comments without the prompt of the first step` |
| После доработки идёт второй раунд ревью | `operator sees the card reviewed a second time after the rework` |
| Второе отклонение финально | `operator sees a second rejection leave the card waiting for a person`; `operator sees a second rejection send the work back no more than once` |
| Одобрение сливает работу и двигает карточку | `operator sees the approval merge the branch of the card into the base branch`; `operator sees the card move on after the approval`; `operator sees the checkout of the card closed after the approval` |
| Бриф ревьюера несёт id карточки и ничего из работы | `operator sees the review brief name the card it judges, and nothing of the change` |
| Вердикт применяется только после конца сессии ревьюера (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #113) | `operator sees the card claim no approval while the reviewer session is still running` |
| Каталог карточки живёт, пока жива сессия ревьюера (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #113) | `operator sees the checkout of the card stay alive while its reviewer runs` |
| Авторевью работает и без изоляции (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #114) | `operator sees an automatic review run on a card without isolation`; `operator sees the verdict stored on the card itself when the card has no isolation`; `operator sees the reviewer of a card without isolation open in the workspace of the card`; `operator sees the approval of a card without isolation move it on without a merge` |

### `tests/workflow-phase-order.spec.ts` (card #107, rewritten for the new test phase)

| Workflow case | Case name |
|---|---|
| Колонка выводится из фазы | `operator sees a card that owes no phase finish in the done column` |
| Тест выключен — слияние сразу после ревью | `operator sees the card with the test off merge right after the review and land in done` |
| Зелёный тест кладёт в базу ровно проверенное дерево | `operator sees the green test put exactly the tested tree into the base branch` |
| Красный тест не трогает базу, карточка ждёт в «Тесте» | `operator sees a red test leave the base branch untouched with the card waiting in the test column` |
| Колонка меняется ДО запуска теста (баг #308) | `operator sees the card leave the review column before the board test starts` |
| Отчёта нет — не зелёный и не красный | `operator sees a test that wrote no report leave the card waiting, not green` |
| Ручной гейт теста держит карточку на синхронизированной ветке | `operator sees the manual test gate wait on the synchronized branch and the confirmation carry it home` |
| База уехала вперёд за время теста — слияние всё равно происходит | `operator sees the merge happen anyway when the base moved during the test` |
| Карточка без изоляции тестируется на текущей ветке, рабочая копия не тронута | `operator sees the card tested on the current branch with the working copy untouched` |
| Конфликт синхронизации решает модель, повторного ревью нет | `operator sees the model resolve the conflict in the checkout of the card, without a second review` |
| Неразрешённый конфликт оставляет карточку ждать | `operator sees a conflict the resolution did not settle keep the card waiting` |
| Метки фаз вычисляются и не хранятся | `operator sees the mark of a missing report` |

### `tests/workflow-phase-recovery.spec.ts` (phase recovery)

| Workflow case | Case name |
|---|---|
| Работа ничего не меняет — карточка всё равно синхронизируется, тестируется и закрывается | `operator sees a card whose work changed nothing synchronized, tested and closed by a green test` |
| Потерянная сессия ревью кончается сбоем | `operator sees the review phase end in a crash the card names` |
| Уцелевшая сессия ревью держит фазу открытой | `operator sees a review whose session survived the restart keep waiting` |
| Потерянное разрешение конфликта оставляет карточку ждать | `operator sees a lost conflict resolution leave the card waiting with its conflict` |
| Перезапуск Host не оставляет тестовую фазу без процесса | `operator sees the interrupted test leave no phase without a process` |
| Карточка ждёт человека, а не теста, который никто не запустит | `operator sees the card wait for a person rather than for a test nobody runs` |

### `tests/workflow-no-merge.spec.ts` (a card whose merge is forbidden)

| Workflow case | Case name |
|---|---|
| База не тронута прогоном карточки без слияния | `operator sees the base branch alone after the run of an experiment card` |
| Ветка и каталог карточки удаляются | `operator sees the card branch and its checkout gone after the run` |
| Карточка ждёт прочтения, слияние помечено как выброшенное | `operator sees the card wait in review with the merge marked as discarded` |
| Подтверждение оператора закрывает карточку без слияния | `operator confirming the review of an experiment card closes it` |
| То же и для карточки типа `research` | `operator sees a research card with isolation discarded as well` |
| Обычная карточка сливается как прежде | `operator sees an ordinary card merged back as before` |
| Провалившийся прогон оставляет карточку в `running` | `operator sees the card wait in running after a failed run of an experiment card` |
| Каталог карточки живёт внутри проекта | `operator sees the checkout of an experiment card inside the project` |
| Ответ карточки — это её отчёт | `operator sees the report of an experiment card as the result of the card` |

### `tests/workflow-run-results.spec.ts` (card #108)

| Workflow case | Case name |
|---|---|
| Только инструмент отчёта пишет результаты | `operator sees no run results on a card whose run never called the report tool`; `operator sees the report tool put a result on the card`; `operator sees the recorded result in the ledger file on disk` |
| Запись несёт сводку, шаги, файлы и коммиты | `operator sees a recorded result carry the summary, the steps, the files and the commits` |
| Каждый прогон добавляет свою запись | `operator sees every run of the card add its own result` |
| Правка, удаление и очистка работают | `operator sees an update rewrite the text of a recorded result`; `operator sees a delete remove one result from the card`; `operator sees a clear empty the whole history of the card` |
| Карточка без отчёта при `reportResults` проваливается с `report-missing` | `operator sees a card that owes a report fail its run with the report-missing code`; `operator sees a card that owes a report keep its column when the report is missing`; `operator sees the mark of a missing report on a card that owes one` |
| Карточка без `reportResults` по этой причине не проваливается | `operator sees a card that declined the report never fail for the missing one` |
| Результат переживает закрытие прогона (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #112) | `operator sees the result stay on the card after the run settles`; `operator sees the result stay on the card after the review phase merged the branch` |
| Результат остаётся на карточке, а ревьюер читает его сам | `operator sees the reviewer sent to the card that holds what the run reported` |

### `tests/workflow-persistence.spec.ts` (card #109)

| Workflow case | Case name |
|---|---|
| Карточка переживает перезапуск доски | `operator sees the gates of the card after the Host restarted`; `operator sees the isolation of the card after the Host restarted`; `operator sees the run results of the card after the Host restarted`; `operator sees the phase verdict of the card after the Host restarted`; `operator sees the column of the card after the Host restarted`; `operator sees the ledger file hold the same card after the Host restarted` |
| Файл реестра совпадает с памятью Host | `operator sees the ledger file carry the card the Host holds in memory`; `operator sees the ledger file carry the current schema of the registry`; `operator sees every write of the board raise the revision of the ledger file` |
| Импорт не стирает историю карточки (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #112) | `operator sees a browser import keep the run results of the card`; `operator sees a browser import keep the isolation of the card`; `operator sees a browser import keep the gates of the card`; `operator sees a second import of the same browser document change nothing`; `operator sees a browser import leave the cards it does not mention alone` |
| Примирение фаз после перезапуска (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #115) | `operator sees a phase session lost across a Host restart not leave the card pending for ever`; `operator sees a card whose test came out red wait in the test column across a Host restart`; `operator sees a phase session that survived the Host restart keep waiting` |

### `tests/workflow-test-infra-bootstrap.spec.ts` (test-infrastructure bootstrap, card T2)

| Workflow case | Case name |
|---|---|
| Карточка держится, bootstrap-карточка создаётся одна | `operator sees a card held and one bootstrap card created when the passport is missing` |
| Вторая карточка переиспользует открытую bootstrap-карточку | `operator sees a second held card reuse the open bootstrap card instead of creating another` |
| Слияние bootstrap-карточки освобождает очередь и стартует её | `operator sees the waiting card released and started once the bootstrap card merges` |
| Режим `off` пропускает запуск без проб-держания | `operator sees the workspace in the off mode start its run without a probe hold` |
| Проект без кода стартует обычно и не поднимает инфраструктуру | `operator sees the workspace with no code start its run and ask for no infrastructure` |

### `tests/workflow-test-passport.spec.ts` (the project passport as the card's test, bug #286)

| Workflow case | Case name |
|---|---|
| Тест карты идёт скриптом паспорта, а не пустой настройкой доски | `operator sees a card of a project that declares its test tested by that test` |
| Зелёный паспорт выпускает карту в `done` | `operator sees a card of a project that declares its test released by that test into done` |
| Режим `off` не отменяет объявленный проектом тест | `operator sees the workspace with the infrastructure check off tested by its passport too` |
| Подмена паспорта в ветке карты не меняет её судью (anti-tamper) | `operator sees the card that rewrites its own passport judged by the base branch script` |
| Ни паспорта, ни команды доски — прежний `not-configured` | `operator sees a project without a passport on a board without a command still read not configured` |

## Defect log

Every defect is named in the expectation of its own case; when the defect returns, the case fails naming the defect instead of being skipped. Defect cards #111, #112, #113 and #115 are closed (`done`), #114 is open (`running`): at the time the source contract was written all five defects were already fixed in the tree, so the catching cases are green and stay in the suite as regression protection.

- #111 — слияние меняет чек-аут оператора → `operator sees the operator checkout untouched while the card branch merges back` (`tests/workflow-isolation.spec.ts`). Исправление: [workflow](features/workflow.md) (слияние и синхронизация идут во временных чекаутах, ветка двигается через `git update-ref`).
- #112 — результаты прогона пропадают → `operator sees the result stay on the card after the run settles` и `operator sees the result stay on the card after the review phase merged the branch` и `operator sees the reviewer sent to the card that holds what the run reported` (`tests/workflow-run-results.spec.ts`); `operator sees a browser import keep the run results of the card` (`tests/workflow-persistence.spec.ts`). Исправление: [reports](features/reports.md) (запись карточки целиком — это слияние через `src/core/task-merge.ts`, а не замена).
- #113 — вердикт ревью применяется раньше времени → `operator sees the card claim no approval while the reviewer session is still running` и `operator sees the checkout of the card stay alive while its reviewer runs` (`tests/workflow-auto-review.spec.ts`). Исправление: [review](features/review.md) (вердикт записывается в момент вызова и применяется в конце сессии ревьюера).
- #114 — автофазы не работают без изоляции → `operator sees an automatic review run on a card without isolation` и смежные кейсы без изоляции (`tests/workflow-auto-review.spec.ts`); `operator sees the card tested on the current branch with the working copy untouched` (`tests/workflow-phase-order.spec.ts`). Карточка дефекта ещё открыта; атрибут дефекта в ожидании сохранён, и кейсы уведомят о возврате дефекта именем.
- #115 — карточка застревает в «Тест» → `operator sees a phase session lost across a Host restart not leave the card pending for ever`, `operator sees a card whose test came out red wait in the test column across a Host restart` и `operator sees a phase session that survived the Host restart keep waiting` (`tests/workflow-persistence.spec.ts`); `operator sees the interrupted test leave no phase without a process` (`tests/workflow-phase-recovery.spec.ts`). Исправление: [project-testing](features/project-testing.md) (потерянная сессия фазы и прерванный тест примиряются на старте Host).
- #286 — проверка говорит `ready`, а карточка висит в «Тесте» с «тесты не настроены» → `operator sees a card of a project that declares its test tested by that test` и `operator sees the card that rewrites its own passport judged by the base branch script` (`tests/workflow-test-passport.spec.ts`). Причина: тест карты разрешал настройки доски без паспорта (`boardTestSettingsOf` вместо `resolveTestSettings`), тогда как проб и доктор паспорт уже учили. Исправление: [project-testing](features/project-testing.md) (test infrastructure and auto-verification).
