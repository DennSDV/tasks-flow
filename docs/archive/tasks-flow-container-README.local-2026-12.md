# Tasks Flow — локальная рабочая копия

## Что где

| Путь | Что это |
|---|---|
| `D:\AI\DSH_Plugins\tasks-flow\` | корень проекта (эта папка) |
| `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web\` | **клон** — рабочая копия монорепозитория `dsh-web` |
| `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web\packages\dsh-tasks-flow\` | сам плагин (`@local/dsh-tasks-flow` — «Tasks Flow») |
| `D:\AI\DSH_Plugins\tasks-flow\AGENTS.md` | правила агента этого проекта (не из клона) — на русском, перенесены из `packages/dsh-tasks-flow/AGENTS.md` клона 2026-12-09; с 2026-12-09 это **краткая карта** возможностей со ссылками на подробные документы |
| `D:\AI\DSH_Plugins\tasks-flow\docs\features\` | подробный контракт каждой возможности — по одному файлу на фичу (30 файлов); читать только по теме задачи |
| `D:\AI\DSH_Plugins\tasks-flow\docs\parallel-install-runbook.md` | **runbook**: как с нуля поставить переименованный пакет dsh-web рядом с оригиналом в одном профиле DSH (без конфликтов) |
| `D:\AI\DSH_Plugins\tasks-flow\docs\isolated-instance.md` | **runbook**: отдельный `DSH_HOME` + отдельный профиль `tasks-flow` — изолированный стенд для нашей доски |

Клон лежит в подпапке `tasks-flow-web`, потому что в корне монорепозитория есть **свой** `AGENTS.md` — если бы клон был в корне проекта, он затёр бы эти инструкции. Поэтому правила пакета лежат в корне проекта, а в клоне на их месте стоит указатель.

## Git

- `origin` → https://github.com/DennSDV/tasks-flow (наш клон монорепозитория; форк апстрима, переименован 2026-12-07)
- `upstream` → https://github.com/zhu1090093659/dsh-web (оригинал автора)
- Рабочая ветка: **`tasks-flow/v0.4.22`** (база — тег `v0.4.22`).
  Ключевые коммиты: `d15c93e83` — снимок состояния до ренейминга (точка отката),
  `c79efe86c` — сам ренейминг, `e53035132` — замещение старой Agent Note,
  `8e61dde31` — скрытие панели Tasks Flow в мобильном слое.
- Идентичность коммитов в локальном репо: `Denis <denis@localhost>`.
- Сабмодули `satellites/*` инициализированы (`git submodule update --init --recursive`).

Полезное:

```sh
git fetch upstream --tags          # забрать свежее из оригинала
git fetch origin
git log --oneline v0.4.22..tasks-flow/v0.4.22
git diff --shortstat
```

## Окружение

- pnpm 11.24.0 (по `packageManager` в корневом `package.json`), node v26.13.1.
- Зависимости установлены (`pnpm install --frozen-lockfile`), 24 workspace-проекта.
- `node scripts/host-sdk-link.mjs` — **выполнен**: `node_modules/@deepseek-ai` запинен на
  локальный SDK установленного DSH (`C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh`,
  когорт **0.2.3-alpha.3**). `node scripts/host-sdk-link.mjs --check` → `check: ok`.
  Регламент репозитория требует именно пин на хостовый SDK (одна копия SDK в процессе).
- Проверка: `node_modules\.bin\tsgo --version` → 7.0.0-dev.20260707.2.

## Известное расхождение: когорт SDK

Плагин **0.4.22** написан под когорт SDK **0.2.3-alpha.2**, а установленный DSH — **0.2.3-alpha.3**.
В alpha.3 слот-ядро **перенесено в подпуть**: корневой экспорт
`@deepseek-ai/dsh-client-ui-slots` теперь содержит только `apply`, а `SlotCore` живёт
в подпути `@deepseek-ai/dsh-client-ui-slots/client`. Символа `Core` в SDK нет ни в alpha.3,
ни в alpha.4 (0 совпадений по всем `*.d.ts`/`*.js` установленного SDK) — вариант «заменить
`SlotCore` на `Core`» нерабочий, правильный путь — подпуть `/client`, как в upstream `dev`.

Из-за этого на текущем (хостовом) пине:

- `pnpm --filter @local/dsh-tasks-flow typecheck` → **проходит**;
- `pnpm --filter @local/dsh-tasks-flow test` → **1299 passed, 1 skipped** (112 файлов);
  тесты пакета зелёные полностью, потому что импорт `SlotCore` в них переведён на подпуть `/client`.

Соседние пакеты, файлы которых мы не трогали, на том же хосте падают по той же причине:
`dsh-browser-view`, `dsh-market`, `dsh-remote-web-ui` (typecheck `TS7006`) и
`dsh-skill-explorer`, `dsh-ssh` (`TypeError: SlotCore is not a constructor` в
`tests/native-panel-registry.spec.ts`) — те же падения воспроизводятся на неизменённой базе
`v0.4.22` (проверено через `git stash`).

Оставшееся падение — следствие дрейфа когорта, а не дефект кода 0.4.22: в registry-копии alpha.2
экспорт `SlotCore` есть в корне, в alpha.3 его нет. Дрейф бьёт **ровно по одному месту** —
`packages/dsh-tasks-flow/tests/native-panel-registry.spec.ts:14` (value-импорт `SlotCore` с корня).
Остальной пакет не затронут: все `@deepseek-ai/*` в браузерной половине — type-only.
`typecheck` остаётся зелёным, потому что условие `types` корня в alpha.3 указывает на
`lib/types/client/index.d.ts`, где `SlotCore` объявлен: types ≠ runtime внутри одного пакета.

Варианты (решение за пользователем):

1. **Портировать пакет на alpha.3** — заменить импорт `SlotCore` на подпуть `/client`
   (как сделано в upstream `dev`). Это первая содержательная правка нашей ветки `tasks-flow/v0.4.22`.
2. **Перейти на `dev` апстрима** (0.4.23) — там уже `SlotCore` импортируется из
   `@deepseek-ai/dsh-client-ui-slots/client`, но когорт там **alpha.4**, что дальше от нашего хоста.
3. **Оставить 0.4.22 как есть** и вести разработку под registry-когорт alpha.2
   (`pnpm install --ignore-scripts` без пинa) — гейты typecheck/test будут зелёными,
   но плагин нельзя загрузить в работающий хост без пинa на alpha.3.

## Новое имя: Tasks Flow

Плагин переименован целиком — суффикс `-sdv` убран, чтобы продукт не читался как вариант
апстримной доски. Источник истины по новой идентичности:
`.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md` (в клоне).

| Пространство | Апстрим (не наш) | У нас |
|---|---|---|
| npm-пакет | `@linxin666/dsh-client-ui-task-board` | `@local/dsh-tasks-flow` |
| каталог пакета | `packages/dsh-task-board` | `packages/dsh-tasks-flow` |
| строка `cordis.patch.yml` | `ui-task-board` | `ui-tasks-flow` |
| строка агрегата `dsh-web-all` | `web-ui-task-board` | `web-ui-tasks-flow` |
| cordis-сервис | `taskBoard` | `tasksFlow` |
| HTTP-префикс | `/api/task-board` | `/api/tasks-flow` |
| агент-инструменты | `task_board_*` | `tasks_flow_*` |
| namespace локализации/настроек | `task-board` | `tasks-flow` |
| панель и слоты | `task-board.*` | `tasks-flow.*` |
| реестр | `$DSH_HOME/task-board/` | `$DSH_HOME/tasks-flow/` |
| ключ localStorage | `dsh.taskBoard.v1` | `dsh.tasksFlow.v1` |
| renderer-hook карточки | `taskBoardSettingsCard` | `tasksFlowSettingsCard` |

Установка в профиль `web`:

```sh
cd D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web
pnpm --filter @local/dsh-tasks-flow build
dsh plugin --profile web add link:D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web\packages\dsh-tasks-flow
```

`dsh plugin add` дописывает имя в `dsh.profile.bundles` (после строки оригинала), создаёт
симлинк в `node_modules` и не трогает `cordis.patch.yml` профиля.

Работающий хост DSH подхватывает новую строку **без перезапуска** (loader пересобирает
ростер), но чтобы новая browser-half загрузилась в уже открытой вкладке GUI, DSH нужно
перезапустить — **это делает пользователь**.

### Ключевые решения по независимости (итог)

| Что | Решение |
|---|---|
| Ключ браузерного хранилища | пакет использует `dsh.tasksFlow.v1`; апстримный `dsh.taskBoard.v1` **не читается и не пишется** — именно общий ключ был причиной «задачи добавились не в тот плагин» |
| Ключ renderer-hook карточки | `tasksFlowSettingsCard` (у апстрима `taskBoardSettingsCard`); имя хука глобально, дубликат роняет рендерер |
| Ключи телеметрии | свои, не общие с семейством (`dsh-tasks-flow-telemetry-visitor`, `dsh-tasks-flow-telemetry-day:*`, `dsh-tasks-flow-telemetry-opt-out`): отдельный анонимный канал продукта и собственный выключатель в его карточке настроек («Приватность и телеметрия»); общий opt-out семейства остаётся глобальным выключателем, а семейный `visitor` намеренно не мигрируется |
| Хранилище вложений | **своё**: `$DSH_HOME/tasks-flow/attachments`, идентификаторы `tasks-flow:v1:<kind>:sha256:<digest>`. Общий `$DSH_HOME/attachments` (официальный сервис вложений DSH) читается **только ради политики изображений** (может лишь опустить лимиты) и никогда не получает байты доски; идентификатор чужого пространства отвергается на воротах протокола и отбрасывается при загрузке реестра |
| Привязка карточки настроек | только своя строка `ui-tasks-flow` и свой namespace `tasks-flow`; к агрегатной строке карточка не привязывается |
| Агрегат | строка агрегата публикуется под собственным id `web-ui-tasks-flow` (связь со standalone-строкой — `familyIds: { ui-tasks-flow: web-ui-tasks-flow }`); id `web-ui-task-board` остаётся за апстримным агрегатом — общий id в глобальном пространстве загрузчика вытеснял бы одну из двух досок |
| Пакеты-расширения | `dsh-task-board-github / -team / -ssh / -remote` **убраны**: они ссылались на сервис `taskBoard` и слоты `task-board.*`, то есть расширяли оригинальную доску, а не нашу. Решение зафиксировано в Agent Note `.agents/notes/implemented/simplification/2026-12-07-remove-task-board-extensions-from-the-fork.md` и в `retiredPlugins` агрегата |
| Мобильный слой | панель Tasks Flow (`data-dsh-plugin="tasks-flow"`) скрывается на телефоне вместе с апстримной доской: `packages/dsh-remote-web-ui/src/client/mobile-adapt.ts` |
| Блокировка сна | **своя**: у каждой доски свой `PowerInhibitor` со своими счётчиками и своими причинами удержания (свои запущенные карточки, свои запуски в пути, свои включённые расписания, своё неизвестное состояние сессий). Чужие сессии (другая доска, собственные диалоги оператора) **никогда** не держат эту доску; `updateReasons`/`release` не трогают чужую блокировку. Держатель назван `tasks-flow` и пишется в каждую строку лога и в описание OS-блокировки Linux. Уровень ОС при этом остаётся общесистемным (`systemd-inhibit`/`caffeinate`/`SetThreadExecutionState` — это свойство платформы, не дефект и не общий счётчик). Решение: `.agents/notes/implemented/feature/2026-12-07-task-board-own-idle-sleep-hold.md` |

### Текущее состояние установки

- Старый форк `@linxin666/dsh-client-ui-task-board-sdv` **удалён из профиля** (2026-12-07).
  Его каталог данных перенесён в `$DSH_HOME/tasks-flow/` (шаг 7.1 runbook); исходные файлы
  сохранены рядом как `ledger-v2.json.migrated-from-fork` и
  `ledger-v2.json.pre-tasks-flow-migration.bak` (в бэкапе — 7 исследовательских карточек
  старого форка, они не засеяны в новый реестр).
- Новый пакет `@local/dsh-tasks-flow` **установлен** в профиль `web`
  (`dsh plugin --profile web add link:…`), строка загрузчика — `ui-tasks-flow`.
- Апстрим `@linxin666/dsh-client-ui-task-board@0.4.22` в профиле `web` остаётся.

## Изолированный инстанс для нашей доски

Отдельный `DSH_HOME` (`C:\Users\Denis\.dsh-tasks-flow`) + отдельный профиль
`tasks-flow` (base + web-app + `@local/dsh-tasks-flow`) — стенд, где живёт **только**
наша доска. Рабочий профиль `web` не тронут.

Зачем оба уровня: реестр доски адресуется как `<DSH_HOME>\tasks-flow\`
(`tasks-flow-web/packages/dsh-tasks-flow/src/host-ledger.ts:567`) — он привязан к
home, а не к профилю, и работает в режиме single-writer. Поэтому профиль без
отдельного home изоляции реестра не даёт, а отдельный home без отдельного профиля
не выводит из инстанса апстримную доску.

```powershell
# разовая установка (идемпотентна)
powershell -NoProfile -ExecutionPolicy Bypass -File tools\setup-isolated-instance.ps1
# запуск на :3081 (рабочий инстанс web занимает :3080)
powershell -NoProfile -ExecutionPolicy Bypass -File tools\start-tasks-flow.ps1
```

Подробности, проверка, откат и план «наш плагин заменит `task-board` в `web`» —
в [`docs/isolated-instance.md`](docs/isolated-instance.md).

## Документация проекта

Каталог [`docs/research/`](docs/research/) — исследование проекта по первичным источникам
(собрано навыком `research`, каждое утверждение со ссылкой `путь:строка`). Отчёты написаны
по прежней идентичности форка и сохранены как **исторические документы**: в начале каждого
файла стоит баннер с картой соответствий (старое имя → новое). Актуальная идентичность —
в Agent Note `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md`.

| Файл | О чём |
|---|---|
| [`00-overview.md`](docs/research/00-overview.md) | сводный обзор: назначение, карта модулей, сквозные сценарии, словарь, расхождения, риски |
| [`01-architecture-and-packaging.md`](docs/research/01-architecture-and-packaging.md) | entry points, сборка, регистрация в DSH, установка |
| [`02-host-layer.md`](docs/research/02-host-layer.md) | ledger, runner, HTTP-маршруты, агентские инструменты, расширения |
| [`03-core-domain.md`](docs/research/03-core-domain.md) | модель задачи, use-cases, персистентность, расписания |
| [`04-client-layer.md`](docs/research/04-client-layer.md) | монтирование в GUI, компоненты, i18n, темизация |
| [`05-protocol-extensions-sdk.md`](docs/research/05-protocol-extensions-sdk.md) | wire-протокол, слоты, когорты DSH SDK |
| [`06-tests-and-quality-gates.md`](docs/research/06-tests-and-quality-gates.md) | карта тестов, гейты, фактические прогоны |

Полная пошаговая инструкция на случай повторения операции с нуля —
[`docs/parallel-install-runbook.md`](docs/parallel-install-runbook.md):
что переименовать и что нельзя, как перегенерировать `shared`/агрегат/lockfile, как собрать
и поставить пакет, как перенести каталог данных, как проверить изолированным прогоном с
отдельным `DSH_HOME`, какие гейты прогнать и как откатить.

## Правила репозитория (унаследованы от апстрима)

- Единственный «канонический» remote апстрима — `zhu1090093659/dsh-web`; наш `origin` — наш
  клон, мы его владелец, `upstream` держит оригинал. Push идёт только в `origin`.
- Не перезаписывать историю, не форсировать push в `dev`/`main` апстрима.
- Перед коммитом: `pnpm --filter @local/dsh-tasks-flow typecheck && … test && … build`,
  плюс `pnpm docs:check`.
- Плагины монтируются только через `cordis.patch.yml` и профиль; DSH-исходники не правим.
- Не перезапускать работающий `dsh web` без разрешения пользователя.
