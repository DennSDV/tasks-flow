# Область 3 — CORE-домен `dsh-task-board` (SDV-форк)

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
> Ключи браузерного хранилища: `dsh.taskBoard.sdv.*` → `dsh.tasksFlow.*`,
> `dsh-task-board-sdv.*` → `dsh-tasks-flow.*`. Ключ апстримной доски
> `dsh.taskBoard.v1` остаётся **её**: наша доска его не читает и не пишется,
> её собственный ключ — `dsh.tasksFlow.v1`.
> Актуальная идентичность: `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md`
> в монорепозитории; актуальный runbook: `docs/parallel-install-runbook.md`.

Исследование по первичным источникам (код). Все ссылки — `путь:строка` относительно
корня репозитория `task-board-sdv` (то есть `dsh-web/packages/dsh-task-board/src/core/...`).

**Что такое `src/core/`:** слой чистой логики, скомпилируемый в обе программы
(host-half и browser-half), без cordis и без рантайм-импортов. Это прямо заявлено
в шапках модулей: `dsh-web/packages/dsh-task-board/src/core/tasks.ts:1-6`,
`dsh-web/packages/dsh-task-board/src/core/subtask.ts:1-11`,
`dsh-web/packages/dsh-task-board/src/core/schedule.ts:1-5`.

**Что НЕ входит в область 3:** host-персистентность (`src/host-ledger.ts`),
оркестрация запусков (`src/host-runner.ts`, `src/host-service.ts`), HTTP/SSE
(`src/host-routes.ts`), протокол (`src/protocol.ts`), agent-инструменты
(`src/host/agent-tools.ts`), UI (`src/client/**`). Ссылки на них в документе даны
явно и помечены как «вне области 3».

**Важное расхождение с постановкой.** В задании упомянута связь `blockedBy`.
Её в домене **нет**: поиск по `blockedBy|blocked_by` во всём `src/` пакета
не находит ни одного поля или типа — совпадения есть только в тексте
(`blocked` как статус отказа сессии, `src/host-runner.ts:33`,
`src/core/session-reuse.ts:22`). Единственная межкарточная связь — `parentId`
(`dsh-web/packages/dsh-task-board/src/core/tasks.ts:448`). Это отмечено ниже
как «не проверено / отсутствует в коде».

---

## 1. Доменная модель задачи

### 1.1 Поля `TaskRecord`

Определение: `dsh-web/packages/dsh-task-board/src/core/tasks.ts:432-560`.
Тип записи — «одна карточка на доске»; инвариант: все поля аддитивны
(отсутствующее поле означает «не задано / старая карточка»), ни одно поле не
требует миграции существующих карточек.

| Имя поля | Тип | Смысл | Где определено |
|---|---|---|---|
| `id` | `string` (uuid) | Стабильный идентификатор карточки | `src/core/tasks.ts:434` |
| `title` | `string` | Короткий заголовок для доски | `src/core/tasks.ts:436` |
| `description` | `string` | Длинное описание в детальном виде | `src/core/tasks.ts:438` |
| `prompt` | `string` | Промпт, уходящий в DSH при выполнении | `src/core/tasks.ts:440` |
| `parentId` | `string \| undefined` | Родительская карточка (только у подзадачи); единственная межкарточная связь | `src/core/tasks.ts:448` |
| `status` | `TaskStatus` | Текущая колонка | `src/core/tasks.ts:450` |
| `createdAt` | `number` (ms epoch) | Момент создания | `src/core/tasks.ts:452` |
| `updatedAt` | `number` (ms epoch) | Момент последней мутации | `src/core/tasks.ts:454` |
| `executions` | `ExecutionRecord[]` | История попыток выполнения, свежие в конце | `src/core/tasks.ts:459` |
| `schedule` | `ScheduleRule \| undefined` | Правило запланированного запуска | `src/core/tasks.ts:461` |
| `workspaceId` | `string \| undefined` | Прибитый workspace (id списка рабочих областей) | `src/core/tasks.ts:466` |
| `mode` | `string \| undefined` | Прибитый agent preset (`agentPreset.list` id) | `src/core/tasks.ts:471` |
| `permission` | `TaskPermission` | Прибитый пресет разрешений (`/permission <id>`) | `src/core/tasks.ts:476` |
| `model` | `string \| undefined` | Прибитая модель (`provider/model` или id) | `src/core/tasks.ts:481` |
| `reasoningEffort` | `string \| undefined` | Прибитый уровень размышления; пусто = INHERIT | `src/core/tasks.ts:490` |
| `reuseSession` | `boolean \| undefined` | Продолжать ли прошлую сессию вместо новой | `src/core/tasks.ts:498` |
| `teamRun` | `boolean \| undefined` | Исторический opt-in Agent Team; новые запуски не пишут, Host не читает | `src/core/tasks.ts:506` |
| `freeze` | `TaskFreeze \| undefined` | Снимок контекста continuation-карточки | `src/core/tasks.ts:512` |
| `handover` | `TaskHandover \| undefined` | Пакет передачи (триплет + ссылки на документы/скрипты) | `src/core/tasks.ts:519` |
| `tags` | `TaskTag[] \| undefined` | Метки карточки (бейдж + необязательная prompt-строка) | `src/core/tasks.ts:525` |
| `permissionConfirmedAt` | `number \| undefined` | Человеческая отметка подтверждения повышенной привязки | `src/core/tasks.ts:531` |
| `archivedAt` | `number \| undefined` | Момент архивирования; карточка вне основной доски | `src/core/tasks.ts:537` |
| `integrations` | `Record<string, TaskBoardExtensionPayload>` | Непрозрачные метаданные внешних провайдеров, по ключу id расширения | `src/core/tasks.ts:544` |
| `hidden` | `boolean \| undefined` | Карточка «вне доски»: есть в леджере, но не рисуется ни в одной колонке | `src/core/tasks.ts:551` |
| `attachments` | `TaskAttachment[] \| undefined` | Метаданные файлов/картинок карточки (только метаданные, без байтов) | `src/core/tasks.ts:559` |

Ключевые инварианты домена:

* **«Колонка» — не «состояние выполнения».** Ручная установка `done`/`failed`
  объявляет работу, сделанную вне Host-сессии, и **не создаёт** `ExecutionRecord`;
  следующий завершившийся прогон перезаписывает колонку реальной
  (`src/core/tasks.ts:679-681`).
* **«Карточка занята» = открытая execution, а не колонка `running`.**
  `hasOpenExecution` (`src/core/tasks.ts:723`) — единственный источник блокировки;
  карточка, вручную положенная в `running`, остаётся полностью перемещаемой и
  редактируемой (`src/core/tasks.ts:714-716`, `src/core/use-cases/task-update.ts:66-74`).
* **История выполнений ограничена 20 записями** (`EXECUTION_HISTORY_LIMIT`,
  `src/core/tasks.ts:163`); незавершённая execution не подрезается никогда
  (`retainRecentExecutions`, `src/core/tasks.ts:171-177`).
* **Контент карточки не «замерзает», а снимкуется на каждый прогон.**
  `startExecution` кладёт `promptSnapshot` и `titleSnapshot` в запись execution
  (`src/core/tasks.ts:855-856`), поэтому правка после прогона меняет только
  следующий прогон, но не аудит-трейл.
* **Привилегия на прибитые цели разрешается по цепочке предков**, причём
  разрешение на прибитие в момент создания **не копируется** в карточку
  (`src/core/subtask.ts:369-377`, `src/core/card-defaults.ts:18-28`).

