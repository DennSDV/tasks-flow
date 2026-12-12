# Область 2 — Host-слой плагина Task-Board-SDV

> **Исторический документ.** Отчёт написан по проекту в прежней идентичности
> «Task-Board-SDV» и сохраняет исходные пути и имена как доказательную базу.
> С 2026-12-07 плагин переименован в **Tasks Flow** (`@local/dsh-tasks-flow`).
> Карта соответствий: пакет `dsh-task-board` → `dsh-tasks-flow`, npm
> `@linxin666/dsh-client-ui-task-board-sdv` → `@local/dsh-tasks-flow`, строка
> загрузчика `ui-task-board-sdv` → `ui-tasks-flow`, корень проекта
> `D:\AI\DSH_Plugins\task-board-sdv` → `D:\AI\DSH_Plugins\tasks-flow`,
> монорепозиторий `dsh-web` → `tasks-flow-web`, агентские инструменты
> `task_board_sdv_*` → `tasks_flow_*`, сервис `taskBoardSdv` → `tasksFlow`,
> HTTP-префикс `/api/task-board-sdv` → `/api/tasks-flow`, каталог реестра
> `$DSH_HOME/task-board-sdv/` → `$DSH_HOME/tasks-flow/`.
> Актуальная идентичность: `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md`
> в монорепозитории; актуальный runbook: `docs/parallel-install-runbook.md`.

Исследование по первичным источникам (только код). Все ссылки — вида
`dsh-web/packages/dsh-task-board/src/<файл>:<строка>`.

