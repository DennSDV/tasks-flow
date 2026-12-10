# Система автоматизированного тестирования доски Tasks Flow

Файл принадлежит пакету `packages/dsh-tasks-flow` и описывает, как тестируется плагин: в каком окружении, какими заглушками, что проверяется и как система защищает рабочий контур от записи тестовых данных.

## Назначение и границы

Задача карточки — покрыть сквозные сценарии доски (создание карточек, запуск, получение и обработка ответа, перемещение по воркфлоу, запись отчёта о работе) так, чтобы тесты не трогали данные работающей доски.

Система состоит из трёх частей:

| Часть | Где лежит | Что делает |
|---|---|---|
| Стенд (harness) | `tests/harness/` | Собирает настоящую доску внутри изолированной песочницы |
| Сценарии | `tests/board-*.spec.ts`, `tests/isolation-guard.spec.ts` | Проверяют поведение доски по сценариям оператора и модели |
| Охрана (guard) | `tests/harness/sandbox.ts` | Не даёт тесту записать в рабочий контур |

Единичные тесты уже существующих правил (реестр, протокол, cron, воркфлоу колонок) лежат в `tests/` и остаются на своих местах: этот слой добавляет сквозной уровень поверх них, а не заменяет их.

## Модель изоляции

Доска пишет в два места, которые принадлежат живой установке:

- `$DSH_HOME/tasks-flow/ledger-v2.json` — авторитетный реестр карточек (единственный писатель, защита `ledger-v2.lock`);
- `$DSH_HOME/tasks-flow/attachments/` — собственное хранилище вложений доски.

Тест не должен писать ни туда, ни туда. Поэтому каждый сценарий работает в **песочнице** (`tests/harness/sandbox.ts`):

```
<tmp>/dsh-tasks-flow-test-<label>-XXXXXX/     <- песочница играет роль DSH_HOME
  tasks-flow/
    ledger-v2.json                              <- реестр теста
    ledger-v2.lock
    attachments/                                <- хранилище вложений теста
```

Песочница повторяет **форму** живого каталога, поэтому код под тестом не может отличить тест от боевой установки: тот же путь, тот же `HostTaskLedger`, тот же single-writer.

Изоляция держится на четырёх независимых замках:

1. **Отдельный каталог данных.** Реестр теста — отдельный файл со своим замком; вторая доска на том же каталоге отвергается блокировкой, а не соглашением.
2. **Запрет на рабочие каталоги.** `assertIsolatedTarget()` отказывается принимать путь внутри живого `DSH_HOME`, внутри его каталога доски (`$DSH_HOME/tasks-flow`) и внутри дома изолированного инстанса плагина (`~/.dsh-tasks-flow`), где тоже лежит настоящая доска.
3. **Контур.** По умолчанию (`TASKS_FLOW_TEST_CONTOUR=isolated`) песочница может лежать только в системном временном каталоге. Второй контур (`live-test`) добавляет один выделенный дом `~/.dsh-tasks-flow-test`, в котором никто не работает; включается только явной переменной окружения.
4. **Очистка.** `cleanupAllSandboxes()` удаляет все открытые песочницы, `removeStaleSandboxes()` — остатки аварийно завершённого прогона (префикс каталогов `dsh-tasks-flow-test-`). Набор файлов набора идёт параллельными процессами, поэтому песочница хранит pid владельца (файл `.owner`), а уборка остатков бережёт песочницы живых процессов: иначе один процесс уборки забрал бы рабочий каталог у теста, который идёт прямо сейчас.

Ни одна из этих мер не заменяет остальные: запрет путей не мешает песочнице остаться на диске, очистка не мешает следующему тесту указать рабочий каталог.

## Что подменено, а что оставлено настоящим

Ключевое решение: **подменяется внешнее, правила остаются настоящими.**

| Настоящее (проверяется) | Заглушка (заменяет внешнее) |
|---|---|
| `HostTaskLedger` — реестр, миграции, single-writer | Каталог данных — песочница |
| `TasksFlowHostService` — действия, гейты, запуск, опрос | Хост DSH — `FakeHost` (шлюз `session/*`, `agentPresets/*`) |
| `HostExecutionRunner` — запуск сессии, вердикт хода | Часы — `TestClock` |
| `src/core/*` — правила колонок, гейтов, прав, результатов | Таймеры — `ControllableTimers` |
| Девять модельных инструментов `tasks_flow_*` | Команды `/permission` — `FakeCommandDispatcher` |

Правило, которое сломалось, ломается и в сценарии: подменён только «мир снаружи» доски, а не сама доска.

### `FakeHost` — шлюз вместо живого DSH

`tests/harness/fake-host.ts` реализует `TypertGateway` и обслуживает ровно те вызовы, которые делает раннер:

- `session/create` — создаёт сессию, запоминает `workspaceId` / `agentPreset`;
- `session/rename`, `session/prompt` — пишут переименование и текст промпта, которые сценарий читает;
- `session/list` — отдаёт реестр сессий с признаком `running`;
- `session/page` / `session/follow` — отдают историю сессии;
- `agentPresets/list`, `session/modelCatalog` — отдают каталог пресетов и моделей.