### 1.2 Вложенные типы

| Тип | Содержимое | Где определено |
|---|---|---|
| `ExecutionRecord` | Одна попытка выполнения: id, `sessionId`, `startedAt`/`endedAt`, `result`, `error`/`errorCode`/`retryHint`, `initiatedBy`, `external`, `rework`, `frozenAt`/`frozenBy`, `promptSnapshot`/`titleSnapshot`, `runGroupId`, `ownResult`/`ownError`, `summary` | `src/core/tasks.ts:70-156` |
| `ExecutionOutcome` | `'succeeded' \| 'failed' \| 'cancelled'` | `src/core/tasks.ts:16` |
| `ExecutionSummary` | Текст последнего сообщения ассистента + `seq` события сессии | `src/core/tasks.ts:27-35`; предел 4000 симв. — `src/core/tasks.ts:42` |
| `ExecutionRework` | Инструкции ревьюера для повторной работы в той же сессии | `src/core/tasks.ts:48-51` |
| `TaskTag` | `{ name, promptPrefix? }` — имя метки и необязательная строка, подставляемая в промпт | `src/core/tasks.ts:338-347` |
| `TaskFreeze` | `goal`/`progress`/`next` + `frozenAt`/`redacted`/`frozenBy` | `src/core/tasks.ts:319-330` |
| `TaskHandover` | `{ workspaceId?, mode?, permission?, references[] }` + `bundledAt` | `src/core/handover.ts:21-32` |
| `TaskAttachment` | `{ kind, attachmentId, name, bytes, mediaType, sha256, width?, height? }` | `src/core/attachment.ts:27-44` |
| `TaskPermission` | `'read-only' \| 'workspace-write' \| 'danger-full-access'` | `src/core/tasks.ts:572` (список), `src/core/tasks.ts:575` (тип) |

### 1.3 Статусы и переходы

Пять колонок: `backlog` / `todo` / `running` / `done` / `failed`
(`src/core/tasks.ts:13`), порядок отображения с подписями — `src/core/tasks.ts:660-666`.

| Переход | Кто инициирует | Условие | Правило |
|---|---|---|---|
| любое → любое другое | ручное перемещение (UI, агентский инструмент) | карточка не архивирована, нет открытой execution, `to !== from` | `canMoveTask` — `src/core/tasks.ts:714-716`; `canMoveManually` — `src/core/tasks.ts:704-706`; список ручных колонок — `src/core/tasks.ts:681` |
| → `running` | запуск Host | — | `startExecution` — `src/core/tasks.ts:829-867` (двигает в `running` и добавляет execution) |
| `running` → `done` | Host, успешное завершение | задача **без** активного правила расписания | `settledStatus` — `src/core/tasks.ts:878-882` |
| `running` → `todo` | Host, успешное завершение задачи **с** активным расписанием | `task.schedule?.enabled === true` | `settledStatus` — `src/core/tasks.ts:879` (расписание возвращает карточку в `todo` после каждого успешного прогона) |
| `running` → `failed` | Host, неуспешное завершение | — | `settledStatus` — `src/core/tasks.ts:880` |
| `running` → `todo` (или прежний статус) | Host, отмена | — | `settledStatus` — `src/core/tasks.ts:881` |
| → архив | ручное действие | статус ∈ `backlog`/`todo`/`done`/`failed` (не `running`), вся группа поддерева не содержит `running` | `ARCHIVABLE_STATUSES` — `src/core/tasks.ts:568`; `applyArchiveTask` — `src/core/use-cases/task-archive.ts:42-68` |
| архив → доска | ручное действие | — | `applyRestoreTask` — `src/core/use-cases/task-archive.ts:74-91` |
| `running` → `cancelled` (в execution, колонка `todo`) | Host при останове/сбое | — | `settledStatus` — `src/core/tasks.ts:881`; `ExecutionOutcome='cancelled'` — `src/core/tasks.ts:16` |

Прочие статусные константы: `RUNNER_SETTLE_STATUSES = ['done','failed']`
(`src/core/tasks.ts:684`), `ALL_STATUSES` (`src/core/tasks.ts:687`),
`isTaskStatus` (`src/core/tasks.ts:692`).

Обратите внимание: таблица выше — **единственное** место, где статус выводится
из исхода. `settledStatus` прямо назван «единственным выводом, разделяемым всеми
путями завершения» (`src/core/tasks.ts:870-874`), и Host-реализация и внешний
агент (`record-external-outcome`) приводят к одной и той же колонке.

---

## 2. Иерархия и связи карточек

### 2.1 Модель

Связь единственная: `TaskRecord.parentId` (`src/core/tasks.ts:448`). Поля
`blockedBy` в домене нет (см. врезку в начале документа).

Индекс родословной `LineageIndex` (`byId` + `childrenByParent`) строится один раз
на список задач (`src/core/subtask.ts:45-62`) и переиспользуется всеми
запросами родства.

| Функция | Смысл | Где определено |
|---|---|---|
| `ancestorChain` | Цепочка предков, ближайший первым; цикл-безопасна, ограничена размером леджера, а не текущим лимитом глубины | `src/core/subtask.ts:74-86` |
| `taskDepth` | Глубина от корня: корень = 0 | `src/core/subtask.ts:89-92` |
| `directSubtasks` | Прямые подзадачи в порядке леджера | `src/core/subtask.ts:95-98` |
| `descendantTasks` | Потомки в порядке BFS, ограничены `maxSubtaskDepth` | `src/core/subtask.ts:104-124` |
| `subtreeHeight` | Высота собственного поддерева (0 = лист), ограничена жёстким максимумом; цикл-безопасна | `src/core/subtask.ts:131-139` |
| `subtreeTasks` | Корень + потомки — набор, который обходит гейт архивирования/восстановления | `src/core/subtask.ts:207-210` |
| `checkParentLink` | Единый гейт установки связи | `src/core/subtask.ts:164-182` |
| `cascadeTargets` | **Одна** карточка, для которой открывается execution | `src/core/subtask.ts:198-201` |
| `isOutstanding` / `outstandingDescendants` / `hasOutstandingDescendants` | Кто ещё не в колонке `done` | `src/core/subtask.ts:217-247` |
| `resolveExecutionTargets` | Разрешение целей выполнения по цепочке предков | `src/core/subtask.ts:379-417` |
| `effectiveTaskPermission` | `handover.permission ?? permission` | `src/core/subtask.ts:365-367` |

### 2.2 Гейт установки родителя

`checkParentLink` (`src/core/subtask.ts:164-182`) отказывает по шести причинам
(`ParentLinkRejection`, `src/core/subtask.ts:142-148`):

| Причина | Условие | Текст отказа (в проводе) |
|---|---|---|
| `unknown-task` | самой карточки нет | `task not found` |
| `unknown-parent` | родителя нет | `parent task not found` |
| `archived-parent` | родитель архивирован | `parent task is archived` |
| `self-parent` | `parentId === childId` | `a task cannot be its own parent` |
| `cycle` | родитель является потомком ребёнка | `a task cannot be attached under its own subtask` |
| `depth-exceeded` | `depth(parent) + 1 + height(child) > maxSubtaskDepth` | `subtask depth limit exceeded` |

Тексты отказа — `src/core/use-cases/task-parent.ts:21-28`; применение гейта —
`src/core/use-cases/task-parent.ts:57-58`.

Дополнительные блокировки в `applySetParent` (`src/core/use-cases/task-parent.ts:40-64`):