Плагин: `D:\AI\DSH_Plugins\task-board-sdv\dsh-web\packages\dsh-task-board\`.
Корень проекта: `D:\AI\DSH_Plugins\task-board-sdv\`.

---

## 1. Обязанности host-слоя (сводка)

Host-половина плагина (каталог `src/`, кроме `src/client/` и `src/core/`) — это
единственный владелец состояния доски. Её обязанности:

| Обязанность | Где реализовано |
| --- | --- |
| Авторитетный учёт карточек, их колонок, истории выполнений и расписаний; атомарная запись на диск | `src/host-ledger.ts:501` (класс `HostTaskLedger`) |
| Единая точка записи в учёт (ле gates: freeze контента, блокировка running, подтверждение прав, глубина подзадач) | `src/host-ledger.ts:1204` (`apply`), `src/host-ledger.ts:1569` (`startRun`) |
| Оркестрация запуска: создание/переиспользование сессии, пины workspace/preset/permission/model, постановка Prompt | `src/host-runner.ts:459` (`HostExecutionRunner`), `src/host-runner.ts:520` (`launch`), `src/host-runner.ts:729` (`pinAndPrompt`) |
| Наблюдение за живыми сессиями и вынесение вердикта по выполнению | `src/host-runner.ts:888` (`inspect`), `src/host-service.ts:1080` (`reconcileExecutions`) |
| Планировщик (cron/once), восстановление после простоя, пропуск missed-окон | `src/host-service.ts:1175`–`1236`, `src/host-ledger.ts:874` (`openScheduled`) |
| Таймеры и heartbeat, деградация при недоступном session-tree | `src/host-service.ts:1312`–`1348` |
| HTTP-поверхность для браузера (7 маршрутов) | `src/host-routes.ts:300` (`makeTaskBoardRoutes`) |
| Поверхность агентских инструментов `task_board_sdv_*` (8 инструментов) | `src/host/agent-tools.ts:302` (`buildTaskBoardTools`) |
| Реестр внешних расширений (провайдеров), запуск-перехват, capability face | `src/host/extension-registry.ts:254` (`TaskBoardExtensionRegistry`) |
| Приём/проверка вложений против официального хранилища | `src/host/attachments.ts:41`, `src/host/attachments.ts:377` (`verifyAttachments`) |
| Защита от засыпания ОС (idle-sleep inhibitor) | `src/power-inhibitor.ts:70` (`PowerInhibitor`) |
| Одноразовый вызов модели (разбор вставленного текста) | `src/host-ai.ts:117`, `src/host/llm-dispatch.ts:67` |
| Учёт дневного расхода токенов и бюджетный гейт | `src/host-spend.ts:145` (`HostSpendLedger`), `src/core/spend-budget.ts:22` |
| Шина/публикация сервиса в cordis (`taskBoardSdv`) | `src/index.ts:660` |

Компоновка половины пакета зафиксирована в `dsh-web/packages/AGENTS.md`:
`src/index.ts` — host-половина, `src/client/` — браузерная, `src/core/` — общая
чистая логика. Host-функциональность зависит только от официальных NPM-пакетов
`@deepseek-ai/*` (`dsh-web/packages/dsh-task-board/AGENTS.md`, раздел «Файл
владения и тестирование»).

---

## 2. Модель состояния и его владелец (host-authoritative)

### 2.1. Где живёт состояние

| Что | Где | Факт |
| --- | --- | --- |
| Файл учёта | `$DSH_HOME/task-board-sdv/ledger-v2.json` | `src/host-ledger.ts:565` (каталог по умолчанию `join(dshHome(), 'task-board-sdv')`), `src/host-ledger.ts:577` (имя файла) |
| Файл блокировки (single-writer) | `$DSH_HOME/task-board-sdv/ledger-v2.lock` | `src/host-ledger.ts:578`, захват — `src/host-ledger.ts:2046` |
| Sidecar планировщика | `$DSH_HOME/task-board-sdv/scheduler-v2.json` (только `lastTickAt`) | `src/host-ledger.ts:579`, запись — `src/host-ledger.ts:1966` |
| Локальный дом DSH | `DSH_HOME` или `~/.dsh` | `src/dsh-home.ts:27`, `src/dsh-home.ts:40` |
| Учёт расхода токенов | `$DSH_HOME/tasks-flow/spend-ledger.json` (свой файл доски) | `src/host-spend.ts:137` |
| Байты вложений | официальное хранилище `ctx.attachments` (вне пакета) | `src/host/attachments.ts:41` |

Имя файла `ledger-v2.json` — историческое; текущая схема — `schemaVersion: 7`
(`src/protocol.ts:15`). Мигрируемые версии: 6, 5, 4, 3, 2
(`src/protocol.ts:40`), миграция — `src/host-ledger.ts:1836`
(`migrateLegacyDocument`), нормализация загрузки — `src/host-ledger.ts:1888`.
Повреждённый документ карантинируется, а не затирается
(`src/host-ledger.ts:1937`, `recoverCorrupt`: переименование в
`*.corrupt-<ts>-<pid>-<uuid>`).

### 2.2. Модель записи

`TaskRecord` (`src/core/tasks.ts:432`) — карточка: `id`, `title`, `description`,
`prompt`, `parentId`, `status` (`backlog|todo|running|done|failed`,
`src/core/tasks.ts:13`), `createdAt`/`updatedAt`, `executions[]`
(`src/core/tasks.ts:70`), `schedule` (`src/core/tasks.ts:227`), пины
исполнения `workspaceId` / `mode` / `permission` / `model` / `reasoningEffort`,
`reuseSession`, `freeze`, `handover`, `tags`, `permissionConfirmedAt`,
`archivedAt`, `integrations` (непрозрачные данные провайдеров), `hidden`,
`attachments` (только метаданные).

Исполнение (`ExecutionRecord`, `src/core/tasks.ts:70`): `id`, `sessionId`,
`startedAt`/`endedAt`, `result` (`succeeded|failed|cancelled`,
`src/core/tasks.ts:16`), `summary` (вывод успеха) либо `error` (причина
провала), `errorCode`, `retryHint`, `initiatedBy`, `external`, `runGroupId`,
`ownResult`, `rework`. Хранится последние `EXECUTION_HISTORY_LIMIT = 20`
записей (`src/core/tasks.ts:163`).

### 2.3. Кто читает, кто пишет

| Роль | Механизм |
| --- | --- |
| Единственный писатель | `HostTaskLedger.apply` (`src/host-ledger.ts:1204`) и `commit` (`src/host-ledger.ts:1993`): tmp-файл + `fsync` + атомарный `rename`, `revision` монотонно растёт |
| Идемпотентность действий | `applyRequest` (`src/host-ledger.ts:814`): кэш `requestId → sha256(action)`; повтор с тем же id возвращает состояние, с другим — ошибка |
| Браузер | Читает `GET /state`, шлёт `POST /action`, слушает SSE `/events` (`src/host-routes.ts:311`, `:320`, `:353`) |
| Агентские инструменты | Только `host.apply(...)` / `host.snapshot()` (`src/host/agent-tools.ts:41`, интерфейс `TaskBoardToolHost`) — бизнес-правила не дублируются |
| Расширения (провайдеры) | Capability face `tasks.*`, `integration.*`, `events.*`, `sessions?`, `launch?` (`src/core/extension.ts:418`), сборка — `src/host/extension-registry.ts:567` |
| Публичная проекция наружу | `snapshot()` (`src/host-service.ts:500`) → `projectSnapshotForWire` (`src/core/wire-projection.ts:79`) — из расширенных payload вырезаются ключи-учётные данные (`token`, `secret`, `password`, `apiKey`, `credential`, `leaseToken`, `lease_token`), `src/core/wire-projection.ts:31` |

Ключевой инвариант: чтение отдаёт **копию массива** задач, но те же объекты
записей (`src/host-ledger.ts:190`, `tasksForRead`); потребитель обязан не
мутировать запись на месте — комментарий фиксирует это как контракт
(`src/host-ledger.ts:173`–`188`).

Форма снимка наружу — `TaskBoardSnapshot` (`src/protocol.ts:81`):
`schemaVersion`, `revision`, `tasks`, `scheduler`, `power`,
`sessionDefaultPermission`, `maxSubtaskDepth`, `cardDefaults`, `extensions`,
`extensionsRevision`, `attachmentLimits`.

---

## 3. Сквозной поток «задача → запуск → результат»

### 3.1. Ручной запуск

1. **Запрос.** Браузер шлёт `POST /api/task-board-sdv/action` с конвертом
   `{ requestId, action, initiator? }` (`src/protocol.ts:237`,
   `src/host-routes.ts:320`). Агентский путь — `task_board_sdv_run`
   (`src/host/agent-tools.ts:346`), который зовёт `host.apply(..., 'tool')`.
2. **Разбор и проверка.** `parseActionEnvelope` (`src/protocol.ts:513`) →
   `service.applyVerified` (`src/host-service.ts:607`) → проверка вложений
   против хранилища (`src/host-service.ts:622`, `verifyAttachments`,
   `src/host/attachments.ts:377`) → `applyBoardAction`
   (`src/host-service.ts:664`).
3. **Гейты.** Неизвестный `kind` отклоняется (`ACTION_KINDS`,
   `src/host-service.ts:192`, проверка — `src/host-service.ts:643`); действия с
   вложениями обязаны идти через проверенный путь
   (`src/host-service.ts:675`); бюджет расхода проверяется для
   `run`/`rerun`/`rework` (`src/host-service.ts:679`, `assertSpendCap`
   `src/host-service.ts:710`).
4. **Наследование рабочего каталога.** Корневая карточка без `workspaceId`
   наследует рабочий каталог сессии-инициатора
   (`src/host-service.ts:585`, `withInheritedWorkspace`; инициатор —
   client-asserted, `src/protocol.ts:240`).
5. **Открытие исполнения.** `ledger.applyRequest` (`src/host-ledger.ts:814`) →
   `apply` (`src/host-ledger.ts:1204`) → `startRun` (`src/host-ledger.ts:1569`).
   Здесь же — **единственная точка запуска-перехвата**: `launchGate`
   (`src/host-ledger.ts:1585`), установленный в `src/host-service.ts:415`
   на `extensions.interceptLaunch` (`src/host/extension-registry.ts:384`).
   Ответы провайдера: `undefined` — обычный запуск; `local` — запуск с
   преамбулой; `external` — колонка `running`, но без execution-записи и без
   сессии (`src/host-ledger.ts:1592`); `refuse` — отказ с кодом
   (`src/host-ledger.ts:1586`).
6. **Диспетчеризация.** `dispatchRuns` (`src/host-service.ts:1252`) →
   `enqueueLaunch` (`src/host-service.ts:1270`) → `LaunchAdmissionQueue.enqueue`
   (`src/host/launch-admission.ts:69`). Ширина — `runLaunchWidth` (1..16,
   по умолчанию 3, `src/core/launch-width.ts:20`), живая функция
   (`src/host-service.ts:391`); очередь круговая между run-группами, FIFO
   внутри группы (`src/host/launch-admission.ts:107`).
7. **Запуск.** `host-service.ts:776` (`launch`):
   - карточка с незавершёнными потомками принудительно идёт под собственный
     пресет доски `tasks-flow-dispatcher` (`src/host-service.ts:869`,
     `TASKS_FLOW_PRESET_ID`); сам пресет объявлен в `src/dispatcher-preset.ts`
     и регистрируется в реестре пресетов хоста через
     `ctx.agentPresets.register`;
   - решение о переиспользовании сессии (`reuseSessionFor`,
     `src/host-service.ts:966`; архивный запрет — `src/host-service.ts:1048`);
   - заморозка каталога моделей на одну run-группу
     (`src/host-service.ts:829`, `catalogFreezerForRunGroup`
     `src/host-service.ts:872`);
   - `runner.launch(...)` (`src/host-runner.ts:520`).
8. **Сессия.** `src/host-runner.ts:520`:
   - разрешение workspace/mode/permission (handover важнее обычных пинов,
     `src/host-runner.ts:547`);
   - fail-closed: нет workspace → `MISSING_WORKSPACE_REASON`
     (`src/host-runner.ts:611`); неизвестный/сломанный пресет → отказ
     (`src/host-runner.ts:557`–`568`); legacy Agent Teams под принудительным
     пресетом → `LEGACY_AGENT_TEAMS_REASON` (`src/host-runner.ts:577`);
   - `session/create` + `session/rename` (`src/host-runner.ts:612`, `:619`);
   - `pinAndPrompt` (`src/host-runner.ts:729`): `/permission` через
     `SessionCommandDispatcher` (`src/host-runner.ts:738`), выбор модели и
     reasoning-уровня (`src/host-runner.ts:781`), пред-проверка изображений
     (`src/host-runner.ts:778`, `assertRouteAcceptsImages`
     `src/host/attachments.ts:635`), разрешение вложений
     (`src/host-runner.ts:803`), затем `session/prompt`
     (`src/host-runner.ts:805`).
   - Текст Prompt собирается в `promptText` (`src/host-runner.ts:327`):
     секции `launchPreamble` → теги → вложения → handover → расписание →
     диспетчеризация потомков → rework → тело карточки; для continuation-карточки
     тело оборачивается в «来源声明 开始/结束» с нейтрализацией разделителей
     (`src/host-runner.ts:212`, `:358`).
   - Сессия привязывается к execution немедленно через `onSession`
     (`src/host-service.ts:837` → `ledger.attachSession`
     `src/host-ledger.ts:1171`).
9. **Ошибка запуска.** Перехватывается в `src/host-service.ts:843`; если сессия
   была создана — она всё равно привязывается (`SessionLaunchError`,
   `src/host-runner.ts:199`); для расписания, не дошедшего до сессии,
   срабатывает возврат потраченного запуска (`src/host-service.ts:889`,
   `refundUnstartedSchedule` → `src/host-ledger.ts:991`,
    `refundScheduledOccurrence`); execution
   закрывается как `failed` (`src/host-service.ts:855`).

### 3.2. Наблюдение и вердикт

1. Таймер опроса (`src/host-service.ts:435`) срабатывает каждые
   `sessionPollSeconds` (по умолчанию 5 с, диапазон 1..300,
   `src/core/poll-cadence.ts:14`).
2. `pollSessions` (`src/host-service.ts:910`) сначала спрашивает
   `ledger.runtimeView()` (`src/host-ledger.ts:667`): если
   `needsSessionState` ложно, доска спит и вообще не читает roster
   (`src/host-service.ts:918`).
3. `runner.listRunning()` (`src/host-runner.ts:849`) — `session/list`;
   недоступность рантайма/снятие определения трактуется как «roster неизвестен»
   (`src/host-runner.ts:855`–`868`).
4. `ledger.finalizeReadyRuns()` (`src/host-ledger.ts:1680`) — сворачивание
   уже решённых run-групп и цепочек (идемпотентно).
5. `reconcileExecutions` (`src/host-service.ts:1080`) → `runner.inspect`
   (`src/host-runner.ts:888`): читается история сессии (`session/follow` +
   `session/page`, до `HISTORY_PAGE_LIMIT = 100` страниц,
   `src/host-runner.ts:153`), ищется событие `turn/end`; вердикт — только
   `completed` = успех (`src/host-runner.ts:409`, `:999`).
6. Вердикт пишется в учёт: `settleAndNotify` (`src/host-service.ts:1120`) →
   `ledger.settle` (`src/host-ledger.ts:1062`) → событие провайдерам
   `emitExecutionSettled` (`src/host/extension-registry.ts:448`).
7. Если история не читается `UNREADABLE_SETTLE_POLLS = 24` раз подряд
   (~2 минуты), execution закрывается как `failed`
   (`src/host-service.ts:49`, `:1142`).
8. Ошибка одного опроса не завершает работу: задержка удваивается до
   `POLL_FAILURE_MAX_BACKOFF_MS = 60_000` (`src/host-service.ts:30`,
   `:1340`).

### 3.3. Запуск по расписанию

- Вооружение: ближайшая цель из `ledger.nextArmedRunAt`
  (`src/host-ledger.ts:727`) → `armSchedule` (`src/host-service.ts:1191`);
  таймер длиннее `MAX_TIMER_DELAY_MS` перевооружается сегментами
  (`src/host-service.ts:40`).
- Срабатывание: `onScheduleFire` (`src/host-service.ts:1210`); опоздание
  больше `RECOVERY_TOLERANCE_MS = 60_000` трактуется как возобновление, а не
  как нормальное срабатывание (`src/host-service.ts:38`, `:1215`).
- Бюджет и пропуски: `openScheduled` (`src/host-ledger.ts:874`) — единственный
  владелец счётчика запусков; отказ по правам, занятости или бюджету
  расхода не расходует бюджет (`src/host-ledger.ts:891`, `:901`, `:905`);
  пропущенные во время простоя окна не воспроизводятся
  (`skipMissed`, `src/host-ledger.ts:1010`).

### 3.4. Завершение жизни host-сервиса

`dispose()` (`src/host-service.ts:756`): очередь запусков сливается
(`src/host/launch-admission.ts:87`), оставшиеся в очереди execution'ы
закрываются как `cancelled` с причиной
`ABANDONED_LAUNCH_REASON` (`src/host-service.ts:57`, `:1307`), расширения
освобождаются, таймеры снимаются, учёт освобождает блокировку.

---

## 4. HTTP-поверхность

Префикс: `/api/task-board-sdv` (`src/protocol.ts:53`). Все маршруты
регистрируются с `auth: 'anonymous'` и собственным fence
(`src/host-routes.ts:549`–`554`).

| Метод + путь | Назначение | Где реализовано |
| --- | --- | --- |
| `GET /api/task-board-sdv/state` | Полный снимок доски (задачи, планировщик, питание, лимиты, `extensions`) | `src/host-routes.ts:311`; сборка — `src/host-service.ts:500` |
| `POST /api/task-board-sdv/action` | Единая точка мутации: конверт `{requestId, action, initiator?}`; лимит тела 64 KiB (кроме `import` — 2 MiB) | `src/host-routes.ts:320`; лимиты — `src/host-routes.ts:28`–`29`; разбор — `src/protocol.ts:513`; исполнение — `src/host-service.ts:607` |
| `GET /api/task-board-sdv/events` | SSE-поток сигналов: только `revision`/`scheduler`/`power` (+`extensionsRevision`), без списка задач; heartbeat-комментарий раз в 15 с | `src/host-routes.ts:353`; payload — `src/host-service.ts:553`; интервал — `src/host-routes.ts:35` |
| `POST /api/task-board-sdv/parse` | Одноразовый разбор вставленного текста в черновик карточки (модель) | `src/host-routes.ts:413`; реализация — `src/host-ai.ts:117`; лимит текста 16 KiB — `src/host-ai.ts:19` |
| `GET /api/task-board-sdv/model-catalog` | Каталог моделей и уровней рассуждения, из которого берутся пины карточек | `src/host-routes.ts:457`; сборка — `src/host-service.ts:547` |
| `POST /api/task-board-sdv/attachments/upload?kind=image\|file&name=&mediaType=` | Загрузка вложения в официальное хранилище | `src/host-routes.ts:470`; `storeImage` — `src/host/attachments.ts:259`, `storeFile` — `src/host/attachments.ts:299` |
| `GET /api/task-board-sdv/attachments/image?id=` | Выдача картинки, только если на неё ссылается хотя бы одна карточка этой доски | `src/host-routes.ts:515`; проверка ссылки — `src/host-routes.ts:528` |

Коды ответов, используемые поверхностью: 400 (невалидный action/parse),
405 (не тот метод), 413 (слишком большое тело/текст), 415 (не `application/json`),
403 (fence), 500 (ошибка каталога моделей, `src/host-routes.ts:466`),
503 (нет хранилища вложений / нет `llm`), 504 (таймаут модели),
502 (ошибка модели), 404 (на изображение не ссылается ни одна карточка,
`src/host-routes.ts:530`).

### 4.1. Авторизация / fence маршрутов

`isTrustedTaskBoardRequest` (`src/host-routes.ts:235`) — порядок проверок:

1. **Мост к сервису `connection`**: если сервис смонтирован и пропускает
   запрос (`admit` или `requestRejection`), запрос допускается
   (`src/host-routes.ts:236`–`255`).
2. **Маркер браузера**: `sec-fetch-site: same-origin` либо `Origin`, либо
   cookie с префиксом `dsh-auth-` (`src/host-routes.ts:154`, `:185`).
3. **Прямой loopback**: socket-адрес loopback + loopback Host + отсутствие
   forwarding-заголовков + origin-равенство (`src/loopback.ts:72`).
4. **Forwarded-proxy** (по умолчанию выключено, `trustForwardedProxy`):
   forwarded-запрос, приземлившийся на loopback upstream
   (`src/loopback.ts:109`), и `sec-fetch-site` не `cross-site`
   (`src/host-routes.ts:263`).
5. **Явно доверенный прокси**: authority из `trustedProxyHosts` + совпадение
   origin + заголовок `x-dsh-task-board-sdv-proxy-token`, сравниваемый
   `timingSafeEqual` (`src/host-routes.ts:42`, `:203`, `:271`).

Правила `loopback.ts`, `http.ts`, `tool-surface.ts` — сгенерированные
копии общих модулей (`shared/host/`), править нужно общий источник и
пересинхронизировать (`src/loopback.ts:1`, `src/http.ts:1`,
`src/tool-surface.ts:1`).

---

## 5. Агентские инструменты

Имена и порядок регистрации — `TASK_BOARD_TOOL_NAMES`
(`src/host/agent-tools.ts:70`); сборка — `buildTaskBoardTools`
(`src/host/agent-tools.ts:302`). Регистрация — глобальная, через
`ctx.tools.register` (`src/index.ts:691`), следует за главным выключателем
`enabled` (`src/index.ts:696`, `:677`).

| Имя | Назначение | Параметры | Код |
| --- | --- | --- | --- |
| `task_board_sdv_list` | Список карточек с фильтрами + сводка доски | `status` (enum backlog/todo/running/done/failed), `parentId`, `rootsOnly`, `includeArchived`, `tag`, `query`, `limit` (1..200, по умолчанию 50) | `src/host/agent-tools.ts:566` |
| `task_board_sdv_get` | Полная карточка: prompt, цели, расписание, последние 10 исполнений | `taskId` (обязат.) | `src/host/agent-tools.ts:613` |
| `task_board_sdv_create` | Создать карточку/подзадачу (не запускает) | `title` (обязат.), `description`, `prompt`, `parentId`, `workspaceId`, `mode`, `permission` (enum), `model`, `reasoningEffort`, `reuseSession`, `tags[] {name, promptPrefix}`, `schedule {enabled, mode, cron, at, maxRuns}` | `src/host/agent-tools.ts:635` |
| `task_board_sdv_update` | Правка карточки (контент замораживается после запуска) | `taskId` (обязат.), `title`, `description`, `prompt`, `workspaceId`, `mode`, `permission` (`oneOf`: enum или `const ''`), `model`, `reasoningEffort`, `reuseSession`, `tags[]` | `src/host/agent-tools.ts:727` |
| `task_board_sdv_set_parent` | Привязать/отвязать карточку по `parentId` | `taskId` (обязат.), `parentId` (обязат., `''` = отвязать) | `src/host/agent-tools.ts:315` |
| `task_board_sdv_run` | Запустить карточку сейчас (или перезапустить) | `taskId` (обязат.), `rerun` (bool) | `src/host/agent-tools.ts:346` |
| `task_board_sdv_manage` | Жизненный цикл карточки | `taskId` (обязат.), `action` (enum: `move-todo`, `move-backlog`, `move-running`, `move-done`, `move-failed`, `archive`, `restore`, `delete`, `settle`, `record-external-outcome`), `result` (`succeeded|failed`), `initiatedBy`, `summary` | `src/host/agent-tools.ts:405` |
| `task_board_sdv_schedule` | Вооружить/изменить/снять расписание | `taskId` (обязат.), `enabled`, `mode` (`cron|once`), `cron`, `at` (мс epoch), `timeZone` (IANA), `maxRuns` | `src/host/agent-tools.ts:504` |

Особенности контракта:

- Отказы домена возвращаются значением `{ok:false, code, message}`, а не
  исключением (`src/host/agent-tools.ts:95`).
- `confirm-permission` **намеренно отсутствует**: подтверждение прав —
  человеческое действие в UI (`src/host/agent-tools.ts:11`–`14`).
- Инструменты не принимают команды, исполняемые пути или shell-текст.
- `task_board_sdv_create` включает `applyCardDefaults: true`
  (`src/host/agent-tools.ts:702`), т.е. наследует дефолты новой карточки
  только по неуказанным полям.
- `task_board_sdv_run` возвращает handle провайдера, если запуск перехвачен
  (`src/host/agent-tools.ts:385`), и различает код отказа провайдера
  (`src/host/agent-tools.ts:398`).
- Инструменты не несут вложений: путь с вложениями — только проверенный
  HTTP-маршрут (`src/host-service.ts:675`).

Секция объявления для агента: `TASK_BOARD_GUIDANCE` (`src/index.ts:49`),
регистрируется как `plugin:task-board-sdv` с порядком
`PLUGIN_TOOL_SECTION_ORDERS['task-board-sdv'] = 205`
(`src/tool-surface.ts:38`, `src/index.ts:801`), текст показывается только
пока хотя бы один из инструментов достижим (`visibleToolText`,
`src/tool-surface.ts:83`).

---

## 6. Точки расширения и авторизация

### 6.1. Слоты (seats)

| Слот | Назначение |
| --- | --- |
| `task-board-sdv.detail.section` | Секция провайдера в деталях карточки (`src/core/extension.ts:41`) |
| `task-board-sdv.settings.section` | Секция провайдера в настройках доски (`src/core/extension.ts:43`) |
| `task-board-sdv.card.decoration` | Декорация карточки (`src/core/extension.ts:45`) |
| `task-board-sdv.compose.section` | Секция в диалоге создания карточки (`src/core/extension.ts:51`) |

Полный список — `TASK_BOARD_EXTENSION_SEATS` (`src/core/extension.ts:54`).
Слоты — глобальные ключи: вторая декларация отклоняется
(`src/core/extension.ts:39`).

### 6.2. Cordis-сервис

`ctx.provide(TASK_BOARD_SERVICE_NAME = 'taskBoardSdv', …)`
(`src/index.ts:660`, `src/core/extension.ts:26`) публикует:
`registerExtension`, `isExtensionEnabled`, `snapshot`, `apply`, `subscribe`,
`modelCatalogOptions`. Версия контракта — `TASK_BOARD_API_VERSION = 1`
(`src/core/extension.ts:33`); несовпадение версии видно отклоняется
(`src/host/extension-registry.ts:331`).

### 6.3. Host capability face провайдера

`TaskBoardExtensionHost` (`src/core/extension.ts:418`), собирается в
`src/host/extension-registry.ts:567`:

- `tasks`: `list`, `get`, `create`, `patchContent`, `setStatus`, `linked`,
  `rework` (`src/host/extension-registry.ts:575`–`583`);
- `sessions?`: `followUp` (`src/host/extension-registry.ts:584`);
- `launch?`: `intercept(handler)` (`src/host/extension-registry.ts:599`);
- `integration`: `read` / `write` (`src/host/extension-registry.ts:587`);
- `events`: `onStatusChanged`, `onExecutionSettled`, `onTaskDeleted`
  (`src/host/extension-registry.ts:594`);
- `publish(summary)`, `registerTool(definition)`
  (`src/host/extension-registry.ts:611`–`612`).

### 6.4. Авторизация и границы

| Правило | Факт |
| --- | --- |
| Провайдер не ходит в учёт напрямую | Только capability face; `HostTaskLedger` не входит в сервисную поверхность (`src/host/extension-registry.ts:575` — чтение через `this.ledger`, запись только через `applyAction`) |
| Записи провайдера проходят те же гейты | `apply`/`setStatus`/`patchContent` идут через `applyAction` → `applyBoardAction` (`src/host-service.ts:397`, `src/host/extension-registry.ts:661`, `:670`) |
| Заморозка контента после запуска | `canEditTaskContent` (`src/host/extension-registry.ts:658`) |
| Размер payload | 64 KiB на одну запись (`src/core/extension.ts:67`), глубина обхода 64 (`src/core/extension.ts:78`) |
| Длина текста, уходящего в модель | 4000 символов (`src/core/extension.ts:75`), проверка — `src/host/extension-registry.ts:178` |
| Учётные данные не покидают Host | `projectSnapshotForWire` (`src/core/wire-projection.ts:79`) |
| Порядок решений запуска | Регистрация провайдеров, первое решение побеждает (`src/host/extension-registry.ts:384`); исключение провайдера = «не моё» (`src/host/extension-registry.ts:392`) |
| Изоляция сбоев | Ошибки колбэков и описаний ловятся по одному провайдеру (`src/host/extension-registry.ts:418`, `:467`) |
| Трёхуровневая «отключаемость» | loader-строка (нужен рестарт) > `enabled` расширения (volatile, `src/host/extension-registry.ts:304`) > главный выключатель доски (`src/host-service.ts:479`) |

---

## 7. Известные сложности и риски для будущих изменений в host-слое

1. **Две разные «истины» о доске в рантайме.** Файл учёта и in-memory
   документ — единственный источник истины, но `ledger-v2.json` может быть
   изменён другим процессом; блокировка (`src/host-ledger.ts:2046`) защищает
   от двойного писателя, однако протухание lock'а определяется эвристикой по
   PID/start-time (`src/host-ledger.ts:320`–`386`) — на Windows это PowerShell-
   probe с 8-секундным таймаутом (`src/host-ledger.ts:248`).
2. **Расхождение веток SDK.** `http.ts`, `loopback.ts`, `tool-surface.ts`,
   `dsh-home.ts` — сгенерированные копии: правка в пакете будет затёрта
   синхронизацией (`src/http.ts:1`).
3. **Мост к `connection` — кросс-кохортный хрупкий участок.** Форма сервиса
   различается между `requestRejection` (0.2.2-rc.3) и `admit`
   (после #8266); `admit` читает `connection.authentication` через вызывающий
   контекст и бросает без `inject` (`src/index.ts:718`–`741`,
   `src/host-routes.ts:236`–`255`).
4. **Зависимость от точной формы wire-аргументов gateway.** `session/list`
   использует ключ `_request`, `agentPresets/list` и `session/modelCatalog` —
   `{}` (`src/host-runner.ts:429`); смена кохорта ломает вызовы молча
   (`definition-unavailable` трактуется как «roster неизвестен»,
   `src/host-runner.ts:862`).
5. **Гонка вокруг архивных сессий.** Правило переиспользования читает набор
   архивов непосредственно перед запуском, но окно между этой проверкой и
   постановкой Prompt остаётся (`src/host-service.ts:976`–`989` — это
   зафиксировано в коде как остаточный риск).
6. **Двойная семантика «запуск карточки».** `run`/`rerun`/`rework`/расписание
   сходятся в `startRun` (`src/host-ledger.ts:1569`), но различаются
   триггером, возвратом бюджета и поведением при провайдерском перехвате;
   ошибка в этой точке затрагивает все четыре пути.
7. **Бюджет расхода ведёт сама доска.** Счёт идёт по своим сессиям и их
   субагентам, а не по всему Host, и лежит в собственном файле доски
   (`src/host-spend.ts:145`); если этот файл нечитаем, день помечается
   неизмеримым и гейт «проваливается в открыто»
   (`src/host-spend.ts:244`) — файл карантинируется, а не затирается.
8. **Фиксированный бюджет времени на чтение истории.** `HISTORY_PAGE_LIMIT = 100`
   (`src/host-runner.ts:153`) — сессия с более широким логом считается
   «нечитаемой» и через 24 опроса закрывается как failed
   (`src/host-service.ts:49`).
9. **Состояние опроса в памяти сервиса.** `unreadablePolls`,
   `consecutivePollFailures`, `scanMemos` (`src/host-service.ts:258`,
   `:239`; `src/host-runner.ts:465`) не переживают перезапуск процесса.
10. **Идемпотентность действий ограничена кэшем в 256 записей**
    (`src/host-ledger.ts:158`, `:830`); после вытеснения повтор того же
    `requestId` будет применён заново.
11. **Два пути в один и тот же код записи.** `apply()` (in-process) и
    `applyVerified()` (HTTP) сходятся в `applyBoardAction`
    (`src/host-service.ts:664`); расхождение между ними (например, забытая
    проверка вложений) немедленно становится дырой в доверии.
12. **Единая точка запуска-перехвата делает `startRun` точкой отказа.**
    Ошибка провайдера изолируется (`src/host/extension-registry.ts:392`),
    но любая ошибка в `launchGate` ломает все запуски; обработки «забытых»
    решений здесь нет.
13. **Стоимость снапшота растёт с числом карточек.** Измерение в коде:
    0.43 мс на чтение для 400 карточек с 2 исполнениями и 2.72 мс с 20
    (`src/host-ledger.ts:184`–`186`); копия массива, но не записей.
14. **Планировщик и «пропущенное время» неразделимы.** Любая остановка Host
    больше чем на минуту приводит к `recoverSchedule` и пропуску окон
    (`src/host-service.ts:1215`, `src/host-ledger.ts:1010`) — осознанное
    поведение, но легко нарушить незаметно.
15. **Формат `power-inhibitor` платформенно-специфичен.** Windows-helper
    написан как PowerShell-строка (`src/power-inhibitor.ts:9`), Linux требует
    абсолютного пути `systemd-inhibit` (`src/power-inhibitor.ts:37`), macOS —
    `/usr/bin/caffeinate`; ни одна из веток не тестируется без
    `DSH_POWER_SMOKE=1` (см. `dsh-web/packages/dsh-task-board/AGENTS.md`).
16. **Непроверенное.** Мной не проверялись по коду: тесты пакета
    (`dsh-web/packages/dsh-task-board/tests/`), поведение `dsh-web`'s
    remote-канала и клиентской половины, а также фактическая совместимость
    с текущей кохортой DSH-SDK на этой машине — эти утверждения не
    подтверждены первичными источниками и помечены как не проверенные.

---

## Приложение: карта файлов host-слоя

| Файл | Строк | Роль |
| --- | --- | --- |
| `src/host-service.ts` | 1425 | Оркестратор: снимок, apply, запуск, опрос, планировщик, питание |
| `src/host-ledger.ts` | 2134 | Авторитетный учёт, блокировка, миграции, атомарная запись |
| `src/host-runner.ts` | 1007 | Сессии, пины, Prompt, инспекция и вердикт по исполнению |
| `src/host-routes.ts` | 555 | HTTP-маршруты и fence |
| `src/host/agent-tools.ts` | 813 | 8 агентских инструментов |
| `src/host/extension-registry.ts` | 809 | Реестр провайдеров, capability face, перехват запуска |
| `src/host/attachments.ts` | 650 | Загрузка, проверка, разрешение вложений, пред-проверка изображений |
| `src/host/llm-dispatch.ts` | 85 | Одноразовый вызов модели через `prepareCall` |
| `src/host/launch-admission.ts` | 139 | Очередь допуска запусков |
| `src/power-inhibitor.ts` | 321 | Защита от засыпания ОС |
| `src/host-ai.ts` | 158 | Разбор вставленного текста в черновик |
| `src/host-spend.ts` | 401 | Собственный учёт дневного расхода токенов доски |
| `src/http.ts` | 127 | Общие JSON-хелперы (сгенерированная копия) |
| `src/loopback.ts` | 119 | Loopback-fence (сгенерированная копия) |
| `src/tool-surface.ts` | 100 | Порядок секций промпта и видимость (сгенерированная копия) |
| `src/protocol.ts` | 665 | Схема, версия, префикс API, разбор конверта |
| `src/index.ts` | 817 | Монтаж: конфиг, сервис, маршруты, инструменты, объявление |