Метод `respond(sessionId, outcome)` пишет в историю то, что пишет живой хост: блок `assistant/message` с текстом и событие `turn/end` с `reason.kind` (`completed` / `error` / `aborted`). Вердикт хода (`src/host-runner.ts`, правило `nonCompletedTurnEnd`) выводится из этих же событий, поэтому «успех» и «ошибка» в тесте — это настоящие вердикты доски, а не подставленные значения.

### `ControllableTimers` и `TestClock`

Доска читает часы в нескольких местах (начало хода, цели расписаний, моменты закрытия) и заводит таймеры (опрос сессий, срабатывание расписания). Тест не ждёт стенного времени: `TestClock.advance()` двигает время, `ControllableTimers.fireInterval()` / `fireTimeout()` имитируют тик опроса и наступление срока. Правило `no-arbitrary-sleep` репозитория соблюдается буквально — в тестах нет ни одной паузы.

## Слои сценариев

| Слой | Файл | Что покрывает |
|---|---|---|
| Ключевые сценарии | `tests/board-scenarios.spec.ts` | Создание карточки, тип карточки по положению, запуск, приём ответа, успех/ошибка, гейты теста и ревью, ручное перемещение, отказ переместить работающую карточку, запись результата, срабатывание расписания, изоляция данных, отказ второму писателю |
| Жизненный цикл | `tests/board-lifecycle.spec.ts` | Архив и восстановление, запрет удаления родителя с подзадачей, гейт подтверждения прав (отказ и успех), принудительный пресет диспетчера, повторный запуск после ошибки, прерванный ход, требование отчёта, карточка с активным расписанием |
| Модельная поверхность | `tests/board-agent-tools.spec.ts` | Девять инструментов `tasks_flow_*`: создание, чтение, список, перемещение, отчёт, запуск, привязка к родителю, отказ по чужой карточке, отсутствие инструмента подтверждения прав |
| Охрана | `tests/isolation-guard.spec.ts` | Отказ рабочих каталогов, отказ каталога вне контура, приём песочницы, очистка, удаление остатков аварийного прогона |

### Проверка состояний, результатов и переходов

Сценарий читает **карточку**, а не внутренности доски: `card(id).status` — колонка, `card(id).executions` — история ходов, `card(id).runResults` — записанные отчёты.

- **Состояние** — колонка карточки после действия (`todo` / `running` / `test` / `review` / `done` / `backlog`), её тип (`feature` / `task` / `bug`), её `archivedAt`.
- **Результат** — `execution.result` (`succeeded` / `failed` / `cancelled`), текст `execution.summary`, текст `execution.error`, содержимое `runResults` (сводка, шаги, файлы, коммиты).
- **Переход** — что именно изменилось между двумя состояниями: запуск переводит карточку в `running`, успешный ход с гейтом `needTest` — в `test`, успешный ход с гейтом `needReview` — в `review`, успешный ход без гейтов — в `done`, ошибка — никуда (карточка остаётся в `running`, потому что работу исправляют на месте), ручное перемещение — в названную оператором колонку.

Правило перехода берётся у доски: `phaseColumn()` в `src/core/card-phase.ts` — единственный источник, а `settledStatus()` в `src/core/tasks.ts` спрашивает его на успехе, поэтому тест не дублирует логику фаз, а проверяет её.

Отказ — такой же результат, как успех: тест проверяет, что карточка **не сменила** состояние и что в ответе или ошибке назван повод (`confirmation-required`, `running task cannot be moved`, `subtasks`).

## Защита от запуска в рабочем контуре

1. **Песочница физически не может быть живым каталогом.** Путь проверяется при создании (`assertIsolatedTarget`), а не «по соглашению» в коде сценария.
2. **Контур по умолчанию узкий.** Только системный временный каталог. Домашний каталог пользователя, рабочий каталог репозитория и каталог установленного плагина отвергаются.
3. **Реестр теста — отдельный single-writer.** Даже если обойти охрану, второй писатель на живом реестре будет отвергнут блокировкой, а данные — не повреждены.
4. **Очистка в `afterEach` каждого сценария.** Даже упавший сценарий не оставляет тестовых данных; `removeStaleSandboxes()` убирает остатки аварийного прогона.
5. **Живой DSH не трогается.** Тесты не поднимают сервис, не занимают порт и не пишут в `$DSH_HOME` работающего хоста.

## Запуск

```sh
pnpm --filter @local/dsh-tasks-flow test
```

Только сценарный слой:

```sh
pnpm --filter @local/dsh-tasks-flow exec vitest run tests/board-scenarios.spec.ts tests/board-lifecycle.spec.ts tests/board-agent-tools.spec.ts tests/isolation-guard.spec.ts
```

Контур выбирается переменной окружения:

```sh
TASKS_FLOW_TEST_CONTOUR=live-test pnpm --filter @local/dsh-tasks-flow test
```

### Окружение Windows: `pnpm` под PowerShell

Под PowerShell команда `pnpm` резолвится в шим `pnpm.ps1`, который зовёт `node_modules/pnpm/pnpm` — шелл-скрипт без расширения, который Windows не исполняет. На практике это выглядит так: **команда не печатает ничего и всегда возвращает код 0**, даже когда прогон упал. Прогон, который молча «прошёл», опаснее упавшего.

Поэтому на Windows вызывайте пакетный менеджер либо через `cmd`, либо через `.cmd`-шим:

```sh
pnpm.cmd --filter @local/dsh-tasks-flow test
cmd /c "pnpm --filter @local/dsh-tasks-flow test"
```

`npx vitest` не работает: бинарника vitest нет в `node_modules` пакета. Видеть вывод прогона можно через `pnpm.cmd exec vitest run …` или `pnpm.cmd --filter @local/dsh-tasks-flow exec vitest run …`.

## Как написать свой сценарий

Сценарий — обычный vitest-файл в `tests/`. Каркас собирает настоящую доску в песочнице, поэтому файл содержит только сам сценарий: ни песочницы, ни заглушек, ни реестра в нём нет.

### Шаблон файла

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

### API каркаса

| Вызов | Что делает |
|---|---|
| `board(options)` | Поднимает доску в новой песочнице. Опции: `label`, `clock`, `presets`, `workspaces`, `sessionDefaultPermission`, `maxSubtaskDepth`, `cardDefaults`, `reportTool`, `branchIsolationBaseBranch`. |
| `instance.createCard(input)` | Создаёт карточку (id минтится сам) и возвращает её как доска её сохранила. |
| `instance.apply(action)` | Выполняет одно действие доски (`run`, `move`, `archive`, `report-result`, …) и возвращает снимок. |
| `instance.settle()` | Даёт цепочке запуска завершиться (микротаски; таймер не нужен). |
| `instance.poll()` | Один тик опроса сессий: читает реестр сессий и подводит итоги тому, что уже можно подвести. |
| `instance.answer(cardId, outcome, { text })` | Хост отвечает на ход (`completed` / `error` / `aborted`), после чего доска читает вердикт. |
| `instance.status(cardId)` | Текущая колонка карточки. |
| `instance.card(cardId)` | Вся карточка: `executions`, `runResults`, `archivedAt`, `type`. |
| `instance.clock.advance(ms)` / `.set(at)` | Двигает время доски — для расписаний и сроков. |
| `instance.timers.fireInterval()` / `.fireTimeout()` | Отрабатывает тик опроса и наступивший срок. |
| `instance.host.prompts` / `.creates` / `.renames` / `.modelSelections` | Что доска реально просила у хоста. |
| `instance.commands.commands` | Какие команды доска отдала в сессии (например `/permission …`). |
| `instance.dispose()` | Освобождает доску и удаляет песочницу. |

### Правила оформления сценария

Их проверяет `pnpm test:standards` в корне репозитория:

- заголовок теста начинается с роли: `operator`, `user`, `admin`, `customer`, `guest`, `visitor`, `tenant`, `member`;
- тело теста содержит `// Given`, `// When`, `// Then`;
- никаких `vi.mock` и `vi.spyOn` — внешний мир подменяется только своими классами-заглушками;
- никаких пауз: время двигается через `clock.advance()`, тики — через `timers.fireInterval()` и `fireTimeout()`;
- проверяется значение, а не «определённость»: `expect(card.status).toBe('todo')`, а не `expect(card).toBeDefined()`.

### Когда сценарий не проходит

- `no such fake session` — доска не дошла до создания сессии; причина в `card.executions.at(-1)?.error`;
- карточка осталась в `running` после `answer` — не отработал тик опроса: нужен `await instance.poll()`;
- `the action unexpectedly answered asynchronously` — действие оказалось асинхронным; среди доступных действий таких нет, проверка оставлена намеренно;
- `unexpected gateway call: session/…` — доска начала звать хост о новом; вызов обязан появиться в `FakeHost`, иначе сценарий увидит «неизвестный метод» вместо ответа.

## Допущения и границы

- Сценарии проверяют **доску**, а не браузерную половину: рендеринг карточек и зеркалирование снимков покрыты собственными тестами клиентского слоя.
- Живой хост не подменяется «по-настоящему»: сценарий проверяет решения доски на данных, которые задаёт `FakeHost`. Проверка против живого хоста — ручной прогон на изолированном инстансе (отдельный `DSH_HOME` и отдельный профиль, см. рунбук плагина), он не входит в автоматический прогон.
- Сценарии не проверяют работу в двух процессах одновременно: single-writer реестра покрыт отдельной проверкой отказа второму писателю.
- `FakeHost` обслуживает те вызовы шлюза, которые делает раннер; новый вызов хоста обязан быть добавлен в заглушку, иначе сценарий увидит «неизвестный метод» вместо ответа.