* архивированная карточка — read-only (`src/core/use-cases/task-parent.ts:49`);
* карточка с открытой execution не перевешивается (это может быть участник
  живой каскадной группы) (`src/core/use-cases/task-parent.ts:50-56`).

### 2.3 Лимиты глубины

| Константа | Значение | Где определено |
|---|---|---|
| `SUBTASK_DEPTH_MIN` | 1 | `src/core/subtask.ts:15` |
| `SUBTASK_DEPTH_MAX` | 3 | `src/core/subtask.ts:17` |
| `DEFAULT_SUBTASK_DEPTH` | 1 | `src/core/subtask.ts:19` |
| `normalizeSubtaskDepth` | клампит в диапазон; «плохая» конфигурация сужает дерево, а не поднимает гейт | `src/core/subtask.ts:26-32` |

Лимит **не переписывает** уже записанные связи: снижение предела позже не
переписывает и не удаляет существующую ссылку (`src/core/tasks.ts:442-447`);
`ancestorChain` намеренно ограничен размером леджера, а не текущим лимитом
(`src/core/subtask.ts:69-73`).

### 2.4 Наследование целей выполнения

`resolveExecutionTargets` (`src/core/subtask.ts:379-417`):

* `workspaceId`, `mode`, `model` наследуются от ближайшего предка, у которого
  поле задано (`src/core/subtask.ts:386-392`);
* `reasoningEffort` наследуется **только до карточки, задавшей модель**
  («граница модели»): карточка со своей моделью и без своего уровня шлёт
  уровень **модели по умолчанию**, а не уровень предка
  (`src/core/subtask.ts:394-401`, `src/core/subtask.ts:413`);
* `permission` наследует **эффективную** привязку предка вместе с его
  человеческой отметкой подтверждения; собственная привязка карточки сохраняет
  свою отметку (`src/core/subtask.ts:402-415`);
* пакет `handover` **никогда** не наследуется — это артефакт конкретной
  continuation-карточки (`src/core/subtask.ts:371-375`).

### 2.5 Исполнение поддерева

* `cascadeTargets` возвращает **ровно одну** карточку: запуск родителя не
  разворачивается в дерево (`src/core/subtask.ts:184-201`).
* Если у корня есть незавершённые потомки, запуск принудительно идёт под
  собственный пресет доски `tasks-flow-dispatcher` (`TASKS_FLOW_PRESET_ID`,
  `src/core/subtask.ts:257`); при
  отсутствии пресета — fail closed с текстом
  `LEGACY_AGENT_TEAMS_REASON` (`src/core/subtask.ts:280`), распознаваемым
  функцией `isLegacyAgentTeamsReason` (`src/core/subtask.ts:288-290`).
* Исторические каскадные группы сворачиваются: `pendingCascadeChildren`
  (`src/core/subtask.ts:322-334`) и `combineCascadeOutcome`
  (`src/core/subtask.ts:341-359`), где приоритет: `failed` > `cancelled` > `succeeded`.

---

## 3. Use-cases: контракты операций

Все модули `src/core/use-cases/*` — **чистые переходы над леджером**: без
персистентности, без уведомлений; оркестровкой (состояние, запись, notify,
навигация) занимается контроллер (`src/core/controller.ts:10-13`).

| Файл | Операция | Кто вызывает |
|---|---|---|
| `src/core/use-cases/task-create.ts:42` | `applyCreateTask` — создать карточку; отказ при пустом заголовке, отсутствующем/архивированном родителе, превышении глубины | Host-леджер `src/host-ledger.ts:1244`; контроллер (preview и legacy-путь) `src/core/controller.ts:467`, `src/core/controller.ts:481` |
| `src/core/use-cases/task-update.ts:104` | `applyUpdateTask` — патч редактируемых полей | Host-леджер `src/host-ledger.ts:1272`; контроллер `src/core/controller.ts:500` |
| `src/core/use-cases/task-delete.ts:29` | `applyDeleteTask` — удалить карточку; **отказ**, если у неё есть подзадачи | Host-леджер `src/host-ledger.ts:1284`; контроллер `src/core/controller.ts:576` |
| `src/core/use-cases/task-archive.ts:42` | `applyArchiveTask` — архивировать карточку **и её поддерево**; расписание disarm-ится | Host-леджер `src/host-ledger.ts:1307`; контроллер `src/core/controller.ts:588` |
| `src/core/use-cases/task-archive.ts:74` | `applyRestoreTask` — восстановить карточку, её предков и поддерево | Host-леджер `src/host-ledger.ts:1384`; контроллер `src/core/controller.ts:619` |
| `src/core/use-cases/task-tag.ts:58` | `applyRenameTag` — переименовать метку во всём леджере (слияние при совпадении имён) | Host-леджер `src/host-ledger.ts:1399`; контроллер `src/core/controller.ts:643` |
| `src/core/use-cases/task-tag.ts:102` | `applyDeleteTag` — снять метку со всех карточек (включая архивные) | Host-леджер `src/host-ledger.ts:1405`; контроллер `src/core/controller.ts:662` |
| `src/core/use-cases/task-tag.ts:148` | `cleanupCandidates` — подбор меток к удалению (редкие + только завершённые карточки) | менеджер меток в UI (вне области 3) |
| `src/core/use-cases/task-parent.ts:40` | `applySetParent` — установить/снять родителя | Host-леджер `src/host-ledger.ts:1288`; контроллер `src/core/controller.ts:608` |
| `src/core/use-cases/task-schedule.ts:58` | `applySetSchedule` — вооружить/разоружить правило расписания | Host-леджер `src/host-ledger.ts:1413`; контроллер `src/core/controller.ts:689` |
| `src/core/use-cases/task-schedule.ts:140` | `applyScheduleNextRun` — «прокрутить» расписание вперёд (legacy-ш seam чистого контроллера) | контроллер `src/core/controller.ts:704-705` |
| `src/core/use-cases/task-schedule.ts:186` | `applyScheduleRefund` — вернуть списанный прогон, если запуск упал до создания сессии | Host-леджер `src/host-ledger.ts:994` |
| `src/core/use-cases/task-schedule.ts:234` | `applyScheduleProgress` — записать, что сделало срабатывание (счётчик, следующая цель, причина остановки/пропуска) | Host-леджер `src/host-ledger.ts:977`, `src/host-ledger.ts:1601`, `src/host-ledger.ts:1610` |

### 3.1 Правила отдельных операций

**Create** (`src/core/use-cases/task-create.ts:42-121`):
пустой заголовок → `title is required` (`:51`); родитель не найден →
`parent task not found` (`:56`); родитель архивирован → `parent task is
archived` (`:57`); превышение глубины → `subtask depth limit (N) exceeded` (`:58-60`).
Цели разрешаются через единую функцию `resolveCardTargets`
(`src/core/card-defaults.ts:87`), причём дефолты доски подставляются **только**
при `applyCardDefaults === true` (`src/core/use-cases/task-create.ts:67-71`).
Флаг ставит агентский инструмент создания (`src/host/agent-tools.ts:702`),
тогда как расширения и импорт старых данных его не передают.
Архивирование плана на создании проверяется повторно: негодная зона →
`invalid schedule time zone` (`:89-91`), one-shot без будущего момента →
`invalid schedule instant` (`:94-96`), негодный лимит прогонов →
`invalid schedule run cap` (`:109-111`).

**Update** (`src/core/use-cases/task-update.ts:104-157`):
редактируемые поля — `title`, `description`, `prompt`, `workspaceId`, `mode`,
`permission`, `model`, `reasoningEffort`, `reuseSession` плюс `freeze`,
`handover`, `tags`, `attachments` (`src/core/use-cases/task-update.ts:20-40`).
Явный `undefined` **очищает** поле, а для контентных полей — сохраняет текущее
значение (контент нельзя «обнулить») (`src/core/use-cases/task-update.ts:119-125`).
Смена привязки разрешения **перевзводит** гейт подтверждения
(`src/core/use-cases/task-update.ts:137-143`) — блокирует эскалацию
«подтвердить → подменить».

Границы редактирования:

| Поле | Можно менять, пока | Где определено |
|---|---|---|
| контент (`title`/`description`/`prompt`) | карточка не архивирована **и** нет открытой execution | `canEditTaskContent` — `src/core/use-cases/task-update.ts:72-74` |
| `attachments` | карточка не архивирована **и** `executions.length === 0` (заморозка с первого прогона) | `canEditTaskAttachments` — `src/core/use-cases/task-update.ts:83-85` |
| `tags` | всегда (метки не замерзают: они формируют *следующий* промпт) | `src/core/use-cases/task-update.ts:25-30` |

**Delete** (`src/core/use-cases/task-delete.ts:29-43`): карточка с подзадачами
не удаляется (`blocked: true`, `:34-36`) — «каскадное» удаление было бы решением
о потере данных, которое должен принять пользователь.

**Archive/Restore** (`src/core/use-cases/task-archive.ts:42-91`): архивируется
**вся группа** (карточка + потомки, `groupIds`, `:26-34`); группа отказывается
целиком, если хоть один её участник в статусе `running`
(`:51-52`); архивирование disarm-ит расписание и обнуляет `nextRunAt`
(`:56-60`); восстановление возвращает карточку **вместе с предками и
поддеревом** (`:74-91`).

**Tag** (`src/core/use-cases/task-tag.ts`): переименование в уже используемое имя
сливает метки, причём задача, несущая обе метки, сохраняет строку целевой
метки (её подсказка не теряется) (`:77-87`); удаление метки затрагивает и
архивные карточки (`:94-96`); неизвестная метка при переименовании — отказ
`label not found` (`:70`), при удалении — идемпотентный no-op без ошибки
(`:110-116`).
Лимиты меток: имя ≤ 32 символов (`TAG_NAME_MAX_LENGTH`, `src/core/tasks.ts:352`),
prompt-префикс ≤ 200 символов (`TAG_PROMPT_MAX_LENGTH`, `src/core/tasks.ts:354`),
имя уникально в пределах карточки (`src/core/tasks.ts:363`, `src/core/tasks.ts:392`).

---

## 4. Персистентность

### 4.1 Что лежит в `src/core/store.ts`

`src/core/store.ts` — это **legacy v1 браузерный** бэкенд, оставшийся ради
одноразового импорта и чистых тестов. Заголовок модуля прямо говорит:
«Production v2 state is Host-authoritative. This backend is retained only to
read this fork's own `dsh.tasksFlow.v1` document for one-time import; the
value is never removed» (`src/core/store.ts:1-18`).
Отдельно шапка фиксирует, что чужой ключ (`dsh.taskBoard.v1`) здесь **не читается
и не пишется**: один origin — один namespace `localStorage`, общий ключ заставил бы
две доски перезаписывать списки задач и импортировать карточки друг друга.

| Аспект | Значение | Где определено |
|---|---|---|
| Ключ хранилища | `dsh.tasksFlow.v1` (localStorage); ключ апстрима `dsh.taskBoard.v1` не используется | `src/core/store.ts:55` |
| Формат | JSON-массив `TaskRecord` | `src/core/store.ts:254` |
| Артефакты | `LocalStorageTaskStore` (браузер), `InMemoryTaskStore` (тесты/фолбэк) | `src/core/store.ts:333`, `src/core/store.ts:398` |
| Межтабовые обновления | `subscribeExternal` по событию `storage`; `key === null` = очистка хранилища | `src/core/store.ts:386` |
| Контракт интерфейса | `TaskStore`: `load` / `save` / `clear` (+ необязательный `subscribeExternal`) | `src/core/store.ts:23-38` |

### 4.2 Поведение при повреждении / отсутствии файла (core-уровень)

`parseLedger` (`src/core/store.ts:240-316`) — единственная точка разбора:

| Ситуация | Поведение | Где определено |
|---|---|---|
| `raw === null` (файла нет) | пустой леджер, без ошибки | `src/core/store.ts:241` |
| невалидный JSON | `console.error` + пустой леджер | `src/core/store.ts:244-248` |
| JSON не массив | `console.error` + пустой леджер | `src/core/store.ts:249-252` |
| невалидная строка задачи | строка **отбрасывается** с `console.warn`, остальные грузятся | `src/core/store.ts:257-261` |
| неизвестный статус | нормализуется в `todo`, строка не теряется | `normalizeStatus` — `src/core/store.ts:127-129` |
| битый `schedule` | правило чинится или **выбрасывается**, карточка остаётся | `normalizeSchedule` — `src/core/store.ts:154-199` |
| битый `freeze` / `handover` | блок отбрасывается, карточка остаётся | `src/core/store.ts:207-223`, `src/core/store.ts:230-237` |
| пустой `parentId`/не-строка | ссылка очищается, карточка остаётся | `src/core/store.ts:270` |
| битое `executions[i].summary` / `rework` / `runGroupId` | чинится по полям, прогон не теряется | `src/core/store.ts:273-287` |
| неизвестный `permission` | снимается (карточка получит дефолт сессии) | `src/core/store.ts:298` |
| битые `tags` / `attachments` | список чинится по полям; если нечего оставить — поле очищается | `src/core/store.ts:305`, `src/core/store.ts:311` |
| удалённые фичи (`goalRun`, `skipVerification`, `verification`) | поля **вычищаются**, строка грузится как есть | `withoutRetiredFields` — `src/core/store.ts:113-119` |
| ошибка чтения хранилища (приватный режим, квота) | `console.error` + пустой леджер, доска не падает | `src/core/store.ts:336-345` |
| ошибка записи | только персистентность пропускается, состояние в памяти остаётся живым | `src/core/store.ts:347-355` |

Политика «сломанное подполе → потеря подполя, но не карточки» выдержана
одинаково для расписания, freeze, handover, тегов и вложений.

### 4.3 Реальное (authoritative) хранилище — вне области 3

Авторитетный леджер ведёт **Host**, а не `src/core`. Чтобы не выдавать
legacy-бэкенд за истину, привожу факты из `src/host-ledger.ts` (вне области 3,
используется только для раздела «персистентность»):

| Аспект | Значение | Где определено |
|---|---|---|
| Каталог | `$DSH_HOME/task-board-sdv` | `src/host-ledger.ts:565` |
| Файл | `ledger-v2.json` | `src/host-ledger.ts:577` |
| Формат | `{ schemaVersion: 7, revision, tasks, scheduler }` (+ `recentRequests`) | `src/protocol.ts:15`, `src/protocol.ts:81`, `src/host-ledger.ts:1913-1933` |
| Атомарность | tmp-файл `0600` → `writeFileSync` → `fsyncSync` → `renameSync` (+ fsync каталога; на Windows fsync каталога пропускается) | `src/host-ledger.ts:1993-2018` |
| Повреждённый файл | переименовывается в `ledger-v2.json.corrupt-<ts>-<pid>-<uuid>`, леджер стартует пустым с `scheduler.error` | `recoverCorrupt` — `src/host-ledger.ts:1936-1947` |
| Ошибка миграции | явная ошибка, **оригинал сохраняется** | `src/host-ledger.ts:1877` |
| `revision` | монотонно растёт при каждом коммите | `src/host-ledger.ts:1994` |

---

## 5. Расписания

### 5.1 Модель правила

`ScheduleRule` (`src/core/tasks.ts:227-278`):

| Поле | Тип | Смысл | Где определено |
|---|---|---|---|
| `enabled` | `boolean` | Правило вооружено | `src/core/tasks.ts:229` |
| `mode` | `'cron' \| 'once'` | Вид плана; правило без поля нормализуется в `cron` | `src/core/tasks.ts:234` |
| `cron` | `string \| undefined` | 5-полевое выражение `分 时 日 月 周` (только для `cron`) | `src/core/tasks.ts:239` |
| `at` | `number \| undefined` | Плановый момент one-shot (ms epoch) | `src/core/tasks.ts:244` |
| `timeZone` | `string \| undefined` | IANA-зона стенных часов; отсутствие = зона процесса Host | `src/core/tasks.ts:251` |
| `nextRunAt` | `number \| undefined` | Следующий срок | `src/core/tasks.ts:253` |
| `lastTriggeredAt` | `number \| undefined` | Момент последнего срабатывания | `src/core/tasks.ts:255` |
| `runCount` | `number` | Счётчик **реально открытых** запусков | `src/core/tasks.ts:263` |
| `maxRuns` | `number \| undefined` | Лимит прогонов для `cron`; отсутствует = без ограничения | `src/core/tasks.ts:269` |
| `endedAt` / `endedReason` | `number` / `ScheduleStopReason` | Правило остановило себя само | `src/core/tasks.ts:271`, `src/core/tasks.ts:273` |
| `skippedAt` / `skippedReason` | `number` / `ScheduleStopReason` | Последнее пропущенное срабатывание | `src/core/tasks.ts:275`, `src/core/tasks.ts:277` |

Причины остановки/пропуска (`ScheduleStopReason`, `src/core/tasks.ts:192-210`,
полный список — `src/core/tasks.ts:212-214`): `fired`, `limit`, `no-target`,
`missed`, `busy`, `permission`, `launch-failed`. Это **стабильные коды**, а не
текст: отображаются через локальный словарь (`src/core/tasks.ts:188-191`).

Бюджет: `scheduleRunBudget` — 1 для one-shot, `maxRuns` для cron, `undefined` =
безлимит (`src/core/tasks.ts:286-289`); `scheduleExhausted`
(`src/core/tasks.ts:298-301`); плановый момент `schedulePlannedAt`
(`src/core/tasks.ts:309-312`).

### 5.2 Парсинг cron

Реализация: `src/core/schedule.ts`.

| Аспект | Правило | Где определено |
|---|---|---|
| Полей | ровно 5, разделены пробелами | `src/core/schedule.ts:199-200` |
| Диапазоны | мин 0-59, час 0-23, день 1-31, месяц 1-12, неделя 0-7 (0 и 7 = воскресенье) | `src/core/schedule.ts:51-57` |
| Поддерживаемые формы | `*`, шаг (`*/n` или `a-b/n`), одиночное значение, диапазон `a-b`, списки через запятую | `src/core/schedule.ts:326-358` |
| Значение со шагом без диапазона | `5/15` = 5,20,35,50 (до максимума поля) | `src/core/schedule.ts:346-350` |
| Невалидное выражение | `parseCron` → `null`, `isValidCron` → `false` | `src/core/schedule.ts:198-227` |
| Семантика дня (Vixie) | оба поля ограничены → **OR**; иначе **AND**; «звёздочность» определяется по **тексту** поля (только начинающееся с `*`) | `dayCandidate` — `src/core/schedule.ts:303-309`; `parseCron` — `src/core/schedule.ts:216-220` |
| Невозможная дата | отсекается без многолетнего сканирования | `hasPossibleCalendarDay` — `src/core/schedule.ts:312-323` |
| Горизонт поиска | 5 лет (полный цикл високосности) | `src/core/schedule.ts:254` |
| Алгоритм | обход кандидатов из разобранных множеств, а не сканирование всех минут | `src/core/schedule.ts:248-296` |

### 5.3 Часовые пояса и DST

| Правило | Где определено |
|---|---|
| Все стенные часы читаются в явной IANA-зоне (зона правила, иначе зона Host) | `src/core/schedule.ts:20-22`, `src/core/schedule.ts:252` |
| Чтение через `Intl.DateTimeFormat`, не через `Date`-геттеры → независимость от `TZ` процесса | `src/core/schedule.ts:94-114` |
| «Дыра» (spring-forward) — стенные часы не существуют → пропускаются | `src/core/schedule.ts:138-161` (кандидат без обратного отображения отбрасывается, `:156-157`) |
| «Перекрытие» (fall-back) — неоднозначность → берётся **более ранний** момент, повтор минуты срабатывает один раз | `src/core/schedule.ts:152-159` |
| Зона Host: `Intl.DateTimeFormat().resolvedOptions().timeZone`, фолбэк `UTC` | `resolveHostTimeZone` — `src/core/schedule.ts:168-175`; `HOST_TIME_ZONE_FALLBACK` — `src/core/schedule.ts:60` |
| Валидность зоны: имя должно резолвиться через `Intl` (регистр/пробелы/неизвестная зона отвергаются) | `isValidTimeZone` — `src/core/schedule.ts:184-192` |
| Сравнение с `@deepseek-ai/dsh-schedule`: заявлена побайтовая идентичность Host-семантики, проверенная на 12 зонах и 300k точках; сам пакет **не является зависимостью** | `src/core/schedule.ts:24-33` |

### 5.4 Бюджет прогонов и лимиты

| Правило | Где определено |
|---|---|
| Счётчик двигается **только** при реально открытом execution; пропуск (busy/permission/missed/no-target) бюджет не тратит | `src/core/tasks.ts:256-262`, `src/core/use-cases/task-schedule.ts:9-12` |
| Вооружение правила, которое не было вооружено, **или** смена вида плана → бюджет сбрасывается (`runCount = 0`, снимаются записи stop/skip) | `src/core/use-cases/task-schedule.ts:73-78` |
| Правка «живого» правила (выражение, зона, лимит) **сохраняет** израсходованный счётчик | `src/core/use-cases/task-schedule.ts:73-74` |
| Снижение лимита ниже уже израсходованного → правило немедленно останавливается (`endedReason: 'limit'`) | `src/core/use-cases/task-schedule.ts:108-125` |
| One-shot вооружается только на **будущий** момент (`at <= now` → отказ) | `src/core/use-cases/task-schedule.ts:83-86` |
| Негодная зона / пустой или невалидный cron / `maxRuns` не положительное целое → отказ, состояние не трогаем | `src/core/use-cases/task-schedule.ts:71`, `src/core/use-cases/task-schedule.ts:103-107` |
| One-shot без планового момента не может сработать → при загрузке правило отбрасывается | `src/core/store.ts:180-186` |
| Cron-правило без корректного выражения отбрасывается при загрузке | `src/core/store.ts:187-191` |
| Возврат списанного прогона при сбое запуска: у one-shot остаётся конечное состояние `launch-failed`, у cron — счётчик уменьшается и правило перевооруживается, если оно остановилось на лимите | `applyScheduleRefund` — `src/core/use-cases/task-schedule.ts:186-221` |

### 5.5 Прочие темповые константы домена

| Константа | Значение | Где определено |
|---|---|---|
| `DEFAULT_SESSION_POLL_SECONDS` / MIN / MAX | 5 / 1 / 300 | `src/core/poll-cadence.ts:14-20` |
| `normalizeSessionPollSeconds` | клампит; «плохое» значение **не выключает** таймер | `src/core/poll-cadence.ts:29-32` |
| `DEFAULT_RUN_LAUNCH_WIDTH` / MIN / MAX | 3 / 1 / 16 | `src/core/launch-width.ts:20-26` |
| `normalizeRunLaunchWidth` | клампит; «плохое» значение не стопорит запуск | `src/core/launch-width.ts:35-38` |
| `DEFAULT_SPEND_BUDGET_TOKENS` | 0 = «гейт выключен» | `src/core/spend-budget.ts:14` |
| `spendCapReached` | `cap > 0 && usedTokens >= cap` | `src/core/spend-budget.ts:22-24` |

---

## 6. Модель расширений и слотов

Единственный источник истины по контракту расширений — `src/core/extension.ts`
(шапка модуля: «The single source of truth for how another plugin adds a
provider surface», `src/core/extension.ts:1-13`).

### 6.1 Сервис и версия

| Аспект | Значение | Где определено |
|---|---|---|
| Имя cordis-сервиса | `taskBoardSdv` (SDV-форк публикует своё, чтобы жить рядом с upstream `taskBoard`) | `src/core/extension.ts:19-26` |
| Версия контракта | `TASK_BOARD_API_VERSION = 1` | `src/core/extension.ts:33` |
| Резолв клиентской половины | `resolveTaskBoardClientFace` (возвращает `undefined`, а не бросает) | `src/core/extension.ts:658-664` |

### 6.2 Слоты (дочерние места)

| Слот | Ключ | Где определено |
|---|---|---|
| Секция деталей задачи | `task-board-sdv.detail.section` | `src/core/extension.ts:41` |
| Секция настроек | `task-board-sdv.settings.section` | `src/core/extension.ts:43` |
| Декорация карточки | `task-board-sdv.card.decoration` | `src/core/extension.ts:45` |
| Секция новой карточки (compose) | `task-board-sdv.compose.section` | `src/core/extension.ts:51` |
| Полный список и порядок | `TASK_BOARD_EXTENSION_SEATS` | `src/core/extension.ts:54-59` |

Props каждого слота: `TaskBoardDetailSectionProps` (`src/core/extension.ts:531-534`),
`TaskBoardSettingsSectionProps` (`:537-539`),
`TaskBoardCardDecorationProps` (`:542-544`),
`TaskBoardComposeSectionProps` (`:558-578`).

### 6.3 Ограничения нагрузки

| Константа | Значение | Где определено |
|---|---|---|
| `TASK_BOARD_PAYLOAD_LIMIT_BYTES` | 64 KiB на одну запись `integrations` и на payload действия | `src/core/extension.ts:67` |
| `TASK_BOARD_MESSAGE_MAX_LENGTH` | 4000 символов на follow-up/текст возврата работы | `src/core/extension.ts:75` |
| `PAYLOAD_DEPTH_LIMIT` | 64 уровня вложенности | `src/core/extension.ts:78` |
| Payload | только чистый JSON-объект (без массивов/примитивов/не-плоских прототипов) | `isTaskBoardExtensionPayload` — `src/core/extension.ts:116-124` |
| Контейнер `integrations` | одна плохая запись отбрасывается **в одиночку**, остальные сохраняются; пустой результат → `undefined` | `normalizeTaskIntegrations` — `src/core/extension.ts:144-155` |

### 6.4 Capability face

**Host-половина** (`TaskBoardExtensionHost`, `src/core/extension.ts:418-443`):

| Член | Назначение | Где определено |
|---|---|---|
| `tasks` | `list`/`get`/`create`/`patchContent`/`setStatus`/`linked` (+ необязательный `rework`) | `src/core/extension.ts:228-270` |
| `sessions?` | `followUp(taskId, text)` — доставка сообщения в сессию текущего/последнего прогона | `src/core/extension.ts:276-287` |
| `launch?` | `intercept(handler)` — перехват запуска до создания сессии | `src/core/extension.ts:360-367` |
| `integration` | `read` / `write` собственного payload'а расширения | `src/core/extension.ts:370-380` |
| `events` | `onStatusChanged` / `onExecutionSettled` / `onTaskDeleted`; каждый колбэк изолирован try/catch | `src/core/extension.ts:403-411` |
| `publish` | read-only сводка расширения, попадает в `snapshot.extensions[id]` | `src/core/extension.ts:436-440` |
| `registerTool` | регистрация model-visible инструмента | `src/core/extension.ts:441-442` |

**Клиентская половина** (`TaskBoardClientFace`, `src/core/extension.ts:514-528`):
`dispatch`, `registerVisibility`, необязательный `registerGrouping`, `subscribe`,
`snapshot`. Зеркало — `TaskBoardClientMirror` (`src/core/extension.ts:476-493`),
включая `hydrated` (чтобы провайдер не принял начальный `{}` за «слот не смонтирован»)
(`src/core/extension.ts:483-488`).

**Решения провайдера о запуске** (`TaskBoardLaunchDecision`, `src/core/extension.ts:316-337`):
`{kind:'local', promptPreamble?}` — идёт собственный прогон доски с преамбулой;
`{kind:'external'}` — провайдер забирает прогон (сессия не создаётся, запись
execution не пишется, карточка просто уходит в колонку `running`, закрывается
через `record-external-outcome`); `{kind:'refuse', code, reason}` — явный отказ.
Триггеры запуска: `manual` / `rerun` / `schedule` / `tool`
(`src/core/extension.ts:299`).

**Опись самого расширения** (`TaskBoardExtension`, `src/core/extension.ts:446-473`):
`id`, `apiVersion`, `enabled?`, `start?`, `stop?`, `handleAction?`, `describeTask?`,
`describeRun?`.

---

## 7. Проекция на провод: что уходит в клиент и в агента

### 7.1 В браузер (клиент)

* `TaskBoardSnapshot` (`src/protocol.ts:81-134`) — полный документ: `schemaVersion`,
  `revision`, `tasks`, `scheduler`, `power`, плюс `sessionDefaultPermission`,
  `maxSubtaskDepth`, `cardDefaults`, `extensions`, `extensionsRevision`,
  `attachmentLimits`.
* SSE-кадры несут **только** `revision`/`scheduler`/`power` (+`extensionsRevision`),
  никогда список задач (`src/protocol.ts:146-152`).
* Контроллер зеркалит снимок и **перечитывает** его при каждом расхождении
  revision (`onRemoteEvent` — `src/core/controller.ts:860-870`), а откат revision
  при том же поколении леджера отбрасывается (`acceptRemote` —
  `src/core/controller.ts:937-954`).
* Ключи `cardDefaults` и `extensions` намеренно **не переносятся** между
  снимками (иначе очищенный дефолт «оживает» навсегда) —
  `src/core/controller.ts:893-903`.

### 7.2 Удаление учётных данных из исходящей проекции

`src/core/wire-projection.ts` — единственное место, где решается, что уходит
в сеть:

| Правило | Где определено |
|---|---|
| Ключи `leaseToken`, `lease_token`, `token`, `secret`, `password`, `apiKey`, `credential` вырезаются **на любой глубине**, сравнение по целому ключу без учёта регистра | `src/core/wire-projection.ts:31-39` |
| Сопоставление — по **целому** ключу, а не по подстроке (поле, лишь упоминающее эти слова, должно продолжать ехать) | `src/core/wire-projection.ts:25-29` |
| Леджер хранит payload **дословно**; читать его провайдер может только через `integration.read` или напрямую из леджера на стороне Host | `src/core/wire-projection.ts:9-12` |
| `projectTaskForWire` — карточка без `integrations` возвращается нетронутой | `src/core/wire-projection.ts:62-70` |
| `projectSnapshotForWire` — единственная точка выхода для HTTP `state`, HTTP `action` и remote bridge `board.snapshot` | `src/core/wire-projection.ts:79-81` |

### 7.3 В агента (model-visible)

Инструменты определены вне области 3 (`src/host/agent-tools.ts`), но читают
доменные типы core. Их полный список и порядок регистрации —
`TASK_BOARD_TOOL_NAMES` (`src/host/agent-tools.ts:70-79`). Что уходит модели:

| Инструмент | Что возвращает | Где определено |
|---|---|---|
| `task_board_sdv_list` | Компактные строки карточек: id, title, status, description, `parentId`, `subtaskCount`, `archivedAt`, tags, цели (workspace/mode/permission/model/reasoningEffort/reuseSession), `schedule`, флаг `continuationCard`, `permissionPending`, `executionCount`, `latestExecution` | `taskSummary` — `src/host/agent-tools.ts:179-220` |
| `task_board_sdv_get` | Полная карточка: плюс `prompt`, `depth`, `parent`, `freeze` (goal/progress/next/frozenAt/frozenBy/redacted), `handover`, `subtasks`, последние 10 executions | `taskDetail` — `src/host/agent-tools.ts:223-261` |
| `task_board_sdv_create` | Создание; принимает `tags` с `promptPrefix` | `src/host/agent-tools.ts:635-726` |
| `task_board_sdv_update` | Патч контента и целей, теги | `src/host/agent-tools.ts:727-813` |
| `task_board_sdv_set_parent` | Установка/снятие родителя | `src/host/agent-tools.ts:315-345` |
| `task_board_sdv_run` | Запуск карточки | `src/host/agent-tools.ts:346-404` |
| `task_board_sdv_manage` | Перемещение/архивирование/восстановление/удаление/settle/`record-external-outcome` | `src/host/agent-tools.ts:405-503` |
| `task_board_sdv_schedule` | Расписание карточки | `src/host/agent-tools.ts:504-565` |

Две особенности представления для агента:

* `summary` (что сделано) и `error` (почему упало) **никогда не делят одно
  поле** (`src/host/agent-tools.ts:150-153`);
* `permissionPending: true` означает, что карточку нельзя запустить, пока
  человек не подтвердит привязку в GUI; инструмент подтверждения
  (`confirm-permission`) модели **намеренно не предоставляется**
  (`src/host/agent-tools.ts:207-213`).

### 7.4 В промпт сессии (на запуске)

| Что попадает в промпт | Правило | Где определено |
|---|---|---|
| Промпт карточки | Снимок `promptSnapshot`, зафиксированный при открытии прогона | `src/core/tasks.ts:855` |
| Префиксы меток | Только метки с непустым `promptPrefix`; карточка без таких меток даёт побайтово прежний промпт | `tagPromptPreamble` — `src/host-runner.ts:384-393` |
| Преамбула перехвата запуска | `promptPreamble` от решения `kind:'local'` | `src/core/extension.ts:318-322`; `src/host-runner.ts:372-376` |

---

## 8. Прочие модули домена (справочно)

| Модуль | Смысл | Ключевые точки | Где определено |
|---|---|---|---|
| `src/core/freeze-snapshot.ts` | Разбор формата `<<<FREEZE … >>>FREEZE` и защитный гейт | `FREEZE_FIELD_BYTE_LIMIT = 8 KiB` (`:10`), `REDACTED_MARKER` (`:13`), 7 шаблонов чувствительных данных (`:54-62`), отказ строк, начинающихся с `/` (`:91-93`), `sanitizeFreezeSnapshot` (`:105`), `parseFreezeRequest` (`:152`) |
| `src/core/handover.ts` | Пакет передачи + гейт подтверждения повышенной привязки | `HANDOVER_MAX_REFERENCES = 32` (`:35`), `HANDOVER_MAX_REFERENCE_BYTES = 512` (`:37`), `HANDOVER_MAX_TOTAL_BYTES = 8 KiB` (`:39`), `HANDOVER_MAX_TARGET_BYTES = 256` (`:41`), `DEFAULT_SESSION_PERMISSION = 'read-only'` (`:48`), `PERMISSION_RANK` (`:51-55`), `sanitizeHandover` (`:66`), `exceedsSessionDefault` (`:107`), `requiresPermissionConfirmation` (`:127-132`) |
| `src/core/attachment.ts` | Метаданные вложений | `TASK_ATTACHMENT_LIMIT = 8` (`:47`), 10 MiB / штука (`:49`), 32 MiB суммарно (`:51`), 4 image-типа (`:53`), `canonicalAttachmentName` (`:96-106`), строгий гейт `isTaskAttachment` (`:115-148`), `normalizeAttachments` (`:258-275`) |
| `src/core/card-defaults.ts` | Разрешение целей новой карточки | `resolveCardTargets` (`:87-132`); приоритет «выбор > источник > дефолт доски» (`:11-16`); **привязка разрешения родителя не участвует никогда** (`:112-117`, `:18-28`); дефолтный уровень без дефолтной модели — инертен (`:95-97`) |
| `src/core/model-catalog.ts` | Нормализация каталога моделей Host | `parseModelRoute` (`:50-59`), `normalizeCatalog` (`:68-114`); нечитаемый каталог деградирует в «неизвестно», а не в падение (`:63-65`) |
| `src/core/reasoning-effort.ts` | Какой уровень размышления реально уходит в запрос | `declaredRoute` (`:57-72`), `resolveReasoningEffort` (`:81-92`); неподдерживаемый уровень **отбрасывается**, а не передаётся (`:90-91`) |
| `src/core/session-reuse.ts` | Правило переиспользования сессии | `newestSettledSessionId` (`:45-51`), `reusableSessionId` (`:72-83`); неизвестный реестр = не переиспользовать (`:78`); архивированная сессия = отказ (`:81`) |
| `src/core/workspace-target.ts` | Выбор workspace для неприбитых карточек | `mostRecentWorkspaceId` (`:37`), `MISSING_WORKSPACE_REASON` (`:60`), `resolveExecutionWorkspaceId` (`:86`) — fail closed вместо падения в рабочий каталог процесса (`:60-62`); создаваясь, карточка обязана назвать проект сама (`src/core/card-project.ts`), так что здесь решается только запуск карточки, у которой проект сняли уже после создания |
| `src/core/spend-budget.ts` | Дневной потолок по токенам | `DEFAULT_SPEND_BUDGET_TOKENS = 0` (`:14`), `spendCapReached` (`:22-24`), `spendCapMessage` (`:33-35`) |
| `src/core/degraded-reason.ts` | Разбор «деградировавшей» записи семейного плагина | `DegradedStage` (`:18`), `degradedRowOf` (`:39-52`), `ledgerOwnerPid` (`:75-81`) |
| `src/core/execution-summary.ts` | Итоговый текст прогона | `truncateExecutionSummary` (`:46-50`), `executionSummaryOf` (`:65-79`), `normalizeExecutionSummary` (`:89-97`) |

---

## 9. Точки риска при изменении домена

1. **Два источника истины о статусе.** Колонка (`TaskRecord.status`) и запись
   execution — разные сущности; ручная установка колонки не создаёт execution
   (`src/core/tasks.ts:679-681`). Любая новая логика, читающая `status` как
   «работа идёт», сломает семантику ручных перемещений. Проверять надо через
   `hasOpenExecution` (`src/core/tasks.ts:723`).

2. **`settledStatus` — единственный вывод.** Любой новый путь завершения обязан
   проходить через него (`src/core/tasks.ts:878-882`), иначе колонка станет
   вторым независимым состоянием — ровно то, чего домен избегает
   (`src/core/tasks.ts:869-874`).

3. **Счётчик расписания и его списание.** `runCount` двигает только Host при
   реально открытом execution (`src/core/tasks.ts:256-262`); пропуски его не
   трогают. Любое изменение пути «пропуск → срабатывание» легко ломает
   «однократный one-shot» или лимит прогонов. Особенно хрупка пара
   `applySetSchedule` (сброс бюджета, `src/core/use-cases/task-schedule.ts:73-78`)
   и `applyScheduleRefund` (возврат, `src/core/use-cases/task-schedule.ts:186-221`).

4. **Граница модели для уровня размышления.** `resolveExecutionTargets` и
   `resolveCardTargets` по-разному ограничивают наследование уровня
   (`src/core/subtask.ts:394-401` и `src/core/card-defaults.ts:123-129`).
   Изменение любой из них без синхронного изменения другой даст карточку,
   которая шлёт уровень, не объявленный её моделью.

5. **Привязка разрешения не копируется при создании.** Это сознательное
   ограничение (иначе один подтверждённый родитель множил бы подтверждённые
   корни) — `src/core/card-defaults.ts:18-28`, `src/core/subtask.ts:402-415`.
   Возврат к «копировать разрешение» — типичная регрессия.

6. **Гейт подтверждения перевзводится сменой разрешения или handover.**
   `src/core/use-cases/task-update.ts:141-143`. Забыть перевзводку = обход
   подтверждения через «подтвердить → подменить».

7. **Политика «сломанное подполе → не карточка».** В `parseLedger` почти всё
   чинится по полям, а расписание/freeze/handover целиком отбрасываются при
   негодности (`src/core/store.ts:154-237`). Сужение этой политики (например,
   отбрасывание карточки с битым расписанием) — регрессия доступности.

8. **Глубина родства ограничена текущим лимитом, но обходы — нет.**
   `ancestorChain` намеренно не ограничен `maxSubtaskDepth`
   (`src/core/subtask.ts:69-73`), а `descendantTasks` — ограничен
   (`src/core/subtask.ts:104-124`). Смешение этих двух пределов в новом коде
   приведёт к «пропущенным» или «зацикленным» поддеревьям на леджерах,
   написанных при большем лимите.

9. **Тексты отказов — контракт, а не текст.** Строки в
   `src/core/use-cases/task-parent.ts:21-28`, `src/core/use-cases/task-create.ts:51-60`,
  `src/core/workspace-target.ts:73`, `src/core/subtask.ts:280` попадают в
   ExecutionRecord и показываются пользователю дословно. Их изменение ломает
   `isMissingWorkspaceReason` / `isLegacyAgentTeamsReason`
   (`src/core/workspace-target.ts:81-83`, `src/core/subtask.ts:288-290`).

10. **Удаление учётных данных — единственная точка.** Всё, что уходит из Host,
    обязано проходить через `projectSnapshotForWire`
    (`src/core/wire-projection.ts:79-81`). Новый исходящий путь, обходящий её,
    обнуляет гарантию «креды не уезжают в браузер».

11. **Чистота core-слоя.** `src/core/**` не должен тянуть value-импорты из
    `@deepseek-ai/*` — иначе браузерный bundle нарушит правило «только
    type-only» (`packages/AGENTS.md`, раздел «Браузерный bundle чистоты»).
    Сейчас соблюдено: единственный SDK-импорт в `src/core/extension.ts:14` —
    `import type`.

12. **SDV-форк живёт рядом с upstream.** Имя сервиса `taskBoardSdv`, слоты
    `task-board-sdv.*` и панель `task-board-sdv` выбраны специально, чтобы не
    конфликтовать с upstream-доской (`src/core/extension.ts:19-26`,
    `src/core/extension.ts:36-39`, `src/core/controller.ts:80-85`). Переименование
    любого из этих идентификаторов сломает сосуществование.

13. **Устаревшие поля не «молча resurrect».** `goalRun`, `skipVerification`,
    `verification` вычищаются при загрузке и никогда не пишутся заново
    (`src/core/store.ts:113-119`). Возврат этих полей без пересмотра логики
    вернёт мёртвую ветку в леджер.

---

## Приложение: карта core-модулей и их размера

| Файл | Строк | Роль |
|---|---|---|
| `src/core/tasks.ts` | 921 | Модель задачи, статусы, переходы, инварианты |
| `src/core/controller.ts` | 959 | Оркестрация use-cases, зеркало Host, очередь действий |
| `src/core/extension.ts` | 665 | Контракт расширений, слоты, capability face |
| `src/core/subtask.ts` | 417 | Родословная, гейты, наследование целей |
| `src/core/store.ts` | 398 | Legacy v1 localStorage-бэкенд и ремонт леджера |
| `src/core/schedule.ts` | 363 | Cron-парсер и вычисление следующего срабатывания |
| `src/core/handover.ts` | 132 | Пакет передачи и гейт подтверждения |
| `src/core/attachment.ts` | 288 | Метаданные вложений и лимиты |
| `src/core/freeze-snapshot.ts` | 213 | Разбор и защитный гейт снимка контекста |
| `src/core/model-catalog.ts` | 114 | Нормализация каталога моделей |
| `src/core/reasoning-effort.ts` | 92 | Разрешение уровня размышления |
| `src/core/execution-summary.ts` | 97 | Итоговый текст прогона |
| `src/core/session-reuse.ts` | 83 | Правило переиспользования сессии |
| `src/core/workspace-target.ts` | 83 | Выбор workspace + текст fail-closed |
| `src/core/degraded-reason.ts` | 81 | Разбор деградировавшей записи семейного плагина |
| `src/core/card-defaults.ts` | 132 | Разрешение целей новой карточки |
| `src/core/use-cases/task-schedule.ts` | 251 | Вооружение/прогон/возврат расписания |
| `src/core/use-cases/task-tag.ts` | 166 | Переименование/удаление меток |
| `src/core/use-cases/task-update.ts` | 157 | Патч редактируемых полей |
| `src/core/use-cases/task-create.ts` | 121 | Создание карточки |
| `src/core/use-cases/task-archive.ts` | 91 | Архивирование/восстановление группы |
| `src/core/use-cases/task-parent.ts` | 65 | Установка родителя |
| `src/core/use-cases/task-delete.ts` | 43 | Удаление карточки |
| `src/core/poll-cadence.ts` | 41 | Темп опроса реестра сессий |
| `src/core/launch-width.ts` | 38 | Ширина допуска одновременных запусков |
| `src/core/spend-budget.ts` | 35 | Дневной потолок токенов |
| `src/core/wire-projection.ts` | 81 | Вырезание учётных данных из исходящей проекции |

---

*Все утверждения в документе сопровождаются ссылкой `путь:строка` на код
плагина `dsh-web/packages/dsh-task-board`. Единственные места, где факт не
подтверждён кодом, помечены явно: отсутствие связи `blockedBy` в домене и
принадлежность `src/host-ledger.ts` / `src/host-runner.ts` / `src/host/agent-tools.ts`
к областям, выходящим за пределы 3.*
